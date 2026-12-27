/**
 * Attack benchmark for the human check. Plays the attacker: reads only what the
 * browser receives, forges the interaction, and measures how often each game
 * would hand out a clean pass (right answer AND risk below the "medium" line).
 *
 * Run: npx tsx tests/captcha-attack.ts   (pure functions — no DB, no network)
 */
import { GAME_PLUGINS } from "../worker/lib/captcha/games";
import { assessBehavior } from "../worker/lib/captcha/risk";
import type { CaptchaEvent, CaptchaEvidence, GameType, ScenePoint } from "../shared/captcha";

const ROUNDS = 400;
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

function run(type: GameType, bot: (p: Any, prompt: string) => Play) {
  let valid = 0, clean = 0;
  for (let i = 0; i < ROUNDS; i++) {
    const g = GAME_PLUGINS[type].generate({ difficulty: "normal" });
    const play = bot(JSON.parse(JSON.stringify(g.payload)), g.prompt);
    const inputMode = play.inputMode ?? "mouse";
    const ok = GAME_PLUGINS[type].validate({ payload: g.payload, secret: g.secret, answer: play.answer, events: play.events, inputMode, tolerance: 1 });
    if (!ok) continue;
    valid++;
    const ev = play.events;
    const evidence = { startedAtOffsetMs: ev[0].offsetMs, completedAtOffsetMs: ev[ev.length - 1].offsetMs, viewport: { w: 390, h: 780, dpr: 2 }, inputMode, events: ev } as CaptchaEvidence;
    if (assessBehavior(evidence, { issueToSubmitMs: 3000, gameType: type }).score < MEDIUM) clean++;
  }
  return { valid: Math.round((valid / ROUNDS) * 100), clean: Math.round((clean / ROUNDS) * 100) };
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
const R = 10;
const unpack = (p: Any) => {
  const raw = Buffer.from(p.frames, "base64"), per = Math.ceil((p.w * p.h) / 8);
  return Array.from({ length: p.count }, (_, f) =>
    Float32Array.from({ length: p.w * p.h }, (_, i) => (raw[f * per + (i >> 3)] >> (i & 7)) & 1));
};
/** Two best, well-separated discs of a per-cell score map (highest |z|). */
function twoPeaks(map: Float32Array, w: number, h: number): ScenePoint[] {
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
const line = (pts: ScenePoint[]): Play => ({ answer: {}, events: stroke(pts) });
const rnd = (a: number, b: number) => a + Math.random() * (b - a);
const motionBots: Record<string, (p: Any) => Play> = {
  "reads the JSON, guesses a line": () => {
    let a, b;
    do { a = { x: rnd(11, 88), y: rnd(11, 54) }; b = { x: rnd(11, 88), y: rnd(11, 54) }; } while (Math.hypot(a.x - b.x, a.y - b.y) < 32);
    return line([a, b]);
  },
  "one screenshot (density map)": (p) => line(twoPeaks(unpack(p)[3], p.w, p.h)),
  "two screenshots (difference)": (p) => {
    const f = unpack(p);
    return line(twoPeaks(f[3].map((v, i) => Math.abs(v - f[4][i])), p.w, p.h));
  },
  "all frames averaged": (p) => {
    const f = unpack(p);
    return line(twoPeaks(f[0].map((_, i) => Math.abs(f.reduce((s, g) => s + g[i], 0) / f.length - 0.5)), p.w, p.h));
  },
  "purpose-built motion solver": (p) => {
    const f = unpack(p), { w, h } = p, best = new Float32Array(w * h);
    for (const [vx, vy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const m = new Float32Array(w * h);
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++)
        for (let k = 1; k < f.length; k++) if (f[k][y * w + x] === f[k - 1][(y - vy) * w + x - vx]) m[y * w + x]++;
      for (let i = 0; i < m.length; i++) best[i] = Math.max(best[i], m[i] ** 3);
    }
    return line(twoPeaks(best, w, h));
  },
};
if ("motion-link" in GAME_PLUGINS) {
  console.log("Motion game");
  for (const [name, bot] of Object.entries(motionBots)) {
    const r = run("motion-link" as GameType, bot);
    console.log(`  ${name.padEnd(32)} solved ${String(r.valid).padStart(3)}%   clean pass ${String(r.clean).padStart(3)}%`);
  }
  const t = performance.now();
  let bytes = 0;
  for (let i = 0; i < 300; i++) bytes = JSON.stringify(GAME_PLUGINS["motion-link" as GameType].generate({ difficulty: "easy" }).payload).length;
  console.log(`  cost: ${((performance.now() - t) / 300).toFixed(2)} ms to build, ${(bytes / 1024).toFixed(1)} KB sent`);
}
