import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertCircle, CheckCircle2, Loader2, Upload, Wallet } from "lucide-react";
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
      { name: "description", content: "Upload your video to Loop. MP4 up to 25 MB, at least 90 seconds long." },
    ],
  }),
  component: UploadPage,
});

const SUPABASE_BASE_URL = ["https://", "riotttwndyffzauktijk", ".supabase.co"].join("");
const ACCEPTED_TYPES = ["video/mp4"];
const ACCEPTED_EXTENSIONS = [".mp4"];

type UploadStage = "idle" | "preparing" | "uploading" | "finalizing" | "done";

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
      setError("Only MP4 video files are allowed.");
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
      const failure = validateUpload(selected.size, dur, uploadsToday);
      if (failure === "file-too-large") {
        setError(`File is ${formatBytes(selected.size)}. The maximum is 25 MB.`);
      } else if (failure === "duration-too-short") {
        setError(`Video is ${durationToText(dur)}. It must be at least 1 minute 30 seconds (90 seconds).`);
      } else if (failure === "upload-limit-reached") {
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
    if (durationSeconds < MIN_VIDEO_DURATION_SECONDS) {
      setError(`Video must be at least 90 seconds long. Yours is ${durationToText(durationSeconds)}.`);
      return;
    }
    if (file.size > MAX_VIDEO_BYTES) {
      setError(`File is ${formatBytes(file.size)}. The maximum is 25 MB.`);
      return;
    }
    const failure = validateUpload(file.size, durationSeconds, uploadsToday);
    if (failure) {
      if (failure === "file-too-large") setError("This file is over the 25 MB limit.");
      else if (failure === "duration-too-short") setError("This video is under the 90-second minimum.");
      else setError(`You can upload at most ${MAX_UPLOADS_PER_24_HOURS} videos every 24 hours.`);
      return;
    }

    setError(null);
    setStage("preparing");

    let prepareResult: { uploadUrl: string; videoId: string };
    try {
      prepareResult = await prepareR2Upload({
        title: title.trim(),
        durationSeconds,
        fileSizeBytes: file.size,
        mimeType: (file.type || "video/mp4") === "video/quicktime" ? "video/quicktime" : "video/mp4",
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
    setProgress(30);

    try {
      const putResponse = await fetch(prepareResult.uploadUrl, {
        method: "PUT",
        headers: {
          "Content-Type": (file.type || "video/mp4") === "video/quicktime" ? "video/quicktime" : "video/mp4",
        },
        body: file,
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

  const isBusy = stage === "preparing" || stage === "uploading" || stage === "finalizing";

  return (
    <div className="mx-auto max-w-2xl px-4 py-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Upload a video</h1>
          <p className="text-sm text-muted-foreground">
            MP4 up to 25 MB. Videos must be at least 90 seconds (1.5 minutes) to be monetized.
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

      {stage === "done" && publishedVideoId ? (
        <div className="rounded-xl border border-border bg-card p-6 text-center space-y-4">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
          <h2 className="text-xl font-semibold">Your video is live on Loop!</h2>
          <p className="text-sm text-muted-foreground">
            Share your video link or upload another video to start earning from monetized views.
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
              accept="video/mp4,.mp4"
              onChange={handleFileChange}
              disabled={isBusy}
            />
            {file && (
              <p className="text-xs text-muted-foreground">
                {file.name} · {formatBytes(file.size)} · {durationToText(durationSeconds)} long
              </p>
            )}
          </div>

          {isBusy && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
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
              {isBusy ? "Uploading..." : "Publish video"}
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
              Only videos at least 90 seconds long qualify for monetized views.
            </span>
          </p>
        </form>
      )}
    </div>
  );
}
