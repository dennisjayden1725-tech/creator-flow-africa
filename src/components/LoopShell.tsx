import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import { Clapperboard, Compass, LogOut, Play, Search, Upload, UserRound, Wallet, X } from "lucide-react";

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

function LoopLogoMark({ className = "size-12" }: { className?: string }) {
  return (
    <svg viewBox="0 0 512 512" className={className} aria-label="Loop logo">
      <defs>
        <linearGradient id="loopGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#3B82F6" />
          <stop offset="50%" stopColor="#38BDF8" />
          <stop offset="100%" stopColor="#FBBF24" />
        </linearGradient>
        <linearGradient id="playGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#FDE047" />
          <stop offset="100%" stopColor="#F97316" />
        </linearGradient>
        <radialGradient id="bgGlow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#1E3A8A" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#050811" stopOpacity="1" />
        </radialGradient>
      </defs>
      <rect width="512" height="512" rx="116" fill="url(#bgGlow)" />
      <rect
        x="10"
        y="10"
        width="492"
        height="492"
        rx="108"
        fill="none"
        stroke="url(#loopGrad)"
        strokeWidth="18"
        strokeOpacity="0.45"
      />
      <path
        d="M164 176c-54 0-92 36-92 80s38 80 92 80c42 0 72-26 92-58 20 32 50 58 92 58 54 0 92-36 92-80s-38-80-92-80c-42 0-72 26-92 58-20-32-50-58-92-58z"
        fill="none"
        stroke="url(#loopGrad)"
        strokeWidth="48"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <polygon points="232,208 232,304 316,256" fill="url(#playGrad)" />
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
    <div ref={containerRef} className="relative mx-2 flex-1 max-w-md sm:mx-4">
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
          placeholder="Search @creator or video..."
          aria-label="Search creators or videos"
          className="h-9 rounded-full bg-muted/60 pl-9 pr-8 text-xs sm:text-sm"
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
        <div className="absolute left-0 right-0 top-11 z-50 overflow-hidden rounded-xl border border-border bg-popover p-2 text-popover-foreground shadow-xl">
          {searching ? (
            <p className="py-5 text-center text-xs text-muted-foreground">Searching creators...</p>
          ) : results.length === 0 ? (
            <p className="py-5 text-center text-xs text-muted-foreground">
              No creators or videos found for &ldquo;{query.trim()}&rdquo;
            </p>
          ) : (
            <div className="max-h-80 space-y-3 overflow-y-auto">
              {matchingCreators.length > 0 && (
                <div>
                  <p className="px-2 pb-1 text-[11px] font-bold uppercase text-muted-foreground">Creators</p>
                  <div className="grid gap-1">
                    {matchingCreators.map((creator) => (
                      <button
                        key={creator.creator_username}
                        type="button"
                        onClick={() => goToVideo(creator.id)}
                        className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-accent"
                      >
                        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-primary/15 text-xs font-extrabold text-primary">
                          {creator.creator_username.slice(0, 1).toUpperCase()}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold">@{creator.creator_username}</p>
                          <p className="truncate text-[11px] text-muted-foreground">
                            Latest: {creator.title}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <p className="px-2 pb-1 text-[11px] font-bold uppercase text-muted-foreground">Videos</p>
                <div className="grid gap-1">
                  {results.slice(0, 5).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => goToVideo(item.id)}
                      className="flex w-full items-center justify-between gap-2 rounded-lg px-2 py-1.5 text-left hover:bg-accent"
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

export function LoopShell({ children }: LoopShellProps) {
  const { user } = useLoopAuth();
  const navigate = useNavigate();
  const location = useLocation();

  async function signOut() {
    await supabase.auth.signOut();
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
    { to: "/upload" as const, label: "Upload", icon: Upload },
    { to: "/dashboard" as const, label: "Creator studio", icon: Wallet },
  ];

  return (
    <div className="min-h-screen bg-background text-foreground">
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 flex-col border-r border-border bg-background px-5 py-6 lg:flex">
        <Link
          to="/"
          onClick={handleLogoClick}
          className="group flex items-center gap-3.5 rounded-xl px-2 py-1.5 transition-transform hover:scale-[1.02]"
        >
          <LoopLogoMark className="size-12 shrink-0 rounded-2xl shadow-lg shadow-blue-500/25 ring-2 ring-blue-500/30" />
          <span>
            <span className="block bg-gradient-to-r from-blue-400 via-sky-300 to-amber-400 bg-clip-text text-3xl font-black tracking-tight text-transparent leading-none">
              Loop
            </span>
            <span className="mt-1.5 block text-xs font-semibold text-muted-foreground">
              Create. Upload. Get paid.
            </span>
          </span>
        </Link>

        <nav aria-label="Main navigation" className="mt-12 grid gap-2">
          {navigation.map(({ to, label, icon: Icon }) =>
            to === "/upload" ? (
              <Button
                key={to}
                asChild
                className="justify-start gap-3 bg-blue-600 px-3 text-base text-white hover:bg-blue-700"
              >
                <Link to={to} activeProps={{ className: "bg-blue-700 text-white" }}>
                  <Icon className="size-5" />
                  {label}
                </Link>
              </Button>
            ) : (
              <Button key={to} asChild variant="ghost" className="justify-start gap-3 px-3 text-base">
                <Link to={to} activeProps={{ className: "bg-accent text-foreground" }}>
                  <Icon className="size-5" />
                  {label}
                </Link>
              </Button>
            ),
          )}
        </nav>

        <div className="mt-auto border-t border-border pt-5">
          {user ? (
            <div className="flex items-center gap-3">
              <span className="grid size-9 place-items-center rounded-full bg-secondary text-secondary-foreground">
                <UserRound className="size-4" />
              </span>
              <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{user.email}</span>
              <Button size="icon" variant="ghost" title="Sign out" aria-label="Sign out" onClick={signOut}>
                <LogOut />
              </Button>
            </div>
          ) : (
            <Button asChild className="w-full">
              <Link to="/login">Join Loop</Link>
            </Button>
          )}
        </div>
      </aside>

      <div className="min-h-screen lg:pl-64">
        <header className="sticky top-0 z-30 flex h-16 items-center justify-between gap-2 border-b border-border bg-background/95 px-3 backdrop-blur-md sm:px-7">
          <Link to="/" onClick={handleLogoClick} className="flex shrink-0 items-center gap-2 lg:hidden">
            <LoopLogoMark className="size-9 shrink-0 rounded-xl shadow-md shadow-blue-500/25 ring-1 ring-blue-500/30" />
            <span className="hidden bg-gradient-to-r from-blue-400 via-sky-300 to-amber-400 bg-clip-text text-xl font-black tracking-tight text-transparent xs:inline sm:inline">
              Loop
            </span>
          </Link>

          <CreatorSearchBar />

          <div className="hidden items-center gap-2 text-xs text-muted-foreground xl:flex">
            <Clapperboard className="size-4 text-primary" />
            <span>Made for the next generation of African creators</span>
          </div>

          {user ? (
            <Button asChild size="sm" variant="outline" className="shrink-0 lg:hidden">
              <Link to="/dashboard"><Wallet className="size-4" /> Studio</Link>
            </Button>
          ) : (
            <Button asChild size="sm" variant="outline" className="shrink-0 lg:hidden">
              <Link to="/login">Sign in</Link>
            </Button>
          )}
        </header>

        {children}

        <footer className="border-t border-border px-4 py-6 text-center text-xs text-muted-foreground sm:px-7">
          <p>Loop Media · Create. Upload. Get paid.</p>
          <p className="mt-1">
            <Link to="/terms" className="underline-offset-4 hover:underline">Terms</Link> ·{" "}
            <Link to="/privacy" className="underline-offset-4 hover:underline">Privacy</Link>
          </p>
        </footer>

        <nav aria-label="Mobile navigation" className="mobile-safe-bottom fixed inset-x-0 bottom-0 z-50 grid grid-cols-3 border-t border-border bg-background/95 px-2 pt-2 backdrop-blur-md lg:hidden">
          {navigation.map(({ to, label, icon: Icon }) =>
            to === "/upload" ? (
              <Button
                key={to}
                asChild
                size="sm"
                className="h-12 flex-col gap-1 bg-blue-600 text-xs text-white hover:bg-blue-700"
              >
                <Link to={to} activeProps={{ className: "bg-blue-700 text-white" }}>
                  <Icon className="size-5" />
                  {label}
                </Link>
              </Button>
            ) : (
              <Button key={to} asChild variant="ghost" size="sm" className="h-12 flex-col gap-1 text-xs">
                <Link to={to} activeProps={{ className: "text-primary" }}>
                  <Icon className="size-5" />
                  {label}
                </Link>
              </Button>
            ),
          )}
        </nav>
      </div>
    </div>
  );
}
