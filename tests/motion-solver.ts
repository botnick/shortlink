import type { ScenePoint } from "../shared/captcha";

type Any = Record<string, any>;
const R = 11;
/** Frames of one scene as 0/1 cells. */
export const unpack = (p: Any, scene = 0) => {
  const raw = Buffer.from(p.frames, "base64"), per = Math.ceil((p.w * p.h) / 8);
  return Array.from({ length: p.count }, (_, k) =>
    Float32Array.from({ length: p.w * p.h }, (_, i) => (raw[(scene * p.count + k) * per + (i >> 3)] >> (i & 7)) & 1));
};
/** Centre of the disc that stands out most in a per-cell score map. */
export function peak(map: Float32Array, w: number, h: number): ScenePoint {
  let mean = 0, best = { x: w / 2, y: h / 2, s: -1 };
  for (const v of map) mean += v / map.length;
  // Running row sums, so a disc costs one subtraction per row.
  const sums = new Float64Array((w + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sums[y * (w + 1) + x + 1] = sums[y * (w + 1) + x] + map[y * w + x];
  for (let y = R + 1; y < h - R - 1; y++)
    for (let x = R + 1; x < w - R - 1; x++) {
      let s = 0;
      for (let dy = -R; dy <= R; dy++) {
        const half = Math.floor(Math.sqrt(R * R - dy * dy)), row = (y + dy) * (w + 1) + x;
        s += sums[row + half + 1] - sums[row - half] - mean * (2 * half + 1);
      }
      if (Math.abs(s) > best.s) best = { x, y, s: Math.abs(s) };
    }
  return { x: best.x, y: best.y };
}

/** Find each circle by motion correlation: work out which way the background
 *  slides, then look for the disc that does not follow it. The one approach that
 *  beats the game (last row of tests/captcha-attack.ts). */
export function solveMotion(p: Any): ScenePoint[] {
  return Array.from({ length: p.scenes }, (_, scene) => {
    const f = unpack(p, scene), { w, h } = p;
    let map = new Float32Array(w * h), most = -1;
    for (const [vx, vy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const m = new Float32Array(w * h);
      let sum = 0;
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++)
        for (let k = 1; k < f.length; k++) if (f[k][y * w + x] === f[k - 1][(y - vy) * w + x - vx]) { m[y * w + x]++; sum++; }
      if (sum > most) { most = sum; map = m; }
    }
    return peak(map, w, h);
  });
}
