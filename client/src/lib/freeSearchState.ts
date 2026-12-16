// State for the anonymous (free) sponsor search on the Sponsor Monitor page.
//
// This used to be four independent useState flags. Cancelling an in-flight
// request skips its `finally`, so shortening the query below the search
// threshold left `loading` stuck on. A single reducer makes `reset` clear every
// field at once, and every terminal action settles `loading`.

export interface FreeSearchState<T> {
  results: T[];
  loading: boolean;
  limitReached: boolean;
  /** True once at least one request for the current query has settled. */
  done: boolean;
}

export type FreeSearchAction<T> =
  | { type: "reset" }
  | { type: "start" }
  | { type: "succeeded"; results: T[] }
  | { type: "rateLimited" }
  | { type: "failed" }
  /** The server answered with an unexpected status: keep the previous results. */
  | { type: "ignored" };

export function initialFreeSearchState<T>(): FreeSearchState<T> {
  return { results: [], loading: false, limitReached: false, done: false };
}

export function freeSearchReducer<T>(
  state: FreeSearchState<T>,
  action: FreeSearchAction<T>,
): FreeSearchState<T> {
  switch (action.type) {
    case "reset":
      return initialFreeSearchState<T>();
    case "start":
      return { ...state, loading: true, limitReached: false };
    case "succeeded":
      return { ...state, results: action.results, loading: false, done: true };
    case "rateLimited":
      return { ...state, results: [], limitReached: true, loading: false, done: true };
    case "failed":
      return { ...state, results: [], loading: false, done: true };
    case "ignored":
      return { ...state, loading: false, done: true };
  }
}
