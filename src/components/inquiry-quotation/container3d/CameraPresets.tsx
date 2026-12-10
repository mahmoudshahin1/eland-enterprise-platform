export type ContainerViewPreset = 'perspective' | 'top' | 'side' | 'door';

export const CONTAINER_VIEW_PRESETS: Array<{ id: ContainerViewPreset; label: string }> = [
  { id: 'perspective', label: '3D Isometric' },
  { id: 'top', label: 'Top-Down Plan' },
  { id: 'side', label: 'Side View' },
  { id: 'door', label: 'Door Elevation' },
];

export type CameraViewport = { aspect: number; fovDeg: number };

const DEFAULT_VIEWPORT: CameraViewport = { aspect: 16 / 9, fovDeg: 42 };
/** Share of the frame the container should fill (leaves room for labels and the toolbar). */
const FILL = { horizontal: 0.8, vertical: 0.84 } as const;
/** Perspective view direction: from the cut-away side, slightly toward the doors, from above (~22°). */
const PERSPECTIVE_DIR: [number, number, number] = [0.34, 0.36, -0.8];
/** Room above the roof for the bulkhead / doors chips and the free-buffer card. */
const LABEL_HEADROOM_M = 0.6;

function normalize([x, y, z]: [number, number, number]): [number, number, number] {
  const len = Math.hypot(x, y, z) || 1;
  return [x / len, y / len, z / len];
}

/**
 * Distance at which a box of on-screen size (projW × projH) fills the frame.
 * Uses both the vertical FOV and the horizontal FOV derived from the aspect ratio.
 */
export function fitDistance(projW: number, projH: number, viewport: CameraViewport = DEFAULT_VIEWPORT): number {
  const vHalf = (viewport.fovDeg * Math.PI) / 360;
  const hHalf = Math.atan(Math.tan(vHalf) * Math.max(0.2, viewport.aspect));
  const byWidth = projW / (FILL.horizontal * 2 * Math.tan(hHalf));
  const byHeight = projH / (FILL.vertical * 2 * Math.tan(vHalf));
  return Math.max(byWidth, byHeight, 1.5);
}

export function cameraPresetPose(
  preset: ContainerViewPreset,
  lengthM: number,
  widthM: number,
  heightM: number,
  viewport: CameraViewport = DEFAULT_VIEWPORT
): { position: [number, number, number]; target: [number, number, number] } {
  // Labels sit above the roof, so aim slightly above mid-height.
  const target: [number, number, number] = [lengthM / 2, heightM * 0.45, widthM / 2];

  if (preset === 'top') {
    const d = fitDistance(lengthM + 1, widthM + 1, viewport);
    return { position: [lengthM / 2, heightM + d, widthM / 2 + 0.02], target: [lengthM / 2, 0, widthM / 2] };
  }
  if (preset === 'side') {
    const d = fitDistance(lengthM + 1, heightM + 1.2, viewport);
    // Camera sits d in front of the cut-away (near) wall at z = 0.
    return { position: [lengthM / 2, heightM * 0.6, -d], target };
  }
  if (preset === 'door') {
    const d = fitDistance(widthM + 2.4, heightM + 1.2, viewport);
    return { position: [lengthM + d, heightM * 0.7, widthM / 2], target };
  }

  // Perspective: projected footprint of the box seen from PERSPECTIVE_DIR.
  const [dx, dy, dz] = normalize(PERSPECTIVE_DIR);
  const horizontal = Math.hypot(dx, dz) || 1;
  const hx = Math.abs(dx / horizontal);
  const hz = Math.abs(dz / horizontal);
  const elevation = Math.asin(Math.min(1, Math.abs(dy)));
  // Across the view: length seen side-on + width seen end-on.
  const projW = lengthM * hz + widthM * hx;
  // Up the view: wall height foreshortened + floor depth tilted toward the camera + label headroom.
  const projH = heightM * Math.cos(elevation) + (lengthM * hx + widthM * hz) * Math.sin(elevation) + LABEL_HEADROOM_M;
  const d = fitDistance(projW, projH, viewport);
  return { position: [target[0] + dx * d, target[1] + dy * d, target[2] + dz * d], target };
}
