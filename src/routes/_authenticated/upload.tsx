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
  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/get-r2-upload-url`;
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
  const url = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/get-r2-upload-url`;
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
    setProgress(0);

    let putResponse: Response;
    try {
      putResponse = await fetch(prepareResult.uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": file.type || "video/mp4" },
        body: file,
      });
    } catch {
      setError("Network error while uploading to storage. Try again.");
      setStage("idle");
      return;
    }
    if (!putResponse.ok) {
      setError(`Upload to storage failed (${putResponse.status}). Check your connection and try again.`);
      setStage("idle");
      return;
    }

    setProgress(100);
    setStage("finalizing");

    try {
      await finalizeR2Upload(prepareResult.videoId);
    } catch (finalizeError) {
      setError(
        finalizeError instanceof Error
          ? finalizeError.message
          : "Your video uploaded, but we could not publish it yet. It is saved as a draft.",
      );
      setStage("idle");
      return;
    }

    setStage("done");
    setPublishedVideoId(prepareResult.videoId);
    setUploadsToday((n) => n + 1);
    toast.success("Your video is live on the Loop feed.");
  }

  const canSubmit = Boolean(file && title.trim() && durationSeconds >= MIN_VIDEO_DURATION_SECONDS && stage === "idle");
  const remainingUploads = Math.max(0, MAX_UPLOADS_PER_24_HOURS - uploadsToday);

  return (
    <main className="mx-auto max-w-2xl px-4 pb-24 pt-8 sm:px-6">
      <div className="mb-6">
        <p className="text-sm font-semibold text-primary">Creator studio</p>
        <h1 className="mt-1 text-3xl font-extrabold">Upload a video</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          MP4 up to 25 MB. Videos must be at least 90 seconds (1.5 minutes) to be monetized.
        </p>
      </div>

      <div className="mb-6 flex flex-wrap items-center gap-3">
        <Badge variant={remainingUploads > 0 ? "secondary" : "destructive"}>
          {remainingUploads} of {MAX_UPLOADS_PER_24_HOURS} uploads left today
        </Badge>
        <Button asChild variant="outline" size="sm">
          <Link to="/dashboard"><Wallet className="size-4" /> Go to dashboard</Link>
        </Button>
      </div>

      {error && (
        <Alert variant="destructive" className="mb-6">
          <AlertCircle className="size-4" />
          <AlertTitle>Upload blocked</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {stage === "done" && publishedVideoId && (
        <Alert className="mb-6 border-primary/40">
          <CheckCircle2 className="size-4 text-primary" />
          <AlertTitle>Your video is live</AlertTitle>
          <AlertDescription>
            It is now on the Loop feed. <Link to="/watch/$videoId" params={{ videoId: publishedVideoId }} className="text-primary underline-offset-4 hover:underline">Watch it</Link> or <Link to="/dashboard" className="text-primary underline-offset-4 hover:underline">view your dashboard</Link>.
          </AlertDescription>
        </Alert>
      )}

      <form onSubmit={submit} className="grid gap-6">
        <div className="grid gap-2">
          <Label htmlFor="title">Video title</Label>
          <Input id="title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} placeholder="Give your video a catchy title" required />
        </div>

        <div className="grid gap-2">
          <Label htmlFor="file">Video file</Label>
          <Input
            id="file"
            type="file"
            accept={ACCEPTED_EXTENSIONS.join(",")}
            onChange={handleFileChange}
            disabled={stage !== "idle" && stage !== "done"}
            required
          />
          {file && (
            <div className="mt-1 space-y-1 text-sm text-muted-foreground">
              <p>{file.name} · {formatBytes(file.size)} · {durationToText(durationSeconds)} long</p>
              {durationSeconds < MIN_VIDEO_DURATION_SECONDS && (
                <p className="text-destructive">Too short — videos must be at least 90 seconds.</p>
              )}
              {file.size > MAX_VIDEO_BYTES && (
                <p className="text-destructive">Too large — the maximum is 25 MB.</p>
              )}
            </div>
          )}
        </div>

        {(stage === "uploading" || stage === "finalizing" || stage === "preparing") && (
          <div className="grid gap-2">
            <Progress value={progress} />
            <p className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="size-4 animate-spin" />
              {stage === "preparing" && "Preparing secure upload link…"}
              {stage === "uploading" && "Uploading to Cloudflare R2 storage…"}
              {stage === "finalizing" && "Publishing your video…"}
            </p>
          </div>
        )}

        <div className="flex flex-wrap gap-3">
          <Button type="submit" disabled={!canSubmit}>
            <Upload className="size-4" /> Publish video
          </Button>
          {(file || title) && stage === "idle" && (
            <Button type="button" variant="outline" onClick={resetVideo}>
              Clear
            </Button>
          )}
        </div>
      </form>

      <p className="mt-8 text-xs leading-5 text-muted-foreground">
        By uploading, you confirm you own the rights to this video and it follows Loop's creator guidelines.
        Only videos at least 90 seconds long qualify for monetized views.
      </p>
    </main>
  );
}
