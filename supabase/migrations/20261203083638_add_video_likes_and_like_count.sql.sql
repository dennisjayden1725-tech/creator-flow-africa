/*
# Video likes with automatic counters

1. New Tables
- `video_likes`
  - `id` (uuid, primary key, auto-generated)
  - `video_id` (uuid, not null, references `videos.id`; a like belongs to one video)
  - `user_id` (uuid, not null, defaults to the signed-in user, references `auth.users.id`; who liked)
  - `created_at` (timestamp, defaults to now)
  - One like per user per video, enforced by a unique constraint on (`video_id`, `user_id`).

2. Modified Tables
- `videos`: new column `like_count` (bigint, not null, default 0) — the public like
  counter shown on video cards. Kept in sync automatically by a database trigger
  whenever a like is added or removed, so the app never writes to it directly.

3. Security
- Enable RLS on `video_likes`.
- Anyone (signed in or not) can READ likes, so like counts are public like view counts.
- Only signed-in users can INSERT or DELETE likes, and only their own (user_id must
  match the caller); inserts and deletes are what toggling a like uses.
- Grant SELECT to anon + authenticated; INSERT and DELETE to authenticated only.
- The sync trigger function is SECURITY DEFINER with a locked search_path and is not
  callable directly (EXECUTE revoked from public).

4. Important notes
- Non-destructive change: only adds a table and a column.
- Viewers do not need an account to see counts, only to like.
*/

CREATE TABLE IF NOT EXISTS video_likes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  video_id uuid NOT NULL REFERENCES videos(id) ON DELETE CASCADE,
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (video_id, user_id)
);

ALTER TABLE videos ADD COLUMN IF NOT EXISTS like_count bigint NOT NULL DEFAULT 0 CHECK (like_count >= 0);

ALTER TABLE video_likes ENABLE ROW LEVEL SECURITY;

GRANT SELECT ON video_likes TO anon, authenticated;
GRANT INSERT, DELETE ON video_likes TO authenticated;
GRANT SELECT (like_count) ON videos TO anon, authenticated;

DROP POLICY IF EXISTS "Anyone can read video likes" ON video_likes;
CREATE POLICY "Anyone can read video likes"
ON video_likes FOR SELECT
TO anon, authenticated
USING (true);

DROP POLICY IF EXISTS "Users can like as themselves" ON video_likes;
CREATE POLICY "Users can like as themselves"
ON video_likes FOR INSERT
TO authenticated
WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can remove own likes" ON video_likes;
CREATE POLICY "Users can remove own likes"
ON video_likes FOR DELETE
TO authenticated
USING (auth.uid() = user_id);

CREATE OR REPLACE FUNCTION public.sync_video_like_count() RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF (TG_OP = 'INSERT') THEN
    UPDATE videos SET like_count = like_count + 1 WHERE id = NEW.video_id;
  ELSIF (TG_OP = 'DELETE') THEN
    UPDATE videos SET like_count = GREATEST(like_count - 1, 0) WHERE id = OLD.video_id;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS video_likes_sync_count ON video_likes;
CREATE TRIGGER video_likes_sync_count
AFTER INSERT OR DELETE ON video_likes
FOR EACH ROW EXECUTE FUNCTION public.sync_video_like_count();

REVOKE EXECUTE ON FUNCTION public.sync_video_like_count() FROM PUBLIC, anon, authenticated;
