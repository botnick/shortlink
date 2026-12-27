/**
 * Rotate the arrow — "Turn the arrow to point at the dot."
 * The dot sits at a random angle on a ring around the arrow. Both the starting
 * angle and the target are random every time, and the final answer must come
 * with real rotation gestures in the evidence.
 */
import type { RotatePayload } from "@shared/captcha";
import { SCENE_H } from "@shared/captcha";
import { pick, randFloat } from "../rng";
import { COLORS, angDiff, asRecord, pathPoints } from "./helpers";
import type { GamePlugin, GameValidateInput } from "./types";

type Secret = {
  targetAngle: number;
  tolerance: number;
};

// Generous by design (a thumb on a phone is not a protractor); the admin
// tolerance profile scales these further.
const TOLERANCE = { easy: 18, normal: 14, hard: 11 } as const;

export const rotate: GamePlugin = {
  type: "rotate",

  generate({ difficulty }) {
    const targetAngle = randFloat(0, 360);
    // Start the arrow well away from the target so "do nothing" never passes.
    let initial = targetAngle + randFloat(70, 290);
    initial = ((initial % 360) + 360) % 360;

    const tol = TOLERANCE[difficulty];
    const payload: RotatePayload = {
      game: "rotate",
      arrow: {
        pos: { x: 50, y: SCENE_H / 2 },
        size: randFloat(12, 15),
        angle: initial,
        color: pick(COLORS),
      },
      dot: {
        angle: targetAngle,
        radius: randFloat(22, 26),
        size: randFloat(3.5, 4.5),
        color: pick(COLORS),
      },
      // tol mirrors the secret so the client gate matches server acceptance.
      tol,
    };
    const secret: Secret = {
      targetAngle,
      tolerance: tol,
    };
    return {
      type: "rotate",
      prompt: "Turn the arrow to point at the dot",
      payload,
      secret,
    };
  },

  validate({ payload, secret, answer, events, inputMode, tolerance }: GameValidateInput) {
    const s = secret as unknown as Secret;
    const a = asRecord(answer);
    if (!a || typeof a.angle !== "number" || !Number.isFinite(a.angle)) {
      return false;
    }
    if (angDiff(a.angle, s.targetAngle) > s.tolerance * tolerance) return false;
    // The rotation must have been *performed*: drag movement or arrow-key steps.
    const gestures = events.filter(
      (e) => e.t === "pointer-move" || e.t === "key-down",
    );
    if (gestures.length < 2) return false;
    if (inputMode === "keyboard") return true;
    // The pointer must finish on the side of the pivot the answer claims.
    const { pos } = (payload as RotatePayload).arrow;
    const last = pathPoints(events).pop();
    if (!last) return false;
    const end = (Math.atan2(last.y - pos.y, last.x - pos.x) * 180) / Math.PI;
    return angDiff(end, a.angle) <= 8;
  },
};
