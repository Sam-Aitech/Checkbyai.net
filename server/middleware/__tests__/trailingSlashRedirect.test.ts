import { describe, expect, it, vi } from "vitest";
import express from "express";
import request from "supertest";
import { createTrailingSlashRedirect } from "../trailingSlashRedirect";

function app() {
  const a = express();
  a.use(createTrailingSlashRedirect(() => "https://checkbyai.net"));
  a.use((_req, res) => res.send("ok"));
  return a;
}

describe("trailing slash redirect", () => {
  it("301s a trailing-slash page URL to the slashless URL, keeping the query", async () => {
    const res = await request(app()).get("/pricing/?plan=pro");
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe("https://checkbyai.net/pricing?plan=pro");
  });

  it("collapses repeated trailing slashes", async () => {
    const res = await request(app()).get("/sponsor/42/acme-care//");
    expect(res.status).toBe(301);
    expect(res.headers.location).toBe("https://checkbyai.net/sponsor/42/acme-care");
  });

  it("leaves slashless URLs, the root and the API alone", async () => {
    expect((await request(app()).get("/pricing")).status).toBe(200);
    expect((await request(app()).get("/")).status).toBe(200);
    expect((await request(app()).get("/api/health/")).status).toBe(200);
  });

  it("leaves file-style paths alone", async () => {
    expect((await request(app()).get("/robots.txt/")).status).toBe(200);
  });

  it("only redirects GET and HEAD", async () => {
    expect((await request(app()).post("/pricing/")).status).toBe(200);
  });

  it("cannot be turned into an open redirect", async () => {
    const res = await request(app()).get("//evil.example/");
    expect(res.status).toBe(200);
    expect(res.headers.location).toBeUndefined();
  });

  it.each(["/\\evil.example/", "/\\/evil.example/", "//evil.example/", "/\t/evil.example/"])(
    "never redirects off-site for %j",
    (originalUrl) => {
      const redirect = vi.fn();
      const next = vi.fn();
      createTrailingSlashRedirect(() => "https://checkbyai.net")(
        { method: "GET", originalUrl } as any,
        { redirect } as any,
        next,
      );
      expect(redirect).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalled();
    },
  );
});
