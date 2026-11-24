import type { Tables } from "@/integrations/supabase/types";
import creatorCooking from "@/assets/feed-creator-cooking.jpg";
import creatorDance from "@/assets/feed-creator-dance.jpg";
import creatorSkate from "@/assets/feed-creator-skate.jpg";
import type { LoopPlayableVideo } from "@/components/LoopVideoPlayer";

const posterByKey: Record<string, string> = {
  dance: creatorDance,
  cooking: creatorCooking,
  skate: creatorSkate,
};

export const demoVideoRows: Tables<"videos">[] = [
  {
    id: "3c89eb0c-4552-4b4e-9e21-6b2f1b0a1001",
    creator_id: null,
    creator_username: "zola.moves",
    title: "A little joy from Jozi ✨",
    duration_seconds: 24,
    tier: "standard",
    status: "published",
    playback_url: null,
    cover_key: "dance",
    view_count: 18200,
    monetized_views_count: 0,
    file_size_bytes: 0,
    created_at: "2026-01-01T12:00:00.000Z",
  },
  {
    id: "3c89eb0c-4552-4b4e-9e21-6b2f1b0a1002",
    creator_id: null,
    creator_username: "thabo.cooks",
    title: "Sunday lunch, Cape Town style",
    duration_seconds: 96,
    tier: "monetized",
    status: "published",
    playback_url: null,
    cover_key: "cooking",
    view_count: 8940,
    monetized_views_count: 0,
    file_size_bytes: 0,
    created_at: "2026-01-01T10:00:00.000Z",
  },
  {
    id: "3c89eb0c-4552-4b4e-9e21-6b2f1b0a1003",
    creator_id: null,
    creator_username: "sizwe.skates",
    title: "Durban, you make it look easy",
    duration_seconds: 38,
    tier: "standard",
    status: "published",
    playback_url: null,
    cover_key: "skate",
    view_count: 23100,
    monetized_views_count: 0,
    file_size_bytes: 0,
    created_at: "2026-01-01T09:00:00.000Z",
  },
];

export function toPlayableVideo(row: Tables<"videos">): LoopPlayableVideo {
  return {
    id: row.id,
    title: row.title,
    creator_id: row.creator_id,
    creator_username: row.creator_username,
    duration_seconds: row.duration_seconds,
    playback_url: row.playback_url,
    poster: posterByKey[row.cover_key ?? ""] ?? creatorDance,
  };
}