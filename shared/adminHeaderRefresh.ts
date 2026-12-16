export const ADMIN_HEADER_REFRESH_INTERVAL_MS = 60_000;

export function startAdminHeaderRefreshTimer(refresh: () => unknown): () => void {
  const timer = setInterval(() => {
    void refresh();
  }, ADMIN_HEADER_REFRESH_INTERVAL_MS);

  return () => clearInterval(timer);
}
