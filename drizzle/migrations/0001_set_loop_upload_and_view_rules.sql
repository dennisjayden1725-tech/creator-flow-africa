ALTER TABLE public.videos ADD COLUMN file_size_bytes bigint NOT NULL DEFAULT 0;
ALTER TABLE public.videos ADD CONSTRAINT videos_file_size_loop_25mb CHECK (file_size_bytes >= 0 AND file_size_bytes <= 26214400);

CREATE OR REPLACE FUNCTION public.enforce_video_upload_quota() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE recent_uploads integer;
BEGIN
  IF NEW.creator_id IS NULL THEN
    RAISE EXCEPTION 'A signed-in creator is required to upload';
  END IF;
  IF NEW.duration_seconds < 90 THEN
    RAISE EXCEPTION 'Videos must be at least 90 seconds long';
  END IF;
  IF NEW.file_size_bytes > 26214400 THEN
    RAISE EXCEPTION 'Video files must be 25 MB or smaller';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.creator_id::text), hashtext('loop_upload_24h'));
  SELECT count(*) INTO recent_uploads FROM public.videos
    WHERE creator_id = NEW.creator_id AND created_at > now() - interval '24 hours';
  IF recent_uploads >= 2 THEN
    RAISE EXCEPTION 'Creators can upload only two videos every 24 hours';
  END IF;
  NEW.tier := 'monetized';
  RETURN NEW;
END;
$$;
CREATE TRIGGER enforce_video_upload_quota_before_insert
BEFORE INSERT ON public.videos
FOR EACH ROW EXECUTE FUNCTION public.enforce_video_upload_quota();

CREATE TABLE public.video_view_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_id uuid NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  viewer_id uuid,
  viewer_key uuid NOT NULL,
  watch_seconds integer NOT NULL DEFAULT 0 CHECK (watch_seconds >= 0),
  monetized_view boolean NOT NULL DEFAULT false,
  ad_impressions integer NOT NULL DEFAULT 0 CHECK (ad_impressions >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.video_view_events TO anon;
GRANT SELECT, INSERT ON public.video_view_events TO authenticated;
GRANT ALL ON public.video_view_events TO service_role;
ALTER TABLE public.video_view_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Creators read views for their videos" ON public.video_view_events FOR SELECT TO authenticated
USING (EXISTS (SELECT 1 FROM public.videos WHERE videos.id = video_view_events.video_id AND videos.creator_id = auth.uid()));
CREATE POLICY "Visitors record video views" ON public.video_view_events FOR INSERT TO anon
WITH CHECK (viewer_id IS NULL AND ad_impressions = 0);
CREATE POLICY "Signed-in users record video views" ON public.video_view_events FOR INSERT TO authenticated
WITH CHECK ((viewer_id IS NULL OR viewer_id = auth.uid()) AND ad_impressions = 0);
CREATE INDEX video_view_events_video_created_idx ON public.video_view_events (video_id, created_at DESC);
CREATE INDEX video_view_events_viewer_created_idx ON public.video_view_events (viewer_id, created_at DESC);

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
  IF NEW.watch_seconds < 5 THEN
    RAISE EXCEPTION 'A monetized view requires at least five watched seconds';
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
  UPDATE public.videos SET
    view_count = view_count + 1,
    monetized_views_count = monetized_views_count + CASE WHEN NEW.monetized_view THEN 1 ELSE 0 END
    WHERE id = NEW.video_id;
  RETURN NEW;
END;
$$;
CREATE TRIGGER validate_and_count_unique_video_view_before_insert
BEFORE INSERT ON public.video_view_events
FOR EACH ROW EXECUTE FUNCTION public.validate_and_count_unique_video_view();

CREATE OR REPLACE FUNCTION public.validate_payout_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE earned numeric(12,2);
DECLARE already_requested numeric(12,2);
BEGIN
  IF NEW.creator_id <> auth.uid() THEN
    RAISE EXCEPTION 'Payout requests must belong to the signed-in creator';
  END IF;
  SELECT coalesce(sum(v.ad_impressions), 0) * 0.025 * 0.70 INTO earned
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