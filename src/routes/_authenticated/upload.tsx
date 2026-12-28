import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BadgeCheck,
  CheckCircle2,
  Film,
  ImagePlus,
  Info,
  Mic,
  Music,
  Plus,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Video,
  Volume2,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { useLoopAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import {
  MAX_UPLOADS_PER_24_HOURS,
  MAX_VIDEO_BYTES,
  MIN_VIDEO_DURATION_SECONDS,
  validateUpload,
} from "@/lib/video-rules";

export const Route = createFileRoute("/_authenticated/upload")({
  head: () => ({
    meta: [
      { title: "Upload Video or Stitch Story — Stitchly" },
      {
        name: "description",
        content:
          "Upload an original video or stitch 5 gallery photos together with non-copyright sound to earn from 5s skippable ads on Stitchly.",
      },
    ],
  }),
  component: UploadPage,
});

const SUPABASE_BASE_URL = ["https://", "riotttwndyffzauktijk", ".supabase.co"].join("");
const VIDEO_MIME_TYPES = ["video/mp4", "video/quicktime"];
const VIDEO_EXTENSIONS = [".mp4", ".mov"];
const MIXED_MIME_TYPES = ["video/mp4", "video/quicktime", "image/jpeg", "image/png", "image/webp"];
const MIXED_EXTENSIONS = [".mp4", ".mov", ".jpg", ".jpeg", ".png", ".webp"];
const MAX_STITCH_SLIDES = 8;

type UploadMode = "video" | "stitch";
type UploadStage = "idle" | "stitching" | "preparing" | "uploading" | "finalizing" | "done";
type SlideKind = "video" | "photo";
type BuiltInTrackId = "none" | "chill-vibe" | "sunset-keys" | "story-pulse" | "deep-log";

const BUILT_IN_TRACKS: { id: BuiltInTrackId; label: string; bpm: number; notes: number[]; wave: OscillatorType }[] = [
  { id: "none", label: "No background beat", bpm: 100, notes: [], wave: "sine" },
  { id: "chill-vibe", label: "Chill Vlog Keys", bpm: 96, notes: [261.63, 329.63, 392.0, 493.88], wave: "triangle" },
  { id: "sunset-keys", label: "Warm Sunset Pad", bpm: 84, notes: [220.0, 261.63, 329.63, 392.0], wave: "sine" },
  { id: "story-pulse", label: "Upbeat Story Groove", bpm: 112, notes: [293.66, 349.23, 440.0, 523.25], wave: "triangle" },
  { id: "deep-log", label: "Mzansi Deep Log", bpm: 114, notes: [110.0, 130.81, 146.83, 164.81], wave: "sine" },
];

type StorySlideItem = {
  id: string;
  kind: SlideKind;
  file: File;
  url: string;
  durationSeconds: number;
  caption?: string;
};

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function durationToText(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}

function isImageFile(file: File): boolean {
  if (file.type && file.type.startsWith("image/")) return true;
  const lower = (file.name || "").toLowerCase();
  return lower.endsWith(".jpg") || lower.endsWith(".jpeg") || lower.endsWith(".png") || lower.endsWith(".webp");
}

function probeMediaFile(file: File): Promise<{ kind: SlideKind; url: string; durationSeconds: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);

    if (isImageFile(file)) {
      const img = new Image();
      img.onload = () => {
        resolve({ kind: "photo", url, durationSeconds: 12 });
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        reject(new Error(`Could not load photo "${file.name}".`));
      };
      img.src = url;
      return;
    }

    const probe = document.createElement("video");
    probe.preload = "metadata";
    probe.playsInline = true;
    probe.muted = true;
    probe.onloadedmetadata = () => {
      const dur = probe.duration;
      if (!Number.isFinite(dur) || dur <= 0) {
        URL.revokeObjectURL(url);
        reject(new Error(`Could not read duration of "${file.name}".`));
        return;
      }
      resolve({ kind: "video", url, durationSeconds: dur });
    };
    probe.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`"${file.name}" could not be read as a video.`));
    };
    probe.src = url;
  });
}

function createSafeAudioContext(): AudioContext | null {
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    return Ctx ? new Ctx() : null;
  } catch {
    return null;
  }
}

function startBuiltInMusicLoop(
  audioCtx: AudioContext | null,
  destination: MediaStreamAudioDestinationNode | null,
  trackId: BuiltInTrackId,
): () => void {
  const track = BUILT_IN_TRACKS.find((t) => t.id === trackId);
  if (!audioCtx || !destination || !track || track.id === "none" || track.notes.length === 0) {
    return () => {};
  }

  const masterGain = audioCtx.createGain();
  masterGain.gain.value = 0.14;
  masterGain.connect(destination);

  let step = 0;
  const stepMs = Math.round((60 / track.bpm) * 1000);

  const playStep = () => {
    try {
      const now = audioCtx.currentTime;
      const freq = track.notes[step % track.notes.length]!;
      step += 1;

      const osc = audioCtx.createOscillator();
      const noteGain = audioCtx.createGain();
      osc.type = track.wave;
      osc.frequency.setValueAtTime(freq, now);

      noteGain.gain.setValueAtTime(0.001, now);
      noteGain.gain.exponentialRampToValueAtTime(0.35, now + 0.04);
      noteGain.gain.exponentialRampToValueAtTime(0.001, now + Math.max(0.25, stepMs / 1000 - 0.03));

      osc.connect(noteGain);
      noteGain.connect(masterGain);

      osc.start(now);
      osc.stop(now + Math.max(0.28, stepMs / 1000));
    } catch {
      /* ignore mobile oscillator step error */
    }
  };

  playStep();
  const intervalId = window.setInterval(playStep, stepMs);

  return () => {
    window.clearInterval(intervalId);
    try {
      masterGain.disconnect();
    } catch {
      /* ignore */
    }
  };
}

function drawBlurredBackgroundAndMedia(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  width: number,
  height: number,
  zoomScale = 1,
) {
  ctx.fillStyle = "#050811";
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.globalAlpha = 0.35;
  const bgScale = Math.max(width / srcW, height / srcH) * 1.08;
  const bgW = srcW * bgScale;
  const bgH = srcH * bgScale;
  ctx.drawImage(source, (width - bgW) / 2, (height - bgH) / 2, bgW, bgH);
  ctx.restore();

  const fitScale = Math.min(width / srcW, height / srcH) * zoomScale;
  const drawW = srcW * fitScale;
  const drawH = srcH * fitScale;
  ctx.drawImage(source, (width - drawW) / 2, (height - drawH) / 2, drawW, drawH);
}

function drawSlideCaption(ctx: CanvasRenderingContext2D, width: number, height: number, caption?: string) {
  const text = caption?.trim();
  if (!text) return;

  ctx.save();
  const fontSize = 34;
  ctx.font = `800 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const maxLineWidth = width * 0.84;
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let line = "";
  for (const w of words) {
    const test = line ? `${line} ${w}` : w;
    if (ctx.measureText(test).width <= maxLineWidth || !line) {
      line = test;
    } else {
      lines.push(line);
      line = w;
    }
  }
  if (line) lines.push(line);

  const lineHeight = 44;
  const startY = height * 0.78 - ((lines.length - 1) * lineHeight) / 2;

  for (let i = 0; i < lines.length; i++) {
    const l = lines[i]!;
    const y = startY + i * lineHeight;
    const tw = ctx.measureText(l).width;
    ctx.fillStyle = "rgba(5, 8, 17, 0.82)";
    ctx.fillRect(width / 2 - tw / 2 - 18, y - 22, tw + 36, 44);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(l, width / 2, y);
  }
  ctx.restore();
}

async function stitchSlidesIntoVideo(
  slides: StorySlideItem[],
  trackId: BuiltInTrackId,
  voiceoverUrl: string | null,
  onProgress: (pct: number) => void,
): Promise<{ file: File; totalDurationSeconds: number }> {
  const totalDuration = slides.reduce((acc, s) => acc + s.durationSeconds, 0);
  const hasPhotos = slides.some((s) => s.kind === "photo");
  const hasCaptions = slides.some((s) => Boolean(s.caption?.trim()));
  const hasExtraAudio = trackId !== "none" || Boolean(voiceoverUrl);

  if (
    slides.length === 1 &&
    !hasPhotos &&
    !hasCaptions &&
    !hasExtraAudio &&
    slides[0]!.file.size <= MAX_VIDEO_BYTES
  ) {
    return {
      file: slides[0]!.file,
      totalDurationSeconds: Math.max(1, Math.round(slides[0]!.durationSeconds)),
    };
  }

  if (typeof MediaRecorder === "undefined") {
    throw new Error("Your mobile browser does not support stitching yet. Please upload a single MP4 video under 25 MB.");
  }

  const width = 720;
  const height = 1280;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx || typeof canvas.captureStream !== "function") {
    throw new Error("Your browser does not support stitching videos. Try Chrome on Android or Safari 16+.");
  }

  const targetTotalBits = 21.5 * 1024 * 1024 * 8;
  const audioBitsPerSecond = 128_000;
  const rawVideoBps = Math.floor(targetTotalBits / Math.max(1, totalDuration)) - audioBitsPerSecond;
  const videoBitsPerSecond = Math.max(600_000, Math.min(2_400_000, rawVideoBps));

  const canvasStream = canvas.captureStream(30);
  const audioCtx = createSafeAudioContext();
  let audioDest: MediaStreamAudioDestinationNode | null = null;

  if (audioCtx) {
    try {
      if (audioCtx.state === "suspended") {
        await audioCtx.resume();
      }
      audioDest = audioCtx.createMediaStreamDestination();
      for (const track of audioDest.stream.getAudioTracks()) {
        canvasStream.addTrack(track);
      }
    } catch {
      audioDest = null;
    }
  }

  const preferredMimes = [
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  const selectedMime = preferredMimes.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";

  const recorder = new MediaRecorder(canvasStream, {
    ...(selectedMime ? { mimeType: selectedMime } : {}),
    videoBitsPerSecond,
    audioBitsPerSecond,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  const recordingDone = new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: selectedMime || "video/mp4" }));
    recorder.onerror = () => reject(new Error("Could not render video on this phone."));
  });

  recorder.start(350);

  const stopMusic = startBuiltInMusicLoop(audioCtx, audioDest, trackId);

  let voiceAudioEl: HTMLAudioElement | null = null;
  if (voiceoverUrl && audioCtx && audioDest) {
    try {
      voiceAudioEl = new Audio(voiceoverUrl);
      voiceAudioEl.loop = false;
      const voiceSrc = audioCtx.createMediaElementSource(voiceAudioEl);
      voiceSrc.connect(audioDest);
      void voiceAudioEl.play().catch(() => {});
    } catch {
      /* ignore */
    }
  }

  let completedDuration = 0;

  try {
    for (let i = 0; i < slides.length; i++) {
      const slide = slides[i]!;

      if (slide.kind === "photo") {
        const img = new Image();
        img.src = slide.url;
        await new Promise<void>((resolve, reject) => {
          img.onload = () => resolve();
          img.onerror = () => reject(new Error(`Could not render photo slide ${i + 1}.`));
        });

        const srcW = img.naturalWidth || 720;
        const srcH = img.naturalHeight || 1280;
        const slideMs = slide.durationSeconds * 1000;

        await new Promise<void>((resolve) => {
          const startTime = performance.now();
          let rafId = 0;

          const tickPhoto = (now: number) => {
            const elapsedMs = now - startTime;
            if (elapsedMs >= slideMs) {
              cancelAnimationFrame(rafId);
              completedDuration += slide.durationSeconds;
              onProgress(Math.min(99, Math.round((completedDuration / totalDuration) * 100)));
              resolve();
              return;
            }

            const ratio = Math.min(1, elapsedMs / slideMs);
            const zoom = 1 + ratio * 0.08;
            drawBlurredBackgroundAndMedia(ctx, img, srcW, srcH, width, height, zoom);
            drawSlideCaption(ctx, width, height, slide.caption);

            if (slides.length > 1) {
              ctx.save();
              ctx.fillStyle = "rgba(5, 8, 17, 0.65)";
              ctx.fillRect(width - 116, 20, 96, 28);
              ctx.fillStyle = "#FFFFFF";
              ctx.font = "700 13px system-ui, -apple-system, sans-serif";
              ctx.textAlign = "center";
              ctx.textBaseline = "middle";
              ctx.fillText(`Story ${i + 1}/${slides.length}`, width - 68, 34);
              ctx.restore();
            }

            const currentTotal = completedDuration + elapsedMs / 1000;
            onProgress(Math.min(99, Math.round((currentTotal / totalDuration) * 100)));
            rafId = requestAnimationFrame(tickPhoto);
          };

          rafId = requestAnimationFrame(tickPhoto);
        });
      } else {
        const video = document.createElement("video");
        video.src = slide.url;
        video.playsInline = true;
        video.muted = true;
        video.preload = "auto";

        await new Promise<void>((resolve, reject) => {
          const timeout = window.setTimeout(() => reject(new Error(`Timed out loading clip ${i + 1}.`)), 15000);
          video.onloadedmetadata = () => {
            window.clearTimeout(timeout);
            resolve();
          };
          video.onerror = () => {
            window.clearTimeout(timeout);
            reject(new Error(`Could not read clip ${i + 1}.`));
          };
        });

        const srcW = video.videoWidth || 720;
        const srcH = video.videoHeight || 1280;

        await new Promise<void>((resolve, reject) => {
          let rafId = 0;
          let finished = false;

          const finishVideo = () => {
            if (finished) return;
            finished = true;
            cancelAnimationFrame(rafId);
            video.pause();
            completedDuration += slide.durationSeconds;
            onProgress(Math.min(99, Math.round((completedDuration / totalDuration) * 100)));
            resolve();
          };

          const tickVideo = () => {
            if (finished) return;
            if (video.ended) {
              finishVideo();
              return;
            }
            if (!video.paused) {
              drawBlurredBackgroundAndMedia(ctx, video, srcW, srcH, width, height, 1);
              drawSlideCaption(ctx, width, height, slide.caption);

              if (slides.length > 1) {
                ctx.save();
                ctx.fillStyle = "rgba(5, 8, 17, 0.65)";
                ctx.fillRect(width - 116, 20, 96, 28);
                ctx.fillStyle = "#FFFFFF";
                ctx.font = "700 13px system-ui, -apple-system, sans-serif";
                ctx.textAlign = "center";
                ctx.textBaseline = "middle";
                ctx.fillText(`Story ${i + 1}/${slides.length}`, width - 68, 34);
                ctx.restore();
              }

              const currentTotal = completedDuration + video.currentTime;
              onProgress(Math.min(99, Math.round((currentTotal / totalDuration) * 100)));
            }
            rafId = requestAnimationFrame(tickVideo);
          };

          video.onended = () => finishVideo();
          void video
            .play()
            .then(() => {
              rafId = requestAnimationFrame(tickVideo);
            })
            .catch((err) => {
              cancelAnimationFrame(rafId);
              reject(err);
            });
        });
      }
    }
  } finally {
    stopMusic();
    if (voiceAudioEl) {
      voiceAudioEl.pause();
    }
    if (recorder.state !== "inactive") {
      recorder.stop();
    }
  }

  const stitchedBlob = await recordingDone;
  if (audioCtx) {
    void audioCtx.close().catch(() => {});
  }
  onProgress(100);

  return {
    file: new File([stitchedBlob], "stitchly-story.mp4", { type: "video/mp4" }),
    totalDurationSeconds: Math.max(1, Math.round(totalDuration)),
  };
}

async function prepareR2Upload(input: {
  title: string;
  durationSeconds: number;
  fileSizeBytes: number;
  mimeType: string;
}): Promise<{ uploadUrl: string; videoId: string }> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error("Sign in to publish stories.");
  const url = `${SUPABASE_BASE_URL}/functions/v1/get-r2-upload-url`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(input),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || typeof body.uploadUrl !== "string" || typeof body.videoId !== "string") {
    throw new Error(
      body && typeof body.error === "string"
        ? body.error
        : `Upload could not be prepared (${response.status}). Check your connection and try again.`,
    );
  }
  return { uploadUrl: body.uploadUrl, videoId: body.videoId };
}

async function finalizeR2Upload(videoId: string): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error("Sign in to publish stories.");
  const url = `${SUPABASE_BASE_URL}/functions/v1/get-r2-upload-url`;
  const response = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ action: "finalize", videoId }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || body.ok !== true) {
    throw new Error(
      body && typeof body.error === "string"
        ? body.error
        : "Your story uploaded, but we could not publish it yet.",
    );
  }
}

function UploadPage() {
  const { user } = useLoopAuth();
  const [mode, setMode] = useState<UploadMode>("video");
  const [title, setTitle] = useState("");
  const [slides, setSlides] = useState<StorySlideItem[]>([]);
  const [selectedTrack, setSelectedTrack] = useState<BuiltInTrackId>("chill-vibe");
  const [voiceoverUrl, setVoiceoverUrl] = useState<string | null>(null);
  const [recordingVoice, setRecordingVoice] = useState(false);
  const [originalConfirmed, setOriginalConfirmed] = useState(false);
  const [uploadsToday, setUploadsToday] = useState(0);
  const [stage, setStage] = useState<UploadStage>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [publishedVideoId, setPublishedVideoId] = useState<string | null>(null);

  const singleVideoInputRef = useRef<HTMLInputElement | null>(null);
  const stitchInputRef = useRef<HTMLInputElement | null>(null);
  const voiceRecorderRef = useRef<MediaRecorder | null>(null);
  const voiceStreamRef = useRef<MediaStream | null>(null);

  const isBusy = stage === "stitching" || stage === "preparing" || stage === "uploading" || stage === "finalizing";

  useEffect(() => {
    if (!user) return;
    const twentyFourHoursAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    void supabase
      .from("videos")
      .select("id", { count: "exact", head: true })
      .eq("creator_id", user.id)
      .gte("created_at", twentyFourHoursAgo)
      .then(({ count: c }) => setUploadsToday(c ?? 0));
  }, [user]);

  const clearAllSlides = useCallback(() => {
    setSlides((prev) => {
      for (const s of prev) URL.revokeObjectURL(s.url);
      return [];
    });
    if (voiceoverUrl) URL.revokeObjectURL(voiceoverUrl);
    setVoiceoverUrl(null);
    setOriginalConfirmed(false);
    setStage("idle");
    setProgress(0);
    setError(null);
    if (singleVideoInputRef.current) singleVideoInputRef.current.value = "";
    if (stitchInputRef.current) stitchInputRef.current.value = "";
  }, [voiceoverUrl]);

  function switchMode(nextMode: UploadMode) {
    if (nextMode === mode || isBusy) return;
    clearAllSlides();
    setMode(nextMode);
  }

  async function handleSingleVideoSelected(event: ChangeEvent<HTMLInputElement>) {
    setError(null);
    setPublishedVideoId(null);
    const selected = event.target.files?.[0];
    if (!selected) return;

    const typeOk =
      VIDEO_MIME_TYPES.includes(selected.type) ||
      VIDEO_EXTENSIONS.some((ext) => selected.name.toLowerCase().endsWith(ext));
    if (!typeOk) {
      setError("Only MP4 or MOV video files are allowed in Video Upload mode.");
      return;
    }

    try {
      const probed = await probeMediaFile(selected);
      setSlides((prev) => {
        for (const old of prev) URL.revokeObjectURL(old.url);
        return [
          {
            id: `${Date.now()}-${Math.random()}`,
            kind: "video",
            file: selected,
            url: probed.url,
            durationSeconds: probed.durationSeconds,
          },
        ];
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read video file.");
    }
  }

  async function handleStitchFilesAdded(event: ChangeEvent<HTMLInputElement>) {
    setError(null);
    setPublishedVideoId(null);
    const selectedFiles = Array.from(event.target.files ?? []);
    if (selectedFiles.length === 0) return;

    const remainingSlots = MAX_STITCH_SLIDES - slides.length;
    if (remainingSlots <= 0) {
      setError(`You can stitch up to ${MAX_STITCH_SLIDES} photos or clips into one story.`);
      return;
    }

    const toProcess = selectedFiles.slice(0, remainingSlots);
    const added: StorySlideItem[] = [];

    for (const file of toProcess) {
      const typeOk =
        MIXED_MIME_TYPES.includes(file.type) ||
        MIXED_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext));
      if (!typeOk) {
        setError(`"${file.name}" is not supported. Pick photos (JPG/PNG) or videos (MP4/MOV) from your gallery.`);
        continue;
      }
      try {
        const probed = await probeMediaFile(file);
        added.push({
          id: `${Date.now()}-${Math.random()}`,
          kind: probed.kind,
          file,
          url: probed.url,
          durationSeconds: probed.durationSeconds,
          caption: "",
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not read one of your gallery files.");
      }
    }

    if (added.length > 0) {
      setSlides((prev) => [...prev, ...added]);
    }
    if (stitchInputRef.current) stitchInputRef.current.value = "";
  }

  function updateSlideDuration(slideId: string, seconds: number) {
    setSlides((prev) => prev.map((s) => (s.id === slideId ? { ...s, durationSeconds: seconds } : s)));
  }

  function updateSlideCaption(slideId: string, caption: string) {
    setSlides((prev) => prev.map((s) => (s.id === slideId ? { ...s, caption } : s)));
  }

  function moveSlide(index: number, direction: -1 | 1) {
    setSlides((prev) => {
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= prev.length) return prev;
      const copy = [...prev];
      const temp = copy[index]!;
      copy[index] = copy[targetIndex]!;
      copy[targetIndex] = temp;
      return copy;
    });
  }

  function removeSlide(slideId: string) {
    setSlides((prev) => {
      const target = prev.find((s) => s.id === slideId);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((s) => s.id !== slideId);
    });
  }

  async function toggleVoiceRecording() {
    if (recordingVoice) {
      voiceRecorderRef.current?.stop();
      setRecordingVoice(false);
      return;
    }

    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      toast.error("Voice recording is not supported on this mobile browser.");
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      voiceStreamRef.current = stream;
      const recorder = new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: "audio/webm" });
        if (voiceoverUrl) URL.revokeObjectURL(voiceoverUrl);
        setVoiceoverUrl(URL.createObjectURL(blob));
        for (const t of stream.getTracks()) t.stop();
        voiceStreamRef.current = null;
        toast.success("Voiceover recorded! It will play over your stitched story.");
      };
      voiceRecorderRef.current = recorder;
      recorder.start();
      setRecordingVoice(true);
    } catch {
      toast.error("Allow microphone access in your phone settings to record a voiceover.");
    }
  }

  const totalDurationSeconds = slides.reduce((acc, s) => acc + s.durationSeconds, 0);
  const roundedTotalDuration = Math.max(0, Math.round(totalDurationSeconds));
  const isMonetizedEligible = roundedTotalDuration >= MIN_VIDEO_DURATION_SECONDS;
  const secondsNeeded = Math.max(0, MIN_VIDEO_DURATION_SECONDS - roundedTotalDuration);
  const monetizationPct = Math.min(100, Math.round((roundedTotalDuration / MIN_VIDEO_DURATION_SECONDS) * 100));

  async function publishStory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!user) {
      setError("Sign in to publish.");
      return;
    }
    if (!title.trim()) {
      setError("Give your story or video a catchy title first.");
      toast.error("Add a title first.");
      return;
    }
    if (slides.length === 0) {
      setError(mode === "video" ? "Select a video file first." : "Select photos or clips from your gallery first.");
      return;
    }
    if (!originalConfirmed) {
      setError("Please tick the Original Content & No Copyright Music box before publishing.");
      toast.error("Confirm original content & no copyright music first.");
      return;
    }
    if (uploadsToday >= MAX_UPLOADS_PER_24_HOURS) {
      setError(`You can publish up to ${MAX_UPLOADS_PER_24_HOURS} posts every 24 hours.`);
      return;
    }

    const activeTrack: BuiltInTrackId = mode === "stitch" ? selectedTrack : "none";
    const activeVoice = mode === "stitch" ? voiceoverUrl : null;

    let finalFile: File;
    let finalDuration: number;

    if (mode === "stitch" || slides[0]!.file.size > MAX_VIDEO_BYTES) {
      setStage("stitching");
      setProgress(0);
      try {
        const stitched = await stitchSlidesIntoVideo(slides, activeTrack, activeVoice, (pct) => setProgress(pct));
        finalFile = stitched.file;
        finalDuration = stitched.totalDurationSeconds;
      } catch (err) {
        setStage("idle");
        setError(err instanceof Error ? err.message : "Could not process your video.");
        return;
      }
    } else {
      finalFile = slides[0]!.file;
      finalDuration = Math.max(1, Math.round(slides[0]!.durationSeconds));
    }

    const failure = validateUpload(finalFile.size, finalDuration, uploadsToday);
    if (failure) {
      setStage("idle");
      setError(
        failure === "file-too-large"
          ? `File is ${formatBytes(finalFile.size)} (max 25 MB). Try a shorter video or remove one slide.`
          : failure === "duration-too-short"
            ? "Could not read a valid duration."
            : `You have reached your ${MAX_UPLOADS_PER_24_HOURS} posts per 24h limit.`,
      );
      return;
    }

    setStage("preparing");
    setProgress(20);

    let prepareResult: { uploadUrl: string; videoId: string };
    try {
      prepareResult = await prepareR2Upload({
        title: title.trim(),
        durationSeconds: Math.max(1, Math.round(finalDuration)),
        fileSizeBytes: Math.round(finalFile.size),
        mimeType: "video/mp4",
      });
    } catch (err) {
      setStage("idle");
      setError(err instanceof Error ? err.message : "Could not prepare upload.");
      return;
    }

    setStage("uploading");
    setProgress(55);

    try {
      const putResponse = await fetch(prepareResult.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
        body: finalFile,
      });
      if (!putResponse.ok) {
        throw new Error(`Storage upload failed (${putResponse.status}).`);
      }
    } catch (err) {
      setStage("idle");
      setError(err instanceof Error ? err.message : "Could not upload file.");
      return;
    }

    setStage("finalizing");
    setProgress(85);

    try {
      await finalizeR2Upload(prepareResult.videoId);
    } catch (err) {
      setStage("idle");
      setError(err instanceof Error ? err.message : "Could not publish.");
      return;
    }

    setProgress(100);
    setStage("done");
    setPublishedVideoId(prepareResult.videoId);
    setUploadsToday((prev) => prev + 1);
    toast.success("Published! Your story is now live on Stitchly.");
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 pb-28 sm:py-8">
      <div className="mb-6 rounded-2xl border border-border/80 bg-gradient-to-br from-blue-600/15 via-sky-500/10 to-amber-500/10 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-2.5 py-0.5 text-[11px] font-bold text-primary">
              <Sparkles className="size-3" /> Stitchly Creator Studio
            </span>
            <h1 className="mt-2 text-2xl font-black tracking-tight">Create &amp; Get Paid</h1>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground sm:text-sm">
              Upload a full video or stitch <strong>5 gallery photos</strong> together to reach <strong>1 minute (1:00+)</strong> and unlock 5s skippable ad payouts.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="rounded-full px-3 py-1">
              {Math.max(0, MAX_UPLOADS_PER_24_HOURS - uploadsToday)}/{MAX_UPLOADS_PER_24_HOURS} left today
            </Badge>
            <Button asChild variant="outline" size="sm" className="rounded-full">
              <Link to="/dashboard">Earnings</Link>
            </Button>
          </div>
        </div>
      </div>

      {/* Clear 2-Section Mode Switcher */}
      <div className="mb-6 grid grid-cols-2 gap-2 rounded-2xl border border-border bg-card p-1.5 shadow-sm">
        <button
          type="button"
          onClick={() => switchMode("video")}
          disabled={isBusy}
          className={`flex items-center justify-center gap-2 rounded-xl px-3 py-3 text-xs font-extrabold transition-all sm:text-sm ${
            mode === "video"
              ? "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-md shadow-blue-500/25"
              : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
          }`}
        >
          <Video className="size-4 shrink-0" />
          <span>Upload a Video</span>
        </button>

        <button
          type="button"
          onClick={() => switchMode("stitch")}
          disabled={isBusy}
          className={`flex items-center justify-center gap-2 rounded-xl px-3 py-3 text-xs font-extrabold transition-all sm:text-sm ${
            mode === "stitch"
              ? "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-md shadow-blue-500/25"
              : "text-muted-foreground hover:bg-muted/70 hover:text-foreground"
          }`}
        >
          <ImagePlus className="size-4 shrink-0" />
          <span>Stitch Photos Together</span>
        </button>
      </div>

      {error && (
        <Alert variant="destructive" className="mb-6 rounded-xl">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Notice</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {stage === "done" && publishedVideoId ? (
        <div className="space-y-4 rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
          <h2 className="text-xl font-bold">Your story is live on Stitchly!</h2>
          <p className="text-sm text-muted-foreground">
            {isMonetizedEligible
              ? "Your 1-minute+ story qualifies for the 5-second skippable ad. Share it with your Facebook friends to start earning!"
              : "Published as a Standard story under 1 minute. Post 1:00+ next time to earn ad payouts."}
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Button asChild className="rounded-full">
              <Link to="/watch/$videoId" params={{ videoId: publishedVideoId }} search={{ t: 0 }}>
                Watch your story
              </Link>
            </Button>
            <Button
              variant="outline"
              className="rounded-full"
              onClick={() => {
                setTitle("");
                clearAllSlides();
                setPublishedVideoId(null);
              }}
            >
              Post another
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={publishStory} className="space-y-6 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
          <div className="space-y-2">
            <Label htmlFor="story-title">{mode === "video" ? "Video title *" : "Stitched story title *"}</Label>
            <Input
              id="story-title"
              placeholder={
                mode === "video"
                  ? "e.g. My full 1-minute campus story 👀"
                  : "e.g. 5 moments from my day in Jeffreys Bay 📸"
              }
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={isBusy}
              maxLength={120}
              className="rounded-xl"
            />
          </div>

          {mode === "video" && (
            <div className="space-y-3">
              <Label htmlFor="single-video-file" className="flex items-center gap-1.5">
                <Video className="size-4 text-primary" /> Choose video file (MP4 or MOV) *
              </Label>
              <Input
                ref={singleVideoInputRef}
                id="single-video-file"
                type="file"
                accept="video/mp4,video/quicktime,.mp4,.mov"
                onChange={(e) => void handleSingleVideoSelected(e)}
                disabled={isBusy}
                className="rounded-xl"
              />
              {slides.length > 0 && slides[0] && (
                <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3.5 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold">
                      {slides[0].file.name} · {formatBytes(slides[0].file.size)} · {durationToText(roundedTotalDuration)}
                    </span>
                    {slides[0].file.size > MAX_VIDEO_BYTES && (
                      <Badge variant="outline">Will auto-compress in HD</Badge>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    {isMonetizedEligible ? (
                      <span className="flex items-center gap-1.5 font-bold text-emerald-500">
                        <BadgeCheck className="size-4" /> 1-minute+ video — Eligible for 5s skippable ad payouts!
                      </span>
                    ) : (
                      <span className="flex items-center gap-1.5 font-semibold text-amber-500">
                        <Info className="size-4" /> Under 1:00 ({durationToText(roundedTotalDuration)}) — Publishes as Standard (non-monetized)
                      </span>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {mode === "stitch" && (
            <>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label htmlFor="gallery-media" className="flex items-center gap-1.5">
                    <ImagePlus className="size-4 text-primary" /> Pick photos or short clips from gallery (up to {MAX_STITCH_SLIDES}) *
                  </Label>
                  <span className="text-xs font-semibold text-muted-foreground">
                    Total: {durationToText(roundedTotalDuration)}
                  </span>
                </div>

                <div>
                  <input
                    ref={stitchInputRef}
                    id="gallery-media"
                    type="file"
                    multiple
                    accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,.jpg,.jpeg,.png,.webp,.mp4,.mov"
                    onChange={(e) => void handleStitchFilesAdded(e)}
                    disabled={isBusy || slides.length >= MAX_STITCH_SLIDES}
                    className="hidden"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => stitchInputRef.current?.click()}
                    disabled={isBusy || slides.length >= MAX_STITCH_SLIDES}
                    className="w-full justify-center gap-2 rounded-xl border-dashed py-6 text-sm"
                  >
                    <ImagePlus className="size-5 text-primary" />
                    {slides.length === 0
                      ? "Tap to select 5 photos from your gallery"
                      : `Add more photos or clips (${slides.length}/${MAX_STITCH_SLIDES})`}
                  </Button>
                </div>

                {slides.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      {isMonetizedEligible ? (
                        <span className="flex items-center gap-1.5 font-bold text-emerald-500">
                          <BadgeCheck className="size-4" /> 1-minute goal reached ({durationToText(roundedTotalDuration)}) — Eligible for 5s skippable ad payouts!
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5 font-semibold text-amber-500">
                          <Info className="size-4" /> Add {secondsNeeded}s more ({durationToText(roundedTotalDuration)} / 1:00) — tip: 5 photos at 12s each = 1:00!
                        </span>
                      )}
                      <span className="font-bold text-muted-foreground">{monetizationPct}%</span>
                    </div>
                    <Progress value={monetizationPct} />
                  </div>
                )}

                {slides.length > 0 && (
                  <div className="space-y-2.5 pt-1">
                    <p className="text-xs font-semibold text-muted-foreground">
                      Stitched slides ({slides.length} {slides.length === 1 ? "slide" : "slides"} in order):
                    </p>
                    <div className="grid gap-2.5">
                      {slides.map((slide, idx) => (
                        <div
                          key={slide.id}
                          className="space-y-2 rounded-xl border border-border bg-background/80 p-3 text-xs"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2.5">
                              <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/15 font-bold text-primary">
                                {idx + 1}
                              </span>
                              {slide.kind === "photo" ? (
                                <img
                                  src={slide.url}
                                  alt={`Slide ${idx + 1}`}
                                  className="size-10 shrink-0 rounded-md border border-border object-cover"
                                />
                              ) : (
                                <div className="grid size-10 shrink-0 place-items-center rounded-md border border-border bg-muted">
                                  <Film className="size-4 text-primary" />
                                </div>
                              )}
                              <div className="min-w-0">
                                <p className="truncate font-semibold">{slide.file.name}</p>
                                <p className="text-[11px] text-muted-foreground">
                                  {slide.kind === "photo" ? "Photo slide" : "Video clip"} · {durationToText(slide.durationSeconds)}
                                </p>
                              </div>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              {slide.kind === "photo" && (
                                <div className="mr-1 flex items-center gap-1">
                                  {[8, 12, 15].map((sec) => (
                                    <button
                                      key={sec}
                                      type="button"
                                      onClick={() => updateSlideDuration(slide.id, sec)}
                                      className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                        slide.durationSeconds === sec
                                          ? "bg-primary text-primary-foreground"
                                          : "bg-muted text-muted-foreground hover:text-foreground"
                                      }`}
                                    >
                                      {sec}s
                                    </button>
                                  ))}
                                </div>
                              )}
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                disabled={isBusy || idx === 0}
                                onClick={() => moveSlide(idx, -1)}
                                aria-label="Move up"
                                className="size-7"
                              >
                                <ArrowUp className="size-3.5" />
                              </Button>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                disabled={isBusy || idx === slides.length - 1}
                                onClick={() => moveSlide(idx, 1)}
                                aria-label="Move down"
                                className="size-7"
                              >
                                <ArrowDown className="size-3.5" />
                              </Button>
                              <Button
                                type="button"
                                size="icon"
                                variant="ghost"
                                disabled={isBusy}
                                onClick={() => removeSlide(slide.id)}
                                aria-label="Remove slide"
                                className="size-7 text-muted-foreground hover:text-destructive"
                              >
                                <Trash2 className="size-3.5" />
                              </Button>
                            </div>
                          </div>

                          <Input
                            placeholder={`Optional caption text on slide ${idx + 1}...`}
                            value={slide.caption ?? ""}
                            onChange={(e) => updateSlideCaption(slide.id, e.target.value)}
                            disabled={isBusy}
                            maxLength={70}
                            className="h-8 text-xs"
                          />
                        </div>
                      ))}
                    </div>

                    {slides.length < MAX_STITCH_SLIDES && !isBusy && (
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        onClick={() => stitchInputRef.current?.click()}
                        className="gap-1.5 rounded-full text-xs"
                      >
                        <Plus className="size-3.5" /> Add another photo or clip
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {slides.length > 0 && (
                <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
                  <div className="space-y-1.5">
                    <Label className="flex items-center gap-1.5 text-xs font-bold">
                      <Music className="size-3.5 text-primary" /> Add Built-In Non-Copyright Sound
                    </Label>
                    <div className="flex flex-wrap gap-1.5">
                      {BUILT_IN_TRACKS.map((track) => (
                        <Button
                          key={track.id}
                          type="button"
                          size="sm"
                          variant={selectedTrack === track.id ? "default" : "outline"}
                          onClick={() => setSelectedTrack(track.id)}
                          disabled={isBusy}
                          className="h-7 rounded-full px-3 text-xs"
                        >
                          {track.label}
                        </Button>
                      ))}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Volume2 className="size-3.5 text-primary" />
                      {voiceoverUrl ? "Voiceover attached ✓" : "Or record your own voice telling the story:"}
                    </span>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={recordingVoice ? "destructive" : "secondary"}
                        onClick={() => void toggleVoiceRecording()}
                        disabled={isBusy}
                        className="h-7 gap-1.5 rounded-full text-xs"
                      >
                        {recordingVoice ? (
                          <>
                            <Square className="size-3 fill-current" /> Stop recording
                          </>
                        ) : (
                          <>
                            <Mic className="size-3.5" /> {voiceoverUrl ? "Re-record voice" : "Record voiceover"}
                          </>
                        )}
                      </Button>
                      {voiceoverUrl && !recordingVoice && (
                        <button
                          type="button"
                          onClick={() => {
                            URL.revokeObjectURL(voiceoverUrl);
                            setVoiceoverUrl(null);
                          }}
                          className="text-xs text-muted-foreground underline hover:text-foreground"
                        >
                          Remove
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          <label
            htmlFor="original-content-check"
            className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/30 p-3.5 text-xs leading-relaxed"
          >
            <input
              id="original-content-check"
              type="checkbox"
              checked={originalConfirmed}
              onChange={(e) => setOriginalConfirmed(e.target.checked)}
              disabled={isBusy}
              className="mt-0.5 size-4 shrink-0 accent-primary"
            />
            <span>
              <strong className="flex items-center gap-1 text-foreground">
                <ShieldCheck className="size-3.5 text-emerald-500" /> Original Content &amp; No Copyright Music *
              </strong>
              I confirm this content is my own original work with original audio or Stitchly&apos;s built-in non-copyright beats —{" "}
              <strong>no copyrighted music, radio songs, or reposted videos</strong>.
            </span>
          </label>

          {isBusy && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 animate-spin text-primary" />
                  {stage === "stitching" &&
                    (mode === "stitch"
                      ? `Stitching ${slides.length} slides with sound into 1 video...`
                      : "Optimizing video in HD (under 25 MB)...")}
                  {stage === "preparing" && "Preparing upload..."}
                  {stage === "uploading" && "Uploading to Stitchly..."}
                  {stage === "finalizing" && "Publishing to feed..."}
                </span>
                <span>{progress}%</span>
              </div>
              <Progress value={progress} />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              disabled={isBusy || slides.length === 0 || recordingVoice}
              className="gap-2 rounded-full bg-gradient-to-r from-blue-600 to-sky-500 px-6 text-white shadow-md shadow-blue-500/20 hover:from-blue-700 hover:to-sky-600"
            >
              {mode === "stitch" ? <Film className="h-4 w-4" /> : <Upload className="h-4 w-4" />}
              {isBusy
                ? "Processing..."
                : mode === "stitch"
                  ? `Stitch ${slides.length || ""} ${slides.length === 1 ? "slide" : "slides"} & Publish`
                  : "Publish video"}
            </Button>
            {slides.length > 0 && !isBusy && (
              <Button type="button" variant="ghost" onClick={clearAllSlides} className="rounded-full">
                Clear
              </Button>
            )}
          </div>

          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Wallet className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Videos and stitched stories 1 minute (60s) or longer unlock the 5-second skippable ad and earn 70% of ad revenue paid via SA bank EFT.
            </span>
          </p>
        </form>
      )}
    </div>
  );
}
