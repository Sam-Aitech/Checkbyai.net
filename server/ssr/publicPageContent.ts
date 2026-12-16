import fs from "node:fs";
import path from "node:path";

let pages: Record<string, string> | undefined;

/** Build output is private to the server, never an express.static directory. */
export function publicPageContent(route: string): string {
  pages ??= JSON.parse(fs.readFileSync(path.resolve("dist/ssr-pages.json"), "utf8"));
  const body = pages?.[route];
  if (!body) throw new Error(`Missing prerendered public page: ${route}. Run npm run build.`);
  return body;
}
