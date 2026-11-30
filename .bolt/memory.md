# Project memory

## Product intent & audience

- Developer-facing Vite + React project using TanStack tooling (inferred from `@lovable.dev/vite-tanstack-config`).

## Brand personality & voice

- Not yet established.

## Visual design & UX direction

- Not yet established.

## Decisions, constraints & rationale

- Package manager: project is designed for **bun** (`bunfig.toml`, `bun.lock`), but deployment environment runs **npm**.
- `.npmrc` with `legacy-peer-deps=true` is required so deployment's `npm install` succeeds; npm 10 otherwise crashes on the complex peer dependency tree (vitest → @vitejs/plugin-react → vite).
- `bun.lock` is the canonical lockfile; npm-generated `package-lock.json` should not be committed to avoid conflicts.
- Build verified working after adding `.npmrc`; no code changes were needed.

## Open questions & assumptions

- Whether deployment environment can be switched to bun natively (would remove the `.npmrc` workaround).
- Whether `@lovable.dev/vite-tanstack-config` resolves from the public npm registry in all environments or requires a scoped registry config.