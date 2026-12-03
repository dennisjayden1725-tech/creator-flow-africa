import type { Tables } from "@/integrations/supabase/types";
import type { LoopPlayableVideo } from "@/components/LoopVideoPlayer";

export function toPlayableVideo(row: Tables<"videos">): LoopPlayableVideo {
  return {
    id: row.id,
    title: row.title,
    creator_id: row.creator_id,
    creator_username: row.creator_username,
    duration_seconds: row.duration_seconds,
    playback_url: row.playback_url,
    poster: null,
  };
}
