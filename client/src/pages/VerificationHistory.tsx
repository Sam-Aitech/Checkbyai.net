import { memo, useEffect } from "react";
import { Link } from "wouter";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle, XCircle, AlertTriangle, Clock, Copy, FileText, LogIn, Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import PageLayout from "@/components/PageLayout";
import SEOHead from "@/components/SEOHead";
import { Skeleton } from "@/components/ui/skeleton";
import { useToast } from "@/hooks/use-toast";
import { useAuth } from "@/hooks/useAuth";
import { getSocket } from "@/hooks/useSocket";
import { getQueryFn } from "@/lib/queryClient";
import type { ViewerResult } from "@/lib/viewerResult";

const PENDING_REFRESH_MS = 30_000;

// Customers get a verdict or a waiting state, never check names or confidence.
interface Verification {
  id: number;
  receiptId: string | null;
  filename: string;
  verifiedAt: string;
  verification: ViewerResult;
}

interface Credits {
  credits: number;
  hasAccess: boolean;
  canVerify: boolean;
  isUnlimited: boolean;
  remaining: number | null;
  expiringCredits?: number;
  creditsExpireAt?: string | null;
  cosDailyCreditsRemaining?: number;
}

type Kind = "genuine" | "fake" | "suspicious" | "pending";

const kindStyle: Record<Kind, { label: string; badge: string; icon: React.ReactNode }> = {
  genuine: { label: "Genuine", badge: "bg-success/10 text-success border-success/20", icon: <CheckCircle className="h-4 w-4" aria-hidden="true" /> },
  fake: { label: "Fake", badge: "bg-destructive/10 text-destructive border-destructive/20", icon: <XCircle className="h-4 w-4" aria-hidden="true" /> },
  suspicious: { label: "Needs expert check", badge: "bg-warning/10 text-warning border-warning/20", icon: <AlertTriangle className="h-4 w-4" aria-hidden="true" /> },
  pending: { label: "Being checked", badge: "bg-info/10 text-info border-info/20", icon: <Clock className="h-4 w-4" aria-hidden="true" /> },
};

function kindOf(v: Verification): Kind {
  if (v.verification.status === "pending") return "pending";
  return v.verification.verdict ?? "pending";
}

function formatWhen(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

function formatDeadline(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** Three plain steps so a waiting customer always knows where their document is. */
function Progress({ needsMoreInfo }: { needsMoreInfo: boolean }) {
  const steps = [
    { label: "Uploaded", state: "done" as const },
    { label: needsMoreInfo ? "We need a few details" : "Being checked", state: "current" as const },
    { label: "Result ready", state: "todo" as const },
  ];
  return (
    <ol className="mt-4 flex items-center gap-2 text-xs" aria-label="Check progress">
      {steps.map((step, i) => (
        <li key={step.label} className="flex flex-1 items-center gap-2">
          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border text-[11px] font-semibold ${
              step.state === "done"
                ? "border-success bg-success text-success-foreground"
                : step.state === "current"
                  ? "border-info bg-info/10 text-info"
                  : "border-border text-muted-foreground"
            }`}
            aria-current={step.state === "current" ? "step" : undefined}
          >
            {step.state === "done" ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : i + 1}
          </span>
          <span className={step.state === "todo" ? "text-muted-foreground" : "font-medium text-foreground"}>{step.label}</span>
          {i < steps.length - 1 && <span className="h-px flex-1 bg-border" aria-hidden="true" />}
        </li>
      ))}
    </ol>
  );
}

const CheckCard = memo(function CheckCard({ v }: { v: Verification }) {
  const { toast } = useToast();
  const kind = kindOf(v);
  const style = kindStyle[kind];
  const name = v.filename.length > 40 ? `${v.filename.slice(0, 37)}...` : v.filename;

  const copyReceipt = () => {
    if (!v.receiptId) return;
    navigator.clipboard
      .writeText(v.receiptId)
      .then(() => toast({ title: "Copied", description: "Receipt ID copied to clipboard" }))
      .catch(() => toast({ title: "Could not copy", description: "Select the receipt ID and copy it manually.", variant: "destructive" }));
  };

  return (
    <article className="rounded-2xl border border-border bg-card p-5 sm:p-6" data-testid={`check-${v.id}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <h3 className="truncate font-medium text-foreground" title={v.filename}>{name}</h3>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">Checked {formatWhen(v.verifiedAt)}</p>
        </div>
        <span role="status" className={`inline-flex items-center gap-1.5 self-start rounded-full border px-3 py-1.5 text-sm font-medium ${style.badge}`}>
          {style.icon}
          {style.label}
        </span>
      </div>

      {kind === "pending" && <Progress needsMoreInfo={v.verification.needsMoreInfo} />}

      <p className="mt-4 text-sm text-muted-foreground">{v.verification.message}</p>

      {v.verification.adminNote && (
        <div className="mt-4 rounded-xl border border-border bg-muted/50 p-4 text-sm text-foreground" data-testid={`admin-note-${v.id}`}>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Note from our team</p>
          <p className="whitespace-pre-wrap">{v.verification.adminNote}</p>
        </div>
      )}

      {v.receiptId && (
        <button
          type="button"
          onClick={copyReceipt}
          className="mt-4 inline-flex min-h-[44px] items-center gap-2 text-xs text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <Copy className="h-3 w-3" aria-hidden="true" />
          Receipt {v.receiptId}
        </button>
      )}
    </article>
  );
});

function CreditsSummary({ credits }: { credits: Credits | null | undefined }) {
  if (!credits) return null;
  // Show what the customer bought. The API's `remaining` also counts any free daily allowance, which would read as 51 for a 50-credit pack.
  const bought = credits.credits + (credits.cosDailyCreditsRemaining ?? 0);
  const left = credits.isUnlimited ? null : bought > 0 ? bought : credits.remaining ?? 0;
  const canCheck = credits.canVerify;
  return (
    <section className="rounded-2xl border border-border bg-card p-5 sm:p-6" aria-label="Your checks">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Checks available</p>
          <p className="mt-1 text-4xl font-semibold text-foreground" data-testid="checks-left">
            {credits.isUnlimited ? "Unlimited" : left}
          </p>
          {credits.creditsExpireAt && (credits.expiringCredits ?? 0) > 0 && (
            <p className="mt-1 text-sm text-muted-foreground" data-testid="checks-expiry">
              Use {credits.expiringCredits === 1 ? "it" : "them"} by {formatDeadline(credits.creditsExpireAt)}
            </p>
          )}
        </div>
        {canCheck ? (
          <Button asChild size="lg" className="rounded-full sm:min-w-[200px]">
            <Link href="/dashboard">Check a document</Link>
          </Button>
        ) : (
          <Button asChild size="lg" className="rounded-full sm:min-w-[200px]">
            <Link href="/cos-pricing">Get more checks</Link>
          </Button>
        )}
      </div>
    </section>
  );
}

export default function VerificationHistory() {
  const queryClient = useQueryClient();
  const { user, isLoading: userLoading } = useAuth();

  const { data: verifications, isLoading: dataLoading } = useQuery<Verification[]>({
    queryKey: ["/api/my-verifications"],
    enabled: !!user,
    // Results can be decided at any moment, so keep looking while something is still waiting.
    refetchInterval: (query) =>
      query.state.data?.some((v) => v.verification.status === "pending") ? PENDING_REFRESH_MS : false,
  });

  const { data: credits } = useQuery<Credits | null>({
    queryKey: ["/api/credits"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    enabled: !!user,
  });

  useEffect(() => {
    if (!user) return;
    const socket = getSocket();
    const onReviewed = () => {
      void queryClient.invalidateQueries({ queryKey: ["/api/my-verifications"] });
    };
    socket?.on("VERIFICATION_REVIEWED", onReviewed);
    return () => {
      socket?.off("VERIFICATION_REVIEWED", onReviewed);
    };
  }, [user, queryClient]);

  const waiting = verifications?.filter((v) => kindOf(v) === "pending").length ?? 0;

  const seo = (
    <SEOHead
      title="My CoS checks | CheckByAI"
      description="See the progress and result of every Certificate of Sponsorship you have checked."
      keywords="my CoS checks, CoS check result, verification history"
      canonicalUrl="https://checkbyai.net/history"
    />
  );

  if (userLoading) {
    return (
      <PageLayout>
        {seo}
        <div className="mx-auto max-w-3xl space-y-4 px-4 py-12">
          <Skeleton className="h-10 w-56" />
          <Skeleton className="h-32 w-full rounded-2xl" />
          <Skeleton className="h-40 w-full rounded-2xl" />
        </div>
      </PageLayout>
    );
  }

  if (!user) {
    return (
      <PageLayout>
        {seo}
        <div className="flex items-center justify-center bg-background px-4 py-16">
          <div className="max-w-md rounded-2xl border border-border bg-card p-8 text-center">
            <LogIn className="mx-auto mb-4 h-10 w-10 text-muted-foreground" aria-hidden="true" />
            <h1 className="mb-2 text-xl font-semibold text-foreground">Sign in to see your checks</h1>
            <p className="mb-6 text-muted-foreground">Your results are saved in your account. Sign in with your email to see them.</p>
            <Button asChild className="rounded-full">
              <Link href="/login?redirect=/history">
                <LogIn className="mr-2 h-4 w-4" aria-hidden="true" />
                Sign in
              </Link>
            </Button>
          </div>
        </div>
      </PageLayout>
    );
  }

  return (
    <PageLayout>
      {seo}
      <div className="bg-background">
        <div className="mx-auto max-w-3xl space-y-6 px-4 py-10 sm:py-12">
          <header>
            <h1 className="text-3xl font-semibold text-foreground sm:text-4xl">My checks</h1>
            <p className="mt-2 text-muted-foreground">
              Every document you check is saved here. Sign in any time to see how it is going and read the result.
            </p>
          </header>

          <CreditsSummary credits={credits} />

          {waiting > 0 && (
            <p role="status" className="rounded-xl border border-info/20 bg-info/10 p-4 text-sm text-foreground">
              {waiting === 1 ? "1 document is" : `${waiting} documents are`} being checked with the company. This usually takes 30 to 60 minutes. We will email you when {waiting === 1 ? "it is" : "they are"} done, and this page updates by itself.
            </p>
          )}

          {dataLoading ? (
            <div className="space-y-4">
              <Skeleton className="h-40 w-full rounded-2xl" />
              <Skeleton className="h-40 w-full rounded-2xl" />
            </div>
          ) : verifications && verifications.length > 0 ? (
            <div className="space-y-4">
              {verifications.map((v) => (
                <CheckCard key={v.id} v={v} />
              ))}
            </div>
          ) : (
            <div className="rounded-2xl border border-border bg-card p-10 text-center">
              <FileText className="mx-auto mb-4 h-12 w-12 text-muted-foreground" aria-hidden="true" />
              <h2 className="mb-2 text-lg font-semibold text-foreground">No checks yet</h2>
              <p className="mx-auto mb-6 max-w-md text-muted-foreground">
                When you check a Certificate of Sponsorship, the progress and result appear here.
              </p>
              <Button asChild className="rounded-full">
                <Link href="/dashboard">Check a document</Link>
              </Button>
            </div>
          )}
        </div>
      </div>
    </PageLayout>
  );
}
