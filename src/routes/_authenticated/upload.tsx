import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type FormEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertCircle,
  BadgeCheck,
  Check,
  CheckCircle2,
  Crop,
  Info,
  Loader2,
  Move,
  Scissors,
  SlidersHorizontal,
  Type,
  Upload,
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
      { title: "Upload a video — Loop" },
      { name: "description", content: "Upload, trim, crop, and caption your video on Loop." },
    ],
  }),
  component: UploadPage,
});

const SUPABASE_BASE_URL = ["https://", "riotttwndyffzauktijk", ".supabase.co"].join("");
const ACCEPTED_TYPES = ["video/mp4", "video/quicktime"];
const ACCEPTED_EXTENSIONS = [".mp4", ".mov"];

type UploadStage = "idle" | "processing" | "preparing" | "uploading" | "finalizing" | "done";
type CropRatio = "original" | "9:16" | "1:1";
type TextStyle = "white-shadow" | "yellow-hook" | "dark-pill";
type TextFontId = "classic" | "modern" | "serif" | "mono" | "rounded" | "impact";

const FONT_OPTIONS: { id: TextFontId; label: string; cssFamily: string; canvasFont: string; weight: string }[] = [
  {
    id: "classic",
    label: "Classic",
    cssFamily: "system-ui, -apple-system, sans-serif",
    canvasFont: "system-ui, -apple-system, sans-serif",
    weight: "800",
  },
  {
    id: "modern",
    label: "Modern",
    cssFamily: "'Manrope', 'Segoe UI', sans-serif",
    canvasFont: "Manrope, 'Segoe UI', sans-serif",
    weight: "700",
  },
  {
    id: "serif",
    label: "Editorial",
    cssFamily: "Georgia, 'Times New Roman', serif",
    canvasFont: "Georgia, 'Times New Roman', serif",
    weight: "700",
  },
  {
    id: "mono",
    label: "Typewriter",
    cssFamily: "'Courier New', Courier, monospace",
    canvasFont: "'Courier New', Courier, monospace",
    weight: "700",
  },
  {
    id: "rounded",
    label: "Rounded",
    cssFamily: "'Trebuchet MS', 'Comic Sans MS', cursive, sans-serif",
    canvasFont: "'Trebuchet MS', sans-serif",
    weight: "800",
  },
  {
    id: "impact",
    label: "Impact",
    cssFamily: "Impact, 'Arial Black', sans-serif",
    canvasFont: "Impact, 'Arial Black', sans-serif",
    weight: "900",
  },
];

type VideoEditOptions = {
  trimStart: number;
  trimEnd: number;
  cropRatio: CropRatio;
  cropFocusX: number;
  cropFocusY: number;
  overlayText: string;
  textX: number;
  textY: number;
  textStyle: TextStyle;
  textFont: TextFontId;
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

function drawOverlayTextOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  options: VideoEditOptions,
) {
  const text = options.overlayText.trim();
  if (!text) return;

  const fontSpec = FONT_OPTIONS.find((f) => f.id === options.textFont) ?? FONT_OPTIONS[0]!;

  ctx.save();
  const fontSize = Math.max(20, Math.round(width * 0.054));
  ctx.font = `${fontSpec.weight} ${fontSize}px ${fontSpec.canvasFont}`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  const maxLineWidth = width * 0.84;
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let currentLine = "";

  for (const word of words) {
    const testLine = currentLine ? `${currentLine} ${word}` : word;
    if (ctx.measureText(testLine).width <= maxLineWidth || !currentLine) {
      currentLine = testLine;
    } else {
      lines.push(currentLine);
      currentLine = word;
    }
  }
  if (currentLine) lines.push(currentLine);

  const lineHeight = Math.round(fontSize * 1.28);
  const blockHeight = lines.length * lineHeight;
  const centerX = (options.textX / 100) * width;
  const centerY = (options.textY / 100) * height;
  const startY = centerY - blockHeight / 2 + lineHeight / 2;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const y = startY + i * lineHeight;

    if (options.textStyle === "dark-pill") {
      const textWidth = ctx.measureText(line).width;
      const padX = Math.round(fontSize * 0.55);
      const padY = Math.round(fontSize * 0.24);
      ctx.fillStyle = "rgba(5, 8, 17, 0.82)";
      ctx.beginPath();
      ctx.roundRect(
        centerX - textWidth / 2 - padX,
        y - lineHeight / 2 - padY / 2,
        textWidth + padX * 2,
        lineHeight + padY,
        Math.round(fontSize * 0.35),
      );
      ctx.fill();
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(line, centerX, y);
    } else if (options.textStyle === "yellow-hook") {
      ctx.shadowColor = "rgba(0, 0, 0, 0.95)";
      ctx.shadowBlur = Math.round(fontSize * 0.35);
      ctx.shadowOffsetY = 2;
      ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.12));
      ctx.strokeStyle = "#050811";
      ctx.strokeText(line, centerX, y);
      ctx.fillStyle = "#FACC15";
      ctx.fillText(line, centerX, y);
    } else {
      ctx.shadowColor = "rgba(0, 0, 0, 0.95)";
      ctx.shadowBlur = Math.round(fontSize * 0.35);
      ctx.shadowOffsetY = 2;
      ctx.lineWidth = Math.max(3, Math.round(fontSize * 0.12));
      ctx.strokeStyle = "rgba(0, 0, 0, 0.85)";
      ctx.strokeText(line, centerX, y);
      ctx.fillStyle = "#FFFFFF";
      ctx.fillText(line, centerX, y);
    }
  }

  ctx.restore();
}

async function renderEditedVideoFile(
  file: File,
  rawDurationSeconds: number,
  options: VideoEditOptions,
  onProgress: (pct: number) => void,
): Promise<{ file: File; finalDurationSeconds: number }> {
  const trimmedDuration = Math.max(1, options.trimEnd - options.trimStart);

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.src = objectUrl;
  video.playsInline = true;
  video.muted = true;
  video.preload = "auto";

  await new Promise<void>((resolve, reject) => {
    const timeout = window.setTimeout(() => reject(new Error("Timed out loading video metadata.")), 15000);
    video.onloadedmetadata = () => {
      window.clearTimeout(timeout);
      resolve();
    };
    video.onerror = () => {
      window.clearTimeout(timeout);
      reject(new Error("Could not read video stream for processing."));
    };
  });

  const srcW = video.videoWidth || 1280;
  const srcH = video.videoHeight || 720;

  let sx = 0;
  let sy = 0;
  let sW = srcW;
  let sH = srcH;

  if (options.cropRatio === "9:16") {
    const targetAspect = 9 / 16;
    const currentAspect = srcW / srcH;
    if (currentAspect > targetAspect) {
      sW = Math.round(srcH * targetAspect);
      sx = Math.round((srcW - sW) * (options.cropFocusX / 100));
    } else {
      sH = Math.round(srcW / targetAspect);
      sy = Math.round((srcH - sH) * (options.cropFocusY / 100));
    }
  } else if (options.cropRatio === "1:1") {
    const side = Math.min(srcW, srcH);
    sW = side;
    sH = side;
    sx = Math.round((srcW - side) * (options.cropFocusX / 100));
    sy = Math.round((srcH - side) * (options.cropFocusY / 100));
  }

  const maxLongEdge = 1280;
  const scale = Math.min(1, maxLongEdge / Math.max(sW, sH));
  const width = Math.max(2, Math.round((sW * scale) / 2) * 2);
  const height = Math.max(2, Math.round((sH * scale) / 2) * 2);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    URL.revokeObjectURL(objectUrl);
    throw new Error("Your browser does not support video editing. Please upload an MP4 under 25 MB.");
  }

  const targetTotalBits = 21.5 * 1024 * 1024 * 8;
  const audioBitsPerSecond = 128_000;
  const rawVideoBps = Math.floor(targetTotalBits / Math.max(1, trimmedDuration)) - audioBitsPerSecond;
  const videoBitsPerSecond = Math.max(550_000, Math.min(2_400_000, rawVideoBps));

  const canvasStream = canvas.captureStream(30);

  try {
    const vidWithCapture = video as HTMLVideoElement & {
      captureStream?: () => MediaStream;
      mozCaptureStream?: () => MediaStream;
    };
    const mediaStream = vidWithCapture.captureStream?.() ?? vidWithCapture.mozCaptureStream?.();
    if (mediaStream) {
      for (const track of mediaStream.getAudioTracks()) {
        canvasStream.addTrack(track);
      }
    }
  } catch {
    // Proceed cleanly if audio track capture is unavailable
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

  if (options.trimStart > 0) {
    video.currentTime = options.trimStart;
    await new Promise<void>((resolve) => {
      const seekTimeout = window.setTimeout(() => resolve(), 2500);
      video.onseeked = () => {
        window.clearTimeout(seekTimeout);
        resolve();
      };
    });
  }

  ctx.drawImage(video, sx, sy, sW, sH, 0, 0, width, height);
  drawOverlayTextOnCanvas(ctx, width, height, options);

  let rafId = 0;
  let stopped = false;

  const stopRecording = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(rafId);
    video.pause();
    if (recorder.state !== "inactive") {
      recorder.stop();
    }
  };

  const drawFrame = () => {
    if (stopped) return;
    if (video.currentTime >= options.trimEnd || video.ended) {
      stopRecording();
      return;
    }
    if (!video.paused) {
      ctx.drawImage(video, sx, sy, sW, sH, 0, 0, width, height);
      drawOverlayTextOnCanvas(ctx, width, height, options);
      const elapsed = Math.max(0, video.currentTime - options.trimStart);
      const pct = Math.min(99, Math.round((elapsed / trimmedDuration) * 100));
      onProgress(pct);
    }
    rafId = requestAnimationFrame(drawFrame);
  };

  const processedBlob = await new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      cancelAnimationFrame(rafId);
      resolve(new Blob(chunks, { type: selectedMime || "video/mp4" }));
    };
    recorder.onerror = () => {
      cancelAnimationFrame(rafId);
      reject(new Error("Video rendering failed on this browser."));
    };

    video.onended = () => stopRecording();

    recorder.start(350);
    void video
      .play()
      .then(() => {
        rafId = requestAnimationFrame(drawFrame);
      })
      .catch((err) => {
        stopRecording();
        reject(err);
      });
  });

  URL.revokeObjectURL(objectUrl);
  onProgress(100);

  const baseName = file.name.replace(/\.[^.]+$/, "");
  return {
    file: new File([processedBlob], `${baseName}.mp4`, { type: "video/mp4" }),
    finalDurationSeconds: Math.max(1, Math.round(trimmedDuration)),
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
  if (!token) throw new Error("Sign in to upload videos.");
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
  if (!token) throw new Error("Sign in to upload videos.");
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
        : "Your video uploaded, but we could not publish it yet. It is saved as a draft.",
    );
  }
}

function UploadPage() {
  const { user } = useLoopAuth();
  const [title, setTitle] = useState("");
  const [rawFile, setRawFile] = useState<File | null>(null);
  const [readyFile, setReadyFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [rawDuration, setRawDuration] = useState(0);
  const [readyDuration, setReadyDuration] = useState(0);
  const [uploadsToday, setUploadsToday] = useState(0);
  const [stage, setStage] = useState<UploadStage>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [publishedVideoId, setPublishedVideoId] = useState<string | null>(null);

  // Optional Creator Studio Editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [editsApplied, setEditsApplied] = useState(false);
  const [editSuccessMsg, setEditSuccessMsg] = useState<string | null>(null);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [cropRatio, setCropRatio] = useState<CropRatio>("original");
  const [cropFocusX, setCropFocusX] = useState(50);
  const [cropFocusY, setCropFocusY] = useState(50);
  const [overlayText, setOverlayText] = useState("");
  const [textX, setTextX] = useState(50);
  const [textY, setTextY] = useState(20);
  const [textStyle, setTextStyle] = useState<TextStyle>("dark-pill");
  const [textFont, setTextFont] = useState<TextFontId>("classic");
  const [draggingText, setDraggingText] = useState(false);

  const videoProbeRef = useRef<HTMLVideoElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);
  const previewBoxRef = useRef<HTMLDivElement | null>(null);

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

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    const vid = previewVideoRef.current;
    if (!vid || !editorOpen || editsApplied) return;

    const handleTimeUpdate = () => {
      if (vid.currentTime < trimStart) {
        vid.currentTime = trimStart;
      } else if (trimEnd > trimStart && vid.currentTime >= trimEnd) {
        vid.currentTime = trimStart;
      }
    };

    vid.addEventListener("timeupdate", handleTimeUpdate);
    return () => vid.removeEventListener("timeupdate", handleTimeUpdate);
  }, [editorOpen, editsApplied, trimEnd, trimStart]);

  const resetVideo = useCallback(() => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setRawFile(null);
    setReadyFile(null);
    setPreviewUrl(null);
    setRawDuration(0);
    setReadyDuration(0);
    setTrimStart(0);
    setTrimEnd(0);
    setCropRatio("original");
    setCropFocusX(50);
    setCropFocusY(50);
    setOverlayText("");
    setTextX(50);
    setTextY(20);
    setTextFont("classic");
    setEditorOpen(false);
    setEditsApplied(false);
    setEditSuccessMsg(null);
    setStage("idle");
    setProgress(0);
    setError(null);
  }, [previewUrl]);

  function markEditsDirty() {
    if (editsApplied) {
      setEditsApplied(false);
      setEditSuccessMsg(null);
      setReadyFile(rawFile);
      setReadyDuration(rawDuration);
    }
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setError(null);
    setProgress(0);
    setStage("idle");
    setPublishedVideoId(null);
    setEditsApplied(false);
    setEditSuccessMsg(null);
    const selected = event.target.files?.[0];
    if (!selected) {
      resetVideo();
      return;
    }
    const typeOk =
      ACCEPTED_TYPES.includes(selected.type) ||
      ACCEPTED_EXTENSIONS.some((ext) => selected.name.toLowerCase().endsWith(ext));
    if (!typeOk) {
      setError("Only MP4 or MOV video files are allowed.");
      setRawFile(null);
      setReadyFile(null);
      return;
    }
    const nextUrl = URL.createObjectURL(selected);
    const probe = document.createElement("video");
    probe.preload = "metadata";
    videoProbeRef.current = probe;
    probe.onloadedmetadata = () => {
      const dur = probe.duration;
      if (!Number.isFinite(dur) || dur <= 0) {
        URL.revokeObjectURL(nextUrl);
        setError("Could not read this video's duration. Try another file.");
        setRawFile(null);
        setReadyFile(null);
        return;
      }
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const wholeDur = Math.max(1, Math.round(dur));
      setPreviewUrl(nextUrl);
      setRawDuration(wholeDur);
      setReadyDuration(wholeDur);
      setTrimStart(0);
      setTrimEnd(wholeDur);
      setCropRatio("original");
      setCropFocusX(50);
      setCropFocusY(50);
      setOverlayText("");
      setTextX(50);
      setTextY(20);
      setRawFile(selected);
      setReadyFile(selected);
      if (uploadsToday >= MAX_UPLOADS_PER_24_HOURS) {
        setError(`You have already uploaded ${MAX_UPLOADS_PER_24_HOURS} videos in the last 24 hours.`);
      }
    };
    probe.onerror = () => {
      URL.revokeObjectURL(nextUrl);
      setError("This file could not be read as a video. Try another file.");
      setRawFile(null);
      setReadyFile(null);
    };
    probe.src = nextUrl;
  }

  function updateTextPositionFromPointer(clientX: number, clientY: number) {
    const box = previewBoxRef.current;
    if (!box) return;
    const rect = box.getBoundingClientRect();
    const pctX = ((clientX - rect.left) / rect.width) * 100;
    const pctY = ((clientY - rect.top) / rect.height) * 100;
    setTextX(Math.max(12, Math.min(88, Math.round(pctX))));
    setTextY(Math.max(10, Math.min(88, Math.round(pctY))));
    markEditsDirty();
  }

  function handleTextPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    event.preventDefault();
    event.stopPropagation();
    event.currentTarget.setPointerCapture(event.pointerId);
    setDraggingText(true);
    updateTextPositionFromPointer(event.clientX, event.clientY);
  }

  function handleTextPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!draggingText) return;
    updateTextPositionFromPointer(event.clientX, event.clientY);
  }

  function handleTextPointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!draggingText) return;
    setDraggingText(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  const effectiveDuration = editsApplied
    ? readyDuration
    : Math.max(1, trimEnd > trimStart ? trimEnd - trimStart : rawDuration);

  const hasCustomEdits =
    trimStart > 0.2 ||
    (rawDuration > 0 && trimEnd < rawDuration - 0.2) ||
    cropRatio !== "original" ||
    overlayText.trim().length > 0;

  async function applyEditsNow() {
    if (!rawFile) return;
    setError(null);
    setEditSuccessMsg(null);
    setStage("processing");
    setProgress(0);

    try {
      const processed = await renderEditedVideoFile(
        rawFile,
        rawDuration,
        {
          trimStart,
          trimEnd: trimEnd > trimStart ? trimEnd : rawDuration,
          cropRatio,
          cropFocusX,
          cropFocusY,
          overlayText,
          textX,
          textY,
          textStyle,
          textFont,
        },
        (pct) => setProgress(pct),
      );
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      const renderedUrl = URL.createObjectURL(processed.file);
      setPreviewUrl(renderedUrl);
      setReadyFile(processed.file);
      setReadyDuration(processed.finalDurationSeconds);
      setEditsApplied(true);
      setStage("idle");
      setProgress(100);

      const appliedParts: string[] = [];
      if (cropRatio !== "original") appliedParts.push(`${cropRatio} crop`);
      if (trimStart > 0.2 || trimEnd < rawDuration - 0.2) appliedParts.push("trim");
      if (overlayText.trim()) appliedParts.push("text overlay");
      const summary = appliedParts.length > 0 ? appliedParts.join(", ") : "HD optimization";

      const msg = `Editing (${summary}) successful! Your video is ready to publish.`;
      setEditSuccessMsg(msg);
      toast.success(msg);
    } catch (err) {
      setStage("idle");
      const errText =
        err instanceof Error
          ? err.message
          : "Could not apply edits on this browser. Try uploading without edits.";
      setError(errText);
      toast.error(errText);
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
  }

  async function publishVideoNow() {
    setError(null);
    if (!user) {
      const msg = "Sign in to publish your video.";
      setError(msg);
      toast.error(msg);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (!rawFile || !readyFile) {
      const msg = "Choose a video file first.";
      setError(msg);
      toast.error(msg);
      return;
    }
    if (!title.trim()) {
      const msg = "Please type a Video title in the box above before clicking Publish.";
      setError(msg);
      toast.error(msg);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }
    if (uploadsToday >= MAX_UPLOADS_PER_24_HOURS) {
      const msg = `You can upload at most ${MAX_UPLOADS_PER_24_HOURS} videos every 24 hours.`;
      setError(msg);
      toast.error(msg);
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    let fileToUpload = readyFile;
    let durationToUpload = Math.max(1, Math.round(readyDuration));

    if (!editsApplied && (rawFile.size > MAX_VIDEO_BYTES || hasCustomEdits)) {
      setStage("processing");
      setProgress(0);
      try {
        const processed = await renderEditedVideoFile(
          rawFile,
          rawDuration,
          {
            trimStart,
            trimEnd: trimEnd > trimStart ? trimEnd : rawDuration,
            cropRatio,
            cropFocusX,
            cropFocusY,
            overlayText,
            textX,
            textY,
            textStyle,
            textFont,
          },
          (pct) => setProgress(pct),
        );
        fileToUpload = processed.file;
        durationToUpload = Math.max(1, Math.round(processed.finalDurationSeconds));
        setReadyFile(fileToUpload);
        setReadyDuration(durationToUpload);
        setEditsApplied(true);
      } catch (processError) {
        const msg =
          processError instanceof Error
            ? processError.message
            : "Could not process video. Try uploading an MP4 under 25 MB.";
        setError(msg);
        toast.error(msg);
        setStage("idle");
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
    }

    const failure = validateUpload(fileToUpload.size, durationToUpload, uploadsToday);
    if (failure) {
      const msg =
        failure === "file-too-large"
          ? `Processed video is still ${formatBytes(fileToUpload.size)} (max 25 MB). Try trimming it slightly shorter.`
          : failure === "duration-too-short"
            ? "Could not read a valid duration for this video."
            : `You can upload at most ${MAX_UPLOADS_PER_24_HOURS} videos every 24 hours.`;
      setError(msg);
      toast.error(msg);
      setStage("idle");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    setStage("preparing");
    setProgress(15);

    let prepareResult: { uploadUrl: string; videoId: string };
    try {
      prepareResult = await prepareR2Upload({
        title: title.trim(),
        durationSeconds: Math.max(1, Math.round(durationToUpload)),
        fileSizeBytes: Math.round(fileToUpload.size),
        mimeType: "video/mp4",
      });
    } catch (prepareError) {
      const msg =
        prepareError instanceof Error
          ? prepareError.message
          : "Upload could not be prepared. Check your connection and try again.";
      setError(msg);
      toast.error(msg);
      setStage("idle");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    setStage("uploading");
    setProgress(50);

    try {
      const putResponse = await fetch(prepareResult.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "video/mp4",
        },
        body: fileToUpload,
      });

      if (!putResponse.ok) {
        throw new Error(`Storage upload failed (${putResponse.status}). Check your R2 CORS settings.`);
      }
    } catch (uploadError) {
      const msg =
        uploadError instanceof Error
          ? uploadError.message
          : "Could not upload video file to storage.";
      setError(msg);
      toast.error(msg);
      setStage("idle");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    setStage("finalizing");
    setProgress(85);

    try {
      await finalizeR2Upload(prepareResult.videoId);
    } catch (finalizeError) {
      const msg =
        finalizeError instanceof Error
          ? finalizeError.message
          : "Could not publish video.";
      setError(msg);
      toast.error(msg);
      setStage("idle");
      window.scrollTo({ top: 0, behavior: "smooth" });
      return;
    }

    setProgress(100);
    setStage("done");
    setPublishedVideoId(prepareResult.videoId);
    setUploadsToday((prev) => prev + 1);
    toast.success("Video published! It is now live on Loop.");
  }

  function handleFormSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void publishVideoNow();
  }

  const isBusy = stage === "processing" || stage === "preparing" || stage === "uploading" || stage === "finalizing";
  const willAutoCompress = Boolean(readyFile && readyFile.size > MAX_VIDEO_BYTES && !editsApplied);
  const isShortVideo = Boolean(rawFile && effectiveDuration > 0 && effectiveDuration < MIN_VIDEO_DURATION_SECONDS);
  const isMonetizedEligible = Boolean(rawFile && effectiveDuration >= MIN_VIDEO_DURATION_SECONDS);
  const activeFont = FONT_OPTIONS.find((f) => f.id === textFont) ?? FONT_OPTIONS[0]!;

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 pb-24">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Upload a video</h1>
          <p className="text-sm text-muted-foreground">
            Upload any video length. Videos 90 seconds (1:30) or longer earn monetized ad views.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="secondary">
            {Math.max(0, MAX_UPLOADS_PER_24_HOURS - uploadsToday)} of {MAX_UPLOADS_PER_24_HOURS} uploads left today
          </Badge>
          <Button asChild variant="outline" size="sm">
            <Link to="/dashboard">Go to dashboard</Link>
          </Button>
        </div>
      </div>

      {error && (
        <Alert variant="destructive" className="mb-6">
          <AlertCircle className="h-4 w-4" />
          <AlertTitle>Notice</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {editSuccessMsg && !error && stage !== "done" && (
        <Alert className="mb-6 border-emerald-500/50 bg-emerald-500/10 text-emerald-200">
          <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          <AlertTitle className="text-emerald-300">Editing successful</AlertTitle>
          <AlertDescription className="text-emerald-200/90">{editSuccessMsg}</AlertDescription>
        </Alert>
      )}

      {isShortVideo && !error && stage !== "done" && (
        <Alert className="mb-6">
          <Info className="h-4 w-4" />
          <AlertTitle>Standard video (not monetized)</AlertTitle>
          <AlertDescription>
            This clip is <strong>{durationToText(effectiveDuration)}</strong> long. You can still publish it to grow your
            audience, but only videos at least <strong>1 minute 30 seconds (90s)</strong> earn monetized ad revenue.
          </AlertDescription>
        </Alert>
      )}

      {stage === "done" && publishedVideoId ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center space-y-4">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
          <h2 className="text-xl font-semibold">Your video is live on Loop!</h2>
          <p className="text-sm text-muted-foreground">
            {isMonetizedEligible
              ? "Your 90s+ video is eligible for monetized views. Share your link to start earning!"
              : "Published as a Standard clip. Upload videos 90 seconds or longer to earn monetized ad views."}
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Button asChild>
              <Link to="/watch/$videoId" params={{ videoId: publishedVideoId }} search={{ t: 0 }}>
                Watch your video
              </Link>
            </Button>
            <Button variant="outline" onClick={resetVideo}>
              Upload another
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={handleFormSubmit} className="space-y-6 rounded-xl border border-border bg-card p-6">
          <div className="space-y-2">
            <Label htmlFor="video-title">Video title *</Label>
            <Input
              id="video-title"
              placeholder="Give your video a catchy title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={isBusy}
              maxLength={120}
            />
          </div>

          <div className="space-y-2">
            <Label htmlFor="video-file">Video file *</Label>
            <Input
              id="video-file"
              type="file"
              accept="video/mp4,video/quicktime,.mp4,.mov"
              onChange={handleFileChange}
              disabled={isBusy}
            />
            {readyFile && (
              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
                <span>
                  {readyFile.name} · {formatBytes(readyFile.size)} · {durationToText(effectiveDuration)}
                </span>
                {isMonetizedEligible ? (
                  <Badge className="gap-1">
                    <BadgeCheck className="size-3" /> Monetized eligible
                  </Badge>
                ) : (
                  <Badge variant="secondary">Standard (non-monetized)</Badge>
                )}
                {editsApplied && (
                  <Badge variant="outline" className="border-emerald-500/50 text-emerald-400">
                    Edits applied
                  </Badge>
                )}
                {willAutoCompress && <span>· Will auto-compress in HD</span>}
              </div>
            )}
          </div>

          {rawFile && previewUrl && (
            <div className="space-y-4 rounded-xl border border-border bg-muted/30 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sm font-semibold">
                  <SlidersHorizontal className="size-4 text-primary" />
                  <span>Optional Video Editor (Trim, Crop &amp; Text)</span>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant={editorOpen ? "secondary" : "outline"}
                  onClick={() => setEditorOpen((prev) => !prev)}
                  disabled={isBusy}
                >
                  {editorOpen ? "Hide editor" : "Customize video"}
                </Button>
              </div>

              {editorOpen && (
                <div className="space-y-5 pt-2">
                  {/* Live Visual Preview with Crop & Click-and-Drag Overlay Text */}
                  <div className="flex flex-col items-center gap-2">
                    <div
                      ref={previewBoxRef}
                      className={`relative select-none overflow-hidden rounded-xl border-2 border-primary/50 bg-black shadow-md ${
                        !editsApplied && cropRatio === "9:16"
                          ? "aspect-[9/16] w-60"
                          : !editsApplied && cropRatio === "1:1"
                            ? "aspect-square w-64"
                            : "aspect-video w-full max-w-md"
                      }`}
                    >
                      <video
                        ref={previewVideoRef}
                        src={previewUrl}
                        controls
                        playsInline
                        muted
                        style={
                          editsApplied
                            ? undefined
                            : { objectPosition: `${cropFocusX}% ${cropFocusY}%` }
                        }
                        className="h-full w-full object-contain"
                      />
                      {!editsApplied && overlayText.trim() && (
                        <div
                          onPointerDown={handleTextPointerDown}
                          onPointerMove={handleTextPointerMove}
                          onPointerUp={handleTextPointerUp}
                          onPointerCancel={handleTextPointerUp}
                          style={{
                            left: `${textX}%`,
                            top: `${textY}%`,
                            fontFamily: activeFont.cssFamily,
                            fontWeight: Number(activeFont.weight),
                          }}
                          title="Click and drag to move text"
                          className={`absolute z-20 max-w-[85%] -translate-x-1/2 -translate-y-1/2 touch-none text-center transition-shadow ${
                            draggingText ? "cursor-grabbing ring-2 ring-primary" : "cursor-grab hover:ring-1 hover:ring-white/60"
                          }`}
                        >
                          <span
                            className={`inline-block break-words px-3 py-1 text-sm leading-snug ${
                              textStyle === "dark-pill"
                                ? "rounded-lg bg-black/80 text-white"
                                : textStyle === "yellow-hook"
                                  ? "text-yellow-400 drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]"
                                  : "text-white drop-shadow-[0_2px_4px_rgba(0,0,0,0.95)]"
                            }`}
                          >
                            {overlayText}
                          </span>
                        </div>
                      )}
                    </div>
                    {!editsApplied && overlayText.trim() && (
                      <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
                        <span className="flex items-center gap-1">
                          <Move className="size-3 text-primary" /> Click &amp; drag text to move
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setTextX(50);
                            setTextY(50);
                            markEditsDirty();
                          }}
                          className="underline hover:text-foreground"
                        >
                          Center text
                        </button>
                      </div>
                    )}
                  </div>

                  {/* Crop / Aspect Ratio & Framing Position Controls */}
                  <div className="space-y-3">
                    <Label className="flex items-center gap-1.5 text-xs">
                      <Crop className="size-3.5 text-primary" /> Crop / Frame Size
                    </Label>
                    <div className="flex flex-wrap gap-2">
                      {(
                        [
                          { id: "original", label: "Original" },
                          { id: "9:16", label: "9:16 Vertical (Full Screen)" },
                          { id: "1:1", label: "1:1 Square" },
                        ] as const
                      ).map((opt) => (
                        <Button
                          key={opt.id}
                          type="button"
                          size="sm"
                          variant={cropRatio === opt.id ? "default" : "outline"}
                          onClick={() => {
                            setCropRatio(opt.id);
                            markEditsDirty();
                          }}
                          disabled={isBusy}
                        >
                          {opt.label}
                        </Button>
                      ))}
                    </div>

                    {cropRatio !== "original" && (
                      <div className="grid gap-3 rounded-lg border border-border bg-background/60 p-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <span className="text-[11px] text-muted-foreground">
                            Horizontal Crop Position ({cropFocusX}%)
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={1}
                            value={cropFocusX}
                            disabled={isBusy}
                            onChange={(e) => {
                              setCropFocusX(Number(e.target.value));
                              markEditsDirty();
                            }}
                            className="w-full accent-primary"
                          />
                        </div>
                        <div className="space-y-1">
                          <span className="text-[11px] text-muted-foreground">
                            Vertical Crop Position ({cropFocusY}%)
                          </span>
                          <input
                            type="range"
                            min={0}
                            max={100}
                            step={1}
                            value={cropFocusY}
                            disabled={isBusy}
                            onChange={(e) => {
                              setCropFocusY(Number(e.target.value));
                              markEditsDirty();
                            }}
                            className="w-full accent-primary"
                          />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Trim Start & End Controls */}
                  <div className="space-y-2">
                    <Label className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5">
                        <Scissors className="size-3.5 text-primary" /> Trim Clip
                      </span>
                      <span className="font-semibold text-foreground">
                        {durationToText(trimStart)} → {durationToText(trimEnd)} ({durationToText(effectiveDuration)})
                      </span>
                    </Label>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <span className="text-[11px] text-muted-foreground">Start at ({durationToText(trimStart)})</span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0, Math.floor(rawDuration) - 1)}
                          step={1}
                          value={trimStart}
                          disabled={isBusy}
                          onChange={(e) => {
                            const nextStart = Number(e.target.value);
                            setTrimStart(nextStart);
                            if (trimEnd <= nextStart) {
                              setTrimEnd(Math.min(Math.floor(rawDuration), nextStart + 1));
                            }
                            if (previewVideoRef.current) {
                              previewVideoRef.current.currentTime = nextStart;
                            }
                            markEditsDirty();
                          }}
                          className="w-full accent-primary"
                        />
                      </div>
                      <div className="space-y-1">
                        <span className="text-[11px] text-muted-foreground">End at ({durationToText(trimEnd)})</span>
                        <input
                          type="range"
                          min={Math.min(Math.floor(rawDuration), trimStart + 1)}
                          max={Math.floor(rawDuration)}
                          step={1}
                          value={trimEnd}
                          disabled={isBusy}
                          onChange={(e) => {
                            const nextEnd = Number(e.target.value);
                            setTrimEnd(nextEnd);
                            if (previewVideoRef.current) {
                              previewVideoRef.current.currentTime = Math.max(trimStart, nextEnd - 2);
                            }
                            markEditsDirty();
                          }}
                          className="w-full accent-primary"
                        />
                      </div>
                    </div>
                  </div>

                  {/* On-Video Text Overlay, Fonts & Color Styles */}
                  <div className="space-y-3">
                    <Label htmlFor="overlay-text" className="flex items-center gap-1.5 text-xs">
                      <Type className="size-3.5 text-primary" /> On-Video Hook Text (optional)
                    </Label>
                    <Input
                      id="overlay-text"
                      placeholder="e.g. Wait till the end 👀"
                      value={overlayText}
                      onChange={(e) => {
                        setOverlayText(e.target.value);
                        markEditsDirty();
                      }}
                      disabled={isBusy}
                      maxLength={80}
                      className="text-sm"
                    />
                    {overlayText.trim().length > 0 && (
                      <div className="space-y-2.5 pt-1">
                        <div className="space-y-1">
                          <span className="text-[11px] font-medium text-muted-foreground">Font Style</span>
                          <div className="flex flex-wrap gap-1.5">
                            {FONT_OPTIONS.map((font) => (
                              <Button
                                key={font.id}
                                type="button"
                                size="sm"
                                variant={textFont === font.id ? "default" : "outline"}
                                onClick={() => {
                                  setTextFont(font.id);
                                  markEditsDirty();
                                }}
                                style={{ fontFamily: font.cssFamily }}
                                className="h-7 px-2.5 text-xs"
                              >
                                {font.label}
                              </Button>
                            ))}
                          </div>
                        </div>

                        <div className="space-y-1">
                          <span className="text-[11px] font-medium text-muted-foreground">Text Color &amp; Badge</span>
                          <div className="flex flex-wrap gap-1.5">
                            {(
                              [
                                { id: "dark-pill", label: "Dark Pill" },
                                { id: "yellow-hook", label: "Gold Hook" },
                                { id: "white-shadow", label: "Clean White" },
                              ] as const
                            ).map((st) => (
                              <Button
                                key={st.id}
                                type="button"
                                size="sm"
                                variant={textStyle === st.id ? "secondary" : "ghost"}
                                onClick={() => {
                                  setTextStyle(st.id);
                                  markEditsDirty();
                                }}
                                className="h-7 px-2.5 text-xs"
                              >
                                {st.label}
                              </Button>
                            ))}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Apply Edits Button with Instant Confirmation */}
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3">
                    <span className="text-xs text-muted-foreground">
                      {editsApplied
                        ? "Edits baked into video preview above."
                        : "Click Apply edits to lock in your crop, trim & text."}
                    </span>
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => void applyEditsNow()}
                      disabled={isBusy}
                      className="gap-1.5 bg-emerald-600 text-white hover:bg-emerald-700"
                    >
                      <Check className="size-4" />
                      {editsApplied ? "Edits applied ✓" : "Apply edits"}
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {isBusy && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {stage === "processing" && "Rendering crop, trim & text onto video..."}
                  {stage === "preparing" && "Preparing upload..."}
                  {stage === "uploading" && "Uploading video to storage..."}
                  {stage === "finalizing" && "Publishing to feed..."}
                </span>
                <span>{progress}%</span>
              </div>
              <Progress value={progress} />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="button"
              onClick={() => void publishVideoNow()}
              disabled={isBusy || !rawFile}
              className="gap-2"
            >
              <Upload className="h-4 w-4" />
              {isBusy ? "Processing..." : "Publish video"}
            </Button>
            {rawFile && !isBusy && (
              <Button type="button" variant="ghost" onClick={resetVideo}>
                Clear
              </Button>
            )}
          </div>

          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Wallet className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              By uploading, you confirm you own the rights to this video and it follows Loop&apos;s creator guidelines.
              Videos under 90 seconds publish as Standard clips; videos 90 seconds or longer earn monetized ad views.
            </span>
          </p>
        </form>
      )}
    </div>
  );
}
