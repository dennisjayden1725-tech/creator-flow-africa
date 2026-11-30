/*
# Loop — Complete final schema with R2 uploads, bank EFT, and 60s monetization

## Overview
Consolidates all previous migrations (0000–0003) into one clean schema for the
Loop creator video platform. Key changes from prior versions:
- Minimum video duration for monetization lowered from 90s to 60s.
- profiles table now stores South African bank EFT payout details.
- Earnings calculation corrected to 25 ZAR CPM × 70% creator share.
- Supports mp4 / mov / webm uploads via Cloudflare R2 presigned URLs.

## Tables created
1. profiles — creator profiles with unique @username and bank EFT details
   - id (uuid PK → auth.users), username (unique, 3–24 chars)
   - bank_holder, bank_name, account_number, branch_code (nullable EFT fields)
   - created_at
2. videos — uploaded creator videos
   - id, creator_id, creator_username, title, duration_seconds
   - tier (standard|monetized — auto: >=60s = monetized), status (draft|published)
   - playback_url (public R2 URL), cover_key (R2 object key), file_size_bytes
   - view_count, monetized_views_count, created_at
3. video_view_events — deduplicated view records (1 per device/user per 24h)
   - video_id, viewer_id, viewer_key, watch_seconds, monetized_view, ad_impressions
4. video_watch_sessions — active watch sessions for session-based view tracking
   - video_id, viewer_id, viewer_key, started_at, consumed_at
5. payout_requests — creator payout requests (min R350)
   - creator_id, amount_zar, status (pending|paid|rejected)

## Security (RLS + grants)
- profiles: public SELECT on handles; authenticated UPDATE (column-restricted) on own row
- videos: public SELECT on published; authenticated CRUD on own videos
- video_view_events: creator SELECT on their videos' events; no direct INSERT/UPDATE/DELETE
  for anon/authenticated (all writes go through SECURITY DEFINER RPC functions)
- video_watch_sessions: service_role only (managed via RPC functions)
- payout_requests: authenticated SELECT/INSERT on own requests

## Functions
- create_creator_profile() — SECURITY DEFINER trigger: auto-creates profile on signup
- set_video_tier() — trigger: sets tier = monetized when duration_seconds >= 60
- validate_and_count_unique_video_view() — SECURITY DEFINER trigger: dedup, self-view
  block, 5s threshold for monetized views, increments video counters
- start_video_watch_session(p_video_id, p_viewer_key) — SECURITY DEFINER RPC: creates
  a watch session after checking 24h dedup and self-view
- finish_video_watch_session(p_watch_session_id, p_watch_seconds) — SECURITY DEFINER RPC:
  records a view event if elapsed/Watched seconds meet the threshold
- validate_payout_request() — SECURITY DEFINER trigger: verifies >= R350 available
  earnings (monetized_views × 25 × 0.70 / 1000 minus pending requests)

## Seed data
Three demo videos (creator_id = NULL, no playback_url) so the feed isn't empty
before real creators upload.
*/

-- ==========================================================
-- PROFILES
-- ==========================================================
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username text NOT NULL,
  bank_holder text,
  bank_name text,
  account_number text,
  branch_code text,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_username_format CHECK (username ~ '^[a-z0-9_]{3,24}$')
);

CREATE UNIQUE INDEX IF NOT EXISTS profiles_username_lower_unique
  ON public.profiles (lower(username));

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.profiles TO anon, authenticated;
GRANT UPDATE (username, bank_holder, bank_name, account_number, branch_code) ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;

DROP POLICY IF EXISTS "Public can view creator handles" ON public.profiles;
CREATE POLICY "Public can view creator handles"
  ON public.profiles FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Creators update own profile" ON public.profiles;
CREATE POLICY "Creators update own profile"
  ON public.profiles FOR UPDATE TO authenticated
  USING (auth.uid() = id) WITH CHECK (auth.uid() = id);

-- Auto-create profile on signup
CREATE OR REPLACE FUNCTION public.create_creator_profile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE requested_username text;
BEGIN
  requested_username := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
  IF requested_username !~ '^[a-z0-9_]{3,24}$' THEN
    RAISE EXCEPTION 'Username must be 3-24 characters using letters, numbers, or underscores';
  END IF;
  INSERT INTO public.profiles (id, username) VALUES (new.id, requested_username);
  RETURN new;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.create_creator_profile() FROM PUBLIC;

DROP TRIGGER IF EXISTS create_creator_profile_after_signup ON auth.users;
CREATE TRIGGER create_creator_profile_after_signup
  AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.create_creator_profile();

-- ==========================================================
-- VIDEOS
-- ==========================================================
CREATE TABLE IF NOT EXISTS public.videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid,
  creator_username text NOT NULL,
  title text NOT NULL,
  duration_seconds integer NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  tier text NOT NULL DEFAULT 'standard' CHECK (tier IN ('standard', 'monetized')),
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
  playback_url text,
  cover_key text,
  file_size_bytes bigint NOT NULL DEFAULT 0 CHECK (file_size_bytes >= 0),
  view_count bigint NOT NULL DEFAULT 0 CHECK (view_count >= 0),
  monetized_views_count bigint NOT NULL DEFAULT 0 CHECK (monetized_views_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS videos_created_at_idx ON public.videos (created_at DESC);
CREATE INDEX IF NOT EXISTS videos_creator_id_created_at_idx ON public.videos (creator_id, created_at DESC);

ALTER TABLE public.videos ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.videos TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE ON public.videos TO authenticated;
GRANT ALL ON public.videos TO service_role;

DROP POLICY IF EXISTS "Anyone can view published videos" ON public.videos;
CREATE POLICY "Anyone can view published videos"
  ON public.videos FOR SELECT TO anon, authenticated
  USING (status = 'published' OR creator_id = auth.uid());

DROP POLICY IF EXISTS "Creators add their own videos" ON public.videos;
CREATE POLICY "Creators add their own videos"
  ON public.videos FOR INSERT TO authenticated
  WITH CHECK (creator_id = auth.uid());

DROP POLICY IF EXISTS "Creators edit their own videos" ON public.videos;
CREATE POLICY "Creators edit their own videos"
  ON public.videos FOR UPDATE TO authenticated
  USING (creator_id = auth.uid()) WITH CHECK (creator_id = auth.uid());

DROP POLICY IF EXISTS "Creators remove their own videos" ON public.videos;
CREATE POLICY "Creators remove their own videos"
  ON public.videos FOR DELETE TO authenticated
  USING (creator_id = auth.uid());

-- Auto-derive tier: >= 60s = monetized
CREATE OR REPLACE FUNCTION public.set_video_tier() RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  NEW.tier := CASE WHEN NEW.duration_seconds >= 60 THEN 'monetized' ELSE 'standard' END;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.set_video_tier() FROM PUBLIC;

DROP TRIGGER IF EXISTS derive_video_tier ON public.videos;
CREATE TRIGGER derive_video_tier
  BEFORE INSERT OR UPDATE OF duration_seconds ON public.videos
  FOR EACH ROW EXECUTE FUNCTION public.set_video_tier();

-- ==========================================================
-- VIDEO VIEW EVENTS (deduplicated view records)
-- ==========================================================
CREATE TABLE IF NOT EXISTS public.video_view_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_id uuid NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  viewer_id uuid,
  viewer_key uuid NOT NULL,
  watch_seconds integer NOT NULL DEFAULT 0 CHECK (watch_seconds >= 0),
  monetized_view boolean NOT NULL DEFAULT false,
  ad_impressions integer NOT NULL DEFAULT 0 CHECK (ad_impressions >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS video_view_events_video_created_idx
  ON public.video_view_events (video_id, created_at DESC);
CREATE INDEX IF NOT EXISTS video_view_events_viewer_key_idx
  ON public.video_view_events (viewer_key);

ALTER TABLE public.video_view_events ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON public.video_view_events TO authenticated;
GRANT ALL ON public.video_view_events TO service_role;
REVOKE INSERT, UPDATE, DELETE ON public.video_view_events FROM anon, authenticated;

DROP POLICY IF EXISTS "Creators read views for their uploads" ON public.video_view_events;
CREATE POLICY "Creators read views for their uploads"
  ON public.video_view_events FOR SELECT TO authenticated
  USING (EXISTS (SELECT 1 FROM public.videos WHERE videos.id = video_view_events.video_id AND videos.creator_id = auth.uid()));

-- Trigger: validate uniqueness + count
CREATE OR REPLACE FUNCTION public.validate_and_count_unique_video_view() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE video_duration integer;
DECLARE duplicate_view boolean;
DECLARE lock_identity text;
BEGIN
  SELECT duration_seconds INTO video_duration FROM public.videos
    WHERE id = NEW.video_id AND status = 'published';
  IF video_duration IS NULL THEN
    RAISE EXCEPTION 'Video is unavailable';
  END IF;
  NEW.viewer_id := auth.uid();
  NEW.created_at := now();
  NEW.ad_impressions := 0;
  IF video_duration >= 60 AND NEW.watch_seconds < 5 THEN
    RAISE EXCEPTION 'A monetized view requires at least five watched seconds';
  END IF;
  IF video_duration < 60 AND NEW.watch_seconds < 1 THEN
    RAISE EXCEPTION 'A short-video view requires at least one watched second';
  END IF;
  NEW.monetized_view := video_duration >= 60 AND NEW.watch_seconds >= 5;
  lock_identity := coalesce(NEW.viewer_id::text, NEW.viewer_key::text);
  PERFORM pg_advisory_xact_lock(hashtext(NEW.video_id::text), hashtext(lock_identity));
  SELECT EXISTS (
    SELECT 1 FROM public.video_view_events existing
    WHERE existing.video_id = NEW.video_id
      AND existing.created_at > now() - interval '24 hours'
      AND (existing.viewer_key = NEW.viewer_key OR (NEW.viewer_id IS NOT NULL AND existing.viewer_id = NEW.viewer_id))
  ) INTO duplicate_view;
  IF duplicate_view THEN
    RAISE EXCEPTION 'This view was already counted within the last 24 hours';
  END IF;
  IF NEW.viewer_id IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.videos WHERE id = NEW.video_id AND creator_id = NEW.viewer_id
  ) THEN
    RAISE EXCEPTION 'Creators cannot earn views from their own videos';
  END IF;
  UPDATE public.videos SET
    view_count = view_count + 1,
    monetized_views_count = monetized_views_count + CASE WHEN NEW.monetized_view THEN 1 ELSE 0 END
    WHERE id = NEW.video_id;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.validate_and_count_unique_video_view() FROM PUBLIC;

DROP TRIGGER IF EXISTS validate_and_count_unique_video_view_before_insert ON public.video_view_events;
CREATE TRIGGER validate_and_count_unique_video_view_before_insert
  BEFORE INSERT ON public.video_view_events
  FOR EACH ROW EXECUTE FUNCTION public.validate_and_count_unique_video_view();

-- ==========================================================
-- VIDEO WATCH SESSIONS
-- ==========================================================
CREATE TABLE IF NOT EXISTS public.video_watch_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_id uuid NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  viewer_id uuid,
  viewer_key uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz
);

ALTER TABLE public.video_watch_sessions ENABLE ROW LEVEL SECURITY;
GRANT ALL ON public.video_watch_sessions TO service_role;

-- ==========================================================
-- RPC: start_video_watch_session
-- ==========================================================
CREATE OR REPLACE FUNCTION public.start_video_watch_session(p_video_id uuid, p_viewer_key uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE current_user_id uuid := auth.uid();
DECLARE video_owner uuid;
DECLARE video_status text;
DECLARE viewer_identity text;
DECLARE has_recent_view boolean;
DECLARE session_id uuid := gen_random_uuid();
BEGIN
  SELECT creator_id, status INTO video_owner, video_status FROM public.videos WHERE id = p_video_id;
  IF video_status IS DISTINCT FROM 'published' THEN
    RAISE EXCEPTION 'Video is unavailable';
  END IF;
  IF current_user_id IS NOT NULL AND video_owner = current_user_id THEN
    RAISE EXCEPTION 'Creators cannot view their own videos for credit';
  END IF;
  viewer_identity := coalesce(current_user_id::text, p_viewer_key::text);
  PERFORM pg_advisory_xact_lock(hashtext(p_video_id::text), hashtext(viewer_identity));
  SELECT EXISTS (
    SELECT 1 FROM public.video_view_events existing
    WHERE existing.video_id = p_video_id
      AND existing.created_at > now() - interval '24 hours'
      AND (existing.viewer_key = p_viewer_key OR (current_user_id IS NOT NULL AND existing.viewer_id = current_user_id))
  ) INTO has_recent_view;
  IF has_recent_view THEN
    RAISE EXCEPTION 'A view for this video was already counted in the last 24 hours';
  END IF;
  INSERT INTO public.video_watch_sessions (id, video_id, viewer_id, viewer_key)
    VALUES (session_id, p_video_id, current_user_id, p_viewer_key);
  RETURN session_id;
END;
$$;
REVOKE ALL ON FUNCTION public.start_video_watch_session(uuid, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.start_video_watch_session(uuid, uuid) TO anon, authenticated;

-- ==========================================================
-- RPC: finish_video_watch_session
-- ==========================================================
CREATE OR REPLACE FUNCTION public.finish_video_watch_session(p_watch_session_id uuid, p_watch_seconds integer) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE session_row public.video_watch_sessions%ROWTYPE;
DECLARE current_user_id uuid := auth.uid();
DECLARE video_duration integer;
DECLARE video_owner uuid;
DECLARE elapsed_seconds integer;
DECLARE required_seconds integer;
DECLARE event_id uuid;
DECLARE viewer_identity text;
BEGIN
  SELECT * INTO session_row FROM public.video_watch_sessions WHERE id = p_watch_session_id FOR UPDATE;
  IF NOT FOUND OR session_row.consumed_at IS NOT NULL THEN
    RAISE EXCEPTION 'Watch session is missing or already counted';
  END IF;
  IF session_row.viewer_id IS DISTINCT FROM current_user_id THEN
    RAISE EXCEPTION 'Watch session does not belong to this viewer';
  END IF;
  SELECT duration_seconds, creator_id INTO video_duration, video_owner
    FROM public.videos WHERE id = session_row.video_id AND status = 'published';
  IF video_duration IS NULL THEN
    RAISE EXCEPTION 'Video is unavailable';
  END IF;
  IF current_user_id IS NOT NULL AND video_owner = current_user_id THEN
    RAISE EXCEPTION 'Creators cannot view their own videos for credit';
  END IF;
  required_seconds := 1;
  IF video_duration >= 60 THEN required_seconds := 5; END IF;
  elapsed_seconds := floor(extract(epoch FROM now() - session_row.started_at))::integer;
  IF elapsed_seconds < required_seconds OR p_watch_seconds < required_seconds THEN
    RAISE EXCEPTION 'Keep the video playing in a visible tab until it reaches the view threshold';
  END IF;
  viewer_identity := coalesce(current_user_id::text, session_row.viewer_key::text);
  PERFORM pg_advisory_xact_lock(hashtext(session_row.video_id::text), hashtext(viewer_identity));
  INSERT INTO public.video_view_events (video_id, viewer_id, viewer_key, watch_seconds, monetized_view, ad_impressions)
    VALUES (session_row.video_id, session_row.viewer_id, session_row.viewer_key,
      least(p_watch_seconds, elapsed_seconds), video_duration >= 60, 0)
    RETURNING id INTO event_id;
  UPDATE public.video_watch_sessions SET consumed_at = now() WHERE id = session_row.id;
  RETURN event_id;
END;
$$;
REVOKE ALL ON FUNCTION public.finish_video_watch_session(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finish_video_watch_session(uuid, integer) TO anon, authenticated;

-- ==========================================================
-- PAYOUT REQUESTS
-- ==========================================================
CREATE TABLE IF NOT EXISTS public.payout_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL,
  amount_zar numeric(12,2) NOT NULL CHECK (amount_zar >= 350),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS payout_requests_creator_id_idx ON public.payout_requests (creator_id);

ALTER TABLE public.payout_requests ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT ON public.payout_requests TO authenticated;
GRANT ALL ON public.payout_requests TO service_role;

DROP POLICY IF EXISTS "Creators read their payout requests" ON public.payout_requests;
CREATE POLICY "Creators read their payout requests"
  ON public.payout_requests FOR SELECT TO authenticated
  USING (creator_id = auth.uid());

DROP POLICY IF EXISTS "Creators request their own payouts" ON public.payout_requests;
CREATE POLICY "Creators request their own payouts"
  ON public.payout_requests FOR INSERT TO authenticated
  WITH CHECK (creator_id = auth.uid());

-- Trigger: validate payout has enough earnings
CREATE OR REPLACE FUNCTION public.validate_payout_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE earned numeric(12,2);
DECLARE already_requested numeric(12,2);
BEGIN
  IF NEW.creator_id <> auth.uid() THEN
    RAISE EXCEPTION 'Payout requests must belong to the signed-in creator';
  END IF;
  SELECT count(*) FILTER (WHERE v.monetized_view) * 25.0 * 0.70 / 1000.0 INTO earned
    FROM public.video_view_events v JOIN public.videos d ON d.id = v.video_id
    WHERE d.creator_id = NEW.creator_id;
  SELECT coalesce(sum(amount_zar), 0) INTO already_requested
    FROM public.payout_requests WHERE creator_id = NEW.creator_id AND status <> 'rejected';
  IF earned < 350 OR NEW.amount_zar > earned - already_requested THEN
    RAISE EXCEPTION 'Payout requests require at least R350 in available earnings';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE EXECUTE ON FUNCTION public.validate_payout_request() FROM PUBLIC;

DROP TRIGGER IF EXISTS validate_payout_request_before_insert ON public.payout_requests;
CREATE TRIGGER validate_payout_request_before_insert
  BEFORE INSERT ON public.payout_requests
  FOR EACH ROW EXECUTE FUNCTION public.validate_payout_request();

-- ==========================================================
-- SEED: Demo videos for the feed (idempotent)
-- ==========================================================
INSERT INTO public.videos (id, creator_id, creator_username, title, duration_seconds, tier, status, playback_url, cover_key, file_size_bytes, view_count, monetized_views_count, created_at) VALUES
  ('3c89eb0c-4552-4b4e-9e21-6b2f1b0a1001', NULL, 'zola.moves', 'A little joy from Jozi', 24, 'standard', 'published', NULL, 'dance', 0, 18200, 0, now() - interval '3 hours'),
  ('3c89eb0c-4552-4b4e-9e21-6b2f1b0a1002', NULL, 'thabo.cooks', 'Sunday lunch, Cape Town style', 96, 'monetized', 'published', NULL, 'cooking', 0, 8940, 0, now() - interval '5 hours'),
  ('3c89eb0c-4552-4b4e-9e21-6b2f1b0a1003', NULL, 'sizwe.skates', 'Durban, you make it look easy', 38, 'standard', 'published', NULL, 'skate', 0, 23100, 0, now() - interval '8 hours')
ON CONFLICT (id) DO NOTHING;