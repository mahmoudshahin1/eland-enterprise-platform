import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import { CONTAINER_VIEW_PRESETS, type ContainerViewPreset } from '../inquiry-quotation/container3d/CameraPresets';
import { ContainerScene, type ContainerZoomRequest } from '../inquiry-quotation/container3d/ContainerScene';
import { SceneLabelLayer, useSceneLabelLayer } from '../inquiry-quotation/container3d/SceneLabel';
import { footprintOf, rectOf, rectsOverlap } from '../../domain/containerStudy/arrangementGeometry';
import { buildSceneContainer, dragCentre, insideFloor, type PalletBox } from '../../domain/containerStudy/arrangementScene';
import type { ContainerStudyView } from '../../services/quotationFlowApiService';
import type { ContainerArrangeControl } from './useContainerArrangement';

/**
 * R13-8B: the 3D scene of the container being arranged. It is the scene the customer's VIP view uses (ContainerScene, unchanged for
 * that view): drums are drawn by it, pallets and the drop ghost are added here. Press on a drum or pallet and drag it over the floor;
 * the ghost shows where it would land (green: free; red: through a wall or onto another unit); let go over another drum to stand the
 * dragged drum on it. A drop the rules refuse is not made and the unit stays where it was; the reason is shown under the picture.
 * Everything here only turns pointer movements into the same moves the buttons make (the controller decides).
 */

type Floor = ContainerStudyView['containerFloors'][keyof ContainerStudyView['containerFloors']];

interface DragState {
  unitId: string;
  /** Where the unit was grabbed, from its centre (mm). */
  grab: { xMm: number; yMm: number };
  start: { xMm: number; yMm: number };
  pointer: { xMm: number; yMm: number };
}

const toMm = (p: THREE.Vector3) => ({ xMm: p.x * 1000, yMm: p.z * 1000 });
const FLOOR = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

/** Where a pointer ray meets the floor (so a grab on the top of a drum and the later drag over the floor agree). */
function floorPoint(ray: THREE.Ray): THREE.Vector3 | null {
  return ray.intersectPlane(FLOOR, new THREE.Vector3());
}

/** Turns pointer movements (anywhere on the page, so the drag survives leaving the picture) into floor positions while a drag runs. */
function DragWatcher({ active, onMove, onDrop, onCancel }: { active: boolean; onMove: (p: { xMm: number; yMm: number }) => void; onDrop: (p: { xMm: number; yMm: number } | null) => void; onCancel: () => void }) {
  const { gl, camera, raycaster } = useThree();
  const handlers = useRef({ onMove, onDrop, onCancel });
  handlers.current = { onMove, onDrop, onCancel };
  useEffect(() => {
    if (!active) return undefined;
    const floor = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    const hit = new THREE.Vector3();
    const at = (e: PointerEvent) => {
      const rect = gl.domElement.getBoundingClientRect();
      raycaster.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), camera);
      return raycaster.ray.intersectPlane(floor, hit) ? toMm(hit) : null;
    };
    const move = (e: PointerEvent) => {
      const p = at(e);
      if (p) handlers.current.onMove(p);
    };
    const up = (e: PointerEvent) => handlers.current.onDrop(at(e));
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') handlers.current.onCancel();
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('keydown', key);
    return () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('keydown', key);
    };
  }, [active, gl, camera, raycaster]);
  return null;
}

function PalletMesh({ pallet, selected, onDown }: { pallet: PalletBox; selected: boolean; onDown: (p: PalletBox, e: ThreeEvent<PointerEvent>) => void }) {
  const h = pallet.heightMm / 1000;
  return (
    <mesh position={[pallet.xMm / 1000, h / 2, pallet.yMm / 1000]} castShadow receiveShadow onPointerDown={(e) => { e.stopPropagation(); onDown(pallet, e); }}>
      <boxGeometry args={[pallet.alongMm / 1000, h, pallet.acrossMm / 1000]} />
      <meshStandardMaterial color={selected ? '#f59e0b' : '#b9854a'} roughness={0.8} />
    </mesh>
  );
}

export default function TechQuoteArrangeScene({ control, floor, canEdit }: { control: ContainerArrangeControl; floor: Floor | undefined; canEdit: boolean }) {
  const [preset, setPreset] = useState<ContainerViewPreset>('top');
  const labels = useSceneLabelLayer();
  const [zoom] = useState<ContainerZoomRequest>({ id: 0, direction: 0 });
  const [drag, setDrag] = useState<DragState | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const { arrangement, activeContainer, unitById, selectedId } = control;
  const usable = floor && floor.usable && floor.lengthMm && floor.widthMm;
  const scene = useMemo(
    () => (usable && floor ? buildSceneContainer(arrangement, activeContainer, control.units, { length: floor.lengthMm as number, width: floor.widthMm as number, payloadKg: floor.payloadKg }) : null),
    [arrangement, activeContainer, control.units, floor, usable]
  );
  if (!scene || !floor) return <p className="text-[12px] text-slate-500">This container type has no usable specification, so it cannot be drawn.</p>;
  const box = { length: floor.lengthMm as number, width: floor.widthMm as number };
  const heightM = (floor.heightMm ?? 2390) / 1000;
  const container = arrangement.containers[activeContainer];

  const begin = (unitId: string, ray: THREE.Ray) => {
    control.select(unitId);
    const world = floorPoint(ray);
    if (!world) return;
    const au = container.units.find((u) => u.unitId === unitId);
    if (!canEdit || control.busy || !au || au.layer !== 1 || typeof au.xMm !== 'number' || typeof au.yMm !== 'number') return;
    const p = toMm(world);
    setDrag({ unitId, grab: { xMm: p.xMm - au.xMm, yMm: p.yMm - (au.yMm as number) }, start: p, pointer: p });
  };

  // What the drop would be: onto another drum (stand on it), or onto the floor at a centre.
  const verdict = (() => {
    if (!drag) return null;
    const unit = unitById.get(drag.unitId);
    const au = container.units.find((u) => u.unitId === drag.unitId);
    if (!unit || !au) return null;
    const fp = footprintOf(unit, au.rotated === true);
    if (!fp) return null;
    let under: string | null = null;
    if (unit.kind === 'DRUM') {
      for (const other of container.units) {
        if (other.layer !== 1 || other.unitId === unit.id) continue;
        const ou = unitById.get(other.unitId);
        const r = ou && ou.kind === 'DRUM' ? rectOf(other, ou) : null;
        if (r && drag.pointer.xMm >= r.x0 && drag.pointer.xMm <= r.x1 && drag.pointer.yMm >= r.y0 && drag.pointer.yMm <= r.y1) under = other.unitId;
      }
    }
    const centre = dragCentre(drag.pointer, drag.grab);
    const mine = { x0: centre.xMm - fp.alongMm / 2, x1: centre.xMm + fp.alongMm / 2, y0: centre.yMm - fp.acrossMm / 2, y1: centre.yMm + fp.acrossMm / 2 };
    const clash = container.units.some((o) => {
      if (o.layer !== 1 || o.unitId === unit.id) return false;
      const ou = unitById.get(o.unitId);
      const r = ou ? rectOf(o, ou) : null;
      return Boolean(r && rectsOverlap(mine, r));
    });
    return { unit, fp, centre, under, ok: under !== null || (insideFloor(box, centre, fp) && !clash) };
  })();

  const drop = (p: { xMm: number; yMm: number } | null) => {
    const d = drag;
    setDrag(null);
    if (!d || !p) return;
    const moved = Math.hypot(p.xMm - d.start.xMm, p.yMm - d.start.yMm);
    if (moved < 20) return; // a click, not a drag: it only selected the unit
    const at = verdict;
    if (at?.under) {
      void control.stackOn(d.unitId, at.under);
      return;
    }
    const centre = dragCentre(p, d.grab);
    void control.moveTo(d.unitId, { containerIndex: activeContainer, xMm: centre.xMm, yMm: centre.yMm });
  };

  return (
    <div className="space-y-2" data-testid="techquote-arrange-scene" tabIndex={0} aria-label="The container in 3D. Select a drum or pallet, then use the arrow keys or the fields below." onKeyDown={(e) => {
      if (!selectedId || !canEdit) return;
      const step = control.keyStep(e.key, e.shiftKey);
      if (step === null) return;
      e.preventDefault();
      void control.nudge(selectedId, e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0, e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0);
    }}>
      <div className="relative bg-[radial-gradient(circle_at_center,#1e293b_0%,#0f172a_72%)]" style={{ touchAction: 'none' }}>
        <Canvas className="!h-[460px] w-full" dpr={[1, 2]} frameloop="demand" shadows="soft" camera={{ position: [6, 4, -4], fov: 40, near: 0.1, far: 200 }} gl={{ antialias: true, alpha: false }}>
          <SceneLabelLayer layer={labels.layer}>
          <ContainerScene
            container={scene.container}
            heightM={heightM}
            stuffingMethod={'Rolling'}
            preset={preset}
            activeDrumId={hovered}
            selectedDrumId={selectedId}
            onHoverDrum={(d) => setHovered(d ? d.drumId : null)}
            onSelectDrum={(d) => control.select(d.drumId)}
            zoom={zoom}
            orbitEnabled={!drag}
            onDrumPointerDown={(d, e) => begin(d.drumId, e.ray)}
          >
            {scene.pallets.map((p) => (
              <PalletMesh key={p.unitId} pallet={p} selected={selectedId === p.unitId} onDown={(pl, e) => begin(pl.unitId, e.ray)} />
            ))}
            {drag && verdict && (
              <mesh position={[verdict.centre.xMm / 1000, 0.04, verdict.centre.yMm / 1000]}>
                <boxGeometry args={[verdict.fp.alongMm / 1000, 0.08, verdict.fp.acrossMm / 1000]} />
                <meshBasicMaterial color={verdict.ok ? (verdict.under ? '#f59e0b' : '#22c55e') : '#ef4444'} transparent opacity={0.5} />
              </mesh>
            )}
          </ContainerScene>
          </SceneLabelLayer>
          <DragWatcher active={Boolean(drag)} onMove={(p) => setDrag((d) => (d ? { ...d, pointer: p } : d))} onDrop={drop} onCancel={() => setDrag(null)} />
        </Canvas>
        {labels.element}
        <p className="pointer-events-none absolute left-3 top-3 z-10 border border-white/10 bg-brand-900/70 px-2 py-1 text-[10px] font-semibold text-slate-300">
          Drag a drum or pallet over the floor. Let go on another drum to stand it on top. Esc cancels.
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="View">
        {CONTAINER_VIEW_PRESETS.map((item) => (
          <button key={item.id} type="button" onClick={() => setPreset(item.id)} className={`eq-btn2 ${preset === item.id ? 'font-semibold' : ''}`} aria-pressed={preset === item.id} data-testid={`techquote-arrange-view-${item.id}`}>
            {item.label}
          </button>
        ))}
      </div>
      {scene.notDrawn.length > 0 && <p className="text-[12px] text-amber-800">Not drawn (no size or position): {scene.notDrawn.join(', ')}.</p>}
    </div>
  );
}
