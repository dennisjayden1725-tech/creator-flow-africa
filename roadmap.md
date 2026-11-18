# Project requirements

- [ ] Build mobile-first Veer short-video feed, watching, creator uploads, and dashboard.
- [x] Add database enforcement for a 30 MB per-video limit and two uploads per creator per rolling 24 hours.
- [x] Add one view per user/device per video per rolling 24 hours; paid-tier views require five watched seconds.
- [ ] Use duration threshold: <90 seconds is banner-only; 90 seconds or longer is 5-second skippable VAST pre-roll plus banner.
- [ ] Apply 70% creator share to all videos and read verified ad impressions; until an ad provider is configured, impressions remain zero.
- [ ] Set off-screen feed videos to preload="none" and add Adsterra-ready banner/Social Bar placements.
- [ ] Connect Cloudflare account access for R2 direct uploads; user declined the connection card, so live storage awaits a connection.
- [ ] Enable payout request at ZAR 350.
- [ ] Add Cloud data tables and row-level access policies.
- [ ] Wire signup with email/password and unique @username only; do not collect bank payout details.
- [ ] Show earnings with an illustrative R25 gross revenue per 1,000 verified ad impressions; do not execute payouts.
- [ ] Validate feed/dashboard interaction and build status; commit changes.
