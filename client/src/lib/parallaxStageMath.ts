// Pure deterministic scroll kinematics, wipe-window masks, asymmetric edge-clamping,
// and <= 6 active 4K texture culling for the 5-chapter CheckByAI Nano Banana Parallax stage.

export interface ParallaxUrlParams {
  forcedP: number | null;
  screenshotMode: boolean;
  reducedMotion: boolean;
}

export interface PlaneTransform {
  visible: boolean;
  txPct: number;
  tyPct: number;
  scale: number;
  opacity: number;
  blurPx: number;
}

export interface SceneLayersState {
  visible: boolean;
  clipLeftPct: number;
  clipTopPct: number;
  copyOpacity: number;
  copyTyPx: number;
  copyInteractive: boolean;
  scene: PlaneTransform;
  mid: PlaneTransform;
  near: PlaneTransform;
}

export interface WipePlaneState {
  visible: boolean;
  txPct: number;
  tyPct: number;
}

export interface ParallaxStageState {
  p: number;
  activeChapter: 1 | 2 | 3 | 4 | 5;
  topChromeVisible: boolean;
  topChromeTone: "dark" | "light";
  activeTextureCount: number;
  coverWordmark: {
    visible: boolean;
    txPct: number;
    tyPct: number;
    scale: number;
    opacity: number;
  };
  scenes: {
    s1: SceneLayersState;
    s2: SceneLayersState;
    s3: SceneLayersState;
    s4: SceneLayersState;
    s5: SceneLayersState;
  };
  wipes: {
    pier23: WipePlaneState;
    parapet34: WipePlaneState;
    doorLeft45: WipePlaneState;
    doorRight45: WipePlaneState;
  };
}

const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
const invLerp = (a: number, b: number, v: number): number => clamp((v - a) / (b - a), 0, 1);
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (t: number): number => t * t * (3 - 2 * t);

function hiddenPlane(txPct = 0, tyPct = 0): PlaneTransform {
  return { visible: false, txPct, tyPct, scale: 1, opacity: 1, blurPx: 0 };
}

function hiddenScene(midTx = 0, midTy = 0, nearTx = 0, nearTy = 0): SceneLayersState {
  return {
    visible: false,
    clipLeftPct: 0,
    clipTopPct: 0,
    copyOpacity: 0,
    copyTyPx: 18,
    copyInteractive: false,
    scene: hiddenPlane(0, 0),
    mid: hiddenPlane(midTx, midTy),
    near: hiddenPlane(nearTx, nearTy),
  };
}

export function parseParallaxUrlParams(search: string): ParallaxUrlParams {
  const params = new URLSearchParams(search.startsWith("?") ? search : `?${search}`);
  const rawP = params.get("p");
  let forcedP: number | null = null;
  if (rawP !== null && rawP.trim() !== "") {
    const parsed = Number(rawP);
    if (Number.isFinite(parsed)) {
      forcedP = clamp(parsed, 0, 1);
    }
  }
  return {
    forcedP,
    screenshotMode: params.get("screenshot") === "1",
    reducedMotion: params.get("reducedMotion") === "1",
  };
}

export function computeStageState(
  rawP: number,
  rawPointer: { x: number; y: number },
  reducedMotion: boolean,
): ParallaxStageState {
  const p = clamp(Number.isFinite(rawP) ? rawP : 0, 0, 1);
  const px = reducedMotion ? 0 : clamp(rawPointer.x || 0, -1, 1);
  const py = reducedMotion ? 0 : clamp(rawPointer.y || 0, -1, 1);

  const activeChapter: 1 | 2 | 3 | 4 | 5 =
    p < 0.19 ? 1 : p < 0.39 ? 2 : p < 0.59 ? 3 : p < 0.80 ? 4 : 5;

  const topChromeVisible = p > 0.025;
  const topChromeTone: "dark" | "light" = p >= 0.395 && p <= 0.585 ? "light" : "dark";

  // ── Scene 1 (0.00 .. 0.20): London Twilight Cover + Forward Aperture Zoom (0.14 .. 0.20) ──
  const s1Visible = p <= 0.20;
  let s1: SceneLayersState;
  if (!s1Visible) {
    s1 = hiddenScene(12, 16, 12, 0);
  } else {
    const restT = invLerp(0, 0.14, p);
    const zoomT = smoothstep(invLerp(0.14, 0.20, p));
    const copyOut = smoothstep(invLerp(0.11, 0.16, p));
    // Keep Canary Wharf unobstructed by resting mid (+9% right, +14% down) and near (+9% right)
    const midTx = Math.max(0, 9 + restT * 2.5 + zoomT * 26 - px * 1.4);
    const midTy = Math.max(0, 14 + restT * 2.0 + zoomT * 24 - py * 1.0);
    const nearTx = Math.max(0, 9 + restT * 3.5 + zoomT * 32 - px * 2.2);
    const blur = reducedMotion ? 0 : zoomT > 0.04 ? Number((zoomT * 9).toFixed(2)) : 0;

    s1 = {
      visible: true,
      clipLeftPct: 0,
      clipTopPct: 0,
      copyOpacity: Number((1 - copyOut).toFixed(3)),
      copyTyPx: reducedMotion ? 0 : Number((-copyOut * 24).toFixed(1)),
      copyInteractive: p < 0.15,
      scene: {
        visible: true,
        txPct: reducedMotion ? 0 : Number((-restT * 1.2 + px * 0.45).toFixed(3)),
        tyPct: reducedMotion ? 0 : Number((-restT * 0.8 + py * 0.35).toFixed(3)),
        scale: reducedMotion ? 1.08 : Number((1.08 + restT * 0.03 + zoomT * 0.08).toFixed(4)),
        opacity: Number((1 - smoothstep(invLerp(0.15, 0.20, p))).toFixed(3)),
        blurPx: 0,
      },
      mid: {
        visible: zoomT < 0.98,
        txPct: Number(midTx.toFixed(3)),
        tyPct: Number(midTy.toFixed(3)),
        scale: reducedMotion ? 1.02 : Number((1.02 + zoomT * 0.26).toFixed(4)),
        opacity: 1,
        blurPx: blur > 0 ? Number((blur * 0.6).toFixed(2)) : 0,
      },
      near: {
        visible: zoomT < 0.98,
        txPct: Number(nearTx.toFixed(3)),
        tyPct: 0,
        scale: reducedMotion ? 1.02 : Number((1.02 + zoomT * 0.36).toFixed(4)),
        opacity: 1,
        blurPx: blur,
      },
    };
  }

  // Z-sandwiched monumental cover title (between s1-scene and s1-mid / s1-near)
  const wmVisible = p <= 0.165;
  const wmT = invLerp(0, 0.16, p);
  const coverWordmark = {
    visible: wmVisible,
    txPct: reducedMotion ? 0 : Number((-wmT * 3.5 - px * 0.85).toFixed(3)),
    tyPct: reducedMotion ? 0 : Number((-wmT * 4.5 - py * 0.55).toFixed(3)),
    scale: reducedMotion ? 1 : Number((1 + wmT * 0.08).toFixed(4)),
    opacity: wmVisible ? Number((1 - smoothstep(invLerp(0.09, 0.16, p))).toFixed(3)) : 0,
  };

  // ── Transition 2 -> 3 Lateral Basalt Pier Wipe (0.36 .. 0.42) ──
  const inWipe23 = p >= 0.36 && p <= 0.42;
  const t23 = smoothstep(invLerp(0.36, 0.42, p));
  const pier23Tx = lerp(84, -84, t23);
  const pier23: WipePlaneState = {
    visible: inWipe23,
    txPct: Number(pier23Tx.toFixed(3)),
    tyPct: 0,
  };

  // ── Scene 2 (0.14 .. 0.42): Register Observatory + 3D UK Pulse Lattice ──
  const s2Visible = p >= 0.14 && p <= 0.42;
  let s2: SceneLayersState;
  if (!s2Visible) {
    s2 = hiddenScene(2, 2, -2, 0);
  } else {
    const enterT = smoothstep(invLerp(0.15, 0.21, p));
    const exitT = smoothstep(invLerp(0.34, 0.38, p));
    const driftT = invLerp(0.18, 0.38, p);
    const copyOp = Math.min(enterT, 1 - exitT);
    // Cull s2.near during wipe23 so active 4K textures never exceed 6!
    const showNear = p >= 0.19 && p < 0.36;
    const showMid = p >= 0.18 && p < 0.40;

    s2 = {
      visible: true,
      clipLeftPct: 0,
      clipTopPct: 0,
      copyOpacity: Number(copyOp.toFixed(3)),
      copyTyPx: reducedMotion ? 0 : Number(((1 - enterT) * 18 - exitT * 16).toFixed(1)),
      copyInteractive: p >= 0.18 && p <= 0.36,
      scene: {
        visible: true,
        txPct: reducedMotion ? 0 : Number((lerp(1.4, -1.4, driftT) + px * 0.4).toFixed(3)),
        tyPct: reducedMotion ? 0 : Number((py * 0.3).toFixed(3)),
        scale: 1.1,
        opacity: 1,
        blurPx: 0,
      },
      mid: {
        visible: showMid,
        txPct: Number(Math.max(0, 2 + driftT * 4 - px * 1.1).toFixed(3)),
        tyPct: Number(Math.max(0, 1.5 + (1 - enterT) * 6 - py * 0.8).toFixed(3)),
        scale: 1.03,
        opacity: 1,
        blurPx: 0,
      },
      near: {
        visible: showNear,
        txPct: Number(Math.min(0, -1.5 - driftT * 4.5 - px * 1.8).toFixed(3)),
        tyPct: 0,
        scale: 1.04,
        opacity: 1,
        blurPx: 0,
      },
    };
  }

  // ── Transition 3 -> 4 Vertical Parapet Wipe (0.56 .. 0.62) ──
  const inWipe34 = p >= 0.56 && p <= 0.62;
  const t34 = smoothstep(invLerp(0.56, 0.62, p));
  const parapet34Ty = lerp(84, -84, t34);
  const parapet34: WipePlaneState = {
    visible: inWipe34,
    txPct: 0,
    tyPct: Number(parapet34Ty.toFixed(3)),
  };

  // ── Scene 3 (0.36 .. 0.62): Alabaster Daylight Studio + 3D Alert Digest Preview ──
  const s3Visible = p >= 0.36 && p <= 0.62;
  let s3: SceneLayersState;
  if (!s3Visible) {
    s3 = hiddenScene(2, 2, 2, 0);
  } else {
    const clipLeftPct = p < 0.42 ? Number(clamp(50 + pier23Tx, 0, 100).toFixed(3)) : 0;
    const enterT = smoothstep(invLerp(0.39, 0.44, p));
    const exitT = smoothstep(invLerp(0.54, 0.58, p));
    const driftT = invLerp(0.40, 0.58, p);
    const copyOp = Math.min(enterT, 1 - exitT);
    const showNear = p >= 0.41 && p < 0.56;
    const showMid = p >= 0.39 && p < 0.59;

    s3 = {
      visible: true,
      clipLeftPct,
      clipTopPct: 0,
      copyOpacity: Number(copyOp.toFixed(3)),
      copyTyPx: reducedMotion ? 0 : Number(((1 - enterT) * 18 - exitT * 16).toFixed(1)),
      copyInteractive: p >= 0.40 && p <= 0.56,
      scene: {
        visible: true,
        txPct: reducedMotion ? 0 : Number((lerp(1.2, -1.2, driftT) + px * 0.4).toFixed(3)),
        tyPct: reducedMotion ? 0 : Number((lerp(0.8, -0.8, driftT) + py * 0.3).toFixed(3)),
        scale: 1.1,
        opacity: 1,
        blurPx: 0,
      },
      mid: {
        visible: showMid,
        txPct: Number(Math.max(0, 2 + driftT * 4 - px * 1.1).toFixed(3)),
        tyPct: Number(Math.max(0, 1.5 + driftT * 2.5 - py * 0.8).toFixed(3)),
        scale: 1.03,
        opacity: 1,
        blurPx: 0,
      },
      near: {
        visible: showNear,
        txPct: Number(Math.max(0, 2 + driftT * 5.5 - px * 1.9).toFixed(3)),
        tyPct: 0,
        scale: 1.04,
        opacity: 1,
        blurPx: 0,
      },
    };
  }

  // ── Transition 4 -> 5 Symmetrical Vault Doors (0.76 .. 0.84, closed seam swap at p = 0.80) ──
  const inWipe45 = p >= 0.76 && p <= 0.84;
  let doorOffsetPct = 56;
  if (inWipe45) {
    if (p < 0.795) {
      const closeT = smoothstep(invLerp(0.76, 0.795, p));
      doorOffsetPct = lerp(56, 0, closeT);
    } else if (p <= 0.805) {
      doorOffsetPct = 0;
    } else {
      const openT = smoothstep(invLerp(0.805, 0.84, p));
      doorOffsetPct = lerp(0, 56, openT);
    }
  }
  const doorLeft45: WipePlaneState = {
    visible: inWipe45,
    txPct: Number((-doorOffsetPct).toFixed(3)),
    tyPct: 0,
  };
  const doorRight45: WipePlaneState = {
    visible: inWipe45,
    txPct: Number(doorOffsetPct.toFixed(3)),
    tyPct: 0,
  };

  // ── Scene 4 (0.56 .. 0.80): Forensic Vault + Grouped Revocations + 3D CoS Forensic Scanner ──
  const s4Visible = p >= 0.56 && p < 0.80;
  let s4: SceneLayersState;
  if (!s4Visible) {
    s4 = hiddenScene(2, 2, -2, 0);
  } else {
    const clipTopPct = p < 0.62 ? Number(clamp(50 + parapet34Ty, 0, 100).toFixed(3)) : 0;
    const enterT = smoothstep(invLerp(0.59, 0.64, p));
    const exitT = smoothstep(invLerp(0.74, 0.78, p));
    const driftT = invLerp(0.60, 0.78, p);
    const copyOp = Math.min(enterT, 1 - exitT);
    const showNear = p >= 0.61 && p < 0.76;
    const showMid = p >= 0.59 && p < 0.78;

    s4 = {
      visible: true,
      clipLeftPct: 0,
      clipTopPct,
      copyOpacity: Number(copyOp.toFixed(3)),
      copyTyPx: reducedMotion ? 0 : Number(((1 - enterT) * 18 - exitT * 16).toFixed(1)),
      copyInteractive: p >= 0.60 && p <= 0.76,
      scene: {
        visible: true,
        txPct: reducedMotion ? 0 : Number((lerp(1.0, -1.0, driftT) + px * 0.4).toFixed(3)),
        tyPct: reducedMotion ? 0 : Number((lerp(1.0, -1.0, driftT) + py * 0.3).toFixed(3)),
        scale: 1.1,
        opacity: 1,
        blurPx: 0,
      },
      mid: {
        visible: showMid,
        txPct: Number(Math.max(0, 2 + driftT * 3.5 - px * 1.1).toFixed(3)),
        tyPct: Number(Math.max(0, 1.5 + driftT * 2.5 - py * 0.8).toFixed(3)),
        scale: 1.03,
        opacity: 1,
        blurPx: 0,
      },
      near: {
        visible: showNear,
        txPct: Number(Math.min(0, -1.5 - driftT * 4.5 - px * 1.8).toFixed(3)),
        tyPct: 0,
        scale: 1.04,
        opacity: 1,
        blurPx: 0,
      },
    };
  }

  // ── Scene 5 (0.80 .. 1.00): Twilight Horizon Finale + Balanced Plans + Modals ──
  const s5Visible = p >= 0.80;
  let s5: SceneLayersState;
  if (!s5Visible) {
    s5 = hiddenScene(0, 2, 0, 0);
  } else {
    const enterT = smoothstep(invLerp(0.81, 0.86, p));
    const driftT = invLerp(0.82, 1.0, p);
    const showNear = p >= 0.84;

    s5 = {
      visible: true,
      clipLeftPct: 0,
      clipTopPct: 0,
      copyOpacity: Number(enterT.toFixed(3)),
      copyTyPx: reducedMotion ? 0 : Number(((1 - enterT) * 18).toFixed(1)),
      copyInteractive: p >= 0.82,
      scene: {
        visible: true,
        txPct: reducedMotion ? 0 : Number((px * 0.35).toFixed(3)),
        tyPct: reducedMotion ? 0 : Number((lerp(0.8, -0.8, driftT) + py * 0.25).toFixed(3)),
        scale: 1.08,
        opacity: 1,
        blurPx: 0,
      },
      mid: {
        visible: true,
        txPct: 0,
        tyPct: Number(Math.max(0, 1 + (1 - driftT) * 3 - py * 0.6).toFixed(3)),
        scale: 1.03,
        opacity: 1,
        blurPx: 0,
      },
      near: {
        visible: showNear,
        txPct: 0,
        tyPct: 0,
        scale: reducedMotion ? 1.02 : Number((1.02 + driftT * 0.06).toFixed(4)),
        opacity: 1,
        blurPx: 0,
      },
    };
  }

  const scenes = { s1, s2, s3, s4, s5 };
  const wipes = { pier23, parapet34, doorLeft45, doorRight45 };

  let activeTextureCount = 0;
  for (const sc of Object.values(scenes)) {
    if (!sc.visible) continue;
    if (sc.scene.visible) activeTextureCount += 1;
    if (sc.mid.visible) activeTextureCount += 1;
    if (sc.near.visible) activeTextureCount += 1;
  }
  for (const wp of Object.values(wipes)) {
    if (wp.visible) activeTextureCount += 1;
  }

  return {
    p,
    activeChapter,
    topChromeVisible,
    topChromeTone,
    activeTextureCount,
    coverWordmark,
    scenes,
    wipes,
  };
}
