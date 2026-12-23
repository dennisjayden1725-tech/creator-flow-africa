import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertCircle,
  BadgeCheck,
  CheckCircle2,
  Crop,
  Info,
  Loader2,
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
type TextPosition = "top" | "center" | "bottom";
type TextStyle = "white-shadow" | "yellow-hook" | "dark-pill";

type VideoEditOptions = {
  trimStart: number;
  trimEnd: number;
  cropRatio: CropRatio;
  overlayText: string;
  textPosition: TextPosition;
  textStyle: TextStyle;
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

  ctx.save();
  const fontSize = Math.max(20, Math.round(width * 0.052));
  ctx.font = `800 ${fontSize}px system-ui, -apple-system, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";

  // Word-wrap text neatly into lines up to 84% of canvas width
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
  const centerX = width / 2;

  let startY = height * 0.5 - blockHeight / 2 + lineHeight / 2;
  if (options.textPosition === "top") {
    startY = Math.max(fontSize * 1.6, height * 0.14);
  } else if (options.textPosition === "bottom") {
    startY = height - Math.max(fontSize * 1.8, height * 0.16) - blockHeight + lineHeight / 2;
  }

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

async function processVideoIfNeeded(
  file: File,
  rawDurationSeconds: number,
  options: VideoEditOptions,
  onProgress: (pct: number) => void,
): Promise<{ file: File; finalDurationSeconds: number }> {
  const hasTrim = options.trimStart > 0.2 || options.trimEnd < rawDurationSeconds - 0.2;
  const hasCrop = options.cropRatio !== "original";
  const hasText = options.overlayText.trim().length > 0;
  const needsCompression = file.size > MAX_VIDEO_BYTES;
  const trimmedDuration = Math.max(1, options.trimEnd - options.trimStart);

  // If no edits were applied and file is already <= 25 MB, upload untouched at full speed
  if (!hasTrim && !hasCrop && !hasText && !needsCompression) {
    return { file, finalDurationSeconds: rawDurationSeconds };
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.src = objectUrl;
  video.playsInline = true;
  video.muted = false;
  video.crossOrigin = "anonymous";

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("Could not read video stream for processing."));
  });

  const srcW = video.videoWidth || 1280;
  const srcH = video.videoHeight || 720;

  // Compute source crop rectangle
  let sx = 0;
  let sy = 0;
  let sW = srcW;
  let sH = srcH;

  if (options.cropRatio === "9:16") {
    const targetAspect = 9 / 16;
    const currentAspect = srcW / srcH;
    if (currentAspect > targetAspect) {
      sW = Math.round(srcH * targetAspect);
      sx = Math.round((srcW - sW) / 2);
    } else {
      sH = Math.round(srcW / targetAspect);
      sy = Math.round((srcH - sH) / 2);
    }
  } else if (options.cropRatio === "1:1") {
    const side = Math.min(srcW, srcH);
    sx = Math.round((srcW - side) / 2);
    sy = Math.round((srcH - side) / 2);
    sW = side;
    sH = side;
  }

  // Output dimensions capped cleanly at 720p/1280px max edge for crisp HD under 25 MB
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
    throw new Error("Your browser does not support video editing/compression. Please upload an MP4 under 25 MB.");
  }

  // Dynamic HD bitrate targeting 21.5 MB max
  const targetTotalBits = 21.5 * 1024 * 1024 * 8;
  const audioBitsPerSecond = 128_000;
  const rawVideoBps = Math.floor(targetTotalBits / Math.max(1, trimmedDuration)) - audioBitsPerSecond;
  const videoBitsPerSecond = Math.max(550_000, Math.min(2_400_000, rawVideoBps));

  const canvasStream = canvas.captureStream(30);
  let audioCtx: AudioContext | null = null;
  try {
    audioCtx = new AudioContext();
    const sourceNode = audioCtx.createMediaElementSource(video);
    const destNode = audioCtx.createMediaStreamDestination();
    sourceNode.connect(destNode);
    for (const track of destNode.stream.getAudioTracks()) {
      canvasStream.addTrack(track);
    }
  } catch {
    // Proceed cleanly if video has no audio track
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
      video.onseeked = () => resolve();
    });
  }

  let rafId = 0;
  let stopped = false;

  const stopRecording = () => {
    if (stopped) return;
    stopped = true;
    cancelAnimationFrame(rafId);
    video.pause();
    if (recorder.state !== "inactive") recorder.stop();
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
      reject(new Error("Video processing failed on this browser. Try uploading without edits or use a smaller MP4."));
    };

    video.onended = () => stopRecording();

    recorder.start(400);
    void video.play().then(() => {
      rafId = requestAnimationFrame(drawFrame);
    }).catch((err) => {
      cancelAnimationFrame(rafId);
      reject(err);
    });
  });

  URL.revokeObjectURL(objectUrl);
  if (audioCtx) {
    void audioCtx.close().catch(() => {});
  }
  onProgress(100);

  const baseName = file.name.replace(/\.[^.]+$/, "");
  return {
    file: new File([processedBlob], `${baseName}.mp4`, { type: "video/mp4" }),
    finalDurationSeconds: trimmedDuration,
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
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [uploadsToday, setUploadsToday] = useState(0);
  const [stage, setStage] = useState<UploadStage>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [publishedVideoId, setPublishedVideoId] = useState<string | null>(null);

  // Optional Creator Studio Editor state
  const [editorOpen, setEditorOpen] = useState(false);
  const [trimStart, setTrimStart] = useState(0);
  const [trimEnd, setTrimEnd] = useState(0);
  const [cropRatio, setCropRatio] = useState<CropRatio>("original");
  const [overlayText, setOverlayText] = useState("");
  const [textPosition, setTextPosition] = useState<TextPosition>("top");
  const [textStyle, setTextStyle] = useState<TextStyle>("dark-pill");

  const videoProbeRef = useRef<HTMLVideoElement | null>(null);
  const previewVideoRef = useRef<HTMLVideoElement | null>(null);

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

  const resetVideo = useCallback(() => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setFile(null);
    setPreviewUrl(null);
    setDurationSeconds(0);
    setTrimStart(0);
    setTrimEnd(0);
    setCropRatio("original");
    setOverlayText("");
    setEditorOpen(false);
    setStage("idle");
    setProgress(0);
    setError(null);
  }, [previewUrl]);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setError(null);
    setProgress(0);
    setStage("idle");
    setPublishedVideoId(null);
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
      setFile(null);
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
        setFile(null);
        return;
      }
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(nextUrl);
      setDurationSeconds(dur);
      setTrimStart(0);
      setTrimEnd(Math.floor(dur));
      setCropRatio("original");
      setOverlayText("");
      setFile(selected);
      if (uploadsToday >= MAX_UPLOADS_PER_24_HOURS) {
        setError(`You have already uploaded ${MAX_UPLOADS_PER_24_HOURS} videos in the last 24 hours.`);
      }
    };
    probe.onerror = () => {
      URL.revokeObjectURL(nextUrl);
      setError("This file could not be read as a video. Try another file.");
      setFile(null);
    };
    probe.src = nextUrl;
  }

  const effectiveDuration = Math.max(1, trimEnd > trimStart ? trimEnd - trimStart : durationSeconds);
  const hasCustomEdits =
    trimStart > 0.2 ||
    (durationSeconds > 0 && trimEnd < durationSeconds - 0.2) ||
    cropRatio !== "original" ||
    overlayText.trim().length > 0;

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!user) return;
    if (!file || !title.trim()) {
      setError("Add a title and pick a video file first.");
      return;
    }
    if (uploadsToday >= MAX_UPLOADS_PER_24_HOURS) {
      setError(`You can upload at most ${MAX_UPLOADS_PER_24_HOURS} videos every 24 hours.`);
      return;
    }

    setError(null);
    let uploadFile = file;
    let finalDuration = durationSeconds;

    if (file.size > MAX_VIDEO_BYTES || hasCustomEdits) {
      setStage("processing");
      setProgress(0);
      try {
        const processed = await processVideoIfNeeded(
          file,
          durationSeconds,
          {
            trimStart,
            trimEnd: trimEnd > trimStart ? trimEnd : durationSeconds,
            cropRatio,
            overlayText,
            textPosition,
            textStyle,
          },
          (pct) => setProgress(pct),
        );
        uploadFile = processed.file;
        finalDuration = processed.finalDurationSeconds;
      } catch (processError) {
        setError(
          processError instanceof Error
            ? processError.message
            : "Could not process video. Try uploading an MP4 under 25 MB.",
        );
        setStage("idle");
        return;
      }
    }

    const failure = validateUpload(uploadFile.size, finalDuration, uploadsToday);
    if (failure) {
      if (failure === "file-too-large") {
        setError(`Processed video is still ${formatBytes(uploadFile.size)} (max 25 MB). Try trimming it slightly shorter.`);
      } else if (failure === "duration-too-short") {
        setError("Could not read a valid duration for this video.");
      } else {
        setError(`You can upload at most ${MAX_UPLOADS_PER_24_HOURS} videos every 24 hours.`);
      }
      setStage("idle");
      return;
    }

    setStage("preparing");
    setProgress(15);

    let prepareResult: { uploadUrl: string; videoId: string };
    try {
      prepareResult = await prepareR2Upload({
        title: title.trim(),
        durationSeconds: finalDuration,
        fileSizeBytes: uploadFile.size,
        mimeType: "video/mp4",
      });
    } catch (prepareError) {
      setError(
        prepareError instanceof Error
          ? prepareError.message
          : "Upload could not be prepared. Check your connection and try again.",
      );
      setStage("idle");
      return;
    }

    setStage("uploading");
    setProgress(45);

    try {
      const putResponse = await fetch(prepareResult.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": "video/mp4",
        },
        body: uploadFile,
      });

      if (!putResponse.ok) {
        throw new Error(`Storage upload failed (${putResponse.status}). Check your R2 CORS settings.`);
      }
    } catch (uploadError) {
      setError(
        uploadError instanceof Error
          ? uploadError.message
          : "Could not upload video file to storage.",
      );
      setStage("idle");
      return;
    }

    setStage("finalizing");
    setProgress(85);

    try {
      await finalizeR2Upload(prepareResult.videoId);
    } catch (finalizeError) {
      setError(
        finalizeError instanceof Error
          ? finalizeError.message
          : "Could not publish video.",
      );
      setStage("idle");
      return;
    }

    setProgress(100);
    setStage("done");
    setPublishedVideoId(prepareResult.videoId);
    setUploadsToday((prev) => prev + 1);
    toast.success("Video published! It is now live on Loop.");
  }

  const isBusy = stage === "processing" || stage === "preparing" || stage === "uploading" || stage === "finalizing";
  const willAutoCompress = Boolean(file && file.size > MAX_VIDEO_BYTES);
  const isShortVideo = Boolean(file && effectiveDuration > 0 && effectiveDuration < MIN_VIDEO_DURATION_SECONDS);
  const isMonetizedEligible = Boolean(file && effectiveDuration >= MIN_VIDEO_DURATION_SECONDS);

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
          <AlertTitle>Upload blocked</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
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
        <form onSubmit={submit} className="space-y-6 rounded-xl border border-border bg-card p-6">
          <div className="space-y-2">
            <Label htmlFor="video-title">Video title</Label>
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
            <Label htmlFor="video-file">Video file</Label>
            <Input
              id="video-file"
              type="file"
              accept="video/mp4,video/quicktime,.mp4,.mov"
              onChange={handleFileChange}
              disabled={isBusy}
            />
            {file && (
              <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-muted-foreground">
                <span>
                  {file.name} · {formatBytes(file.size)} · {durationToText(effectiveDuration)}
                </span>
                {isMonetizedEligible ? (
                  <Badge className="gap-1">
                    <BadgeCheck className="size-3" /> Monetized eligible
                  </Badge>
                ) : (
                  <Badge variant="secondary">Standard (non-monetized)</Badge>
                )}
                {willAutoCompress && <span>· Will auto-compress in HD</span>}
              </div>
            )}
          </div>

          {file && previewUrl && (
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
                  {/* Live Visual Preview with Crop & Overlay Text */}
                  <div className="flex justify-center">
                    <div
                      className={`relative overflow-hidden rounded-xl border border-border bg-black ${
                        cropRatio === "9:16"
                          ? "aspect-[9/16] w-56"
                          : cropRatio === "1:1"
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
                        className="h-full w-full object-cover"
                      />
                      {overlayText.trim() && (
                        <div
                          className={`pointer-events-none absolute inset-x-3 flex justify-center text-center ${
                            textPosition === "top"
                              ? "top-4"
                              : textPosition === "bottom"
                                ? "bottom-12"
                                : "top-1/2 -translate-y-1/2"
                          }`}
                        >
                          <span
                            className={`max-w-full break-words px-3 py-1 text-sm font-extrabold leading-snug ${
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
                  </div>

                  {/* Crop / Aspect Ratio Controls */}
                  <div className="space-y-2">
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
                          onClick={() => setCropRatio(opt.id)}
                          disabled={isBusy}
                        >
                          {opt.label}
                        </Button>
                      ))}
                    </div>
                  </div>

                  {/* Trim Start & End Controls */}
                  <div className="space-y-2">
                    <Label className="flex items-center justify-between text-xs">
                      <span className="flex items-center gap-1.5">
                        <Scissors className="size-3.5 text-primary" /> Trim Clip
                      </span>
                      <span className="text-muted-foreground">
                        {durationToText(trimStart)} → {durationToText(trimEnd)} ({durationToText(effectiveDuration)})
                      </span>
                    </Label>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1">
                        <span className="text-[11px] text-muted-foreground">Start at ({durationToText(trimStart)})</span>
                        <input
                          type="range"
                          min={0}
                          max={Math.max(0, Math.floor(durationSeconds) - 1)}
                          step={1}
                          value={trimStart}
                          disabled={isBusy}
                          onChange={(e) => {
                            const nextStart = Number(e.target.value);
                            setTrimStart(nextStart);
                            if (trimEnd <= nextStart) {
                              setTrimEnd(Math.min(Math.floor(durationSeconds), nextStart + 1));
                            }
                            if (previewVideoRef.current) {
                              previewVideoRef.current.currentTime = nextStart;
                            }
                          }}
                          className="w-full accent-primary"
                        />
                      </div>
                      <div className="space-y-1">
                        <span className="text-[11px] text-muted-foreground">End at ({durationToText(trimEnd)})</span>
                        <input
                          type="range"
                          min={Math.min(Math.floor(durationSeconds), trimStart + 1)}
                          max={Math.floor(durationSeconds)}
                          step={1}
                          value={trimEnd}
                          disabled={isBusy}
                          onChange={(e) => {
                            const nextEnd = Number(e.target.value);
                            setTrimEnd(nextEnd);
                            if (previewVideoRef.current) {
                              previewVideoRef.current.currentTime = nextEnd;
                            }
                          }}
                          className="w-full accent-primary"
                        />
                      </div>
                    </div>
                  </div>

                  {/* On-Video Text Overlay Controls */}
                  <div className="space-y-2">
                    <Label htmlFor="overlay-text" className="flex items-center gap-1.5 text-xs">
                      <Type className="size-3.5 text-primary" /> On-Video Hook Text (optional)
                    </Label>
                    <Input
                      id="overlay-text"
                      placeholder="e.g. Wait till the end 👀"
                      value={overlayText}
                      onChange={(e) => setOverlayText(e.target.value)}
                      disabled={isBusy}
                      maxLength={80}
                      className="text-sm"
                    />
                    {overlayText.trim().length > 0 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                        <div className="flex gap-1.5">
                          {(["top", "center", "bottom"] as const).map((pos) => (
                            <Button
                              key={pos}
                              type="button"
                              size="sm"
                              variant={textPosition === pos ? "secondary" : "ghost"}
                              onClick={() => setTextPosition(pos)}
                              className="h-7 px-2.5 text-xs capitalize"
                            >
                              {pos}
                            </Button>
                          ))}
                        </div>
                        <div className="flex gap-1.5">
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
                              onClick={() => setTextStyle(st.id)}
                              className="h-7 px-2.5 text-xs"
                            >
                              {st.label}
                            </Button>
                          ))}
                        </div>
                      </div>
                    )}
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
                  {stage === "processing" &&
                    (hasCustomEdits
                      ? "Rendering edits & optimizing HD video..."
                      : "Optimizing video in HD (under 25 MB)...")}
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
            <Button type="submit" disabled={isBusy || !file || !title.trim()} className="gap-2">
              <Upload className="h-4 w-4" />
              {isBusy ? "Processing..." : "Publish video"}
            </Button>
            {file && !isBusy && (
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
