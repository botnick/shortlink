/**
 * Motion link — "Two patches are drifting. Draw a line from one to the other."
 *
 * The scene is TV static. Every frame is fair-coin noise in every cell, inside
 * and outside the patches, so ONE frame (a screenshot, the thing a vision model
 * is handed) carries no information about where they are. Differencing two frames
 * shows nothing either: half the cells flip everywhere. The patches exist only
 * as texture that drifts coherently from frame to frame, which a person sees at
 * once and a script has to recover with motion correlation over several frames.
 *
 * Unlike the v3 games nothing in the payload names or locates the answer. It is
 * not unbreakable: a purpose-built motion-correlation solver finds the patches
 * (tests/captcha-attack.ts measures one). It ends "read a field from the JSON".
 *
 * The gesture IS the answer: the server reads where the press started and ended
 * from the recorded events and never trusts a separately submitted value.
 */
import type { MotionLinkPayload, ScenePoint } from "@shared/captcha";
import { SCENE_H, SCENE_W } from "@shared/captcha";
import { bytesToBase64 } from "../../encoding";
import { randFloat, randInt, shuffle } from "../rng";
import { countMoves, dist } from "./helpers";
import type { GamePlugin, GameValidateInput } from "./types";

type Secret = { a: ScenePoint; b: ScenePoint };

const FRAMES = 12;
const RADIUS = 10;
/** Patch cells re-rolled per frame, so no cell can be tracked perfectly. */
const NOISE = 0.08;
/** Texture tile side; larger than a patch plus its total drift. */
const TILE = 40;
/** How far from a patch centre a press still counts (scaled by the admin
 *  profile, but never much beyond the patch's visible edge). */
const REACH = 9;
const REACH_MAX = RADIUS + 1.5;

const DRIFTS: [number, number][] = [[1, 0], [-1, 0], [0, 1], [0, -1]];

const cellsPerFrame = SCENE_W * SCENE_H;
const bytesPerFrame = Math.ceil(cellsPerFrame / 8);

export const motionLink: GamePlugin = {
  type: "motion-link",

  generate() {
    const m = RADIUS + 1;
    const spot = (): ScenePoint => ({
      x: randInt(m, SCENE_W - 1 - m),
      y: randInt(m, SCENE_H - 1 - m),
    });
    const a = spot();
    let b = spot();
    while (dist(a, b) < RADIUS * 2 + 12) b = spot();

    // Random bytes ARE the static; only patch cells need any per-cell work.
    const bits = crypto.getRandomValues(new Uint8Array(bytesPerFrame * FRAMES));
    const drifts = shuffle(DRIFTS);
    [a, b].forEach((c, k) => {
      const tile = crypto.getRandomValues(new Uint8Array(TILE * TILE));
      const [vx, vy] = drifts[k];
      for (let f = 0; f < FRAMES; f++) {
        for (let y = c.y - RADIUS; y <= c.y + RADIUS; y++) {
          for (let x = c.x - RADIUS; x <= c.x + RADIUS; x++) {
            if ((x - c.x) ** 2 + (y - c.y) ** 2 > RADIUS * RADIUS) continue;
            if (randFloat(0, 1) < NOISE) continue; // leave this cell as static
            const tx = (x - vx * f + TILE * 4) % TILE;
            const ty = (y - vy * f + TILE * 4) % TILE;
            const i = y * SCENE_W + x;
            const byte = f * bytesPerFrame + (i >> 3);
            const mask = 1 << (i & 7);
            if (tile[ty * TILE + tx] & 1) bits[byte] |= mask;
            else bits[byte] &= ~mask;
          }
        }
      }
    });

    const payload: MotionLinkPayload = {
      game: "motion-link",
      w: SCENE_W,
      h: SCENE_H,
      count: FRAMES,
      frames: bytesToBase64(bits),
    };
    const secret: Secret = { a, b };
    return {
      type: "motion-link",
      prompt: "Two patches are drifting. Draw a line from one to the other",
      payload,
      secret,
    };
  },

  validate({ secret, events, inputMode, tolerance }: GameValidateInput) {
    const { a, b } = secret as unknown as Secret;
    const marks =
      inputMode === "keyboard"
        ? events.filter((e) => e.t === "key-down" && e.targetId === "mark")
        : [
            events.find((e) => e.t === "pointer-down"),
            events.filter((e) => e.t === "pointer-up").pop(),
          ];
    if (inputMode !== "keyboard" && countMoves(events) < 4) return false;
    const [from, to] = [marks[0], marks[marks.length - 1]];
    if (marks.length < 2 || !from || !to) return false;
    if (typeof from.x !== "number" || typeof from.y !== "number") return false;
    if (typeof to.x !== "number" || typeof to.y !== "number") return false;
    const p = { x: from.x, y: from.y };
    const q = { x: to.x, y: to.y };
    const r = Math.min(REACH * tolerance, REACH_MAX);
    return (
      (dist(p, a) <= r && dist(q, b) <= r) || (dist(p, b) <= r && dist(q, a) <= r)
    );
  },
};
