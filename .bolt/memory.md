# Project memory

## Product intent & audience

- "Creator Flow Africa" — Vite + React app using TanStack tooling (via `@lovable.dev/vite-tanstack-config`), backed by Supabase.
- Content-creation/upload platform: viewers watch for free; ONLY creators earn (70% ad revenue share on videos ≥60 seconds). Watch-to-earn framing is explicitly removed.
- Current tagline: "Create. Upload. Get paid." (applied across header, hero, footer, login, page titles).

## Brand personality & voice

- Creator-first, monetization-focused messaging; earning language reserved for creators only, never viewers.

## Visual design & UX direction

- TikTok-style UX pattern preferred: right-side vertical action rail on every video card and watch page (like heart with live counter, share arrow, download icon).
- Prominent accent for primary upload actions: bright blue `#2563EB` (`bg-blue-600 text-white`) for the Upload button in desktop sidebar and mobile bottom nav.
- Share UI: clean TikTok-style menu with "Copy Link", "Share to WhatsApp", and native mobile share ("More options…").
- Downloads save the actual `.mp4` file named after the video title.

## Decisions, constraints & rationale

- Package manager: project is designed for **bun** (`bunfig.toml`, `bun.lock`), but deployment runs **npm**; `.npmrc` with `legacy-peer-deps=true` required (npm 10 otherwise crashes on vitest → @vitejs/plugin-react → vite peer tree). `bun.lock` is canonical; do not commit `package-lock.json`.
- File uploads go through deployed Supabase edge function `supabase/functions/get-r2-upload-url/index.ts`, which depends on Cloudflare R2 secrets set in Supabase. Home feed reads real videos from the Supabase `videos` table; demo data removed.
- Likes: added a dedicated likes table plus a like-counter column; generated Supabase types were updated to match. Signed-in users can like; others are prompted to sign in. Counter accuracy handled by the database.
- Action rail is a shared component used by both Home Feed and watch page (replaced older like/share buttons).
- Git is blocked in the Bolt workspace; repo `dennisjayden1725-tech/creator-flow-africa` (main) pushes require Bolt's GitHub integration or a local clone. Latest changes (tagline, blue buttons, action rail, likes table) are saved locally but not yet pushed.
- Build and tests verified passing after these changes.

## Open questions & assumptions

- Whether deployment can switch to bun natively (removing the `.npmrc` workaround).
- Whether `@lovable.dev/vite-tanstack-config` resolves from public npm in all environments.
- Whether the user will connect the GitHub repo via Bolt integration or push from a local clone.
- Confirmation that R2 secrets (access key, secret key, bucket/endpoint) are configured in Supabase — required for uploads/downloads in live use.