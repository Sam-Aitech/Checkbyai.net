import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// FreeWatch pages start async work from effects and form handlers. Each promise is fire-and-forget on purpose
// (the handlers catch their own errors), so the calls must be explicitly marked `void`. Without that, SonarCloud's
// "Promises must be awaited" reliability rule fails the new-code quality gate. The components have no DOM harness
// here, so these tests guard the source shape of those calls.

const read = (rel: string) => readFileSync(path.resolve(import.meta.dirname, "../../", rel), "utf8");

describe("FreeWatchConfirm promise handling", () => {
  const source = read("client/src/pages/FreeWatchConfirm.tsx");

  it("runs the confirm request as an explicitly ignored async IIFE", () => {
    expect(source).toMatch(/void \(async \(\) => \{/);
  });

  it("does not leave queryClient.invalidateQueries floating", () => {
    expect(source).not.toMatch(/^\s*queryClient\.invalidateQueries\(/m);
    expect(source).toMatch(/void queryClient\.invalidateQueries\(/);
  });
});

describe("FreeWatchForm submit handler", () => {
  const source = read("client/src/components/FreeWatchForm.tsx");

  it("does not pass the async submit function directly to onSubmit", () => {
    expect(source).not.toMatch(/onSubmit=\{submit\}/);
  });

  it("wraps the async submit so its promise is explicitly ignored", () => {
    expect(source).toMatch(/onSubmit=\{\(e\) => void submit\(e\)\}/);
  });
});
