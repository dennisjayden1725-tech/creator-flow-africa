import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertCircle, ArrowDown, ArrowUp, BadgeCheck, CheckCircle2, Film, Flame, ImagePlus, Info, Mic, Music, Play, Plus, Search, ShieldCheck, Sparkles, Square, Trash2, Upload, Video, Volume2, Wallet } from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { useLoopAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { MAX_UPLOADS_PER_24_HOURS, MAX_VIDEO_BYTES, MIN_VIDEO_DURATION_SECONDS, validateUpload } from "@/lib/video-rules";

export const Route = createFileRoute("/_authenticated/upload")({
  head: () => ({ meta: [{ title: "Upload Video or Stitch Story — Stitchly" }, { name: "description", content: "Upload real videos or stitch real camera photos with 1-tap Story Hooks and 100 copyright-free beats on Stitchly." }] }),
  component: UploadPage,
});

const SUPABASE_BASE_URL = ["https://", "riotttwndyffzauktijk", ".supabase.co"].join("");
const MAX_STITCH_SLIDES = 8;

type UploadMode = "video" | "stitch";
type UploadStage = "idle" | "stitching" | "preparing" | "uploading" | "finalizing" | "done";
type SlideItem = { id: string; kind: "video" | "photo"; file: File; url: string; durationSeconds: number; caption?: string };

const HOOK_TEMPLATES = [
  { id: "day-in-life", label: "Day in My Life ☀️", title: "A real day in my life in SA 🇿🇦", hooks: ["Morning check-in ☀️", "First stop of the day...", "Midday hustle 🔥", "Lunch break vibe 🍽️", "Afternoon catch-up...", "Golden hour view ✨", "Evening wind-down 🌙", "Rate my day 1–10 👇"] },
  { id: "before-after", label: "Before vs. After ✨", title: "Wait till you see the final look ✨", hooks: ["Before: Where we started 😅", "Step 1: Getting ready...", "Step 2: Trust the process 👀", "Step 3: Almost there...", "AFTER: Final reveal ✨🔥", "Close-up details 📸", "Behind the scenes...", "Rate the transformation below!"] },
  { id: "storytime", label: "Storytime Reveal 👀", title: "You won't believe how today ended 👀", hooks: ["Part 1: How it started...", "Part 2: Everything looked normal 👀", "Part 3: Then this happened...", "Part 4: Wait for the plot twist 😭", "Part 5: Look at how it ended!", "Part 6: Moral of the story 🙌", "Part 7: Would you do this?", "Part 8: Drop your reaction below 👇"] },
  { id: "weekend", label: "Weekend Dump 🔥", title: "Best moments from this weekend 🔥", hooks: ["Weekend kickoff 🎉", "With the crew 🙌", "Best moment #1 🔥", "Unfiltered vibes 😂", "Sunset session 🌅", "Late night memories ✨", "Sunday reset 🧘", "Which slide was your favourite?"] },
];

const GENRES: { genre: string; bpm: number; scale: number[]; wave: OscillatorType; names: string[] }[] = [
  { genre: "Mzansi Log Drum", bpm: 112, scale: [110.0, 130.81, 146.83, 164.81, 196.0], wave: "sine", names: ["J-Bay Sunset", "Soweto Morning", "Yanos Deep", "Kasi Sunday", "Jozi Skyline", "Durban Beach", "Pretoria Drift", "Cape Golden", "Mzansi Soul", "Midnight Log", "Township Dawn", "Smooth Piano", "Amapiano Breeze", "Velvet Bass", "Summer Taxi", "Ekasi Chill", "Deep Horizon", "South Coast", "Golden Pulse", "Afterhours"] },
  { genre: "Afrobeats Bounce", bpm: 104, scale: [261.63, 293.66, 329.63, 392.0, 440.0], wave: "triangle", names: ["Lagos to Jozi", "Palm Wine", "Afro Sunbeam", "Warm Island", "Rhythm Smile", "Tropical Story", "Sweet Walk", "Afro Glow", "Good Energy", "Coastal Drum", "Sunkissed", "Daytime Bounce", "Joyful Steps", "Afro Velvet", "Bright Horizon", "Evening Breeze", "Soulful Pluck", "Weekend Vibe", "Honey Drums", "Golden Coast"] },
  { genre: "Lo-Fi Vlog", bpm: 86, scale: [220.0, 261.63, 329.63, 392.0, 493.88], wave: "sine", names: ["Coffee Camera", "Rainy Window", "Campus Break", "Quiet Thoughts", "Soft Tape", "Late Recap", "Cozy Room", "Dreamy Frame", "Gentle Sunday", "Warm Tea", "Cloudy Walk", "Peaceful Road", "Retro Diary", "Mellow Sunset", "Chill Montage", "Faded Card", "Calm Focus", "Dusty Vinyl", "Sketchbook", "Starlight"] },
  { genre: "Chill Keys", bpm: 94, scale: [246.94, 293.66, 369.99, 440.0, 587.33], wave: "triangle", names: ["Crystal Rhodes", "Pure Keys", "Clean Slate", "Ocean Chords", "Morning Dew", "Soft Horizon", "Silk Ivory", "Breezy Day", "Lighthearted", "Floating Cloud", "Clear Skies", "Silver Lining", "Gentle Tide", "Warm Embrace", "Simple Joys", "Fresh Start", "Velvet Morning", "Sunlit Path", "Serene Moment", "Easy Listen"] },
  { genre: "Upbeat Story", bpm: 120, scale: [293.66, 349.23, 440.0, 523.25, 659.25], wave: "triangle", names: ["Let's Go", "Hustle Shine", "Fast Forward", "Energy Boost", "City Rush", "Big Moves", "High Spirits", "Winning Streak", "Pop Sparkle", "Ready Set Go", "Bright Tempo", "Weekend Turnup", "Good News", "On The Move", "Fresh Energy", "Next Level", "Vibrant Day", "Happy Feet", "Momentum", "Spotlight"] },
];

const BUILT_IN_BEATS = [
  { id: "none", label: "No background beat (Original audio only)", genre: "None", bpm: 100, notes: [] as number[], wave: "sine" as OscillatorType },
  ...GENRES.flatMap((g, gi) => g.names.map((name, ni) => {
    const idx = gi * 20 + ni + 1;
    return { id: `beat-${idx}`, label: `#${idx} ${name}`, genre: g.genre, bpm: g.bpm + (ni % 9) - 4, notes: g.scale.map((_, i) => g.scale[(i + ni) % g.scale.length]!), wave: g.wave };
  })),
];

const fmtBytes = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);
const fmtTime = (s: number) => `${Math.floor(Math.max(0, Math.floor(s)) / 60)}:${(Math.max(0, Math.floor(s)) % 60).toString().padStart(2, "0")}`;

function validateMediaQuality(file: File, img?: HTMLImageElement): string | null {
  const lower = file.name.toLowerCase();
  if (/screenshot|screen_shot|screen-shot|screencap|screen_record|screenrecord/.test(lower)) return `"${file.name}" blocked: screenshots are not allowed. Use real camera photos or videos.`;
  if (/-wa0|whatsapp image|whatsapp video|^fb_img_|tiktok|instagram|snapchat-/.test(lower)) return `"${file.name}" looks like a saved/reposted file from another app. Only real camera photos/videos allowed.`;
  if (!img) return null;
  const w = img.naturalWidth, h = img.naturalHeight;
  if (w < 480 || h < 480) return `"${file.name}" is too low quality (${w}x${h}). Use real full-resolution camera photos.`;
  const sW = 120, sH = Math.max(120, Math.round((h / w) * sW));
  const c = document.createElement("canvas"); c.width = sW; c.height = sH;
  const ctx = c.getContext("2d");
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, sW, sH);
  const d = ctx.getImageData(0, 0, sW, sH).data;
  const bandVar = (y0: number, y1: number) => {
    let sum = 0, sq = 0, n = 0;
    for (let y = y0; y < y1; y++) for (let x = 4; x < sW - 4; x++) {
      const i = (y * sW + x) * 4, l = 0.299 * d[i]! + 0.587 * d[i + 1]! + 0.114 * d[i + 2]!;
      sum += l; sq += l * l; n++;
    }
    return n ? sq / n - (sum / n) ** 2 : 999;
  };
  if (bandVar(0, sH) < 110) return `"${file.name}" blocked as a blank/solid junk image. Post real photos of your day.`;
  if (h / w >= 1.88 && (bandVar(0, Math.max(4, Math.round(sH * 0.035))) < 4 || bandVar(sH - Math.max(4, Math.round(sH * 0.04)), sH) < 4)) {
    return `"${file.name}" looks like a phone screenshot. Only real camera photos are allowed.`;
  }
  return null;
}

function probeMediaFile(file: File): Promise<{ kind: "video" | "photo"; url: string; durationSeconds: number }> {
  return new Promise((resolve, reject) => {
    const nameErr = validateMediaQuality(file);
    if (nameErr) return reject(new Error(nameErr));
    const url = URL.createObjectURL(file);
    if (file.type.startsWith("image/") || /\.(jpg|jpeg|png|webp)$/i.test(file.name)) {
      const img = new Image();
      img.onload = () => {
        const qErr = validateMediaQuality(file, img);
        if (qErr) { URL.revokeObjectURL(url); return reject(new Error(qErr)); }
        resolve({ kind: "photo", url, durationSeconds: 8 });
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`Could not load photo "${file.name}".`)); };
      img.src = url;
      return;
    }
    const v = document.createElement("video");
    v.preload = "metadata"; v.playsInline = true; v.muted = true;
    v.onloadedmetadata = () => {
      if (!Number.isFinite(v.duration) || v.duration <= 0) { URL.revokeObjectURL(url); return reject(new Error(`Invalid duration in "${file.name}".`)); }
      resolve({ kind: "video", url, durationSeconds: v.duration });
    };
    v.onerror = () => { URL.revokeObjectURL(url); reject(new Error(`Could not read video "${file.name}".`)); };
    v.src = url;
  });
}

function createAudioCtx(): AudioContext | null {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    return Ctx ? new Ctx() : null;
  } catch { return null; }
}

function startMusicLoop(ctx: AudioContext | null, dest: AudioNode | null, beatId: string): () => void {
  const beat = BUILT_IN_BEATS.find((b) => b.id === beatId);
  if (!ctx || !dest || !beat || beat.id === "none" || !beat.notes.length) return () => {};
  const gain = ctx.createGain(); gain.gain.value = 0.14; gain.connect(dest);
  let step = 0; const ms = Math.round((60 / beat.bpm) * 1000);
  const tick = () => {
    try {
      const now = ctx.currentTime, osc = ctx.createOscillator(), ng = ctx.createGain();
      osc.type = beat.wave; osc.frequency.setValueAtTime(beat.notes[step++ % beat.notes.length]!, now);
      ng.gain.setValueAtTime(0.001, now); ng.gain.exponentialRampToValueAtTime(0.35, now + 0.04); ng.gain.exponentialRampToValueAtTime(0.001, now + Math.max(0.25, ms / 1000 - 0.03));
      osc.connect(ng); ng.connect(gain); osc.start(now); osc.stop(now + Math.max(0.28, ms / 1000));
    } catch { /* ignore */ }
  };
  tick();
  const id = window.setInterval(tick, ms);
  return () => { window.clearInterval(id); try { gain.disconnect(); } catch { /* ignore */ } };
}

function drawFrame(ctx: CanvasRenderingContext2D, src: CanvasImageSource, sW: number, sH: number, W: number, H: number, idx: number, total: number, prog: number, caption?: string) {
  ctx.fillStyle = "#050811"; ctx.fillRect(0, 0, W, H);
  ctx.save(); ctx.globalAlpha = 0.35;
  const bg = Math.max(W / sW, H / sH) * 1.1;
  ctx.drawImage(src, (W - sW * bg) / 2, (H - sH * bg) / 2, sW * bg, sH * bg);
  ctx.restore();
  const mode = idx % 3, zoom = mode === 0 ? 1 + prog * 0.1 : mode === 1 ? 1.1 - prog * 0.1 : 1.08, panX = mode === 2 ? (prog - 0.5) * 28 : 0;
  const fit = Math.min(W / sW, H / sH) * zoom;
  ctx.drawImage(src, (W - sW * fit) / 2 + panX, (H - sH * fit) / 2, sW * fit, sH * fit);
  if (total > 1) {
    ctx.save();
    const segW = (W - 36 - 6 * (total - 1)) / total;
    for (let i = 0; i < total; i++) {
      const x = 18 + i * (segW + 6);
      ctx.fillStyle = "rgba(255,255,255,0.28)"; ctx.fillRect(x, 16, segW, 5);
      const f = i < idx ? 1 : i === idx ? Math.max(0, Math.min(1, prog)) : 0;
      if (f > 0) { ctx.fillStyle = "#FFFFFF"; ctx.fillRect(x, 16, segW * f, 5); }
    }
    ctx.fillStyle = "rgba(5,8,17,0.65)"; ctx.fillRect(W - 110, 30, 92, 26);
    ctx.fillStyle = "#FFFFFF"; ctx.font = "700 12px system-ui,sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(`Part ${idx + 1} of ${total}`, W - 64, 43);
    ctx.restore();
  }
  const text = caption?.trim();
  if (text) {
    ctx.save();
    const a = Math.min(1, prog * 5); ctx.globalAlpha = a; ctx.font = "800 32px system-ui,sans-serif"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    const tw = Math.min(W * 0.86, ctx.measureText(text).width), boxY = H * 0.77 + (1 - a) * 14;
    ctx.fillStyle = "rgba(5,8,17,0.85)"; ctx.fillRect(W / 2 - tw / 2 - 18, boxY - 24, tw + 36, 48);
    ctx.fillStyle = "#FBBF24"; ctx.fillRect(W / 2 - tw / 2 - 18, boxY - 24, 5, 48);
    ctx.fillStyle = "#FFFFFF"; ctx.fillText(text, W / 2, boxY, W * 0.84);
    ctx.restore();
  }
}

async function stitchSlides(slides: SlideItem[], beatId: string, voiceUrl: string | null, onProg: (p: number) => void) {
  const totalDur = slides.reduce((a, s) => a + s.durationSeconds, 0);
  if (slides.length === 1 && slides[0]!.kind === "video" && !slides[0]!.caption?.trim() && beatId === "none" && !voiceUrl && slides[0]!.file.size <= MAX_VIDEO_BYTES) {
    return { file: slides[0]!.file, duration: Math.max(1, Math.round(slides[0]!.durationSeconds)) };
  }
  if (typeof MediaRecorder === "undefined") throw new Error("Browser does not support stitching. Upload a single MP4 under 25 MB.");
  const W = 720, H = 1280, canvas = document.createElement("canvas"); canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  if (!ctx || typeof canvas.captureStream !== "function") throw new Error("Browser does not support canvas video recording.");
  const vBps = Math.max(600_000, Math.min(2_400_000, Math.floor((21.5 * 1048576 * 8) / Math.max(1, totalDur)) - 128_000));
  const stream = canvas.captureStream(30), aCtx = createAudioCtx();
  let aDest: MediaStreamAudioDestinationNode | null = null;
  if (aCtx) {
    try { if (aCtx.state === "suspended") await aCtx.resume(); aDest = aCtx.createMediaStreamDestination(); aDest.stream.getAudioTracks().forEach((t) => stream.addTrack(t)); } catch { aDest = null; }
  }
  const mime = ["video/mp4;codecs=avc1,mp4a.40.2", "video/mp4", "video/webm;codecs=vp9,opus", "video/webm"].find((m) => MediaRecorder.isTypeSupported(m)) ?? "";
  const rec = new MediaRecorder(stream, { ...(mime ? { mimeType: mime } : {}), videoBitsPerSecond: vBps, audioBitsPerSecond: 128_000 });
  const chunks: BlobPart[] = [];
  rec.ondataavailable = (e) => { if (e.data?.size > 0) chunks.push(e.data); };
  const done = new Promise<Blob>((res, rej) => { rec.onstop = () => res(new Blob(chunks, { type: mime || "video/mp4" })); rec.onerror = () => rej(new Error("Render failed.")); });
  rec.start(350);
  const stopMusic = startMusicLoop(aCtx, aDest, beatId);
  let vAudio: HTMLAudioElement | null = null;
  if (voiceUrl && aCtx && aDest) {
    try { vAudio = new Audio(voiceUrl); aCtx.createMediaElementSource(vAudio).connect(aDest); void vAudio.play().catch(() => {}); } catch { /* ignore */ }
  }
  let doneDur = 0;
  try {
    for (let i = 0; i < slides.length; i++) {
      const s = slides[i]!;
      if (s.kind === "photo") {
        const img = new Image(); img.src = s.url;
        await new Promise<void>((res, rej) => { img.onload = () => res(); img.onerror = () => rej(new Error(`Failed slide ${i + 1}`)); });
        const ms = s.durationSeconds * 1000;
        await new Promise<void>((res) => {
          const t0 = performance.now(); let raf = 0;
          const step = (now: number) => {
            const el = now - t0;
            if (el >= ms) { cancelAnimationFrame(raf); doneDur += s.durationSeconds; onProg(Math.min(99, Math.round((doneDur / totalDur) * 100))); return res(); }
            drawFrame(ctx, img, img.naturalWidth || 720, img.naturalHeight || 1280, W, H, i, slides.length, Math.min(1, el / ms), s.caption);
            onProg(Math.min(99, Math.round(((doneDur + el / 1000) / totalDur) * 100)));
            raf = requestAnimationFrame(step);
          };
          raf = requestAnimationFrame(step);
        });
      } else {
        const v = document.createElement("video"); v.src = s.url; v.playsInline = true; v.muted = true; v.preload = "auto";
        await new Promise<void>((res, rej) => { v.onloadedmetadata = () => res(); v.onerror = () => rej(new Error(`Failed clip ${i + 1}`)); });
        await new Promise<void>((res, rej) => {
          let raf = 0, fin = false;
          const end = () => { if (fin) return; fin = true; cancelAnimationFrame(raf); v.pause(); doneDur += s.durationSeconds; onProg(Math.min(99, Math.round((doneDur / totalDur) * 100))); res(); };
          const step = () => {
            if (fin) return;
            if (v.ended) return end();
            if (!v.paused) {
              drawFrame(ctx, v, v.videoWidth || 720, v.videoHeight || 1280, W, H, i, slides.length, v.duration > 0 ? Math.min(1, v.currentTime / v.duration) : 0.5, s.caption);
              onProg(Math.min(99, Math.round(((doneDur + v.currentTime) / totalDur) * 100)));
            }
            raf = requestAnimationFrame(step);
          };
          v.onended = end;
          void v.play().then(() => { raf = requestAnimationFrame(step); }).catch((e) => { cancelAnimationFrame(raf); rej(e); });
        });
      }
    }
  } finally {
    stopMusic(); vAudio?.pause(); if (rec.state !== "inactive") rec.stop();
  }
  const blob = await done;
  if (aCtx) void aCtx.close().catch(() => {});
  onProg(100);
  return { file: new File([blob], "stitchly-story.mp4", { type: "video/mp4" }), duration: Math.max(1, Math.round(totalDur)) };
}

async function callR2Fn(payload: Record<string, unknown>) {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  if (!token) throw new Error("Sign in to publish stories.");
  const res = await fetch(`${SUPABASE_BASE_URL}/functions/v1/get-r2-upload-url`, {
    method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => null);
  if (!res.ok || !body) throw new Error(body?.error || `Upload failed (${res.status}).`);
  return body;
}

function UploadPage() {
  const { user } = useLoopAuth();
  const [mode, setMode] = useState<UploadMode>("video");
  const [title, setTitle] = useState("");
  const [slides, setSlides] = useState<SlideItem[]>([]);
  const [activeHookId, setActiveHookId] = useState("day-in-life");
  const [selectedBeat, setSelectedBeat] = useState("beat-1");
  const [genreFilter, setGenreFilter] = useState("All");
  const [beatSearch, setBeatSearch] = useState("");
  const [playingBeat, setPlayingBeat] = useState<string | null>(null);
  const [voiceUrl, setVoiceUrl] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [uploadsToday, setUploadsToday] = useState(0);
  const [stage, setStage] = useState<UploadStage>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [publishedId, setPublishedId] = useState<string | null>(null);

  const videoRef = useRef<HTMLInputElement | null>(null);
  const stitchRef = useRef<HTMLInputElement | null>(null);
  const voiceRecRef = useRef<MediaRecorder | null>(null);
  const stopPrevRef = useRef<(() => void) | null>(null);
  const prevCtxRef = useRef<AudioContext | null>(null);

  const isBusy = stage !== "idle" && stage !== "done";

  const stopPreview = useCallback(() => {
    stopPrevRef.current?.(); stopPrevRef.current = null;
    if (prevCtxRef.current) { void prevCtxRef.current.close().catch(() => {}); prevCtxRef.current = null; }
    setPlayingBeat(null);
  }, []);

  useEffect(() => () => stopPreview(), [stopPreview]);

  async function togglePreview(beatId: string) {
    if (playingBeat === beatId) return stopPreview();
    stopPreview();
    if (beatId === "none") return;
    const ctx = createAudioCtx();
    if (!ctx) return;
    if (ctx.state === "suspended") await ctx.resume();
    prevCtxRef.current = ctx;
    stopPrevRef.current = startMusicLoop(ctx, ctx.destination, beatId);
    setPlayingBeat(beatId);
  }

  useEffect(() => {
    if (!user) return;
    const since = new Date(Date.now() - 86400000).toISOString();
    void supabase.from("videos").select("id", { count: "exact", head: true }).eq("creator_id", user.id).gte("created_at", since).then(({ count }) => setUploadsToday(count ?? 0));
  }, [user]);

  const clearAll = useCallback(() => {
    stopPreview();
    setSlides((prev) => { prev.forEach((s) => URL.revokeObjectURL(s.url)); return []; });
    if (voiceUrl) URL.revokeObjectURL(voiceUrl);
    setVoiceUrl(null); setConfirmed(false); setStage("idle"); setProgress(0); setError(null);
    if (videoRef.current) videoRef.current.value = "";
    if (stitchRef.current) stitchRef.current.value = "";
  }, [stopPreview, voiceUrl]);

  function applyTemplate(tpl: (typeof HOOK_TEMPLATES)[number]) {
    setActiveHookId(tpl.id);
    if (!title.trim()) setTitle(tpl.title);
    setSlides((prev) => prev.map((s, i) => ({ ...s, caption: tpl.hooks[i] ?? `Part ${i + 1}` })));
    toast.success(`Applied "${tpl.label}" hooks!`);
  }

  async function onSelectVideo(e: ChangeEvent<HTMLInputElement>) {
    setError(null); setPublishedId(null);
    const f = e.target.files?.[0];
    if (!f) return;
    if (!["video/mp4", "video/quicktime"].includes(f.type) && !/\.(mp4|mov)$/i.test(f.name)) return setError("Only MP4 or MOV files allowed.");
    try {
      const p = await probeMediaFile(f);
      setSlides((prev) => { prev.forEach((o) => URL.revokeObjectURL(o.url)); return [{ id: `${Date.now()}`, kind: "video", file: f, url: p.url, durationSeconds: p.durationSeconds }]; });
    } catch (err) { setError(err instanceof Error ? err.message : "Could not read video."); }
  }

  async function onAddStitchFiles(e: ChangeEvent<HTMLInputElement>) {
    setError(null); setPublishedId(null);
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    const rem = MAX_STITCH_SLIDES - slides.length;
    if (rem <= 0) return setError(`Max ${MAX_STITCH_SLIDES} slides per story.`);
    const tpl = HOOK_TEMPLATES.find((t) => t.id === activeHookId) ?? HOOK_TEMPLATES[0]!;
    const added: SlideItem[] = [];
    for (const f of files.slice(0, rem)) {
      if (!/\.(mp4|mov|jpg|jpeg|png|webp)$/i.test(f.name) && !f.type.startsWith("image/") && !f.type.startsWith("video/")) { setError(`"${f.name}" not supported.`); continue; }
      try {
        const p = await probeMediaFile(f);
        const idx = slides.length + added.length;
        added.push({ id: `${Date.now()}-${Math.random()}`, kind: p.kind, file: f, url: p.url, durationSeconds: p.durationSeconds, caption: tpl.hooks[idx] ?? `Part ${idx + 1}` });
      } catch (err) { const m = err instanceof Error ? err.message : "Blocked file."; setError(m); toast.error(m); }
    }
    if (added.length) setSlides((prev) => [...prev, ...added]);
    if (stitchRef.current) stitchRef.current.value = "";
  }

  async function toggleVoice() {
    stopPreview();
    if (recording) { voiceRecRef.current?.stop(); setRecording(false); return; }
    if (!navigator.mediaDevices?.getUserMedia) return toast.error("Voice recording not supported.");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const rec = new MediaRecorder(stream); const chunks: BlobPart[] = [];
      rec.ondataavailable = (e) => { if (e.data?.size > 0) chunks.push(e.data); };
      rec.onstop = () => { if (voiceUrl) URL.revokeObjectURL(voiceUrl); setVoiceUrl(URL.createObjectURL(new Blob(chunks, { type: "audio/webm" }))); stream.getTracks().forEach((t) => t.stop()); toast.success("Voiceover recorded!"); };
      voiceRecRef.current = rec; rec.start(); setRecording(true);
    } catch { toast.error("Allow microphone access to record."); }
  }

  const filteredBeats = useMemo(() => {
    const q = beatSearch.trim().toLowerCase();
    return BUILT_IN_BEATS.filter((b) => b.id === "none" || ((genreFilter === "All" || b.genre === genreFilter) && (!q || b.label.toLowerCase().includes(q) || b.genre.toLowerCase().includes(q))));
  }, [genreFilter, beatSearch]);

  const activeBeat = BUILT_IN_BEATS.find((b) => b.id === selectedBeat) ?? BUILT_IN_BEATS[0]!;
  const totalSec = Math.max(0, Math.round(slides.reduce((a, s) => a + s.durationSeconds, 0)));
  const isMonetized = totalSec >= MIN_VIDEO_DURATION_SECONDS;
  const pct = Math.min(100, Math.round((totalSec / MIN_VIDEO_DURATION_SECONDS) * 100));

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault(); stopPreview(); setError(null);
    if (!user) return setError("Sign in to publish.");
    if (!title.trim()) return setError("Give your story or video a title first.");
    if (!slides.length) return setError("Select real photos or a video first.");
    if (!confirmed) return setError("Tick the Real Camera Photos & No Screenshots / Copyright Music box.");
    if (uploadsToday >= MAX_UPLOADS_PER_24_HOURS) return setError(`Daily limit (${MAX_UPLOADS_PER_24_HOURS}) reached.`);

    let file: File, duration: number;
    if (mode === "stitch" || slides[0]!.file.size > MAX_VIDEO_BYTES) {
      setStage("stitching"); setProgress(0);
      try {
        const res = await stitchSlides(slides, mode === "stitch" ? selectedBeat : "none", mode === "stitch" ? voiceUrl : null, setProgress);
        file = res.file; duration = res.duration;
      } catch (err) { setStage("idle"); return setError(err instanceof Error ? err.message : "Stitch failed."); }
    } else { file = slides[0]!.file; duration = Math.max(1, Math.round(slides[0]!.durationSeconds)); }

    const fail = validateUpload(file.size, duration, uploadsToday);
    if (fail) { setStage("idle"); return setError(fail === "file-too-large" ? `File is ${fmtBytes(file.size)} (max 25 MB).` : "Invalid upload."); }

    try {
      setStage("preparing"); setProgress(20);
      const prep = await callR2Fn({ title: title.trim(), durationSeconds: Math.max(1, Math.round(duration)), fileSizeBytes: Math.round(file.size), mimeType: "video/mp4" });
      setStage("uploading"); setProgress(55);
      const put = await fetch(prep.uploadUrl as string, { method: "PUT", headers: { "Content-Type": "video/mp4" }, body: file });
      if (!put.ok) throw new Error(`Upload failed (${put.status}).`);
      setStage("finalizing"); setProgress(85);
      await callR2Fn({ action: "finalize", videoId: prep.videoId });
      setProgress(100); setStage("done"); setPublishedId(prep.videoId as string); setUploadsToday((p) => p + 1);
      toast.success("Published! Your story is live on Stitchly.");
    } catch (err) { setStage("idle"); setError(err instanceof Error ? err.message : "Publish failed."); }
  }

  return (
    <div className="mx-auto max-w-2xl px-4 py-6 pb-28 sm:py-8">
      <div className="mb-6 rounded-2xl border border-border/80 bg-gradient-to-br from-blue-600/15 via-sky-500/10 to-amber-500/10 p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/15 px-2.5 py-0.5 text-[11px] font-bold text-primary"><Sparkles className="size-3" /> Stitchly Creator Studio</span>
            <h1 className="mt-2 text-2xl font-black tracking-tight">Create &amp; Get Paid</h1>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground sm:text-sm">Upload a real video or stitch <strong>7–8 real camera photos (8s each = 1:00)</strong> with 1-tap story hooks &amp; 100 copyright-free beats.</p>
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="secondary" className="rounded-full px-3 py-1">{Math.max(0, MAX_UPLOADS_PER_24_HOURS - uploadsToday)}/{MAX_UPLOADS_PER_24_HOURS} left today</Badge>
            <Button asChild variant="outline" size="sm" className="rounded-full"><Link to="/dashboard">Earnings</Link></Button>
          </div>
        </div>
      </div>

      <div className="mb-6 grid grid-cols-2 gap-2 rounded-2xl border border-border bg-card p-1.5 shadow-sm">
        {(["video", "stitch"] as const).map((m) => (
          <button key={m} type="button" onClick={() => { if (m !== mode && !isBusy) { clearAll(); setMode(m); } }} disabled={isBusy}
            className={`flex items-center justify-center gap-2 rounded-xl px-3 py-3 text-xs font-extrabold transition-all sm:text-sm ${mode === m ? "bg-gradient-to-r from-blue-600 to-sky-500 text-white shadow-md" : "text-muted-foreground hover:text-foreground"}`}>
            {m === "video" ? <><Video className="size-4" /><span>Upload a Video</span></> : <><ImagePlus className="size-4" /><span>Stitch Photos Together</span></>}
          </button>
        ))}
      </div>

      {error && <Alert variant="destructive" className="mb-6 rounded-xl"><AlertCircle className="h-4 w-4" /><AlertTitle>Blocked or Invalid Media</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}

      {stage === "done" && publishedId ? (
        <div className="space-y-4 rounded-2xl border border-border bg-card p-6 text-center shadow-sm">
          <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-500" />
          <h2 className="text-xl font-bold">Your story is live on Stitchly!</h2>
          <p className="text-sm text-muted-foreground">{isMonetized ? "Your 1-minute+ story qualifies for 5s skippable ads!" : "Published as Standard under 1 minute."}</p>
          <div className="flex flex-wrap justify-center gap-3 pt-2">
            <Button asChild className="rounded-full"><Link to="/watch/$videoId" params={{ videoId: publishedId }} search={{ t: 0 }}>Watch your story</Link></Button>
            <Button variant="outline" className="rounded-full" onClick={() => { setTitle(""); clearAll(); setPublishedId(null); }}>Post another</Button>
          </div>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-6 rounded-2xl border border-border bg-card p-5 shadow-sm sm:p-6">
          {mode === "stitch" && (
            <div className="space-y-2 rounded-xl border border-border bg-muted/35 p-3.5">
              <Label className="flex items-center gap-1.5 text-xs font-bold"><Flame className="size-3.5 text-amber-500" /> 1-Tap Story Hook Templates (Keeps Viewers Watching All 60s)</Label>
              <div className="flex flex-wrap gap-1.5">
                {HOOK_TEMPLATES.map((tpl) => (
                  <button key={tpl.id} type="button" onClick={() => applyTemplate(tpl)} disabled={isBusy}
                    className={`rounded-full px-3 py-1.5 text-xs font-bold ${activeHookId === tpl.id ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground"}`}>
                    {tpl.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="story-title">{mode === "video" ? "Video title *" : "Stitched story title *"}</Label>
            <Input id="story-title" placeholder={mode === "video" ? "e.g. My full 1-minute campus story" : "e.g. A real day in my life in SA 🇿🇦"} value={title} onChange={(e) => setTitle(e.target.value)} disabled={isBusy} maxLength={120} className="rounded-xl" />
          </div>

          {mode === "video" ? (
            <div className="space-y-3">
              <Label htmlFor="single-video" className="flex items-center gap-1.5"><Video className="size-4 text-primary" /> Choose original camera video (MP4 or MOV) *</Label>
              <Input ref={videoRef} id="single-video" type="file" accept="video/mp4,video/quicktime,.mp4,.mov" onChange={(e) => void onSelectVideo(e)} disabled={isBusy} className="rounded-xl" />
              {slides[0] && (
                <div className="space-y-1.5 rounded-xl border border-border bg-muted/40 p-3.5 text-xs">
                  <p className="font-semibold">{slides[0].file.name} · {fmtBytes(slides[0].file.size)} · {fmtTime(totalSec)}</p>
                  <p className={`flex items-center gap-1.5 font-bold ${isMonetized ? "text-emerald-500" : "text-amber-500"}`}>
                    {isMonetized ? <><BadgeCheck className="size-4" /> 1-minute+ video — Eligible for 5s skippable ad payouts!</> : <><Info className="size-4" /> Under 1:00 ({fmtTime(totalSec)}) — Standard</>}
                  </p>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <Label className="flex items-center gap-1.5"><ImagePlus className="size-4 text-primary" /> Pick 7–8 real camera photos or clips *</Label>
                  <span className="text-xs font-semibold text-muted-foreground">Total: {fmtTime(totalSec)}</span>
                </div>
                <input ref={stitchRef} type="file" multiple accept="image/jpeg,image/png,image/webp,video/mp4,video/quicktime,.jpg,.jpeg,.png,.webp,.mp4,.mov" onChange={(e) => void onAddStitchFiles(e)} disabled={isBusy || slides.length >= MAX_STITCH_SLIDES} className="hidden" />
                <Button type="button" variant="outline" onClick={() => stitchRef.current?.click()} disabled={isBusy || slides.length >= MAX_STITCH_SLIDES} className="w-full justify-center gap-2 rounded-xl border-dashed py-6 text-sm">
                  <ImagePlus className="size-5 text-primary" /> {slides.length === 0 ? "Tap to select 7–8 real photos" : `Add more (${slides.length}/${MAX_STITCH_SLIDES})`}
                </Button>

                {slides.length > 0 && (
                  <div className="space-y-2 rounded-xl border border-border bg-muted/40 p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className={`flex items-center gap-1.5 font-bold ${isMonetized ? "text-emerald-500" : "text-amber-500"}`}>
                        {isMonetized ? <><BadgeCheck className="size-4" /> 1-minute goal reached ({fmtTime(totalSec)})!</> : <><Info className="size-4" /> Add {Math.max(0, MIN_VIDEO_DURATION_SECONDS - totalSec)}s more ({fmtTime(totalSec)} / 1:00)</>}
                      </span>
                      <span className="font-bold text-muted-foreground">{pct}%</span>
                    </div>
                    <Progress value={pct} />
                  </div>
                )}

                {slides.length > 0 && (
                  <div className="space-y-2 pt-1">
                    {slides.map((s, idx) => (
                      <div key={s.id} className="space-y-2 rounded-xl border border-border bg-background/80 p-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span className="grid size-6 shrink-0 place-items-center rounded-full bg-primary/15 font-bold text-primary">{idx + 1}</span>
                            {s.kind === "photo" ? <img src={s.url} alt="" className="size-10 shrink-0 rounded-md border border-border object-cover" /> : <div className="grid size-10 shrink-0 place-items-center rounded-md border border-border bg-muted"><Film className="size-4 text-primary" /></div>}
                            <div className="min-w-0"><p className="truncate font-semibold">{s.file.name}</p><p className="text-[11px] text-muted-foreground">{fmtTime(s.durationSeconds)}</p></div>
                          </div>
                          <div className="flex shrink-0 items-center gap-1">
                            {s.kind === "photo" && [6, 8, 10].map((sec) => (
                              <button key={sec} type="button" onClick={() => setSlides((p) => p.map((x) => (x.id === s.id ? { ...x, durationSeconds: sec } : x)))}
                                className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${s.durationSeconds === sec ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"}`}>{sec}s</button>
                            ))}
                            <Button type="button" size="icon" variant="ghost" disabled={isBusy || idx === 0} onClick={() => setSlides((p) => { const c = [...p]; [c[idx], c[idx - 1]] = [c[idx - 1]!, c[idx]!]; return c; })} className="size-7"><ArrowUp className="size-3.5" /></Button>
                            <Button type="button" size="icon" variant="ghost" disabled={isBusy || idx === slides.length - 1} onClick={() => setSlides((p) => { const c = [...p]; [c[idx], c[idx + 1]] = [c[idx + 1]!, c[idx]!]; return c; })} className="size-7"><ArrowDown className="size-3.5" /></Button>
                            <Button type="button" size="icon" variant="ghost" disabled={isBusy} onClick={() => setSlides((p) => { URL.revokeObjectURL(s.url); return p.filter((x) => x.id !== s.id); })} className="size-7 text-destructive"><Trash2 className="size-3.5" /></Button>
                          </div>
                        </div>
                        <Input placeholder={`Story hook on slide ${idx + 1}...`} value={s.caption ?? ""} onChange={(e) => setSlides((p) => p.map((x) => (x.id === s.id ? { ...x, caption: e.target.value } : x)))} disabled={isBusy} maxLength={70} className="h-8 text-xs" />
                      </div>
                    ))}
                    {slides.length < MAX_STITCH_SLIDES && !isBusy && (
                      <Button type="button" size="sm" variant="outline" onClick={() => stitchRef.current?.click()} className="gap-1.5 rounded-full text-xs"><Plus className="size-3.5" /> Add another real photo or clip</Button>
                    )}
                  </div>
                )}
              </div>

              {slides.length > 0 && (
                <div className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Label className="flex items-center gap-1.5 text-xs font-bold"><Music className="size-3.5 text-primary" /> 100 Copyright-Free Beats</Label>
                    <Badge variant="outline" className="text-[11px]">{activeBeat.label}</Badge>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {["All", "Mzansi Log Drum", "Afrobeats Bounce", "Lo-Fi Vlog", "Chill Keys", "Upbeat Story"].map((g) => (
                      <button key={g} type="button" onClick={() => setGenreFilter(g)} className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${genreFilter === g ? "bg-primary text-primary-foreground" : "bg-background text-muted-foreground"}`}>{g}</button>
                    ))}
                  </div>
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-2.5 top-2.5 size-3.5 text-muted-foreground" />
                    <Input placeholder="Search 100 copyright-free beats..." value={beatSearch} onChange={(e) => setBeatSearch(e.target.value)} className="h-8 pl-8 text-xs" />
                  </div>
                  <div className="max-h-44 space-y-1 overflow-y-auto rounded-lg border border-border bg-background/80 p-1.5">
                    {filteredBeats.map((b) => (
                      <div key={b.id} className={`flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-xs ${selectedBeat === b.id ? "bg-primary/15 font-bold" : "hover:bg-muted/70"}`}>
                        <button type="button" onClick={() => setSelectedBeat(b.id)} className="min-w-0 flex-1 text-left">
                          <p className="truncate">{b.label}</p>
                          {b.id !== "none" && <p className="text-[10px] font-normal text-muted-foreground">{b.genre} · {b.bpm} BPM · Copyright-Free</p>}
                        </button>
                        {b.id !== "none" && (
                          <Button type="button" size="icon" variant={playingBeat === b.id ? "default" : "ghost"} onClick={() => void togglePreview(b.id)} className="size-7 shrink-0 rounded-full">
                            {playingBeat === b.id ? <Square className="size-3 fill-current" /> : <Play className="size-3 fill-current" />}
                          </Button>
                        )}
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2.5">
                    <span className="flex items-center gap-1.5 text-xs text-muted-foreground"><Volume2 className="size-3.5 text-primary" /> {voiceUrl ? "Voiceover attached ✓" : "Or record your own voice:"}</span>
                    <div className="flex items-center gap-2">
                      <Button type="button" size="sm" variant={recording ? "destructive" : "secondary"} onClick={() => void toggleVoice()} disabled={isBusy} className="h-7 gap-1.5 rounded-full text-xs">
                        {recording ? <><Square className="size-3 fill-current" /> Stop</> : <><Mic className="size-3.5" /> {voiceUrl ? "Re-record" : "Record voice"}</>}
                      </Button>
                      {voiceUrl && !recording && <button type="button" onClick={() => { URL.revokeObjectURL(voiceUrl); setVoiceUrl(null); }} className="text-xs text-muted-foreground underline">Remove</button>}
                    </div>
                  </div>
                </div>
              )}
            </>
          )}

          <label htmlFor="orig-check" className="flex cursor-pointer items-start gap-3 rounded-xl border border-border bg-muted/30 p-3.5 text-xs leading-relaxed">
            <input id="orig-check" type="checkbox" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} disabled={isBusy} className="mt-0.5 size-4 shrink-0 accent-primary" />
            <span>
              <strong className="flex items-center gap-1 text-foreground"><ShieldCheck className="size-3.5 text-emerald-500" /> Real Camera Photos &amp; No Screenshots / Copyright Music *</strong>
              I confirm these are real, original photos/videos of myself or my day — <strong>no screenshots, memes, reposted clips, or copyrighted music</strong>.
            </span>
          </label>

          {isBusy && (
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>{stage === "stitching" ? "Stitching story slides..." : stage === "preparing" ? "Preparing upload..." : stage === "uploading" ? "Uploading to Stitchly..." : "Publishing..."}</span>
                <span>{progress}%</span>
              </div>
              <Progress value={progress} />
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={isBusy || !slides.length || recording} className="gap-2 rounded-full bg-gradient-to-r from-blue-600 to-sky-500 px-6 text-white">
              {mode === "stitch" ? <Film className="h-4 w-4" /> : <Upload className="h-4 w-4" />}
              {isBusy ? "Processing..." : mode === "stitch" ? `Stitch ${slides.length || ""} ${slides.length === 1 ? "slide" : "slides"} & Publish` : "Publish video"}
            </Button>
            {slides.length > 0 && !isBusy && <Button type="button" variant="ghost" onClick={clearAll} className="rounded-full">Clear</Button>}
          </div>

          <p className="flex items-start gap-2 text-xs text-muted-foreground"><Wallet className="mt-0.5 h-3.5 w-3.5 shrink-0" /><span>Stitched stories 1 minute (60s+) unlock the 5s skippable ad and earn 70% via SA bank EFT.</span></p>
        </form>
      )}
    </div>
  );
}
