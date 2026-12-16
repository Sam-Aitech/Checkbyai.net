import { ALERT_PLAN_FACTS, type AlertPlanData } from "@/lib/alertPlans";

interface Row {
  label: string;
  value: (f: (typeof ALERT_PLAN_FACTS)[AlertPlanData["packageType"]]) => string;
}

// No price row on purpose: prices live on the plan cards, one place each.
const ROWS: Row[] = [
  { label: "Companies you can watch", value: (f) => String(f.companies) },
  { label: "Digest schedule", value: (f) => f.schedule },
  { label: "Channels", value: (f) => f.channels.join(", ") },
  { label: "Change history", value: (f) => f.historyDays > 0 ? `${f.historyDays} days` : "Not included" },
  { label: "Sponsored job alerts", value: (f) => (f.jobAlerts ? "Included" : "Not included") },
  { label: "CoS document checks", value: (f) => (f.cosChecksPerMonth > 0 ? `${f.cosChecksPerMonth} per month` : "Not included") },
  { label: "Billing", value: (f) => f.billing },
];

/** Side-by-side facts for the plans on screen. Stacks into labelled blocks on a phone. */
export default function PlanComparison({ plans }: { plans: AlertPlanData[] }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border bg-card">
      <table className="w-full border-collapse text-left text-sm">
        <caption className="sr-only">Comparison of the plans shown above</caption>
        <thead className="hidden bg-muted sm:table-header-group">
          <tr>
            <th scope="col" className="px-5 py-3 font-semibold text-foreground">
              <span className="sr-only">Feature</span>
            </th>
            {plans.map((p) => (
              <th key={p.packageType} scope="col" className="px-5 py-3 font-semibold text-foreground">
                {p.name}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {ROWS.map((row) => (
            <tr key={row.label} className="block sm:table-row">
              <th scope="row" className="block px-5 pb-1 pt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground sm:table-cell sm:py-3 sm:text-sm sm:normal-case sm:tracking-normal sm:text-foreground">
                {row.label}
              </th>
              {plans.map((p) => (
                <td key={p.packageType} className="block px-5 py-1 text-foreground last:pb-4 sm:table-cell sm:py-3 sm:last:pb-3">
                  <span className="text-xs text-muted-foreground sm:hidden">{p.name}: </span>
                  {row.value(ALERT_PLAN_FACTS[p.packageType])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
