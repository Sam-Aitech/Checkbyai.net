import { afterEach, describe, expect, it, vi } from "vitest";
import { discoverCsvUrl } from "../../server/utils/sponsorListFetcher";

// Pins how the gov.uk page is read, so a parser change cannot silently alter which link wins.
const HOST = "https://assets.publishing.service.gov.uk/media";

function serve(body: string) {
  vi.stubGlobal("fetch", vi.fn(async () =>
    new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } })));
}

afterEach(() => vi.unstubAllGlobals());

describe("CSV link selection on the gov.uk page", () => {
  it("takes the first allowed link in document order, however deeply it is nested", async () => {
    serve(`<html><body>
      <a href="http://assets.publishing.service.gov.uk/media/plain.csv">not https</a>
      <a href="https://evil.example/x.csv">other host</a>
      <a href="${HOST}/guide.pdf">not csv</a>
      <a>no href</a>
      <div><table><tr><td><A HREF="${HOST}/first.csv">first</A></td></tr></table></div>
      <a href="${HOST}/second.csv">second</a>
    </body></html>`);
    await expect(discoverCsvUrl()).resolves.toBe(`${HOST}/first.csv`);
  });

  it("decodes entities in the href and survives unclosed markup", async () => {
    serve(`<div><p><a href="${HOST}/a.csv?x=1&amp;y=2">register`);
    await expect(discoverCsvUrl()).resolves.toBe(`${HOST}/a.csv?x=1&y=2`);
  });

  it("ignores links that exist only in comments or script text", async () => {
    serve(`<!-- <a href="${HOST}/comment.csv">c</a> -->
      <script>var s = '<a href="${HOST}/script.csv">s</a>';</script>
      <template><a href="${HOST}/template.csv">t</a></template>
      <a href="${HOST}/real.csv">real</a>`);
    await expect(discoverCsvUrl()).resolves.toBe(`${HOST}/template.csv`);
  });
});
