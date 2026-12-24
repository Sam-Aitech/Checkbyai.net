import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { parse } from "node-html-parser";
import { beforeAll, describe, expect, it } from "vitest";
import { publicPageContent } from "../server/ssr/publicPageContent";

const EXPECTED_4K_LAYERS = [
  "s1-scene-3840.webp",
  "s1-mid-3840.webp",
  "s1-near-3840.webp",
  "s2-scene-3840.webp",
  "s2-mid-3840.webp",
  "s2-near-3840.webp",
  "s3-scene-3840.webp",
  "s3-mid-3840.webp",
  "s3-near-3840.webp",
  "s4-scene-3840.webp",
  "s4-mid-3840.webp",
  "s4-near-3840.webp",
  "s5-scene-3840.webp",
  "s5-mid-3840.webp",
  "s5-near-3840.webp",
  "w23-pier-3840.webp",
  "w34-parapet-3840.webp",
  "w45-door-left-3840.webp",
  "w45-door-right-3840.webp",
] as const;

beforeAll(() => {
  execFileSync(process.execPath, ["node_modules/tsx/dist/cli.mjs", "scripts/prerender-public.ts"], {
    cwd: path.resolve("."),
    stdio: "pipe",
  });
}, 60_000);

describe("5-chapter 4K Nano Banana Parallax homepage integration", () => {
  it("ships all 19 4K WebP multi-plane and wipe layers on disk", () => {
    for (const file of EXPECTED_4K_LAYERS) {
      const full = path.resolve("client/public/assets/layers", file);
      expect(fs.existsSync(full), `missing ${file}`).toBe(true);
      expect(fs.statSync(full).size, `empty ${file}`).toBeGreaterThan(10_000);
    }
  });

  it("prerenders the 5-chapter 4K stage with Z-sandwiched cover title, zero async-decoding layer flashes, native dialogs, and single H1", () => {
    const html = publicPageContent("/");
    const $ = (selector: string) => parse(html).querySelectorAll(selector);

    expect($("h1")).toHaveLength(1);
    expect($("h1").map((h1) => h1.text).join("")).toContain("Get notified when your sponsor's licence changes");
    expect($(".cover-title").length).toBe(1);
    expect($("[data-top-chrome]").length).toBe(1);
    expect($("dialog").length).toBeGreaterThanOrEqual(2);

    for (const file of EXPECTED_4K_LAYERS) {
      const img = $(`img[src="/assets/layers/${file}"]`);
      expect(img.length, `expected <img> for ${file}`).toBe(1);
      expect(img[0].getAttribute("decoding"), `${file} must omit decoding="async"`).toBeUndefined();
    }
  });
});
