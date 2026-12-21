import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertCircle, BadgeCheck, CheckCircle2, Info, Loader2, Upload, Wallet } from "lucide-react";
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
      { name: "description", content: "Upload your video to Loop. Videos over 25 MB are automatically optimized in HD." },
    ],
  }),
  component: UploadPage,
});

const SUPABASE_BASE_URL = ["https://", "riotttwndyffzauktijk", ".supabase.co"].join("");
const ACCEPTED_TYPES = ["video/mp4", "video/quicktime"];
const ACCEPTED_EXTENSIONS = [".mp4", ".mov"];

type UploadStage = "idle" | "compressing" | "preparing" | "uploading" | "finalizing" | "done";

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function durationToText(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

async function compressVideoIfNeeded(
  file: File,
  durationSeconds: number,
  onProgress: (pct: number) => void,
): Promise<File> {
  if (file.size <= MAX_VIDEO_BYTES) {
    return file;
  }

  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.src = objectUrl;
  video.playsInline = true;
  video.muted = false;
  video.crossOrigin = "anonymous";

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("Could not read video stream for HD optimization."));
  });

  const srcW = video.videoWidth || 1280;
  const srcH = video.videoHeight || 720;
  const maxLongEdge = 1280;
  const scale = Math.min(1, maxLongEdge / Math.max(srcW, srcH));
  const width = Math.max(2, Math.round((srcW * scale) / 2) * 2);
  const height = Math.max(2, Math.round((srcH * scale) / 2) * 2);

  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    URL.revokeObjectURL(objectUrl);
    throw new Error("Your browser does not support automatic HD compression. Please upload an MP4 under 25 MB.");
  }

  const targetTotalBits = 21.5 * 1024 * 1024 * 8;
  const audioBitsPerSecond = 128_000;
  const rawVideoBps = Math.floor(targetTotalBits / Math.max(1, durationSeconds)) - audioBitsPerSecond;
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
    // Proceed cleanly if video track has no audio stream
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

  let rafId = 0;
  const drawFrame = () => {
    if (!video.paused && !video.ended) {
      ctx.drawImage(video, 0, 0, width, height);
      const pct = Math.min(99, Math.round((video.currentTime / Math.max(1, durationSeconds)) * 100));
      onProgress(pct);
    }
    rafId = requestAnimationFrame(drawFrame);
  };

  const compressedBlob = await new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      cancelAnimationFrame(rafId);
      resolve(new Blob(chunks, { type: selectedMime || "video/mp4" }));
    };
    recorder.onerror = () => {
      cancelAnimationFrame(rafId);
      reject(new Error("HD optimization failed on this browser. Try a smaller MP4 file."));
    };

    video.onended = () => {
      if (recorder.state !== "inactive") recorder.stop();
    };

    recorder.start(500);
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
  return new File([compressedBlob], `${baseName}.mp4`, { type: "video/mp4" });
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
  const [durationSeconds, setDurationSeconds] = useState(0);
  const [uploadsToday, setUploadsToday] = useState(0);
  const [stage, setStage] = useState<UploadStage>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [publishedVideoId, setPublishedVideoId] = useState<string | null>(null);
  const videoProbeRef = useRef<HTMLVideoElement | null>(null);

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

  const resetVideo = useCallback(() => {
    setFile(null);
    setDurationSeconds(0);
    setStage("idle");
    setProgress(0);
    setError(null);
  }, []);

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    setError(null);
    setProgress(0);
    setStage("idle");
    setPublishedVideoId(null);
    const selected = event.target.files?.[0];
    if (!selected) {
      setFile(null);
      setDurationSeconds(0);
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
    const probe = document.createElement("video");
    probe.preload = "metadata";
    videoProbeRef.current = probe;
    probe.onloadedmetadata = () => {
      const dur = probe.duration;
      if (!Number.isFinite(dur) || dur <= 0) {
        setError("Could not read this video's duration. Try another file.");
        setFile(null);
        return;
      }
      setDurationSeconds(dur);
      setFile(selected);
      if (uploadsToday >= MAX_UPLOADS_PER_24_HOURS) {
        setError(`You have already uploaded ${MAX_UPLOADS_PER_24_HOURS} videos in the last 24 hours.`);
      }
    };
    probe.onerror = () => {
      setError("This file could not be read as a video. Try another file.");
      setFile(null);
    };
    probe.src = URL.createObjectURL(selected);
  }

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

    if (file.size > MAX_VIDEO_BYTES) {
      setStage("compressing");
      setProgress(0);
      try {
        uploadFile = await compressVideoIfNeeded(file, durationSeconds, (pct) => setProgress(pct));
      } catch (compressError) {
        setError(
          compressError instanceof Error
            ? compressError.message
            : "Could not compress this video automatically. Try an MP4 under 25 MB.",
        );
        setStage("idle");
        return;
      }
    }

    const failure = validateUpload(uploadFile.size, durationSeconds, uploadsToday);
    if (failure) {
      if (failure === "file-too-large") {
        setError(`Compressed video is still ${formatBytes(uploadFile.size)} (max 25 MB). Try a shorter clip.`);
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
        durationSeconds,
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

  const isBusy = stage === "compressing" || stage === "preparing" || stage === "uploading" || stage === "finalizing";
  const willAutoCompress = Boolean(file && file.size > MAX_VIDEO_BYTES);
  const isShortVideo = Boolean(file && durationSeconds > 0 && durationSeconds < MIN_VIDEO_DURATION_SECONDS);
  const isMonetizedEligible = Boolean(file && durationSeconds >= MIN_VIDEO_DURATION_SECONDS);

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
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
            This clip is <strong>{durationToText(durationSeconds)}</strong> long. You can still publish it to grow your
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
              <Link to="/watch/$videoId" params={{ videoId: publishedVideoId }}>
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
                  {file.name} · {formatBytes(file.size)} · {durationToText(durationSeconds)} long
                </span>
                {isMonetizedEligible ? (
                  <Badge className="gap-1">
                    <BadgeCheck className="size-3" /> Monetized eligible
                  </Badge>
                ) : (
                  <Badge variant="secondary">Standard (non-monetized)</Badge>
                )}
                {willAutoCompress && <span>· Will auto-compress in HD before upload</span>}
              </div>
            )}
          </div>

          {isBusy && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {stage === "compressing" && "Optimizing video in HD (under 25 MB)..."}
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
