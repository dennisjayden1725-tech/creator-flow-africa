import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { Check, Download, Heart, Link2, MessageCircle, Send, Share2, Trash2 } from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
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

type VideoComment = {
  id: string;
  video_id: string;
  user_id: string;
  username: string;
  body: string;
  created_at: string;
};

const QUICK_EMOJIS = ["😂", "❤️", "😭", "🔥", "😍", "👏", "🙌", "💯", "😮", "😢"];

function formatCount(value: number): string {
  return new Intl.NumberFormat("en-ZA", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function formatTimeAgo(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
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
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<VideoComment[]>([]);
  const [commentCount, setCommentCount] = useState(0);
  const [commentText, setCommentText] = useState("");
  const [loadingComments, setLoadingComments] = useState(false);
  const [postingComment, setPostingComment] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const likeBusyRef = useRef(false);
  const commentInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setCount(likeCount);
  }, [likeCount]);

  useEffect(() => {
    let active = true;
    void supabase
      .from("video_comments" as never)
      .select("id", { count: "exact", head: true })
      .eq("video_id", videoId)
      .then(({ count: c }) => {
        if (active) setCommentCount(c ?? 0);
      });
    return () => {
      active = false;
    };
  }, [videoId]);

  useEffect(() => {
    if (!commentsOpen) return;
    let active = true;
    setLoadingComments(true);
    void supabase
      .from("video_comments" as never)
      .select("*")
      .eq("video_id", videoId)
      .order("created_at", { ascending: false })
      .limit(50)
      .then(({ data }) => {
        if (!active) return;
        const list = (data as VideoComment[] | null) ?? [];
        setComments(list);
        setCommentCount(list.length);
        setLoadingComments(false);
      });
    return () => {
      active = false;
    };
  }, [commentsOpen, videoId]);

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

  function appendEmoji(emoji: string) {
    if (!user) {
      toast.error("Sign in to comment on videos.");
      return;
    }
    setCommentText((prev) => (prev.length + emoji.length <= 500 ? `${prev}${emoji}` : prev));
    commentInputRef.current?.focus();
  }

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed || postingComment) return;
    if (!user) {
      toast.error("Sign in to comment on videos.");
      return;
    }
    setPostingComment(true);
    const { data: profile } = await supabase
      .from("profiles")
      .select("username")
      .eq("id", user.id)
      .maybeSingle();

    const fallbackName = user.email ? user.email.split("@")[0] : "creator";
    const username = (profile?.username || fallbackName).replace(/^@+/, "");

    const { data, error } = await supabase
      .from("video_comments" as never)
      .insert({
        video_id: videoId,
        user_id: user.id,
        username,
        body: trimmed,
      } as never)
      .select("*")
      .single();

    setPostingComment(false);
    if (error || !data) {
      toast.error(error?.message || "Could not post comment. Try again.");
      return;
    }
    setComments((prev) => [data as VideoComment, ...prev]);
    setCommentCount((c) => c + 1);
    setCommentText("");
  }

  async function deleteComment(commentId: string) {
    const { error } = await supabase
      .from("video_comments" as never)
      .delete()
      .eq("id", commentId);
    if (error) {
      toast.error("Could not delete comment.");
      return;
    }
    setComments((prev) => prev.filter((item) => item.id !== commentId));
    setCommentCount((c) => Math.max(0, c - 1));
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
    const base = "https://wa.me";
    const query = encodeURIComponent(`${title} — ${shareUrl}`);
    window.open(`${base}?text=${query}`, "_blank", "noopener,noreferrer");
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

      <Popover open={commentsOpen} onOpenChange={setCommentsOpen}>
        <PopoverTrigger asChild>
          <Button
            size="icon"
            aria-label="Open comments"
            aria-expanded={commentsOpen}
            className={buttonClass}
          >
            <MessageCircle />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          side={layout === "overlay" ? "left" : "bottom"}
          align="end"
          className="w-80 p-3 sm:w-96"
          aria-label="Video comments"
        >
          <div className="mb-2 flex items-center justify-between border-b border-border pb-2">
            <p className="text-sm font-bold">Comments ({commentCount})</p>
          </div>

          <div className="max-h-56 space-y-3 overflow-y-auto pr-1">
            {loadingComments ? (
              <p className="py-6 text-center text-xs text-muted-foreground">Loading comments...</p>
            ) : comments.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No comments yet. Start the conversation!
              </p>
            ) : (
              comments.map((item) => (
                <div key={item.id} className="flex items-start justify-between gap-2 text-xs">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      @{item.username}{" "}
                      <span className="font-normal text-muted-foreground">
                        · {formatTimeAgo(item.created_at)}
                      </span>
                    </p>
                    <p className="mt-0.5 break-words text-foreground/90">{item.body}</p>
                  </div>
                  {user && user.id === item.user_id && (
                    <button
                      type="button"
                      onClick={() => void deleteComment(item.id)}
                      aria-label="Delete comment"
                      className="text-muted-foreground hover:text-destructive"
                    >
                      <Trash2 className="size-3.5" />
                    </button>
                  )}
                </div>
              ))
            )}
          </div>

          <div className="mt-3 border-t border-border pt-2">
            <div className="mb-2 flex items-center justify-between gap-1 overflow-x-auto pb-1">
              {QUICK_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => appendEmoji(emoji)}
                  aria-label={`Add ${emoji} emoji`}
                  className="rounded-md px-1.5 py-1 text-base transition-transform hover:scale-125 hover:bg-accent"
                >
                  {emoji}
                </button>
              ))}
            </div>

            <form onSubmit={submitComment} className="flex items-center gap-2">
              <Input
                ref={commentInputRef}
                placeholder={user ? "Add a comment..." : "Sign in to comment"}
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                disabled={!user || postingComment}
                maxLength={500}
                className="h-9 text-xs"
              />
              <Button
                type="submit"
                size="icon"
                disabled={!user || postingComment || !commentText.trim()}
                aria-label="Send comment"
                className="size-9 shrink-0"
              >
                <Send className="size-3.5" />
              </Button>
            </form>
          </div>
        </PopoverContent>
      </Popover>
      <span className={labelClass}>{formatCount(commentCount)}</span>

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
