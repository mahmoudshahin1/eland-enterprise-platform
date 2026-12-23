import React, { useEffect, useMemo, useRef } from 'react';
import { ContactShadows, Environment, Grid, Lightformer, OrbitControls } from '@react-three/drei';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { Object3D, PerspectiveCamera, Vector3 } from 'three';
import type { CertifiedContainerResult, PlacedDrumPosition, StuffingMethod } from '../../../domain/energyaCertifiedContainerStudyEngine';
import { cameraPresetPose, type ContainerViewPreset } from './CameraPresets';
import { ContainerShell } from './ContainerShell';
import { DrumMesh } from './DrumMesh';
import { FreeBufferZone } from './FreeBufferZone';
import { mmToMeters } from './coordinates';

export type ContainerZoomRequest = { id: number; direction: 1 | -1 | 0 };

/**
 * Studio lighting without network assets: a few emissive panels baked once into an
 * environment map, so painted steel and bolts pick up soft reflections.
 */
function StudioEnvironment() {
  return (
    <Environment resolution={256} frames={1}>
      <Lightformer form="rect" intensity={2.2} color="#e0f2fe" position={[0, 6, -4]} scale={[10, 4, 1]} rotation-x={Math.PI / 3} />
      <Lightformer form="rect" intensity={1.1} color="#bfdbfe" position={[-6, 2, 2]} scale={[4, 6, 1]} rotation-y={Math.PI / 2} />
      <Lightformer form="rect" intensity={0.9} color="#fde68a" position={[8, 3, 4]} scale={[4, 3, 1]} rotation-y={-Math.PI / 2} />
      <Lightformer form="ring" intensity={0.6} color="#7dd3fc" position={[0, -3, 0]} scale={6} rotation-x={-Math.PI / 2} />
    </Environment>
  );
}

export function ContainerScene({
  container,
  heightM,
  stuffingMethod,
  preset,
  activeDrumId,
  selectedDrumId,
  onHoverDrum,
  onSelectDrum,
  zoom,
  orbitEnabled = true,
  onDrumPointerDown,
  children,
}: {
  container: CertifiedContainerResult;
  heightM: number;
  stuffingMethod: StuffingMethod;
  preset: ContainerViewPreset;
  activeDrumId: string | null;
  selectedDrumId: string | null;
  onHoverDrum: (drum: PlacedDrumPosition | null) => void;
  onSelectDrum: (drum: PlacedDrumPosition) => void;
  zoom: ContainerZoomRequest;
  /** R13-8B (arranging by hand): the camera stays still while a unit is dragged. Defaults to true; the customer's view never changes it. */
  orbitEnabled?: boolean;
  /** R13-8B: a pointer went down on a drum (starts a drag). Not given in the customer's view. */
  onDrumPointerDown?: (drum: PlacedDrumPosition, event: ThreeEvent<PointerEvent>) => void;
  /** R13-8B: extra meshes drawn inside the container (pallets, the drop ghost). Not given in the customer's view. */
  children?: React.ReactNode;
}) {
  const length = mmToMeters(container.usableLengthMm);
  const width = mmToMeters(container.internalWidthMm);
  const span = Math.max(length, width, 4);
  const controls = useRef<any>(null);
  const goal = useRef(new Vector3());
  const look = useRef(new Vector3());
  const animating = useRef(true);
  const warmFrames = useRef(0);
  const { camera, invalidate, size } = useThree();
  const aspect = size.height > 0 ? size.width / size.height : 16 / 9;
  const fovDeg = (camera as PerspectiveCamera).fov ?? 42;

  const keyTarget = useMemo(() => new Object3D(), []);
  keyTarget.position.set(length / 2, 0, width / 2);

  const pose = useMemo(
    () => cameraPresetPose(preset, length, width, heightM, { aspect, fovDeg }),
    [preset, length, width, heightM, aspect, fovDeg]
  );

  useEffect(() => {
    goal.current.set(...pose.position);
    look.current.set(...pose.target);
    animating.current = true;
    warmFrames.current = 0;
    invalidate();
  }, [pose, invalidate, zoom.id && zoom.direction === 0 ? zoom.id : 0]);

  useEffect(() => {
    if (zoom.direction === 0) return;
    const target = controls.current?.target || look.current;
    const offset = camera.position.clone().sub(target);
    const next = Math.min(span * 6, Math.max(1.8, offset.length() * (zoom.direction > 0 ? 0.82 : 1.22)));
    offset.setLength(next);
    camera.position.copy(target).add(offset);
    animating.current = false;
    invalidate();
  }, [zoom, camera, invalidate, span]);

  useFrame(() => {
    if (warmFrames.current < 12) {
      warmFrames.current += 1;
      invalidate();
    }
    if (!animating.current) return;
    camera.position.lerp(goal.current, 0.12);
    controls.current?.target.lerp(look.current, 0.12);
    controls.current?.update();
    invalidate();
    if (camera.position.distanceTo(goal.current) < 0.03) animating.current = false;
  });

  const shadowExtent = span * 0.75;

  return (
    <>
      <color attach="background" args={['#0b1222']} />
      <fog attach="fog" args={['#0b1222', span * 2.2, span * 6]} />
      <StudioEnvironment />

      <hemisphereLight args={['#dbeafe', '#0b1222', 0.35]} />
      {/* Key light with shadows, from above the cut-away side */}
      <primitive object={keyTarget} />
      <directionalLight
        position={[length * 0.25, heightM * 3.2, -width * 2.2]}
        intensity={2.1}
        color="#fff7ed"
        target={keyTarget}
        castShadow
        shadow-mapSize={[2048, 2048]}
        shadow-bias={-0.0004}
        shadow-normalBias={0.02}
        shadow-camera-left={-shadowExtent}
        shadow-camera-right={shadowExtent}
        shadow-camera-top={shadowExtent}
        shadow-camera-bottom={-shadowExtent}
        shadow-camera-near={0.5}
        shadow-camera-far={span * 4}
      />
      {/* Cool rim from behind the far wall, warm fill from the door end */}
      <directionalLight position={[length * 0.5, heightM * 1.8, width * 3]} intensity={0.55} color="#99b9da" />
      <directionalLight position={[length + 4, heightM * 1.2, width * 0.5]} intensity={0.35} color="#fde68a" />

      <Grid
        args={[40, 40]}
        cellSize={0.5}
        sectionSize={1}
        cellColor="#1e293b"
        sectionColor="#334155"
        cellThickness={0.6}
        sectionThickness={1}
        infiniteGrid
        fadeDistance={span * 4}
        fadeStrength={1.5}
        position={[length / 2, -0.002, width / 2]}
      />
      {/* Ground under the container to catch the key-light shadow */}
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[length / 2, -0.004, width / 2]} receiveShadow>
        <planeGeometry args={[span * 3, span * 3]} />
        <shadowMaterial opacity={0.35} />
      </mesh>

      <group>
        <ContainerShell
          lengthMm={container.usableLengthMm}
          widthMm={container.internalWidthMm}
          heightM={heightM}
          openTop={container.typeCodeKey === '40OT'}
        />
        {container.placedDrums.map((drum) => (
          <DrumMesh
            key={drum.drumId}
            drum={drum}
            stuffingMethod={stuffingMethod}
            active={activeDrumId === drum.drumId || selectedDrumId === drum.drumId}
            onHover={onHoverDrum}
            onSelect={onSelectDrum}
            onPointerDown={onDrumPointerDown}
          />
        ))}
        {children}
        <FreeBufferZone
          usedLengthMm={container.usedLengthMm}
          usableLengthMm={container.usableLengthMm}
          widthMm={container.internalWidthMm}
          loadPercent={container.cllePercent}
          heightM={heightM}
        />
      </group>
      <ContactShadows
        position={[length / 2, 0.006, width / 2]}
        opacity={0.55}
        scale={Math.max(length, width) + 1.5}
        blur={2.4}
        far={heightM}
        resolution={512}
        color="#020617"
      />
      <OrbitControls
        ref={controls}
        enabled={orbitEnabled}
        enableDamping
        dampingFactor={0.08}
        minDistance={1.8}
        maxDistance={span * 6}
        maxPolarAngle={Math.PI / 2.05}
        onChange={() => invalidate()}
      />
    </>
  );
}
