import { useEffect, useState, type FormEvent } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { ArrowRight, CirclePlay, Eye, EyeOff } from "lucide-react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useLoopAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/login")({
  head: () => ({
    meta: [
      { title: "Sign in or join Loop" },
      { name: "description", content: "Create a Loop creator account with your phone number and a unique username." },
      { property: "og:title", content: "Join Loop creators" },
      { property: "og:description", content: "Create. Upload. Get paid." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: LoginPage,
});

function toAuthEmail(rawIdentifier: string): { authEmail: string; normalizedPhone: string | null } {
  const trimmed = rawIdentifier.trim();
  if (trimmed.includes("@")) {
    return { authEmail: trimmed.toLowerCase(), normalizedPhone: null };
  }
  let digits = trimmed.replace(/\D/g, "");
  if (digits.startsWith("0") && digits.length === 10) {
    digits = `27${digits.slice(1)}`;
  }
  if (digits.length < 9 || digits.length > 15) {
    throw new Error("Enter a valid phone number (e.g. 071 234 5678).");
  }
  return {
    authEmail: `${digits}@loop.phone`,
    normalizedPhone: `+${digits}`,
  };
}

function LoginPage() {
  const navigate = useNavigate();
  const { user } = useLoopAuth();
  const [mode, setMode] = useState<"signin" | "signup">("signup");
  const [username, setUsername] = useState("");
  const [phoneOrEmail, setPhoneOrEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (user) void navigate({ to: "/dashboard" });
  }, [navigate, user]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setMessage(null);
    setError(null);
    const cleanUsername = username.trim().replace(/^@/, "").toLowerCase();
    if (mode === "signup" && !/^[a-z0-9_]{3,24}$/.test(cleanUsername)) {
      setError("Use 3–24 lowercase letters, numbers, or underscores for your username.");
      setBusy(false);
      return;
    }
    try {
      const { authEmail, normalizedPhone } = toAuthEmail(phoneOrEmail);
      if (mode === "signup") {
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: authEmail,
          password,
          options: {
            data: {
              username: cleanUsername,
              phone: normalizedPhone,
            },
          },
        });
        if (signUpError) throw signUpError;
        if (!data.session) {
          setMessage("Account created! Switch to Sign in to access your Creator Studio.");
        } else {
          await navigate({ to: "/dashboard" });
        }
      } else {
        const { error: signInError } = await supabase.auth.signInWithPassword({ email: authEmail, password });
        if (signInError) throw signInError;
        await navigate({ to: "/dashboard" });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "We couldn't complete that request. Try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto grid min-h-[calc(100svh-8rem)] max-w-6xl items-center gap-12 px-5 py-10 pb-24 lg:grid-cols-[1fr_28rem] lg:px-10">
      <section className="hidden max-w-xl lg:block">
        <p className="flex items-center gap-2 text-sm font-bold text-primary"><CirclePlay className="size-5" /> Loop creator community</p>
        <h1 className="mt-5 text-5xl font-extrabold leading-tight">Create. Upload.<br />Get paid.</h1>
        <p className="mt-5 max-w-md text-lg leading-8 text-muted-foreground">Your ideas. Your audience. Your next chapter.</p>
        <div className="mt-9 flex items-center gap-4 border-t border-border pt-5 text-sm text-muted-foreground"><span className="grid size-10 place-items-center rounded-full bg-primary text-primary-foreground"><CirclePlay /></span>Made for the next generation of African creators</div>
      </section>

      <section className="mx-auto w-full max-w-md">
        <div className="mb-6">
          <p className="text-sm font-semibold text-primary">Loop account</p>
          <h2 className="mt-2 text-3xl font-extrabold">{mode === "signup" ? "Make your mark." : "Welcome back."}</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {mode === "signup" ? "Join Loop with your phone number and a unique @username." : "Sign in with your phone number."}
          </p>
        </div>

        <div className="mb-5 grid grid-cols-2 border-b border-border" role="tablist" aria-label="Account action">
          <Button type="button" role="tab" aria-selected={mode === "signup"} variant="ghost" className={mode === "signup" ? "rounded-none border-b-2 border-primary" : "rounded-none text-muted-foreground"} onClick={() => setMode("signup")}>Create account</Button>
          <Button type="button" role="tab" aria-selected={mode === "signin"} variant="ghost" className={mode === "signin" ? "rounded-none border-b-2 border-primary" : "rounded-none text-muted-foreground"} onClick={() => setMode("signin")}>Sign in</Button>
        </div>

        <form className="grid gap-4" onSubmit={submit}>
          {mode === "signup" && (
            <div className="grid gap-2">
              <Label htmlFor="username">Username</Label>
              <div className="flex h-11 items-center rounded-md border border-input bg-background px-3 focus-within:ring-1 focus-within:ring-ring">
                <span className="mr-2 text-muted-foreground">@</span>
                <Input id="username" value={username} onChange={(event) => setUsername(event.target.value)} className="h-full border-0 px-0 shadow-none focus-visible:ring-0" autoComplete="username" minLength={3} maxLength={24} required />
              </div>
              <p className="text-xs text-muted-foreground">This will be your public creator handle.</p>
            </div>
          )}
          <div className="grid gap-2">
            <Label htmlFor="phone">Phone number</Label>
            <Input
              id="phone"
              type="tel"
              placeholder="071 234 5678"
              value={phoneOrEmail}
              onChange={(event) => setPhoneOrEmail(event.target.value)}
              autoComplete="tel"
              required
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="password">Password</Label>
            <div className="relative">
              <Input id="password" type={showPassword ? "text" : "password"} value={password} onChange={(event) => setPassword(event.target.value)} autoComplete={mode === "signup" ? "new-password" : "current-password"} minLength={8} required className="pr-12" />
              <Button type="button" variant="ghost" size="icon" className="absolute right-1 top-1" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((value) => !value)}>{showPassword ? <EyeOff /> : <Eye />}</Button>
            </div>
          </div>
          {error && <p role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
          {message && <p role="status" className="rounded-md border border-primary/40 bg-primary/10 p-3 text-sm">{message}</p>}
          <Button className="mt-1 w-full" type="submit" disabled={busy}>
            {busy ? "One moment…" : mode === "signup" ? "Create your account" : "Sign in"}
            {!busy && <ArrowRight />}
          </Button>
        </form>
        <p className="mt-5 text-center text-xs leading-5 text-muted-foreground">By continuing, you agree to use Loop respectfully and follow creator guidelines.</p>
        <p className="mt-4 text-center text-sm"><Link className="text-primary underline-offset-4 hover:underline" to="/">Back to the feed</Link></p>
      </section>
    </main>
  );
}
