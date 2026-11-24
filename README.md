# Creator Flow Africa

Copy this prompt:
"Build a mobile-first vertical short-form video platform web app (similar to TikTok/YouTube Shorts web) designed for African creators. Use a sleek dark-mode UI with high contrast and fast mobile loading.
Core Features & Pages:
1. Home Feed (/): A vertical scrolling feed showing uploaded videos with creator username, title, view counter, like button, share button (copies direct link), and a 'Founding Creator' badge.
2. Authentication (/login): Simple email/password sign-up and login using Supabase Auth, allowing users to pick a unique @username and payout method (South African Bank EFT details).
3. Video Upload Page (/upload): Allow logged-in creators to select a video file (max 100MB), enter a title, and upload directly to Bunny Stream via API. Automatically detect the video's duration in seconds:
	• If duration is less than 90 seconds, tag it as standard (Unpaid Viral Tier).
	• If duration is 90 seconds or longer, tag it as monetized (Paid Creator Tier — 70% Revenue Share).
4. Video Watch & Ad Logic:
	• On standard videos (< 90s), render a clean sticky bottom banner ad container (id="banner-ad-slot") and a companion banner below the player.
	• On monetized videos (90s+), integrate Fluid Player (open-source HTML5 player) configured with a 5-second skippable VAST pre-roll ad slot before the video starts, plus a banner slot below the player.
	• Only increment the monetized view count in Supabase after a user watches at least 5 seconds of the video.
5. Creator Dashboard (/dashboard): Show each creator their uploaded videos, total views, monetized views (90s+), and estimated earnings in South African Rand (ZAR) calculated dynamically from recorded ad impressions (at a 70% creator share), plus a 'Request Payout' button enabled once their balance reaches R350.
Set up clean Supabase database tables (profiles, videos, views_log) with Row Level Security policies."

This project was built with [Lovable](https://lovable.dev).

## Build with Lovable

Continue developing this project in the [Lovable editor](https://lovable.dev/projects/f684ce9d-71b1-4387-bd38-35faf0a1d16a).

- **Ship faster**: describe what you want to build and Lovable handles the code.
- **Stay in sync**: every change made in Lovable is committed straight to this repository.
- **Full ownership**: this code is yours. Push to `main` on GitHub and your changes sync back into Lovable, ready for your next prompt.

## Development

Prefer working locally? You need Node.js and npm — [install with nvm](https://github.com/nvm-sh/nvm#installing-and-updating).

```sh
git clone <this-repository-url>
cd <repository-name>
npm i
npm run dev
```
