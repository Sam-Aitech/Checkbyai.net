import { parseFragment, serialize } from "parse5";
import { htmlElements } from "../../server/utils/htmlElements";

/**
 * Intersection/scroll animations have no browser to activate them in a no-JS
 * response, so keep all real content visible until React takes over.
 */
export function staticizeHtml(source: string): { html: string; h1Count: number } {
  const fragment = parseFragment(source);
  let h1Count = 0;
  for (const element of htmlElements(fragment)) {
    if (element.tagName === "h1") h1Count++;
    const style = element.attrs.find((attr) => attr.name === "style");
    if (style) {
      style.value = style.value
        .replace(/opacity:\s*0(?=;|$)/g, "opacity:1")
        .replace(/transform:[^;]*(;|$)/g, "");
    }
  }
  return { html: serialize(fragment), h1Count };
}
