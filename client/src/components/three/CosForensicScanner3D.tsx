import { useEffect, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { CheckCircle2, AlertTriangle, XCircle } from "lucide-react";
import {
  getCosForensicXRayScenario,
  type CosXRayMode,
  type CosXRayScenario,
} from "@/lib/forensic3dModel";
import { cn } from "@/lib/utils";

interface CosForensicScanner3DProps {
  active?: boolean;
  reducedMotion?: boolean;
  initialMode?: CosXRayMode;
  className?: string;
}

const SLAB_COLOR_PASS = new THREE.Color(0x10b981);
const SLAB_COLOR_WARN = new THREE.Color(0xf59e0b);
const SLAB_COLOR_FAIL = new THREE.Color(0xef4444);
const GLASS_BASE = new THREE.Color(0x222552);

function canUseWebGL(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

function XRayStack({
  scenario,
  reducedMotion,
}: {
  scenario: CosXRayScenario;
  reducedMotion: boolean;
}) {
  const stackRef = useRef<THREE.Group>(null);
  const laserRef = useRef<THREE.Mesh>(null);
  const scanColor = new THREE.Color(scenario.scanColorHex);

  useFrame((state, delta) => {
    if (reducedMotion) return;
    if (stackRef.current) {
      stackRef.current.rotation.y = Math.sin(state.clock.elapsedTime * 0.55) * 0.24 - 0.32;
      stackRef.current.rotation.x = 0.28 + Math.cos(state.clock.elapsedTime * 0.4) * 0.04;
    }
    if (laserRef.current) {
      laserRef.current.position.y = Math.sin(state.clock.elapsedTime * 1.65) * 0.85;
      laserRef.current.rotation.z += delta * 0.1;
    }
  });

  return (
    <group ref={stackRef} rotation={[0.28, -0.32, 0]}>
      {scenario.layers.map((layer) => {
        const edgeCol =
          layer.status === "fail"
            ? SLAB_COLOR_FAIL
            : layer.status === "warn"
              ? SLAB_COLOR_WARN
              : SLAB_COLOR_PASS;
        return (
          <group key={layer.id} position={[0, layer.yOffset, 0]}>
            <mesh>
              <boxGeometry args={[2.15, 0.09, 1.48]} />
              <meshPhysicalMaterial
                color={GLASS_BASE}
                emissive={edgeCol}
                emissiveIntensity={0.22}
                transparent
                opacity={0.78}
                roughness={0.15}
                metalness={0.35}
                transmission={0.25}
              />
            </mesh>
            <mesh position={[0, 0.052, 0]} rotation={[-Math.PI / 2, 0, 0]}>
              <planeGeometry args={[1.92, 1.24]} />
              <meshBasicMaterial color={edgeCol} wireframe transparent opacity={0.35} />
            </mesh>
          </group>
        );
      })}

      {/* Optical laser scan plane */}
      <mesh ref={laserRef} position={[0, 0, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.85, 1.38, 4]} />
        <meshBasicMaterial color={scanColor} transparent opacity={0.55} side={THREE.DoubleSide} />
      </mesh>
    </group>
  );
}

const MODES: ReadonlyArray<{ id: CosXRayMode; label: string }> = [
  { id: "genuine", label: "Baseline PDF" },
  { id: "edited", label: "Re-saved PDF" },
  { id: "fake", label: "Tampered PDF" },
];

export default function CosForensicScanner3D({
  active = true,
  reducedMotion = false,
  initialMode = "genuine",
  className,
}: CosForensicScanner3DProps) {
  const [mode, setMode] = useState<CosXRayMode>(initialMode);
  const [webglReady, setWebglReady] = useState(false);
  const scenario = getCosForensicXRayScenario(mode);

  useEffect(() => {
    setWebglReady(canUseWebGL());
  }, []);

  const badgeToneClass =
    scenario.tone === "success"
      ? "border-success/60 bg-success/25 text-surface-inverse-foreground"
      : scenario.tone === "warning"
        ? "border-warning/60 bg-warning/25 text-surface-inverse-foreground"
        : "border-destructive/60 bg-destructive/25 text-surface-inverse-foreground";

  return (
    <div
      className={cn(
        "overflow-hidden rounded-xl border border-surface-inverse-border bg-surface-inverse/92 p-5 text-surface-inverse-foreground shadow-lg backdrop-blur-md",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-surface-inverse-foreground">3D CoS Forensic X-Ray</p>
          <p className="mt-0.5 text-xs text-surface-inverse-muted">Multi-plane PDF technical risk inspection</p>
        </div>
        <span className={cn("inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wider", badgeToneClass)}>{scenario.badgeLabel}</span>
      </div>

      <div className="mt-3 flex flex-wrap gap-1.5" role="tablist" aria-label="Document forensic scenario">
        {MODES.map((item) => {
          const selected = mode === item.id;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={selected}
              onClick={() => setMode(item.id)}
              className={cn(
                "min-h-9 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface-inverse-accent",
                selected
                  ? "border-surface-inverse-accent bg-primary text-primary-foreground"
                  : "border-surface-inverse-border bg-surface-inverse text-surface-inverse-muted hover:text-surface-inverse-foreground",
              )}
            >
              {item.label}
            </button>
          );
        })}
      </div>

      <div className="relative mt-3 h-48 w-full sm:h-52" aria-hidden="true">
        {webglReady && active ? (
          <Canvas
            frameloop={reducedMotion ? "demand" : "always"}
            dpr={[1, 2]}
            camera={{ position: [0, 0.2, 3.55], fov: 42 }}
            gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
          >
            <ambientLight intensity={0.85} />
            <directionalLight position={[4, 6, 4]} intensity={1.35} />
            <pointLight position={[-3, -2, 3]} intensity={0.6} />
            <XRayStack scenario={scenario} reducedMotion={reducedMotion} />
          </Canvas>
        ) : (
          <svg viewBox="0 0 320 180" className="h-full w-full">
            {[38, 86, 134].map((y, idx) => (
              <polygon
                key={y}
                points={`70,${y} 185,${y - 20} 255,${y + 12} 140,${y + 32}`}
                fill="none"
                stroke={scenario.scanColorHex}
                strokeWidth={idx === 1 ? "2" : "1.4"}
              />
            ))}
          </svg>
        )}
      </div>

      <ul className="mt-2 space-y-1.5 border-t border-surface-inverse-border pt-3 text-xs">
        {scenario.layers.map((layer) => {
          const Icon =
            layer.status === "fail" ? XCircle : layer.status === "warn" ? AlertTriangle : CheckCircle2;
          const iconTone =
            layer.status === "fail"
              ? "text-destructive"
              : layer.status === "warn"
                ? "text-warning"
                : "text-success";
          return (
            <li key={layer.id} className="flex items-start gap-2">
              <Icon className={cn("mt-0.5 h-3.5 w-3.5 shrink-0", iconTone)} aria-hidden="true" />
              <div className="min-w-0">
                <span className="font-semibold text-surface-inverse-foreground">{layer.title}: </span>
                <span className="text-surface-inverse-muted">{layer.detail}</span>
              </div>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
