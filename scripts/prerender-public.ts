import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { load } from "cheerio";

await mkdir("generated-artifacts", { recursive: true });
const bundle = path.resolve("generated-artifacts/public-renderer.mjs");
await build({
  entryPoints: ["client/src/ssr/publicPages.tsx"],
  outfile: bundle,
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  jsx: "automatic",
  alias: {
    "@": path.resolve("client/src"),
    "@shared": path.resolve("shared"),
    "@assets": path.resolve("attached_assets"),
  },
  loader: { ".png": "dataurl", ".jpg": "dataurl", ".webp": "dataurl", ".svg": "dataurl", ".css": "empty" },
  define: { "import.meta.env": '{"DEV":false,"PROD":true,"SSR":true}' },
});
const { renderPublicPages } = await import(pathToFileURL(bundle).href);
const pages = renderPublicPages() as Record<string, string>;
for (const [route, html] of Object.entries(pages)) {
  const $ = load(html, null, false);
  // Intersection/scroll animations have no browser to activate them in a
  // no-JS response. Keep all real content visible until React takes over.
  $("[style]").each((_, el) => {
    const style = $(el).attr("style") ?? "";
    $(el).attr("style", style.replace(/opacity:\s*0(?=;|$)/g, "opacity:1")
      .replace(/transform:[^;]*(;|$)/g, ""));
  });
  if ($("h1").length !== 1) throw new Error(`Expected one H1 when rendering ${route}`);
  pages[route] = $.html();
}
await mkdir("dist", { recursive: true });
await writeFile("dist/ssr-pages.json", JSON.stringify(pages));
console.log(`Prerendered ${Object.keys(pages).length} public pages from React.`);
