import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import {
  Bell,
  CheckCheck,
  Compass,
  Heart,
  LogIn,
  LogOut,
  MessageCircle,
  Moon,
  Play,
  Search,
  Sparkles,
  Sun,
  Upload,
  UserRound,
  Wallet,
  X,
} from "lucide-react";
import { toast } from "sonner";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useLoopAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";

type LoopShellProps = {
  children: React.ReactNode;
};

type SearchVideoHit = {
  id: string;
  title: string;
  creator_username: string;
  view_count: number;
};

type LoopNotification = {
  id: string;
  recipient_id: string;
  actor_username: string;
  type: "like" | "comment" | "reply" | "reaction";
  video_id: string;
  video_title: string;
  snippet: string | null;
  is_read: boolean;
  created_at: string;
};

const THEME_STORAGE_KEY = "stitchly-theme-mode";

function formatTimeAgo(iso: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 1000));
  if (diffSec < 60) return "just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  return `${Math.floor(diffHr / 24)}d ago`;
}

function StitchlyLogoMark({ className = "size-12" }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" className={className} aria-label="Stitchly logo">
      <defs>
        <linearGradient id="frameGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#3B82F6" />
          <stop offset="50%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#0EA5E9" />
        </linearGradient>
        <linearGradient id="threadGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="50%" stopColor="#FBBF24" />
          <stop offset="100%" stopColor="#F97316" />
        </linearGradient>
        <radialGradient id="bgGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#1E3A8A" stopOpacity="0.9" />
          <stop offset="100%" stopColor="#050811" stopOpacity="1" />
        </radialGradient>
      </defs>

      <rect width="512" height="512" rx="124" fill="url(#bgGlow)" />
      <rect
        x="10"
        y="10"
        width="492"
        height="492"
        rx="116"
        fill="none"
        stroke="url(#frameGrad)"
        strokeWidth="16"
        strokeOpacity="0.5"
      />

      <rect
        x="82"
        y="112"
        width="164"
        height="288"
        rx="28"
        fill="#0B132B"
        stroke="url(#frameGrad)"
        strokeWidth="22"
      />
      <rect
        x="266"
        y="112"
        width="164"
        height="288"
        rx="28"
        fill="#0B132B"
        stroke="url(#frameGrad)"
        strokeWidth="22"
      />

      <polygon points="142,216 142,296 206,256" fill="#38BDF8" fillOpacity="0.85" />

      <circle cx="348" cy="256" r="32" fill="none" stroke="#38BDF8" strokeWidth="14" strokeOpacity="0.85" />
      <circle cx="348" cy="256" r="10" fill="#FBBF24" />

      {[156, 206, 256, 306, 356].map((y) => (
        <g key={y}>
          <circle cx="218" cy={y} r="8" fill="#050811" stroke="#FBBF24" strokeWidth="4" />
          <circle cx="294" cy={y} r="8" fill="#050811" stroke="#FBBF24" strokeWidth="4" />
          <line
            x1="218"
            y1={y}
            x2="294"
            y2={y}
            stroke="url(#threadGrad)"
            strokeWidth="13"
            strokeLinecap="round"
          />
        </g>
      ))}
    </svg>
  );
}

function CreatorSearchBar() {
  const navigate = useNavigate();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [results, setResults] = useState<SearchVideoHit[]>([]);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  useEffect(() => {
    const cleaned = query.trim().replace(/^@+/, "");
    if (!cleaned) {
      setResults([]);
      setSearching(false);
      return;
    }

    let active = true;
    setSearching(true);
    const timer = window.setTimeout(() => {
      void supabase
        .from("videos")
        .select("id, title, creator_username, view_count")
        .eq("status", "published")
        .or(`creator_username.ilike.%${cleaned}%,title.ilike.%${cleaned}%`)
        .order("view_count", { ascending: false })
        .limit(12)
        .then(({ data }) => {
          if (!active) return;
          setResults((data as SearchVideoHit[] | null) ?? []);
          setSearching(false);
        });
    }, 220);

    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [query]);

  const matchingCreators = Array.from(
    results.reduce((map, item) => {
      if (!map.has(item.creator_username)) {
        map.set(item.creator_username, item);
      }
      return map;
    }, new Map<string, SearchVideoHit>()).values(),
  ).slice(0, 4);

  function goToVideo(videoId: string) {
    setOpen(false);
    void navigate({ to: "/watch/$videoId", params: { videoId }, search: { t: 0 } });
  }

  return (
    <div ref={containerRef} className="relative mx-1 flex-1 max-w-md sm:mx-4">
      <div className="relative flex items-center">
        <Search className="pointer-events-none absolute left-3 size-4 text-muted-foreground" />
        <Input
          type="search"
          value={query}
          onFocus={() => setOpen(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            setOpen(true);
          }}
          placeholder="Search @creator or story..."
          aria-label="Search creators or stories"
          className="h-9 rounded-full border-border/80 bg-muted/60 pl-9 pr-8 text-xs shadow-inner sm:text-sm"
        />
        {query && (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              setResults([]);
            }}
            aria-label="Clear search"
            className="absolute right-2.5 text-muted-foreground hover:text-foreground"
          >
            <X className="size-3.5" />
          </button>
        )}
      </div>

      {open && query.trim().length > 0 && (
        <div className="absolute left-0 right-0 top-11 z-50 overflow-hidden rounded-2xl border border-border bg-popover p-2 text-popover-foreground shadow-2xl">
          {searching ? (
            <p className="py-5 text-center text-xs text-muted-foreground">Searching creators...</p>
          ) : results.length === 0 ? (
            <p className="py-5 text-center text-xs text-muted-foreground">
              No creators or stories found for &ldquo;{query.trim()}&rdquo;
            </p>
          ) : (
            <div className="max-h-80 space-y-3 overflow-y-auto">
              {matchingCreators.length > 0 && (
                <div>
                  <p className="px-2 pb-1 text-[11px] font-bold uppercase text-muted-foreground">Storytellers</p>
                  <div className="grid gap-1">
                    {matchingCreators.map((creator) => (
                      <button
                        key={creator.creator_username}
                        type="button"
                        onClick={() => goToVideo(creator.id)}
                        className="flex w-full items-center gap-2.5 rounded-xl px-2 py-1.5 text-left hover:bg-accent"
                      >
                        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-extrabold text-primary">
                          {creator.creator_username.slice(0, 1).toUpperCase()}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold">@{creator.creator_username}</p>
                          <p className="truncate text-[11px] text-muted-foreground">Latest: {creator.title}</p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <p className="px-2 pb-1 text-[11px] font-bold uppercase text-muted-foreground">Stories</p>
                <div className="grid gap-1">
                  {results.slice(0, 5).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => goToVideo(item.id)}
                      className="flex w-full items-center justify-between gap-2 rounded-xl px-2 py-1.5 text-left hover:bg-accent"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold">{item.title}</p>
                        <p className="truncate text-[11px] text-muted-foreground">@{item.creator_username}</p>
                      </div>
                      <Play className="size-3.5 shrink-0 text-primary" />
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function NotificationBell() {
  const { user } = useLoopAuth();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<LoopNotification[]>([]);
  const [loading, setLoading] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  useEffect(() => {
    if (!user) {
      setItems([]);
      return;
    }
    let active = true;

    async function loadNotifications() {
      try {
        const { data, error } = await supabase
          .from("notifications" as never)
          .select("*")
          .eq("recipient_id", user!.id)
          .order("created_at", { ascending: false })
          .limit(30);
        if (active && !error && data) {
          setItems(data as LoopNotification[]);
        }
      } catch {
        /* ignore if table not yet created */
      } finally {
        if (active) setLoading(false);
      }
    }

    setLoading(true);
    void loadNotifications();

    const interval = window.setInterval(() => {
      void loadNotifications();
    }, 20000);

    return () => {
      active = false;
      window.clearInterval(interval);
    };
  }, [user]);

  if (!user) return null;

  const unreadCount = items.filter((n) => !n.is_read).length;

  async function markAllRead() {
    if (unreadCount === 0) return;
    setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
    await supabase
      .from("notifications" as never)
      .update({ is_read: true } as never)
      .eq("recipient_id", user!.id)
      .eq("is_read", false);
  }

  async function handleNotificationClick(item: LoopNotification) {
    setOpen(false);
    if (!item.is_read) {
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, is_read: true } : n)));
      void supabase
        .from("notifications" as never)
        .update({ is_read: true } as never)
        .eq("id", item.id);
    }
    void navigate({ to: "/watch/$videoId", params: { videoId: item.video_id }, search: { t: 0 } });
  }

  return (
    <div ref={containerRef} className="relative shrink-0">
      <Button
        type="button"
        size="icon"
        variant="ghost"
        aria-label="Notifications"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
        className="relative size-9 rounded-full border border-border/60 bg-muted/40"
      >
        <Bell className="size-4" />
        {unreadCount > 0 && (
          <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-red-500 px-1 text-[10px] font-bold text-white">
            {unreadCount > 9 ? "9+" : unreadCount}
          </span>
        )}
      </Button>

      {open && (
        <div className="absolute right-0 top-11 z-50 w-80 overflow-hidden rounded-2xl border border-border bg-popover p-2 text-popover-foreground shadow-2xl sm:w-96">
          <div className="flex items-center justify-between border-b border-border px-2 pb-2 pt-1">
            <p className="text-sm font-bold">Notifications</p>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllRead()}
                className="inline-flex items-center gap-1 text-xs font-semibold text-primary hover:underline"
              >
                <CheckCheck className="size-3.5" /> Mark all read
              </button>
            )}
          </div>

          <div className="mt-1 max-h-80 space-y-1 overflow-y-auto">
            {loading && items.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">Loading notifications...</p>
            ) : items.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">
                No notifications yet. When viewers like or comment on your stories, they appear here!
              </p>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void handleNotificationClick(item)}
                  className={`flex w-full items-start gap-2.5 rounded-xl p-2 text-left text-xs transition-colors hover:bg-accent ${
                    !item.is_read ? "bg-primary/10" : ""
                  }`}
                >
                  <span className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-full bg-muted">
                    {item.type === "like" ? (
                      <Heart className="size-3.5 fill-red-500 text-red-500" />
                    ) : (
                      <MessageCircle className="size-3.5 text-primary" />
                    )}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="leading-snug">
                      <strong className="font-bold">@{item.actor_username}</strong>{" "}
                      {item.type === "like" && (
                        <span>
                          liked your story <strong className="font-semibold">{item.video_title}</strong>
                        </span>
                      )}
                      {item.type === "comment" && (
                        <span>
                          commented on <strong className="font-semibold">{item.video_title}</strong>
                        </span>
                      )}
                      {item.type === "reply" && <span>replied to your comment</span>}
                      {item.type === "reaction" && <span>reacted to your comment</span>}
                    </p>
                    {item.snippet && (
                      <p className="mt-0.5 truncate text-[11px] text-muted-foreground">
                        &ldquo;{item.snippet}&rdquo;
                      </p>
                    )}
                    <p className="mt-0.5 text-[10px] text-muted-foreground">{formatTimeAgo(item.created_at)}</p>
                  </div>
                  {!item.is_read && <span className="mt-2 size-2 shrink-0 rounded-full bg-primary" />}
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function LoopShell({ children }: LoopShellProps) {
  const { user } = useLoopAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [isDark, setIsDark] = useState(true);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      const shouldBeDark = saved ? saved === "dark" : true;
      setIsDark(shouldBeDark);
      document.documentElement.classList.toggle("dark", shouldBeDark);
    } catch {
      document.documentElement.classList.add("dark");
    }
  }, []);

  function toggleTheme() {
    const nextDark = !isDark;
    setIsDark(nextDark);
    document.documentElement.classList.toggle("dark", nextDark);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, nextDark ? "dark" : "light");
    } catch {
      /* ignore */
    }
  }

  async function signOut() {
    await supabase.auth.signOut();
    toast.success("Signed out of Stitchly.");
    void navigate({ to: "/" });
  }

  function handleLogoClick(event: React.MouseEvent<HTMLAnchorElement>) {
    event.preventDefault();
    if (location.pathname === "/") {
      const feedScroller = document.querySelector(".snap-y");
      if (feedScroller) {
        feedScroller.scrollTo({ top: 0, behavior: "smooth" });
      }
      window.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      void navigate({ to: "/" });
    }
  }

  const navigation = [
    { to: "/" as const, label: "For you", icon: Compass },
    { to: "/upload" as const, label: "Stitch & Post", icon: Upload },
    { to: "/dashboard" as const, label: "Studio", icon: Wallet },
  ];

  return (
    <div className="min-h-screen bg-background text-foreground selection:bg-primary/25">
      <div className="fixed inset-x-0 top-0 z-50 h-0.5 bg-gradient-to-r from-blue-600 via-sky-400 to-amber-400" />

      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-border/80 bg-card/75 px-5 py-6 backdrop-blur-xl lg:flex">
        <Link
          to="/"
          onClick={handleLogoClick}
          className="group flex items-center gap-3.5 rounded-2xl px-2 py-1.5 transition-transform hover:scale-[1.02]"
        >
          <StitchlyLogoMark className="size-12 shrink-0 rounded-2xl shadow-lg shadow-blue-500/25 ring-2 ring-blue-500/30" />
          <span>
            <span className="block bg-gradient-to-r from-blue-500 via-sky-400 to-amber-400 bg-clip-text text-3xl font-black leading-none tracking-tight text-transparent">
              Stitchly
            </span>
            <span className="mt-1.5 block text-xs font-semibold text-muted-foreground">
              Stitch stories. Get paid.
            </span>
          </span>
        </Link>

        <nav aria-label="Main navigation" className="mt-10 grid gap-2">
          {navigation.map(({ to, label, icon: Icon }) =>
            to === "/upload" ? (
              <Button
                key={to}
                asChild
                className="justify-start gap-3 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 px-3.5 py-5 text-base font-bold text-white shadow-md shadow-blue-500/20 hover:from-blue-700 hover:to-sky-600"
              >
                <Link to={to} activeProps={{ className: "ring-2 ring-blue-300/60" }}>
                  <Icon className="size-5" />
                  {label}
                </Link>
              </Button>
            ) : (
              <Button
                key={to}
                asChild
                variant="ghost"
                className="justify-start gap-3 rounded-xl px-3.5 py-5 text-base font-semibold"
              >
                <Link to={to} activeProps={{ className: "bg-accent text-foreground font-bold" }}>
                  <Icon className="size-5" />
                  {label}
                </Link>
              </Button>
            ),
          )}
        </nav>

        <div className="mt-6 rounded-2xl border border-border/80 bg-muted/40 p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-muted-foreground">
              {isDark ? "Dark mode" : "Normal light mode"}
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={toggleTheme}
              aria-label={isDark ? "Switch to normal light mode" : "Switch to dark mode"}
              className="h-8 gap-1.5 rounded-full px-3 text-xs font-bold"
            >
              {isDark ? <Sun className="size-3.5 text-amber-400" /> : <Moon className="size-3.5 text-blue-500" />}
              {isDark ? "Normal" : "Dark"}
            </Button>
          </div>
        </div>

        <div className="mt-auto border-t border-border/80 pt-5">
          {user ? (
            <div className="space-y-3">
              <div className="flex items-center gap-2.5 rounded-xl bg-muted/40 px-3 py-2">
                <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/15 text-primary">
                  <UserRound className="size-4" />
                </span>
                <span className="min-w-0 flex-1 truncate text-xs font-medium text-muted-foreground">
                  {user.email || user.phone || "Storyteller"}
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                onClick={() => void signOut()}
                className="w-full gap-2 rounded-xl text-xs font-bold"
              >
                <LogOut className="size-3.5" /> Log out
              </Button>
            </div>
          ) : (
            <Button asChild className="w-full gap-2 rounded-xl font-bold">
              <Link to="/login">
                <LogIn className="size-4" /> Sign in / Join Stitchly
              </Link>
            </Button>
          )}
        </div>
      </aside>

      <div className="min-h-screen lg:pl-64">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-1.5 border-b border-border/80 bg-background/85 px-2.5 backdrop-blur-xl sm:gap-2 sm:px-7">
          <Link to="/" onClick={handleLogoClick} className="flex shrink-0 items-center gap-2 lg:hidden">
            <StitchlyLogoMark className="size-9 shrink-0 rounded-xl shadow-md shadow-blue-500/25 ring-1 ring-blue-500/30" />
            <span className="hidden bg-gradient-to-r from-blue-500 via-sky-400 to-amber-400 bg-clip-text text-xl font-black tracking-tight text-transparent sm:inline">
              Stitchly
            </span>
          </Link>

          <CreatorSearchBar />

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <div className="hidden items-center gap-1.5 rounded-full border border-border/70 bg-muted/40 px-3 py-1 text-xs text-muted-foreground xl:flex">
              <Sparkles className="size-3.5 text-amber-400" />
              <span>1m+ original stories unlock 5s skippable ads</span>
            </div>

            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={toggleTheme}
              aria-label={isDark ? "Switch to normal light mode" : "Switch to dark mode"}
              title={isDark ? "Switch to normal light mode" : "Switch to dark mode"}
              className="size-9 rounded-full border border-border/60 bg-muted/40"
            >
              {isDark ? <Sun className="size-4 text-amber-400" /> : <Moon className="size-4 text-blue-600" />}
            </Button>

            <NotificationBell />

            {user ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => void signOut()}
                aria-label="Log out"
                className="h-9 gap-1.5 rounded-full px-2.5 text-xs font-bold lg:hidden"
              >
                <LogOut className="size-3.5" />
                <span className="hidden xs:inline sm:inline">Log out</span>
              </Button>
            ) : (
              <Button
                asChild
                size="sm"
                className="h-9 gap-1.5 rounded-full bg-gradient-to-r from-blue-600 to-sky-500 px-3 text-xs font-bold text-white lg:hidden"
              >
                <Link to="/login">
                  <LogIn className="size-3.5" />
                  <span>Sign in</span>
                </Link>
              </Button>
            )}
          </div>
        </header>

        {children}

        <footer className="border-t border-border/80 px-4 py-6 text-center text-xs text-muted-foreground sm:px-7">
          <p className="font-medium">Stitchly · Original stories only · Stitch your stories &amp; get paid.</p>
          <p className="mt-1">
            <Link to="/terms" className="underline-offset-4 hover:underline">
              Terms
            </Link>{" "}
            ·{" "}
            <Link to="/privacy" className="underline-offset-4 hover:underline">
              Privacy
            </Link>
          </p>
        </footer>

        <nav
          aria-label="Mobile navigation"
          className="mobile-safe-bottom fixed inset-x-0 bottom-0 z-40 grid grid-cols-4 gap-1 border-t border-border/80 bg-background/90 px-2 pt-1.5 backdrop-blur-xl lg:hidden"
        >
          {navigation.map(({ to, label, icon: Icon }) =>
            to === "/upload" ? (
              <Button
                key={to}
                asChild
                size="sm"
                className="h-12 flex-col gap-1 rounded-xl bg-gradient-to-r from-blue-600 to-sky-500 text-[11px] font-bold text-white shadow-sm"
              >
                <Link to={to}>
                  <Icon className="size-4" />
                  {label}
                </Link>
              </Button>
            ) : (
              <Button
                key={to}
                asChild
                variant="ghost"
                size="sm"
                className="h-12 flex-col gap-1 rounded-xl text-[11px] font-semibold"
              >
                <Link to={to} activeProps={{ className: "bg-accent text-primary font-bold" }}>
                  <Icon className="size-4" />
                  {label}
                </Link>
              </Button>
            ),
          )}

          {user ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => void signOut()}
              className="h-12 flex-col gap-1 rounded-xl text-[11px] font-semibold text-muted-foreground hover:text-destructive"
            >
              <LogOut className="size-4" />
              Log out
            </Button>
          ) : (
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="h-12 flex-col gap-1 rounded-xl text-[11px] font-bold text-primary"
            >
              <Link to="/login">
                <LogIn className="size-4" />
                Sign in
              </Link>
            </Button>
          )}
        </nav>
      </div>
    </div>
  );
}
