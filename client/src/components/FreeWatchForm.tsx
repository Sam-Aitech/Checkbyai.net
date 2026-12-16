import { useEffect, useState } from "react";
import { Turnstile } from "@marsidev/react-turnstile";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Link } from "wouter";
import { trackFunnel } from "@/lib/funnelAnalytics";

const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined;

/** Email-only signup for the free weekly Friday summary (double opt-in). */
export default function FreeWatchForm({ fingerprint, companyName }: Readonly<{ fingerprint: string; companyName: string }>) {
  const [email, setEmail] = useState("");
  const [honeypot, setHoneypot] = useState("");
  const [token, setToken] = useState<string | undefined>();
  const [state, setState] = useState<"idle" | "sending" | "sent">("idle");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { trackFunnel("watch_form_shown", { location: "sponsor_page" }); }, []);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (TURNSTILE_SITE_KEY && !token) { setError("Please complete the check below."); return; }
    setState("sending");
    setError(null);
    try {
      const res = await fetch("/api/free-watch", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, fingerprint, turnstileToken: token, website: honeypot }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.message || "Something went wrong. Please try again.");
      }
      trackFunnel("free_watch_submitted", { location: "sponsor_page" });
      setState("sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Please try again.");
      setState("idle");
    }
  }

  if (state === "sent") {
    return (
      <div role="status" className="rounded-lg bg-white/10 p-4 text-sm" data-testid="free-watch-sent">
        Check your inbox for a confirmation link. Your free weekly Friday summary for {companyName} starts once you confirm.
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3" data-testid="free-watch-form">
      <h4 className="font-semibold">Free weekly Friday summary</h4>
      <div className="flex gap-2 flex-wrap">
        <Input
          type="email" required autoComplete="email" placeholder="you@example.com" value={email}
          onChange={(e) => setEmail(e.target.value)} aria-label="Email address"
          className="flex-1 min-w-[12rem] bg-white text-slate-900" data-testid="free-watch-email"
        />
        <Button type="submit" disabled={state === "sending"} className="font-bold" data-testid="free-watch-submit">
          {state === "sending" ? "Sending…" : "Send me the free summary"}
        </Button>
      </div>
      <input type="text" tabIndex={-1} autoComplete="off" aria-hidden="true" name="website" value={honeypot}
        onChange={(e) => setHoneypot(e.target.value)} style={{ position: "absolute", left: "-10000px" }} />
      {TURNSTILE_SITE_KEY && <Turnstile siteKey={TURNSTILE_SITE_KEY} onSuccess={setToken} />}
      {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
      <p className="text-xs text-white/70">
        One email each Friday; it can be up to 7 days behind. Want next-morning alerts instead? They are a paid option:{" "}
        <Link href={`/alert-pass/checkout?from=sponsor_page&company=${encodeURIComponent(companyName)}`} className="underline">Alert Pass, £29.99/year</Link>.
      </p>
    </form>
  );
}
