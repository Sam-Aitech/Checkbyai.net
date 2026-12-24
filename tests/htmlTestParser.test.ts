import { parse } from "node-html-parser";
import { describe, expect, it } from "vitest";

// Other tests read HTML through node-html-parser; this checks the selectors and
// serialisation they rely on against the installed parser stack.
describe("node-html-parser test stack", () => {
  const html =
    '<!doctype html><html><body><div id="a"><a href="/1">one</a><a href="/2.csv">two &amp; 3</a></div>' +
    "<ul><li>first</li><li>second</li></ul></body></html>";

  it("parses, matches selectors and serialises", () => {
    const root = parse(html);
    expect(root.querySelector("a[href$='.csv']")?.text).toBe("two & 3");
    expect(root.querySelector("ul li:nth-child(2)")?.text).toBe("second");
    expect(root.querySelectorAll("#a > a")).toHaveLength(2);

    root.querySelector("li")?.remove();
    root.querySelector("#a")?.insertAdjacentHTML("beforeend", "<span>z</span>");
    expect(root.querySelector("body")?.innerHTML).toBe(
      '<div id="a"><a href="/1">one</a><a href="/2.csv">two &amp; 3</a><span>z</span></div><ul><li>second</li></ul>',
    );
  });
});
