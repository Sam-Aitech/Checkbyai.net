// Pure deterministic data models for the two embedded Three.js / React Three Fiber stages:
// 1. UK Regional Sponsor Pulse Lattice (Chapter 2 Observatory)
// 2. CoS Forensic Document X-Ray Scanner (Chapter 4 Forensic Vault, /technology, /dashboard)

export interface UkLatticeNode {
  id: string;
  region: string;
  position: [number, number, number];
  scale: number;
  state: "active" | "revoked" | "review";
}

export type CosXRayMode = "genuine" | "edited" | "fake";

export interface CosXRayLayerSpec {
  id: string;
  title: string;
  detail: string;
  yOffset: number;
  status: "pass" | "warn" | "fail";
}

export interface CosXRayScenario {
  mode: CosXRayMode;
  badgeLabel: string;
  tone: "success" | "warning" | "danger";
  scanColorHex: string;
  summary: string;
  layers: readonly [CosXRayLayerSpec, CosXRayLayerSpec, CosXRayLayerSpec];
}

// Approximate normalized 3D sculptural UK silhouette coordinates (Scotland top -> London/South East bottom-right)
const UK_REGIONAL_HUBS: ReadonlyArray<{ id: string; region: string; pos: [number, number, number]; weight: number }> = [
  { id: "lon-city", region: "City of London", pos: [0.52, -1.02, 0.22], weight: 1.35 },
  { id: "lon-cw", region: "Canary Wharf & East", pos: [0.68, -1.06, 0.14], weight: 1.2 },
  { id: "lon-west", region: "Westminster & West", pos: [0.34, -1.0, 0.18], weight: 1.15 },
  { id: "se-ox", region: "Thames Valley", pos: [0.14, -0.88, 0.1], weight: 0.95 },
  { id: "sw-bri", region: "Bristol & South West", pos: [-0.36, -0.96, 0.08], weight: 0.9 },
  { id: "e-cam", region: "Cambridge & East", pos: [0.62, -0.64, 0.06], weight: 0.92 },
  { id: "wm-bhm", region: "Birmingham & Midlands", pos: [-0.05, -0.44, 0.15], weight: 1.1 },
  { id: "em-not", region: "Nottingham & East Mids", pos: [0.22, -0.32, 0.08], weight: 0.85 },
  { id: "nw-man", region: "Manchester & North West", pos: [-0.18, 0.06, 0.18], weight: 1.12 },
  { id: "nw-liv", region: "Liverpool", pos: [-0.42, 0.02, 0.08], weight: 0.82 },
  { id: "yh-lds", region: "Leeds & Yorkshire", pos: [0.14, 0.2, 0.12], weight: 0.98 },
  { id: "ne-ncl", region: "Newcastle & North East", pos: [0.16, 0.62, 0.09], weight: 0.84 },
  { id: "wal-cdf", region: "Cardiff & Wales", pos: [-0.52, -0.86, 0.07], weight: 0.82 },
  { id: "sc-edi", region: "Edinburgh", pos: [-0.06, 1.02, 0.14], weight: 0.96 },
  { id: "sc-gla", region: "Glasgow", pos: [-0.34, 1.06, 0.12], weight: 0.92 },
  { id: "ni-bel", region: "Belfast", pos: [-0.82, 0.42, 0.08], weight: 0.8 },
];

export function buildUkSponsorLatticeNodes(
  totalActive = 141_472,
  revokedLast12Months = 11_021,
): UkLatticeNode[] {
  const safeActive = Math.max(1, totalActive);
  const revocationShare = Math.min(0.35, Math.max(0.05, revokedLast12Months / safeActive));
  const revokedTarget = Math.max(2, Math.round(UK_REGIONAL_HUBS.length * revocationShare * 2.2));

  return UK_REGIONAL_HUBS.map((hub, idx) => {
    // Deterministic distribution so SSR/prerender and client WebGL agree without Math.random() drift
    const state: UkLatticeNode["state"] =
      idx % 5 === 1 && idx < revokedTarget * 3
        ? "revoked"
        : idx % 7 === 3
          ? "review"
          : "active";

    return {
      id: hub.id,
      region: hub.region,
      position: hub.pos,
      scale: hub.weight,
      state,
    };
  });
}

const COS_SCENARIOS: Readonly<Record<CosXRayMode, CosXRayScenario>> = Object.freeze({
  genuine: {
    mode: "genuine",
    badgeLabel: "Consistent with baseline",
    tone: "success",
    scanColorHex: "#34D399",
    summary: "Document producer signature, object stream tree, and sponsor register status align with verified Home Office PDF baselines.",
    layers: [
      {
        id: "register",
        title: "Sponsor Register Cross-Check",
        detail: "Employer listed as Active A-rated sponsor on published GOV.UK register",
        yOffset: 0.65,
        status: "pass",
      },
      {
        id: "metadata",
        title: "Producer & Creation Fingerprint",
        detail: "Creation pipeline matches expected SMS PDF generator baseline",
        yOffset: 0,
        status: "pass",
      },
      {
        id: "structure",
        title: "Object Stream & Font Geometry",
        detail: "Zero incremental save edits or substituted font tables detected",
        yOffset: -0.65,
        status: "pass",
      },
    ],
  },
  edited: {
    mode: "edited",
    badgeLabel: "Manual review routed",
    tone: "warning",
    scanColorHex: "#FBBF24",
    summary: "Secondary save revision detected in PDF trailer; routed to our team for verification before issuing an answer by email.",
    layers: [
      {
        id: "register",
        title: "Sponsor Register Cross-Check",
        detail: "Employer present on register; route alignment queued for verification",
        yOffset: 0.65,
        status: "pass",
      },
      {
        id: "metadata",
        title: "Producer & Creation Fingerprint",
        detail: "Re-saved through third-party PDF viewer after initial generation",
        yOffset: 0,
        status: "warn",
      },
      {
        id: "structure",
        title: "Object Stream & Font Geometry",
        detail: "Incremental XRef revision flagged for manual check by our team",
        yOffset: -0.65,
        status: "warn",
      },
    ],
  },
  fake: {
    mode: "fake",
    badgeLabel: "High-risk anomalies flagged",
    tone: "danger",
    scanColorHex: "#F87171",
    summary: "Desktop editor producer signature, rewritten text runs, and revoked sponsor status indicate technical tampering signals.",
    layers: [
      {
        id: "register",
        title: "Sponsor Register Cross-Check",
        detail: "Sponsor licence removed from published register",
        yOffset: 0.65,
        status: "fail",
      },
      {
        id: "metadata",
        title: "Producer & Creation Fingerprint",
        detail: "Authored in consumer desktop editor rather than Home Office SMS pipeline",
        yOffset: 0,
        status: "fail",
      },
      {
        id: "structure",
        title: "Object Stream & Font Geometry",
        detail: "Mismatched glyph widths and spliced text objects on candidate fields",
        yOffset: -0.65,
        status: "fail",
      },
    ],
  },
});

export function getCosForensicXRayScenario(mode: CosXRayMode): CosXRayScenario {
  return COS_SCENARIOS[mode];
}
