import { useState } from "react";
import { Mail, MessageSquare, Smartphone, ShieldAlert } from "lucide-react";
import { ALERT_TIMING_SHORT } from "@shared/planTiers";
import { cn } from "@/lib/utils";

type DigestChannel = "email" | "whatsapp" | "sms";

interface ChannelPreview {
  id: DigestChannel;
  label: string;
  tierBadge: string;
  schedule: string;
  header: string;
  employer: string;
  transition: string;
  guidance: string;
}

const CHANNELS: readonly ChannelPreview[] = [
  {
    id: "email",
    label: "Email digest",
    tierBadge: "Alert Pass & Pro",
    schedule: "08:00 UTC morning delivery",
    header: "CheckByAI · Register Change Digest",
    employer: "NORTHGATE HEALTHCARE GROUP LTD",
    transition: "Active (A rating) → Licence revoked",
    guidance: "No longer listed on the Home Office worker register at 00:30 UTC check. Confirm current status on GOV.UK.",
  },
  {
    id: "whatsapp",
    label: "WhatsApp",
    tierBadge: "Alert Pass & Pro",
    schedule: ALERT_TIMING_SHORT.alert_pass,
    header: "CheckByAI Watchlist Alert",
    employer: "NORTHGATE HEALTHCARE GROUP LTD",
    transition: "Status changed: Under review → Licence revoked",
    guidance: "Detected in last night's GOV.UK register comparison. Open your watchlist to review route history.",
  },
  {
    id: "sms",
    label: "SMS Pro",
    tierBadge: "Alert Pass Pro",
    schedule: "07:00 & 19:00 UTC schedule",
    header: "CheckByAI SMS · Priority Digest",
    employer: "NORTHGATE HEALTHCARE GROUP LTD",
    transition: "Register removal recorded (Skilled Worker)",
    guidance: "90-day timestamped change log saved to your Pro account for immigration adviser records.",
  },
];

export default function AlertDigestPreview() {
  const [channel, setChannel] = useState<DigestChannel>("whatsapp");
  const active = CHANNELS.find((c) => c.id === channel) ?? CHANNELS[0];

  return (
    <div className="theme-card overflow-hidden bg-card p-5 text-card-foreground shadow-lg sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
        <div className="min-w-0 pr-1">
          <p className="text-xs font-semibold uppercase tracking-wider text-foreground">Sample watchlist notification</p>
          <p className="mt-1 text-xs text-muted-foreground">{active.schedule}</p>
        </div>
        <span className="st-soft st-soft-info shrink-0">{active.tierBadge}</span>
      </div>

      <div className="mt-3.5 flex flex-wrap gap-1.5" role="tablist" aria-label="Notification channel preview">
        {CHANNELS.map((item) => {
          const selected = item.id === channel;
          const Icon = item.id === "email" ? Mail : item.id === "whatsapp" ? MessageSquare : Smartphone;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setChannel(item.id)}
              className={cn(
                "inline-flex min-h-9 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                selected
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-muted text-foreground hover:border-primary",
              )}
            >
              <Icon className="h-3.5 w-3.5" aria-hidden="true" />
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="mt-4 rounded-lg border border-border bg-background p-4">
        <div className="flex items-center justify-between gap-2 pb-1">
          <span className="text-xs font-semibold text-foreground">{active.header}</span>
          <span className="st-soft st-soft-danger shrink-0">Revoked</span>
        </div>
        <p className="mt-2.5 text-sm font-bold text-foreground">{active.employer}</p>
        <p className="mt-2 flex items-center gap-2 rounded-md bg-destructive/10 px-2.5 py-1.5 text-xs font-semibold text-foreground">
          <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-destructive" aria-hidden="true" />
          {active.transition}
        </p>
        <p className="mt-2.5 text-xs leading-relaxed text-muted-foreground">{active.guidance}</p>
      </div>
    </div>
  );
}
