import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import {
  Check,
  CornerDownRight,
  Download,
  Heart,
  Link2,
  MessageCircle,
  Send,
  Share2,
  SmilePlus,
  Trash2,
  X,
} from "lucide-react";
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
  creatorUsername?: string;
  likeCount: number;
  layout?: "overlay" | "inline";
};

type VideoComment = {
  id: string;
  video_id: string;
  user_id: string;
  username: string;
  body: string;
  parent_id?: string | null;
  created_at: string;
};

type CommentReaction = {
  id: string;
  comment_id: string;
  user_id: string;
  emoji: string;
};

const QUICK_EMOJIS = ["😂", "❤️", "😭", "🔥", "😍", "👏", "🙌", "💯", "😮", "😢"];
const REACTION_EMOJIS = ["❤️", "😂", "😭", "🔥", "😮"];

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

function drawBurnedWatermark(ctx: CanvasRenderingContext2D, width: number, height: number, username: string) {
  const scale = Math.max(0.8, Math.min(1.6, width / 540));
  const padX = Math.round(16 * scale);
  const padY = Math.round(16 * scale);
  const boxW = Math.round(188 * scale);
  const boxH = Math.round(52 * scale);
  const r = Math.round(12 * scale);

  ctx.save();
  ctx.fillStyle = "rgba(5, 8, 17, 0.74)";
  ctx.beginPath();
  ctx.roundRect(padX, padY, boxW, boxH, r);
  ctx.fill();

  ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
  ctx.lineWidth = Math.max(1, 1.5 * scale);
  ctx.stroke();

  const iconSize = Math.round(32 * scale);
  const iconX = padX + Math.round(10 * scale);
  const iconY = padY + Math.round((boxH - iconSize) / 2);

  ctx.fillStyle = "#050811";
  ctx.beginPath();
  ctx.roundRect(iconX, iconY, iconSize, iconSize, Math.round(8 * scale));
  ctx.fill();

  const grad = ctx.createLinearGradient(iconX, iconY, iconX + iconSize, iconY + iconSize);
  grad.addColorStop(0, "#3B82F6");
  grad.addColorStop(0.5, "#38BDF8");
  grad.addColorStop(1, "#FBBF24");

  ctx.strokeStyle = grad;
  ctx.lineWidth = Math.max(2, 3 * scale);
  ctx.strokeRect(iconX + 6 * scale, iconY + 8 * scale, 11 * scale, 16 * scale);
  ctx.strokeRect(iconX + 15 * scale, iconY + 8 * scale, 11 * scale, 16 * scale);

  const textX = iconX + iconSize + Math.round(9 * scale);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = `900 ${Math.round(15 * scale)}px system-ui, -apple-system, sans-serif`;
  ctx.textBaseline = "top";
  ctx.fillText("Stitchly", textX, padY + Math.round(9 * scale));

  ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
  ctx.font = `600 ${Math.round(11 * scale)}px system-ui, -apple-system, sans-serif`;
  const handle = `@${username || "storyteller"}`;
  ctx.fillText(handle.slice(0, 18), textX, padY + Math.round(28 * scale));
  ctx.restore();
}

async function renderWatermarkedVideo(playbackUrl: string, username: string): Promise<Blob> {
  const response = await fetch(playbackUrl);
  if (!response.ok) throw new Error("Could not fetch video.");
  const sourceBlob = await response.blob();
  const objectUrl = URL.createObjectURL(sourceBlob);

  const video = document.createElement("video");
  video.src = objectUrl;
  video.playsInline = true;
  video.muted = false;
  video.crossOrigin = "anonymous";

  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve();
    video.onerror = () => reject(new Error("Could not read video stream."));
  });

  const width = video.videoWidth || 720;
  const height = video.videoHeight || 1280;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    URL.revokeObjectURL(objectUrl);
    return sourceBlob;
  }

  const stream = canvas.captureStream(30);
  let audioCtx: AudioContext | null = null;
  try {
    audioCtx = new AudioContext();
    const srcNode = audioCtx.createMediaElementSource(video);
    const destNode = audioCtx.createMediaStreamDestination();
    srcNode.connect(destNode);
    for (const track of destNode.stream.getAudioTracks()) {
      stream.addTrack(track);
    }
  } catch {
    /* video has no audio track */
  }

  const mimeCandidates = [
    "video/mp4;codecs=avc1,mp4a.40.2",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) ?? "";

  const recorder = new MediaRecorder(stream, {
    ...(mimeType ? { mimeType } : {}),
    videoBitsPerSecond: 2_200_000,
    audioBitsPerSecond: 128_000,
  });

  const chunks: BlobPart[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) chunks.push(e.data);
  };

  let rafId = 0;
  const renderLoop = () => {
    if (!video.paused && !video.ended) {
      ctx.drawImage(video, 0, 0, width, height);
      drawBurnedWatermark(ctx, width, height, username);
    }
    rafId = requestAnimationFrame(renderLoop);
  };

  const resultBlob = await new Promise<Blob>((resolve, reject) => {
    recorder.onstop = () => {
      cancelAnimationFrame(rafId);
      resolve(new Blob(chunks, { type: mimeType || "video/mp4" }));
    };
    recorder.onerror = () => {
      cancelAnimationFrame(rafId);
      reject(new Error("Could not burn watermark."));
    };
    video.onended = () => {
      if (recorder.state !== "inactive") recorder.stop();
    };

    recorder.start(400);
    void video
      .play()
      .then(() => {
        rafId = requestAnimationFrame(renderLoop);
      })
      .catch((err) => {
        cancelAnimationFrame(rafId);
        reject(err);
      });
  });

  URL.revokeObjectURL(objectUrl);
  if (audioCtx) {
    void audioCtx.close().catch(() => {});
  }
  return resultBlob;
}

export function VideoActionRail({
  videoId,
  playbackUrl,
  title,
  creatorUsername = "storyteller",
  likeCount,
  layout = "overlay",
}: VideoActionRailProps) {
  const { user } = useLoopAuth();
  const [liked, setLiked] = useState(false);
  const [count, setCount] = useState(likeCount);
  const [commentsOpen, setCommentsOpen] = useState(false);
  const [comments, setComments] = useState<VideoComment[]>([]);
  const [reactions, setReactions] = useState<CommentReaction[]>([]);
  const [openPickerForId, setOpenPickerForId] = useState<string | null>(null);
  const [commentCount, setCommentCount] = useState(0);
  const [commentText, setCommentText] = useState("");
  const [replyingTo, setReplyingTo] = useState<{ parentId: string; username: string } | null>(null);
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

    async function fetchThread() {
      try {
        const { data, error } = await supabase
          .from("video_comments" as never)
          .select("*")
          .eq("video_id", videoId)
          .order("created_at", { ascending: true })
          .limit(100);

        if (!active) return;
        if (error) {
          setComments([]);
          return;
        }

        const list = (data as VideoComment[] | null) ?? [];
        setComments(list);
        setCommentCount(list.length);

        if (list.length > 0) {
          const ids = list.map((c) => c.id);
          const { data: reactionRows, error: reactError } = await supabase
            .from("comment_reactions" as never)
            .select("*")
            .in("comment_id", ids);
          if (active && !reactError) {
            setReactions((reactionRows as CommentReaction[] | null) ?? []);
          }
        } else {
          setReactions([]);
        }
      } catch {
        /* ignore if reaction table not created yet */
      } finally {
        if (active) setLoadingComments(false);
      }
    }

    void fetchThread();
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

  const { topLevelComments, repliesByParent } = useMemo(() => {
    const top: VideoComment[] = [];
    const byParent = new Map<string, VideoComment[]>();
    for (const item of comments) {
      if (!item.parent_id) {
        top.push(item);
      } else {
        const list = byParent.get(item.parent_id) ?? [];
        list.push(item);
        byParent.set(item.parent_id, list);
      }
    }
    top.reverse();
    return { topLevelComments: top, repliesByParent: byParent };
  }, [comments]);

  async function toggleLike() {
    if (likeBusyRef.current) return;
    if (!user) {
      toast.error("Sign in to like stories.");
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

  async function toggleCommentReaction(commentId: string, emoji: string) {
    if (!user) {
      toast.error("Sign in to react to comments.");
      return;
    }
    setOpenPickerForId(null);
    const existing = reactions.find(
      (r) => r.comment_id === commentId && r.user_id === user.id && r.emoji === emoji,
    );

    if (existing) {
      setReactions((prev) => prev.filter((r) => r.id !== existing.id));
      const { error } = await supabase
        .from("comment_reactions" as never)
        .delete()
        .eq("id", existing.id);
      if (error) {
        setReactions((prev) => [...prev, existing]);
      }
    } else {
      const optimisticId = `temp-${Date.now()}-${Math.random()}`;
      const optimistic: CommentReaction = {
        id: optimisticId,
        comment_id: commentId,
        user_id: user.id,
        emoji,
      };
      setReactions((prev) => [...prev, optimistic]);
      const { data, error } = await supabase
        .from("comment_reactions" as never)
        .insert({
          comment_id: commentId,
          user_id: user.id,
          emoji,
        } as never)
        .select("*")
        .single();
      if (error || !data) {
        setReactions((prev) => prev.filter((r) => r.id !== optimisticId));
      } else {
        setReactions((prev) =>
          prev.map((r) => (r.id === optimisticId ? (data as CommentReaction) : r)),
        );
      }
    }
  }

  function appendEmoji(emoji: string) {
    if (!user) {
      toast.error("Sign in to comment on stories.");
      return;
    }
    setCommentText((prev) => (prev.length + emoji.length <= 500 ? `${prev}${emoji}` : prev));
    commentInputRef.current?.focus();
  }

  function startReply(parentCommentId: string, targetUsername: string) {
    if (!user) {
      toast.error("Sign in to reply to comments.");
      return;
    }
    setReplyingTo({ parentId: parentCommentId, username: targetUsername });
    setCommentText((prev) => (prev.trim() ? prev : `@${targetUsername} `));
    setTimeout(() => commentInputRef.current?.focus(), 0);
  }

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const trimmed = commentText.trim();
    if (!trimmed || postingComment) return;
    if (!user) {
      toast.error("Sign in to comment on stories.");
      return;
    }
    setPostingComment(true);
    const { data: profile } = await supabase
      .from("profiles")
      .select("username")
      .eq("id", user.id)
      .maybeSingle();

    const fallbackName = user.email ? user.email.split("@")[0] : "storyteller";
    const username = (profile?.username || fallbackName).replace(/^@+/, "");

    const payload: Record<string, unknown> = {
      video_id: videoId,
      user_id: user.id,
      username,
      body: trimmed,
    };
    if (replyingTo) {
      payload.parent_id = replyingTo.parentId;
    }

    const { data, error } = await supabase
      .from("video_comments" as never)
      .insert(payload as never)
      .select("*")
      .single();

    setPostingComment(false);
    if (error || !data) {
      toast.error(error?.message || "Could not post comment. Try again.");
      return;
    }
    setComments((prev) => [...prev, data as VideoComment]);
    setCommentCount((c) => c + 1);
    setCommentText("");
    setReplyingTo(null);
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
    setComments((prev) => {
      const next = prev.filter((item) => item.id !== commentId && item.parent_id !== commentId);
      setCommentCount(next.length);
      return next;
    });
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success("Story link copied");
    } catch {
      toast.error(shareUrl);
    }
  }

  function shareToFacebook() {
    const quote = encodeURIComponent(
      `Check out "${title}" on Stitchly — where I actually get paid for my daily stories 👇`,
    );
    const encodedUrl = encodeURIComponent(shareUrl);
    window.open(
      `https://facebook.com{encodedUrl}&quote=${quote}`,
      "_blank",
      "noopener,noreferrer",
    );
  }

  function shareToWhatsApp() {
    const query = encodeURIComponent(
      `Check out "${title}" by @${creatorUsername} on Stitchly (where creators get paid for daily stories) 👇 ${shareUrl}`,
    );
    window.open(`https://wa.me{query}`, "_blank", "noopener,noreferrer");
  }

  async function nativeShare() {
    if (typeof navigator.share !== "function") {
      toast.error("Sharing is not supported on this device. Copy the link instead.");
      return;
    }
    try {
      await navigator.share({
        title: `${title} · @${creatorUsername} on Stitchly`,
        text: "Check out my full story on Stitchly where I get paid for my stories 👇",
        url: shareUrl,
      });
    } catch {
      /* user dismissed the share sheet */
    }
  }

  async function downloadVideo() {
    if (!playbackUrl) {
      toast.error("This story has no downloadable file yet.");
      return;
    }
    setDownloading(true);
    toast.info(`Burning Stitchly & @${creatorUsername} watermark onto story...`);
    try {
      const blob = await renderWatermarkedVideo(playbackUrl, creatorUsername);
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = objectUrl;
      const safeTitle = title.replace(/[^a-z0-9]+/gi, "-").toLowerCase() || "stitchly-story";
      anchor.download = `${safeTitle}-stitchly-${creatorUsername}.mp4`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(objectUrl);
      toast.success("Watermarked story downloaded!");
    } catch {
      toast.error("Could not download watermarked story. Try again.");
    } finally {
      setDownloading(false);
    }
  }

  function renderReactionBar(commentId: string, parentForReply: string, targetUsername: string) {
    const commentReacts = reactions.filter((r) => r.comment_id === commentId);
    const heartReacts = commentReacts.filter((r) => r.emoji === "❤️");
    const heartByMe = Boolean(user && heartReacts.some((r) => r.user_id === user.id));

    const emojiMap = new Map<string, { count: number; byMe: boolean }>();
    for (const r of commentReacts) {
      if (r.emoji === "❤️") continue;
      const entry = emojiMap.get(r.emoji) ?? { count: 0, byMe: false };
      entry.count += 1;
      if (user && r.user_id === user.id) entry.byMe = true;
      emojiMap.set(r.emoji, entry);
    }

    return (
      <div className="mt-1.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void toggleCommentReaction(commentId, "❤️")}
          className={`inline-flex items-center gap-1 text-[11px] font-semibold transition-colors ${
            heartByMe ? "text-red-500" : "text-muted-foreground hover:text-red-500"
          }`}
          aria-label="Like comment"
        >
          <Heart className={`size-3 ${heartByMe ? "fill-current" : ""}`} />
          {heartReacts.length > 0 && <span>{heartReacts.length}</span>}
        </button>

        {Array.from(emojiMap.entries()).map(([emoji, info]) => (
          <button
            key={emoji}
            type="button"
            onClick={() => void toggleCommentReaction(commentId, emoji)}
            className={`inline-flex items-center gap-1 rounded-full border px-1.5 py-0.5 text-[11px] transition-colors ${
              info.byMe
                ? "border-primary/50 bg-primary/15 text-foreground"
                : "border-border bg-muted/50 text-muted-foreground hover:bg-muted"
            }`}
          >
            <span>{emoji}</span>
            <span>{info.count}</span>
          </button>
        ))}

        <div className="relative">
          <button
            type="button"
            onClick={() => setOpenPickerForId((prev) => (prev === commentId ? null : commentId))}
            aria-label="React with emoji"
            className="inline-flex items-center text-muted-foreground hover:text-foreground"
          >
            <SmilePlus className="size-3.5" />
          </button>
          {openPickerForId === commentId && (
            <div className="absolute bottom-6 left-0 z-30 flex items-center gap-1 rounded-full border border-border bg-popover px-2 py-1 shadow-lg">
              {REACTION_EMOJIS.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  onClick={() => void toggleCommentReaction(commentId, emoji)}
                  className="rounded-full p-1 text-sm transition-transform hover:scale-125"
                >
                  {emoji}
                </button>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={() => startReply(parentForReply, targetUsername)}
          className="inline-flex items-center gap-1 text-[11px] font-semibold text-muted-foreground hover:text-primary"
        >
          <CornerDownRight className="size-3" /> Reply
        </button>
      </div>
    );
  }

  const buttonClass =
    layout === "overlay"
      ? "size-11 rounded-full border border-border bg-background/85 text-foreground backdrop-blur hover:bg-background"
      : "size-11 rounded-full border border-border bg-card text-foreground hover:bg-accent";
  const labelClass = "text-[11px] text-muted-foreground";

  const commentDrawerInner = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between border-b border-border px-4 py-3 sm:px-3 sm:pb-2 sm:pt-1">
        <p className="text-sm font-bold">Comments ({commentCount})</p>
        <button
          type="button"
          onClick={() => setCommentsOpen(false)}
          aria-label="Close comments"
          className="rounded-full p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <X className="size-4" />
        </button>
      </div>

      <div className="flex-1 space-y-3.5 overflow-y-auto px-4 py-3 sm:max-h-64 sm:px-3">
        {loadingComments ? (
          <p className="py-6 text-center text-xs text-muted-foreground">Loading comments...</p>
        ) : topLevelComments.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">
            No comments yet. Start the conversation!
          </p>
        ) : (
          topLevelComments.map((item) => {
            const replies = repliesByParent.get(item.id) ?? [];
            return (
              <div key={item.id} className="space-y-2 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="font-semibold">
                      @{item.username}{" "}
                      {item.username === creatorUsername && (
                        <span className="ml-1 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                          Storyteller
                        </span>
                      )}
                      <span className="ml-1 font-normal text-muted-foreground">
                        · {formatTimeAgo(item.created_at)}
                      </span>
                    </p>
                    <p className="mt-0.5 break-words text-foreground/90">{item.body}</p>
                    {renderReactionBar(item.id, item.id, item.username)}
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

                {replies.length > 0 && (
                  <div className="ml-4 space-y-2 border-l-2 border-border pl-3">
                    {replies.map((reply) => (
                      <div key={reply.id} className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold">
                            @{reply.username}{" "}
                            {reply.username === creatorUsername && (
                              <span className="ml-1 rounded bg-primary/15 px-1.5 py-0.5 text-[10px] font-bold text-primary">
                                Storyteller
                              </span>
                            )}
                            <span className="ml-1 font-normal text-muted-foreground">
                              · {formatTimeAgo(reply.created_at)}
                            </span>
                          </p>
                          <p className="mt-0.5 break-words text-foreground/90">{reply.body}</p>
                          {renderReactionBar(reply.id, item.id, reply.username)}
                        </div>
                        {user && user.id === reply.user_id && (
                          <button
                            type="button"
                            onClick={() => void deleteComment(reply.id)}
                            aria-label="Delete reply"
                            className="text-muted-foreground hover:text-destructive"
                          >
                            <Trash2 className="size-3.5" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      <div className="mobile-safe-bottom border-t border-border bg-background px-4 pb-3 pt-2 sm:bg-transparent sm:px-3 sm:pb-1">
        {replyingTo && (
          <div className="mb-1.5 flex items-center justify-between rounded-md bg-muted px-2 py-1 text-[11px]">
            <span className="truncate text-muted-foreground">
              Replying to <strong className="text-foreground">@{replyingTo.username}</strong>
            </span>
            <button
              type="button"
              onClick={() => {
                setReplyingTo(null);
                setCommentText("");
              }}
              aria-label="Cancel reply"
              className="text-muted-foreground hover:text-foreground"
            >
              <X className="size-3.5" />
            </button>
          </div>
        )}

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
            placeholder={
              !user
                ? "Sign in to comment"
                : replyingTo
                  ? `Reply to @${replyingTo.username}...`
                  : "Add a comment..."
            }
            value={commentText}
            onChange={(e) => setCommentText(e.target.value)}
            disabled={!user || postingComment}
            maxLength={500}
            className="h-10 text-sm sm:h-9 sm:text-xs"
          />
          <Button
            type="submit"
            size="icon"
            disabled={!user || postingComment || !commentText.trim()}
            aria-label="Send comment"
            className="size-10 shrink-0 sm:size-9"
          >
            <Send className="size-4 sm:size-3.5" />
          </Button>
        </form>
      </div>
    </div>
  );

  return (
    <div className="flex flex-col items-center gap-1">
      <Button
        size="icon"
        aria-label={liked ? "Unlike story" : "Like story"}
        aria-pressed={liked}
        className={`${buttonClass} ${liked ? "text-red-500" : ""}`}
        onClick={() => void toggleLike()}
      >
        <Heart className={liked ? "fill-current" : ""} />
      </Button>
      <span className={labelClass}>{formatCount(count)}</span>

      <Button
        size="icon"
        aria-label="Open comments"
        aria-expanded={commentsOpen}
        className={buttonClass}
        onClick={() => setCommentsOpen((prev) => !prev)}
      >
        <MessageCircle />
      </Button>
      <span className={labelClass}>{formatCount(commentCount)}</span>

      {/* Responsive Comments: Bottom Sheet on Mobile (never covers top video), Floating Drawer on Desktop */}
      {commentsOpen && (
        <>
          <div
            onClick={() => setCommentsOpen(false)}
            className="fixed inset-0 z-50 bg-black/45 sm:bg-transparent"
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label="Story comments"
            className="fixed inset-x-0 bottom-0 z-50 flex h-[56svh] max-h-[30rem] flex-col rounded-t-2xl border-t border-border bg-background text-foreground shadow-2xl sm:inset-auto sm:bottom-20 sm:right-20 sm:h-auto sm:max-h-[32rem] sm:w-96 sm:rounded-xl sm:border sm:bg-popover sm:p-2 sm:text-popover-foreground"
          >
            <div className="mx-auto mt-2 h-1 w-10 rounded-full bg-muted sm:hidden" />
            {commentDrawerInner}
          </div>
        </>
      )}

      <Popover open={shareOpen} onOpenChange={setShareOpen}>
        <PopoverTrigger asChild>
          <Button size="icon" aria-label="Share story" aria-expanded={shareOpen} className={buttonClass}>
            <Share2 />
          </Button>
        </PopoverTrigger>
        <PopoverContent
          side={layout === "overlay" ? "left" : "bottom"}
          align="end"
          className="w-60 p-2"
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
                shareToFacebook();
              }}
            >
              <svg viewBox="0 0 24 24" className="size-4 fill-blue-500" aria-hidden="true">
                <path d="M22 12c0-5.52-4.48-10-10-10S2 6.48 2 12c0 4.84 3.44 8.87 8 9.8V15H8v-3h2V9.5C10 7.57 11.57 6 13.5 6H16v3h-2c-.55 0-1 .45-1 1v2h3v3h-3v6.95c5.05-.5 9-4.76 9-9.95Z" />
              </svg>
              Share to Facebook
            </Button>
            <Button
              variant="ghost"
              className="w-full justify-start gap-3"
              role="menuitem"
              onClick={() => {
                setShareOpen(false);
                shareToWhatsApp();
              }}
            >
              <svg viewBox="0 0 24 24" className="size-4 fill-emerald-500" aria-hidden="true">
                <path d="M12.04 2C6.58 2 2.13 6.45 2.13 11.91c0 1.75.46 3.45 1.32 4.95L2 22l5.25-1.38a9.9 9.9 0 0 0 4.79 1.22h.01c5.46 0 9.9-4.45 9.9-9.91 0-2.65-1.03-5.14-2.9-7.01A9.83 9.83 0 0 0 12.04 2Zm0 18.15h-.01a8.2 8.2 0 0 1-4.19-1.15l-.3-.18-3.12.82.83-3.04-.2-.31a8.2 8.2 0 0 1-1.26-4.38c0-4.54 3.7-8.23 8.25-8.23 2.2 0 4.27.86 5.82 2.42a8.18 8.18 0 0 1 2.41 5.83c0 4.54-3.7 8.22-8.23 8.22Zm4.52-6.16c-.25-.12-1.47-.72-1.69-.81-.23-.08-.39-.12-.56.13-.16.24-.64.8-.78.97-.15.17-.29.19-.54.06-.25-.12-1.05-.39-1.99-1.23-.74-.66-1.23-1.47-1.38-1.72-.14-.24-.02-.38.11-.5.11-.11.25-.29.37-.43.12-.15.16-.25.25-.41.08-.17.04-.31-.02-.43-.06-.12-.56-1.34-.76-1.84-.2-.48-.41-.42-.56-.43h-.48c-.17 0-.43.06-.66.31-.22.24-.86.84-.86 2.05 0 1.21.89 2.38 1.01 2.54.12.17 1.73 2.64 4.2 3.7.59.26 1.04.41 1.4.52.59.19 1.13.16 1.55.1.47-.07 1.47-.6 1.68-1.18.21-.58.21-1.08.15-1.18-.06-.11-.23-.17-.48-.29Z" />
              </svg>
              Share to WhatsApp
            </Button>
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
        aria-label="Download story"
        disabled={downloading || !playbackUrl}
        className={buttonClass}
        onClick={() => void downloadVideo()}
      >
        <Download />
      </Button>
      <span className={labelClass}>{downloading ? "Saving..." : "Download"}</span>
    </div>
  );
}
