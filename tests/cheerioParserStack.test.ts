import { load } from "cheerio";
import { describe, expect, it } from "vitest";

// cheerio sits on top of overridden parser packages (package.json `overrides`). A version
// check cannot see an API break between them, so this drives the real stack end to end.
describe("cheerio with the overridden parser stack", () => {
  const html =
    '<!doctype html><html><body><div id="a"><a href="/1">one</a><a href="/2.csv">two &amp; 3</a></div>' +
    "<ul><li>first</li><li>second</li></ul></body></html>";

  it("parses, matches selectors and serialises", () => {
    const $ = load(html);
    expect($("a[href$='.csv']").text()).toBe("two & 3");
    expect($("ul li:nth-child(2)").text()).toBe("second");
    expect($("#a > a")).toHaveLength(2);

    $("li").first().remove();
    $("#a").append("<span>z</span>");
    expect($("body").html()).toBe(
      '<div id="a"><a href="/1">one</a><a href="/2.csv">two &amp; 3</a><span>z</span></div><ul><li>second</li></ul>',
    );
  });
});
