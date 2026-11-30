import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link, useParams } from "@tanstack/react-router";
import { ArrowLeft, BadgeCheck, Heart, Share2 } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoopVideoPlayer } from "@/components/LoopVideoPlayer";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { demoVideoRows, toPlayableVideo } from "@/lib/feed-data";

export const Route = createFileRoute("/watch/$videoId")({
  head: () => ({
    meta: [
      { title: "Watch on Loop" },
      { name: "description", content: "Watch this video on Loop. Keep watching. Keep earning." },
    ],
  }),
  component: WatchPage,
});

function formatViews(value: number): string {
  return new Intl.NumberFormat("en-ZA", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function WatchPage() {
  const { videoId } = useParams({ from: "/watch/$videoId" });
  const [row, setRow] = useState<Tables<"videos"> | null>(null);
  const [loading, setLoading] = useState(true);
  const [liked, setLiked] = useState(false);
  const [shareMessage, setShareMessage] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void supabase
      .from("videos")
      .select("*")
      .eq("id", videoId)
      .maybeSingle()
      .then(({ data }) => {
        if (!active) return;
        setRow((data as Tables<"videos"> | null) ?? null);
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [videoId]);

  const video = useMemo(() => (row ? toPlayableVideo(row) : null), [row]);

  async function shareVideo() {
    if (!row) return;
    const link = `${window.location.origin}/watch/${row.id}`;
    try {
      await navigator.clipboard.writeText(link);
      setShareMessage("Video link copied");
    } catch {
      setShareMessage(link);
    }
    window.setTimeout(() => setShareMessage(null), 2200);
  }

  if (loading) {
    return (
      <main className="mx-auto flex max-w-3xl items-center justify-center px-4 pb-24 pt-8">
        <div className="w-full max-w-sm animate-pulse">
          <div className="aspect-[9/16] w-full rounded-lg bg-muted" />
        </div>
      </main>
    );
  }

  if (!row || !video) {
    return (
      <main className="mx-auto max-w-2xl px-4 pb-24 pt-12 text-center">
        <h1 className="text-2xl font-extrabold">Video not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">This video may have been removed or is not yet published.</p>
        <Button asChild className="mt-6"><Link to="/"><ArrowLeft className="size-4" /> Back to the feed</Link></Button>
      </main>
    );
  }

  return (
    <main className="mx-auto max-w-3xl px-4 pb-24 pt-6 sm:px-6">
      <Button asChild variant="ghost" size="sm" className="mb-4">
        <Link to="/"><ArrowLeft className="size-4" /> Back to feed</Link>
      </Button>

      <div className="overflow-hidden rounded-lg border border-border bg-card">
        <div className="relative mx-auto aspect-[9/16] max-h-[70vh] w-full max-w-sm">
          <LoopVideoPlayer video={video} fluidAds controls />
        </div>
      </div>

      <div id="banner-ad-slot" className="mx-auto mt-4 flex min-h-[90px] max-w-sm items-center justify-center rounded-lg border border-dashed border-border bg-muted/50 text-center">
        <p className="px-4 py-6 text-xs text-muted-foreground">Advertisement space — your companion banner appears here.</p>
      </div>

      <div className="mx-auto mt-4 max-w-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="grid size-10 place-items-center rounded-full border border-border bg-secondary font-bold text-secondary-foreground">
              {video.creator_username.slice(0, 1).toUpperCase()}
            </span>
            <div>
              <p className="flex items-center gap-1 font-bold">@{video.creator_username}</p>
              <p className="text-xs text-muted-foreground">{formatViews(row.view_count)} views</p>
            </div>
          </div>
          <div className="flex gap-2">
            <Button
              size="icon"
              variant="ghost"
              aria-label={liked ? "Unlike video" : "Like video"}
              aria-pressed={liked}
              className={liked ? "text-primary" : ""}
              onClick={() => setLiked((v) => !v)}
            >
              <Heart className={liked ? "fill-current" : ""} />
            </Button>
            <Button size="icon" variant="ghost" aria-label="Share video" onClick={shareVideo}>
              <Share2 />
            </Button>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Badge className="gap-1"><BadgeCheck className="size-3" /> Creator</Badge>
          <Badge variant="secondary">{row.tier === "monetized" ? "Monetized" : "Standard"}</Badge>
          <span className="text-xs text-muted-foreground">
            {Math.floor(video.duration_seconds / 60)}:{(video.duration_seconds % 60).toString().padStart(2, "0")} long
          </span>
        </div>

        <p className="mt-3 text-sm leading-6 text-foreground/90">{video.title}</p>
      </div>

      {shareMessage && (
        <p role="status" className="fixed bottom-24 left-1/2 z-[60] -translate-x-1/2 rounded-md border border-border bg-card px-4 py-2 text-sm shadow-lg">
          {shareMessage}
        </p>
      )}
    </main>
  );
}
