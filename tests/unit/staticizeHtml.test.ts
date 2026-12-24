import { describe, expect, it } from "vitest";
import { staticizeHtml } from "../../scripts/lib/staticizeHtml";

describe("staticizeHtml", () => {
  it("makes hidden content visible and drops transforms, leaving other styles alone", () => {
    const { html } = staticizeHtml(
      '<div style="opacity:0;transform:translateY(20px);color:red"><p style="opacity:0.5">x</p></div>',
    );
    expect(html).toBe('<div style="opacity:1;color:red"><p style="opacity:0.5">x</p></div>');
  });

  it("counts every h1, including nested ones", () => {
    expect(staticizeHtml("<h2>no</h2>").h1Count).toBe(0);
    expect(staticizeHtml("<main><section><h1>a</h1></section></main><h1>b</h1>").h1Count).toBe(2);
  });

  it("serialises a fragment without adding a document wrapper", () => {
    const input = '<!--$--><a href="/x?a=1&amp;b=2">A &amp; B</a><br><!--/$-->';
    expect(staticizeHtml(input).html).toBe(input);
  });
});
