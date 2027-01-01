import { useCallback, useEffect, useRef, useState } from "react";
import { Volume2, VolumeX } from "lucide-react";
import { useLoopAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { MIN_VIDEO_DURATION_SECONDS, viewThresholdSeconds, VIEW_COOLDOWN_MS } from "@/lib/video-rules";

export type LoopPlayableVideo = {
  id: string;
  title: string;
  creator_id: string | null;
  creator_username: string;
  duration_seconds: number;
  playback_url: string | null;
  poster: string | null;
};

type LoopVideoPlayerProps = {
  video: LoopPlayableVideo;
  fluidAds?: boolean;
  controls?: boolean;
  onEnded?: () => void;
};

const DEVICE_KEY_STORAGE = "loop-device-view-key";
const OWNER_SHIELD_STORAGE = "stitchly_ad_shield_owner";
const OWNER_EMAILS = ["dennisjayden1725@gmail.com"];
const EXOCLICK_VAST_TAG = "https://magsrv.com";

function getExoClickVastTag(): string | undefined {
  const env = import.meta.env as ImportMetaEnv & { readonly VITE_ADSTERRA_VAST_TAG?: string };
  return env.VITE_ADSTERRA_VAST_TAG?.trim() || EXOCLICK_VAST_TAG;
}

export function LoopVideoPlayer({
  video,
  fluidAds = false,
  controls = true,
  onEnded,
}: LoopVideoPlayerProps) {
  const { user } = useLoopAuth();
  const mediaRef = useRef<HTMLVideoElement | null>(null);
  const [deviceKey, setDeviceKey] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(false);
  const [ownerShielded, setOwnerShielded] = useState(false);
  const [inView, setInView] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [adPlayback, setAdPlayback] = useState(false);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [viewRecorded, setViewRecorded] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const startedRef = useRef(false);
  const finishedRef = useRef(false);
  const activePlaybackRef = useRef(0);

  const isOwnerEmail = Boolean(user?.email && OWNER_EMAILS.includes(user.email.toLowerCase()));
  const isSelf = Boolean(user && video.creator_id === user.id);
  const isMonetizedDuration = video.duration_seconds >= MIN_VIDEO_DURATION_SECONDS;
  const threshold = viewThresholdSeconds(video.duration_seconds);
  const shouldLoadFluid = Boolean(
    fluidAds &&
      isMonetizedDuration &&
      video.playback_url &&
      !isSelf &&
      !isOwnerEmail &&
      !ownerShielded &&
      !cooldown &&
      deviceKey,
  );

  useEffect(() => {
    try {
      const params = new URLSearchParams(window.location.search);
      if (params.get("owner") === "1") {
        window.localStorage.setItem(OWNER_SHIELD_STORAGE, "true");
      }
      if (window.localStorage.getItem(OWNER_SHIELD_STORAGE) === "true") {
        setOwnerShielded(true);
      }
    } catch {
      /* ignore */
    }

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
        if (visible) {
          media.muted = muted;
          void media.play().catch(() => {});
        } else {
          media.pause();
        }
      },
      { threshold: [0, 0.5, 1] },
    );
    observer.observe(media);
    return () => observer.disconnect();
  }, [muted, video.playback_url]);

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
    const vastTag = getExoClickVastTag();

    void import("fluid-player").then(({ default: fluidPlayer }) => {
      const media = mediaRef.current;
      if (cancelled || !media) return;
      player = fluidPlayer(media, {
        layoutControls: {
          primaryColor: "var(--primary)",
          ...(video.poster ? { posterImage: video.poster, posterImageSize: "cover" as const } : {}),
          preload: "metadata",
          autoPlay: true,
          mute: true,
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
  }, [onEnded, shouldLoadFluid, startSession, video.poster, video.title]);

  function handleNativePlay() {
    setPlaying(true);
    setAdPlayback(false);
    void startSession();
  }

  function handleNativePause() {
    setPlaying(false);
  }

  function toggleMute() {
    const next = !muted;
    setMuted(next);
    if (mediaRef.current) {
      mediaRef.current.muted = next;
      if (!next && mediaRef.current.paused) {
        void mediaRef.current.play().catch(() => {});
      }
    }
  }

  return (
    <div className="relative h-full w-full overflow-hidden bg-muted">
      {video.playback_url ? (
        <>
          <video
            ref={mediaRef}
            id={shouldLoadFluid ? `loop-fluid-${video.id}` : undefined}
            className="h-full w-full object-cover"
            src={video.playback_url}
            {...(video.poster ? { poster: video.poster } : {})}
            preload="metadata"
            autoPlay
            muted={muted}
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
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? "Unmute video" : "Mute video"}
            className="absolute right-3 top-3 z-20 flex items-center gap-1.5 rounded-full bg-black/70 px-3 py-1.5 text-xs font-semibold text-white backdrop-blur-sm hover:bg-black/90"
          >
            {muted ? <VolumeX className="size-4" /> : <Volume2 className="size-4" />}
            <span>{muted ? "Tap for sound" : "Sound on"}</span>
          </button>
          {message && (
            <span className="sr-only" role="status">
              {message}
            </span>
          )}
        </>
      ) : (
        <div className="grid h-full w-full place-items-center bg-muted text-center text-sm text-muted-foreground">
          This video has no playable source yet.
        </div>
      )}
    </div>
  );
}
