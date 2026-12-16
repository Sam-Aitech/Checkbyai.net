import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (rel: string) => fs.readFileSync(path.resolve(rel), "utf8");

// The site rendered in the OS default font because index.html sets an unlayered
// `body { font-family }` that beats Tailwind's layered `font-sans`. These checks pin the whole chain
// (package, import, Tailwind family, inline stack, fallback face) so one link cannot silently drop out.
describe("typeface wiring", () => {
  it("depends on the self-hosted Public Sans variable font", () => {
    const pkg = JSON.parse(read("package.json"));
    expect(pkg.dependencies["@fontsource-variable/public-sans"]).toBeDefined();
  });

  it("imports the font CSS in the client entry", () => {
    expect(read("client/src/main.tsx")).toContain("@fontsource-variable/public-sans");
  });

  it("makes Public Sans the Tailwind sans family, with a metric-matched fallback before system fonts", () => {
    const config = read("tailwind.config.ts");
    expect(config).toMatch(/fontFamily:\s*\{[^}]*sans:\s*\[[^\]]*"Public Sans Variable"[^\]]*"Public Sans Fallback"/s);
    expect(read("client/src/index.css")).toMatch(/@font-face\s*\{[^}]*font-family:\s*"Public Sans Fallback"/s);
  });

  it("starts the inline body font stack with Public Sans so it does not override Tailwind", () => {
    const html = read("client/index.html");
    expect(html).toMatch(/body\s*\{[^}]*font-family:\s*"Public Sans Variable",\s*"Public Sans Fallback"/s);
  });

  it("keeps the CSP font-src on our own origin so the font is not blocked", () => {
    expect(read("server/securityHeaders.ts")).toContain(`fontSrc: ["'self'", "data:"]`);
  });
});

describe("type scale", () => {
  const css = read("client/src/index.css");
  it.each(["display", "h1", "h2", "h3", "lead", "body", "caption"])("defines the type-%s role", (role) => {
    expect(css).toMatch(new RegExp(`\\.type-${role}\\s*\\{[^}]*font-size:[^}]*line-height:[^}]*\\}`, "s"));
  });
});

describe("button geometry", () => {
  const button = read("client/src/components/ui/button.tsx");
  it("uses one control radius: no pill on any variant or size", () => {
    expect(button).not.toContain("rounded-full");
  });
  it("offers an inverse variant for ink surfaces", () => {
    expect(button).toMatch(/inverse:\s*"[^"]*surface-inverse-foreground/);
  });
  it("keeps brand as an alias so existing callers still render", () => {
    expect(button).toMatch(/brand:/);
  });
});

describe("layout primitives", () => {
  const sectionSource = () => read("client/src/components/layout/Section.tsx");
  it("exports Container with three widths and Section with a fixed vertical rhythm", () => {
    const section = sectionSource();
    expect(section).toContain("export function Container");
    expect(section).toContain("export function Section");
    for (const width of ["narrow", "default", "wide"]) expect(section).toContain(width);
  });
  it("uses one horizontal gutter", () => {
    const section = sectionSource();
    expect(section.match(/px-\d/g)?.length ?? 0).toBeGreaterThan(0);
    expect(new Set(section.match(/\bpx-\d+\b/g)).size).toBe(1);
  });
});

describe("tailwind colour map", () => {
  // A token that is not mapped here generates no utility, so `text-surface-inverse-accent` silently
  // renders in the inherited colour. Every --surface-inverse* token used by a class must be mapped.
  it("maps every inverse surface token to a utility", () => {
    const config = read("tailwind.config.ts");
    for (const token of ["--surface-inverse", "--surface-inverse-foreground", "--surface-inverse-muted", "--surface-inverse-border", "--surface-inverse-accent"]) {
      expect(config, token).toContain(`var(${token})`);
    }
  });

  it("every surface-inverse-* utility used in client source resolves to a mapped token", () => {
    const config = read("tailwind.config.ts");
    const mapped = new Set(["foreground", "muted", "border", "accent"].filter((k) => config.includes(`var(--surface-inverse-${k})`)));
    const used = new Set<string>();
    const walk = (dir: string) => {
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name)) {
          for (const m of fs.readFileSync(full, "utf8").matchAll(/\b(?:text|bg|border|ring|divide)-surface-inverse-([a-z]+)/g)) used.add(m[1]);
        }
      }
    };
    walk(path.resolve("client/src"));
    for (const key of used) expect(mapped.has(key), `surface-inverse-${key} is used but not mapped`).toBe(true);
  });
});
