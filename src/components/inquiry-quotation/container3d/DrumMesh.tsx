import React, { useMemo, useState } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import type { PlacedDrumPosition, StuffingMethod } from '../../../domain/energyaCertifiedContainerStudyEngine';
import { drumWorldPosition, mmToMeters } from './coordinates';
import { createCableTurnsTexture, createFlangeTexture, useDisposable } from './shellGeometry';

/** Approximate turn pitch for the barrel texture (visual only). */
const CABLE_TURN_PITCH_M = 0.032;
const FLANGE_THICKNESS_M = 0.06;
const BOLTS_PER_FLANGE = 8;

/** Triangular chock (wedge) used to block the drum on the floor. */
function useWedgeGeometry() {
  return useDisposable(() => {
    const shape = new THREE.Shape();
    shape.moveTo(-0.11, 0);
    shape.lineTo(0.11, 0);
    shape.lineTo(-0.11, 0.09);
    shape.closePath();
    const geometry = new THREE.ExtrudeGeometry(shape, { depth: 0.12, bevelEnabled: false });
    geometry.translate(0, 0, -0.06);
    return geometry;
  }, []);
}

export function DrumMesh({
  drum,
  stuffingMethod: _stuffingMethod,
  active,
  onHover,
  onSelect,
  onPointerDown,
}: {
  drum: PlacedDrumPosition;
  stuffingMethod: StuffingMethod;
  active: boolean;
  onHover: (drum: PlacedDrumPosition | null) => void;
  onSelect: (drum: PlacedDrumPosition) => void;
  /** R13-8B: starts a drag when arranging by hand. Not given in the customer's view, which then behaves as before. */
  onPointerDown?: (drum: PlacedDrumPosition, event: ThreeEvent<PointerEvent>) => void;
}) {
  const [hovered, setHovered] = useState(false);
  const position = drumWorldPosition(drum);
  const radius = mmToMeters(drum.flangeMm) / 2;
  const width = mmToMeters(drum.widthMm);
  const halfWidth = width / 2;
  const barrelLength = Math.max(0.05, width - FLANGE_THICKNESS_M * 2);
  const highlighted = active || hovered;

  const flangeMap = useDisposable(() => createFlangeTexture(), []);
  const cableMap = useDisposable(() => {
    const texture = createCableTurnsTexture();
    texture.repeat.set(1, Math.max(4, Math.round(barrelLength / CABLE_TURN_PITCH_M)));
    return texture;
  }, [barrelLength]);
  const wedge = useWedgeGeometry();

  const flangeOffsets = [halfWidth - FLANGE_THICKNESS_M / 2, -(halfWidth - FLANGE_THICKNESS_M / 2)];
  const bolts = useMemo(
    () =>
      Array.from({ length: BOLTS_PER_FLANGE }, (_, index) => {
        const angle = (index / BOLTS_PER_FLANGE) * Math.PI * 2;
        return [Math.cos(angle) * radius * 0.42, Math.sin(angle) * radius * 0.42] as const;
      }),
    [radius]
  );

  const emissive = highlighted ? '#f59e0b' : '#000000';
  const emissiveIntensity = highlighted ? 0.28 : 0;

  return (
    <group
      position={[position.x, position.y, position.z]}
      onPointerOver={(event) => {
        event.stopPropagation();
        setHovered(true);
        onHover(drum);
        document.body.style.cursor = 'pointer';
      }}
      onPointerOut={() => {
        setHovered(false);
        onHover(null);
        document.body.style.cursor = '';
      }}
      onPointerDown={
        onPointerDown
          ? (event) => {
              event.stopPropagation();
              onPointerDown(drum, event);
            }
          : undefined
      }
      onClick={(event) => {
        event.stopPropagation();
        onSelect(drum);
      }}
    >
      {/* Drum axis runs across the container width (world Z). */}
      <group rotation={[Math.PI / 2, 0, 0]}>
        {flangeOffsets.map((y) => (
          <group key={`flange-${y}`} position={[0, y, 0]}>
            <mesh castShadow receiveShadow>
              <cylinderGeometry args={[radius, radius, FLANGE_THICKNESS_M, 48]} />
              <meshStandardMaterial
                map={flangeMap}
                color={highlighted ? '#ffd089' : '#ffffff'}
                roughness={0.78}
                metalness={0.02}
                emissive={emissive}
                emissiveIntensity={emissiveIntensity}
              />
            </mesh>
            {/* Steel rim band */}
            <mesh rotation={[Math.PI / 2, 0, 0]}>
              <torusGeometry args={[radius - 0.012, 0.014, 8, 48]} />
              <meshStandardMaterial color="#64748b" metalness={0.8} roughness={0.35} />
            </mesh>
            {/* Through-bolts on both faces */}
            {bolts.map(([bx, bz], index) => (
              <mesh key={index} position={[bx, 0, bz]}>
                <cylinderGeometry args={[0.016, 0.016, FLANGE_THICKNESS_M + 0.02, 8]} />
                <meshStandardMaterial color="#99b9da" metalness={0.9} roughness={0.25} />
              </mesh>
            ))}
            {/* Arbor plate */}
            <mesh>
              <cylinderGeometry args={[radius * 0.2, radius * 0.2, FLANGE_THICKNESS_M + 0.012, 24]} />
              <meshStandardMaterial color="#6c8db0" metalness={0.85} roughness={0.3} />
            </mesh>
            <mesh>
              <cylinderGeometry args={[radius * 0.075, radius * 0.075, FLANGE_THICKNESS_M + 0.03, 20]} />
              <meshStandardMaterial color="#0b1220" roughness={0.6} />
            </mesh>
          </group>
        ))}

        {/* Wound cable on the barrel */}
        <mesh castShadow receiveShadow>
          <cylinderGeometry args={[radius * 0.74, radius * 0.74, barrelLength, 48, 1, true]} />
          <meshStandardMaterial map={cableMap} roughness={0.42} metalness={0.15} />
        </mesh>
        {/* Cable end tail on the outer layer */}
        <mesh position={[radius * 0.74, barrelLength * 0.3, 0]} rotation={[0, 0, Math.PI / 2]}>
          <cylinderGeometry args={[0.018, 0.018, 0.12, 10]} />
          <meshStandardMaterial color="#0f1115" roughness={0.4} />
        </mesh>
      </group>

      {/* Chocks front and back, on the floor; tall face toward the drum, spanning both flanges */}
      {[-1, 1].map((side) => (
        <mesh
          key={side}
          geometry={wedge}
          position={[side * (radius * 0.48), -radius, 0]}
          rotation={[0, side < 0 ? Math.PI : 0, 0]}
          scale={[1, 1, Math.max(1, width / 0.12)]}
          castShadow
        >
          <meshStandardMaterial color="#facc15" roughness={0.6} />
        </mesh>
      ))}
    </group>
  );
}
