import { describe, expect, it } from "vitest";
import {
  freeSearchReducer,
  initialFreeSearchState,
  type FreeSearchAction,
  type FreeSearchState,
} from "../../client/src/lib/freeSearchState";

type Row = { name: string };
const apply = (actions: FreeSearchAction<Row>[], from: FreeSearchState<Row> = initialFreeSearchState<Row>()) =>
  actions.reduce(freeSearchReducer<Row>, from);

describe("freeSearchReducer", () => {
  it("shows the spinner while a request is in flight", () => {
    expect(apply([{ type: "start" }])).toMatchObject({ loading: true, done: false });
  });

  it("settles loading and marks done when results arrive", () => {
    const state = apply([{ type: "start" }, { type: "succeeded", results: [{ name: "Acme" }] }]);
    expect(state).toEqual({ results: [{ name: "Acme" }], loading: false, limitReached: false, done: true });
  });

  it("regression: shortening the query mid-request clears the spinner", () => {
    // The cancelled request never settles, so 'reset' alone must clear loading.
    const state = apply([{ type: "start" }, { type: "reset" }]);
    expect(state).toEqual(initialFreeSearchState<Row>());
    expect(state.loading).toBe(false);
  });

  it("regression: reset also clears a previous rate-limit notice", () => {
    const state = apply([{ type: "start" }, { type: "rateLimited" }, { type: "reset" }]);
    expect(state.limitReached).toBe(false);
  });

  it("a rate-limited response clears results and shows the limit card", () => {
    const state = apply([
      { type: "succeeded", results: [{ name: "Old" }] },
      { type: "start" },
      { type: "rateLimited" },
    ]);
    expect(state).toEqual({ results: [], loading: false, limitReached: true, done: true });
  });

  it("starting a new search clears an earlier rate-limit notice but keeps old results visible", () => {
    const state = apply([{ type: "succeeded", results: [{ name: "Old" }] }, { type: "start" }]);
    expect(state.results).toEqual([{ name: "Old" }]);
    expect(state.limitReached).toBe(false);
  });

  it("a network failure empties results and settles", () => {
    const state = apply([{ type: "succeeded", results: [{ name: "Old" }] }, { type: "start" }, { type: "failed" }]);
    expect(state).toMatchObject({ results: [], loading: false, done: true });
  });

  it("an unexpected status keeps the previous results but still settles", () => {
    const state = apply([{ type: "succeeded", results: [{ name: "Old" }] }, { type: "start" }, { type: "ignored" }]);
    expect(state).toMatchObject({ results: [{ name: "Old" }], loading: false, done: true });
  });
});
