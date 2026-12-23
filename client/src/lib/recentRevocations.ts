// Collapses consecutive/duplicate multi-route revocation entries for the same employer
// (e.g. an employer losing Skilled Worker + Religious Worker on the same run) into one
// concise row while preserving chronological order and route detail.

export interface RawRevokedEntry {
  id: number;
  currentName: string;
  townCity: string | null;
  route: string | null;
  removedAt: string | null;
}

export interface GroupedRevocation {
  id: number;
  currentName: string;
  townCity: string | null;
  routes: string[];
  removedAt: string | null;
}

export function groupRecentRevocations(entries: readonly RawRevokedEntry[]): GroupedRevocation[] {
  const byKey = new Map<string, GroupedRevocation>();

  for (const entry of entries) {
    const normName = entry.currentName.trim().toLowerCase();
    const normCity = (entry.townCity ?? "").trim().toLowerCase();
    const key = `${normName}::${normCity}`;
    const route = entry.route?.trim() || null;

    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, {
        id: entry.id,
        currentName: entry.currentName,
        townCity: entry.townCity,
        routes: route ? [route] : [],
        removedAt: entry.removedAt,
      });
      continue;
    }

    if (route && !existing.routes.includes(route)) {
      existing.routes.push(route);
    }
    if (!existing.removedAt && entry.removedAt) {
      existing.removedAt = entry.removedAt;
    }
  }

  return Array.from(byKey.values());
}

export function formatGroupedRevocationMeta(item: GroupedRevocation): string {
  const parts: string[] = [];
  if (item.townCity) parts.push(item.townCity);
  if (item.routes.length === 1) {
    parts.push(item.routes[0]);
  } else if (item.routes.length > 1) {
    const extra = item.routes.length - 1;
    parts.push(`${item.routes[0]} + ${extra} more ${extra === 1 ? "route" : "routes"}`);
  }
  return parts.join(" · ");
}
