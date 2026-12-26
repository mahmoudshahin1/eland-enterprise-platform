import React from 'react';
import { Line } from '@react-three/drei';
import * as THREE from 'three';
import { mmToMeters } from './coordinates';
import { SceneLabel } from './SceneLabel';
import { buildCorrugatedPanel, createFloorTexture, useDisposable } from './shellGeometry';

/** Paint palette (industrial container blue, dark frame, black castings). */
const PAINT = {
  wall: '#2d5f8a',
  frame: '#1e4467',
  casting: '#111c2a',
  door: '#2a5880',
  hardware: '#99b9da',
} as const;

/** ISO frame member sizes (metres). */
const FRAME = {
  post: 0.12,
  bottomRailH: 0.16,
  bottomRailD: 0.1,
  topRail: 0.08,
  casting: { x: 0.178, y: 0.118, z: 0.162 },
} as const;

/** Door leaves stand open so the cargo stays visible from the door elevation. */
const DOOR_OPEN_RAD = (110 * Math.PI) / 180;

const labelStyle: React.CSSProperties = { pointerEvents: 'none', userSelect: 'none', whiteSpace: 'nowrap' };
const LABEL_Z: [number, number] = [30, 0];

function Paint({ color, roughness = 0.55, metalness = 0.35, side }: { color: string; roughness?: number; metalness?: number; side?: THREE.Side }) {
  return <meshStandardMaterial color={color} roughness={roughness} metalness={metalness} side={side} envMapIntensity={0.9} />;
}

function Chip({ position, tone, children }: { position: [number, number, number]; tone: 'amber' | 'blue' | 'slate'; children: React.ReactNode }) {
  const tones = {
    amber: 'bg-amber-400/95 text-slate-950',
    blue: 'bg-blue-600/95 text-white',
    slate: 'bg-brand-900/85 text-sky-100 border border-sky-400/30',
  } as const;
  return (
    <SceneLabel position={position} zIndexRange={LABEL_Z} style={labelStyle}>
      <span className={`rounded-none px-2 py-0.5 text-[10px] font-bold tracking-wide ${tones[tone]}`}>{children}</span>
    </SceneLabel>
  );
}

/** Dimension line with end ticks and a single-line label at its midpoint. */
function Dimension({ from, to, tick, label }: { from: [number, number, number]; to: [number, number, number]; tick: [number, number, number]; label: string }) {
  const mid: [number, number, number] = [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2, (from[2] + to[2]) / 2];
  const tickAt = (p: [number, number, number]): [[number, number, number], [number, number, number]] => [
    [p[0] - tick[0], p[1] - tick[1], p[2] - tick[2]],
    [p[0] + tick[0], p[1] + tick[1], p[2] + tick[2]],
  ];
  return (
    <group>
      <Line points={[from, to]} color="#7dd3fc" lineWidth={1.4} transparent opacity={0.85} />
      <Line points={tickAt(from)} color="#7dd3fc" lineWidth={1.4} />
      <Line points={tickAt(to)} color="#7dd3fc" lineWidth={1.4} />
      <Chip position={mid} tone="slate">{label}</Chip>
    </group>
  );
}

function CornerCasting({ position }: { position: [number, number, number] }) {
  const { x, y, z } = FRAME.casting;
  return (
    <group position={position}>
      <mesh castShadow>
        <boxGeometry args={[x, y, z]} />
        <Paint color={PAINT.casting} roughness={0.45} metalness={0.6} />
      </mesh>
    </group>
  );
}

function DoorLeaf({ hingeZ, direction, width, height }: { hingeZ: number; direction: 1 | -1; width: number; height: number }) {
  const thickness = 0.045;
  return (
    <group position={[0, 0, hingeZ]} rotation={[0, direction * DOOR_OPEN_RAD, 0]}>
      <mesh position={[0, height / 2, (direction * width) / 2]} castShadow receiveShadow>
        <boxGeometry args={[thickness, height, width]} />
        <Paint color={PAINT.door} roughness={0.5} metalness={0.4} />
      </mesh>
      {/* Horizontal pressings on the leaf */}
      {[0.22, 0.5, 0.78].map((ratio) => (
        <mesh key={ratio} position={[thickness / 2 + 0.006, height * ratio, (direction * width) / 2]}>
          <boxGeometry args={[0.012, 0.05, width * 0.9]} />
          <Paint color={PAINT.frame} />
        </mesh>
      ))}
      {/* Two vertical locking bars with handles */}
      {[0.32, 0.72].map((ratio) => (
        <group key={ratio} position={[thickness / 2 + 0.03, 0, direction * width * ratio]}>
          <mesh position={[0, height / 2, 0]} castShadow>
            <cylinderGeometry args={[0.014, 0.014, height * 0.98, 10]} />
            <meshStandardMaterial color={PAINT.hardware} metalness={0.85} roughness={0.28} />
          </mesh>
          <mesh position={[0.02, height * 0.42, direction * 0.06]} rotation={[Math.PI / 2, 0, 0]}>
            <cylinderGeometry args={[0.012, 0.012, 0.16, 8]} />
            <meshStandardMaterial color="#f59e0b" metalness={0.4} roughness={0.4} />
          </mesh>
          {[0.03, height - 0.03].map((y) => (
            <mesh key={y} position={[0, y, 0]}>
              <boxGeometry args={[0.05, 0.05, 0.06]} />
              <meshStandardMaterial color={PAINT.hardware} metalness={0.8} roughness={0.3} />
            </mesh>
          ))}
        </group>
      ))}
    </group>
  );
}

export function ContainerShell({
  lengthMm,
  widthMm,
  heightM,
  openTop,
}: {
  lengthMm: number;
  widthMm: number;
  heightM: number;
  openTop: boolean;
}) {
  const length = mmToMeters(lengthMm);
  const width = mmToMeters(widthMm);
  const H = heightM;
  const wallBottom = FRAME.bottomRailH;
  const wallHeight = Math.max(0.5, H - wallBottom - FRAME.topRail / 2);

  const floor = useDisposable(() => {
    const texture = createFloorTexture();
    texture.repeat.set(Math.max(2, Math.round(length / 1.2)), 1);
    return texture;
  }, [length]);
  const sideWall = useDisposable(() => buildCorrugatedPanel(length - FRAME.post, wallHeight), [length, wallHeight]);
  const endWall = useDisposable(() => buildCorrugatedPanel(width - FRAME.post, wallHeight), [width, wallHeight]);

  const corners: Array<[number, number]> = [
    [0, 0],
    [0, width],
    [length, 0],
    [length, width],
  ];

  return (
    <group>
      {/* Floor deck */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[length / 2, 0.005, width / 2]} receiveShadow>
        <planeGeometry args={[length, width]} />
        <meshStandardMaterial map={floor} roughness={0.88} metalness={0.02} />
      </mesh>

      {/* Far side wall (corrugated, seen from inside) */}
      <mesh geometry={sideWall} position={[FRAME.post / 2, wallBottom, width]} castShadow receiveShadow>
        <Paint color={PAINT.wall} side={THREE.DoubleSide} />
      </mesh>

      {/* Front end wall / bulkhead */}
      <mesh geometry={endWall} position={[0, wallBottom, FRAME.post / 2]} rotation={[0, -Math.PI / 2, 0]} castShadow receiveShadow>
        <Paint color={PAINT.wall} side={THREE.DoubleSide} />
      </mesh>

      {/* Near side wall is cut away: faint glass only, so the cargo stays readable */}
      <mesh position={[length / 2, wallBottom + wallHeight / 2, 0]}>
        <planeGeometry args={[length, wallHeight]} />
        <meshStandardMaterial color="#99b9da" transparent opacity={0.05} roughness={0.1} metalness={0.1} side={THREE.DoubleSide} depthWrite={false} />
      </mesh>
      {!openTop && (
        <mesh position={[length / 2, H, width / 2]} rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[length, width]} />
          <meshStandardMaterial color="#99b9da" transparent opacity={0.04} roughness={0.1} side={THREE.DoubleSide} depthWrite={false} />
        </mesh>
      )}

      {/* Corner posts */}
      {corners.map(([x, z]) => (
        <mesh key={`post-${x}-${z}`} position={[x, H / 2, z]} castShadow>
          <boxGeometry args={[FRAME.post, H, FRAME.post]} />
          <Paint color={PAINT.frame} />
        </mesh>
      ))}

      {/* Bottom side rails + top side rails */}
      {[0, width].map((z) => (
        <group key={`rails-${z}`}>
          <mesh position={[length / 2, FRAME.bottomRailH / 2, z]} castShadow receiveShadow>
            <boxGeometry args={[length, FRAME.bottomRailH, FRAME.bottomRailD]} />
            <Paint color={PAINT.frame} />
          </mesh>
          <mesh position={[length / 2, H - FRAME.topRail / 2, z]} castShadow>
            <boxGeometry args={[length, FRAME.topRail, FRAME.topRail]} />
            <Paint color={PAINT.frame} />
          </mesh>
        </group>
      ))}

      {/* End rails: front sill/header and door sill/header */}
      {[0, length].map((x) => (
        <group key={`end-${x}`}>
          <mesh position={[x, FRAME.bottomRailH / 2, width / 2]} castShadow>
            <boxGeometry args={[FRAME.bottomRailD, FRAME.bottomRailH, width]} />
            <Paint color={PAINT.frame} />
          </mesh>
          <mesh position={[x, H - FRAME.topRail, width / 2]} castShadow>
            <boxGeometry args={[FRAME.topRail, FRAME.topRail * 2, width]} />
            <Paint color={PAINT.frame} />
          </mesh>
        </group>
      ))}

      {/* Corner castings */}
      {corners.flatMap(([x, z]) =>
        [FRAME.casting.y / 2, H - FRAME.casting.y / 2].map((y) => <CornerCasting key={`cast-${x}-${z}-${y}`} position={[x, y, z]} />)
      )}

      {/* Rear doors, open */}
      <group position={[length + FRAME.post / 2, FRAME.bottomRailH, 0]}>
        <DoorLeaf hingeZ={0} direction={1} width={width / 2} height={wallHeight} />
        <DoorLeaf hingeZ={width} direction={-1} width={width / 2} height={wallHeight} />
      </group>

      {/* Labels */}
      <Chip position={[-0.05, H + 0.28, width / 2]} tone="amber">FRONT BULKHEAD</Chip>
      <Chip position={[length + 0.05, H + 0.28, width / 2]} tone="blue">CONTAINER DOORS</Chip>

      {/* Dimensions: length (near side), width (front end), internal height (front-near corner) */}
      <Dimension
        from={[0, 0.01, -0.42]}
        to={[length, 0.01, -0.42]}
        tick={[0, 0, 0.08]}
        label={`L ${Math.round(lengthMm).toLocaleString()} mm`}
      />
      <Dimension
        from={[-0.42, 0.01, 0]}
        to={[-0.42, 0.01, width]}
        tick={[0.08, 0, 0]}
        label={`W ${Math.round(widthMm).toLocaleString()} mm`}
      />
      <Dimension
        from={[-0.3, 0, -0.3]}
        to={[-0.3, H, -0.3]}
        tick={[0.06, 0, 0.06]}
        label={`H ${Math.round(H * 1000).toLocaleString()} mm`}
      />
    </group>
  );
}
