import React, { useRef } from 'react';
import { Line } from '@react-three/drei';
import { useFrame, useThree } from '@react-three/fiber';
import { mmToMeters } from './coordinates';
import { SceneLabel } from './SceneLabel';
import { createHatchTexture, useDisposable } from './shellGeometry';

export function FreeBufferZone({
  usedLengthMm,
  usableLengthMm,
  widthMm,
  loadPercent,
  heightM = 2.39,
}: {
  usedLengthMm: number;
  usableLengthMm: number;
  widthMm: number;
  loadPercent?: number;
  heightM?: number;
}) {
  const used = mmToMeters(usedLengthMm);
  const usable = mmToMeters(usableLengthMm);
  const width = mmToMeters(widthMm);
  const remaining = Math.max(0, usable - used);
  const shift = useRef(0);
  const life = useRef(0);
  const arrow = useRef<any>(null);
  const { invalidate } = useThree();

  const hatch = useDisposable(() => createHatchTexture(), []);
  hatch.repeat.set(Math.max(1, remaining / 0.25), Math.max(1, width / 0.25));

  useFrame((_, delta) => {
    if (remaining < 0.2) return;
    life.current += delta;
    if (life.current > 8) return;
    shift.current = (shift.current + delta * 0.35) % 1;
    if (arrow.current) arrow.current.position.x = used + 0.15 + shift.current * Math.max(0.2, remaining - 0.3);
    invalidate();
  });

  if (remaining < 0.2) return null;
  const center = used + remaining / 2;
  const percent =
    loadPercent != null && Number.isFinite(loadPercent) ? Math.round(loadPercent) : Math.round((used / Math.max(usable, 0.01)) * 100);
  const cardY = heightM + 0.75;

  return (
    <group>
      {/* Hatched free floor */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[center, 0.012, width / 2]} receiveShadow>
        <planeGeometry args={[remaining, Math.max(0.2, width - 0.12)]} />
        <meshStandardMaterial map={hatch} transparent emissive="#059669" emissiveIntensity={0.25} depthWrite={false} />
      </mesh>
      {/* Boundary at the end of the loaded length */}
      <Line
        points={[
          [used, 0.02, 0.06],
          [used, 0.02, width - 0.06],
        ]}
        color="#34d399"
        lineWidth={2.5}
      />
      <mesh ref={arrow} position={[used + 0.2, 0.1, width * 0.5]} rotation={[0, 0, -Math.PI / 2]}>
        <coneGeometry args={[0.07, 0.16, 12]} />
        <meshStandardMaterial color="#a7f3d0" emissive="#34d399" emissiveIntensity={0.5} />
      </mesh>
      {/* Leader from the floor zone to the card above the roof */}
      <Line
        points={[
          [center, 0.05, width / 2],
          [center, cardY - 0.25, width / 2],
        ]}
        color="#6ee7b7"
        lineWidth={1.2}
        dashed
        dashSize={0.08}
        gapSize={0.06}
      />
      <SceneLabel position={[center, cardY, width / 2]} zIndexRange={[30, 0]} style={{ pointerEvents: 'none', whiteSpace: 'nowrap' }}>
        <div className="rounded-none border border-emerald-300/40 bg-brand-900/80 px-3 py-1.5 text-center">
          <p className="text-[9px] font-bold tracking-[0.16em] text-emerald-200">FREE BUFFER</p>
          <p className="text-base font-black leading-tight text-white">{remaining.toFixed(2)} m</p>
          <p className="text-[10px] font-semibold text-cyan-200">{percent}% loaded</p>
        </div>
      </SceneLabel>
    </group>
  );
}
