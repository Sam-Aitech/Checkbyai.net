import { build } from "esbuild";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { staticizeHtml } from "./lib/staticizeHtml";

const runTag = `${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
await mkdir("generated-artifacts", { recursive: true });
const bundle = path.resolve(`generated-artifacts/public-renderer.${runTag}.mjs`);
try {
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
    const staticPage = staticizeHtml(html);
    if (staticPage.h1Count !== 1) throw new Error(`Expected one H1 when rendering ${route}`);
    pages[route] = staticPage.html;
  }
  await mkdir("dist", { recursive: true });
  const tmpOut = path.resolve(`dist/ssr-pages.${runTag}.tmp.json`);
  await writeFile(tmpOut, JSON.stringify(pages));
  await rename(tmpOut, path.resolve("dist/ssr-pages.json"));
  console.log(`Prerendered ${Object.keys(pages).length} public pages from React.`);
} finally {
  await rm(bundle, { force: true });
}
