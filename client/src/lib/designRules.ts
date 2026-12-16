// Source-level design rules for the pages brought onto the design system. Pure string scanning so
// Vitest (Node, no DOM) can enforce them; tests/unit/designRules.test.ts holds the file list.

const PALETTE = "gray|slate|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const RAW_PALETTE = new RegExp(`\\b(?:bg|text|border|ring|from|to|via|divide|fill|stroke|outline|shadow|decoration|accent|caret)-(?:${PALETTE})-\\d{2,3}\\b`, "g");

/** A colour literal inside a className or style prop. SVG paint attributes (stroke="#..") are exempt. */
const COLOUR_IN_CLASS = /className=(?:"[^"]*|{`[^`]*|{"[^"]*)(?:#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\()/g;
const COLOUR_IN_STYLE = /style=\{\{[^}]*(?:#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\()/g;

const BUTTON_IN_LINK = /<Link\b[^>]*>\s*<Button\b/g;
const PILL_BUTTON = /<(?:Button|button)\b[^>]*className=(?:"[^"]*|{"[^"]*|{`[^`]*)\brounded-full\b/g;
const H1_WITHOUT_ROLE = /<h1\b(?![^>]*\btype-(?:display|h1|h2)\b)[^>]*>/g;

export function findDesignViolations(source: string): string[] {
  const found: string[] = [];
  const add = (label: string, re: RegExp) => {
    for (const m of source.matchAll(re)) found.push(`${label}: ${m[0].trim().slice(0, 80)}`);
  };
  add("raw palette class", RAW_PALETTE);
  add("colour literal in className", COLOUR_IN_CLASS);
  add("colour literal in style", COLOUR_IN_STYLE);
  add("Button nested in Link", BUTTON_IN_LINK);
  add("pill on a button", PILL_BUTTON);
  add("h1 without a type role", H1_WITHOUT_ROLE);
  return found;
}
