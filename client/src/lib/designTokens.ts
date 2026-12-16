// Pure helpers for reading the CSS custom properties in index.css and checking WCAG contrast.
// No DOM and no path aliases, so Vitest (Node) can import this directly.

export type Rgb = [number, number, number];
export type TokenMap = Record<string, string>;

/** Collects `--name: value;` declarations from every block whose selector is exactly `selector`. */
export function parseTokens(css: string, selector: string): TokenMap {
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const tokens: TokenMap = {};
  const blockRe = /([^{}]+)\{([^{}]*)\}/g;
  for (const match of stripped.matchAll(blockRe)) {
    const selectors = match[1].split(",").map((s) => s.trim());
    if (!selectors.includes(selector)) continue;
    for (const decl of match[2].matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) {
      tokens[decl[1]] = decl[2].trim();
    }
  }
  return tokens;
}

function hslToRgb(h: number, s: number, l: number): Rgb {
  const sat = s / 100;
  const light = l / 100;
  const a = sat * Math.min(light, 1 - light);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return light - a * Math.max(-1, Math.min(k - 3, Math.min(9 - k, 1)));
  };
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

/** Resolves a token (following var() references) to an opaque RGB triple. Throws if it cannot. */
export function resolveColor(tokens: TokenMap, name: string, depth = 0): Rgb {
  const raw = tokens[name];
  if (raw === undefined) throw new Error(`Token ${name} is not defined`);
  if (depth > 8) throw new Error(`Token ${name} has a var() cycle`);

  const ref = raw.match(/^var\(\s*(--[\w-]+)\s*\)$/);
  if (ref) return resolveColor(tokens, ref[1], depth + 1);

  const hsl = raw.match(/^hsl\(\s*([\d.]+)\s*,\s*([\d.]+)%\s*,\s*([\d.]+)%\s*\)$/i);
  if (hsl) return hslToRgb(Number(hsl[1]), Number(hsl[2]), Number(hsl[3]));

  const hex = raw.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  throw new Error(`Token ${name} has an unsupported colour value: ${raw}`);
}

function channel(c: number): number {
  const v = c / 255;
  return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

function luminance([r, g, b]: Rgb): number {
  return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
}

/** WCAG 2.x contrast ratio between two opaque colours (1 to 21). */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}
