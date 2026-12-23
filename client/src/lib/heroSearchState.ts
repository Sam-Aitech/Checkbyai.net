// Atomic search state reducer for the HeroSection live + historical sponsor lookup.
// Ensures clearing or shortening the query under 3 characters clears stale results,
// historical rows, loading spinners, and the searched flag all at once.

export interface HeroSearchState<T> {
  results: T[];
  historical: T[];
  loading: boolean;
  historicalLoading: boolean;
  searched: boolean;
  unavailable: boolean;
}

export type HeroSearchAction<T> =
  | { type: "reset" }
  | { type: "startServerSearch" }
  | { type: "liveResults"; results: T[] }
  | { type: "serverUnavailable" }
  | { type: "startHistorical" }
  | { type: "historicalResults"; results: T[] }
  | { type: "historicalSettled" };

export function initialHeroSearchState<T>(): HeroSearchState<T> {
  return {
    results: [],
    historical: [],
    loading: false,
    historicalLoading: false,
    searched: false,
    unavailable: false,
  };
}

export function heroSearchReducer<T>(
  state: HeroSearchState<T>,
  action: HeroSearchAction<T>,
): HeroSearchState<T> {
  switch (action.type) {
    case "reset":
      return initialHeroSearchState<T>();
    case "startServerSearch":
      return {
        ...state,
        loading: true,
        results: [],
        historical: [],
        unavailable: false,
        searched: true,
      };
    case "liveResults":
      return {
        ...state,
        results: action.results,
        historical: action.results.length > 0 ? [] : state.historical,
        loading: false,
        unavailable: false,
        searched: true,
      };
    case "serverUnavailable":
      return {
        ...state,
        results: [],
        loading: false,
        unavailable: true,
        searched: true,
      };
    case "startHistorical":
      return {
        ...state,
        historicalLoading: true,
        historical: [],
      };
    case "historicalResults":
      return {
        ...state,
        historical: action.results,
        historicalLoading: false,
      };
    case "historicalSettled":
      return {
        ...state,
        historicalLoading: false,
      };
  }
}

export function formatActiveSponsorsCount(totalActive: number | null | undefined): string {
  if (typeof totalActive === "number" && Number.isFinite(totalActive) && totalActive > 0) {
    return totalActive.toLocaleString("en-GB");
  }
  return "124,000+";
}
