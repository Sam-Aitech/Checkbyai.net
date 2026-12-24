import type { DefaultTreeAdapterTypes } from "parse5";

type Node = DefaultTreeAdapterTypes.Node;
type Element = DefaultTreeAdapterTypes.Element;

/**
 * Every element under `root` in document order, including <template> content.
 * Uses an explicit stack, so deeply nested input cannot overflow the call stack.
 */
export function* htmlElements(root: Node): Generator<Element> {
  const stack: Node[] = [root];
  while (stack.length > 0) {
    const node = stack.pop()!;
    if ("tagName" in node) yield node;
    const parent = "content" in node ? node.content : node;
    if ("childNodes" in parent) {
      // Reversed, so the first child is popped first.
      for (const child of [...parent.childNodes].reverse()) stack.push(child);
    }
  }
}
