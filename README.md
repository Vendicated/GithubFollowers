# GitHub followers

Search your GitHub followers, filter by mutuals, and sort by account age, follower count, or public repos.

![](./dashboard.png)

## Run locally

1. [Register a GitHub OAuth app](https://github.com/settings/applications/new) with `http://127.0.0.1:4173/` as both the homepage and callback URL.
2. Copy `.dev.vars.example` to `.dev.vars` and fill in `PUBLIC_GITHUB_CLIENT_ID` and `GITHUB_CLIENT_SECRET`.
3. With Node.js 22+ and pnpm, run `pnpm install` and `pnpm dev`. Open [the local site](http://127.0.0.1:4173/).

## Deploy to Cloudflare Workers

1. Set the GitHub OAuth callback to the production HTTPS URL, including the trailing slash.
2. Connect the repo to [Workers Builds](https://developers.cloudflare.com/workers/ci-cd/builds/) as `github-followers`. Leave the build command blank and set the deploy command to `pnpm exec wrangler deploy`.
3. Under **Settings > Build > Build variables and secrets**, set `PUBLIC_GITHUB_CLIENT_ID` and `PUBLIC_GITHUB_REDIRECT_URI` to the production client ID and callback URL.
4. Under **Settings > Variables and Secrets**, add `GITHUB_CLIENT_SECRET` as a secret and deploy.
