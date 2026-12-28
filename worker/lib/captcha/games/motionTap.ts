/**
 * Motion tap: "Tap the circle that moves the other way", twice.
 *
 * A soft texture slides across the whole scene. Inside one circle it slides the
 * opposite way. People see that at a glance (motion-defined shapes: 99.6% human
 * accuracy against 14-17% for GUI agents in arXiv:2609.27461), while the picture
 * itself holds nothing: every single frame is fair-coin noise in every cell, two
 * frames differ equally everywhere, and both directions share one axis so a long
 * exposure smears the same way inside and outside the circle.
 *
 * Nothing in the payload names or locates the circle. It is not unbreakable: a
 * solver written for this game finds it (tests/captcha-attack.ts measures one).
 *
 * The taps ARE the answer: the server reads them from the recorded events and
 * never trusts a separately submitted value.
 */
import type { MotionTapPayload, ScenePoint } from "@shared/captcha";
import { SCENE_H, SCENE_W, TAP_SLOP } from "@shared/captcha";
import { bytesToBase64 } from "../../encoding";
import { pick, randInt } from "../rng";
import { dist } from "./helpers";
import type { GamePlugin, GameValidateInput } from "./types";

type Secret = { spots: ScenePoint[] };

/** Played forwards then backwards, so the loop has no jump. */
const FRAMES = 10;
const RADIUS = 11;
/** How far from the centre a tap still counts: the whole circle plus a fingertip
 *  of slack, scaled by the admin tolerance but never far beyond the edge. */
const REACH = 12;
const REACH_MAX = 13.5;
/** Successive circles are far apart, so tapping one place twice never works. */
const MIN_JUMP = 26;

const DRIFTS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const BYTES_PER_FRAME = Math.ceil((SCENE_W * SCENE_H) / 8);
/** Texture side: the scene plus the furthest it can slide either way. */
const TEX_W = SCENE_W + FRAMES * 2;
const TEX_H = SCENE_H + FRAMES * 2;

function drawScene(bits: Uint8Array, offset: number, c: ScenePoint): void {
  const outside = crypto.getRandomValues(new Uint8Array(Math.ceil((TEX_W * TEX_H) / 8)));
  const inside = crypto.getRandomValues(new Uint8Array(outside.length));
  const [vx, vy] = pick(DRIFTS);
  for (let f = 0; f < FRAMES; f++) {
    for (let y = 0; y < SCENE_H; y++) {
      for (let x = 0; x < SCENE_W; x++) {
        const own = (x - c.x) ** 2 + (y - c.y) ** 2 <= RADIUS * RADIUS;
        const s = own ? -f : f;
        const t = (y - vy * s + FRAMES) * TEX_W + (x - vx * s + FRAMES);
        const tex = own ? inside : outside;
        if ((tex[t >> 3] >> (t & 7)) & 1) {
          const i = y * SCENE_W + x;
          bits[offset + f * BYTES_PER_FRAME + (i >> 3)] |= 1 << (i & 7);
        }
      }
    }
  }
}

export const motionTap: GamePlugin = {
  type: "motion-tap",

  generate({ difficulty }) {
    // Two quick taps for everyone; a third only when the request looked risky.
    const scenes = difficulty === "easy" ? 2 : 3;
    const m = RADIUS + 1;
    const spots: ScenePoint[] = [];
    while (spots.length < scenes) {
      const p = { x: randInt(m, SCENE_W - 1 - m), y: randInt(m, SCENE_H - 1 - m) };
      const last = spots[spots.length - 1];
      if (!last || dist(last, p) >= MIN_JUMP) spots.push(p);
    }
    const bits = new Uint8Array(BYTES_PER_FRAME * FRAMES * scenes);
    spots.forEach((p, i) => drawScene(bits, i * FRAMES * BYTES_PER_FRAME, p));

    const payload: MotionTapPayload = {
      game: "motion-tap",
      w: SCENE_W,
      h: SCENE_H,
      count: FRAMES,
      scenes,
      frames: bytesToBase64(bits),
    };
    const secret: Secret = { spots };
    return {
      type: "motion-tap",
      prompt: "Tap the circle that moves the other way",
      payload,
      secret,
    };
  },

  validate({ secret, events, inputMode, tolerance }: GameValidateInput) {
    const { spots } = secret as unknown as Secret;
    const taps: ScenePoint[] = [];
    let down: ScenePoint | null = null;
    for (const e of events) {
      if (typeof e.x !== "number" || typeof e.y !== "number") continue;
      const p = { x: e.x, y: e.y };
      if (inputMode === "keyboard") {
        if (e.t === "key-down" && e.targetId === "mark") taps.push(p);
      } else if (e.t === "pointer-down") {
        down = p;
      } else if (e.t === "pointer-up") {
        // A press that slid away (a page scroll, a change of mind) is not a tap.
        if (down && dist(down, p) <= TAP_SLOP) taps.push(down);
        down = null;
      }
    }
    if (taps.length !== spots.length) return false;
    const r = Math.min(REACH * tolerance, REACH_MAX);
    return spots.every((s, i) => dist(s, taps[i]) <= r);
  },
};
