import type { ScenePoint } from "../shared/captcha";

type Any = Record<string, any>;
const R = 10;
export const unpack = (p: Any) => {
  const raw = Buffer.from(p.frames, "base64"), per = Math.ceil((p.w * p.h) / 8);
  return Array.from({ length: p.count }, (_, f) =>
    Float32Array.from({ length: p.w * p.h }, (_, i) => (raw[f * per + (i >> 3)] >> (i & 7)) & 1));
};
/** Two best, well-separated discs of a per-cell score map (highest |z|). */
export function twoPeaks(map: Float32Array, w: number, h: number): ScenePoint[] {
  let mean = 0;
  for (const v of map) mean += v / map.length;
  const all: { x: number; y: number; s: number }[] = [];
  for (let y = R + 1; y < h - R - 1; y += 2)
    for (let x = R + 1; x < w - R - 1; x += 2) {
      let s = 0;
      for (let dy = -R; dy <= R; dy += 1) for (let dx = -R; dx <= R; dx += 1) if (dx * dx + dy * dy <= R * R) s += map[(y + dy) * w + x + dx] - mean;
      all.push({ x, y, s: Math.abs(s) });
    }
  all.sort((a, b) => b.s - a.s);
  const b = all.find((q) => Math.hypot(q.x - all[0].x, q.y - all[0].y) > 2 * R + 8) ?? all[1];
  return [all[0], b].map(({ x, y }) => ({ x, y }));
}

/** Find the two drifting patches by motion correlation: the one approach that
 *  beats the game (see the last row of tests/captcha-attack.ts). */
export function solveMotion(p: Any): ScenePoint[] {
  const f = unpack(p), { w, h } = p, best = new Float32Array(w * h);
  for (const [vx, vy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const m = new Float32Array(w * h);
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++)
      for (let k = 1; k < f.length; k++) if (f[k][y * w + x] === f[k - 1][(y - vy) * w + x - vx]) m[y * w + x]++;
    for (let i = 0; i < m.length; i++) best[i] = Math.max(best[i], m[i] ** 3);
  }
  return twoPeaks(best, w, h);
}
