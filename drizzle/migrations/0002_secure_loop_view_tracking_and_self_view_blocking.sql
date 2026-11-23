CREATE TABLE public.video_watch_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_id uuid NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  viewer_id uuid,
  viewer_key uuid NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  consumed_at timestamptz
);
GRANT ALL ON public.video_watch_sessions TO service_role;
ALTER TABLE public.video_watch_sessions ENABLE ROW LEVEL SECURITY;

REVOKE INSERT ON public.video_view_events FROM anon, authenticated;
DROP POLICY "Visitors record video views" ON public.video_view_events;
DROP POLICY "Signed-in users record video views" ON public.video_view_events;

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
  IF video_duration >= 90 AND NEW.watch_seconds < 5 THEN
    RAISE EXCEPTION 'A monetized view requires at least five watched seconds';
  END IF;
  IF video_duration < 90 AND NEW.watch_seconds < 1 THEN
    RAISE EXCEPTION 'A short-video view requires at least one watched second';
  END IF;
  NEW.monetized_view := video_duration >= 90 AND NEW.watch_seconds >= 5;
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

CREATE FUNCTION public.start_video_watch_session(p_video_id uuid, p_viewer_key uuid) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE current_user_id uuid := auth.uid();
DECLARE video_owner uuid;
DECLARE video_status text;
DECLARE viewer_identity text;
DECLARE has_recent_view boolean;
DECLARE session_id uuid := gen_random_uuid();
BEGIN
  SELECT creator_id, status INTO video_owner, video_status
    FROM public.videos WHERE id = p_video_id;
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

CREATE FUNCTION public.finish_video_watch_session(p_watch_session_id uuid, p_watch_seconds integer) RETURNS uuid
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
  SELECT * INTO session_row FROM public.video_watch_sessions
    WHERE id = p_watch_session_id FOR UPDATE;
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
  IF video_duration >= 90 THEN
    required_seconds := 5;
  END IF;
  elapsed_seconds := floor(extract(epoch FROM now() - session_row.started_at))::integer;
  IF elapsed_seconds < required_seconds OR p_watch_seconds < required_seconds THEN
    RAISE EXCEPTION 'Keep the video playing in a visible tab until it reaches the view threshold';
  END IF;
  viewer_identity := coalesce(current_user_id::text, session_row.viewer_key::text);
  PERFORM pg_advisory_xact_lock(hashtext(session_row.video_id::text), hashtext(viewer_identity));
  INSERT INTO public.video_view_events (video_id, viewer_id, viewer_key, watch_seconds, monetized_view, ad_impressions)
    VALUES (session_row.video_id, session_row.viewer_id, session_row.viewer_key,
      least(p_watch_seconds, elapsed_seconds), video_duration >= 90, 0)
    RETURNING id INTO event_id;
  UPDATE public.video_watch_sessions SET consumed_at = now() WHERE id = session_row.id;
  RETURN event_id;
END;
$$;
REVOKE ALL ON FUNCTION public.finish_video_watch_session(uuid, integer) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.finish_video_watch_session(uuid, integer) TO anon, authenticated;

CREATE OR REPLACE FUNCTION public.validate_payout_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE earned numeric(12,2);
DECLARE already_requested numeric(12,2);
BEGIN
  IF NEW.creator_id <> auth.uid() THEN
    RAISE EXCEPTION 'Payout requests must belong to the signed-in creator';
  END IF;
  SELECT coalesce(count(*) FILTER (WHERE v.monetized_view), 0) * 0.025 * 0.70 / 1000 INTO earned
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