# Project requirements

- [ ] Build mobile-first Veer short-video feed, watching, creator uploads, and dashboard.
- [ ] Enforce a 30 MB per-video upload limit and no more than 2 uploads per creator per rolling 24 hours.
- [ ] Use duration threshold: <90 seconds is banner-only; 90 seconds or longer is 5-second skippable VAST pre-roll plus banner.
- [ ] Apply 70% creator share to all videos and record monetized views only after at least 5 watched seconds.
- [ ] Count at most one view per user/device per video per 24 hours using local storage plus database logging.
- [ ] Set off-screen feed videos to preload="none" and add Adsterra-ready banner/Social Bar placements.
- [ ] Prepare Cloudflare R2 direct-upload signing; live storage waits for the user’s R2 credentials.
- [ ] Enable payout request at ZAR 350.
- [ ] Add Cloud data tables and row-level access policies.
- [ ] Wire signup with email/password and unique @username only; do not collect bank payout details.
- [ ] Show earnings with an illustrative R25 gross revenue per 1,000 verified ad impressions; do not execute payouts.
- [ ] Validate feed/dashboard interaction and build status; commit changes.
