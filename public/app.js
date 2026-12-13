import { fetchFollowers, finishSignIn, signIn, SignInExpired } from "./github.js";

const $ = selector => document.querySelector(selector);
const pageSize = 50;
const number = new Intl.NumberFormat("en-US");
const date = new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC"
});

const search = $("#explorer input[type=search]");
const mutuals = $("#mutuals");
const refresh = $("#refresh");
const status = $("#status");
const progress = $("progress");
const sortButtons = document.querySelectorAll("th button");
const sortSelect = $("select");
const direction = $("#direction");
const template = $("#row");

let users = [];
let partialResults = false;
let maxAge;
let sortKey;
let ascending = false;
let page = 0;

function accountAge(joined, today) {
    let months = (today.getUTCFullYear() - joined.getUTCFullYear()) * 12;
    months += today.getUTCMonth() - joined.getUTCMonth();
    if (today.getUTCDate() < joined.getUTCDate()) {
        months--;
    }

    const years = Math.floor(months / 12);
    if (!years) {
        return months ? `${months}mo` : "<1mo";
    }
    return months % 12 ? `${years}y ${months % 12}mo` : `${years}y`;
}

function makeRow(user, rank) {
    const row = template.content.firstElementChild.cloneNode(true);
    const [position, profile, followers, following, repos, age, joined] = row.cells;

    position.textContent = number.format(rank);
    profile.querySelector("a").href = `https://github.com/${user.login}`;
    profile.querySelector("img").src = user.avatarUrl;
    profile.querySelector("strong").textContent = user.login;
    if (user.name && user.name.toLowerCase() !== user.login.toLowerCase()) {
        profile.querySelector("small").textContent = user.name;
    }
    if (user.mutual) {
        const icon = mutuals.querySelector("svg").cloneNode(true);
        icon.setAttribute("aria-label", "Mutual follow");
        icon.removeAttribute("aria-hidden");
        profile.querySelector("strong").append(icon);
    }

    followers.textContent = user.followers === null ? "Private" : number.format(user.followers);
    following.textContent = user.following === null ? "Private" : number.format(user.following);
    repos.textContent = number.format(user.repos);
    age.querySelector("span").textContent = user.ageLabel;
    age.querySelector(".track div").style.width = `${(100 * user.age) / maxAge}%`;
    joined.textContent = date.format(user.createdAt);
    joined.title = user.createdAt.toUTCString();
    return row;
}

function compare(a, b) {
    if (sortKey === "login") {
        return ascending ? a.login.localeCompare(b.login) : b.login.localeCompare(a.login);
    }

    const aHidden = a[sortKey] === null;
    const bHidden = b[sortKey] === null;
    if (aHidden !== bHidden) {
        return aHidden ? 1 : -1;
    }

    const difference = a[sortKey] - b[sortKey];
    return (ascending ? difference : -difference) || a.login.localeCompare(b.login);
}

function render() {
    const query = search.value.trim().toLowerCase().replace(/^@/, "");
    const matches = users.filter(user => {
        if (mutuals.ariaPressed === "true" && !user.mutual) {
            return false;
        }
        return user.searchText.includes(query);
    });
    matches.sort(compare);

    const count = number.format(matches.length);
    const total = number.format(users.length);
    $("#total").textContent = matches.length === users.length ? total : `${count} of ${total}`;

    const lastPage = Math.max(0, Math.ceil(matches.length / pageSize) - 1);
    page = Math.min(page, lastPage);
    const start = page * pageSize;
    const end = Math.min(start + pageSize, matches.length);
    const rows = matches.slice(start, end).map((user, i) => makeRow(user, start + i + 1));
    $("tbody").replaceChildren(...rows);
    $("#empty").hidden = matches.length > 0;
    if (!matches.length) {
        $("#empty").textContent = emptyMessage();
    }
    $("footer").hidden = !matches.length;
    $("#range").textContent = `${number.format(start + 1)} - ${number.format(end)} of ${count}`;
    $("#prev").disabled = page === 0;
    $("#next").disabled = end === matches.length;
}

function emptyMessage() {
    if (!progress.hidden) {
        return users.length ? "No matches in the profiles loaded so far." : "Loading the first profiles...";
    }
    if (partialResults) {
        return "Loading stopped. Use Refresh to search all followers.";
    }
    return users.length ? "No followers match your filters." : "No followers yet.";
}

function firstPage() {
    page = 0;
    render();
}

function setSort(key) {
    ascending = key === sortKey ? !ascending : key === "login";
    sortKey = key;
    const order = ascending ? "ascending" : "descending";
    for (const button of sortButtons) {
        button.parentElement.ariaSort = button.dataset.sort === key ? order : "none";
    }
    sortSelect.value = key;
    direction.textContent = ascending ? "Ascending" : "Descending";
    firstPage();
    window.scrollTo(0, 0);
}

for (const button of sortButtons) {
    const key = button.dataset.sort;
    sortSelect.add(new Option(button.textContent, key));
    button.onclick = () => setSort(key);
}
sortSelect.onchange = () => setSort(sortSelect.value);
direction.onclick = () => setSort(sortKey);
search.addEventListener("input", firstPage);
mutuals.onclick = () => {
    mutuals.ariaPressed = mutuals.ariaPressed !== "true";
    firstPage();
};

function changePage(delta) {
    page += delta;
    render();
    window.scrollTo(0, 0);
}

$("#prev").onclick = () => changePage(-1);
$("#next").onclick = () => changePage(1);

function showSnapshot(snapshot) {
    partialResults = !snapshot.updatedAt;
    const today = new Date();
    users = snapshot.users.map(user => {
        const createdAt = new Date(user.createdAt);
        return {
            ...user,
            createdAt,
            age: today - createdAt,
            ageLabel: accountAge(createdAt, today),
            searchText: `${user.login} ${user.name || ""}`.toLowerCase()
        };
    });
    maxAge = Math.max(1, ...users.map(user => user.age));

    const owner = $("#owner");
    owner.href = `https://github.com/${snapshot.login}`;
    owner.querySelector("img").src = snapshot.avatarUrl;
    owner.querySelector("span").textContent = snapshot.login;
    owner.hidden = false;
    document.title = `${snapshot.login}'s GitHub followers`;
    $("#mutuals span").textContent = number.format(users.filter(user => user.mutual).length);
    $("#explorer").hidden = false;
    render();

    if (!snapshot.updatedAt) {
        return;
    }
    const updated = new Date(snapshot.updatedAt);
    status.textContent =
        "Updated " +
        updated.toLocaleString("en-US", {
            month: "short",
            day: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hourCycle: "h23"
        });
}

const tokenKey = "followers.token";
const snapshotKey = "followers.snapshot";
const login = $("#login");
const signInButton = $("#sign-in");
const signOutButton = $("#sign-out");
const error = $("#error");

function showError(cause) {
    error.textContent = cause.message;
    error.hidden = false;
}

function clearSession() {
    localStorage.removeItem(tokenKey);
    localStorage.removeItem(snapshotKey);
}

function showLogin() {
    users = [];
    $("tbody").replaceChildren();
    $("#explorer").hidden = true;
    $("#owner").hidden = true;
    document.title = "GitHub followers";
    status.textContent = "";
    refresh.hidden = true;
    signOutButton.hidden = true;
    login.hidden = false;
}

function cacheSnapshot(snapshot) {
    try {
        localStorage.setItem(snapshotKey, JSON.stringify(snapshot));
    } catch {
        // Large follower lists can exceed the browser's storage quota.
        localStorage.removeItem(snapshotKey);
    }
}

async function loadFollowers(token) {
    refresh.disabled = true;
    error.hidden = true;
    progress.hidden = false;
    progress.removeAttribute("value");
    const keepPrevious = users.length > 0;
    const previousStatus = status.textContent;
    status.textContent = "Loading followers...";

    function onProgress(partial, total) {
        progress.max = total;
        progress.value = partial.users.length;
        status.textContent = `Loading ${number.format(partial.users.length)} of ${number.format(total)}`;
        if (!keepPrevious) {
            showSnapshot(partial);
        }
    }

    try {
        const snapshot = await fetchFollowers(token, onProgress, seconds => {
            status.textContent = `Retrying in ${seconds}s...`;
        });
        progress.hidden = true;
        if (token === localStorage.getItem(tokenKey)) {
            showSnapshot(snapshot);
            cacheSnapshot(snapshot);
        }
    } catch (cause) {
        progress.hidden = true;
        if (token !== localStorage.getItem(tokenKey)) {
            return;
        }
        status.textContent = keepPrevious ? previousStatus : `Loaded ${number.format(users.length)} profiles`;
        if (cause instanceof SignInExpired) {
            clearSession();
            showLogin();
        } else if (partialResults) {
            $("#empty").textContent = emptyMessage();
        }
        showError(cause);
    } finally {
        refresh.disabled = false;
    }
}

async function start() {
    const params = new URLSearchParams(location.search);
    if (params.has("code") || params.has("error")) {
        status.textContent = "Signing in...";
        try {
            const token = await finishSignIn(params);
            clearSession();
            localStorage.setItem(tokenKey, token);
        } catch (cause) {
            showError(cause);
        }
        status.textContent = "";
    }

    const token = localStorage.getItem(tokenKey);
    if (!token) {
        showLogin();
        return;
    }

    signOutButton.hidden = false;
    refresh.hidden = false;
    refresh.onclick = () => loadFollowers(token);

    const cached = localStorage.getItem(snapshotKey);
    if (cached) {
        showSnapshot(JSON.parse(cached));
    } else {
        await loadFollowers(token);
    }
}

signInButton.onclick = async () => {
    error.hidden = true;
    signInButton.disabled = true;
    try {
        await signIn();
    } catch (cause) {
        signInButton.disabled = false;
        showError(cause);
    }
};
signOutButton.onclick = () => {
    clearSession();
    location.reload();
};
window.addEventListener("storage", event => {
    if (event.key === tokenKey) {
        location.reload();
    }
});
setSort("followers");
start();
