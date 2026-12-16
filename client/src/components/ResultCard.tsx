import { useEffect, useState } from "react";
import { CheckCircle, XCircle, AlertTriangle, Clock, EyeOff, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/hooks/use-toast";
import { getSocket } from "@/hooks/useSocket";
import { unwrapApiEnvelope } from "@/lib/apiEnvelope";
import { verificationToneCardClasses, type VerificationTone } from "@/lib/verificationResultTone";
import { parseViewerResult, type HistoryItem, type ViewerResult } from "@/lib/viewerResult";

const PENDING_REFRESH_MS = 60_000;

interface ResultCardProps {
  result: ViewerResult;
  /** Shown as the main action, e.g. "Check another document". */
  onReset?: () => void;
}

interface Presentation {
  label: string;
  tone: VerificationTone;
  accent: string;
  icon: React.ReactNode;
}

function present(result: ViewerResult): Presentation {
  if (result.status === "pending") {
    return {
      label: result.needsMoreInfo ? "We need a few details" : "Checking with the company",
      tone: "info",
      accent: "text-info",
      icon: <Clock className="h-14 w-14" aria-hidden="true" />,
    };
  }
  if (result.status === "already_viewed") {
    return { label: "Result already shown", tone: "info", accent: "text-info", icon: <EyeOff className="h-14 w-14" aria-hidden="true" /> };
  }
  if (result.verdict === "genuine") {
    return { label: "Genuine", tone: "success", accent: "text-success", icon: <CheckCircle className="h-14 w-14" aria-hidden="true" /> };
  }
  if (result.verdict === "fake") {
    return { label: "Fake", tone: "destructive", accent: "text-destructive", icon: <XCircle className="h-14 w-14" aria-hidden="true" /> };
  }
  return { label: "Needs expert check", tone: "warning", accent: "text-warning", icon: <AlertTriangle className="h-14 w-14" aria-hidden="true" /> };
}

/**
 * The only result view a customer sees: one verdict, one sentence, one action.
 * Single column at every width with 44px+ tap targets, so it reads the same on a phone.
 */
export default function ResultCard({ result: initial, onReset }: Readonly<ResultCardProps>) {
  const [result, setResult] = useState<ViewerResult>(initial);
  const { toast } = useToast();

  useEffect(() => setResult(initial), [initial]);

  // While waiting on an admin, pick up the decision live (socket) or on a slow poll.
  useEffect(() => {
    if (result.status !== "pending" || !result.verificationId) return;
    let cancelled = false;

    const refresh = async () => {
      try {
        const res = await fetch("/api/my-verifications", { credentials: "include" });
        if (!res.ok) return;
        const items = unwrapApiEnvelope<HistoryItem[]>(await res.json());
        const mine = items.find((i) => i.id === result.verificationId);
        if (mine && !cancelled) setResult(parseViewerResult(mine.verification));
      } catch {
        // Offline or transient: the next tick or socket event retries.
      }
    };

    // refresh() never rejects (errors are handled inside), so ignoring the promise here is safe.
    const onTick = () => {
      void refresh();
    };
    const socket = getSocket();
    socket?.on("VERIFICATION_REVIEWED", onTick);
    const timer = window.setInterval(onTick, PENDING_REFRESH_MS);
    return () => {
      cancelled = true;
      socket?.off("VERIFICATION_REVIEWED", onTick);
      window.clearInterval(timer);
    };
  }, [result.status, result.verificationId]);

  const p = present(result);
  const copyReceipt = () => {
    if (!result.receiptId) return;
    navigator.clipboard
      .writeText(result.receiptId)
      .then(() => toast({ title: "Copied", description: "Receipt ID copied" }))
      .catch(() => toast({ title: "Could not copy", description: "Select the receipt ID and copy it manually.", variant: "destructive" }));
  };

  return (
    <section
      aria-live="polite"
      className={`w-full rounded-2xl border p-6 text-center sm:p-8 ${verificationToneCardClasses[p.tone]}`}
    >
      <div className={`flex justify-center ${p.accent}`}>{p.icon}</div>
      <h2 className={`mt-4 text-3xl font-bold leading-tight ${p.accent}`}>{p.label}</h2>
      <p className="mx-auto mt-3 max-w-prose text-base leading-relaxed text-foreground">{result.message}</p>

      {result.adminNote && (
        <div className="mx-auto mt-4 max-w-prose rounded-xl border border-border bg-muted/50 p-4 text-left text-sm text-foreground">
          <p className="editorial-caption mb-1 text-muted-foreground">Note from our team</p>
          <p className="whitespace-pre-wrap">{result.adminNote}</p>
        </div>
      )}

      {result.allChecksPassed === true && (
        <p className="mt-4 flex items-center justify-center gap-2 rounded-xl bg-success/10 px-4 py-3 text-sm font-medium text-success">
          <CheckCircle className="h-4 w-4" aria-hidden="true" />
          All security checks passed
        </p>
      )}

      <div className="mt-6 flex flex-col gap-3">
        {onReset && (
          <Button onClick={onReset} className="min-h-[44px] w-full text-base">
            Check another document
          </Button>
        )}
        {result.receiptId && (
          <button
            type="button"
            onClick={copyReceipt}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 text-sm text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Copy className="h-4 w-4" aria-hidden="true" />
            Receipt {result.receiptId}
          </button>
        )}
      </div>
    </section>
  );
}
