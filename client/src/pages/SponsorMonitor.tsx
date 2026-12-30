import { useState, useEffect, useCallback, useReducer, useRef } from "react";
import { freeSearchReducer, initialFreeSearchState } from "@/lib/freeSearchState";
import { useQuery, useMutation } from "@tanstack/react-query";
import { unwrapApiEnvelope } from "@/lib/apiEnvelope";
import { useLocation, Link } from "wouter";
import { motion, AnimatePresence } from "framer-motion";
import {
  Search, Plus, Building2, MapPin, Star, Route, Loader2, Shield,
  AlertTriangle, Eye, Trash2, Clock, ArrowDown, ArrowUp, XCircle, PlusCircle, CalendarDays,
  Bell, Mail, MessageSquare, Phone, CheckCircle2, Send, Save, History, CheckCheck, XOctagon, Clock3,
  ExternalLink, CheckCircle, FileText, Lock, X, Zap, ShieldCheck, Smartphone,
  ChevronDown, ChevronRight, Activity, Timer, FileSearch, Wifi, ArrowRight, Briefcase, BarChart3,
} from "lucide-react";
import { LinkedinIcon } from "@/components/icons/LinkedinIcon";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import SponsorStatusBadge from "@/components/SponsorStatusBadge";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Accordion, AccordionContent, AccordionItem, AccordionTrigger,
} from "@/components/ui/accordion";
import PageLayout from "@/components/PageLayout";
import SEOHead from "@/components/SEOHead";
import LandingDigest from "@/components/LandingDigest";
import { STALE_TIMES } from "@/lib/queryDefaults";
import { useAuth } from "@/hooks/useAuth";
import { useDailyDigest } from "@/hooks/useDailyDigest";
import { useToast } from "@/hooks/use-toast";
import { apiRequest, queryClient } from "@/lib/queryClient";
import { CompanyIntelligenceDialog } from "@/components/CompanyIntelligencePanel";
import AlertAddOnModal from "@/components/AlertAddOnModal";
import {
  type PlanTier,
  resolveTier,
  getWatchLimit,
  isChannelAllowed,
  isPastDue,
  ALERT_TIMING_COPY,
  ALERT_TIMING_SHORT,
  WHATSAPP_ALERTS_LIVE,
} from "@shared/planTiers";

function pluralize(count: number, singular: string, plural: string = `${singular}s`): string {
  return count === 1 ? singular : plural;
}

// Human-readable alert-timing + channel summary for the post-add toast,
// derived from the canonical ALERT_TIMING_COPY so copy can never drift.
function WatchCountBadge({ activeCount, pausedCount }: Readonly<{ activeCount: number; pausedCount: number }>) {
  const pausedSuffix = pausedCount > 0 ? ` · ${pausedCount} paused` : '';
  const pausedLabel = pausedCount > 0 ? `, ${pausedCount} paused` : '';
  return (
    <Badge variant="secondary" aria-label={`${activeCount} active watches${pausedLabel}`} className="text-xs">
      {`${activeCount} ${pluralize(activeCount, "company", "companies")}${pausedSuffix}`}
    </Badge>
  );
}

function watchAddedToastCopy(tier: PlanTier, userEmail: string | null | undefined, companyName: string): { title: string; description: string } {
  let timing: string = 'next-morning email digest';
  if (tier === 'pro' || tier === 'unlimited' || tier === 'enterprise') {
    timing = ALERT_TIMING_COPY.pro;
  } else if (tier === 'starter') {
    timing = ALERT_TIMING_COPY.starter;
  }
  const channel = tier === 'free' ? `Email to ${userEmail || 'your email'}` : 'your saved channels';
  return {
    title: 'Added to watchlist',
    description: `Watching ${companyName} — alerts via ${channel}, ${timing}. Manage channels below.`,
  };
}

// getWatchLimit returns -1 for unlimited tiers; that must never compare as "at limit".
function isAtWatchLimit(activeCount: number, subscriptionStatus: string | null | undefined): boolean {
  const limit = getWatchLimit(subscriptionStatus);
  return limit !== -1 && activeCount >= limit;
}

// Decode a base64url VAPID public key into the Uint8Array that
// PushManager.subscribe expects as applicationServerKey.
function urlBase64ToUint8Array(base64String: string): Uint8Array<ArrayBuffer> {
  const padding = "=".repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replaceAll("-", "+").replaceAll("_", "/");
  const rawData = atob(base64);
  // Allocate an explicit ArrayBuffer so the result is Uint8Array<ArrayBuffer>,
  // which satisfies the BufferSource type required by applicationServerKey.
  const outputArray = new Uint8Array(new ArrayBuffer(rawData.length));
  for (let i = 0; i < rawData.length; i++) {
    outputArray[i] = rawData.codePointAt(i) ?? 0;
  }
  return outputArray;
}

interface SponsorSearchResult {
  fingerprint: string;
  organisationName: string;
  townCity: string | null;
  typeRating: string | null;
  route: string | null;
  status: string;
  matchScore: number;
  isNew: boolean;
  historicalNames: string[];
}

interface PagedSearchResponse {
  results: SponsorSearchResult[];
  total: number;
  page: number;
  totalPages: number;
}

interface SponsorChange {
  id: number;
  organisationName: string;
  changeType: string;
  previousValue: string | null;
  newValue: string | null;
  detectedAt: string;
  snapshotDate: string;
}

interface WatchEntry {
  id: number;
  organisationName: string;
  townCity: string | null;
  fingerprint: string | null;
  isActive: boolean;
  createdAt: string;
  currentStatus: {
    listed: boolean;
    typeRating: string | null;
    route: string | null;
    status?: string;
  };
  recentChanges: SponsorChange[];
}

interface HistoryEvent {
  id: number;
  date: string;
  event: string;
  organisationName: string;
  previousValue: string | null;
  newValue: string | null;
  snapshotDate: string;
}

interface CompanyHistoryData {
  fingerprint: string;
  currentName: string;
  townCity: string | null;
  typeRating: string | null;
  route: string | null;
  status: string;
  firstSeen: string;
  lastSeen: string;
  historicalNames: string[];
  history: HistoryEvent[];
}

function useDebounce<T>(value: T, delay: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return debounced;
}

const spring = { type: "spring" as const, stiffness: 100, damping: 15 };

function getWatchStatusBadge(currentStatus: WatchEntry["currentStatus"]) {
  // If the live canonical status is missing, render Unknown rather than guessing
  // ACTIVE — a missing status usually means we lost the canonical row.
  const canonicalStatus = currentStatus?.status || "UNKNOWN";
  return <SponsorStatusBadge status={canonicalStatus} typeRating={currentStatus?.typeRating} />;
}

function getChangeIcon(changeType: string) {
  switch (changeType) {
    case "REMOVED": return <XCircle className="w-3.5 h-3.5 text-red-500 shrink-0" />;
    case "DOWNGRADED": return <ArrowDown className="w-3.5 h-3.5 text-amber-500 shrink-0" />;
    case "UPGRADED": return <ArrowUp className="w-3.5 h-3.5 text-emerald-500 shrink-0" />;
    case "ADDED": case "NEW_LICENCE": return <PlusCircle className="w-3.5 h-3.5 text-blue-500 shrink-0" />;
    case "NAME_CHANGE": return <FileText className="w-3.5 h-3.5 text-purple-500 shrink-0" />;
    default: return <Clock className="w-3.5 h-3.5 text-muted-foreground shrink-0" />;
  }
}

function getEventLabel(event: string, prev?: string | null, next?: string | null) {
  switch (event) {
    case "ADDED": case "NEW_LICENCE": return "Licence Granted";
    case "REMOVED": return "Licence Revoked / Removed from Register";
    case "DOWNGRADED": return prev && next ? `Downgraded from ${prev} to ${next}` : "Downgraded to B-Rating";
    case "UPGRADED": return prev && next ? `Upgraded from ${prev} to ${next}` : "Upgraded to A-Rating";
    case "NAME_CHANGE": return prev && next ? `Name changed from "${prev}" to "${next}"` : "Company Name Updated";
    case "ROUTE_CHANGE": return prev && next ? `Route changed from ${prev} to ${next}` : "Route Changed";
    default: return event;
  }
}

function getEventColor(event: string) {
  switch (event) {
    case "REMOVED": return "border-red-400 bg-red-50 dark:bg-red-950/30";
    case "DOWNGRADED": return "border-amber-400 bg-amber-50 dark:bg-amber-950/30";
    case "UPGRADED": return "border-emerald-400 bg-emerald-50 dark:bg-emerald-950/30";
    case "ADDED": case "NEW_LICENCE": return "border-blue-400 bg-blue-50 dark:bg-blue-950/30";
    case "NAME_CHANGE": return "border-purple-400 bg-purple-50 dark:bg-purple-950/30";
    default: return "border-gray-300 bg-gray-50 dark:bg-gray-900/30";
  }
}

interface NotificationPrefs {
  emailEnabled: boolean;
  email: string | null;
  whatsappEnabled: boolean;
  whatsappNumber: string | null;
  whatsappVerified: boolean;
  smsEnabled: boolean;
  smsNumber: string | null;
  smsVerified: boolean;
  webhookEnabled: boolean;
  webhookUrl: string | null;
}

function PhoneVerificationField({
  channel, label, icon: Icon, enabled, onToggle, phoneNumber, onPhoneChange, verified, channelAllowed, requiredPlan,
}: {
  channel: "whatsapp" | "sms"; label: string; icon: typeof MessageSquare;
  enabled: boolean; onToggle: (v: boolean) => void; phoneNumber: string;
  onPhoneChange: (v: string) => void; verified: boolean; channelAllowed: boolean; requiredPlan: string;
}) {
  const [otpSent, setOtpSent] = useState(false);
  const [otpCode, setOtpCode] = useState("");
  const { toast } = useToast();

  const sendOtpMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/notification-preferences/verify-phone", { phone_number: phoneNumber, channel });
      return res.json();
    },
    onSuccess: (data) => { setOtpSent(true); setOtpCode(""); toast({ title: "Code sent", description: data.message }); },
    onError: (error: Error) => { toast({ title: "Couldn't send code", description: error.message, variant: "destructive" }); },
  });

  const confirmOtpMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("POST", "/api/notification-preferences/confirm-phone", { phone_number: phoneNumber, channel, code: otpCode });
      return res.json();
    },
    onSuccess: (data) => {
      setOtpSent(false); setOtpCode("");
      queryClient.invalidateQueries({ queryKey: ["/api/notification-preferences"] });
      toast({ title: "Verified", description: data.message });
    },
    onError: (error: Error) => { toast({ title: "Verification failed", description: error.message, variant: "destructive" }); },
  });

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          <Icon className="w-4 h-4 text-muted-foreground" />
          <Label htmlFor={`${channel}-toggle`} className="font-medium cursor-pointer">{label}</Label>
        </div>
        <Switch id={`${channel}-toggle`} checked={enabled} onCheckedChange={(v) => {
          if (v && !verified) { toast({ title: "Verification required", description: `Please verify your ${channel === "whatsapp" ? "WhatsApp" : "SMS"} number first.` }); return; }
          onToggle(v);
        }} disabled={!channelAllowed} />
      </div>
      {!channelAllowed && (
        <p className="text-xs text-muted-foreground ml-7">
          Requires {requiredPlan} plan or higher. <a href="/pricing" className="underline hover:no-underline text-primary">Upgrade</a>
        </p>
      )}
      {channelAllowed && (
        <div className="ml-7 space-y-2">
          <div className="flex items-center gap-2">
            <Label htmlFor={`${channel}-phone`} className="sr-only">{label} phone number</Label>
            <Input id={`${channel}-phone`} type="tel" placeholder="+447700900000" value={phoneNumber} onChange={(e) => onPhoneChange(e.target.value)} inputSize="sm" className="max-w-[220px]" disabled={!channelAllowed} />
            {verified ? (
              <span className="inline-flex items-center gap-1 text-xs text-success font-medium"><CheckCircle2 className="w-4 h-4" />Verified</span>
            ) : (
              <Button size="sm" variant="outline" disabled={!phoneNumber || phoneNumber.length < 8 || sendOtpMutation.isPending} onClick={() => sendOtpMutation.mutate()}>
                {sendOtpMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <Send className="w-3.5 h-3.5 mr-1" />}Verify
              </Button>
            )}
          </div>
          <AnimatePresence>
            {otpSent && !verified && (
              <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: "auto" }} exit={{ opacity: 0, height: 0 }} transition={spring} className="overflow-hidden">
                <div className="flex items-center gap-2 mt-1">
                  <Label htmlFor={`${channel}-otp`} className="sr-only">Verification code</Label>
                  <Input id={`${channel}-otp`} type="text" inputMode="numeric" placeholder="6-digit code" value={otpCode} onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))} inputSize="sm" className="max-w-[160px] tracking-widest text-center" maxLength={6} aria-describedby={`${channel}-otp-hint`} />
                  <Button size="sm" disabled={otpCode.length !== 6 || confirmOtpMutation.isPending} onClick={() => confirmOtpMutation.mutate()}>
                    {confirmOtpMutation.isPending ? <Loader2 className="w-3.5 h-3.5 animate-spin mr-1" /> : <CheckCircle2 className="w-3.5 h-3.5 mr-1" />}Confirm
                  </Button>
                </div>
                <p id={`${channel}-otp-hint`} className="text-xs text-muted-foreground mt-1">Enter the 6-digit code sent to {phoneNumber}</p>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      )}
    </div>
  );
}

function formatDate(dateStr: string) {
  try { return new Date(dateStr).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }); }
  catch { return dateStr; }
}

function CompanyHistoryDialog({ fingerprint, companyName, open, onOpenChange, isFreeUser }: {
  fingerprint: string; companyName: string; open: boolean; onOpenChange: (open: boolean) => void; isFreeUser: boolean;
}) {
  const [, setLocation] = useLocation();
  const { data, isLoading, error } = useQuery<CompanyHistoryData>({
    queryKey: ["/api/sponsors", fingerprint, "history"],
    queryFn: async () => {
      const res = await fetch(`/api/sponsors/${encodeURIComponent(fingerprint)}/history`, { credentials: "include" });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.message || "Failed to load history"); }
      return res.json();
    },
    enabled: open && !!fingerprint,
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 text-lg">
            <History className="w-5 h-5 text-primary" />
            {companyName}
          </DialogTitle>
        </DialogHeader>

        {isLoading && <div className="py-8 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-muted-foreground" /></div>}
        {error && <div className="py-4 text-center"><AlertTriangle className="w-6 h-6 text-destructive mx-auto mb-2" /><p className="text-sm text-destructive">{(error as Error).message}</p></div>}

        {data && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <SponsorStatusBadge status={data.status} typeRating={data.typeRating} />
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
              {data.townCity && <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5" /> {data.townCity}</span>}
              {data.route && <span className="inline-flex items-center gap-1"><Route className="w-3.5 h-3.5" /> {data.route}</span>}
              {data.typeRating && <span className="inline-flex items-center gap-1"><Star className="w-3.5 h-3.5" /> {data.typeRating}</span>}
            </div>
            <div className="flex flex-wrap gap-2">
              <a href="https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline"><ExternalLink className="w-3 h-3" /> View on Gov.uk</a>
              <a href={`https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(data.currentName)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs text-primary hover:underline"><LinkedinIcon className="w-3 h-3" /> Search on LinkedIn</a>
            </div>
            {data.historicalNames && data.historicalNames.length > 0 && (
              <div className="text-xs text-muted-foreground"><span className="font-medium">Previous names:</span> {data.historicalNames.join(", ")}</div>
            )}

            <div className="border-t pt-4">
              <h4 className="text-sm font-semibold text-foreground mb-3">Event History</h4>
              {isFreeUser ? (
                <div className="relative">
                  {data.history.length > 0 && (
                    <div className="relative pl-6 opacity-30 blur-[2px] select-none pointer-events-none">
                      <div className="absolute left-[9px] top-2 bottom-2 w-px bg-border" />
                      <div className="space-y-4">
                        {data.history.slice(0, 3).map((evt) => (
                          <div key={evt.id} className="relative">
                            <div className="absolute -left-6 top-1 w-[18px] h-[18px] rounded-full bg-background border-2 border-border flex items-center justify-center z-10">{getChangeIcon(evt.event)}</div>
                            <div className={`ml-2 p-2.5 rounded-lg border-l-2 ${getEventColor(evt.event)}`}>
                              <p className="text-sm font-medium text-foreground">{getEventLabel(evt.event, evt.previousValue, evt.newValue)}</p>
                              <p className="text-xs text-muted-foreground mt-0.5">{formatDate(evt.date || evt.snapshotDate)}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                  <div className="absolute inset-0 flex flex-col items-center justify-center bg-background/80 rounded-lg">
                    <Lock className="w-8 h-8 text-amber-500 mb-2" />
                    <p className="text-sm font-semibold text-foreground mb-1">History Locked</p>
                    <p className="text-xs text-muted-foreground text-center max-w-[280px] mb-3">
                      Pro includes 90-day history. Paid members see every downgrade, revocation, and route change so they can detect warning signs early.
                    </p>
                    <Button size="sm" onClick={() => { onOpenChange(false); setLocation("/pricing"); }} className="bg-slate-900 hover:bg-slate-800 text-white">
                      <Lock className="w-3.5 h-3.5 mr-1" /> Unlock History
                    </Button>
                  </div>
                </div>
              ) : data.history.length === 0 ? (
                <div className="flex flex-col items-center justify-center py-10 px-4 text-center">
                  <div className="w-16 h-16 bg-slate-100 dark:bg-slate-800/50 rounded-full flex items-center justify-center mb-4 ring-8 ring-slate-50 dark:ring-slate-900/50">
                    <ShieldCheck className="w-8 h-8 text-emerald-500" />
                  </div>
                  <h4 className="text-base font-semibold text-foreground mb-1">Clean Record</h4>
                  <p className="text-sm text-muted-foreground max-w-[280px]">No recorded changes yet. This company has been perfectly stable since tracking began.</p>
                </div>
              ) : (
                <div className="relative pl-6">
                  <div className="absolute left-[9px] top-2 bottom-2 w-px bg-border" />
                  <div className="space-y-4">
                    {data.history.map((evt) => (
                      <div key={evt.id} className="relative">
                        <div className="absolute -left-6 top-1 w-[18px] h-[18px] rounded-full bg-background border-2 border-border flex items-center justify-center z-10">{getChangeIcon(evt.event)}</div>
                        <div className={`ml-2 p-2.5 rounded-lg border-l-2 ${getEventColor(evt.event)}`}>
                          <p className="text-sm font-medium text-foreground">{getEventLabel(evt.event, evt.previousValue, evt.newValue)}</p>
                          <p className="text-xs text-muted-foreground mt-0.5">{formatDate(evt.date || evt.snapshotDate)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}

function StickyAlertBanner() {
  const [dismissed, setDismissed] = useState(false);
  const { data, counts } = useDailyDigest();

  if (dismissed) return null;
  if (!data?.available || counts.removed === 0) return null;

  const dateLabel = data.date
    ? new Date(data.date + "T00:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
    : null;
  const count = counts.removed;
  const licenceWord = pluralize(count, "licence");

  return (
    <div className="bg-red-700 text-white relative">
      <div className="max-w-5xl mx-auto px-4 py-2.5 flex items-center justify-center gap-2 text-center">
        <Activity className="w-4 h-4 shrink-0 animate-pulse" />
        <p className="text-xs sm:text-sm font-medium">
          <span className="font-bold">URGENT:</span>{" "}
          {`${count} sponsor ${licenceWord} revoked${dateLabel ? ` on ${dateLabel}` : " in the last check"}. Subscribe to get alerted.`}
        </p>
        <button onClick={() => setDismissed(true)} className="hidden sm:flex absolute right-3 top-1/2 -translate-y-1/2 p-1 hover:bg-white/10 rounded transition-colors" aria-label="Close banner">
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}

function HeroSection({ onScrollToSearch }: { onScrollToSearch: () => void }) {
  return (
    <section className="relative overflow-hidden bg-gradient-to-b from-slate-950 via-slate-900 to-slate-950 text-white">
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_top,_var(--tw-gradient-stops))] from-indigo-900/20 via-transparent to-transparent" />
      <div className="relative max-w-4xl mx-auto px-4 py-16 sm:py-24 text-center">
        <p className="text-xs font-bold tracking-wide uppercase text-indigo-300 mb-6">
          Automated UK Sponsor Licence Monitoring
        </p>
        <h1 className="editorial-heading text-3xl md:text-4xl mb-6">
          Know When Your Sponsor's Licence Status Changes
        </h1>
        <p className="text-base sm:text-lg text-slate-300 max-w-2xl mx-auto mb-10 leading-relaxed">
          The Home Office updates the sponsor register every night. We check it weeknights (~00:30 UTC) and send a digest — Starter same-day 18:00 UTC, Pro twice-daily 07:00 &amp; 19:00 UTC. No weekend checks; Monday covers Fri–Sun.
        </p>
        <div className="flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-4">
          <Button
            size="lg"
            onClick={onScrollToSearch}
            className="bg-white text-slate-900 hover:bg-slate-100 font-bold text-base px-8 py-6 rounded-xl shadow-lg shadow-white/10 w-full sm:w-auto"
          >
            <ShieldCheck className="w-5 h-5 mr-2" />
            <span>Search &amp; Start Monitoring (Free)</span>
          </Button>
        </div>
        <p className="text-xs text-slate-400 mt-6">
          Free: 1 watch with next-morning email digest only, no card required. Starter/Pro get same-day/twice-daily digests. CheckByAI is not affiliated with the UK Home Office or UKVI. Always verify on GOV.UK and seek immigration advice.
        </p>
      </div>
    </section>
  );
}

function ProofBar() {
  const { data, isLoading, counts } = useDailyDigest();

  const formattedDate = data?.date
    ? new Date(data.date + "T00:00:00").toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
      })
    : null;

  const changesText = (() => {
    if (!data?.available) return null;
    const { removed, updated, added } = counts;
    const parts: string[] = [];
    if (removed > 0) parts.push(`${removed} revoked`);
    if (updated > 0) parts.push(`${updated} updated`);
    if (added > 0) parts.push(`${added} new`);
    return parts.length > 0 ? parts.join(", ") : "No changes";
  })();

  return (
    <section className="bg-slate-900 border-y border-slate-800">
      <div className="max-w-4xl mx-auto px-4 py-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-0 sm:divide-x sm:divide-slate-700 text-center">
          <div className="px-4">
            {isLoading ? (
              <Skeleton className="h-8 w-24 mx-auto bg-slate-700 mb-1" />
            ) : (
              <p className="text-2xl font-bold text-white">
                {data?.activeSponsors ? data.activeSponsors.toLocaleString() : "—"}
              </p>
            )}
            <p className="text-sm text-slate-300 mt-0.5">Active licensed sponsors</p>
          </div>
          <div className="px-4">
            {isLoading ? (
              <Skeleton className="h-8 w-40 mx-auto bg-slate-700 mb-1" />
            ) : (
              <p className="text-2xl font-bold text-red-400">
                {changesText ?? "—"}
              </p>
            )}
            <p className="text-sm text-slate-300 mt-0.5">Changes detected</p>
          </div>
          <div className="px-4">
            {isLoading ? (
              <Skeleton className="h-8 w-28 mx-auto bg-slate-700 mb-1" />
            ) : (
              <p className="text-2xl font-bold text-emerald-400">
                {formattedDate ?? "—"}
              </p>
            )}
            <p className="text-sm text-slate-300 mt-0.5">
              Last checked{" "}
              <Link
                href="/sponsor-changes"
                className="inline-flex items-center gap-1 text-emerald-400 font-medium hover:text-emerald-300 transition-colors"
              >
                View Changes <ArrowRight className="w-3 h-3" />
              </Link>
            </p>
          </div>
        </div>
      </div>
    </section>
  );
}

function ManualVsAutomated() {
  const [, setLocation] = useLocation();
  return (
    <section className="py-16 sm:py-20 bg-slate-50 dark:bg-slate-950/50">
      <div className="max-w-4xl mx-auto px-4">
        <h2 className="text-2xl sm:text-3xl font-bold text-center text-foreground mb-4">Stop Checking Manually</h2>
        <p className="text-center text-muted-foreground mb-12 max-w-xl mx-auto">Manual checking takes 4 minutes per day. That is 24 hours per year. The Starter plan costs less than 82p per day.</p>

        <div className="grid md:grid-cols-2 gap-6">
          <Card className="border-red-200 dark:border-red-900 bg-red-50/50 dark:bg-red-950/20">
            <CardContent className="py-6">
              <div className="flex items-center gap-2 mb-4">
                <div className="w-8 h-8 rounded-lg bg-red-100 dark:bg-red-900/50 flex items-center justify-center"><XCircle className="w-4 h-4 text-red-600" /></div>
                <h3 className="font-bold text-foreground">The Old Way: Checking Manually</h3>
              </div>
              <ul className="space-y-3 text-sm text-muted-foreground">
                <li className="flex items-start gap-2"><ChevronRight className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />Download CSV from gov.uk</li>
                <li className="flex items-start gap-2"><ChevronRight className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />Open 40,000-row spreadsheet</li>
                <li className="flex items-start gap-2"><ChevronRight className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />Ctrl+F search your company</li>
                <li className="flex items-start gap-2"><ChevronRight className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />Repeat daily for months</li>
              </ul>
              <div className="mt-5 p-3 bg-red-100 dark:bg-red-900/30 rounded-lg border border-red-200 dark:border-red-800">
                <p className="text-sm font-bold text-red-700 dark:text-red-300">Result: You miss the change. Visa refused.</p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-emerald-200 dark:border-emerald-900 bg-emerald-50/50 dark:bg-emerald-950/20 ring-2 ring-emerald-500/20">
            <CardContent className="py-6">
              <div className="flex items-center gap-2 mb-4">
                <div className="w-8 h-8 rounded-lg bg-emerald-100 dark:bg-emerald-900/50 flex items-center justify-center"><CheckCircle className="w-4 h-4 text-emerald-600" /></div>
                <h3 className="font-bold text-foreground">Your Way: Automated Alerts</h3>
              </div>
              <ul className="space-y-3 text-sm text-muted-foreground">
                <li className="flex items-start gap-2"><CheckCircle className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />Add company to watchlist</li>
                <li className="flex items-start gap-2"><CheckCircle className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />We check the register every weeknight (~00:30 UTC)</li>
                <li className="flex items-start gap-2"><CheckCircle className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />{ALERT_TIMING_SHORT.pro} on Pro, or {ALERT_TIMING_SHORT.starter.toLowerCase()} on Starter</li>
                <li className="flex items-start gap-2"><CheckCircle className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />Take action before letter arrives</li>
              </ul>
              <div className="mt-5 p-3 bg-emerald-100 dark:bg-emerald-900/30 rounded-lg border border-emerald-200 dark:border-emerald-800">
                <p className="text-sm font-bold text-emerald-700 dark:text-emerald-300">Result: Switch employers in time. Visa saved.</p>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="text-center mt-8">
          <Button onClick={() => setLocation("/pricing")} className="bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 font-bold px-8 py-5 rounded-xl">
            <ShieldCheck className="w-5 h-5 mr-2" />Get Automated Alerts
          </Button>
        </div>
      </div>
    </section>
  );
}

function FeatureBlocks() {
  return (
    <section className="py-16 sm:py-20">
      <div className="max-w-4xl mx-auto px-4 space-y-12">
        <div className="grid md:grid-cols-3 gap-8">
          <Card className="border-slate-200 dark:border-slate-800">
            <CardContent className="py-6">
              <div className="w-10 h-10 rounded-xl bg-red-100 dark:bg-red-900/30 flex items-center justify-center mb-4"><Timer className="w-5 h-5 text-red-600" /></div>
              <h3 className="text-lg font-bold text-foreground mb-2">The 12-Hour Advantage</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                When a licence is revoked, we check the register at ~00:30 UTC. Letters are posted the next morning. Pro subscribers get their email and text alert from 07:00 UTC. You have hours to pivot before your employer even knows.
              </p>
            </CardContent>
          </Card>

          <Card className="border-slate-200 dark:border-slate-800">
            <CardContent className="py-6">
              <div className="w-10 h-10 rounded-xl bg-amber-100 dark:bg-amber-900/30 flex items-center justify-center mb-4"><FileSearch className="w-5 h-5 text-amber-600" /></div>
              <h3 className="text-lg font-bold text-foreground mb-2">See If They Were Ever Suspended</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                We keep 90 days of history. See if your employer was downgraded to B-rating last month (a warning sign). Free search only shows today's status.
              </p>
            </CardContent>
          </Card>

          <Card className="border-slate-200 dark:border-slate-800">
            <CardContent className="py-6">
              <div className="w-10 h-10 rounded-xl bg-blue-100 dark:bg-blue-900/30 flex items-center justify-center mb-4"><Wifi className="w-5 h-5 text-blue-600" /></div>
              <h3 className="text-lg font-bold text-foreground mb-2">Emails Get Missed. Texts Get Read.</h3>
              <p className="text-sm text-muted-foreground leading-relaxed">
                We send email and text alerts, so if you miss one you still have the other.
              </p>
            </CardContent>
          </Card>
        </div>
      </div>
    </section>
  );
}

function SocialProof() {
  const { data: changesData } = useQuery<{ changes: SponsorChange[]; totalCount: number }>({
    queryKey: ["/api/sponsor-changes"],
    staleTime: STALE_TIMES.INFREQUENT,
    refetchInterval: STALE_TIMES.INFREQUENT,
    refetchOnWindowFocus: true,
  });

  const recentChange = changesData?.changes?.find(
    (c) => c.changeType === "REMOVED" || c.changeType === "REMOVED_REVOKED" || c.changeType === "DOWNGRADED",
  );

  const recentAlertText = (() => {
    if (!recentChange) return null;
    const when = recentChange.detectedAt
      ? new Date(recentChange.detectedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })
      : null;
    const detectedSuffix = when ? `, detected ${when}` : "";
    if (recentChange.changeType === "DOWNGRADED") {
      const from = recentChange.previousValue || "A-Rating";
      const to = recentChange.newValue || "B-Rating";
      return `'${recentChange.organisationName}' downgraded from ${from} to ${to}${detectedSuffix}.`;
    }
    return `'${recentChange.organisationName}' licence revoked${detectedSuffix}.`;
  })();

  // The only content left here is live data; with none, render nothing rather than an empty band.
  if (!recentAlertText) return null;

  return (
    <section className="py-12 bg-slate-50 dark:bg-slate-950/50 border-y border-border/50">
      <div className="max-w-4xl mx-auto px-4">
        {recentAlertText && (
          <div className="bg-slate-900 dark:bg-slate-800 text-white rounded-xl p-4 flex items-start gap-3">
            <Activity className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5 animate-pulse" />
            <p className="text-sm">
              <span className="font-bold text-emerald-400">Recent change detected:</span>{" "}
              {recentAlertText}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

const TIER_RANK: Record<PlanTier, number> = { free: 0, alert_pass: 1, starter: 1, pro: 2, unlimited: 3, enterprise: 4 };

function PlanCardAction({
  cardTier, userTier, isAuthenticated, onUpgrade, upgradeLabel, upgradeIcon,
}: {
  cardTier: PlanTier;
  userTier: PlanTier;
  isAuthenticated: boolean;
  onUpgrade: () => void;
  upgradeLabel: string;
  upgradeIcon?: React.ReactNode;
}) {
  if (isAuthenticated && userTier === cardTier) {
    return <Button variant="outline" disabled className="w-full opacity-60">Current Plan</Button>;
  }
  if (isAuthenticated && TIER_RANK[userTier] > TIER_RANK[cardTier]) {
    return <Button variant="outline" disabled className="w-full opacity-60">Included in your plan</Button>;
  }
  return (
    <Button onClick={onUpgrade} className="w-full font-bold py-5 text-base">
      {upgradeIcon}{upgradeLabel}
    </Button>
  );
}

function PricingSection({ isAuthenticated, tier }: { isAuthenticated: boolean; tier: PlanTier }) {
  const [, setLocation] = useLocation();
  const goToPricing = () => setLocation("/pricing");
  return (
    <section className="py-16 sm:py-20" id="pricing-section">
      <div className="max-w-4xl mx-auto px-4">
        <h2 className="text-2xl sm:text-3xl font-bold text-center text-foreground mb-2">Choose Your Protection Level</h2>
        <p className="text-center text-muted-foreground mb-12">Keep your visa safe. Cancel anytime.</p>

        <div className="grid md:grid-cols-3 gap-5">
          <Card className="border-amber-300/50 bg-amber-50/30 dark:bg-amber-950/10 dark:border-amber-800/30 grayscale-[40%]">
            <CardContent className="py-6">
              <p className="text-xs font-bold uppercase tracking-wider text-amber-600 mb-2">Free</p>
              <p className="text-3xl font-extrabold text-foreground mb-1">Free</p>
              <p className="text-xs text-muted-foreground mb-6">1 watch · next-morning email digest</p>
              <ul className="space-y-2.5 text-sm mb-6">
                <li className="flex items-center gap-2 text-muted-foreground"><CheckCircle className="w-4 h-4 text-amber-500" />Check today's status</li>
                <li className="flex items-center gap-2 text-foreground"><CheckCircle className="w-4 h-4 text-emerald-500" />1 email alert (next-morning digest)</li>
                <li className="flex items-center gap-2 text-muted-foreground/60"><Lock className="w-4 h-4 text-slate-300 dark:text-slate-600" /><span className="line-through">No text alerts</span></li>
                <li className="flex items-center gap-2 text-muted-foreground/60"><Lock className="w-4 h-4 text-slate-300 dark:text-slate-600" /><span className="line-through">No history</span></li>
              </ul>
              {isAuthenticated && tier === "free" ? (
                <Button variant="outline" disabled className="w-full opacity-60">Current Plan</Button>
              ) : (
                <Button variant="outline" disabled className="w-full opacity-60">{isAuthenticated ? "Included in your plan" : "Free — no signup required"}</Button>
              )}
            </CardContent>
          </Card>

          <Card className="border-primary ring-2 ring-primary/30 relative shadow-lg shadow-primary/10">
            <div className="absolute -top-3 left-1/2 -translate-x-1/2">
              <Badge className="bg-primary text-primary-foreground font-bold text-xs uppercase tracking-wider px-3 py-1 shadow-sm">Best Value</Badge>
            </div>
            <CardContent className="py-6">
              <p className="text-xs font-bold uppercase tracking-wider text-primary mb-2">Alert Pass</p>
              <div className="mb-1">
                <span className="text-3xl font-extrabold text-foreground">£29.99</span>
                <span className="text-sm text-muted-foreground">/year</span>
              </div>
              <p className="text-xs text-muted-foreground mb-6">Or £4.99/month — <button onClick={goToPricing} className="underline font-semibold">see plans</button></p>
              <ul className="space-y-2.5 text-sm mb-6">
                <li className="flex items-center gap-2 text-foreground"><CheckCircle className="w-4 h-4 text-emerald-500" />Monitor up to 3 employers</li>
                <li className="flex items-center gap-2 text-foreground"><CheckCircle className="w-4 h-4 text-emerald-500" />Email + text alerts</li>
                                <li className="flex items-center gap-2 text-foreground"><CheckCircle className="w-4 h-4 text-emerald-500" />{ALERT_TIMING_SHORT.alert_pass}</li>
              </ul>
              <PlanCardAction
                cardTier="starter"
                userTier={tier}
                isAuthenticated={isAuthenticated}
                onUpgrade={goToPricing}
                upgradeLabel="Get Alerts"
                upgradeIcon={<Zap className="w-4 h-4 mr-2" />}
              />
            </CardContent>
          </Card>

          <Card className="border-slate-300 dark:border-slate-700">
            <CardContent className="py-6">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-600 dark:text-slate-400 mb-2">Pro</p>
              <div className="mb-1">
                <span className="text-3xl font-extrabold text-foreground">£49.99</span>
                <span className="text-sm text-muted-foreground">/month</span>
              </div>
              <p className="text-xs text-muted-foreground mb-6">Alert Pass Pro, 5 companies — <button onClick={goToPricing} className="underline font-semibold">see plans</button></p>
              <ul className="space-y-2.5 text-sm mb-6">
                <li className="flex items-center gap-2 text-foreground"><CheckCircle className="w-4 h-4 text-slate-600 dark:text-slate-400" />Monitor 5 companies</li>
                <li className="flex items-center gap-2 text-foreground"><CheckCircle className="w-4 h-4 text-slate-600 dark:text-slate-400" />Email + text</li>
                <li className="flex items-center gap-2 text-foreground"><CheckCircle className="w-4 h-4 text-slate-600 dark:text-slate-400" />90-day history — prove timing for visa records</li>
                <li className="flex items-center gap-2 text-foreground"><CheckCircle className="w-4 h-4 text-slate-600 dark:text-slate-400" />{ALERT_TIMING_SHORT.pro}</li>
                <li className="flex items-center gap-2 text-foreground"><CheckCircle className="w-4 h-4 text-slate-600 dark:text-slate-400" />5 CoS document checks/month included</li>
              </ul>
              <PlanCardAction
                cardTier="pro"
                userTier={tier}
                isAuthenticated={isAuthenticated}
                onUpgrade={goToPricing}
                upgradeLabel="Get Pro Protection"
              />
            </CardContent>
          </Card>
        </div>

        <p className="text-center text-xs text-muted-foreground mt-6">
          Cancel anytime. If you do not receive an alert within 30 days and want to cancel, we refund 100%.
        </p>
      </div>
    </section>
  );
}

function FAQSection() {
  return (
    <section className="py-16 sm:py-20 bg-slate-50 dark:bg-slate-950/50">
      <div className="max-w-2xl mx-auto px-4">
        <h2 className="text-2xl sm:text-3xl font-bold text-center text-foreground mb-10">What If...</h2>
        <Accordion type="single" collapsible className="space-y-2">
          <AccordionItem value="q1" className="border rounded-xl px-4 bg-white dark:bg-slate-900">
            <AccordionTrigger className="text-sm font-semibold text-foreground hover:no-underline py-4">
              What if my company is revoked while I sleep?
            </AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground pb-4">
              You wake up to our alert, not a rejection letter. You can immediately stop your visa application or find new employment before the Home Office updates your employer.
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="q2" className="border rounded-xl px-4 bg-white dark:bg-slate-900">
            <AccordionTrigger className="text-sm font-semibold text-foreground hover:no-underline py-4">
              Is this legal/official?
            </AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground pb-4">
              We monitor the official public register published by the UK Home Office. We are not affiliated with the Home Office, which is why we can alert you faster than their bureaucratic process.
            </AccordionContent>
          </AccordionItem>
          <AccordionItem value="q3" className="border rounded-xl px-4 bg-white dark:bg-slate-900">
            <AccordionTrigger className="text-sm font-semibold text-foreground hover:no-underline py-4">
              Can I just check myself for free?
            </AccordionTrigger>
            <AccordionContent className="text-sm text-muted-foreground pb-4">
              Yes, but you must remember to check every single night. Most people check once, forget, and find out too late. We are your insurance policy against forgetfulness.
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </div>
    </section>
  );
}

function MobileStickyBar() {
  const [, setLocation] = useLocation();
  const [visible, setVisible] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const onScroll = () => setVisible(window.scrollY > 600);
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  if (dismissed || !visible) return null;

  return (
    <div className="fixed bottom-0 left-0 right-0 z-50 sm:hidden bg-slate-900 border-t border-slate-700 px-4 py-3 flex items-center justify-between gap-2 shadow-2xl">
      <Button onClick={() => setLocation("/pricing")} className="flex-1 bg-primary hover:bg-primary/90 text-primary-foreground font-bold py-5 text-sm rounded-lg">
        <ShieldCheck className="w-4 h-4 mr-2" />Get Alerts from £4.99/mo
      </Button>
      <button onClick={() => setDismissed(true)} className="p-2 text-slate-400 hover:text-white" aria-label="Dismiss">
        <X className="w-4 h-4" />
      </button>
    </div>
  );
}

function SearchResultActionButton({ result, isAuthenticated, isFreeUser, isAtWatchLimit, isAdded, isAdding, onAddWatch, onUpgradeClick }: Readonly<{
  result: SponsorSearchResult;
  isAuthenticated: boolean;
  isFreeUser: boolean;
  isAtWatchLimit: boolean;
  isAdded: boolean;
  isAdding: boolean;
  onAddWatch: (result: SponsorSearchResult) => void;
  onUpgradeClick: (organisationName: string) => void;
}>) {
  if (!isAuthenticated) {
    return (
      <Button size="sm" onClick={() => onAddWatch(result)} className="bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 text-xs font-bold" aria-label={`Log in to monitor ${result.organisationName}`}>
        <Lock className="w-3.5 h-3.5 mr-1" />Log in to Monitor
      </Button>
    );
  }
  if (isFreeUser && !isAdded && isAtWatchLimit) {
    return (
      <Button size="sm" onClick={() => onUpgradeClick(result.organisationName)} className="bg-slate-900 hover:bg-slate-800 text-white dark:bg-white dark:text-slate-900 dark:hover:bg-slate-100 text-xs font-bold">
        <Lock className="w-3.5 h-3.5 mr-1" />Upgrade to Monitor
      </Button>
    );
  }
  if (isAdded) {
    return <Button size="sm" variant="secondary" disabled title="You're monitoring this company — manage alert channels in your watchlist below"><Shield className="w-4 h-4 mr-1" />Watching</Button>;
  }
  return (
    <Button size="sm" variant="default" disabled={isAdding} onClick={() => onAddWatch(result)}>
      {isAdding ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Plus className="w-4 h-4 mr-1" />}Add to Watchlist
    </Button>
  );
}

export default function SponsorMonitor() {
  const urlParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : new URLSearchParams();
  const urlQ = urlParams.get("q") || urlParams.get("company") || "";
  const pendingAddWatchCompany = urlParams.get("addWatch") === "1" ? urlParams.get("company") : null;
  const [searchQuery, setSearchQuery] = useState(urlQ);
  const [autoAddAttempted, setAutoAddAttempted] = useState(false);
  const [, setLocation] = useLocation();
  const { user, isAuthenticated, isLoading: authLoading } = useAuth();
  const { toast } = useToast();
  const debouncedQuery = useDebounce(searchQuery, 300);
  const [addedCompanies, setAddedCompanies] = useState<Set<string>>(new Set());
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyTarget, setHistoryTarget] = useState<{ fingerprint: string; name: string } | null>(null);
  const [intelligenceTarget, setIntelligenceTarget] = useState<{ fingerprint: string; name: string } | null>(null);
  const [alertAddOnOpen, setAlertAddOnOpen] = useState(false);
  const [alertAddOnCompany, setAlertAddOnCompany] = useState<string>("");
  const searchRef = useRef<HTMLDivElement>(null);

  const tier: PlanTier = resolveTier(user?.subscriptionStatus);
  // While the auth query is still in flight, don't default to "free" — that
  // window is exactly when a real paid user can flash as free (and vice
  // versa). Both flags stay false until auth has definitively resolved.
  const isFreeUser = !authLoading && (!isAuthenticated || tier === "free");
  const isProUser = !authLoading && isAuthenticated && (tier === "pro" || tier === "unlimited" || tier === "enterprise");
  const shouldSearch = debouncedQuery.trim().length >= 3;
  const [freeSearch, dispatchFreeSearch] = useReducer(
    freeSearchReducer<SponsorSearchResult>,
    undefined,
    initialFreeSearchState<SponsorSearchResult>,
  );
  const {
    results: freeSearchResults,
    loading: freeSearchLoading,
    limitReached: freeSearchLimitReached,
    done: freeSearchDone,
  } = freeSearch;

  const scrollToSearch = useCallback(() => {
    searchRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    setTimeout(() => {
      const input = searchRef.current?.querySelector("input");
      input?.focus();
    }, 500);
  }, []);

  const {
    data: searchData, isLoading: searchLoading, isFetching: searchFetching, error: searchError,
  } = useQuery<PagedSearchResponse>({
    queryKey: ["/api/sponsors/search", debouncedQuery],
    queryFn: async () => {
      const res = await fetch(`/api/sponsors/search?q=${encodeURIComponent(debouncedQuery.trim())}`, { credentials: "include" });
      const envelope = await res.json().catch(() => ({}));
      if (!res.ok) { throw new Error(envelope.error || envelope.message || "Search failed"); }
      return unwrapApiEnvelope<PagedSearchResponse>(envelope);
    },
    enabled: shouldSearch && isAuthenticated,
    staleTime: 30 * 1000,
    retry: false,
  });
  const searchResults = searchData?.results;

  useEffect(() => {
    if (!shouldSearch || isAuthenticated) {
      // Clears loading as well: a request cancelled by this change never reaches its
      // own settle step, so without this the spinner could stay on indefinitely.
      dispatchFreeSearch({ type: 'reset' });
      return;
    }
    let cancelled = false;
    const doFreeSearch = async () => {
      dispatchFreeSearch({ type: 'start' });
      try {
        const res = await fetch(`/api/sponsors/free-search?q=${encodeURIComponent(debouncedQuery.trim())}`);
        if (cancelled) return;
        const envelope = await res.json();
        if (cancelled) return;
        if (res.status === 429) {
          dispatchFreeSearch({ type: 'rateLimited' });
        } else if (res.ok) {
          const data = unwrapApiEnvelope<{ results?: any[] }>(envelope);
          dispatchFreeSearch({ type: 'succeeded', results: data.results || [] });
        } else {
          dispatchFreeSearch({ type: 'ignored' });
        }
      } catch {
        if (!cancelled) dispatchFreeSearch({ type: 'failed' });
      }
    };
    doFreeSearch();
    return () => { cancelled = true; };
  }, [debouncedQuery, shouldSearch, isAuthenticated]);

  const {
    data: watches, isLoading: watchesLoading, error: watchesError,
  } = useQuery<WatchEntry[]>({
    queryKey: ["/api/watches"],
    enabled: isAuthenticated,
  });

  const activeWatches = watches?.filter((w) => w.isActive) ?? [];
  const pausedWatches = watches?.filter((w) => !w.isActive) ?? [];
  const isPaymentPastDue = isPastDue(user?.subscriptionStatus);

  // Job alert preferences (Pro users only)
  const { data: jobAlertPrefs, isLoading: jobPrefsLoading } = useQuery<{fingerprint: string; enabled: boolean}[]>({
    queryKey: ["/api/job-alert-preferences"],
    enabled: isProUser,
  });
  const jobAlertPrefMap = new Map((jobAlertPrefs ?? []).map((p) => [p.fingerprint, p.enabled]));

  const toggleJobAlertMutation = useMutation({
    mutationFn: async ({ fingerprint, enabled }: { fingerprint: string; enabled: boolean }) => {
      const res = await apiRequest("POST", "/api/job-alert-preferences", { fingerprint, enabled });
      if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.message || "Failed"); }
      return res.json();
    },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/job-alert-preferences"] }); },
    onError: (error: Error) => { toast({ title: "Could not update job alerts", description: error.message, variant: "destructive" }); },
  });

  const addWatchMutation = useMutation({
    mutationFn: async (company: SponsorSearchResult) => {
      const res = await apiRequest("POST", "/api/watches", { organisation_name: company.organisationName, town_city: company.townCity, fingerprint: company.fingerprint });
      return res.json();
    },
    onSuccess: (_data, company) => {
      setAddedCompanies((prev) => new Set(prev).add(company.organisationName));
      queryClient.invalidateQueries({ queryKey: ["/api/watches"] });
      const added = watchAddedToastCopy(tier, user?.email, company.organisationName);
      toast({ title: added.title, description: added.description });
    },
    onError: (error: Error, company) => {
      const msg = error.message || "";
      if (msg.includes("Upgrade") || msg.includes("upgrade")) {
        toast({ title: "Upgrade required", description: msg, variant: "destructive", action: <Button variant="outline" size="sm" onClick={() => setLocation("/pricing")} className="shrink-0">Upgrade</Button> });
      } else if (msg.includes("limit") || msg.includes("maximum")) {
        toast({ title: "Watch limit reached", description: "Upgrade to monitor more companies.", variant: "destructive", action: <Button variant="outline" size="sm" onClick={() => setLocation("/pricing")} className="shrink-0">Upgrade</Button> });
      } else if (msg.includes("already watching") || msg.includes("reactivated")) {
        toast({ title: "Already watching", description: msg.includes("reactivated") ? "Your watch has been reactivated." : `Already watching ${company.organisationName}.` });
        setAddedCompanies((prev) => new Set(prev).add(company.organisationName));
      } else {
        toast({ title: "Could not add to watchlist", description: msg || "Something went wrong.", variant: "destructive" });
      }
    },
  });

  const removeWatchMutation = useMutation({
    mutationFn: async (watchId: number) => { const res = await apiRequest("DELETE", `/api/watches/${watchId}`); return res.json(); },
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["/api/watches"] }); toast({ title: "Removed from watchlist", description: "You will no longer receive alerts for this company." }); },
    onError: () => { toast({ title: "Could not remove", description: "Something went wrong.", variant: "destructive" }); },
  });

  const handleAddWatch = useCallback((company: SponsorSearchResult) => {
    if (!isAuthenticated) {
      // No account yet: send through the existing email-OTP login flow (it already
      // handles CAPTCHA/verification) and come straight back here to finish adding
      // the watch — free tier allows 1 company, no plan purchase required.
      const returnTo = `/sponsor-monitor?company=${encodeURIComponent(company.organisationName)}&addWatch=1`;
      setLocation(`/login?redirect=${encodeURIComponent(returnTo)}`);
      return;
    }
    addWatchMutation.mutate(company);
  }, [isAuthenticated, setLocation, addWatchMutation]);

  const openHistory = useCallback((fingerprint: string, name: string) => {
    setHistoryTarget({ fingerprint, name });
    setHistoryOpen(true);
  }, []);

  const effectiveResults = isAuthenticated ? searchResults : freeSearchResults;
  const effectiveLoading = isAuthenticated ? searchLoading : freeSearchLoading;
  const effectiveFetching = isAuthenticated ? searchFetching : freeSearchLoading;
  const hasSearchResults = effectiveResults && effectiveResults.length > 0;

  // After returning from the login redirect in handleAddWatch, finish adding
  // the company the user originally selected — without this they'd land back
  // on an empty search page and have to redo the whole flow.
  useEffect(() => {
    if (!pendingAddWatchCompany || autoAddAttempted || !isAuthenticated || authLoading) return;
    const match = effectiveResults?.find(
      (r) => r.organisationName.toLowerCase() === pendingAddWatchCompany.toLowerCase(),
    );
    if (match) {
      setAutoAddAttempted(true);
      addWatchMutation.mutate(match);
    }
  }, [pendingAddWatchCompany, autoAddAttempted, isAuthenticated, authLoading, effectiveResults, addWatchMutation]);

  return (
    <PageLayout darkNav>
      <SEOHead
        title="Is Your Employer's Sponsor Licence Still Valid? | Free Check | CheckByAI"
        description="Check any UK employer's sponsor licence status for free. Get alerted if it's revoked, suspended or downgraded, before it affects your visa."
        canonicalUrl="https://checkbyai.net/sponsor-monitor"
        ogTitle="Is Your Employer's Sponsor Licence Still Valid? | Free Check | CheckByAI"
        ogDescription="Check any UK employer's sponsor licence status for free. Get alerted if it's revoked, suspended or downgraded, before it affects your visa."
        breadcrumbs={[
          { name: "Home", url: "https://checkbyai.net/" },
          { name: "Sponsor Monitor", url: "https://checkbyai.net/sponsor-monitor" }
        ]}
        structuredData={{
          "@context": "https://schema.org",
          "@graph": [
            {
              "@type": "WebApplication",
              "name": "UK Sponsor Licence Monitor",
              "description": "Search and monitor the UK Home Office Register of Licensed Sponsors. Get alerted when sponsor licences are revoked.",
              "url": "https://checkbyai.net/sponsor-monitor",
              "applicationCategory": "BusinessApplication",
              "operatingSystem": "Web",
              "offers": { "@type": "Offer", "price": "0", "priceCurrency": "GBP", "description": "Free search, paid alerts from £4.99/mo" },
              "provider": { "@type": "Organization", "name": "CheckByAI", "url": "https://checkbyai.net" }
            },
            {
              "@type": "FAQPage",
              "mainEntity": [
                {
                  "@type": "Question",
                  "name": "How do I check if a company has a UK sponsor licence?",
                  "acceptedAnswer": { "@type": "Answer", "text": "Use CheckByAI's free Sponsor Monitor to search the UK Home Office Register of Licensed Sponsors. Enter any company name to instantly see their licence status, type/rating, and sponsorship routes. One free search per day, unlimited with subscription." }
                },
                {
                  "@type": "Question",
                  "name": "What does it mean if a sponsor licence is revoked?",
                  "acceptedAnswer": { "@type": "Answer", "text": "If a sponsor licence is revoked, a sponsor licence change can affect sponsored workers. Check current GOV.UK guidance for the steps that apply to your situation. CheckByAI sends digest alerts so you can act quickly." }
                },
                {
                  "@type": "Question",
                  "name": "How often is the sponsor register updated?",
                  "acceptedAnswer": { "@type": "Answer", "text": "The UK Home Office updates the Register of Licensed Sponsors regularly. CheckByAI checks for changes daily and detects additions, removals, upgrades, downgrades, and route changes across all licensed sponsors." }
                }
              ]
            }
          ]
        }}
      />

      <StickyAlertBanner />

      <HeroSection onScrollToSearch={scrollToSearch} />
      <LandingDigest />
      <ProofBar />

      <section className="py-12 sm:py-16" ref={searchRef}>
        <div className="max-w-3xl mx-auto px-4">
          <div className="text-center mb-8">
            <h2 className="text-2xl sm:text-3xl font-bold text-foreground mb-2">Check Any Company Right Now (Free)</h2>
            <p className="text-muted-foreground">Search the UK Home Office Register of Licensed Sponsors</p>
          </div>

          <div className="relative mb-2">
            <Label htmlFor="sponsor-search-input" className="sr-only">Search for a company on the UK sponsor register</Label>
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground pointer-events-none" />
            <Input
              id="sponsor-search-input"
              type="text"
              placeholder="e.g., 'Deloitte' or your employer name..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-10 h-14 text-base border-2 border-input focus-visible:ring-primary focus-visible:border-primary"
            />
            {effectiveFetching && <Loader2 className="absolute right-3 top-1/2 -translate-y-1/2 w-5 h-5 text-muted-foreground animate-spin" />}
          </div>

          {!isAuthenticated && !authLoading && freeSearchLimitReached && (
            <Card className="mt-4 border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-700">
              <CardContent className="py-6 text-center">
                <Lock className="w-8 h-8 text-amber-500 mx-auto mb-3" />
                <h3 className="font-bold text-foreground mb-1">Free search limit reached</h3>
                <p className="text-sm text-muted-foreground mb-4">
                  You've used your free search for today. Subscribe for more searches and twice-daily or same-day digest alerts (no instant alerts — weeknight checks ~00:30 UTC).
                </p>
                <div className="flex gap-3 justify-center flex-wrap">
                  <Link href="/pricing">
                    <Button className="bg-primary hover:bg-primary/90 text-primary-foreground rounded-full px-5 font-bold">
                      <Bell className="w-4 h-4 mr-2" />View Plans from £4.99/mo
                    </Button>
                  </Link>
                  <Button variant="outline" onClick={() => setLocation("/login")} className="rounded-full px-5 font-semibold">
                    Sign In
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {searchQuery.trim().length > 0 && searchQuery.trim().length < 3 && (
            <p className="text-sm text-muted-foreground mt-3 text-center">Type at least 3 characters to search</p>
          )}

          {effectiveLoading && shouldSearch && (
            <div className="mt-4 space-y-3">
              {[1, 2, 3].map((i) => (
                <Card key={i}><CardContent className="py-4"><div className="flex items-center justify-between"><div className="space-y-2 flex-1"><Skeleton className="h-5 w-64" /><Skeleton className="h-4 w-40" /><Skeleton className="h-4 w-48" /></div><Skeleton className="h-9 w-32" /></div></CardContent></Card>
              ))}
            </div>
          )}

          {searchError && shouldSearch && isAuthenticated && (
            <Card className="mt-4 border-destructive/30 bg-destructive/5">
              <CardContent className="py-4"><p className="text-sm text-destructive">{(searchError as Error).message?.includes("503") ? "Index is being built. Try again in a moment." : "Unable to search right now."}</p></CardContent>
            </Card>
          )}

          {effectiveResults && effectiveResults.length === 0 && shouldSearch && !effectiveLoading && !freeSearchLimitReached && (isAuthenticated || freeSearchDone) && (
            <div className="mt-8 text-center py-12 px-4 border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-2xl bg-slate-50/50 dark:bg-slate-900/20">
              <div className="relative w-20 h-20 mx-auto mb-6">
                <div className="absolute inset-0 bg-slate-200 dark:bg-slate-800 rounded-full animate-ping opacity-20" />
                <div className="relative w-full h-full bg-white dark:bg-slate-800 rounded-full flex items-center justify-center shadow-lg shadow-slate-200/50 dark:shadow-none border border-slate-100 dark:border-slate-700">
                  <Search className="w-8 h-8 text-slate-400" />
                </div>
              </div>
              <h3 className="text-xl font-bold text-foreground mb-2">No Sponsors Found</h3>
              <p className="text-muted-foreground max-w-sm mx-auto mb-6">
                We couldn't find any exact matches for "{debouncedQuery}" in the UK Home Office register.
              </p>
              <div className="inline-flex flex-col items-start text-sm text-slate-500 dark:text-slate-400 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 shadow-sm text-left">
                <span className="font-semibold text-foreground mb-2 flex items-center gap-2"><Activity className="w-4 h-4 text-primary" />Search Tips:</span>
                <ul className="space-y-2">
                  <li className="flex items-start gap-2"><div className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600 mt-1.5 shrink-0" />Check for spelling errors</li>
                  <li className="flex items-start gap-2"><div className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600 mt-1.5 shrink-0" />Use fewer words (e.g., "Tech" instead of "Tech Solutions Ltd")</li>
                  <li className="flex items-start gap-2"><div className="w-1.5 h-1.5 rounded-full bg-slate-300 dark:bg-slate-600 mt-1.5 shrink-0" />Try removing "Limited" or "Ltd"</li>
                </ul>
              </div>
            </div>
          )}

          {hasSearchResults && (
            <div className="mt-4 space-y-2">
              {isFreeUser && hasSearchResults && (
                <div className="bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 rounded-lg p-3 flex items-start gap-2 mb-3">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                  <p className="text-xs text-red-800 dark:text-red-200">
                    <span className="font-bold">This status is live right now.</span> It can change at midnight tonight. Without monitoring, you will not know.
                  </p>
                </div>
              )}

              <p className="text-sm text-muted-foreground mb-3">
                {isAuthenticated && searchData
                  ? `Showing ${effectiveResults!.length} of ${searchData.total.toLocaleString()} match${searchData.total !== 1 ? "es" : ""}`
                  : `${effectiveResults!.length} result${effectiveResults!.length !== 1 ? "s" : ""} found`}
              </p>
              {effectiveResults!.map((result, index) => {
                const isAdded = addedCompanies.has(result.organisationName) || activeWatches.some(w => w.organisationName === result.organisationName);
                const isAdding = addWatchMutation.isPending && addWatchMutation.variables?.organisationName === result.organisationName;

                return (
                  <Card key={`${result.fingerprint}-${index}`} className={`transition-colors hover:bg-muted/30 ${result.isNew ? "border-l-4 border-l-orange-400" : ""}`}>
                    <CardContent className="py-4">
                      <div className="flex items-start justify-between gap-4">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 mb-1.5 flex-wrap">
                            <Building2 className="w-4 h-4 text-primary shrink-0" />
                            <h3 className="font-semibold text-foreground truncate">{result.organisationName}</h3>
                            <SponsorStatusBadge status={result.status} typeRating={result.typeRating} />
                          </div>
                          {result.isNew && (
                            <p className="text-xs font-semibold text-amber-700 dark:text-amber-400 mb-1.5 flex items-center gap-1">
                              <Zap className="w-3 h-3" aria-hidden="true" /> Recently added to the UK sponsor register
                            </p>
                          )}
                          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
                            {result.townCity && <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5" />{result.townCity}</span>}
                            {result.typeRating && <span className="inline-flex items-center gap-1"><Star className="w-3.5 h-3.5" />{result.typeRating}</span>}
                            {result.route && <span className="inline-flex items-center gap-1"><Route className="w-3.5 h-3.5" />{result.route}</span>}
                          </div>

                          {isFreeUser && (
                            <div className="mt-3 space-y-1.5">
                              <div className="flex items-center gap-2 text-xs text-muted-foreground/60">
                                <Lock className="w-3.5 h-3.5 text-slate-400" />
                                <span>History: <span className="font-medium text-amber-600 dark:text-amber-400">Locked</span> - Upgrade to view</span>
                              </div>
                              <div className="flex items-center gap-2 text-xs text-muted-foreground/60">
                                <Lock className="w-3.5 h-3.5 text-slate-400" />
                                <span>Alert Setting: <span className="font-medium text-amber-600 dark:text-amber-400">Locked</span> - Upgrade to enable</span>
                              </div>
                              <div className="flex items-center gap-2 text-xs text-muted-foreground/60">
                                <Clock className="w-3.5 h-3.5 text-slate-400" />
                                <span>Next Check: Manual only</span>
                              </div>
                            </div>
                          )}

                          <div className="flex items-center gap-3 mt-2 flex-wrap">
                            {result.matchScore > 0 && <Badge variant="secondary" className="text-xs">{result.matchScore}% match</Badge>}
                            <button onClick={() => openHistory(result.fingerprint, result.organisationName)} className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
                              {isFreeUser ? <Lock className="w-3 h-3" /> : <History className="w-3 h-3" />} View History
                            </button>
                            <a href="https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary hover:underline"><ExternalLink className="w-3 h-3" /> Gov.uk</a>
                            <a href={`https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(result.organisationName)}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary hover:underline"><LinkedinIcon className="w-3 h-3" /> LinkedIn</a>
                          </div>
                        </div>
                        <div className="shrink-0">
                          <SearchResultActionButton
                            result={result}
                            isAuthenticated={isAuthenticated}
                            isFreeUser={isFreeUser}
                            isAtWatchLimit={isAtWatchLimit(activeWatches.length, user?.subscriptionStatus)}
                            isAdded={isAdded}
                            isAdding={isAdding}
                            onAddWatch={handleAddWatch}
                            onUpgradeClick={(organisationName) => { setAlertAddOnCompany(organisationName); setAlertAddOnOpen(true); }}
                          />
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                );
              })}
            </div>
          )}
        </div>
      </section>

      <ManualVsAutomated />
      <FeatureBlocks />
      <SocialProof />
      <PricingSection isAuthenticated={isAuthenticated} tier={tier} />
      <FAQSection />

      {isAuthenticated && (
        <section className="py-12 sm:py-16 bg-white dark:bg-background">
          <div className="max-w-3xl mx-auto px-4">
            <div className="flex items-center gap-3 mb-6">
              <Shield className="w-5 h-5 text-primary" />
              <h2 className="text-xl font-bold text-foreground">Your Watchlist</h2>
              {activeWatches.length > 0 && <WatchCountBadge activeCount={activeWatches.length} pausedCount={pausedWatches.length} />}
            </div>

            {isPaymentPastDue && (
              <Card className="mb-4 border-destructive/40 bg-destructive/5" role="alert">
                <CardContent className="py-3 flex items-center gap-3">
                  <AlertTriangle className="w-4 h-4 text-destructive shrink-0" aria-hidden="true" />
                  <p className="text-sm text-destructive">
                    Payment failed — monitoring paused for your watches. <a href="/pro-dashboard/account" className="underline font-semibold">Update payment</a> to resume. Your watches are kept as paused below.
                  </p>
                </CardContent>
              </Card>
            )}

            {isFreeUser && (
              <Card className="mb-4 border-amber-300 bg-amber-50/50 dark:bg-amber-950/20 dark:border-amber-800">
                <CardContent className="py-3 flex items-center gap-3">
                  <Lock className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
                  <p className="text-sm text-amber-800 dark:text-amber-200">
                    {activeWatches.length > 0
                      ? <>Free: 1 watch with next-morning email digest to {user?.email || 'your email'}. <a href="/pricing" className="underline font-semibold hover:no-underline text-primary">Upgrade</a> for more companies and same-day/twice-daily channels.</>
                      : <>Free: monitor 1 company with next-morning email digest, no card required. <a href="/pricing" className="underline font-semibold hover:no-underline text-primary">Upgrade</a> for more companies and faster channels.</>}
                  </p>
                </CardContent>
              </Card>
            )}

            {watchesLoading && (
              <div className="space-y-4">{[1, 2].map((i) => (<Card key={i}><CardContent className="py-5"><div className="space-y-3"><div className="flex items-center justify-between"><Skeleton className="h-6 w-56" /><Skeleton className="h-6 w-28" /></div><Skeleton className="h-4 w-36" /><Skeleton className="h-4 w-44" /></div></CardContent></Card>))}</div>
            )}

            {watchesError && !watchesLoading && (
              <Card className="border-destructive/30 bg-destructive/5"><CardContent className="py-4 flex items-center gap-3"><AlertTriangle className="w-5 h-5 text-destructive shrink-0" /><p className="text-sm text-destructive">Unable to load your watchlist right now.</p></CardContent></Card>
            )}

            {!watchesLoading && !watchesError && activeWatches.length === 0 && (
              <div className="text-center py-16 px-4 border-2 border-dashed border-slate-200 dark:border-slate-800 rounded-3xl bg-slate-50/50 dark:bg-slate-900/20">
                <div className="w-24 h-24 mx-auto mb-6 relative">
                  <div className="absolute inset-0 bg-primary/10 rounded-full animate-pulse blur-xl" />
                  <div className="relative w-full h-full bg-white dark:bg-slate-800 rounded-full flex items-center justify-center shadow-xl shadow-primary/5 border border-primary/10">
                    <Eye className="w-10 h-10 text-primary" />
                  </div>
                </div>
                <h3 className="text-2xl font-bold text-foreground mb-3">Your Watchlist is Empty</h3>
                <p className="text-muted-foreground max-w-md mx-auto mb-8 leading-relaxed">
                  {isFreeUser
                    ? "Your free plan includes 1 company with a next-morning email digest at no cost. Search for your employer above and click 'Add to Watchlist' to get started."
                    : "Search for your employer above and click 'Add to Watchlist'. We check weeknights ~00:30 UTC and send a digest (Starter 18:00 UTC, Pro 07:00 & 19:00 UTC). No weekend checks."}
                </p>
                <Button size="lg" className="bg-primary text-primary-foreground hover:bg-primary/90 shadow-lg shadow-primary/25 rounded-full font-bold px-8 h-12" onClick={scrollToSearch}>
                  <Search className="w-5 h-5 mr-2" />Start Searching
                </Button>
              </div>
            )}

            <AnimatePresence mode="popLayout">
              {activeWatches.map((watch, index) => {
                const isRemoving = removeWatchMutation.isPending && removeWatchMutation.variables === watch.id;
                return (
                  <motion.div key={watch.id} layout initial={{ opacity: 0, y: 20, scale: 0.97 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -10, scale: 0.97 }} transition={{ ...spring, delay: index * 0.05 }} className="mb-4">
                    <Card className="overflow-hidden">
                      <CardContent className="py-5">
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-3 mb-2 flex-wrap">
                              <h3 className="text-lg font-bold text-foreground">{watch.organisationName}</h3>
                              {getWatchStatusBadge(watch.currentStatus)}
                            </div>
                            <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-sm text-muted-foreground mb-1">
                              {watch.townCity && <span className="inline-flex items-center gap-1"><MapPin className="w-3.5 h-3.5" />{watch.townCity}</span>}
                              {watch.currentStatus?.route && <span className="inline-flex items-center gap-1"><Route className="w-3.5 h-3.5" />{watch.currentStatus.route}</span>}
                              <span className="inline-flex items-center gap-1"><CalendarDays className="w-3.5 h-3.5" />Watching since {formatDate(watch.createdAt)}</span>
                            </div>
                            {(watch.currentStatus?.status === "REMOVED_REVOKED" || watch.currentStatus?.status === "NOT_LISTED") && (
                              <p className="text-xs text-destructive font-semibold flex items-center gap-1 mt-1" role="alert">
                                <Bell className="w-3 h-3 shrink-0" aria-hidden="true" />
                                Licence revoked — removed from register. You&apos;ll be alerted if they reapply.
                              </p>
                            )}
                            <div className="flex items-center gap-3 mt-2 flex-wrap">
                              {watch.fingerprint && <button onClick={() => openHistory(watch.fingerprint!, watch.organisationName)} aria-label={`View history for ${watch.organisationName}`} className="inline-flex items-center gap-1 text-xs text-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded"><History className="w-3 h-3" aria-hidden="true" /> View History</button>}
                              {isProUser && watch.fingerprint && (
                                <button onClick={() => setIntelligenceTarget({ fingerprint: watch.fingerprint!, name: watch.organisationName })} className="inline-flex items-center gap-1 text-xs font-medium text-violet-600 dark:text-violet-400 hover:underline">
                                  <BarChart3 className="w-3 h-3" aria-hidden="true" /> Company Intel
                                </button>
                              )}
                              <a href="https://www.gov.uk/government/publications/register-of-licensed-sponsors-workers" target="_blank" rel="noopener noreferrer" aria-label={`Open GOV.UK register for ${watch.organisationName} (new tab)`} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary hover:underline"><ExternalLink className="w-3 h-3" aria-hidden="true" /> Gov.uk</a>
                              <a href={`https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(watch.organisationName)}`} target="_blank" rel="noopener noreferrer" aria-label={`Search ${watch.organisationName} on LinkedIn (new tab)`} className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary hover:underline"><LinkedinIcon className="w-3 h-3" aria-hidden="true" /> LinkedIn</a>
                            </div>

                            {/* Job Alert Toggle — Pro users only */}
                            {isProUser && watch.fingerprint && (
                              <div className="mt-3 pt-3 border-t border-border/40">
                                <div className="flex items-center justify-between gap-3">
                                  <div className="flex items-center gap-2">
                                    <Briefcase className="w-3.5 h-3.5 text-violet-500" />
                                    <span className="text-xs font-medium text-foreground">Job Opening Alerts</span>
                                    <Badge className="text-xs px-1.5 py-0 bg-violet-100 text-violet-700 border-violet-200 dark:bg-violet-950 dark:text-violet-300 dark:border-violet-800">Pro</Badge>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    {toggleJobAlertMutation.isPending && toggleJobAlertMutation.variables?.fingerprint === watch.fingerprint
                                      ? <Loader2 className="w-3.5 h-3.5 animate-spin text-muted-foreground" />
                                      : null}
                                    <Switch
                                      id={`job-alert-${watch.id}`}
                                      checked={jobAlertPrefMap.get(watch.fingerprint!) ?? false}
                                      disabled={jobPrefsLoading || toggleJobAlertMutation.isPending}
                                      onCheckedChange={(v) => toggleJobAlertMutation.mutate({ fingerprint: watch.fingerprint!, enabled: v })}
                                    />
                                  </div>
                                </div>
                                <p className="text-xs text-muted-foreground mt-1.5 ml-5">
                                  {jobAlertPrefMap.get(watch.fingerprint!) ? (
                                    <span className="text-emerald-600 dark:text-emerald-400 font-medium">✓ Enabled: we'll email you new job openings nightly</span>
                                  ) : (
                                    "Get nightly digests of new job openings from LinkedIn, Indeed, CV-Library & more"
                                  )}
                                </p>
                              </div>
                            )}
                            {!isProUser && isAuthenticated && !isFreeUser && watch.fingerprint && (
                              <div className="mt-3 pt-3 border-t border-border/40 flex items-center gap-2 text-xs text-muted-foreground">
                                <Lock className="w-3.5 h-3.5 text-slate-400" />
                                <span>Job alerts: <a href="/pricing" className="text-primary underline hover:no-underline font-medium">Upgrade to Pro</a> to enable</span>
                              </div>
                            )}
                          </div>
                          <Button size="sm" variant="ghost" className="text-muted-foreground hover:text-destructive shrink-0" disabled={isRemoving} onClick={() => removeWatchMutation.mutate(watch.id)} aria-label={`Remove ${watch.organisationName} from watchlist`}>
                            {isRemoving ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : <Trash2 className="w-4 h-4" aria-hidden="true" />}<span className="sr-only">Remove {watch.organisationName}</span>
                          </Button>
                        </div>
                        {(watch.recentChanges?.length ?? 0) > 0 && (
                          <div className="mt-4 pt-4 border-t border-border/50">
                            <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-3">Recent Changes</p>
                            <div className="relative pl-4">
                              <div className="absolute left-[7px] top-1 bottom-1 w-px bg-border" />
                              <div className="space-y-3">
                                {watch.recentChanges.map((change) => (
                                  <div key={change.id} className="relative flex items-start gap-3">
                                    <div className="absolute -left-4 top-0.5 w-[15px] h-[15px] rounded-full bg-background border-2 border-border flex items-center justify-center">{getChangeIcon(change.changeType)}</div>
                                    <div className="ml-4">
                                      <p className="text-sm font-medium text-foreground">{getEventLabel(change.changeType, change.previousValue, change.newValue)}</p>
                                      <p className="text-xs text-muted-foreground">{formatDate(change.detectedAt)}</p>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            </div>
                          </div>
                        )}
                      </CardContent>
                    </Card>
                  </motion.div>
                );
              })}
            </AnimatePresence>

            {pausedWatches.length > 0 && (
              <div className="mt-6">
                <h3 className="text-sm font-bold text-muted-foreground uppercase tracking-wider mb-3">
                  Paused / Inactive ({pausedWatches.length}) — not monitored
                </h3>
                <div className="space-y-3">
                  {pausedWatches.map((watch) => (
                    <Card key={watch.id} className="border-dashed opacity-80">
                      <CardContent className="py-4 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-foreground truncate">{watch.organisationName}</p>
                          <p className="text-xs text-muted-foreground">Paused — resume or upgrade to resume monitoring. Not currently checked.</p>
                        </div>
                        <Button size="sm" variant="outline" onClick={() => setLocation('/pricing')} aria-label={`Resume monitoring ${watch.organisationName} — upgrade`}>
                          Resume / Upgrade
                        </Button>
                      </CardContent>
                    </Card>
                  ))}
                </div>
              </div>
            )}

            {isFreeUser ? (
              <Card className="mt-6 border-border">
                <CardContent className="py-4">
                  <h3 className="text-sm font-bold text-foreground mb-2">Email alerts (Free)</h3>
                  <p className="text-sm text-muted-foreground">
                    Alerts will be sent to <span className="font-medium text-foreground">{user?.email || 'your account email'}</span> as a next-morning digest. Verify your email in Account settings to avoid silent failures.
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Text alerts, timing controls and history are on Starter/Pro. <a href="/pricing" className="underline font-semibold text-primary">Compare plans</a>
                  </p>
                </CardContent>
              </Card>
            ) : (
              <NotificationSettings user={user} />
            )}
            {!isFreeUser && <NotificationHistory />}
          </div>
        </section>
      )}

      <section className="bg-slate-950 text-white py-16">
        <div className="max-w-2xl mx-auto px-4 text-center">
          <h2 className="text-2xl sm:text-3xl font-bold mb-3">Do Not Wait For The Letter</h2>
          <p className="text-slate-300 mb-8 max-w-lg mx-auto">
            Get alerted when a sponsor licence changes. Protect your visa, your career, and your future in the UK.
          </p>
          <Button onClick={() => setLocation("/pricing")} size="lg" className="bg-primary hover:bg-primary/90 text-primary-foreground font-bold text-base px-10 py-6 rounded-xl shadow-lg shadow-primary/20">
            <ShieldCheck className="w-5 h-5 mr-2" />Start Monitoring Now
          </Button>
          <p className="text-xs text-slate-500 mt-4">From £4.99/month or £29.99/year. Cancel anytime.</p>
        </div>
      </section>

      <MobileStickyBar />

      {historyTarget && (
        <CompanyHistoryDialog
          fingerprint={historyTarget.fingerprint}
          companyName={historyTarget.name}
          open={historyOpen}
          isFreeUser={isFreeUser}
          onOpenChange={(open) => { setHistoryOpen(open); if (!open) setHistoryTarget(null); }}
        />
      )}

      <CompanyIntelligenceDialog
        fingerprint={intelligenceTarget?.fingerprint ?? null}
        companyName={intelligenceTarget?.name ?? ""}
        onClose={() => setIntelligenceTarget(null)}
      />

      <AlertAddOnModal
        open={alertAddOnOpen}
        onOpenChange={setAlertAddOnOpen}
        companyName={alertAddOnCompany}
        userEmail={user?.email ?? undefined}
      />
    </PageLayout>
  );
}

function NotificationSettings({ user }: { user: any }) {
  const { toast } = useToast();
  const resolvedTier = resolveTier(user?.subscriptionStatus);
  const alertTiming = ALERT_TIMING_COPY[resolvedTier];

  const { data: prefs, isLoading: prefsLoading } = useQuery<NotificationPrefs>({ queryKey: ["/api/notification-preferences"] });

  const [emailEnabled, setEmailEnabled] = useState(true);
  const [whatsappEnabled, setWhatsappEnabled] = useState(false);
  const [whatsappNumber, setWhatsappNumber] = useState("");
  const [smsEnabled, setSmsEnabled] = useState(false);
  const [smsNumber, setSmsNumber] = useState("");
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const pushSupported = useRef<boolean | null>(null);
  if (pushSupported.current === null) {
    pushSupported.current = globalThis.window !== undefined && "serviceWorker" in navigator && "PushManager" in globalThis;
  }

  useEffect(() => {
    if (prefs) {
      setEmailEnabled(prefs.emailEnabled); setWhatsappEnabled(prefs.whatsappEnabled);
      setWhatsappNumber(prefs.whatsappNumber || ""); setSmsEnabled(prefs.smsEnabled);
      setSmsNumber(prefs.smsNumber || ""); setHasUnsavedChanges(false);
    }
  }, [prefs]);

  const markDirty = useCallback(() => setHasUnsavedChanges(true), []);

  const saveMutation = useMutation({
    mutationFn: async () => {
      const res = await apiRequest("PUT", "/api/notification-preferences", { email_enabled: emailEnabled, whatsapp_enabled: whatsappEnabled, whatsapp_number: whatsappNumber || null, sms_enabled: smsEnabled, sms_number: smsNumber || null });
      return res.json();
    },
    onSuccess: () => { setHasUnsavedChanges(false); queryClient.invalidateQueries({ queryKey: ["/api/notification-preferences"] }); toast({ title: "Preferences saved" }); },
    onError: (error: Error) => { toast({ title: "Could not save", description: error.message, variant: "destructive" }); },
  });

  const { data: pushSubsData } = useQuery<any>({
    queryKey: ["/api/push/subscriptions"],
    enabled: pushSupported.current ?? false,
  });
  const [pushSubscribed, setPushSubscribed] = useState(false);
  useEffect(() => {
    if (pushSubsData) setPushSubscribed((pushSubsData.subscriptions ?? []).length > 0);
  }, [pushSubsData]);

  const pushSubscribeMutation = useMutation({
    mutationFn: async () => {
      const vapidRes = await fetch("/api/push/vapid-public-key");
      const vapidData = await vapidRes.json();
      const publicKey = vapidData.data?.publicKey ?? vapidData.publicKey;
      if (!publicKey) throw new Error("Push not configured");
      const swReg = await navigator.serviceWorker.ready;
      const sub = await swReg.pushManager.subscribe({
        userVisibleOnly: true,
        // applicationServerKey must be a BufferSource; a raw base64url string is
        // rejected by several browsers, so decode the VAPID key to bytes first.
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
      const rawKey = sub.toJSON();
      await apiRequest("POST", "/api/push/subscribe", {
        endpoint: rawKey.endpoint,
        keys: { p256dh: rawKey.keys!.p256dh, auth: rawKey.keys!.auth },
        deviceName: navigator.userAgent?.substring(0, 100),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/push/subscriptions"] });
      toast({ title: "Push notifications enabled" });
    },
    onError: (error: Error) => {
      toast({ title: "Could not enable push", description: error.message, variant: "destructive" });
    },
  });

  const pushUnsubscribeMutation = useMutation({
    mutationFn: async () => {
      const subs = pushSubsData?.subscriptions ?? [];
      for (const sub of subs) {
        await apiRequest("POST", "/api/push/unsubscribe", { endpoint: sub.endpoint ?? "" });
        const swReg = await navigator.serviceWorker.ready;
        const existingSub = await swReg.pushManager.getSubscription();
        if (existingSub) await existingSub.unsubscribe();
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/push/subscriptions"] });
      toast({ title: "Push notifications disabled" });
    },
    onError: (error: Error) => {
      toast({ title: "Could not disable push", description: error.message, variant: "destructive" });
    },
  });

  if (prefsLoading) {
    return (
      <div className="mt-14">
        <div className="flex items-center gap-3 mb-6"><Bell className="w-5 h-5 text-primary" /><h2 className="text-xl font-bold text-foreground">Notification Settings</h2></div>
        <Card><CardContent className="py-6 space-y-4">{[1, 2, 3].map((i) => (<div key={i} className="flex items-center justify-between"><Skeleton className="h-5 w-40" /><Skeleton className="h-6 w-11 rounded-full" /></div>))}</CardContent></Card>
      </div>
    );
  }

  return (
    <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="mt-14">
      <div className="flex items-center gap-3 mb-6"><Bell className="w-5 h-5 text-primary" /><h2 className="text-xl font-bold text-foreground">Notification Settings</h2></div>
      <div className="flex items-center gap-2 mb-4 px-1 py-2 rounded-lg bg-muted/50 border border-border/50">
        <Clock className="w-4 h-4 text-primary flex-shrink-0" />
        <p className="text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Alert timing:</span> {alertTiming}
          {resolvedTier === "free" && <span>, <a href="/pricing" className="underline hover:no-underline text-primary">upgrade for faster alerts</a></span>}
          {resolvedTier === "starter" && <span>, <a href="/pricing" className="underline hover:no-underline text-primary">upgrade to Pro for twice-daily alerts</a></span>}
        </p>
      </div>
      <Card>
        <CardContent className="py-6 space-y-6">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3"><Mail className="w-4 h-4 text-muted-foreground" /><Label htmlFor="email-toggle" className="font-medium cursor-pointer">Email Notifications</Label></div>
              <Switch id="email-toggle" checked={emailEnabled} onCheckedChange={(v) => { setEmailEnabled(v); markDirty(); }} />
            </div>
            {user?.email && <p className="text-xs text-muted-foreground ml-7">Alerts will be sent to {user.email}</p>}
          </div>
          <div className="border-t border-border/50" />
          {WHATSAPP_ALERTS_LIVE && (
            <>
              <PhoneVerificationField channel="whatsapp" label="WhatsApp Notifications" icon={MessageSquare} enabled={whatsappEnabled} onToggle={(v) => { setWhatsappEnabled(v); markDirty(); }} phoneNumber={whatsappNumber} onPhoneChange={(v) => { setWhatsappNumber(v); markDirty(); }} verified={prefs?.whatsappVerified ?? false} channelAllowed={isChannelAllowed(user?.subscriptionStatus, "whatsapp")} requiredPlan="Starter" />
              <div className="border-t border-border/50" />
            </>
          )}
          <PhoneVerificationField channel="sms" label="Text (SMS) Notifications" icon={Phone} enabled={smsEnabled} onToggle={(v) => { setSmsEnabled(v); markDirty(); }} phoneNumber={smsNumber} onPhoneChange={(v) => { setSmsNumber(v); markDirty(); }} verified={prefs?.smsVerified ?? false} channelAllowed={isChannelAllowed(user?.subscriptionStatus, "sms")} requiredPlan="Alert Pass" />
          {pushSupported.current && (
            <>
              <div className="border-t border-border/50" />
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-3">
                    <Smartphone className="w-4 h-4 text-muted-foreground" />
                    <Label htmlFor="push-toggle" className="font-medium cursor-pointer">Push Notifications</Label>
                  </div>
                  <Switch
                    id="push-toggle"
                    checked={pushSubscribed}
                    disabled={pushSubscribeMutation.isPending || pushUnsubscribeMutation.isPending}
                    onCheckedChange={(v) => {
                      if (v) pushSubscribeMutation.mutate();
                      else pushUnsubscribeMutation.mutate();
                    }}
                  />
                </div>
                {pushSubscribed && (
                  <p className="text-xs text-muted-foreground ml-7">Receiving browser push notifications</p>
                )}
                {!pushSubscribed && Notification.permission === "denied" && (
                  <p className="text-xs text-amber-700 dark:text-amber-400 ml-7">Push permission was denied. Update your browser site settings to re-enable.</p>
                )}
              </div>
            </>
          )}
          <div className="border-t border-border/50" />
          <div className="flex items-center justify-between">
            <p className="text-xs text-muted-foreground">{hasUnsavedChanges ? "You have unsaved changes" : "All changes saved"}</p>
            <Button onClick={() => saveMutation.mutate()} disabled={!hasUnsavedChanges || saveMutation.isPending} size="sm">
              {saveMutation.isPending ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : <Save className="w-4 h-4 mr-1" />}Save Preferences
            </Button>
          </div>
        </CardContent>
      </Card>
    </motion.div>
  );
}

interface NotificationHistoryEntry {
  id: number; channel: string; status: string; sentAt: string | null;
  organisationName: string; changeType: string; previousValue: string | null; newValue: string | null; detectedAt: string;
}

function getChangeColor(changeType: string) {
  switch (changeType) {
    case "REMOVED": return { bg: "bg-red-100 dark:bg-red-950", text: "text-red-700 dark:text-red-300", border: "border-red-200 dark:border-red-800" };
    case "DOWNGRADED": return { bg: "bg-amber-100 dark:bg-amber-950", text: "text-amber-700 dark:text-amber-300", border: "border-amber-200 dark:border-amber-800" };
    case "UPGRADED": return { bg: "bg-emerald-100 dark:bg-emerald-950", text: "text-emerald-700 dark:text-emerald-300", border: "border-emerald-200 dark:border-emerald-800" };
    case "ADDED": return { bg: "bg-blue-100 dark:bg-blue-950", text: "text-blue-700 dark:text-blue-300", border: "border-blue-200 dark:border-blue-800" };
    default: return { bg: "bg-gray-100 dark:bg-gray-900", text: "text-gray-700 dark:text-gray-300", border: "border-gray-200 dark:border-gray-800" };
  }
}

function getChannelBadge(channel: string) {
  switch (channel) {
    case "email": return <Badge variant="outline" className="text-xs px-1.5 py-0 gap-1"><Mail className="w-3 h-3" aria-hidden="true" />Email</Badge>;
    case "whatsapp": return <Badge variant="outline" className="text-xs px-1.5 py-0 gap-1"><MessageSquare className="w-3 h-3" aria-hidden="true" />WhatsApp</Badge>;
    case "sms": return <Badge variant="outline" className="text-xs px-1.5 py-0 gap-1"><Phone className="w-3 h-3" aria-hidden="true" />SMS</Badge>;
    default: return <Badge variant="outline" className="text-xs px-1.5 py-0">{channel}</Badge>;
  }
}

function getDeliveryStatus(status: string) {
  switch (status) {
    case "sent": case "delivered": return <span className="inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400"><CheckCheck className="w-3 h-3" aria-hidden="true" />{status === "delivered" ? "Delivered" : "Sent"}</span>;
    case "failed": return <span className="inline-flex items-center gap-1 text-xs text-red-600 dark:text-red-400"><XOctagon className="w-3 h-3" />Failed</span>;
    case "queued": return <span className="inline-flex items-center gap-1 text-xs text-muted-foreground"><Clock3 className="w-3 h-3" />Queued</span>;
    default: return <span className="text-xs text-muted-foreground">{status}</span>;
  }
}

function formatDateTime(dateStr: string | null) {
  if (!dateStr) return "N/A";
  try { return new Date(dateStr).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }); }
  catch { return dateStr; }
}

function NotificationHistory() {
  const { data: history, isLoading, error } = useQuery<NotificationHistoryEntry[]>({ queryKey: ["/api/notifications/history"] });

  return (
    <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={spring} className="mt-14">
      <div className="flex items-center gap-3 mb-6"><History className="w-5 h-5 text-primary" /><h2 className="text-xl font-bold text-foreground">Notification History</h2></div>

      {isLoading && (<Card><CardContent className="py-6 space-y-4">{[1, 2, 3].map((i) => (<div key={i} className="flex items-center justify-between"><div className="space-y-2 flex-1"><Skeleton className="h-4 w-48" /><Skeleton className="h-3 w-32" /></div><Skeleton className="h-5 w-16" /></div>))}</CardContent></Card>)}

      {error && !isLoading && (<Card className="border-destructive/30 bg-destructive/5"><CardContent className="py-4 flex items-center gap-3"><AlertTriangle className="w-5 h-5 text-destructive shrink-0" /><p className="text-sm text-destructive">Unable to load notification history.</p></CardContent></Card>)}

      {!isLoading && !error && history && history.length === 0 && (
        <Card className="border-dashed"><CardContent className="py-10 text-center"><Bell className="w-10 h-10 text-muted-foreground/30 mx-auto mb-3" /><h3 className="font-semibold text-foreground mb-1">No alerts yet</h3><p className="text-sm text-muted-foreground max-w-sm mx-auto">We'll notify you here when something changes with your watched companies.</p></CardContent></Card>
      )}

      {!isLoading && !error && history && history.length > 0 && (
        <div className="space-y-2">
          <AnimatePresence>
            {history.map((entry, index) => {
              const colors = getChangeColor(entry.changeType);
              return (
                <motion.div key={entry.id} initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ ...spring, delay: index * 0.03 }}>
                  <Card className="overflow-hidden">
                    <CardContent className="py-4">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap mb-1.5">
                            <h4 className="font-semibold text-foreground text-sm">{entry.organisationName}</h4>
                            <Badge className={`text-xs px-1.5 py-0 ${colors.bg} ${colors.text} ${colors.border}`}>
                              {entry.changeType === "ROUTE_CHANGE" ? "Route Change" : entry.changeType.charAt(0) + entry.changeType.slice(1).toLowerCase()}
                            </Badge>
                          </div>
                          <p className="text-xs text-muted-foreground mb-2">{getEventLabel(entry.changeType, entry.previousValue, entry.newValue)}</p>
                          <div className="flex items-center gap-3 flex-wrap">
                            <span className="text-xs text-muted-foreground">{formatDateTime(entry.sentAt)}</span>
                            {getChannelBadge(entry.channel)}
                            {getDeliveryStatus(entry.status)}
                          </div>
                        </div>
                      </div>
                    </CardContent>
                  </Card>
                </motion.div>
              );
            })}
          </AnimatePresence>
        </div>
      )}
    </motion.div>
  );
}
