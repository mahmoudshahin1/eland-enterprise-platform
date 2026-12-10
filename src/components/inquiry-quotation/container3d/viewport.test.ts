import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { cameraPresetPose, fitDistance } from './CameraPresets';
import { CORRUGATION, corrugationProfile } from './shellGeometry';

const L20 = 5.9;
const W = 2.35;
const H = 2.39;

describe('Container viewport camera framing', () => {
  it('fills more of the frame on a wide viewport than on a narrow one (width-bound)', () => {
    const wide = fitDistance(6, 2, { aspect: 2.4, fovDeg: 40 });
    const narrow = fitDistance(6, 2, { aspect: 1, fovDeg: 40 });
    assert.ok(narrow > wide, `narrow ${narrow} should need a farther camera than wide ${wide}`);
  });

  it('frames a 20ft container from a reasonable distance (not the old zoomed-out fit)', () => {
    const pose = cameraPresetPose('perspective', L20, W, H, { aspect: 2.2, fovDeg: 40 });
    const [px, py, pz] = pose.position;
    const [tx, ty, tz] = pose.target;
    const d = Math.hypot(px - tx, py - ty, pz - tz);
    assert.ok(d > 4 && d < 9, `distance ${d}`);
    // Looks from the cut-away near side (negative Z) and from above.
    assert.ok(pz < 0 && py > H);
  });

  it('a 40ft container is framed farther than a 20ft one', () => {
    const d = (len: number) => {
      const p = cameraPresetPose('perspective', len, W, H, { aspect: 2.2, fovDeg: 40 });
      return Math.hypot(p.position[0] - p.target[0], p.position[1] - p.target[1], p.position[2] - p.target[2]);
    };
    assert.ok(d(12.03) > d(L20));
  });

  it('door and side presets look from the expected ends', () => {
    const door = cameraPresetPose('door', L20, W, H, { aspect: 2, fovDeg: 40 });
    assert.ok(door.position[0] > L20);
    const side = cameraPresetPose('side', L20, W, H, { aspect: 2, fovDeg: 40 });
    assert.ok(side.position[2] < 0);
    const top = cameraPresetPose('top', L20, W, H, { aspect: 2, fovDeg: 40 });
    assert.ok(top.position[1] > H);
  });
});

describe('Container wall corrugation profile', () => {
  it('spans exactly the wall length and alternates between 0 and the depth', () => {
    const profile = corrugationProfile(2.3);
    assert.equal(profile[0][0], 0);
    assert.ok(Math.abs(profile[profile.length - 1][0] - 2.3) < 1e-9);
    for (const [, y] of profile) assert.ok(y === 0 || y === CORRUGATION.depth);
    assert.ok(profile.some(([, y]) => y === CORRUGATION.depth));
  });

  it('x never decreases (valid extrusion outline)', () => {
    const profile = corrugationProfile(5.78);
    for (let i = 1; i < profile.length; i += 1) assert.ok(profile[i][0] >= profile[i - 1][0]);
  });
});
