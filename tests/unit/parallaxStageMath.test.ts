import { describe, expect, it } from "vitest";
import {
  computeStageState,
  parseParallaxUrlParams,
} from "../../client/src/lib/parallaxStageMath";
import {
  buildUkSponsorLatticeNodes,
  getCosForensicXRayScenario,
} from "../../client/src/lib/forensic3dModel";

describe("parseParallaxUrlParams (QA deterministic hooks)", () => {
  it("parses p, screenshot, and reducedMotion query parameters and clamps p to [0, 1]", () => {
    expect(parseParallaxUrlParams("?p=0.44&screenshot=1&reducedMotion=1")).toEqual({
      forcedP: 0.44,
      screenshotMode: true,
      reducedMotion: true,
    });
    expect(parseParallaxUrlParams("?p=1.8")).toEqual({
      forcedP: 1,
      screenshotMode: false,
      reducedMotion: false,
    });
    expect(parseParallaxUrlParams("?p=-0.2")).toEqual({
      forcedP: 0,
      screenshotMode: false,
      reducedMotion: false,
    });
    expect(parseParallaxUrlParams("?p=invalid")).toEqual({
      forcedP: null,
      screenshotMode: false,
      reducedMotion: false,
    });
  });
});

describe("computeStageState (5-chapter 4K multi-plane kinematics & culling)", () => {
  it("hides top chrome at p = 0 and reveals adaptive corner chrome once scrolling starts", () => {
    const atStart = computeStageState(0, { x: 0, y: 0 }, false);
    expect(atStart.topChromeVisible).toBe(false);

    const inScene2 = computeStageState(0.25, { x: 0, y: 0 }, false);
    expect(inScene2.topChromeVisible).toBe(true);
    expect(inScene2.topChromeTone).toBe("dark");

    const inDaylightScene3 = computeStageState(0.48, { x: 0, y: 0 }, false);
    expect(inDaylightScene3.topChromeVisible).toBe(true);
    expect(inDaylightScene3.topChromeTone).toBe("light");
  });

  it("prevents pre-wipe boundary flashes at transition start - 0.001 and start", () => {
    // Transition 2 -> 3 lateral basalt pier wipe starts strictly at p = 0.36
    const before23 = computeStageState(0.359, { x: 0, y: 0 }, false);
    expect(before23.scenes.s3.visible).toBe(false);
    expect(before23.wipes.pier23.visible).toBe(false);

    const start23 = computeStageState(0.36, { x: 0, y: 0 }, false);
    expect(start23.scenes.s3.visible).toBe(true);
    expect(start23.scenes.s3.clipLeftPct).toBe(100);

    // Transition 3 -> 4 vertical parapet wipe starts strictly at p = 0.56
    const before34 = computeStageState(0.559, { x: 0, y: 0 }, false);
    expect(before34.scenes.s4.visible).toBe(false);
    expect(before34.wipes.parapet34.visible).toBe(false);

    const start34 = computeStageState(0.56, { x: 0, y: 0 }, false);
    expect(start34.scenes.s4.visible).toBe(true);
    expect(start34.scenes.s4.clipTopPct).toBe(100);

    // Transition 4 -> 5 symmetrical vault doors swap strictly behind closed seam at p = 0.80
    const beforeSwap45 = computeStageState(0.799, { x: 0, y: 0 }, false);
    expect(beforeSwap45.scenes.s4.visible).toBe(true);
    expect(beforeSwap45.scenes.s5.visible).toBe(false);

    const afterSwap45 = computeStageState(0.801, { x: 0, y: 0 }, false);
    expect(afterSwap45.scenes.s4.visible).toBe(false);
    expect(afterSwap45.scenes.s5.visible).toBe(true);
  });

  it("enforces asymmetric edge-clamping and <= 6 active 4K textures across every scroll p", () => {
    for (let step = 0; step <= 500; step++) {
      const p = step / 500;
      const st = computeStageState(p, { x: -1, y: -1 }, false);
      expect(st.activeTextureCount, `activeTextureCount at p=${p}`).toBeLessThanOrEqual(6);

      // Right-anchored cutouts never pull inward left (tx >= 0)
      expect(st.scenes.s1.mid.txPct).toBeGreaterThanOrEqual(0);
      expect(st.scenes.s1.near.txPct).toBeGreaterThanOrEqual(0);
      expect(st.scenes.s2.mid.txPct).toBeGreaterThanOrEqual(0);
      expect(st.scenes.s3.mid.txPct).toBeGreaterThanOrEqual(0);
      expect(st.scenes.s3.near.txPct).toBeGreaterThanOrEqual(0);
      expect(st.scenes.s4.mid.txPct).toBeGreaterThanOrEqual(0);

      // Left-anchored cutouts never pull inward right (tx <= 0)
      expect(st.scenes.s2.near.txPct).toBeLessThanOrEqual(0);
      expect(st.scenes.s4.near.txPct).toBeLessThanOrEqual(0);

      // Bottom-anchored cutouts never pull inward upward (ty >= 0)
      expect(st.scenes.s1.mid.tyPct).toBeGreaterThanOrEqual(0);
      expect(st.scenes.s2.mid.tyPct).toBeGreaterThanOrEqual(0);
      expect(st.scenes.s3.mid.tyPct).toBeGreaterThanOrEqual(0);
      expect(st.scenes.s4.mid.tyPct).toBeGreaterThanOrEqual(0);
      expect(st.scenes.s5.mid.tyPct).toBeGreaterThanOrEqual(0);
    }
  });

  it("disables pointer offsets and optical blur when reducedMotion is active", () => {
    const withPointer = computeStageState(0.08, { x: 0.9, y: -0.7 }, false);
    const reduced = computeStageState(0.08, { x: 0.9, y: -0.7 }, true);
    expect(withPointer.coverWordmark.txPct).not.toBe(0);
    expect(reduced.coverWordmark.txPct).toBe(0);
    expect(computeStageState(0.18, { x: 0.5, y: 0.5 }, true).scenes.s1.near.blurPx).toBe(0);
  });
});

describe("3D WebGL stage data models", () => {
  it("builds deterministic UK regional lattice nodes reflecting live active/revoked ratios", () => {
    const nodes = buildUkSponsorLatticeNodes(141_472, 11_021);
    expect(nodes.length).toBeGreaterThanOrEqual(12);
    expect(nodes.some((n) => n.state === "revoked")).toBe(true);
    expect(nodes.some((n) => n.state === "active")).toBe(true);
  });

  it("returns CoS forensic X-ray layer profiles with compliant technical risk-signal copy", () => {
    const genuine = getCosForensicXRayScenario("genuine");
    const edited = getCosForensicXRayScenario("edited");
    const fake = getCosForensicXRayScenario("fake");

    expect(genuine.layers).toHaveLength(3);
    expect(genuine.tone).toBe("success");
    expect(edited.tone).toBe("warning");
    expect(fake.tone).toBe("danger");
    for (const s of [genuine, edited, fake]) {
      expect(s.summary.toLowerCase()).not.toMatch(/instant|real-time|definitive/);
    }
  });
});
