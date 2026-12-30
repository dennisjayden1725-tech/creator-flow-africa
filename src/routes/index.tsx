import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { ArrowUpRight, BadgeCheck, Calendar, ChevronDown, Loader2, Play, Sparkles, Video } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoopVideoPlayer } from "@/components/LoopVideoPlayer";
import { VideoActionRail } from "@/components/VideoActionRail";
import { supabase } from "@/integrations/supabase/client";
import { toPlayableVideo } from "@/lib/feed-data";
import { MIN_VIDEO_DURATION_SECONDS } from "@/lib/video-rules";
import type { Tables } from "@/integrations/supabase/types";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "Stitchly — Stitch your daily stories & get paid" },
      {
        name: "description",
        content: "Watch stitched daily stories from everyday African storytellers on Stitchly. Original stories only.",
      },
      { property: "og:title", content: "Stitchly — Stitch your daily stories & get paid" },
      { property: "og:description", content: "Stitch your daily stories into 1 minute+ and get paid." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: FeedPage,
});

const PAGE_SIZE = 20;

function formatViews(value: number): string {
  return new Intl.NumberFormat("en-ZA", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function formatPostDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat("en-ZA", {
      day: "numeric",
      month: "short",
      year: "numeric",
      timeZone: "Africa/Johannesburg",
    }).format(new Date(iso));
  } catch {
    return "";
  }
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
  onScrollNext,
  hasNext,
}: {
  row: Tables<"videos">;
  video: ReturnType<typeof toPlayableVideo>;
  onScrollNext?: () => void;
  hasNext: boolean;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [previewEnded, setPreviewEnded] = useState(false);
  const hasFullVideo = video.duration_seconds > 30;
  const postedLabel = formatPostDate(row.created_at);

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

  // Auto-scroll to next story 4s after 30s preview finishes if viewer doesn't click Watch Full Story
  useEffect(() => {
    if (!previewEnded || !hasNext || !onScrollNext) return;
    const timer = window.setTimeout(() => {
      setPreviewEnded(false);
      onScrollNext();
    }, 4000);
    return () => window.clearTimeout(timer);
  }, [previewEnded, hasNext, onScrollNext]);

  function handleVideoEnded() {
    if (hasNext && onScrollNext) {
      onScrollNext();
    }
  }

  return (
    <article className="grid h-[calc(100svh-10.5rem)] min-h-[30rem] shrink-0 snap-start snap-always grid-cols-[minmax(0,1fr)_3.5rem] gap-2 py-1 sm:h-[calc(100svh-11rem)] sm:gap-3">
      <div
        ref={containerRef}
        className="relative mx-auto h-full w-full max-w-[26rem] overflow-hidden rounded-xl border border-border bg-black shadow-lg"
      >
        <LoopVideoPlayer video={video} controls={!previewEnded} onEnded={handleVideoEnded} />

        {previewEnded && (
          <div className="absolute inset-0 z-20 flex flex-col items-center justify-center bg-black/85 px-6 text-center backdrop-blur-sm">
            <Badge className="mb-3">30s Preview Finished</Badge>
            <h3 className="text-lg font-extrabold text-white">Want to see the rest of the story?</h3>
            <p className="mt-1 text-xs text-white/80">
              Watch the full {formatDuration(video.duration_seconds)} stitched story on @{video.creator_username}&apos;s page (resumes at 0:30).
            </p>
            <Button asChild size="lg" className="mt-4 gap-2 font-bold">
              <Link to="/watch/$videoId" params={{ videoId: video.id }} search={{ t: 30 }}>
                <Play className="size-4 fill-current" /> Watch full story ({formatDuration(video.duration_seconds)})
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

        <div className="pointer-events-none absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/90 via-black/45 to-transparent px-4 pb-5 pt-20 text-white">
          <div className="pointer-events-auto">
            <div className="mb-2 flex flex-wrap items-center gap-2">
              <Badge className="gap-1">
                <BadgeCheck className="size-3" /> Founding Storyteller
              </Badge>
              <span className="rounded-md border border-white/20 bg-black/60 px-2 py-0.5 text-xs text-white/90">
                {video.duration_seconds >= MIN_VIDEO_DURATION_SECONDS ? "Monetized (1m+)" : "Standard"}
              </span>
            </div>
            <Link
              to="/watch/$videoId"
              params={{ videoId: video.id }}
              search={{ t: 0 }}
              className="text-base font-bold text-white hover:underline"
            >
              @{video.creator_username}
            </Link>
            <p className="mt-1 max-w-sm text-sm leading-5 text-white/90">{video.title}</p>
            <p className="mt-1.5 flex items-center gap-1.5 text-xs text-white/75">
              <span>{formatViews(row.view_count)} views</span>
              {postedLabel && (
                <>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="size-3" /> {postedLabel}
                  </span>
                </>
              )}
            </p>
            <div className="mt-3 flex items-center gap-2">
              <Button asChild size="sm" variant="secondary" className="gap-1.5">
                <Link to="/watch/$videoId" params={{ videoId: video.id }} search={{ t: hasFullVideo ? 30 : 0 }}>
                  <Play className="size-3.5" />{" "}
                  {hasFullVideo ? `Watch full story (${formatDuration(video.duration_seconds)})` : "Open story"}
                </Link>
              </Button>
              {hasNext && onScrollNext && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={onScrollNext}
                  className="gap-1 text-white/80 hover:bg-white/15 hover:text-white"
                >
                  Next <ChevronDown className="size-4" />
                </Button>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="flex flex-col items-center justify-end gap-3 pb-6">
        <VideoActionRail
          videoId={video.id}
          playbackUrl={video.playback_url}
          title={video.title}
          creatorUsername={video.creator_username}
          likeCount={row.like_count ?? 0}
        />
      </div>
    </article>
  );
}

function FeedPage() {
  const [rows, setRows] = useState<Tables<"videos">[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(true);
  const feedContainerRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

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
      .range(0, PAGE_SIZE - 1)
      .then(({ data, error }) => {
        if (!active) return;
        if (error) {
          setLoadError("Stories could not be loaded right now. Please try again.");
          setRows([]);
          return;
        }
        const fetched = data ?? [];
        setRows(fetched);
        setHasMore(fetched.length === PAGE_SIZE);
      });
    return () => {
      active = false;
    };
  }, []);

  const loadMore = useCallback(async () => {
    if (loadingMore || !hasMore || !rows) return;
    setLoadingMore(true);
    const from = rows.length;
    const to = from + PAGE_SIZE - 1;
    const { data, error } = await supabase
      .from("videos")
      .select("*")
      .eq("status", "published")
      .order("created_at", { ascending: false })
      .range(from, to);
    setLoadingMore(false);
    if (error || !data) return;
    if (data.length < PAGE_SIZE) setHasMore(false);
    if (data.length > 0) {
      setRows((prev) => {
        const existing = new Set((prev ?? []).map((item) => item.id));
        const next = data.filter((item) => !existing.has(item.id));
        return [...(prev ?? []), ...next];
      });
    }
  }, [hasMore, loadingMore, rows]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    const root = feedContainerRef.current;
    if (!sentinel || !root || !hasMore) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          void loadMore();
        }
      },
      { root, threshold: 0.1 },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [hasMore, loadMore, sortedRows.length]);

  const scrollToSlide = useCallback((targetIndex: number) => {
    const container = feedContainerRef.current;
    if (!container) return;
    const slides = container.querySelectorAll("article");
    const target = slides[targetIndex];
    if (target) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
    }
  }, []);

  const loading = rows === null;
  const empty = !loading && !loadError && videos.length === 0;

  return (
    <main className="mx-auto max-w-7xl px-3 pb-20 pt-3 sm:px-7 lg:px-9 lg:pb-6 lg:pt-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-4">
          <p className="flex items-center gap-1.5 text-sm font-bold text-primary">
            <Sparkles className="size-4" />
            For you
          </p>
          <span className="text-xs text-muted-foreground">
            {videos.length > 0 ? `${videos.length} stor${videos.length === 1 ? "y" : "ies"} in feed` : "Swipe up to watch daily stories"}
          </span>
        </div>
        <Button asChild variant="outline" size="sm" className="hidden sm:inline-flex">
          <Link to="/upload">
            Stitch &amp; Post <ArrowUpRight className="size-4" />
          </Link>
        </Button>
      </div>

      <div className="grid gap-9 xl:grid-cols-[minmax(0,1fr)_18rem]">
        <section aria-label="Creator stories">
          {loading && (
            <div className="mx-auto aspect-[9/16] h-[calc(100svh-11rem)] max-h-[42rem] w-full max-w-[26rem] animate-pulse rounded-xl bg-muted" />
          )}

          {loadError && (
            <div className="rounded-md border border-border bg-card px-6 py-12 text-center">
              <p className="font-semibold">{loadError}</p>
            </div>
          )}

          {empty && (
            <div className="rounded-lg border border-dashed border-border bg-card px-6 py-16 text-center">
              <Video className="mx-auto size-10 text-muted-foreground" />
              <h2 className="mt-4 text-xl font-bold">No stories posted yet — be the first storyteller!</h2>
              <p className="mx-auto mt-2 max-w-sm text-sm leading-6 text-muted-foreground">
                Stitch your daily 10–15s clips into a 1-minute original story and start earning from 5s skippable ads.
              </p>
              <Button asChild className="mt-6">
                <Link to="/upload">
                  <Video className="size-4" /> Stitch &amp; Post Story
                </Link>
              </Button>
            </div>
          )}

          {sortedRows.length > 0 && (
            <div
              ref={feedContainerRef}
              className="flex h-[calc(100svh-10.5rem)] min-h-[30rem] snap-y snap-mandatory flex-col overflow-y-auto scroll-smooth pr-1 sm:h-[calc(100svh-11rem)]"
            >
              {videos.map((video, index) => {
                const row = sortedRows[index];
                if (!row) return null;
                return (
                  <FeedPreviewCard
                    key={video.id}
                    row={row}
                    video={video}
                    hasNext={index < videos.length - 1}
                    onScrollNext={() => scrollToSlide(index + 1)}
                  />
                );
              })}

              <div ref={sentinelRef} className="flex shrink-0 flex-col items-center justify-center py-6 text-center">
                {loadingMore ? (
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    <Loader2 className="size-4 animate-spin" /> Loading more stories...
                  </span>
                ) : (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => scrollToSlide(0)}
                    className="text-xs text-muted-foreground hover:text-foreground"
                  >
                    You&apos;re caught up · Back to top ↑
                  </Button>
                )}
              </div>
            </div>
          )}
        </section>

        <aside className="hidden xl:block">
          <section className="border-b border-border pb-6">
            <p className="text-xs font-bold uppercase text-muted-foreground">On Stitchly this week</p>
            <p className="mt-3 text-4xl font-extrabold">Trending</p>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              Real daily vlogs, campus stories, and original clips stitched into 1-minute+ episodes.
            </p>
          </section>
          <section className="py-6">
            <p className="mb-4 text-sm font-bold">Storytellers to catch</p>
            {videos.length === 0 ? (
              <p className="text-sm text-muted-foreground">No storytellers yet. Post the first stitched story!</p>
            ) : (
              <ul className="grid gap-4">
                {videos.slice(0, 6).map((video, idx) => {
                  const row = sortedRows[idx];
                  return (
                    <li key={video.id} className="flex items-center gap-3">
                      <span className="grid size-10 shrink-0 place-items-center rounded-full border border-border bg-secondary font-bold text-secondary-foreground">
                        {video.creator_username.slice(0, 1).toUpperCase()}
                      </span>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => scrollToSlide(idx)}
                          className="block truncate text-left text-sm font-semibold hover:underline"
                        >
                          @{video.creator_username}
                        </button>
                        <p className="truncate text-xs text-muted-foreground">
                          {video.title}
                          {row ? ` · ${formatPostDate(row.created_at)}` : ""}
                        </p>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </aside>
      </div>
    </main>
  );
}
