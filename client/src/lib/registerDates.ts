// Relative dates for "register last checked" style labels. The old helper in HeroSection returned
// "Today" for anything older than a week, which told visitors a stale register was fresh.

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** UTC midnight of the calendar day, as a day number. */
function dayNumber(d: Date): number {
  return Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()) / MS_PER_DAY);
}

export function formatRunDate(value: string | null | undefined, now: Date = new Date()): string {
  if (!value) return "Not yet checked";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Not yet checked";

  const age = dayNumber(now) - dayNumber(date);
  if (age <= 0) return "Today";
  if (age === 1) return "Yesterday";
  if (age <= 7) return `${age} days ago`;
  return `${date.getUTCDate()} ${MONTHS[date.getUTCMonth()]} ${date.getUTCFullYear()}`;
}
