import { and, desc, eq, gte } from "drizzle-orm";
import { sponsorCanonical, sponsorChanges } from "@shared/schema";
import { describeSponsorChangeType, formatSponsorRegisterValue } from "@shared/sponsorChangeLabels";
import { db } from "../db";
import { escapeHtml } from "../utils/sponsorSeoHtml";
import { PUBLIC_SPONSOR_STATUSES, publicSponsorPredicate, toSlug } from "../routes/sponsorPages";

const PAGE_SIZE = 50;

export function listingPage(value: unknown): number {
  return typeof value === "string" && /^[1-9]\d*$/.test(value)
    ? Math.min(Number(value), 100_000) : 1;
}

/** Only public register fields are selected. No account or watchlist data. */
export async function renderPublicListing(route: string, query: Record<string, unknown>): Promise<string> {
  const page = listingPage(query.page);
  const status = typeof query.status === "string" && PUBLIC_SPONSOR_STATUSES.includes(query.status) ? query.status : "";
  const base = route === "/sponsors" ? `/sponsors?${status ? `status=${status}&amp;` : ""}` : "/sponsor-changes?";
  const pagination = (hasNext: boolean) => `<nav aria-label="Register pages">
    ${page > 1 ? `<a href="${base}page=${page - 1}">Previous page</a>` : ""}
    <span>Page ${page}</span>
    ${hasNext ? `<a href="${base}page=${page + 1}">Next page</a>` : ""}
  </nav>`;
  const detailLink = (id: number, name: string) => `<a href="/sponsor/${id}/${toSlug(name)}">${escapeHtml(name)}</a>`;

  if (route === "/sponsors") {
    const rows = await db.select({
      id: sponsorCanonical.id, name: sponsorCanonical.currentName,
      status: sponsorCanonical.status, town: sponsorCanonical.townCity,
      route: sponsorCanonical.route,
    }).from(sponsorCanonical)
      .where(and(publicSponsorPredicate(), status ? eq(sponsorCanonical.status, status) : undefined))
      .orderBy(sponsorCanonical.currentName, sponsorCanonical.id)
      .limit(PAGE_SIZE + 1).offset((page - 1) * PAGE_SIZE);
    return `<section aria-label="Public sponsor listings">
      <h2>Public sponsor licence listings and status history</h2>
      <p>A register listing is not proof that a job offer or CoS is genuine. Removed means no longer seen on the register, not a confirmed legal finding of revocation. Under review is a register status signal, not a Home Office decision.</p>
      <nav aria-label="Licence status"><a href="/sponsors">All statuses</a> <a href="/sponsors?status=ACTIVE">Active</a> <a href="/sponsors?status=NEWLY_GRANTED">Newly granted</a> <a href="/sponsors?status=REMOVED_REVOKED">Removed</a> <a href="/sponsors?status=GRACE_PERIOD">Under review</a></nav>
      ${rows.length ? `<table><thead><tr><th>Employer</th><th>Status</th><th>Town</th><th>Route</th></tr></thead><tbody>${rows.slice(0, PAGE_SIZE).map(row =>
        `<tr><td>${detailLink(row.id, row.name)}</td><td>${escapeHtml(formatSponsorRegisterValue(row.status) ?? row.status)}</td><td>${escapeHtml(row.town ?? "")}</td><td>${escapeHtml(row.route ?? "")}</td></tr>`).join("")}</tbody></table>` : "<p>No sponsors found for this page.</p>"}
      ${pagination(rows.length > PAGE_SIZE)}
    </section>`;
  }
  const rows = await db.select({
    id: sponsorCanonical.id, name: sponsorChanges.organisationName,
    type: sponsorChanges.changeType, date: sponsorChanges.snapshotDate,
    previous: sponsorChanges.previousValue, current: sponsorChanges.newValue,
  }).from(sponsorChanges)
    .leftJoin(sponsorCanonical, eq(sponsorCanonical.fingerprint, sponsorChanges.fingerprint))
    .where(and(
      eq(sponsorChanges.isTest, false),
      gte(sponsorChanges.detectedAt, new Date(Date.now() - 7 * 24 * 60 * 60 * 1000)),
    ))
    .orderBy(desc(sponsorChanges.detectedAt), desc(sponsorChanges.id))
    .limit(PAGE_SIZE + 1).offset((page - 1) * PAGE_SIZE);
  return `<section aria-label="Recent public register changes"><h2>Recent register changes</h2>
    <p>Changes reflect public register observations, not individual immigration advice. Check current GOV.UK guidance before acting.</p>
    ${rows.length ? `<ul>${rows.slice(0, PAGE_SIZE).map(row => {
      const descInfo = describeSponsorChangeType(row.type, row.previous, row.current);
      const prevLabel = formatSponsorRegisterValue(row.previous);
      const currLabel = formatSponsorRegisterValue(row.current);
      return `<li>${row.id ? detailLink(row.id, row.name) : escapeHtml(row.name)} — ${escapeHtml(descInfo.label)} (${escapeHtml(String(row.date))})${prevLabel ? `; previously ${escapeHtml(prevLabel)}` : ""}${currLabel ? `; now ${escapeHtml(currLabel)}` : ""}</li>`;
    }).join("")}</ul>` : "<p>No register changes found for this page.</p>"}
    ${pagination(rows.length > PAGE_SIZE)}</section>`;
}
