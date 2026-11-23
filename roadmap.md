# Loop requirements

- [ ] Rename platform presentation to Loop and apply tagline “Keep watching. Keep earning.”
- [ ] Build mobile-first public creator feed and watch pages, sign-in, upload, and creator dashboard.
- [ ] Enforce a 25 MB upload cap, minimum upload duration of 90 seconds, and two uploads per creator per rolling 24 hours.
- [ ] Securely sign direct Cloudflare R2 uploads and save the resulting public MP4 URL to videos.playback_url; use TanStack server functions, not Supabase Edge Functions.
- [ ] Request the five named R2 settings through the secure secret form after the signing endpoint is implemented; one credential pasted in chat must be rotated first.
- [ ] Keep feed video preload set to none off-screen and provide Adsterra-ready banners, Social Bar slots, and 5-second skippable VAST pre-roll for 90-second videos.
- [ ] Block views and ads for creators watching their own uploads; count one view per user/device per video per rolling 24 hours.
- [ ] Count a monetized view only after 5 seconds of active playback while the tab is visible.
- [ ] Preserve 70% creator share and R350 payout threshold; show the provisional R25/1,000-impression estimate until real ad reporting exists.
- [ ] Add tests for the 25 MB cap, 90-second minimum, and 2-per-24-hour upload limit; verify preview, then commit.
