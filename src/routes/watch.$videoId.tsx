import { useEffect, useMemo, useRef, useState } from "react";
import { createFileRoute, Link, useNavigate, useParams } from "@tanstack/react-router";
import { ArrowLeft, BadgeCheck, Calendar, FastForward, Play, X } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { LoopVideoPlayer } from "@/components/LoopVideoPlayer";
import { VideoActionRail } from "@/components/VideoActionRail";
import { supabase } from "@/integrations/supabase/client";
import type { Tables } from "@/integrations/supabase/types";
import { toPlayableVideo } from "@/lib/feed-data";

export const Route = createFileRoute("/watch/$videoId")({
  validateSearch: (search: Record<string, unknown>): { t?: number } => ({
    t: typeof search.t === "number" ? search.t : Number(search.t) || 0,
  }),
  head: () => ({
    meta: [
      { title: "Watch Story — Stitchly" },
      { name: "description", content: "Watch stitched daily stories on Stitchly. Stitch your stories & get paid." },
    ],
  }),
  component: WatchPage,
});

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

function WatchPage() {
  const { videoId } = useParams({ from: "/watch/$videoId" });
  const navigate = useNavigate();
  const { t = 0 } = Route.useSearch();
  const [row, setRow] = useState<Tables<"videos"> | null>(null);
  const [nextStory, setNextStory] = useState<Tables<"videos"> | null>(null);
  const [moreVideos, setMoreVideos] = useState<Tables<"videos">[]>([]);
  const [loading, setLoading] = useState(true);
  const [autoNextSeconds, setAutoNextSeconds] = useState<number | null>(null);
  const playerContainerRef = useRef<HTMLDivElement | null>(null);
  const soughtRef = useRef(false);

  useEffect(() => {
    let active = true;
    soughtRef.current = false;
    setAutoNextSeconds(null);
    setLoading(true);

    void supabase
      .from("videos")
      .select("*")
      .eq("id", videoId)
      .maybeSingle()
      .then(async ({ data }) => {
        if (!active) return;
        const current = (data as Tables<"videos"> | null) ?? null;
        setRow(current);
        setLoading(false);

        if (current) {
          const nextViews = (current.view_count ?? 0) + 1;
          setRow({ ...current, view_count: nextViews });
          void supabase.from("videos").update({ view_count: nextViews }).eq("id", current.id);

          const { data: queueStories } = await supabase
            .from("videos")
            .select("*")
            .eq("status", "published")
            .neq("id", current.id)
            .order("created_at", { ascending: false })
            .limit(10);

          if (active && queueStories && queueStories.length > 0) {
            const list = queueStories as Tables<"videos">[];
            const olderThanCurrent = list.find((item) => item.created_at < current.created_at);
            setNextStory(olderThanCurrent ?? list[0] ?? null);
          } else if (active) {
            setNextStory(null);
          }

          const { data: creatorVideos } = await supabase
            .from("videos")
            .select("*")
            .eq("creator_username", current.creator_username)
            .eq("status", "published")
            .neq("id", current.id)
            .order("created_at", { ascending: false })
            .limit(6);
          if (active && creatorVideos) {
            setMoreVideos(creatorVideos as Tables<"videos">[]);
          }
        }
      });

    return () => {
      active = false;
    };
  }, [videoId]);

  const video = useMemo(() => (row ? toPlayableVideo(row) : null), [row]);

  useEffect(() => {
    if (!video || !t || t <= 0 || soughtRef.current) return;
    const container = playerContainerRef.current;
    if (!container) return;

    const interval = window.setInterval(() => {
      if (soughtRef.current) {
        window.clearInterval(interval);
        return;
      }
      const vidEl = container.querySelector("video");
      if (!vidEl) return;
      if (vidEl.readyState >= 1 && vidEl.duration > t + 5 && !vidEl.paused) {
        vidEl.currentTime = t;
        soughtRef.current = true;
        window.clearInterval(interval);
      }
    }, 350);

    return () => window.clearInterval(interval);
  }, [video, t]);

  useEffect(() => {
    if (autoNextSeconds === null || !nextStory) return;
    if (autoNextSeconds <= 0) {
      setAutoNextSeconds(null);
      void navigate({ to: "/watch/$videoId", params: { videoId: nextStory.id }, search: { t: 0 } });
      return;
    }
    const timer = window.setTimeout(() => {
      setAutoNextSeconds((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);
    return () => window.clearTimeout(timer);
  }, [autoNextSeconds, navigate, nextStory]);

  function handleStoryEnded() {
    if (nextStory) {
      setAutoNextSeconds(2);
    }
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
        <h1 className="text-2xl font-extrabold">Story not found</h1>
        <p className="mt-2 text-sm text-muted-foreground">This story may have been removed or is not yet published.</p>
        <Button asChild className="mt-6">
          <Link to="/">
            <ArrowLeft className="size-4" /> Back to stories
          </Link>
        </Button>
      </main>
    );
  }

  const postedLabel = formatPostDate(row.created_at);

  return (
    <main className="mx-auto max-w-3xl px-4 pb-24 pt-6 sm:px-6">
      <div className="mb-4 flex items-center justify-between gap-2">
        <Button asChild variant="ghost" size="sm">
          <Link to="/">
            <ArrowLeft className="size-4" /> Back to feed
          </Link>
        </Button>
        {nextStory && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void navigate({ to: "/watch/$videoId", params: { videoId: nextStory.id }, search: { t: 0 } })}
            className="gap-1.5 text-xs"
          >
            Next story <FastForward className="size-3.5" />
          </Button>
        )}
      </div>

      <div className="flex items-start justify-center gap-3">
        <div ref={playerContainerRef} className="overflow-hidden rounded-lg border border-border bg-card">
          <div className="relative mx-auto aspect-[9/16] max-h-[70vh] w-full max-w-sm">
            <LoopVideoPlayer video={video} fluidAds controls onEnded={handleStoryEnded} />

            {autoNextSeconds !== null && nextStory && (
              <div className="absolute inset-0 z-30 flex flex-col items-center justify-center bg-black/85 px-6 text-center backdrop-blur-sm">
                <Badge className="mb-2">Up Next in {autoNextSeconds}s</Badge>
                <p className="text-base font-bold text-white">{nextStory.title}</p>
                <p className="mt-1 text-xs text-white/75">by @{nextStory.creator_username}</p>
                <div className="mt-4 flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    onClick={() =>
                      void navigate({ to: "/watch/$videoId", params: { videoId: nextStory.id }, search: { t: 0 } })
                    }
                    className="gap-1.5"
                  >
                    <Play className="size-3.5 fill-current" /> Play now
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    onClick={() => setAutoNextSeconds(null)}
                    className="gap-1"
                  >
                    <X className="size-3.5" /> Stay here
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
        <div className="sticky top-24 hidden sm:block">
          <VideoActionRail
            videoId={row.id}
            playbackUrl={video.playback_url}
            title={video.title}
            creatorUsername={video.creator_username}
            likeCount={row.like_count ?? 0}
            layout="inline"
          />
        </div>
      </div>

      <div className="sm:hidden">
        <VideoActionRail
          videoId={row.id}
          playbackUrl={video.playback_url}
          title={video.title}
          creatorUsername={video.creator_username}
          likeCount={row.like_count ?? 0}
          layout="inline"
        />
      </div>

      <div
        id="banner-ad-slot"
        className="mx-auto mt-4 flex min-h-[90px] max-w-sm items-center justify-center rounded-lg border border-dashed border-border bg-muted/50 text-center"
      >
        <p className="px-4 py-6 text-xs text-muted-foreground">Advertisement space — your companion banner appears here.</p>
      </div>

      <div className="mx-auto mt-4 max-w-sm">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="grid size-10 place-items-center rounded-full border border-border bg-secondary font-bold text-secondary-foreground">
              {video.creator_username.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="flex items-center gap-1 font-bold">@{video.creator_username}</p>
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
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
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <Badge className="gap-1">
            <BadgeCheck className="size-3" /> Storyteller
          </Badge>
          <Badge variant="secondary">{row.tier === "monetized" ? "Monetized (1m+)" : "Standard"}</Badge>
          <span className="text-xs text-muted-foreground">{formatDuration(video.duration_seconds)} long</span>
          {t > 0 && <Badge variant="outline">Resumes at 0:{t.toString().padStart(2, "0")}</Badge>}
        </div>

        <p className="mt-3 text-sm leading-6 text-foreground/90">{video.title}</p>

        {moreVideos.length > 0 && (
          <section className="mt-8 border-t border-border pt-6">
            <h2 className="mb-3 text-sm font-bold">More stories from @{video.creator_username}</h2>
            <div className="grid gap-3">
              {moreVideos.map((item) => (
                <Link
                  key={item.id}
                  to="/watch/$videoId"
                  params={{ videoId: item.id }}
                  search={{ t: 0 }}
                  className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card p-3 hover:bg-muted/50"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{item.title}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {formatViews(item.view_count)} views · {formatPostDate(item.created_at)} · {formatDuration(item.duration_seconds)}
                    </p>
                  </div>
                  <Play className="size-4 shrink-0 text-primary" />
                </Link>
              ))}
            </div>
          </section>
        )}
      </div>
    </main>
  );
}
