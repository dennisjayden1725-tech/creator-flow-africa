# Project memory

## Product intent & audience

- "Creator Flow Africa" — Vite + React app using TanStack tooling (via `@lovable.dev/vite-tanstack-config`).
- Includes a content-creation/upload flow backed by Supabase; recently moved from demo data to live data.

## Brand personality & voice

- Not yet established.

## Visual design & UX direction

- Not yet established.

## Decisions, constraints & rationale

- Package manager: project is designed for **bun** (`bunfig.toml`, `bun.lock`), but deployment environment runs **npm**.
- `.npmrc` with `legacy-peer-deps=true` is required so deployment's `npm install` succeeds; npm 10 otherwise crashes on the peer dependency tree (vitest → @vitejs/plugin-react → vite).
- `bun.lock` is canonical; npm-generated `package-lock.json` should not be committed.
- File uploads go through a Supabase edge function `supabase/functions/get-r2-upload-url/index.ts` (deployed), which depends on Cloudflare R2 secrets set in Supabase.
- App now uses live data with a live-feed wiring; demo/sample data was removed.
- Git commands are blocked in the Bolt workspace; target repo is `dennisjuden...` `dennisjayden1725-tech/creator-flow-africa` (main branch) — pushes require Bolt's GitHub integration or a local clone.
- Build verified working after adding `.npmrc`; no code changes needed.

## Open questions & assumptions

- Whether deployment environment can switch to bun natively (would remove the `.npmrc` workaround).
- Whether `@lovable.dev/vite-tanstack-config` resolves from public npm in all environments.
- Whether the user will connect the GitHub repo via Bolt integration or push from a local clone.
- Confirmation that R2 secrets (access key, secret key, bucket/endpoint) are fully configured in Supabase.