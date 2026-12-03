import { useEffect, useMemo, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, BadgeCheck, Heart, Play, Share2, Sparkles, Video } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoopVideoPlayer } from "@/components/LoopVideoPlayer";
import { supabase } from "@/integrations/supabase/client";
import { toPlayableVideo } from "@/lib/feed-data";
import type { Tables } from "@/integrations/supabase/types";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Loop — African creator videos" },
      { name: "description", content: "Watch short videos from African creators on Loop. Keep watching. Keep earning." },
      { property: "og:title", content: "Loop — African creator videos" },
      { property: "og:description", content: "Discover the next wave of African creators." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: FeedPage,
});

function formatViews(value: number): string {
  return new Intl.NumberFormat("en-ZA", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function FeedPage() {
  const [rows, setRows] = useState<Tables<"videos">[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [liked, setLiked] = useState<Record<string, boolean>>({});
  const [shareMessage, setShareMessage] = useState<string | null>(null);
  const videos = useMemo(() => (rows ?? []).map(toPlayableVideo), [rows]);

  useEffect(() => {
    let active = true;
    void supabase
      .from("videos")
      .select("*")
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .limit(30)
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setLoadError("Videos could not be loaded right now. Please try again.");
          setRows([]);
          return;
        }
        setRows(data ?? []);
      });
    return () => {
      active = false;
    };
  }, []);

  async function shareVideo(videoId: string) {
    const link = `${window.location.origin}/watch/${videoId}`;
    try {
      await navigator.clipboard.writeText(link);
      setShareMessage("Video link copied");
    } catch {
      setShareMessage(link);
    }
    window.setTimeout(() => setShareMessage(null), 2200);
  }

  const loading = rows === null;
  const empty = !loading && !loadError && videos.length === 0;

  return (
    <main className="mx-auto max-w-7xl px-3 pb-24 pt-5 sm:px-7 lg:px-9 lg:pt-8">
      <div className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="flex items-center gap-2 text-sm font-semibold text-primary">
            <Sparkles className="size-4" />
            The creator feed
          </p>
          <h1 className="mt-1 text-2xl font-extrabold sm:text-3xl">Keep watching. Keep earning.</h1>
        </div>
        <Button asChild variant="outline" className="hidden sm:inline-flex">
          <Link to="/upload">Post your first video <ArrowUpRight /></Link>
        </Button>
      </div>

      <div className="grid gap-9 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <section aria-label="Creator videos">
          {!empty && (
            <div className="mb-3 flex items-center gap-3 border-b border-border pb-3">
              <span className="border-b-2 border-primary pb-3 text-sm font-bold">For you</span>
              <span className="pb-3 text-sm text-muted-foreground">New voices</span>
              <span className="ml-auto text-xs text-muted-foreground">South Africa & beyond</span>
            </div>
          )}

          {loading && (
            <div className="grid gap-4 py-8">
              {[0, 1, 2].map((i) => (
                <div key={i} className="mx-auto aspect-[9/16] w-full max-w-[25rem] animate-pulse rounded-md bg-muted" />
              ))}
            </div>
          )}

          {loadError && (
            <div className="rounded-md border border-border bg-card px-6 py-12 text-center">
              <p className="font-semibold">{loadError}</p>
            </div>
          )}

          {empty && (
            <div className="rounded-lg border border-dashed border-border bg-card px-6 py-16 text-center">
              <Video className="mx-auto size-10 text-muted-foreground" />
              <h2 className="mt-4 text-xl font-bold">No videos uploaded yet — be the first creator to post!</h2>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-muted-foreground">
                The Loop feed is waiting for its very first video. Upload yours and it will appear right here.
              </p>
              <Button asChild className="mt-6">
                <Link to="/upload"><Video className="size-4" /> Upload Video</Link>
              </Button>
            </div>
          )}

          {rows && videos.length > 0 && (
            <div className="feed-scroll max-h-[calc(100svh-13rem)] overflow-y-auto pr-1 sm:max-h-[calc(100svh-14rem)]">
              {videos.map((video, index) => {
                const row = rows[index];
                if (!row) return null;
                const isLiked = liked[video.id] ?? false;
                return (
                  <article key={video.id} className="feed-slide grid min-h-[calc(100svh-14rem)] grid-cols-[minmax(0,1fr)_3rem] gap-2 py-2 sm:min-h-[calc(100svh-15rem)] sm:gap-3">
                    <div className="relative mx-auto h-full min-h-[27rem] w-full max-w-[25rem] overflow-hidden rounded-md border border-border bg-card">
                      <LoopVideoPlayer video={video} controls />
                      <div className="feed-copy-overlay absolute inset-x-0 bottom-0 z-10 px-4 pb-4 pt-16">
                        <div className="mb-2 flex flex-wrap items-center gap-2">
                          <Badge className="gap-1"><BadgeCheck className="size-3" /> Founding Creator</Badge>
                          <span className="rounded-md border border-border bg-background/85 px-2 py-1 text-xs">
                            {video.duration_seconds >= 90 ? "Creator tier" : "Short & sweet"}
                          </span>
                        </div>
                        <p className="font-bold">@{video.creator_username}</p>
                        <p className="mt-1 max-w-sm text-sm leading-5 text-foreground/90">{video.title}</p>
                        <p className="mt-2 text-xs text-muted-foreground">{formatViews(row.view_count)} views</p>
                        <Button asChild size="sm" variant="secondary" className="mt-3">
                          <Link to="/watch/$videoId" params={{ videoId: video.id }}><Play /> Open video</Link>
                        </Button>
                      </div>
                    </div>

                    <div className="flex flex-col items-center justify-end gap-4 pb-5">
                      <Button
                        size="icon"
                        variant="ghost"
                        aria-label={isLiked ? "Unlike video" : "Like video"}
                        aria-pressed={isLiked}
                        className={isLiked ? "text-primary" : "text-foreground"}
                        onClick={() => setLiked((current) => ({ ...current, [video.id]: !current[video.id] }))}
                      >
                        <Heart className={isLiked ? "fill-current" : ""} />
                      </Button>
                      <span className="-mt-3 text-[11px] text-muted-foreground">{isLiked ? "Liked" : "Like"}</span>
                      <Button size="icon" variant="ghost" aria-label="Share video" onClick={() => void shareVideo(video.id)}>
                        <Share2 />
                      </Button>
                      <span className="-mt-3 text-[11px] text-muted-foreground">Share</span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          {shareMessage && <p role="status" className="fixed bottom-24 left-1/2 z-[60] -translate-x-1/2 rounded-md border border-border bg-card px-4 py-2 text-sm shadow-lg">{shareMessage}</p>}
        </section>

        <aside className="hidden xl:block">
          <section className="border-b border-border pb-6">
            <p className="text-xs font-bold uppercase text-muted-foreground">On Loop this week</p>
            <p className="mt-3 text-4xl font-extrabold">Mzansi</p>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">Dance, food, street culture and fresh ideas from creators close to home.</p>
          </section>
          <section className="py-6">
            <p className="mb-4 text-sm font-bold">Creators to catch</p>
            {videos.length === 0 ? (
              <p className="text-sm text-muted-foreground">No creators yet. Upload the first video to appear here.</p>
            ) : (
              <ul className="grid gap-4">
                {videos.slice(0, 5).map((video) => (
                  <li key={video.id} className="flex items-center gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-full border border-border bg-secondary font-bold text-secondary-foreground">{video.creator_username.slice(0, 1).toUpperCase()}</span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-semibold">@{video.creator_username}</p>
                      <p className="truncate text-xs text-muted-foreground">{video.title}</p>
                    </div>
                    <Badge variant="secondary">Founding</Badge>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <p className="border-t border-border pt-4 text-xs leading-5 text-muted-foreground">Built for creators across Africa. Views are counted once per device or account every 24 hours.</p>
        </aside>
      </div>
    </main>
  );
}
