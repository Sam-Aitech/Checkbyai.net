import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame } from "@react-three/fiber";
import * as THREE from "three";
import { buildUkSponsorLatticeNodes, type UkLatticeNode } from "@/lib/forensic3dModel";

interface SponsorPulseLattice3DProps {
  totalActive?: number;
  revokedLast12Months?: number;
  active?: boolean;
  reducedMotion?: boolean;
}

const COLOR_ACTIVE = new THREE.Color(0x34d399);
const COLOR_REVOKED = new THREE.Color(0xf87171);
const COLOR_REVIEW = new THREE.Color(0xfbbf24);
const COLOR_LINK = new THREE.Color(0x818cf8);
const COLOR_CORE = new THREE.Color(0x282b63);

function canUseWebGL(): boolean {
  if (typeof window === "undefined" || typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    return Boolean(canvas.getContext("webgl2") || canvas.getContext("webgl"));
  } catch {
    return false;
  }
}

function LatticeGroup({
  nodes,
  reducedMotion,
}: {
  nodes: UkLatticeNode[];
  reducedMotion: boolean;
}) {
  const groupRef = useRef<THREE.Group>(null);
  const haloRef = useRef<THREE.Mesh>(null);

  const lineGeometry = useMemo(() => {
    const points: THREE.Vector3[] = [];
    for (let i = 0; i < nodes.length; i++) {
      for (let j = i + 1; j < nodes.length; j++) {
        const a = nodes[i].position;
        const b = nodes[j].position;
        const dx = a[0] - b[0];
        const dy = a[1] - b[1];
        const dz = a[2] - b[2];
        const dist = Math.hypot(dx, dy, dz);
        if (dist < 0.72) {
          points.push(new THREE.Vector3(...a), new THREE.Vector3(...b));
        }
      }
    }
    return new THREE.BufferGeometry().setFromPoints(points);
  }, [nodes]);

  useEffect(() => {
    return () => {
      lineGeometry.dispose();
    };
  }, [lineGeometry]);

  useFrame((state, delta) => {
    if (reducedMotion || !groupRef.current) return;
    groupRef.current.rotation.y += delta * 0.22;
    groupRef.current.rotation.x = Math.sin(state.clock.elapsedTime * 0.45) * 0.08;
    if (haloRef.current) {
      const pulse = 1 + Math.sin(state.clock.elapsedTime * 1.8) * 0.04;
      haloRef.current.scale.setScalar(pulse);
    }
  });

  return (
    <group ref={groupRef} rotation={[0.08, -0.24, 0]}>
      <mesh>
        <icosahedronGeometry args={[1.28, 1]} />
        <meshPhysicalMaterial
          color={COLOR_CORE}
          wireframe
          transparent
          opacity={0.22}
          roughness={0.2}
          metalness={0.6}
        />
      </mesh>

      <mesh ref={haloRef} rotation={[Math.PI / 2, 0, 0]} position={[0, -1.18, 0]}>
        <ringGeometry args={[0.92, 1.18, 48]} />
        <meshBasicMaterial color={COLOR_LINK} transparent opacity={0.18} side={THREE.DoubleSide} />
      </mesh>

      <lineSegments geometry={lineGeometry}>
        <lineBasicMaterial color={COLOR_LINK} transparent opacity={0.42} />
      </lineSegments>

      {nodes.map((node) => {
        const col =
          node.state === "revoked"
            ? COLOR_REVOKED
            : node.state === "review"
              ? COLOR_REVIEW
              : COLOR_ACTIVE;
        const radius = 0.055 * node.scale;
        return (
          <group key={node.id} position={node.position}>
            <mesh>
              <octahedronGeometry args={[radius, 0]} />
              <meshStandardMaterial
                color={col}
                emissive={col}
                emissiveIntensity={node.state === "revoked" ? 0.85 : 0.45}
                roughness={0.25}
                metalness={0.35}
              />
            </mesh>
            {node.state === "revoked" && (
              <mesh>
                <ringGeometry args={[radius * 1.45, radius * 1.95, 24]} />
                <meshBasicMaterial color={COLOR_REVOKED} transparent opacity={0.55} side={THREE.DoubleSide} />
              </mesh>
            )}
          </group>
        );
      })}
    </group>
  );
}

export default function SponsorPulseLattice3D({
  totalActive = 141_472,
  revokedLast12Months = 11_021,
  active = true,
  reducedMotion = false,
}: SponsorPulseLattice3DProps) {
  const [webglReady, setWebglReady] = useState(false);
  const nodes = useMemo(
    () => buildUkSponsorLatticeNodes(totalActive, revokedLast12Months),
    [totalActive, revokedLast12Months],
  );

  useEffect(() => {
    setWebglReady(canUseWebGL());
  }, []);

  return (
    <div className="relative overflow-hidden rounded-xl border border-surface-inverse-border bg-surface-inverse/90 p-5 text-surface-inverse-foreground shadow-lg backdrop-blur-md">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-surface-inverse-border pb-3">
        <div className="min-w-0">
          <p className="text-xs font-semibold uppercase tracking-wider text-surface-inverse-foreground">UK Sponsor Lattice · 3D Telemetry</p>
          <p className="mt-0.5 text-xs text-surface-inverse-muted">Regional licence density & revocation nodes</p>
        </div>
        <div className="flex shrink-0 items-center gap-3 text-xs text-surface-inverse-foreground">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
            Active
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-destructive" aria-hidden="true" />
            Revoked
          </span>
        </div>
      </div>

      <div className="relative mt-3 h-56 w-full sm:h-64" aria-hidden="true">
        {webglReady && active ? (
          <Canvas
            frameloop={reducedMotion ? "demand" : "always"}
            dpr={[1, 2]}
            camera={{ position: [0, 0, 3.2], fov: 44 }}
            gl={{ antialias: true, alpha: true, powerPreference: "high-performance" }}
          >
            <ambientLight intensity={0.75} />
            <directionalLight position={[4, 5, 5]} intensity={1.25} />
            <pointLight position={[-3, -2, 3]} intensity={0.65} />
            <LatticeGroup nodes={nodes} reducedMotion={reducedMotion} />
          </Canvas>
        ) : (
          <svg viewBox="0 0 320 220" className="h-full w-full">
            <circle cx="160" cy="110" r="84" fill="none" stroke="#383a5c" strokeWidth="1" strokeDasharray="4 4" />
            {nodes.map((n) => {
              const cx = 160 + n.position[0] * 85;
              const cy = 110 - n.position[1] * 78;
              const fill = n.state === "revoked" ? "#f87171" : n.state === "review" ? "#fbbf24" : "#34d399";
              return <circle key={n.id} cx={cx} cy={cy} r={4.5 * n.scale} fill={fill} />;
            })}
          </svg>
        )}
      </div>

      <div className="mt-2 flex items-center justify-between border-t border-surface-inverse-border pt-3 text-xs text-surface-inverse-muted">
        <span>16 UK regional hubs tracked nightly</span>
        <span className="tabular-nums text-surface-inverse-foreground">~00:30 UTC diff</span>
      </div>
    </div>
  );
}
