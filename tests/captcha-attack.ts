/**
 * Attack benchmark for the human check. Plays the attacker: reads only what the
 * browser receives, forges the interaction, and measures how often each game
 * would hand out a clean pass (right answer AND risk below the "medium" line).
 *
 * Run: npx tsx tests/captcha-attack.ts   (pure functions — no DB, no network)
 */
import { GAME_PLUGINS } from "../worker/lib/captcha/games";
import { solveMotion, unpack, peak } from "./motion-solver";
import { assessBehavior } from "../worker/lib/captcha/risk";
import type { CaptchaEvent, CaptchaEvidence, GameType, ScenePoint } from "../shared/captcha";

const MEDIUM = 30;

type Any = Record<string, any>;
type Play = { answer: unknown; events: CaptchaEvent[]; inputMode?: "mouse" | "touch" | "keyboard" };

const jitter = (n: number) => (Math.random() - 0.5) * n;

/** Forged stroke through `pts`: curved, eased and jittered like a hand. */
function stroke(pts: ScenePoint[], t0 = 300): CaptchaEvent[] {
  const out: CaptchaEvent[] = [{ t: "pointer-down", ...pts[0], offsetMs: t0 }];
  let t = t0;
  for (let k = 1; k < pts.length; k++) {
    const a = pts[k - 1], b = pts[k], bend = 6 + Math.random() * 6;
    for (let i = 1; i <= 22; i++) {
      const u = i / 22, e = u * u * (3 - 2 * u), arc = Math.sin(Math.PI * e) * bend;
      t += 18 + Math.floor(Math.random() * 16);
      const fade = i === 22 ? 0 : 1;
      out.push({ t: "pointer-move", x: a.x + (b.x - a.x) * e + jitter(0.8) * fade, y: a.y + (b.y - a.y) * e + arc * fade + jitter(0.8) * fade, offsetMs: t });
    }
  }
  const end = pts[pts.length - 1];
  out.push({ t: "pointer-up", ...end, offsetMs: t + 30 + Math.floor(Math.random() * 40) });
  return out;
}
function taps(pts: ScenePoint[]): CaptchaEvent[] {
  let t = 500;
  return pts.flatMap((p) => {
    const down = (t += 320 + Math.floor(Math.random() * 300));
    t += 60 + Math.floor(Math.random() * 70);
    return [{ t: "pointer-down", ...p, offsetMs: down }, { t: "pointer-up", ...p, offsetMs: t }] as CaptchaEvent[];
  });
}

/** Shape from vertex count — the ten-line "vision" the payload invites. */
function shapeOf(o: Any): string {
  if (o.round || !o.poly) return "circle";
  const n = o.poly.length;
  if (n === 4) return o.poly.some((v: ScenePoint) => Math.abs(v.x) < 0.35 || Math.abs(v.y) < 0.35) ? "diamond" : "square";
  return ({ 3: "triangle", 6: "hexagon", 10: "star", 12: "plus" } as Record<number, string>)[n] ?? "heart";
}
const wanted = (prompt: string) =>
  ["triangle", "hexagon", "star", "heart", "diamond", "square", "circle", "plus"].find((s) => prompt.toLowerCase().includes(s)) ?? "";

/** Reads the answer straight out of the JSON, then forges the gesture. */
const payloadReader: Partial<Record<GameType, (p: Any, prompt: string) => Play>> = {
  slide: (p) => ({ answer: { pos: p.target }, events: stroke([{ x: 8, y: 33 }, { x: p.target, y: 33 }]) }),
  rotate: (p) => ({ answer: { angle: p.dot.angle }, events: stroke([{ x: 70, y: 40 }, { x: 45, y: 55 }]) }),
  "key-count": (p) => {
    let t = 400;
    return { inputMode: "keyboard", answer: { pressed: p.sequence.length }, events: p.sequence.map((d: string) => ({ t: "key-down", targetId: `key-${d}`, offsetMs: (t += 260 + Math.floor(Math.random() * 300)) })) };
  },
  "sort-3": (p, prompt) => {
    const o = [...p.objects].sort((a, b) => a.size - b.size);
    if (/(big|large)\w* (first|to)/i.test(prompt)) o.reverse();
    return { inputMode: "touch", answer: { order: o.map((x) => x.id) }, events: taps(o.map((x) => x.pos)) };
  },
  "tap-match": (p, prompt) => {
    const o = p.objects.find((x: Any) => shapeOf(x) === wanted(prompt)) ?? p.objects[0];
    return { inputMode: "touch", answer: { objectId: o.id }, events: taps([o.pos]) };
  },
  "drag-target": (p, prompt) => {
    const o = p.objects.find((x: Any) => shapeOf(x) === wanted(prompt)) ?? p.objects[0];
    return { answer: { objectId: o.id }, events: stroke([o.pos, p.ring.pos]) };
  },
  connect: (p, prompt) => {
    const pair = p.objects.filter((x: Any) => shapeOf(x) === wanted(prompt));
    const [a, b] = pair.length >= 2 ? pair : p.objects;
    return { answer: { a: a.id, b: b.id }, events: stroke([a.pos, b.pos]) };
  },
  "path-trace": (p) => {
    const d = [...p.dots].sort((a, b) => Number(a.label) - Number(b.label));
    return { answer: { order: d.map((x) => x.id) }, events: stroke(d.map((x) => x.pos)) };
  },
};

function run(type: GameType, bot: (p: Any, prompt: string) => Play, difficulty: "easy" | "normal" = "normal", ROUNDS = 400) {
  let valid = 0, clean = 0;
  for (let i = 0; i < ROUNDS; i++) {
    const g = GAME_PLUGINS[type].generate({ difficulty });
    const play = bot(JSON.parse(JSON.stringify(g.payload)), g.prompt);
    const inputMode = play.inputMode ?? "mouse";
    const ok = GAME_PLUGINS[type].validate({ payload: g.payload, secret: g.secret, answer: play.answer, events: play.events, inputMode, tolerance: 1 });
    if (!ok) continue;
    valid++;
    const ev = play.events;
    const evidence = { startedAtOffsetMs: ev[0].offsetMs, completedAtOffsetMs: ev[ev.length - 1].offsetMs, viewport: { w: 390, h: 780, dpr: 2 }, inputMode, events: ev } as CaptchaEvidence;
    if (assessBehavior(evidence, { issueToSubmitMs: 3000, gameType: type }).score < MEDIUM) clean++;
  }
  return { valid: Math.round((valid / ROUNDS) * 1000) / 10, clean: Math.round((clean / ROUNDS) * 1000) / 10 };
}

console.log("Payload reader (answer taken from the JSON, forged gesture)");
for (const [type, bot] of Object.entries(payloadReader)) {
  const r = run(type as GameType, bot!);
  console.log(`  ${type.padEnd(12)} solved ${String(r.valid).padStart(3)}%   clean pass ${String(r.clean).padStart(3)}%`);
}

// Does the gesture have to be about the answer at all? One canned squiggle in a
// corner, sent with every answer.
const canned = stroke([{ x: 5, y: 5 }, { x: 30, y: 12 }]);
console.log("Canned gesture (same squiggle in a corner every time)");
for (const type of ["slide", "rotate", "drag-target", "connect", "path-trace"] as GameType[]) {
  const r = run(type, (p, prompt) => ({ ...payloadReader[type]!(p, prompt), events: canned }));
  console.log(`  ${type.padEnd(12)} solved ${String(r.valid).padStart(3)}%   clean pass ${String(r.clean).padStart(3)}%`);
}

// --- Motion game: what does each kind of "eye" see? ---------------------------
const tapAll = (pts: ScenePoint[]): Play => ({ answer: {}, events: taps(pts), inputMode: "touch" });
const each = (p: Any, see: (f: Float32Array[]) => Float32Array) =>
  tapAll(Array.from({ length: p.scenes }, (_, s) => peak(see(unpack(p, s)), p.w, p.h)));
const motionBots: Record<string, (p: Any) => Play> = {
  "always taps the middle, shifted": (p) => tapAll(Array.from({ length: p.scenes }, (_, i) => ({ x: i % 2 ? 66 : 34, y: 33 }))),
  "one screenshot": (p) => each(p, (f) => f[3]),
  "two screenshots (difference)": (p) => each(p, (f) => f[3].map((v, i) => Math.abs(v - f[4][i]))),
  "long exposure (all frames)": (p) => each(p, (f) => f[0].map((_, i) => Math.abs(f.reduce((s, g) => s + g[i], 0) / f.length - 0.5))),
  "flicker count per cell": (p) => each(p, (f) => f[0].map((_, i) => f.reduce((s, g, k) => s + (k && g[i] !== f[k - 1][i] ? 1 : 0), 0))),
  "purpose-built motion solver": (p) => tapAll(solveMotion(p)),
};
for (const difficulty of ["easy", "normal"] as const) {
  console.log(`Motion game, ${difficulty === "easy" ? "2 taps (everyone)" : "3 taps (risky requests)"}`);
  for (const [name, bot] of Object.entries(motionBots)) {
    const r = run("motion-tap", bot, difficulty, 1500);
    console.log(`  ${name.padEnd(32)} solved ${String(r.valid).padStart(5)}%   clean pass ${String(r.clean).padStart(5)}%`);
  }
}
{
  // The answer is right, but the click comes from a driver: jump, press, release.
  const driver = (p: Any): Play => {
    let t = 900;
    return { answer: {}, inputMode: "mouse", events: solveMotion(p).flatMap((q) => {
      t += 700 + Math.floor(Math.random() * 400);
      return [{ t: "pointer-move" as const, ...q, offsetMs: t }, { t: "pointer-down" as const, ...q, offsetMs: t + 2 }, { t: "pointer-up" as const, ...q, offsetMs: t + 4 }];
    }) };
  };
  const r = run("motion-tap", driver, "easy", 400);
  console.log(`  solver + Playwright-style clicks  solved ${r.valid}%   clean pass ${r.clean}%`);
  const t = performance.now();
  let bytes = 0;
  for (let i = 0; i < 300; i++) bytes = JSON.stringify(GAME_PLUGINS["motion-tap"].generate({ difficulty: "easy" }).payload).length;
  console.log(`  cost: ${((performance.now() - t) / 300).toFixed(2)} ms to build, ${(bytes / 1024).toFixed(1)} KB sent`);
}
