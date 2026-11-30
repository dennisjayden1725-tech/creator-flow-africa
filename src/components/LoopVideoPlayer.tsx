import { useCallback, useEffect, useRef, useState } from "react";
import { useLoopAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { isMonetizedView, viewThresholdSeconds, VIEW_COOLDOWN_MS } from "@/lib/video-rules";

export type LoopPlayableVideo = {
  id: string;
  title: string;
  creator_id: string | null;
  creator_username: string;
  duration_seconds: number;
  playback_url: string | null;
  poster: string;
};

type LoopVideoPlayerProps = {
  video: LoopPlayableVideo;
  fluidAds?: boolean;
  eagerPoster?: boolean;
  controls?: boolean;
  onEnded?: () => void;
};

const DEVICE_KEY_STORAGE = "loop-device-view-key";

function getAdsterraVastTag(): string | undefined {
  const env = import.meta.env as ImportMetaEnv & { readonly VITE_ADSTERRA_VAST_TAG?: string };
  return env.VITE_ADSTERRA_VAST_TAG?.trim() || undefined;
}

export function LoopVideoPlayer({
  video,
  fluidAds = false,
  eagerPoster = false,
  controls = true,
  onEnded,
}: LoopVideoPlayerProps) {
  const { user } = useLoopAuth();
  const mediaRef = useRef<HTMLVideoElement | null>(null);
  const [deviceKey, setDeviceKey] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(false);
  const [inView, setInView] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [adPlayback, setAdPlayback] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [viewRecorded, setViewRecorded] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const startedRef = useRef(false);
  const finishedRef = useRef(false);
  const activePlaybackRef = useRef(0);
  const isSelf = Boolean(user && video.creator_id === user.id);
  const threshold = viewThresholdSeconds(video.duration_seconds);
  const shouldLoadFluid = Boolean(fluidAds && video.playback_url && !isSelf && !cooldown && deviceKey);

  useEffect(() => {
    let savedKey = window.localStorage.getItem(DEVICE_KEY_STORAGE);
    if (!savedKey || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(savedKey)) {
      savedKey = window.crypto.randomUUID();
      window.localStorage.setItem(DEVICE_KEY_STORAGE, savedKey);
    }
    setDeviceKey(savedKey);

    const lastView = Number(window.localStorage.getItem(`loop:view:${video.id}`) ?? 0);
    setCooldown(lastView > 0 && Date.now() - lastView < VIEW_COOLDOWN_MS);
  }, [video.id]);

  useEffect(() => {
    const media = mediaRef.current;
    if (!media) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        const visible = Boolean(entry?.isIntersecting && entry.intersectionRatio >= 0.5);
        setInView(visible);
        if (!visible) media.pause();
      },
      { threshold: [0, 0.5, 1] },
    );
    observer.observe(media);
    return () => observer.disconnect();
  }, [video.playback_url]);

  const startSession = useCallback(async () => {
    if (startedRef.current || !deviceKey || isSelf || cooldown) return;
    startedRef.current = true;
    const lastView = Number(window.localStorage.getItem(`loop:view:${video.id}`) ?? 0);
    if (lastView > 0 && Date.now() - lastView < VIEW_COOLDOWN_MS) {
      setCooldown(true);
      setMessage("This view was already counted on this device in the last 24 hours.");
      return;
    }
    const { data, error } = await supabase.rpc("start_video_watch_session", {
      p_video_id: video.id,
      p_viewer_key: deviceKey,
    });
    if (error || !data) {
      setMessage(error?.message ?? "This view is not eligible to count.");
      return;
    }
    setSessionId(data);
    activePlaybackRef.current = 0;
  }, [cooldown, deviceKey, isSelf, video.id]);

  const completeSession = useCallback(async () => {
    if (finishedRef.current || !sessionId || !deviceKey || isSelf) return;
    finishedRef.current = true;
    const media = mediaRef.current;
    const watchedSeconds = Math.floor(Math.min(activePlaybackRef.current, media?.currentTime ?? 0));
    if (watchedSeconds < threshold) {
      finishedRef.current = false;
      return;
    }
    const { error } = await supabase.rpc("finish_video_watch_session", {
      p_watch_session_id: sessionId,
      p_watch_seconds: watchedSeconds,
    });
    if (error) {
      setMessage(error.message);
      return;
    }
    window.localStorage.setItem(`loop:view:${video.id}`, String(Date.now()));
    setCooldown(true);
    setViewRecorded(true);
    setMessage("View counted.");
  }, [deviceKey, isSelf, sessionId, threshold, video.id]);

  useEffect(() => {
    if (!sessionId || !playing || viewRecorded || isSelf) return;
    const media = mediaRef.current;
    if (!media) return;

    let previousMediaTime = media.currentTime;
    const timer = window.setInterval(() => {
      const current = media.currentTime;
      const delta = current - previousMediaTime;
      const active =
        document.visibilityState === "visible" &&
        inView &&
        !media.paused &&
        !media.ended &&
        !adPlayback;

      if (active && delta > 0 && delta <= 0.75) {
        activePlaybackRef.current += delta;
      }
      previousMediaTime = current;

      if (activePlaybackRef.current >= threshold) void completeSession();
    }, 250);

    return () => window.clearInterval(timer);
  }, [adPlayback, completeSession, inView, isSelf, playing, sessionId, threshold, viewRecorded]);

  useEffect(() => {
    if (!shouldLoadFluid || !mediaRef.current) return;
    let player: ReturnType<typeof import("fluid-player").default> | null = null;
    let cancelled = false;
    const vastTag = getAdsterraVastTag();

    void import("fluid-player").then(({ default: fluidPlayer }) => {
      const media = mediaRef.current;
      if (cancelled || !media) return;
      player = fluidPlayer(media, {
        layoutControls: {
          primaryColor: "var(--primary)",
          posterImage: video.poster,
          posterImageSize: "cover",
          preload: "none",
          autoPlay: false,
          fillToContainer: true,
          playButtonShowing: true,
          allowDownload: false,
          playbackRateEnabled: true,
          title: video.title,
        },
        vastOptions: {
          adList: vastTag ? [{ roll: "preRoll", vastTag }] : [],
          skipButtonCaption: "Skip ad in [seconds]",
          skipButtonClickCaption: "Skip ad",
          vastTimeout: 5000,
        },
      });
      player.on("play", (info) => {
        const isAd = info.mediaSourceType !== "source";
        setAdPlayback(isAd);
        setPlaying(!isAd);
        if (!isAd) void startSession();
      });
      player.on("pause", (info) => {
        if (info.mediaSourceType === "source") setPlaying(false);
      });
      player.on("timeupdate", (_seconds, info) => {
        if (info.mediaSourceType === "source") setAdPlayback(false);
      });
      player.on("ended", () => {
        setPlaying(false);
        onEnded?.();
      });
    });

    return () => {
      cancelled = true;
      player?.destroy();
    };
  }, [shouldLoadFluid, startSession, video.poster, video.title]);

  function handleNativePlay() {
    setPlaying(true);
    setAdPlayback(false);
    void startSession();
  }

  function handleNativePause() {
    setPlaying(false);
  }

  return (
    <div className="relative h-full w-full overflow-hidden bg-muted">
      {video.playback_url ? (
        <video
          ref={mediaRef}
          id={shouldLoadFluid ? `loop-fluid-${video.id}` : undefined}
          className="h-full w-full object-cover"
          src={video.playback_url}
          poster={video.poster}
          preload="none"
          playsInline
          controls={controls}
          onPlay={shouldLoadFluid ? undefined : handleNativePlay}
          onPause={shouldLoadFluid ? undefined : handleNativePause}
          onEnded={() => {
            setPlaying(false);
            onEnded?.();
          }}
          aria-label={`${video.title} by @${video.creator_username}`}
        />
      ) : (
        <img
          src={video.poster}
          alt={`${video.title} by @${video.creator_username}`}
          className="h-full w-full object-cover"
          loading={eagerPoster ? "eager" : "lazy"}
          width={768}
          height={1376}
        />
      )}
      {isSelf && (
        <span className="absolute left-3 top-3 z-10 rounded-md border border-border bg-background/90 px-2 py-1 text-xs text-foreground">
          Your upload · no views or ads credited
        </span>
      )}
      {!isSelf && message && (
        <span className="absolute left-3 top-3 z-10 max-w-[85%] rounded-md border border-border bg-background/90 px-2 py-1 text-xs text-foreground">
          {message}
        </span>
      )}
      {fluidAds && video.duration_seconds >= 60 && !isSelf && !getAdsterraVastTag() && (
        <span className="sr-only">Pre-roll slot reserved; an Adsterra VAST tag is not configured.</span>
      )}
      {!video.playback_url && (
        <span className="absolute bottom-3 left-3 rounded-md border border-border bg-background/80 px-2 py-1 text-xs text-foreground">
          Creator preview
        </span>
      )}
      {viewRecorded && isMonetizedView(video.duration_seconds, activePlaybackRef.current) && (
        <span className="sr-only">Monetized view recorded</span>
      )}
    </div>
  );
}