import { writeFile } from "node:fs/promises";

const clientId = process.env.PUBLIC_GITHUB_CLIENT_ID;
const redirectUri = process.env.PUBLIC_GITHUB_REDIRECT_URI;

if (!clientId || !redirectUri) {
    throw new Error("Set PUBLIC_GITHUB_CLIENT_ID and PUBLIC_GITHUB_REDIRECT_URI before building.");
}

const callback = new URL(redirectUri);
if (callback.search || callback.hash) {
    throw new Error("PUBLIC_GITHUB_REDIRECT_URI must be the site URL without a query string or fragment.");
}

await writeFile(
    new URL("./public/env.js", import.meta.url),
    `export const clientId = ${JSON.stringify(clientId)};
export const redirectUri = ${JSON.stringify(callback.href)};
`
);
