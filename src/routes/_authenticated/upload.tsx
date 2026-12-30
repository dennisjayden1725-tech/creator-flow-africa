import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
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
  Play,
  Plus,
  Search,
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
        content: "Upload real videos or stitch real camera photos with 100 copyright-free beats on Stitchly.",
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

type BeatPreset = {
  id: string;
  label: string;
  genre: string;
  bpm: number;
  notes: number[];
  wave: OscillatorType;
};

const GENRES: { genre: string; bpm: number; scale: number[]; wave: OscillatorType; names: string[] }[] = [
  {
    genre: "Mzansi Log Drum",
    bpm: 112,
    scale: [110.0, 130.81, 146.83, 164.81, 196.0],
    wave: "sine",
    names: ["J-Bay Sunset", "Soweto Morning", "Yanos Deep", "Kasi Sunday", "Jozi Skyline", "Durban Beach", "Pretoria Drift", "Cape Golden", "Mzansi Soul", "Midnight Log", "Township Dawn", "Smooth Piano", "Amapiano Breeze", "Velvet Bass", "Summer Taxi", "Ekasi Chill", "Deep Horizon", "South Coast", "Golden Pulse", "Afterhours"],
  },
  {
    genre: "Afrobeats Bounce",
    bpm: 104,
    scale: [261.63, 293.66, 329.63, 392.0, 440.0],
    wave: "triangle",
    names: ["Lagos to Jozi", "Palm Wine", "Afro Sunbeam", "Warm Island", "Rhythm Smile", "Tropical Story", "Sweet Walk", "Afro Glow", "Good Energy", "Coastal Drum", "Sunkissed", "Daytime Bounce", "Joyful Steps", "Afro Velvet", "Bright Horizon", "Evening Breeze", "Soulful Pluck", "Weekend Vibe", "Honey Drums", "Golden Coast"],
  },
  {
    genre: "Lo-Fi Vlog",
    bpm: 86,
    scale: [220.0, 261.63, 329.63, 392.0, 493.88],
    wave: "sine",
    names: ["Coffee Camera", "Rainy Window", "Campus Break", "Quiet Thoughts", "Soft Tape", "Late Recap", "Cozy Room", "Dreamy Frame", "Gentle Sunday", "Warm Tea", "Cloudy Walk", "Peaceful Road", "Retro Diary", "Mellow Sunset", "Chill Montage", "Faded Card", "Calm Focus", "Dusty Vinyl", "Sketchbook", "Starlight"],
  },
  {
    genre: "Chill Keys",
    bpm: 94,
    scale: [246.94, 293.66, 369.99, 440.0, 587.33],
    wave: "triangle",
    names: ["Crystal Rhodes", "Pure Keys", "Clean Slate", "Ocean Chords", "Morning Dew", "Soft Horizon", "Silk Ivory", "Breezy Day", "Lighthearted", "Floating Cloud", "Clear Skies", "Silver Lining", "Gentle Tide", "Warm Embrace", "Simple Joys", "Fresh Start", "Velvet Morning", "Sunlit Path", "Serene Moment", "Easy Listen"],
  },
  {
    genre: "Upbeat Story",
    bpm: 120,
    scale: [293.66, 349.23, 440.0, 523.25, 659.25],
    wave: "triangle",
    names: ["Let's Go", "Hustle Shine", "Fast Forward", "Energy Boost", "City Rush", "Big Moves", "High Spirits", "Winning Streak", "Pop Sparkle", "Ready Set Go", "Bright Tempo", "Weekend Turnup", "Good News", "On The Move", "Fresh Energy", "Next Level", "Vibrant Day", "Happy Feet", "Momentum", "Spotlight"],
  },
];

const BUILT_IN_BEATS: BeatPreset[] = [
  { id: "none", label: "No background beat (Original audio only)", genre: "None", bpm: 100, notes: [], wave: "sine" },
  ...GENRES.flatMap((g, gi) =>
    g.names.map((name, ni) => {
      const idx = gi * 20 + ni + 1;
      return {
        id: `beat-${idx}`,
        label: `#${idx} ${name}`,
        genre: g.genre,
        bpm: g.bpm + (ni % 9) - 4,
        notes: g.scale.map((_, i) => g.scale[(i + ni) % g.scale.length]!),
        wave: g.wave,
      };
    }),
  ),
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

function checkBlockedFilename(fileName: string): string | null {
  const lower = fileName.toLowerCase();
  if (
    lower.includes("screenshot") ||
    lower.includes("screen_shot") ||
    lower.includes("screen-shot") ||
    lower.includes("screencap") ||
    lower.includes("screen_record") ||
    lower.includes("screenrecord")
  ) {
    return `"${fileName}" was blocked because screenshots and screen recordings are not allowed. Upload real camera photos or videos of yourself.`;
  }
  if (
    lower.includes("-wa0") ||
    lower.includes("whatsapp image") ||
    lower.includes("whatsapp video") ||
    lower.startsWith("fb_img_") ||
    lower.includes("tiktok") ||
    lower.includes("instagram") ||
    lower.includes("snapchat-")
  ) {
    return `"${fileName}" looks like a saved/reposted file from another app. Only original camera photos and videos are allowed.`;
  }
  return null;
}

function inspectPhotoQuality(img: HTMLImageElement, fileName: string): string | null {
  const w = img.naturalWidth;
  const h = img.naturalHeight;

  if (w < 480 || h < 480) {
    return `"${fileName}" is too low quality (${w}x${h}). Use real full-resolution camera photos.`;
  }

  // Check pixel variance to block blank/solid junk images and app screenshots with flat UI bars
  const sampleW = 120;
  const sampleH = Math.max(120, Math.round((h / w) * sampleW));
  const canvas = document.createElement("canvas");
  canvas.width = sampleW;
  canvas.height = sampleH;
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, sampleW, sampleH);
  const data = ctx.getImageData(0, 0, sampleW, sampleH).data;

  const regionVariance = (startY: number, endY: number) => {
    let sum = 0;
    let sumSq = 0;
    let count = 0;
    for (let y = startY; y < endY; y++) {
      for (let x = 4; x < sampleW - 4; x++) {
        const idx = (y * sampleW + x) * 4;
        const lum = 0.299 * data[idx]! + 0.587 * data[idx + 1]! + 0.114 * data[idx + 2]!;
        sum += lum;
        sumSq += lum * lum;
        count++;
      }
    }
    if (count === 0) return 999;
    const mean = sum / count;
    return sumSq / count - mean * mean;
  };

  const overallVar = regionVariance(0, sampleH);
  if (overallVar < 110) {
    return `"${fileName}" was blocked as a blank or solid-color junk image. Post real photos of yourself and your day.`;
  }

  // Tall phone screen aspect ratio (e.g. 9:19.5 / 9:20) + flat solid status/navigation UI bars = phone screenshot
  const aspect = h / w;
  if (aspect >= 1.88) {
    const topStripH = Math.max(4, Math.round(sampleH * 0.035));
    const botStripH = Math.max(4, Math.round(sampleH * 0.04));
    const topVar = regionVariance(0, topStripH);
    const botVar = regionVariance(sampleH - botStripH, sampleH);
    if (topVar < 4 || botVar < 4) {
      return `"${fileName}" looks like a phone screenshot (detected app status/navigation bar). Only real camera photos are allowed.`;
    }
  }

  return null;
}

function probeMediaFile(file: File): Promise<{ kind: SlideKind; url: string; durationSeconds: number }> {
  return new Promise((resolve, reject) => {
    const nameBlockReason = checkBlockedFilename(file.name);
    if (nameBlockReason) {
      reject(new Error(nameBlockReason));
      return;
    }

    const url = URL.createObjectURL(file);
    if (isImageFile(file)) {
      const img = new Image();
      img.onload = () => {
        const qualityBlockReason = inspectPhotoQuality(img, file.name);
        if (qualityBlockReason) {
          URL.revokeObjectURL(url);
          reject(new Error(qualityBlockReason));
          return;
        }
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
  destination: AudioNode | null,
  beatId: string,
): () => void {
  const beat = BUILT_IN_BEATS.find((b) => b.id === beatId);
  if (!audioCtx || !destination || !beat || beat.id === "none" || beat.notes.length === 0) {
    return () => {};
  }
  const masterGain = audioCtx.createGain();
  masterGain.gain.value = 0.14;
  masterGain.connect(destination);

  let step = 0;
  const stepMs = Math.round((60 / beat.bpm) * 1000);

  const playStep = () => {
    try {
      const now = audioCtx.currentTime;
      const freq = beat.notes[step % beat.notes.length]!;
      step += 1;
      const osc = audioCtx.createOscillator();
      const noteGain = audioCtx.createGain();
      osc.type = beat.wave;
      osc.frequency.setValueAtTime(freq, now);
      noteGain.gain.setValueAtTime(0.001, now);
      noteGain.gain.exponentialRampToValueAtTime(0.35, now + 0.04);
      noteGain.gain.exponentialRampToValueAtTime(0.001, now + Math.max(0.25, stepMs / 1000 - 0.03));
      osc.connect(noteGain);
      noteGain.connect(masterGain);
      osc.start(now);
      osc.stop(now + Math.max(0.28, stepMs / 1000));
    } catch {
      /* ignore */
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

function drawSlideFrame(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  width: number,
  height: number,
  zoomScale = 1,
  caption?: string,
) {
  ctx.fillStyle = "#050811";
  ctx.fillRect(0, 0, width, height);

  ctx.save();
  ctx.globalAlpha = 0.35;
  const bgScale = Math.max(width / srcW, height / srcH) * 1.08;
  ctx.drawImage(source, (width - srcW * bgScale) / 2, (height - srcH * bgScale) / 2, srcW * bgScale, srcH * bgScale);
  ctx.restore();

  const fitScale = Math.min(width / srcW, height / srcH) * zoomScale;
  ctx.drawImage(source, (width - srcW * fitScale) / 2, (height - srcH * fitScale) / 2, srcW * fitScale, srcH * fitScale);

  const text = caption?.trim();
  if (text) {
    ctx.save();
    ctx.font = "800 32px system-ui, -apple-system, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const tw = Math.min(width * 0.88, ctx.measureText(text).width);
    ctx.fillStyle = "rgba(5, 8, 17, 0.82)";
    ctx.fillRect(width / 2 - tw / 2 - 16, height * 0.78 - 22, tw + 32, 44);
    ctx.fillStyle = "#FFFFFF";
    ctx.fillText(text, width / 2, height * 0.78, width * 0.86);
    ctx.restore();
  }
}

async function stitchSlidesIntoVideo(
  slides: StorySlideItem[],
  beatId: string,
  voiceoverUrl: string | null,
  onProgress: (pct: number) => void,
): Promise<{ file: File; totalDurationSeconds: number }> {
  const totalDuration = slides.reduce((acc, s) => acc + s.durationSeconds, 0);
  const hasPhotos = slides.some((s) => s.kind === "photo");
  const hasCaptions = slides.some((s) => Boolean(s.caption?.trim()));
  const hasExtraAudio = beatId !== "none" || Boolean(voiceoverUrl);

  if (slides.length === 1 && !hasPhotos && !hasCaptions && !hasExtraAudio && slides[0]!.file.size <= MAX_VIDEO_BYTES) {
    return {
      file: slides[0]!.file,
      totalDurationSeconds: Math.max(1, Math.round(slides[0]!.durationSeconds)),
    };
  }

  if (typeof MediaRecorder === "undefined") {
    throw new Error("Your browser does not support stitching yet. Please upload a single MP4 video under 25 MB.");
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
      if (audioCtx.state === "suspended") await audioCtx.resume();
      audioDest = audioCtx.createMediaStreamDestination();
      for (const track of audioDest.stream.getAudioTracks()) canvasStream.addTrack(track);
    } catch {
      audioDest = null;
    }
  }

  const preferredMimes = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"];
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
  const stopMusic = startBuiltInMusicLoop(audioCtx, audioDest, beatId);

  let voiceAudioEl: HTMLAudioElement | null = null;
  if (voiceoverUrl && audioCtx && audioDest) {
    try {
      voiceAudioEl = new Audio(voiceoverUrl);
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
          const tick = (now: number) => {
            const elapsedMs = now - startTime;
            if (elapsedMs >= slideMs) {
              cancelAnimationFrame(rafId);
              completedDuration += slide.durationSeconds;
              onProgress(Math.min(99, Math.round((completedDuration / totalDuration) * 100)));
              resolve();
              return;
            }
            const zoom = 1 + Math.min(1, elapsedMs / slideMs) * 0.08;
            drawSlideFrame(ctx, img, srcW, srcH, width, height, zoom, slide.caption);
            onProgress(Math.min(99, Math.round(((completedDuration + elapsedMs / 1000) / totalDuration) * 100)));
            rafId = requestAnimationFrame(tick);
          };
          rafId = requestAnimationFrame(tick);
        });
      } else {
        const video = document.createElement("video");
        video.src = slide.url;
        video.playsInline = true;
        video.muted = true;
        video.preload = "auto";
        await new Promise<void>((resolve, reject) => {
          const t = window.setTimeout(() => reject(new Error(`Timed out loading clip ${i + 1}.`)), 15000);
          video.onloadedmetadata = () => {
            window.clearTimeout(t);
            resolve();
          };
          video.onerror = () => {
            window.clearTimeout(t);
            reject(new Error(`Could not read clip ${i + 1}.`));
          };
        });
        const srcW = video.videoWidth || 720;
        const srcH = video.videoHeight || 1280;

        await new Promise<void>((resolve, reject) => {
          let rafId = 0;
          let finished = false;
          const finish = () => {
            if (finished) return;
            finished = true;
            cancelAnimationFrame(rafId);
            video.pause();
            completedDuration += slide.durationSeconds;
            onProgress(Math.min(99, Math.round((completedDuration / totalDuration) * 100)));
            resolve();
          };
          const tick = () => {
            if (finished) return;
            if (video.ended) {
              finish();
              return;
            }
            if (!video.paused) {
              drawSlideFrame(ctx, video, srcW, srcH, width, height, 1, slide.caption);
              onProgress(Math.min(99, Math.round(((completedDuration + video.currentTime) / totalDuration) * 100)));
            }
            rafId = requestAnimationFrame(tick);
          };
          video.onended = () => finish();
          void video
            .play()
            .then(() => {
              rafId = requestAnimationFrame(tick);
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
    if (voiceAudioEl) voiceAudioEl.pause();
    if (recorder.state !== "inactive") recorder.stop();
  }

  const stitchedBlob = await recordingDone;
  if (audioCtx) void audioCtx.close().catch(() => {});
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
  const response = await fetch(`${SUPABASE_BASE_URL}/functions/v1/get-r2-upload-url`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || typeof body.uploadUrl !== "string" || typeof body.videoId !== "string") {
    throw new Error(body && typeof body.error === "string" ? body.error : `Upload could not be prepared (${response.status}).`);
  }
  return { uploadUrl: body.uploadUrl, videoId: body.videoId };
}

async function finalizeR2Upload(videoId: string): Promise<void> {
  const { data: sessionData } = await supabase.auth.getSession();
  const token = sessionData.session?.access_token;
  if (!token) throw new Error("Sign in to publish stories.");
  const response = await fetch(`${SUPABASE_BASE_URL}/functions/v1/get-r2-upload-url`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ action: "finalize", videoId }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body || body.ok !== true) {
    throw new Error(body && typeof body.error === "string" ? body.error : "Could not publish story yet.");
  }
}

function UploadPage() {
  const { user } = useLoopAuth();
  const [mode, setMode] = useState<UploadMode>("video");
  const [title, setTitle] = useState("");
  const [slides, setSlides] = useState<StorySlideItem[]>([]);
  const [selectedBeat, setSelectedBeat] = useState<string>("beat-1");
  const [beatGenreFilter, setBeatGenreFilter] = useState<string>("All");
  const [beatSearch, setBeatSearch] = useState("");
  const [previewingBeatId, setPreviewingBeatId] = useState<string | null>(null);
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
  const previewStopRef = useRef<(() => void) | null>(null);
  const previewAudioCtxRef = useRef<AudioContext | null>(null);

  const isBusy = stage === "stitching" || stage === "preparing" || stage === "uploading" || stage === "finalizing";

  const stopBeatPreview = useCallback(() => {
    if (previewStopRef.current) {
      previewStopRef.current();
      previewStopRef.current = null;
    }
    if (previewAudioCtxRef.current) {
      void previewAudioCtxRef.current.close().catch(() => {});
      previewAudioCtxRef.current = null;
    }
    setPreviewingBeatId(null);
  }, []);

  useEffect(() => () => stopBeatPreview(), [stopBeatPreview]);

  async function toggleBeatPreview(beatId: string) {
    if (previewingBeatId === beatId) {
      stopBeatPreview();
      return;
    }
    stopBeatPreview();
    if (beatId === "none") return;
    const ctx = createSafeAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") await ctx.resume();
    previewAudioCtxRef.current = ctx;
    previewStopRef.current = startBuiltInMusicLoop(ctx, ctx.destination, beatId);
    setPreviewingBeatId(beatId);
  }

  useEffect(() => {
    if (!user) return;
    const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    void supabase
      .from("videos")
      .select("id", { count: "exact", head: true })
      .eq("creator_id", user.id)
      .gte("created_at", since)
      .then(({ count: c }) => setUploadsToday(c ?? 0));
  }, [user]);

  const clearAllSlides = useCallback(() => {
    stopBeatPreview();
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
  }, [stopBeatPreview, voiceoverUrl]);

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
        return [{ id: `${Date.now()}-${Math.random()}`, kind: "video", file: selected, url: probed.url, durationSeconds: probed.durationSeconds }];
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
    const added: StorySlideItem[] = [];
    for (const file of selectedFiles.slice(0, remainingSlots)) {
      const typeOk =
        MIXED_MIME_TYPES.includes(file.type) ||
        MIXED_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext));
      if (!typeOk) {
        setError(`"${file.name}" is not supported. Pick real camera photos (JPG/PNG) or videos (MP4/MOV).`);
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
        const msg = err instanceof Error ? err.message : "Could not read file.";
        setError(msg);
        toast.error(msg);
      }
    }
    if (added.length > 0) setSlides((prev) => [...prev, ...added]);
    if (stitchInputRef.current) stitchInputRef.current.value = "";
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
    stopBeatPreview();
    if (recordingVoice) {
      voiceRecorderRef.current?.stop();
      setRecordingVoice(false);
      return;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") {
      toast.error("Voice recording is not supported on this browser.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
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
        toast.success("Voiceover recorded!");
      };
      voiceRecorderRef.current = recorder;
      recorder.start();
      setRecordingVoice(true);
    } catch {
      toast.error("Allow microphone access to record a voiceover.");
    }
  }

  const filteredBeats = useMemo(() => {
    const q = beatSearch.trim().toLowerCase();
    return BUILT_IN_BEATS.filter((beat) => {
      if (beat.id === "none") return true;
      const matchesGenre = beatGenreFilter === "All" || beat.genre === beatGenreFilter;
      const matchesQuery = !q || beat.label.toLowerCase().includes(q) || beat.genre.toLowerCase().includes(q);
      return matchesGenre && matchesQuery;
    });
  }, [beatGenreFilter, beatSearch]);

  const activeBeatObj = BUILT_IN_BEATS.find((b) => b.id === selectedBeat) ?? BUILT_IN_BEATS[0]!;
  const roundedTotalDuration = Math.max(0, Math.round(slides.reduce((acc, s) => acc + s.durationSeconds, 0)));
  const isMonetizedEligible = roundedTotalDuration >= MIN_VIDEO_DURATION_SECONDS;
  const secondsNeeded = Math.max(0, MIN_VIDEO_DURATION_SECONDS - roundedTotalDuration);
  const monetizationPct = Math.min(100, Math.round((roundedTotalDuration / MIN_VIDEO_DURATION_SECONDS) * 100));

  async function publishStory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    stopBeatPreview();
    setError(null);

    if (!user) return setError("Sign in to publish.");
    if (!title.trim()) return setError("Give your story or video a catchy title first.");
    if (slides.length === 0) return setError("Select real photos or a video first.");
    if (!originalConfirmed) return setError("Please tick the Real Camera Photos & No Screenshots / Copyright Music box.");
    if (uploadsToday >= MAX_UPLOADS_PER_24_HOURS) {
      return setError(`You can publish up to ${MAX_UPLOADS_PER_24_HOURS} posts every 24 hours.`);
    }

    let finalFile: File;
    let finalDuration: number;

    if (mode === "stitch" || slides[0]!.file.size > MAX_VIDEO_BYTES) {
      setStage("stitching");
      setProgress(0);
      try {
        const stitched = await stitchSlidesIntoVideo(
          slides,
          mode === "stitch" ? selectedBeat : "none",
          mode === "stitch" ? voiceoverUrl : null,
          (pct) => setProgress(pct),
        );
        finalFile = stitched.file;
        finalDuration = stitched.totalDurationSeconds;
      } catch (err) {
        setStage("idle");
        return setError(err instanceof Error ? err.message : "Could not process video.");
      }
    } else {
      finalFile = slides[0]!.file;
      finalDuration = Math.max(1, Math.round(slides[0]!.durationSeconds));
    }

    const failure = validateUpload(finalFile.size, finalDuration, uploadsToday);
    if (failure) {
      setStage("idle");
      return setError(
        failure === "file-too-large"
          ? `File is ${formatBytes(finalFile.size)} (max 25 MB).`
          : failure === "duration-too-short"
            ? "Invalid duration."
            : `Daily upload limit (${MAX_UPLOADS_PER_24_HOURS}) reached.`,
      );
    }

    setStage("preparing");
    setProgress(20);
    let prep: { uploadUrl: string; videoId: string };
    try {
      prep = await prepareR2Upload({
        title: title.trim(),
        durationSeconds: Math.max(1, Math.round(finalDuration)),
        fileSizeBytes: Math.round(finalFile.size),
        mimeType: "video/mp4",
      });
    } catch (err) {
      setStage("idle");
      return setError(err instanceof Error ? err.message : "Could not prepare upload.");
    }

    setStage("uploading");
    setProgress(55);
    try {
      const putRes = await fetch(prep.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
        body: finalFile,
      });
      if (!putRes.ok) throw new Error(`Upload failed (${putRes.status}).`);
    } catch (err) {
      setStage("idle");
      return setError(err instanceof Error ? err.message : "Could not upload file.");
    }

    setStage("finalizing");
    setProgress(85);
    try {
      await finalizeR2Upload(prep.videoId);
    } catch (err) {
      setStage("idle");
      return setError(err instanceof Error ? err.message : "Could not publish.");
    }

    setProgress(100);
    setStage("done");
    setPublishedVideoId(prep.videoId);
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
              Upload a real video or stitch <strong>5 real camera photos</strong> with <strong>100 copyright-free beats</strong> to hit <strong>1 minute (1:00+)</strong> and earn from 5s skippable ads.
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

      <div className="mb-6 grid grid-cols-2 gap-2 rounded-2xl border border-border bg-card p-1.5 shadow-sm">
        <button
          type="button"
          onClick={() => switchMode("video")}
          disabled={isBusy}
          className={`flex items-center justify-center gap-2 rounded-xl px-3 py-3 text-xs font-extrabold transition-all sm:text-sm ${
            mode === "video"
              ? "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-md"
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
              ? "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-md"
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
          <AlertTitle>Blocked or Invalid Media</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {stage === "done" && publishedVideoId ? (
        <div className="space-y-4 rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
          <h2 className="text-xl font-bold">Your story is live on Stitchly!</h2>
          <p className="text-sm text-muted-foreground">
            {isMonetizedEligible
              ? "Your 1-minute+ story qualifies for the 5-second skippable ad. Share it on Facebook to start earning!"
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
              placeholder={mode === "video" ? "e.g. My full 1-minute campus story" : "e.g. 5 moments from my day in J-Bay"}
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
                <Video className="size-4 text-primary" /> Choose original camera video (MP4 or MOV) *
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
                  <p className="font-semibold">
                    {slides[0].file.name} · {formatBytes(slides[0].file.size)} · {durationToText(roundedTotalDuration)}
                  </p>
                  {isMonetizedEligible ? (
                    <p className="flex items-center gap-1.5 font-bold text-emerald-500">
                      <BadgeCheck className="size-4" /> 1-minute+ video — Eligible for 5s skippable ad payouts!
                    </p>
                  ) : (
                    <p className="flex items-center gap-1.5 font-semibold text-amber-500">
                      <Info className="size-4" /> Under 1:00 ({durationToText(roundedTotalDuration)}) — Publishes as Standard
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {mode === "stitch" && (
            <>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label htmlFor="gallery-media" className="flex items-center gap-1.5">
                    <ImagePlus className="size-4 text-primary" /> Pick real camera photos or clips (no screenshots) *
                  </Label>
                  <span className="text-xs font-semibold text-muted-foreground">
                    Total: {durationToText(roundedTotalDuration)}
                  </span>
                </div>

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
                    ? "Tap to select 5 real photos from your camera roll"
                    : `Add more real photos or clips (${slides.length}/${MAX_STITCH_SLIDES})`}
                </Button>

                {slides.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      {isMonetizedEligible ? (
                        <span className="flex items-center gap-1.5 font-bold text-emerald-500">
                          <BadgeCheck className="size-4" /> 1-minute goal reached ({durationToText(roundedTotalDuration)}) — Eligible for 5s ad payouts!
                        </span>
                      ) : (
                        <span className="flex items-center gap-1.5 font-semibold text-amber-500">
                          <Info className="size-4" /> Add {secondsNeeded}s more ({durationToText(roundedTotalDuration)} / 1:00)
                        </span>
                      )}
                      <span className="font-bold text-muted-foreground">{monetizationPct}%</span>
                    </div>
                    <Progress value={monetizationPct} />
                  </div>
                )}

                {slides.length > 0 && (
                  <div className="space-y-2 pt-1">
                    {slides.map((slide, idx) => (
                      <div key={slide.id} className="space-y-2 rounded-xl border border-border bg-background/80 p-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/15 font-bold text-primary">
                              {idx + 1}
                            </span>
                            {slide.kind === "photo" ? (
                              <img src={slide.url} alt="" className="size-10 shrink-0 rounded-md border border-border object-cover" />
                            ) : (
                              <div className="grid size-10 shrink-0 place-items-center rounded-md border border-border bg-muted">
                                <Film className="size-4 text-primary" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="truncate font-semibold">{slide.file.name}</p>
                              <p className="text-[11px] text-muted-foreground">{durationToText(slide.durationSeconds)}</p>
                            </div>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {slide.kind === "photo" &&
                              [8, 12, 15].map((sec) => (
                                <button
                                  key={sec}
                                  type="button"
                                  onClick={() =>
                                    setSlides((prev) =>
                                      prev.map((s) => (s.id === slide.id ? { ...s, durationSeconds: sec } : s)),
                                    )
                                  }
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                    slide.durationSeconds === sec ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                                  }`}
                                >
                                  {sec}s
                                </button>
                              ))}
                            <Button type="button" size="icon" variant="ghost" disabled={isBusy || idx === 0} onClick={() => moveSlide(idx, -1)} className="size-7">
                              <ArrowUp className="size-3.5" />
                            </Button>
                            <Button type="button" size="icon" variant="ghost" disabled={isBusy || idx === slides.length - 1} onClick={() => moveSlide(idx, 1)} className="size-7">
                              <ArrowDown className="size-3.5" />
                            </Button>
                            <Button type="button" size="icon" variant="ghost" disabled={isBusy} onClick={() => removeSlide(slide.id)} className="size-7 text-destructive">
                              <Trash2 className="size-3.5" />
                            </Button>
                          </div>
                        </div>

                        <Input
                          placeholder={`Optional caption on slide ${idx + 1}...`}
                          value={slide.caption ?? ""}
                          onChange={(e) =>
                            setSlides((prev) => prev.map((s) => (s.id === slide.id ? { ...s, caption: e.target.value } : s)))
                          }
                          disabled={isBusy}
                          maxLength={70}
                          className="h-8 text-xs"
                        />
                      </div>
                    ))}

                    {slides.length < MAX_STITCH_SLIDES && !isBusy && (
                      <Button type="button" size="sm" variant="outline" onClick={() => stitchInputRef.current?.click()} className="gap-1.5 rounded-full text-xs">
                        <Plus className="size-3.5" /> Add another real photo or clip
                      </Button>
                    )}
                  </div>
                )}
              </div>

              {slides.length > 0 && (
                <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="flex items-center gap-1.5 text-xs font-bold">
                      <Music className="size-3.5 text-primary" /> 100 Copyright-Free Beats Library
                    </Label>
                    <Badge variant="outline" className="text-[11px]">
                      Selected: {activeBeatObj.label}
                    </Badge>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {["All", "Mzansi Log Drum", "Afrobeats Bounce", "Lo-Fi Vlog", "Chill Keys", "Upbeat Story"].map((genre) => (
                      <button
                        key={genre}
                        type="button"
                        onClick={() => setBeatGenreFilter(genre)}
                        className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                          beatGenreFilter === genre ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground"
                        }`}
                      >
                        {genre}
                      </button>
                    ))}
                  </div>

                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
                    <Input
                      placeholder="Search 100 copyright-free beats..."
                      value={beatSearch}
                      onChange={(e) => setBeatSearch(e.target.value)}
                      className="h-8 pl-8 text-xs"
                    />
                  </div>

                  <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-border bg-background/80 p-1.5">
                    {filteredBeats.map((beat) => {
                      const isSelected = selectedBeat === beat.id;
                      const isPlaying = previewingBeatId === beat.id;
                      return (
                        <div
                          key={beat.id}
                          className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs ${
                            isSelected ? "bg-primary/15 font-bold" : "hover:bg-muted/70"
                          }`}
                        >
                          <button type="button" onClick={() => setSelectedBeat(beat.id)} className="min-w-0 flex-1 text-left">
                            <p className="truncate">{beat.label}</p>
                            {beat.id !== "none" && (
                              <p className="text-[10px] font-normal text-muted-foreground">
                                {beat.genre} · {beat.bpm} BPM · Copyright-Free
                              </p>
                            )}
                          </button>
                          {beat.id !== "none" && (
                            <Button
                              type="button"
                              size="icon"
                              variant={isPlaying ? "default" : "ghost"}
                              onClick={() => void toggleBeatPreview(beat.id)}
                              className="size-7 shrink-0 rounded-full"
                            >
                              {isPlaying ? <Square className="size-3 fill-current" /> : <Play className="size-3 fill-current" />}
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <Volume2 className="size-3.5 text-primary" />
                      {voiceoverUrl ? "Voiceover attached ✓" : "Or record your own voice:"}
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
                            <Square className="size-3 fill-current" /> Stop
                          </>
                        ) : (
                          <>
                            <Mic className="size-3.5" /> {voiceoverUrl ? "Re-record" : "Record voice"}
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
                          className="text-xs text-muted-foreground underline"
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

          <label htmlFor="original-content-check" className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/30 p-3.5 text-xs leading-relaxed">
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
                <ShieldCheck className="size-3.5 text-emerald-500" /> Real Camera Photos &amp; No Screenshots / Copyright Music *
              </strong>
              I confirm these are real, original photos/videos of myself or my day — <strong>no screenshots, memes, reposted clips, or copyrighted music</strong>.
            </span>
          </label>

          {isBusy && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  {stage === "stitching" && "Stitching story slides..."}
                  {stage === "preparing" && "Preparing upload..."}
                  {stage === "uploading" && "Uploading to Stitchly..."}
                  {stage === "finalizing" && "Publishing..."}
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
              className="gap-2 rounded-full bg-gradient-to-r from-blue-600 to-sky-500 px-6 text-white"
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
            <span>Stitched stories 1 minute (60s+) unlock the 5s skippable ad and earn 70% via SA bank EFT.</span>
          </p>
        </form>
      )}
    </div>
  );
}
