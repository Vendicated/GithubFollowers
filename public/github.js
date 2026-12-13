import { clientId, redirectUri } from "./env.js";

const oauthEndpoint = "/oauth";
const pendingKey = "followers.oauth";

function base64Url(bytes) {
    return btoa(String.fromCharCode(...bytes))
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replaceAll("=", "");
}

export async function signIn() {
    if (redirectUri !== location.origin + location.pathname) {
        throw new Error(`Open ${redirectUri} to sign in with GitHub.`);
    }

    const state = crypto.randomUUID();
    const verifier = base64Url(crypto.getRandomValues(new Uint8Array(32)));
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    sessionStorage.setItem(pendingKey, JSON.stringify({ state, verifier }));

    const url = new URL("https://github.com/login/oauth/authorize");
    url.search = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        scope: "",
        state,
        code_challenge: base64Url(new Uint8Array(digest)),
        code_challenge_method: "S256"
    });
    location.assign(url);
}

export async function finishSignIn(params) {
    history.replaceState(null, "", location.pathname);
    const pending = JSON.parse(sessionStorage.getItem(pendingKey));
    sessionStorage.removeItem(pendingKey);
    if (!pending || params.get("state") !== pending.state) {
        throw new Error("This sign-in doesn't match the current tab. Please sign in again.");
    }
    if (!params.get("code") || params.has("error")) {
        throw new Error("GitHub sign-in was cancelled.");
    }

    const response = await fetch(oauthEndpoint, {
        method: "POST",
        body: new URLSearchParams({
            code: params.get("code"),
            code_verifier: pending.verifier
        })
    });
    if (response.status === 404) {
        throw new Error("The GitHub OAuth Worker is missing. Check the deployment instructions in the README.");
    }

    const result = await response.json();
    if (!response.ok) {
        throw new Error(result.error);
    }
    return result.token;
}

const followersPerPage = 100;
const parallelPages = 4;

const profilesQuery = `
    query($ids: [ID!]!) {
        nodes(ids: $ids) {
            ... on User {
                login
                name
                avatarUrl(size: 80)
                createdAt
                viewerIsFollowing
                followers { totalCount }
                following { totalCount }
                repositories(privacy: PUBLIC, ownerAffiliations: OWNER) { totalCount }
            }
        }
    }
`;

export class SignInExpired extends Error {}

async function fetchProfiles(request, ids) {
    const { data, errors } = await request("/graphql", {
        query: profilesQuery,
        variables: { ids }
    });
    if (errors?.length) {
        throw new Error(errors[0].message);
    }

    return data.nodes.map(user => {
        const followers = user.followers.totalCount;
        const following = user.following.totalCount;
        // Everyone here follows the viewer, so two zeroes mean GitHub hid the counts.
        const privateProfile = followers === 0 && following === 0;

        return {
            login: user.login,
            name: user.name,
            avatarUrl: user.avatarUrl,
            createdAt: user.createdAt,
            mutual: user.viewerIsFollowing,
            followers: privateProfile ? null : followers,
            following: privateProfile ? null : following,
            repos: user.repositories.totalCount
        };
    });
}

async function retryDelay(response) {
    const { headers } = response;
    const retryAfter = Number(headers.get("retry-after"));
    const exhausted = headers.get("x-ratelimit-remaining") === "0";
    const reset = Number(headers.get("x-ratelimit-reset"));
    if (exhausted && reset) {
        return Math.max(1, retryAfter, reset - Math.floor(Date.now() / 1000));
    }
    if (retryAfter > 0) {
        return retryAfter;
    }
    if (exhausted || response.status === 429 || /rate limit/i.test(await response.text())) {
        return 60;
    }
    return 1;
}

export async function fetchFollowers(token, onProgress, onRetry) {
    const controller = new AbortController();
    let retryAt = 0;

    async function send(path, body) {
        while (retryAt > Date.now()) {
            await new Promise(resolve => setTimeout(resolve, retryAt - Date.now()));
            controller.signal.throwIfAborted();
        }

        return fetch(`https://api.github.com${path}`, {
            method: body ? "POST" : "GET",
            headers: {
                Authorization: `Bearer ${token}`,
                "Content-Type": "application/json"
            },
            body: JSON.stringify(body),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
        });
    }

    async function request(path, body) {
        let response = await send(path, body);
        if (response.status === 403 || response.status === 429) {
            const seconds = await retryDelay(response);
            if (seconds > 60) {
                throw new Error(`GitHub rate limit reached. Try refreshing in ${Math.ceil(seconds / 60)} minutes.`);
            }
            const nextAttempt = Date.now() + seconds * 1000;
            if (nextAttempt > retryAt) {
                retryAt = nextAttempt;
                onRetry?.(seconds);
            }
            response = await send(path, body);
        }

        if (response.status === 401) {
            throw new SignInExpired("Your GitHub session expired. Please sign in again.");
        }
        if (!response.ok) {
            throw new Error(`GitHub returned HTTP ${response.status}. Try refreshing later.`);
        }
        return response.json();
    }

    const { login, avatar_url: avatarUrl, followers: total } = await request("/user");
    const users = new Map();
    const pageCount = Math.ceil(total / followersPerPage);
    let nextPage = 1;

    async function loadPages() {
        while (nextPage <= pageCount) {
            const page = nextPage++;
            const followers = await request(`/user/followers?per_page=${followersPerPage}&page=${page}`);
            const ids = followers.map(user => user.node_id);

            // Return enough profiles for the first screen before the larger batches finish.
            const batchSize = page === 1 && pageCount > 1 ? 50 : followersPerPage;
            for (let start = 0; start < ids.length; start += batchSize) {
                const profiles = await fetchProfiles(request, ids.slice(start, start + batchSize));
                for (const profile of profiles) {
                    users.set(profile.login, profile);
                }
                onProgress({ login, avatarUrl, users: [...users.values()] }, total);
            }
        }
    }

    onProgress({ login, avatarUrl, users: [] }, total);
    try {
        const workers = Array.from({ length: Math.min(parallelPages, pageCount) }, loadPages);
        await Promise.all(workers);
    } catch (cause) {
        controller.abort();
        throw cause;
    }
    return { login, avatarUrl, users: [...users.values()], updatedAt: Date.now() };
}
