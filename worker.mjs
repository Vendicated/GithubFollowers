import { clientId, redirectUri } from "./public/env.js";

const siteOrigin = new URL(redirectUri).origin;

export default {
    async fetch(request, env) {
        const url = new URL(request.url);
        if (url.pathname !== "/oauth") {
            return new Response("Not found", { status: 404 });
        }

        const headers = {
            "Access-Control-Allow-Origin": siteOrigin,
            "Cache-Control": "no-store"
        };
        function reply(data, status = 200) {
            return Response.json(data, { headers, status });
        }

        if (request.method !== "POST") {
            return reply({ error: "Method not allowed." }, 405);
        }
        if (request.headers.get("Origin") !== siteOrigin) {
            return reply({ error: "Unexpected sign-in origin." }, 403);
        }
        if (!env.GITHUB_CLIENT_SECRET) {
            return reply({ error: "GitHub sign-in is not configured. Set the OAuth secret on the Worker." }, 503);
        }

        const params = new URLSearchParams(await request.text());
        const code = params.get("code");
        const verifier = params.get("code_verifier");
        if (!code || !verifier) {
            return reply({ error: "Incomplete GitHub sign-in." }, 400);
        }

        const response = await fetch("https://github.com/login/oauth/access_token", {
            method: "POST",
            headers: { Accept: "application/json" },
            body: new URLSearchParams({
                client_id: clientId,
                client_secret: env.GITHUB_CLIENT_SECRET,
                redirect_uri: redirectUri,
                code,
                code_verifier: verifier
            })
        });
        if (!response.ok) {
            return reply({ error: "GitHub sign-in is unavailable. Try again later." }, 502);
        }

        const result = await response.json();
        if (!result.access_token) {
            return reply({ error: "GitHub rejected the sign-in. Please try again." }, 400);
        }
        return reply({ token: result.access_token });
    }
};
