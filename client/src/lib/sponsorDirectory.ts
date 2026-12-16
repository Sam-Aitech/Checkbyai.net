// Pure helpers for the sponsor directory page, kept out of the component so they can be unit tested.

const dateFormatter = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "2-digit" });

/** Day, short month, two-digit year (en-GB), or "—" for a missing or malformed date. Never throws. */
export function directoryDateLabel(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : dateFormatter.format(d);
}

/** Page numbers to render: all pages up to 7, otherwise first, last and a window around the current page. */
export function paginationWindow(page: number, totalPages: number): (number | "…")[] {
  const out: (number | "…")[] = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) out.push(i);
    return out;
  }
  out.push(1);
  if (page > 3) out.push("…");
  for (let i = Math.max(2, page - 1); i <= Math.min(totalPages - 1, page + 1); i++) out.push(i);
  if (page < totalPages - 2) out.push("…");
  out.push(totalPages);
  return out;
}
