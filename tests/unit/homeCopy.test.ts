import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { HOME_H1, HOME_LEAD, HOME_SEO_PARAGRAPH } from "@shared/homeCopy";

const root = path.resolve(".");
const read = (rel: string) => fs.readFileSync(path.join(root, rel), "utf8");
const listTsx = (rel: string) => {
  const dir = path.join(root, rel);
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".tsx")).map((f) => `${rel}/${f}`) : [];
};

// Claims the product cannot back up. The UI brief bans "moment/real-time"; Terms give a 14-day
// window, not 30; annual passes do not renew so "cancel anytime" is wrong on them; and the testimonial
// could not be verified.
const BANNED: Array<[RegExp, string]> = [
  [/\bthe moment\b/i, "brief bans 'the moment'"],
  [/\breal-time\b/i, "brief bans real-time"],
  [/\binstant(ly)?\b/i, "no tier delivers instantly"],
  [/money-back|no questions asked/i, "Terms give a 14-day cooling-off window"],
  [/Rahul/, "unverified testimonial"],
  [/12-Hour Advantage/i, "unsupported timing claim"],
  [/bureaucratic/i, "alarmist"],
  [/silently rejected/i, "alarmist"],
  [/free,? unlimited/i, "anonymous search is limited to one per day"],
];

const HOME_FILES = ["client/src/components/HeroSection.tsx", ...listTsx("client/src/components/home")];

describe("home copy", () => {
  it.each(HOME_FILES)("%s contains no banned claim", (file) => {
    const source = read(file);
    for (const [pattern, why] of BANNED) expect(source, `${file}: ${why}`).not.toMatch(pattern);
  });

  it("HeroSection renders the shared H1 literally (funnelCopy.test.ts pins the literal)", () => {
    expect(read("client/src/components/HeroSection.tsx")).toContain(HOME_H1);
  });

  it("copy constants are plain text, safe to emit into HTML unescaped", () => {
    for (const text of [HOME_H1, HOME_LEAD, HOME_SEO_PARAGRAPH]) expect(text).not.toMatch(/[<>&]/);
  });

  it("the Sponsor Monitor page no longer shows the unverified testimonial", () => {
    expect(read("client/src/pages/SponsorMonitor.tsx")).not.toContain("Rahul");
  });
});
