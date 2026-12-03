import { useEffect, useMemo, useRef, useState } from "react";
import { Check, Download, Heart, Link2, Share2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { useLoopAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";

type VideoActionRailProps = {
  videoId: string;
  playbackUrl: string | null;
  title: string;
  likeCount: number;
  layout?: "overlay" | "inline";
};

function formatCount(value: number): string {
  return new Intl.NumberFormat("en-ZA", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

export function VideoActionRail({
  videoId,
  playbackUrl,
  title,
  likeCount,
  layout = "overlay",
}: VideoActionRailProps) {
  const { user } = useLoopAuth();
  const [liked, setLiked] = useState(false);
  const [count, setCount] = useState(likeCount);
  const [shareOpen, setShareOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const likeBusyRef = useRef(false);

  useEffect(() => {
    setCount(likeCount);
  }, [likeCount]);

  useEffect(() => {
    let active = true;
    if (!user) {
      setLiked(false);
      return;
    }
    void supabase
      .from("video_likes")
      .select("id")
      .eq("video_id", videoId)
      .eq("user_id", user.id)
      .maybeSingle()
      .then(({ data }) => {
        if (active) setLiked(Boolean(data));
      });
    return () => {
      active = false;
    };
  }, [user, videoId]);

  const shareUrl = useMemo(
    () => `${window.location.origin}/watch/${videoId}`,
    [videoId],
  );

  async function toggleLike() {
    if (likeBusyRef.current) return;
    if (!user) {
      toast.error("Sign in to like videos.");
      return;
    }
    likeBusyRef.current = true;
    const nextLiked = !liked;
    setLiked(nextLiked);
    setCount((c) => Math.max(0, c + (nextLiked ? 1 : -1)));
    const { error } = nextLiked
      ? await supabase.from("video_likes").insert({ video_id: videoId })
      : await supabase.from("video_likes").delete().eq("video_id", videoId).eq("user_id", user.id);
    if (error) {
      setLiked(!nextLiked);
      setCount((c) => Math.max(0, c + (nextLiked ? -1 : 1)));
      toast.error("Could not save your like. Try again.");
    }
    likeBusyRef.current = false;
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success("Link copied");
    } catch {
      toast.error(shareUrl);
    }
  }

  async function shareToWhatsApp() {
    window.open(
      `https://wa.me/?text=${encodeURIComponent(`${title} — ${shareUrl}`)}`,
      "_blank",
      "noopener,noreferrer",
    );
  }

  async function nativeShare() {
    if (typeof navigator.share !== "function") {
      toast.error("Sharing is not supported on this device. Copy the link instead.");
      return;
    }
    try {
      await navigator.share({ title, url: shareUrl });
    } catch {
      /* user dismissed the share sheet */
    }
  }

  async function downloadVideo() {
    if (!playbackUrl) {
      toast.error("This video has no downloadable file yet.");
      return;
    }
    setDownloading(true);
    try {
      const response = await fetch(playbackUrl);
      if (!response.ok) throw new Error();
      const blob = await response.blob();
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      anchor.download = `${title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "loop-video"}.mp4`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
      toast.success("Video downloading…");
    } catch {
      toast.error("The video could not be downloaded. Try again.");
      window.open(playbackUrl, "_blank", "noopener,noreferrer");
    } finally {
      setDownloading(false);
    }
  }

  const buttonClass =
    layout === "overlay"
      ? "size-11 rounded-full border border-border bg-background/85 text-foreground backdrop-blur hover:bg-background"
      : "size-11 rounded-full border border-border bg-card text-foreground hover:bg-accent";
  const labelClass = "text-[11px] text-muted-foreground";

  return (
    <div className="flex flex-col items-center gap-1">
      <Button
        size="icon"
        aria-label={liked ? "Unlike video" : "Like video"}
        aria-pressed={liked}
        className={`${buttonClass} ${liked ? "text-red-500" : ""}`}
        onClick={() => void toggleLike()}
      >
        <Heart className={liked ? "fill-current" : ""} />
      </Button>
      <span className={labelClass}>{formatCount(count)}</span>

      <Popover open={shareOpen} onOpenChange={setShareOpen}>
        <PopoverTrigger asChild>
          <Button size="icon" aria-label="Share video" aria-expanded={shareOpen} className={buttonClass}>
            <Share2 />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          side={layout === "overlay" ? "left" : "bottom"}
          align="end"
          className="w-56 p-2"
          role="menu"
          aria-label="Share options"
        >
          <div className="grid gap-1">
            <Button
              variant="ghost"
              className="w-full justify-start gap-3"
              role="menuitem"
              onClick={() => {
                setShareOpen(false);
                void copyLink();
              }}
            >
              <Link2 className="size-4" /> Copy Link
            </Button>
            <Button
              variant="ghost"
              className="w-full justify-start gap-3"
              role="menuitem"
              onClick={() => {
                setShareOpen(false);
                void shareToWhatsApp();
              }}
            >
              <svg viewBox="0 0 24 24" className="size-4 fill-current" aria-hidden="true">
                <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38a9.9 9.9 0 0 0 4.79 1.22h.01c5.46 0 9.9-4.45 9.9-9.91 0-2.65-1.03-5.14-2.9-7.01A9.83 9.83 0 0 0 12.04 2Zm0 18.15h-.01a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.23 8.25-8.23 2.2 0 4.27.86 5.82 2.42a8.18 8.18 0 0 1 2.41 5.83c0 4.54-3.7 8.22-8.23 8.22Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.24-.64.8-.78.97-.15.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.24-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.15.16-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.24-.86.84-.86 2.05 0 1.21.89 2.38 1.01 2.54.12.17 1.73 2.64 4.2 3.7.59.26 1.04.41 1.4.52.59.19 1.13.16 1.55.1.47-.07 1.47-.6 1.68-1.18.21-.58.21-1.08.15-1.18-.06-.11-.23-.17-.48-.29Z" />
              </svg>
              Share to WhatsApp
            </Button>
            {typeof navigator.share === "function" && (
              <Button
                variant="ghost"
                className="w-full justify-start gap-3"
                role="menuitem"
                onClick={() => {
                  setShareOpen(false);
                  void nativeShare();
                }}
              >
                <Check className="size-4" />
                More options…
              </Button>
            )}
          </div>
        </PopoverContent>
      </Popover>
      <span className={labelClass}>Share</span>

      <Button
        size="icon"
        aria-label="Download video"
        disabled={downloading || !playbackUrl}
        className={buttonClass}
        onClick={() => void downloadVideo()}
      >
        <Download />
      </Button>
      <span className={labelClass}>Download</span>
    </div>
  );
}
