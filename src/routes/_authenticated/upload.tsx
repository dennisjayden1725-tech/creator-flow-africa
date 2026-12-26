import { useCallback, useEffect, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  BadgeCheck,
  CheckCircle2,
  Film,
  Info,
  Layers,
  Loader2,
  Plus,
  ShieldCheck,
  Trash2,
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
      { title: "Stitch & Post a Story — Stitchly" },
      {
        name: "description",
        content: "Stitch your daily stories into a 1-minute original video to unlock 5-second skippable ad payouts on Stitchly.",
      },
    ],
  }),
  component: UploadPage,
});

const SUPABASE_BASE_URL = ["https://", "riotttwndyffzauktijk", ".supabase.co"].join("");
const ACCEPTED_TYPES = ["video/mp4", "video/quicktime"];
const ACCEPTED_EXTENSIONS = [".mp4", ".mov"];
const MAX_STITCH_CLIPS = 8;

type UploadStage = "idle" | "stitching" | "preparing" | "uploading" | "finalizing" | "done";

type StoryClipItem = {
  id: string;
  file: File;
  url: string;
  durationSeconds: number;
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

function probeClipDuration(file: File): Promise<{ url: string; durationSeconds: number }> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const probe = document.createElement("video");
    probe.preload = "metadata";
    probe.onloadedmetadata = () => {
      const dur = probe.duration;
      if (!Number.isFinite(dur) || dur <= 0) {
        URL.revokeObjectURL(url);
        reject(new Error(`Could not read duration of "${file.name}".`));
        return;
      }
      resolve({ url, durationSeconds: dur });
    };
    probe.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error(`"${file.name}" could not be read as a video.`));
    };
    probe.src = url;
  });
}

async function stitchClipsIntoSingleVideo(
  clips: StoryClipItem[],
  onProgress: (pct: number) => void,
): Promise<{ file: File; totalDurationSeconds: number }> {
  const totalDuration = clips.reduce((acc, c) => acc + c.durationSeconds, 0);

  if (clips.length === 1 && clips[0]!.file.size <= MAX_VIDEO_BYTES) {
    return {
      file: clips[0]!.file,
      totalDurationSeconds: Math.max(1, Math.round(clips[0]!.durationSeconds)),
    };
  }

  const width = 720;
  const height = 1280;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Your browser does not support stitching videos. Try Chrome or Edge.");
  }

  const targetTotalBits = 21.5 * 1024 * 1024 * 8;
  const audioBitsPerSecond = 128_000;
  const rawVideoBps = Math.floor(targetTotalBits / Math.max(1, totalDuration)) - audioBitsPerSecond;
  const videoBitsPerSecond = Math.max(600_000, Math.min(2_400_000, rawVideoBps));

  const canvasStream = canvas.captureStream(30);
  const audioCtx = new AudioContext();
  const audioDest = audioCtx.createMediaStreamDestination();
  for (const track of audioDest.stream.getAudioTracks()) {
    canvasStream.addTrack(track);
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
    recorder.onerror = () => reject(new Error("Could not stitch story clips together."));
  });

  recorder.start(350);

  let completedDuration = 0;

  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i]!;
    const video = document.createElement("video");
    video.src = clip.url;
    video.playsInline = true;
    video.muted = false;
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

    let sourceNode: MediaElementAudioSourceNode | null = null;
    try {
      sourceNode = audioCtx.createMediaElementSource(video);
      sourceNode.connect(audioDest);
    } catch {
      // Clip has no audio track
    }

    const srcW = video.videoWidth || 720;
    const srcH = video.videoHeight || 1280;
    const scale = Math.max(width / srcW, height / srcH);
    const drawW = srcW * scale;
    const drawH = srcH * scale;
    const offsetX = (width - drawW) / 2;
    const offsetY = (height - drawH) / 2;

    await new Promise<void>((resolve, reject) => {
      let rafId = 0;
      let clipFinished = false;

      const finishClip = () => {
        if (clipFinished) return;
        clipFinished = true;
        cancelAnimationFrame(rafId);
        video.pause();
        if (sourceNode) {
          try {
            sourceNode.disconnect();
          } catch {
            /* ignore */
          }
        }
        completedDuration += clip.durationSeconds;
        onProgress(Math.min(99, Math.round((completedDuration / totalDuration) * 100)));
        resolve();
      };

      const renderFrame = () => {
        if (clipFinished) return;
        if (video.ended) {
          finishClip();
          return;
        }
        if (!video.paused) {
          ctx.fillStyle = "#050811";
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(video, offsetX, offsetY, drawW, drawH);

          if (clips.length > 1) {
            ctx.save();
            ctx.fillStyle = "rgba(5, 8, 17, 0.55)";
            ctx.beginPath();
            ctx.roundRect(width - 110, 20, 90, 28, 14);
            ctx.fill();
            ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
            ctx.font = "700 13px system-ui, -apple-system, sans-serif";
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(`Part ${i + 1}/${clips.length}`, width - 65, 34);
            ctx.restore();
          }

          const currentTotal = completedDuration + video.currentTime;
          onProgress(Math.min(99, Math.round((currentTotal / totalDuration) * 100)));
        }
        rafId = requestAnimationFrame(renderFrame);
      };

      video.onended = () => finishClip();
      void video
        .play()
        .then(() => {
          rafId = requestAnimationFrame(renderFrame);
        })
        .catch((err) => {
          cancelAnimationFrame(rafId);
          reject(err);
        });
    });
  }

  if (recorder.state !== "inactive") {
    recorder.stop();
  }

  const stitchedBlob = await recordingDone;
  void audioCtx.close().catch(() => {});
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
  const [title, setTitle] = useState("");
  const [clips, setClips] = useState<StoryClipItem[]>([]);
  const [originalConfirmed, setOriginalConfirmed] = useState(false);
  const [uploadsToday, setUploadsToday] = useState(0);
  const [stage, setStage] = useState<UploadStage>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [publishedVideoId, setPublishedVideoId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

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

  const clearAllClips = useCallback(() => {
    setClips((prev) => {
      for (const clip of prev) URL.revokeObjectURL(clip.url);
      return [];
    });
    setOriginalConfirmed(false);
    setStage("idle");
    setProgress(0);
    setError(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
  }, []);

  async function handleFilesAdded(event: ChangeEvent<HTMLInputElement>) {
    setError(null);
    setPublishedVideoId(null);
    const selectedFiles = Array.from(event.target.files ?? []);
    if (selectedFiles.length === 0) return;

    const remainingSlots = MAX_STITCH_CLIPS - clips.length;
    if (remainingSlots <= 0) {
      setError(`You can stitch up to ${MAX_STITCH_CLIPS} story clips into one video.`);
      return;
    }

    const toProcess = selectedFiles.slice(0, remainingSlots);
    const added: StoryClipItem[] = [];

    for (const file of toProcess) {
      const typeOk =
        ACCEPTED_TYPES.includes(file.type) ||
        ACCEPTED_EXTENSIONS.some((ext) => file.name.toLowerCase().endsWith(ext));
      if (!typeOk) {
        setError(`"${file.name}" is not MP4 or MOV. Only MP4 and MOV story clips are supported.`);
        continue;
      }
      try {
        const probed = await probeClipDuration(file);
        added.push({
          id: `${Date.now()}-${Math.random()}`,
          file,
          url: probed.url,
          durationSeconds: probed.durationSeconds,
        });
      } catch (err) {
        setError(err instanceof Error ? err.message : "Could not read one of your story clips.");
      }
    }

    if (added.length > 0) {
      setClips((prev) => [...prev, ...added]);
    }
    if (fileInputRef.current) fileInputRef.current.value = "";
  }

  function moveClip(index: number, direction: -1 | 1) {
    setClips((prev) => {
      const targetIndex = index + direction;
      if (targetIndex < 0 || targetIndex >= prev.length) return prev;
      const copy = [...prev];
      const temp = copy[index]!;
      copy[index] = copy[targetIndex]!;
      copy[targetIndex] = temp;
      return copy;
    });
  }

  function removeClip(clipId: string) {
    setClips((prev) => {
      const target = prev.find((c) => c.id === clipId);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((c) => c.id !== clipId);
    });
  }

  const totalDurationSeconds = clips.reduce((acc, c) => acc + c.durationSeconds, 0);
  const roundedTotalDuration = Math.max(0, Math.round(totalDurationSeconds));
  const isMonetizedEligible = roundedTotalDuration >= MIN_VIDEO_DURATION_SECONDS;
  const secondsNeeded = Math.max(0, MIN_VIDEO_DURATION_SECONDS - roundedTotalDuration);
  const monetizationPct = Math.min(100, Math.round((roundedTotalDuration / MIN_VIDEO_DURATION_SECONDS) * 100));

  async function publishStory(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);

    if (!user) {
      setError("Sign in to publish your story.");
      return;
    }
    if (!title.trim()) {
      setError("Give your story a catchy title first.");
      toast.error("Add a story title first.");
      return;
    }
    if (clips.length === 0) {
      setError("Select at least one story clip to publish.");
      return;
    }
    if (!originalConfirmed) {
      setError("Please tick the Original Content & No Copyright Music confirmation box before publishing.");
      toast.error("Confirm original content & no copyright music first.");
      return;
    }
    if (uploadsToday >= MAX_UPLOADS_PER_24_HOURS) {
      setError(`You can publish up to ${MAX_UPLOADS_PER_24_HOURS} stories every 24 hours.`);
      return;
    }

    let finalFile: File;
    let finalDuration: number;

    if (clips.length > 1 || clips[0]!.file.size > MAX_VIDEO_BYTES) {
      setStage("stitching");
      setProgress(0);
      try {
        const stitched = await stitchClipsIntoSingleVideo(clips, (pct) => setProgress(pct));
        finalFile = stitched.file;
        finalDuration = stitched.totalDurationSeconds;
      } catch (err) {
        setStage("idle");
        setError(err instanceof Error ? err.message : "Could not stitch your story clips together.");
        return;
      }
    } else {
      finalFile = clips[0]!.file;
      finalDuration = Math.max(1, Math.round(clips[0]!.durationSeconds));
    }

    const failure = validateUpload(finalFile.size, finalDuration, uploadsToday);
    if (failure) {
      setStage("idle");
      setError(
        failure === "file-too-large"
          ? `Stitched story is ${formatBytes(finalFile.size)} (max 25 MB). Remove one clip to keep it under 25 MB.`
          : failure === "duration-too-short"
            ? "Could not read a valid story duration."
            : `You have reached your ${MAX_UPLOADS_PER_24_HOURS} stories per 24h limit.`,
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
      setError(err instanceof Error ? err.message : "Could not upload story file.");
      return;
    }

    setStage("finalizing");
    setProgress(85);

    try {
      await finalizeR2Upload(prepareResult.videoId);
    } catch (err) {
      setStage("idle");
      setError(err instanceof Error ? err.message : "Could not publish story.");
      return;
    }

    setProgress(100);
    setStage("done");
    setPublishedVideoId(prepareResult.videoId);
    setUploadsToday((prev) => prev + 1);
    toast.success("Story published! It is now live on Stitchly.");
  }

  const isBusy = stage === "stitching" || stage === "preparing" || stage === "uploading" || stage === "finalizing";

  return (
    <div className="mx-auto max-w-2xl px-4 py-8 pb-24">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">Stitch &amp; Post a Story</h1>
          <p className="text-sm text-muted-foreground">
            Stitch your daily 10–15s story clips into a <strong>1-minute (1:00+)</strong> original story to unlock 5-second skippable ad payouts.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant="secondary">
            {Math.max(0, MAX_UPLOADS_PER_24_HOURS - uploadsToday)} of {MAX_UPLOADS_PER_24_HOURS} posts left today
          </Badge>
          <Button asChild variant="outline" size="sm">
            <Link to="/dashboard">Creator studio</Link>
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

      {stage === "done" && publishedVideoId ? (
        <div className="space-y-4 rounded-xl border border-border bg-card p-6 text-center">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
          <h2 className="text-xl font-semibold">Your story is live on Stitchly!</h2>
          <p className="text-sm text-muted-foreground">
            {isMonetizedEligible
              ? "Your 1-minute+ stitched story is eligible for 5-second skippable ad payouts. Share your link to start earning!"
              : "Published as a Standard story under 1 minute. Stitch clips to reach 1:00+ next time to earn ad payouts."}
          </p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Button asChild>
              <Link to="/watch/$videoId" params={{ videoId: publishedVideoId }} search={{ t: 0 }}>
                Watch your story
              </Link>
            </Button>
            <Button
              variant="outline"
              onClick={() => {
                setTitle("");
                clearAllClips();
                setPublishedVideoId(null);
              }}
            >
              Stitch another story
            </Button>
          </div>
        </div>
      ) : (
        <form onSubmit={publishStory} className="space-y-6 rounded-xl border border-border bg-card p-6">
          <div className="space-y-2">
            <Label htmlFor="story-title">Story title *</Label>
            <Input
              id="story-title"
              placeholder="e.g. My full Tuesday vlog in Cape Town 👀"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={isBusy}
              maxLength={120}
            />
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <Label htmlFor="story-clips" className="flex items-center gap-1.5">
                <Layers className="size-4 text-primary" /> Story clips (select 1 to {MAX_STITCH_CLIPS} clips) *
              </Label>
              <span className="text-xs font-semibold text-muted-foreground">
                Total: {durationToText(roundedTotalDuration)}
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Input
                ref={fileInputRef}
                id="story-clips"
                type="file"
                multiple
                accept="video/mp4,video/quicktime,.mp4,.mov"
                onChange={(e) => void handleFilesAdded(e)}
                disabled={isBusy || clips.length >= MAX_STITCH_CLIPS}
              />
            </div>

            {clips.length > 0 && (
              <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  {isMonetizedEligible ? (
                    <span className="flex items-center gap-1.5 font-bold text-emerald-400">
                      <BadgeCheck className="size-4" /> 1-minute goal reached ({durationToText(roundedTotalDuration)}) — Eligible for 5s skippable ad payouts!
                    </span>
                  ) : (
                    <span className="flex items-center gap-1.5 font-semibold text-amber-400">
                      <Info className="size-4" /> Add {secondsNeeded}s more ({durationToText(roundedTotalDuration)} / 1:00) to unlock 5s skippable ad payouts
                    </span>
                  )}
                  <span className="font-bold text-muted-foreground">{monetizationPct}%</span>
                </div>
                <Progress value={monetizationPct} />
              </div>
            )}

            {clips.length > 0 && (
              <div className="space-y-2 pt-1">
                <p className="text-xs font-semibold text-muted-foreground">
                  Story sequence ({clips.length} {clips.length === 1 ? "clip" : "clips"} stitched in order):
                </p>
                <div className="grid gap-2">
                  {clips.map((clip, idx) => (
                    <div
                      key={clip.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background/70 px-3 py-2 text-xs"
                    >
                      <div className="flex min-w-0 items-center gap-2.5">
                        <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/15 font-bold text-primary">
                          {idx + 1}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-semibold">{clip.file.name}</p>
                          <p className="text-[11px] text-muted-foreground">
                            {durationToText(clip.durationSeconds)} · {formatBytes(clip.file.size)}
                          </p>
                        </div>
                      </div>

                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={isBusy || idx === 0}
                          onClick={() => moveClip(idx, -1)}
                          aria-label="Move clip up"
                          className="size-7"
                        >
                          <ArrowUp className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={isBusy || idx === clips.length - 1}
                          onClick={() => moveClip(idx, 1)}
                          aria-label="Move clip down"
                          className="size-7"
                        >
                          <ArrowDown className="size-3.5" />
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          variant="ghost"
                          disabled={isBusy}
                          onClick={() => removeClip(clip.id)}
                          aria-label="Remove clip"
                          className="size-7 text-muted-foreground hover:text-destructive"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>

                {clips.length < MAX_STITCH_CLIPS && !isBusy && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    className="gap-1.5 text-xs"
                  >
                    <Plus className="size-3.5" /> Add another story clip
                  </Button>
                )}
              </div>
            )}
          </div>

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
                <ShieldCheck className="size-3.5 text-emerald-400" /> Original Content &amp; No Copyright Music *
              </strong>
              I confirm these clips are my own original stories with my own voice/audio —{" "}
              <strong>no copyrighted music, radio songs, or reposted videos</strong>. Stories with copyrighted audio are not eligible for ad payouts.
            </span>
          </label>

          {isBusy && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  {stage === "stitching" && `Stitching ${clips.length} story clips together...`}
                  {stage === "preparing" && "Preparing story upload..."}
                  {stage === "uploading" && "Uploading stitched story..."}
                  {stage === "finalizing" && "Publishing to Stitchly feed..."}
                </span>
                <span>{progress}%</span>
              </div>
              <Progress value={progress} />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={isBusy || clips.length === 0} className="gap-2">
              {clips.length > 1 ? <Film className="h-4 w-4" /> : <Upload className="h-4 w-4" />}
              {isBusy
                ? "Stitching & Publishing..."
                : clips.length > 1
                  ? `Stitch ${clips.length} clips & Publish`
                  : "Publish story"}
            </Button>
            {clips.length > 0 && !isBusy && (
              <Button type="button" variant="ghost" onClick={clearAllClips}>
                Clear all
              </Button>
            )}
          </div>

          <p className="flex items-start gap-2 text-xs text-muted-foreground">
            <Wallet className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>
              Stitched stories 1 minute (60s) or longer qualify for a 5-second skippable ad and earn 70% of ad revenue paid via SA bank EFT.
            </span>
          </p>
        </form>
      )}
    </div>
  );
}
