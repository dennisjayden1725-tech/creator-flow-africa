import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, BadgeCheck, Play, Sparkles, Video } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoopVideoPlayer } from "@/components/LoopVideoPlayer";
import { VideoActionRail } from "@/components/VideoActionRail";
import { supabase } from "@/integrations/supabase/client";
import { toPlayableVideo } from "@/lib/feed-data";
import type { Tables } from "@/integrations/supabase/types";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Loop — African creator videos" },
      { name: "description", content: "Watch short videos from African creators on Loop. Create. Upload. Get paid." },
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

function formatDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function computeTrendingScore(row: Tables<"videos">): number {
  const likes = row.like_count ?? 0;
  const views = row.view_count ?? 0;
  const engagement = likes * 5 + views * 1 + 10;
  const createdMs = new Date(row.created_at).getTime();
  const hoursOld = Math.max(0, (Date.now() - createdMs) / (1000 * 60 * 60));
  return engagement / Math.pow(hoursOld + 2, 1.5);
}

function FeedPreviewCard({
  row,
  video,
}: {
  row: Tables<"videos">;
  video: ReturnType<typeof toPlayableVideo>;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [previewEnded, setPreviewEnded] = useState(false);
  const hasFullVideo = video.duration_seconds > 30;

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !hasFullVideo) return;

    const interval = window.setInterval(() => {
      const vidEl = container.querySelector("video");
      if (!vidEl) return;
      if (vidEl.currentTime >= 30 && !vidEl.paused) {
        vidEl.pause();
        vidEl.currentTime = 30;
        setPreviewEnded(true);
      }
    }, 300);

    return () => window.clearInterval(interval);
  }, [hasFullVideo]);

  return (
    <article className="feed-slide grid min-h-[calc(100svh-14rem)] grid-cols-[minmax(0,1fr)_3.5rem] gap-2 py-2 sm:min-h-[calc(100svh-15rem)] sm:gap-3">
      <div
        ref={containerRef}
        className="relative mx-auto h-full min-h-[27rem] w-full max-w-[25rem] overflow-hidden rounded-md border border-border bg-card"
      >
        <LoopVideoPlayer video={video} controls={!previewEnded} />

        {previewEnded && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/80 px-6 text-center backdrop-blur-sm">
            <Badge className="mb-3">30s Preview Finished</Badge>
            <h3 className="text-lg font-extrabold text-white">Want to see what happens next?</h3>
            <p className="mt-1 text-xs text-white/80">
              Watch the full {formatDuration(video.duration_seconds)} video on @{video.creator_username}&apos;s page (resumes at 0:30).
            </p>
            <Button asChild size="lg" className="mt-4 gap-2 font-bold">
              <Link to="/watch/$videoId" params={{ videoId: video.id }} search={{ t: 30 }}>
                <Play className="size-4 fill-current" /> Watch full video ({formatDuration(video.duration_seconds)})
              </Link>
            </Button>
            <button
              type="button"
              onClick={() => {
                const vidEl = containerRef.current?.querySelector("video");
                if (vidEl) {
                  vidEl.currentTime = 0;
                  void vidEl.play();
                }
                setPreviewEnded(false);
              }}
              className="mt-3 text-xs text-white/70 underline hover:text-white"
            >
              Replay 30s preview
            </button>
          </div>
        )}

        <div className="feed-copy-overlay absolute inset-x-0 bottom-0 z-10 px-4 pb-4 pt-16">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <Badge className="gap-1">
              <BadgeCheck className="size-3" /> Founding Creator
            </Badge>
            <span className="rounded-md border border-border bg-background/85 px-2 py-1 text-xs">
              {video.duration_seconds >= 90 ? "Monetized" : "Short & sweet"}
            </span>
          </div>
          <Link
            to="/watch/$videoId"
            params={{ videoId: video.id }}
            search={{ t: 0 }}
            className="font-bold hover:underline"
          >
            @{video.creator_username}
          </Link>
          <p className="mt-1 max-w-sm text-sm leading-5 text-foreground/90">{video.title}</p>
          <p className="mt-2 text-xs text-muted-foreground">{formatViews(row.view_count)} views</p>
          <Button asChild size="sm" variant="secondary" className="mt-3 gap-1.5">
            <Link to="/watch/$videoId" params={{ videoId: video.id }} search={{ t: hasFullVideo ? 30 : 0 }}>
              <Play className="size-3.5" /> {hasFullVideo ? `Watch full video (${formatDuration(video.duration_seconds)})` : "Open video"}
            </Link>
          </Button>
        </div>
      </div>

      <div className="flex flex-col items-center justify-end gap-3 pb-5">
        <VideoActionRail
          videoId={video.id}
          playbackUrl={video.playback_url}
          title={video.title}
          likeCount={row.like_count ?? 0}
        />
      </div>
    </article>
  );
}

function FeedPage() {
  const [rows, setRows] = useState<Tables<"videos">[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const sortedRows = useMemo(() => {
    if (!rows) return [];
    return [...rows].sort((a, b) => computeTrendingScore(b) - computeTrendingScore(a));
  }, [rows]);

  const videos = useMemo(() => sortedRows.map(toPlayableVideo), [sortedRows]);

  useEffect(() => {
    let active = true;
    void supabase
      .from("videos")
      .select("*")
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .limit(50)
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
          <h1 className="mt-1 text-2xl font-extrabold sm:text-3xl">Create. Upload. Get paid.</h1>
        </div>
        <Button asChild variant="outline" className="hidden sm:inline-flex">
          <Link to="/upload">
            Post your first video <ArrowUpRight />
          </Link>
        </Button>
      </div>

      <div className="grid gap-9 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <section aria-label="Creator videos">
          {!empty && (
            <div className="mb-3 flex items-center gap-3 border-b border-border pb-3">
              <span className="border-b-2 border-primary pb-3 text-sm font-bold">For you</span>
              <span className="pb-3 text-sm text-muted-foreground">Trending</span>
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
                <Link to="/upload">
                  <Video className="size-4" /> Upload Video
                </Link>
              </Button>
            </div>
          )}

          {sortedRows.length > 0 && (
            <div className="feed-scroll max-h-[calc(100svh-13rem)] overflow-y-auto pr-1 sm:max-h-[calc(100svh-14rem)]">
              {videos.map((video, index) => {
                const row = sortedRows[index];
                if (!row) return null;
                return <FeedPreviewCard key={video.id} row={row} video={video} />;
              })}
            </div>
          )}
        </section>

        <aside className="hidden xl:block">
          <section className="border-b border-border pb-6">
            <p className="text-xs font-bold uppercase text-muted-foreground">On Loop this week</p>
            <p className="mt-3 text-4xl font-extrabold">Mzansi</p>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Dance, food, street culture and fresh ideas from creators close to home.
            </p>
          </section>
          <section className="py-6">
            <p className="mb-4 text-sm font-bold">Creators to catch</p>
            {videos.length === 0 ? (
              <p className="text-sm text-muted-foreground">No creators yet. Upload the first video to appear here.</p>
            ) : (
              <ul className="grid gap-4">
                {videos.slice(0, 5).map((video) => (
                  <li key={video.id} className="flex items-center gap-3">
                    <span className="grid size-10 shrink-0 place-items-center rounded-full border border-border bg-secondary font-bold text-secondary-foreground">
                      {video.creator_username.slice(0, 1).toUpperCase()}
                    </span>
                    <div className="min-w-0 flex-1">
                      <Link
                        to="/watch/$videoId"
                        params={{ videoId: video.id }}
                        search={{ t: 0 }}
                        className="block truncate text-sm font-semibold hover:underline"
                      >
                        @{video.creator_username}
                      </Link>
                      <p className="truncate text-xs text-muted-foreground">{video.title}</p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </main>
  );
}
