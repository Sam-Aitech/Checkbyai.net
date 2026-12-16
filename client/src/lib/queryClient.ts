import { QueryClient, QueryFunction } from "@tanstack/react-query";
import { unwrapApiEnvelope } from "./apiEnvelope";
import { STALE_TIMES } from "./queryDefaults";

async function throwIfResNotOk(res: Response) {
  if (!res.ok) {
    const text = (await res.text()) || res.statusText;
    throw new Error(`${res.status}: ${text}`);
  }
}

export async function apiRequest(
  method: string,
  url: string,
  data?: unknown | undefined,
): Promise<Response> {
  const isFormData = data instanceof FormData;
  const res = await fetch(url, {
    method,
    headers: isFormData ? {} : { "Content-Type": "application/json" },
    body: isFormData ? data : (data ? JSON.stringify(data) : undefined),
    credentials: "include",
  });

  await throwIfResNotOk(res);
  return res;
}

type UnauthorizedBehavior = "returnNull" | "throw";
export const getQueryFn: <T>(options: {
  on401: UnauthorizedBehavior;
}) => QueryFunction<T> =
  ({ on401: unauthorizedBehavior }) =>
  async ({ queryKey }) => {
    const res = await fetch(queryKey[0] as string, {
      credentials: "include",
    });

    if (unauthorizedBehavior === "returnNull" && res.status === 401) {
      return null;
    }

    await throwIfResNotOk(res);
    const json = await res.json();
    // Cast (not <T>) matches the pre-existing looseness this function relied
    // on: T is whatever the calling useQuery<...> declares, and on401's
    // `null` branch above means T is implicitly nullable at call sites that
    // opt into it — same as when this unwrap was inlined as `json.data`.
    return unwrapApiEnvelope(json) as any;
  };

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({ on401: "throw" }),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      // NORMAL (60s), not Infinity: a global Infinity means any query
      // without its own staleTime serves forever-old data while mounted
      // (remount-after-gcTime was the only refresh path). Queries that
      // need longer set an explicit STALE_TIMES tier — see queryDefaults.ts.
      staleTime: STALE_TIMES.NORMAL,
      gcTime: 120_000,
      retry: false,
    },
    mutations: {
      retry: false,
    },
  },
});
