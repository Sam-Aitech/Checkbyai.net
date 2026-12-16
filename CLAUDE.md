# CLAUDE.md

Canonical agent instructions for this repo live in [`AGENTS.md`](AGENTS.md).
Read it first — it covers commands/gates, hard constraints, the Python
sidecar contract, and the documentation map.

# Mandatory Testing Rules

These rules apply to every task that changes code in this repo. They override the habit of writing code first and tests afterward.

## Rules

1. **Unit tests for every change.** Whenever you build or change anything, write unit tests for it. The only exemption is Markdown-only documentation, which no test or runtime loads.
2. **Integration tests for every feature.** Every new or changed feature, API endpoint, workflow, or cross-module behavior needs integration tests that cross a real boundary: an HTTP request through the Express or FastAPI app, a middleware chain, a repository against its data layer, or two modules wired together without mocking the seam between them. Mocked unit tests alone do not satisfy this rule.
3. **Test-Driven Development, in this order:**
   - Red: write the test first and run it. It must fail because the behavior is missing, either as an assertion failure or as a function or module that does not exist yet. A typo or broken setup is not a valid red.
   - Green: write the minimum code that makes the test pass.
   - Refactor: clean up the code, rerun the tests after each step, and keep them green.
   - Quote the red run (test name and failure message) in the task summary.
4. **Never weaken the suite.** Do not skip, weaken, or delete tests to make them pass. That includes adding `.skip`, `.todo`, `.only`, `xit`, `xfail`, `pytest.skip`, or `@pytest.mark.skip`; loosening an assertion; removing a test case; and lowering a threshold in `vitest.config.ts`. If a test's expected behavior is intentionally changing, state the reason in the task summary and get the user's confirmation before editing the test.
5. **Put tests where the runners look.** Vitest only collects `server/**/__tests__/**/*.test.ts` and `tests/**/*.test.ts` (see `vitest.config.ts`). Pytest's `testpaths` is `backend/` (see `pyproject.toml`). A test outside those paths never runs, so a green result proves nothing about it.

## Test Frameworks

- **TypeScript:** Vitest (`vitest.config.ts`, setup in `tests/setup.ts`, Node environment). HTTP-level tests use Supertest.
- **Python sidecar (`backend/`):** pytest with the FastAPI `TestClient` (`pyproject.toml`).
- **Browser E2E:** Playwright (`playwright.config.ts`, `playwright.mobile.config.ts`).

## Commands

Vitest has no separate unit and integration projects, so TypeScript unit and integration tests run together under one command. The Python tests are split by file, so each layer has its own command.

```sh
# TypeScript unit and integration (Vitest)
npm run test:run -- --coverage                         # full gate, the same command CI runs
npx vitest run server/utils/__tests__/csvSafe.test.ts  # one file while iterating

# Python sidecar unit tests (contract tests)
uv run --with pytest pytest backend/test_cos_verifier.py

# Python sidecar integration tests (FastAPI and engine end to end)
uv run --with pytest pytest backend/test_integration.py

# Python full gate
uv run --with pytest pytest

# Browser E2E
npm run test:e2e:mobile                                # mobile audit, starts its own Vite server
TEST_BASE_URL=http://localhost:5000 npm run test:e2e   # journey specs, needs a running, seeded server
```

Playwright needs its Chromium browser. If it is missing, run `npm run playwright:install` once.

## Completion Checklist

A task is complete only when every item below is true. The final message lists each command run and its result. Report failures with their output, and do not describe them as passing.

- [ ] Each changed unit has unit tests, and each test was seen failing before its code was written.
- [ ] Each new or changed feature, endpoint, workflow, and cross-module behavior has integration tests.
- [ ] `npm run lint` passes.
- [ ] `npm run check` passes.
- [ ] `npm run test:run -- --coverage` passes with zero failed tests and meets the thresholds in `vitest.config.ts`.
- [ ] `uv run --with pytest pytest` passes with zero failed tests.
- [ ] If client UI or a user journey changed, `npm run test:e2e:mobile` passes. If a journey spec in `tests/e2e/` covers the change, `npm run test:e2e` passes too.
- [ ] No test was skipped, weakened, or deleted, and no coverage threshold was lowered.

If a gate fails for a reason outside your change, do not mark the task complete. Report the failure with its output.

# CONTEXT7 MCP SERVER

Always use Context7 when I need library/API documentation, code generation, setup or configuration steps without me having to explicitly ask.
Context7 fetches up-to-date, version-specific documentation and code examples directly from the source.

When working with:
- Library/API questions
- Code generation tasks
- Setup or configuration steps
- Framework-specific implementations

Use Context7 tools (resolve-library-id, query-docs) to get current, accurate documentation before providing code.
