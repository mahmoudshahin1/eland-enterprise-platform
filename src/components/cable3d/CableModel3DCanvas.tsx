import React, { useEffect, useMemo, useRef } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls, ContactShadows } from '@react-three/drei';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { Cable3DModel, CollectiveLayer, CoreModel } from '../../domain/cable3d/cableLayerModel';

/**
 * rc8: interactive 3D cut-away of a power cable (factory catalogue style): each layer is stripped back a little
 * further than the one above it, conductors show their strands, screens and armour show their wires. Built from the
 * parametric layer model, so the cable re-shapes smoothly whenever a value changes.
 */

const LENGTH = 7.2; // scene units along the axis
const X0 = -LENGTH / 2;

const UNIT_CYL = (() => {
  const g = new THREE.CylinderGeometry(1, 1, 1, 96, 1, false);
  g.rotateZ(Math.PI / 2);
  return g;
})();
const WIRE_CYL = (() => {
  const g = new THREE.CylinderGeometry(1, 1, 1, 14, 1, false);
  g.rotateZ(Math.PI / 2);
  return g;
})();

function useEnvironment() {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    return () => {
      scene.environment = null;
      env.dispose();
      pmrem.dispose();
    };
  }, [gl, scene]);
}

const metalMaterial = (kind: 'copper' | 'aluminium' | 'steel' | 'tinned') => {
  const colour = kind === 'copper' ? '#d4834a' : kind === 'aluminium' ? '#d7dce0' : kind === 'tinned' ? '#c9ccd0' : '#9ea6ad';
  return new THREE.MeshPhysicalMaterial({ color: colour, metalness: 1, roughness: kind === 'steel' ? 0.38 : 0.26, envMapIntensity: 1.25 });
};
const plasticMaterial = (colour: string, gloss = 0.35) =>
  new THREE.MeshPhysicalMaterial({ color: colour, metalness: 0, roughness: 0.42, clearcoat: gloss, clearcoatRoughness: 0.35, envMapIntensity: 0.6 });

/** A solid layer from the left end to `xEnd`, morphing smoothly to new radius / length. */
function MorphCylinder({
  r,
  xEnd,
  y = 0,
  z = 0,
  material,
}: {
  r: number;
  xEnd: number;
  y?: number;
  z?: number;
  material: THREE.Material;
}) {
  const ref = useRef<THREE.Mesh>(null);
  const cur = useRef({ r: r * 0.6, xEnd: X0 + 0.01, y, z });
  const { invalidate } = useThree();
  useEffect(() => invalidate(), [r, xEnd, y, z, invalidate]);
  useFrame((_, dt) => {
    const m = ref.current;
    if (!m) return;
    const k = 1 - Math.pow(0.0015, dt);
    const c = cur.current;
    c.r += (r - c.r) * k;
    c.xEnd += (xEnd - c.xEnd) * k;
    c.y += (y - c.y) * k;
    c.z += (z - c.z) * k;
    const len = Math.max(0.001, c.xEnd - X0);
    m.scale.set(len, c.r, c.r);
    m.position.set(X0 + len / 2, c.y, c.z);
    if (Math.abs(c.r - r) > 1e-4 || Math.abs(c.xEnd - xEnd) > 1e-4 || Math.abs(c.y - y) > 1e-4 || Math.abs(c.z - z) > 1e-4) invalidate();
  });
  return <mesh ref={ref} geometry={UNIT_CYL} material={material} castShadow receiveShadow />;
}

/** Many thin wires on a circle (strands, screen wires, armour wires) as one instanced mesh. */
function WireRing({
  centres,
  wireR,
  xStart,
  xEnd,
  material,
  twist = 0,
}: {
  centres: Array<[number, number]>;
  wireR: number;
  xStart: number;
  xEnd: number;
  material: THREE.Material;
  twist?: number;
}) {
  const ref = useRef<THREE.InstancedMesh>(null);
  const { invalidate } = useThree();
  useEffect(() => {
    const m = ref.current;
    if (!m) return;
    const o = new THREE.Object3D();
    const len = Math.max(0.001, xEnd - xStart);
    centres.forEach(([y, z], i) => {
      o.position.set(xStart + len / 2, y, z);
      // A small lay angle: wires run slightly helical around the axis.
      const a = Math.atan2(z, y);
      o.rotation.set(0, 0, 0);
      if (twist) {
        o.rotation.y = Math.cos(a) * twist;
        o.rotation.z = -Math.sin(a) * twist;
      }
      o.scale.set(len, wireR, wireR);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    });
    m.instanceMatrix.needsUpdate = true;
    m.count = centres.length;
    invalidate();
  }, [centres, wireR, xStart, xEnd, twist, invalidate]);
  return <instancedMesh key={centres.length} ref={ref} args={[WIRE_CYL, material, centres.length]} castShadow receiveShadow />;
}

function ringCentres(rMid: number, count: number, offset = 0): Array<[number, number]> {
  return Array.from({ length: count }, (_, i) => {
    const a = offset + (i * Math.PI * 2) / count;
    return [Math.cos(a) * rMid, Math.sin(a) * rMid] as [number, number];
  });
}

/** Keeps the whole stripped cable in view whatever the panel's shape (wide sidebar strip or tall studio view). */
function FitCamera() {
  const { camera, size, invalidate } = useThree();
  useEffect(() => {
    const cam = camera as THREE.PerspectiveCamera;
    const aspect = size.width / Math.max(1, size.height);
    const halfFov = THREE.MathUtils.degToRad(cam.fov / 2);
    const needW = LENGTH + 1.6;
    const needH = 3.4;
    const dist = Math.max(needH / 2 / Math.tan(halfFov), needW / 2 / (Math.tan(halfFov) * aspect)) * 1.02;
    const dir = new THREE.Vector3(0.32, 0.3, 1).normalize();
    cam.position.copy(dir.multiplyScalar(dist));
    cam.lookAt(0, 0, 0);
    cam.updateProjectionMatrix();
    invalidate();
  }, [camera, size.width, size.height, invalidate]);
  return null;
}

function CableScene({ model, autoRotate }: { model: Cable3DModel; autoRotate: boolean }) {
  useEnvironment();
  const s = 1 / model.outerR; // mm → scene units (outer radius = 1)

  // Stripping plan: outer layers end first, conductors run to the right end.
  const collective = [...model.layers].filter((l) => l.kind !== 'filler').reverse(); // outer → inner
  const coreSteps = [
    model.coreScreen !== 'none' ? 'core-screen' : null,
    model.mv ? 'semicon-out' : null,
    'insulation',
    model.mv ? 'semicon' : null,
    'conductor',
  ].filter(Boolean) as string[];
  const steps = collective.length + coreSteps.length;
  const step = (LENGTH * 0.82) / steps;
  const endOf = (i: number) => X0 + LENGTH * 0.14 + step * (i + 1);
  const coreEnd = (key: string) => endOf(collective.length + coreSteps.indexOf(key));
  const fillerEnd = collective.length ? endOf(collective.length - 1) : X0 + LENGTH * 0.14;

  const mats = useMemo(() => {
    const conductor = metalMaterial(model.conductorMetal === 'Al' ? 'aluminium' : 'copper');
    return {
      conductor,
      semicon: plasticMaterial('#141618', 0.1),
      filler: plasticMaterial('#4a4f55', 0.05),
      copper: metalMaterial('copper'),
      layer: (l: CollectiveLayer) =>
        l.metal ? metalMaterial(l.metal) : plasticMaterial(l.colour, l.kind === 'sheath' ? 0.55 : 0.15),
      insulation: (c: CoreModel) => plasticMaterial(c.colour, 0.45),
    };
  }, [model]);

  return (
    <>
      <FitCamera />
      <ambientLight intensity={0.35} />
      <directionalLight position={[4, 6, 5]} intensity={1.6} castShadow shadow-mapSize={[1024, 1024]} />
      <directionalLight position={[-5, 2, -4]} intensity={0.55} color="#cfe0ff" />
      <spotLight position={[0, 6, 2]} angle={0.6} penumbra={0.8} intensity={0.6} />
      <group rotation={[0, -0.35, 0]} position={[0.25, 0, 0]}>
        {/* Collective layers, outer first (shortest). */}
        {collective.map((l, i) => {
          const xEnd = endOf(i);
          if (l.kind === 'armour-wires' && l.wireCount && l.wireR) {
            const rMid = ((l.rInner + l.rOuter) / 2) * s;
            return (
              <group key={l.key}>
                <MorphCylinder r={l.rInner * s * 1.001} xEnd={xEnd} material={mats.filler} />
                <WireRing centres={ringCentres(rMid, l.wireCount)} wireR={l.wireR * s * 0.98} xStart={X0} xEnd={xEnd} material={mats.layer(l)} twist={0.05} />
              </group>
            );
          }
          if (l.kind === 'screen-wires') {
            const t = l.rOuter - l.rInner;
            const rMid = ((l.rInner + l.rOuter) / 2) * s;
            const count = Math.max(16, Math.min(120, Math.floor((2 * Math.PI * (l.rInner + t / 2)) / (t * 2.6))));
            return <WireRing key={l.key} centres={ringCentres(rMid, count)} wireR={(t / 2) * s} xStart={X0} xEnd={xEnd} material={mats.copper} twist={0.08} />;
          }
          return <MorphCylinder key={l.key} r={l.rOuter * s} xEnd={xEnd} material={mats.layer(l)} />;
        })}
        {model.cores.length > 1 && <MorphCylinder r={(model.layers.find((l) => l.kind === 'filler')?.rOuter ?? 0) * s * 0.985} xEnd={fillerEnd} material={mats.filler} />}
        {/* Cores. */}
        {model.cores.map((c, i) => {
          const y = c.y * s;
          const z = c.z * s;
          const strands = c.strands.map(([dy, dz]) => [y + dy * s, z + dz * s] as [number, number]);
          return (
            <group key={i}>
              {model.coreScreen === 'tape' && <MorphCylinder r={c.screenR * s} xEnd={coreEnd('core-screen')} y={y} z={z} material={mats.copper} />}
              {model.coreScreen === 'wires' && (
                <WireRing
                  centres={ringCentres(((c.outerSemiR + c.screenR) / 2) * s, Math.max(14, Math.min(80, Math.floor((2 * Math.PI * c.outerSemiR) / ((c.screenR - c.outerSemiR) * 2.6)))))
                    .map(([a, b]) => [a + y, b + z] as [number, number])}
                  wireR={((c.screenR - c.outerSemiR) / 2) * s}
                  xStart={X0}
                  xEnd={coreEnd('core-screen')}
                  material={mats.copper}
                  twist={0.08}
                />
              )}
              {model.mv && <MorphCylinder r={c.outerSemiR * s} xEnd={coreEnd('semicon-out')} y={y} z={z} material={mats.semicon} />}
              <MorphCylinder r={c.insulationR * s} xEnd={coreEnd('insulation')} y={y} z={z} material={mats.insulation(c)} />
              {model.mv && <MorphCylinder r={c.innerSemiR * s} xEnd={coreEnd('semicon')} y={y} z={z} material={mats.semicon} />}
              <WireRing centres={strands} wireR={c.strandR * s} xStart={X0} xEnd={coreEnd('conductor')} material={mats.conductor} twist={0.04} />
            </group>
          );
        })}
      </group>
      <ContactShadows position={[0, -1.35, 0]} opacity={0.45} scale={12} blur={2.6} far={3} frames={1} />
      <OrbitControls makeDefault enablePan={false} minDistance={3} maxDistance={24} autoRotate={autoRotate} autoRotateSpeed={0.6} />
    </>
  );
}

export default function CableModel3DCanvas({ model, height, autoRotate = false }: { model: Cable3DModel; height: number; autoRotate?: boolean }) {
  return (
    <Canvas
      style={{ height, width: '100%' }}
      dpr={[1, 2]}
      frameloop={autoRotate ? 'always' : 'demand'}
      shadows
      camera={{ position: [2.4, 2.1, 6.4], fov: 34, near: 0.1, far: 100 }}
      gl={{ antialias: true, alpha: true, preserveDrawingBuffer: true, toneMapping: THREE.ACESFilmicToneMapping }}
    >
      <CableScene model={model} autoRotate={autoRotate} />
    </Canvas>
  );
}
