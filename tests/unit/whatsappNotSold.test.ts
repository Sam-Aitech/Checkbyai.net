import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALERT_TIMING_COPY, isChannelAllowed, WHATSAPP_ALERTS_LIVE } from "@shared/planTiers";

const ROOT = join(import.meta.dirname, "..", "..");
/** Customer-facing files that describe or sell alerts. */
const SALES_FILES = execFileSync("git", ["ls-files", "client/src", "client/index.html", "client/public", "shared"], { cwd: ROOT, encoding: "utf8" })
  .split("\n")
  .filter((f) => /\.(tsx?|html|svg|txt|json|xml)$/.test(f) && !/pages\/AIGuide|public\/guides|public\/privacy|icons\/|\.test\./.test(f))
  .concat(["server/services/freeWatch.ts", "server/routes/billing.ts", "server/routes/seo.ts", "server/scripts/seedProducts.ts"]);

describe("WhatsApp alerts are not sold until they can be delivered", () => {
  it("is switched off", () => {
    expect(WHATSAPP_ALERTS_LIVE).toBe(false);
  });

  it("no sales copy promises WhatsApp", () => {
    const offending = SALES_FILES.flatMap((file) =>
      readFileSync(join(ROOT, file), "utf8").split("\n")
        // Capitalised in copy; identifiers use whatsapp/whatsappEnabled.
        .filter((line) => /WhatsApp/.test(line) && !/^\s*(\/\/|\*|\/\*|\{\/\*)|WHATSAPP_ALERTS_LIVE|setWhatsapp|"whatsapp"/.test(line))
        .map((line) => `${file}: ${line.trim().slice(0, 100)}`));
    expect(offending).toEqual([]);
  });

  it("Alert Pass promises, and includes, email and text", () => {
    expect(ALERT_TIMING_COPY.alert_pass).toBe("Next-morning email and text alert after the nightly register check");
    expect(isChannelAllowed("alert_pass", "email")).toBe(true);
    expect(isChannelAllowed("alert_pass", "sms")).toBe(true);
  });
});
