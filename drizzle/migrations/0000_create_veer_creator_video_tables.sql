CREATE TABLE public.profiles (
  id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  username text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT profiles_username_format CHECK (username ~ '^[a-z0-9_]{3,24}$')
);
GRANT SELECT ON public.profiles TO anon;
GRANT SELECT, UPDATE ON public.profiles TO authenticated;
GRANT ALL ON public.profiles TO service_role;
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Public can view creator handles" ON public.profiles FOR SELECT TO anon, authenticated USING (true);
CREATE POLICY "Creators update own profile" ON public.profiles FOR UPDATE TO authenticated USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
CREATE UNIQUE INDEX profiles_username_lower_unique ON public.profiles (lower(username));

CREATE FUNCTION public.create_creator_profile() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE requested_username text;
BEGIN
  requested_username := lower(coalesce(new.raw_user_meta_data ->> 'username', ''));
  IF requested_username !~ '^[a-z0-9_]{3,24}$' THEN
    RAISE EXCEPTION 'Username must be 3–24 characters using letters, numbers, or underscores';
  END IF;
  INSERT INTO public.profiles (id, username) VALUES (new.id, requested_username);
  RETURN new;
END;
$$;
CREATE TRIGGER create_creator_profile_after_signup AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.create_creator_profile();

CREATE TABLE public.videos (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid,
  creator_username text NOT NULL,
  title text NOT NULL,
  duration_seconds integer NOT NULL DEFAULT 0 CHECK (duration_seconds >= 0),
  tier text NOT NULL DEFAULT 'standard' CHECK (tier IN ('standard', 'monetized')),
  status text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published')),
  playback_url text,
  cover_key text,
  view_count bigint NOT NULL DEFAULT 0 CHECK (view_count >= 0),
  monetized_views_count bigint NOT NULL DEFAULT 0 CHECK (monetized_views_count >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT ON public.videos TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.videos TO authenticated;
GRANT ALL ON public.videos TO service_role;
ALTER TABLE public.videos ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Anyone can view published videos" ON public.videos FOR SELECT TO anon, authenticated USING (status = 'published' OR creator_id = auth.uid());
CREATE POLICY "Creators add their own videos" ON public.videos FOR INSERT TO authenticated WITH CHECK (creator_id = auth.uid());
CREATE POLICY "Creators edit their own videos" ON public.videos FOR UPDATE TO authenticated USING (creator_id = auth.uid()) WITH CHECK (creator_id = auth.uid());
CREATE POLICY "Creators remove their own videos" ON public.videos FOR DELETE TO authenticated USING (creator_id = auth.uid());

CREATE FUNCTION public.set_video_tier() RETURNS trigger
LANGUAGE plpgsql SET search_path = public
AS $$
BEGIN
  NEW.tier := CASE WHEN NEW.duration_seconds >= 90 THEN 'monetized' ELSE 'standard' END;
  RETURN NEW;
END;
$$;
CREATE TRIGGER derive_video_tier BEFORE INSERT OR UPDATE OF duration_seconds ON public.videos FOR EACH ROW EXECUTE FUNCTION public.set_video_tier();

CREATE TABLE public.views_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_id uuid NOT NULL REFERENCES public.videos(id) ON DELETE CASCADE,
  viewer_id uuid NOT NULL,
  watch_seconds integer NOT NULL DEFAULT 0 CHECK (watch_seconds >= 0),
  monetized_view boolean NOT NULL DEFAULT false,
  ad_impressions integer NOT NULL DEFAULT 0 CHECK (ad_impressions >= 0),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (video_id, viewer_id)
);
GRANT SELECT, INSERT ON public.views_log TO authenticated;
GRANT ALL ON public.views_log TO service_role;
ALTER TABLE public.views_log ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Creators read views for their uploads" ON public.views_log FOR SELECT TO authenticated USING (EXISTS (SELECT 1 FROM public.videos WHERE videos.id = views_log.video_id AND videos.creator_id = auth.uid()));
CREATE POLICY "Signed-in viewers record their own view" ON public.views_log FOR INSERT TO authenticated WITH CHECK (viewer_id = auth.uid() AND ad_impressions = 0);

CREATE FUNCTION public.validate_and_count_view() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE video_duration integer;
DECLARE video_owner uuid;
BEGIN
  SELECT duration_seconds, creator_id INTO video_duration, video_owner FROM public.videos WHERE id = NEW.video_id AND status = 'published';
  IF video_duration IS NULL THEN
    RAISE EXCEPTION 'Video is unavailable';
  END IF;
  NEW.viewer_id := auth.uid();
  IF NEW.viewer_id IS NULL THEN
    RAISE EXCEPTION 'Sign in to record a view';
  END IF;
  NEW.ad_impressions := 0;
  NEW.monetized_view := video_duration >= 90 AND NEW.watch_seconds >= 5;
  IF video_duration >= 90 AND NEW.watch_seconds < 5 THEN
    RAISE EXCEPTION 'Monetized views require at least five watched seconds';
  END IF;
  IF NEW.watch_seconds > 0 THEN
    UPDATE public.videos SET view_count = view_count + 1,
      monetized_views_count = monetized_views_count + CASE WHEN NEW.monetized_view THEN 1 ELSE 0 END
      WHERE id = NEW.video_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER validate_and_count_view_before_insert BEFORE INSERT ON public.views_log FOR EACH ROW EXECUTE FUNCTION public.validate_and_count_view();

CREATE TABLE public.payout_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  creator_id uuid NOT NULL,
  amount_zar numeric(12,2) NOT NULL CHECK (amount_zar >= 350),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'paid', 'rejected')),
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON public.payout_requests TO authenticated;
GRANT ALL ON public.payout_requests TO service_role;
ALTER TABLE public.payout_requests ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Creators read their payout requests" ON public.payout_requests FOR SELECT TO authenticated USING (creator_id = auth.uid());
CREATE POLICY "Creators request their own payouts" ON public.payout_requests FOR INSERT TO authenticated WITH CHECK (creator_id = auth.uid());

CREATE FUNCTION public.validate_payout_request() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE earned numeric(12,2);
DECLARE already_requested numeric(12,2);
BEGIN
  IF NEW.creator_id <> auth.uid() THEN
    RAISE EXCEPTION 'Payout requests must belong to the signed-in creator';
  END IF;
  SELECT coalesce(sum(v.ad_impressions), 0) * 0.025 * 0.70 INTO earned
    FROM public.views_log v JOIN public.videos d ON d.id = v.video_id
    WHERE d.creator_id = NEW.creator_id;
  SELECT coalesce(sum(amount_zar), 0) INTO already_requested
    FROM public.payout_requests WHERE creator_id = NEW.creator_id AND status <> 'rejected';
  IF earned < 350 OR NEW.amount_zar > earned - already_requested THEN
    RAISE EXCEPTION 'Payout requests require at least R350 in available earnings';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER validate_payout_request_before_insert BEFORE INSERT ON public.payout_requests FOR EACH ROW EXECUTE FUNCTION public.validate_payout_request();

INSERT INTO public.videos (id, creator_id, creator_username, title, duration_seconds, tier, status, playback_url, cover_key, view_count, monetized_views_count, created_at) VALUES
  ('3c89eb0c-4552-4b4e-9e21-6b2f1b0a1001', NULL, 'zola.moves', 'A little joy from Jozi ✨', 24, 'standard', 'published', NULL, 'dance', 18200, 0, now() - interval '3 hours'),
  ('3c89eb0c-4552-4b4e-9e21-6b2f1b0a1002', NULL, 'thabo.cooks', 'Sunday lunch, Cape Town style', 96, 'monetized', 'published', NULL, 'cooking', 8940, 0, now() - interval '5 hours'),
  ('3c89eb0c-4552-4b4e-9e21-6b2f1b0a1003', NULL, 'sizwe.skates', 'Durban, you make it look easy', 38, 'standard', 'published', NULL, 'skate', 23100, 0, now() - interval '8 hours');