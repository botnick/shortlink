/**
 * Human check v3 orchestration — the only module that decides pass/fail.
 *
 * Lifecycle (Turnstile-style, but the game is mandatory whenever a game mode
 * is on):
 *
 *   POST /api/captcha/challenge  → opaque ref + first game (per server plan)
 *   POST /api/captcha/verify     → validate PoW + answer + evidence + risk
 *                                  → next game | retry | one-time opaque token
 *   login/register handler       → consumeHumanToken() — atomic, single-use,
 *                                  bound to action + hostname + client key
 *
 * Every rejection is generic on the wire ("Verification failed — please try
 * again"); the *reason* is logged server-side only, so an attacker can't probe
 * which layer caught them. Failures feed the PoW escalator, so each retry
 * costs more CPU than the last.
 */
import type {
  CaptchaAction,
  CaptchaChallengeDTO,
  CaptchaEvidence,
  CaptchaGameDTO,
  CaptchaVerifyResponseDTO,
  GameType,
} from "@shared/captcha";
import type { AppContext } from "../../env";
import {
  captchaConfigFrom,
  getCachedSettings,
  powDifficultyFrom,
  type CaptchaConfig,
} from "../settings";
import { rateLimited } from "./rateLimit";
import { getClientNet } from "../geo";
import { counterBump, counterGet } from "../ratelimit";
import {
  escalationFor,
  recordCheckFailure,
  recordHoneypotHit,
  recordDeception,
} from "./escalation";
import {
  generateDecoys,
  decoyToken,
  isDecoyToken,
  reasonKind,
  type DeceptionReason,
} from "./decoys";
import { isHoneyRef, issueHoneyRef, verifyHoneyRef } from "./honey";
import {
  VERIFY_TOKEN_RE,
  clientKeyFor,
  newOpaqueSecret,
  sha256Hex,
  verifyPowSolution,
} from "./crypto";
import { planChallenge } from "./plan";
import { GAME_PLUGINS, finalPool, generateGame, type GameInstance } from "./games";
import { assessBehavior, assessPassive, hardFailure, isCompleteProbe } from "./risk";
import { scoreTransport, transportCohort, transportEnvFromContext } from "./transport";
import { recordAsnFailure, reputationRisk } from "./reputation";
import { requestEnvFromContext, scoreRequest } from "./requestSignals";
import {
  claimChallengeStep,
  findChallengeByRefHash,
  insertChallenge,
  insertVerification,
  consumeVerification,
  type ChallengeRecord,
} from "./store";

/** Recursively round every number to 1 decimal. The client only needs enough
 *  precision to render; trimming it shrinks the payload and removes the
 *  false-precision floats that would otherwise fingerprint the generator. */
function roundDeep(v: unknown): unknown {
  if (typeof v === "number") return Math.round(v * 10) / 10;
  if (Array.isArray(v)) return v.map(roundDeep);
  if (v && typeof v === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
      out[k] = roundDeep(val);
    }
    return out;
  }
  return v;
}

function toGameDTO(g: GameInstance): CaptchaGameDTO {
  // Strips the secret state (and difficulty/issue clock) — the only shape the
  // client ever sees — and rounds the geometry it does send. The server keeps
  // the full-precision copy in the challenge row for validation; this is the
  // wire view only.
  return {
    id: g.id,
    type: g.type,
    prompt: g.prompt,
    payload: roundDeep(g.payload) as GameInstance["payload"],
  };
}

type CreateChallengeResult =
  | { ok: true; dto: CaptchaChallengeDTO }
  | { ok: false; error: "rate-limited" | "disabled" };

/** Extra proof-of-work bits and per-IP openings / 10 min for the keyboard lane. */
const ACCESSIBLE_POW = 3;
const ACCESSIBLE_LIMIT = 12;

/** Risk added when a drag is a copy of one already used. */
const REPLAY_RISK = 60;
const REPLAY_TTL = 6 * 3600;

/** Has this exact drag (movement and timing, wherever it started) been submitted
 *  before? Two real hands never match to a tenth of a unit and a millisecond over
 *  8+ moves; a recording played back does. Only a hash is kept. */
async function isReplayedDrag(c: AppContext, evidence: CaptchaEvidence): Promise<boolean> {
  const m = evidence.events.filter((e) => e.t === "pointer-move");
  if (m.length < 8) return false;
  const steps = m.slice(1).map((e, i) => [
    Math.round(((e.x ?? 0) - (m[i].x ?? 0)) * 10),
    Math.round(((e.y ?? 0) - (m[i].y ?? 0)) * 10),
    e.offsetMs - m[i].offsetMs,
  ]);
  const key = `drag:${(await sha256Hex(JSON.stringify(steps))).slice(0, 32)}`;
  const seen = (await counterGet(c.env, key, true)) > 0;
  if (!seen) await counterBump(c.env, key, REPLAY_TTL, true);
  return seen;
}

export async function createChallenge(
  c: AppContext,
  action: CaptchaAction,
  accessible = false,
  /** Set when the challenge REQUEST itself tripped a trap — serve a Honey Game. */
  honeyReason: DeceptionReason | null = null,
): Promise<CreateChallengeResult> {
  const map = await getCachedSettings(c.var.db, c.var.schema);
  const cfg = captchaConfigFrom(map);
  if (cfg.mode === "disabled") return { ok: false, error: "disabled" };

  const ip = getClientNet(c);
  if (await rateLimited(c.env, `hc-create:${ip}`, cfg.createLimit, 60)) {
    return { ok: false, error: "rate-limited" };
  }

  // The keyboard lane is the easiest one to script, so it can't be opened in bulk.
  if (accessible && (await rateLimited(c.env, `hc-access:${ip}`, ACCESSIBLE_LIMIT, 600))) {
    return { ok: false, error: "rate-limited" };
  }

  // Honey Game: the challenge request tripped a trap (canary/tamper). Hand back a
  // real-LOOKING game whose ref is an HMAC-signed honey token — NO DB row ($0),
  // and whose verify path can never mint a real token. Fail-closed.
  if (honeyReason) {
    c.executionCtx.waitUntil(recordHoneypotHit(c.env, ip).catch(() => {}));
    c.executionCtx.waitUntil(
      recordDeception(c.env, reasonKind(honeyReason), honeyReason, ip ?? undefined).catch(() => {}),
    );
    const honeyGame = generateGame(cfg.games, "normal");
    const basePow = powDifficultyFrom(map);
    const honeyExp = new Date(Date.now() + cfg.challengeTtlSec * 1000);
    return {
      ok: true,
      dto: {
        ref: await issueHoneyRef(c.env, honeyReason),
        expiresAt: honeyExp.getTime(),
        pow: basePow > 0 ? { difficulty: basePow } : null,
        game: toGameDTO(honeyGame),
        gamesTotal: 1,
        gameIndex: 0,
        limits: { maxEvents: cfg.maxEvents },
        tolerance: cfg.toleranceMult,
        ...generateDecoys(),
      } as CaptchaChallengeDTO,
    };
  }

  // Abuse history raises the initial plan tier and the PoW price — it never
  // skips a game (risk tunes difficulty, not participation).
  const abuse = await escalationFor(c.env, ip);
  // A silent pass rests on signals the client reports about itself, which a
  // script can copy from a real browser. Fine for sign-in (accounts have their own
  // failure limits), too cheap for mass sign-ups: those always get one game.
  const mode =
    cfg.mode === "invisible" && action === "register" && cfg.registerGame
      ? "game-only"
      : cfg.mode;
  const plan = planChallenge(mode, cfg);
  const basePow = powDifficultyFrom(map);
  // The accessible lane trades the (strong) pointer-physics signal for keyboard
  // timing alone, and its answer is on screen as plain arrows, so it leans on the
  // economic gate: 8x the work, solved in the background while the user plays.
  // Price the work by how the request looks before anything is solved: missing
  // browser headers, a hosting network. A normal browser scores 0 and pays base.
  const suspicion = Math.min(3, Math.floor(scoreRequest(requestEnvFromContext(c)).score / 10));
  const powDifficulty =
    basePow > 0
      ? Math.min(26, basePow + abuse + suspicion + (accessible ? ACCESSIBLE_POW : 0))
      : 0;

  const ref = newOpaqueSecret("hc1");
  // Accessible path: ONE non-visual keyboard challenge (same PoW + single-use +
  // rate limits), even in invisible mode — a screen-reader user opts into this
  // instead of a silent/visual check. Otherwise: the normal plan.
  const game = accessible
    ? // Accessible auth lane: keyboard-only, but NEVER the easy 3-key sequence —
      // too little timing surface for a script to look human. Normal (4-5 keys).
      generateGame(["key-count"], "normal")
    : plan.gamesTotal > 0
      ? generateGame(plan.gamesTotal === 1 ? finalPool() : cfg.games, plan.difficulty)
      : null;
  // Accessible used to be the CHEAPER lane (one easy game) — a script could ask
  // for it to dodge the visual checks entirely. Invert it: an accessible auth
  // challenge is TWO normal keyboard rounds, so a metronomic scripted solver
  // accrues uniform-key-cadence risk twice and crosses the block line, while a
  // real screen-reader user (whose timing jitters) just plays two short rounds.
  const gamesTotal = accessible ? 2 : plan.gamesTotal;
  const expiresAt = new Date(Date.now() + cfg.challengeTtlSec * 1000);

  await insertChallenge(c.var.db, c.var.schema, {
    refHash: await sha256Hex(ref),
    action,
    hostname: c.req.header("host") ?? "",
    clientKey: await clientKeyFor(c.env, ip),
    // Capture the connection's TLS cohort at mint (HMAC only). Inert ("" → null)
    // without the CF edge or when transport binding is switched off.
    transport: cfg.transportBind
      ? (await transportCohort(c.env, transportEnvFromContext(c))) || null
      : null,
    mode: cfg.mode,
    gamesTotal,
    powDifficulty,
    game,
    playedTypes: game ? [game.type] : [],
    expiresAt,
  });

  return {
    ok: true,
    // Mix in realistic decoy fields (signature-ish hex, seeds, a policy bait…).
    // The server never reads them — they exist only to send a reverse-engineer
    // chasing meaning that isn't there. See decoys.ts.
    dto: {
      ref,
      expiresAt: expiresAt.getTime(),
      pow: powDifficulty > 0 ? { difficulty: powDifficulty } : null,
      game: game ? toGameDTO(game) : null,
      gamesTotal,
      gameIndex: 0,
      limits: { maxEvents: cfg.maxEvents },
      tolerance: cfg.toleranceMult,
      ...generateDecoys(),
    } as CaptchaChallengeDTO,
  };
}

/** Tar-pit (ms) applied to a honeytoken hit — wastes the attacker's time. Only
 *  ever reached by a request that contains a fake-bypass field a real client
 *  never sends, so no genuine user is ever delayed. */
const HONEYPOT_TARPIT_MS = 1200;

interface VerifySubmission {
  ref: string;
  powSolution?: string;
  gameId?: string;
  answer?: unknown;
  evidence?: CaptchaEvidence;
}

type VerifyOutcome =
  | { ok: true; body: CaptchaVerifyResponseDTO }
  | { ok: false; status: 403 | 429 };

export async function submitChallenge(
  c: AppContext,
  input: VerifySubmission,
  /** Set when the raw request tripped a canary / fake-bypass / decoy-token trap. */
  deception: DeceptionReason | null = null,
): Promise<VerifyOutcome> {
  const db = c.var.db;
  const schema = c.var.schema;
  const map = await getCachedSettings(db, schema);
  const cfg = captchaConfigFrom(map);
  const ip = getClientNet(c);

  if (await rateLimited(c.env, `hc-verify:${ip}`, cfg.verifyLimit, 60)) {
    return { ok: false, status: 429 };
  }

  // Honey Game ref: a decoy challenge from a tripped flow. Whether the signature
  // is valid (they're playing our honey) or forged (they're poking the honey
  // namespace), it can NEVER mint a real token. Log, escalate, tar-pit, decoy.
  if (isHoneyRef(input.ref)) {
    const honey = await verifyHoneyRef(c.env, input.ref);
    c.executionCtx.waitUntil(recordHoneypotHit(c.env, ip).catch(() => {}));
    c.executionCtx.waitUntil(
      recordDeception(c.env, "honeyGame", "HONEY_CHALLENGE_USED", ip ?? undefined).catch(() => {}),
    );
    await new Promise((r) => setTimeout(r, HONEYPOT_TARPIT_MS));
    // A valid honey solve gets the same fail-closed decoy token as any trap.
    void honey;
    return {
      ok: true,
      body: {
        status: "ok",
        token: decoyToken(),
        expiresAt: Date.now() + cfg.tokenTtlSec * 1000,
      },
    };
  }

  // Deception trap: the caller poked at a fake bypass door (a canary field, a
  // tampered decoy, a forged decoy token…). It's a trap, NOT a shortcut, and it
  // is fail-closed: hard-escalate them, log the internal reason, tar-pit, then
  // hand back a DECOY token (distinct `ag_decoy_` prefix) that can never verify,
  // so the "bypass" appears to work and then silently doesn't. A genuine client
  // never sends those fields, so there's no false positive.
  if (deception) {
    c.executionCtx.waitUntil(recordHoneypotHit(c.env, ip).catch(() => {}));
    c.executionCtx.waitUntil(
      recordDeception(c.env, reasonKind(deception), deception, ip ?? undefined).catch(() => {}),
    );
    await new Promise((r) => setTimeout(r, HONEYPOT_TARPIT_MS));
    return {
      ok: true,
      body: {
        status: "ok",
        token: decoyToken(), // ag_decoy_… ⇒ consume always rejects it
        expiresAt: Date.now() + cfg.tokenTtlSec * 1000,
      },
    };
  }

  // Generic on the wire; the why stays in server logs (sliced ids, no tokens,
  // no IPs — see the logging policy in docs/human-check-v3.md).
  const fail = async (
    escalate: boolean,
    code: string,
    cid?: string,
  ): Promise<VerifyOutcome> => {
    if (escalate) {
      await recordCheckFailure(c.env, ip);
      // Cross-IP abuse memory (Phase E): also count it against the ASN so a
      // botnet spread across many IPs on one network accrues reputation too.
      if (cfg.reputation) await recordAsnFailure(c.env, requestEnvFromContext(c).asn);
    }
    console.warn("humancheck rejected:", code, cid ? cid.slice(0, 8) : "-");
    return { ok: false, status: 403 };
  };

  const row = await findChallengeByRefHash(db, schema, await sha256Hex(input.ref));
  if (!row) return fail(false, "unknown-ref");
  if (row.status !== "active") return fail(false, "not-active", row.id);
  if (row.expiresAt.getTime() < Date.now()) return fail(false, "expired", row.id);
  // Bindings: the network identity and hostname that minted the challenge must
  // be the ones redeeming it. No escalation — a flipped mobile IP is innocent.
  if (row.clientKey !== (await clientKeyFor(c.env, ip))) {
    return fail(false, "client-binding", row.id);
  }
  if (row.hostname !== (c.req.header("host") ?? "")) {
    return fail(false, "hostname-binding", row.id);
  }

  // Soft TLS-cohort signal (Phase D): a shift between the cohort captured at mint
  // and this request's, or a modern-browser UA on antique TLS. Small + capped —
  // it corroborates, never blocks alone, and is fully inert without the CF edge
  // (local dev) or when the admin switches transport binding off.
  const transportEnv = transportEnvFromContext(c);
  const transportRisk = cfg.transportBind
    ? scoreTransport(row.transport, await transportCohort(c.env, transportEnv), transportEnv)
    : { score: 0, reasons: [] as string[] };

  // Abuse reputation (Phase E): recent per-IP / per-ASN check failures add a
  // small capped risk so a grinding offender is blocked sooner. Zero for any
  // real user (they have no recent failures). Computed once; used by both the
  // invisible auto-check and the game step below.
  const reqEnv = requestEnvFromContext(c);
  const repRisk = cfg.reputation
    ? await reputationRisk(c.env, ip, reqEnv.asn)
    : { score: 0, reasons: [] as string[] };

  // Proof-of-work gate: solved once per challenge, on the first submit. A bad
  // solution locks the challenge — a genuine client never submits unsolved work.
  let powDone = row.powDone;
  if (!powDone && row.powDifficulty > 0) {
    if (!(await verifyPowSolution(input.ref, input.powSolution, row.powDifficulty))) {
      await claimChallengeStep(db, schema, row.id, row.version, { status: "locked" });
      return fail(true, "pow-failed", row.id);
    }
    powDone = true;
  }

  // --- Invisible mode: background confidence check --------------------------------
  if (row.gamesTotal === 0) {
    const abuse = await escalationFor(c.env, ip);
    // Score who connected (server-side: datacenter ASN, header incoherence) AND
    // the client's passive automation probe (webdriver, headless, automation
    // globals, synthetic events) that the widget always sends now. A protocol
    // violation in the probe is a hard tell; a submit with NO probe is itself a
    // sign of a script that skipped the widget, so it never silently passes.
    const reqScore = scoreRequest(reqEnv).score;
    const evidence = input.evidence;
    if (evidence) {
      if (evidence.events.length > cfg.maxEvents) return fail(true, "event-flood", row.id);
      const hard = hardFailure(evidence, Date.now() - row.issuedAt.getTime());
      if (hard) {
        await claimChallengeStep(db, schema, row.id, row.version, { status: "locked", powDone });
        return fail(true, hard, row.id);
      }
    }
    // A real widget always attaches the FULL probe (collectProbe). Missing
    // evidence — OR a partial/forged stub like {signals:{pageDwellMs:1}} that
    // isn't a complete probe — is a script that skipped the widget: never
    // silent-pass it (escalate, don't block).
    const hasProbe = isCompleteProbe(evidence?.signals);
    const passive = hasProbe
      ? assessPassive(evidence!)
      : { score: cfg.riskMedium, reasons: ["no-probe"] };
    const combined = reqScore + passive.score + transportRisk.score + repRisk.score;
    if (combined >= cfg.riskMedium) {
      console.warn(
        "humancheck invisible escalate:",
        combined,
        [...passive.reasons, ...transportRisk.reasons, ...repRisk.reasons].join(","),
        row.id.slice(0, 8),
      );
    }

    // Escalate when we're genuinely UNSURE: repeat abuse, or the combined passive
    // + request risk crosses the medium line. High confidence → token at once.
    // Tier it: clearly risky / repeat abuse gets a normal game, borderline an easy
    // one. (A fast silent submit is NOT suspicious — PoW is solved in tens of ms.)
    if (abuse > 0 || combined >= cfg.riskMedium) {
      const difficulty = combined >= cfg.riskHigh || abuse >= 2 ? "normal" : "easy";
      const game = generateGame(finalPool(), difficulty);
      const won = await claimChallengeStep(db, schema, row.id, row.version, {
        gamesTotal: 1,
        game,
        playedTypes: [game.type],
        powDone,
        riskScore: row.riskScore + combined,
      });
      if (!won) return fail(false, "step-conflict", row.id);
      return {
        ok: true,
        body: {
          status: "next",
          game: toGameDTO(game),
          gamesTotal: 1,
          gameIndex: 0,
          retriesLeft: cfg.maxRetries,
          expiresAt: row.expiresAt.getTime(),
        },
      };
    }
    return issueToken(c, cfg, row, powDone, combined);
  }

  // --- Game step -------------------------------------------------------------------
  const game = row.game;
  // The echoed gameId pins the submit to the CURRENT slot — replaying an
  // earlier step or racing ahead in the sequence dies here or on the version
  // guard below.
  if (!game || input.gameId !== game.id) return fail(false, "sequence", row.id);

  const evidence = input.evidence;
  if (!evidence) return fail(true, "no-evidence", row.id);
  if (evidence.events.length > cfg.maxEvents) {
    return fail(true, "event-flood", row.id);
  }
  const hard = hardFailure(evidence, Date.now() - game.issuedAtMs);
  if (hard) {
    await claimChallengeStep(db, schema, row.id, row.version, {
      status: "locked",
      powDone,
    });
    return fail(true, hard, row.id);
  }

  // Behavioral risk (how the pointer moved) + request signals (who connected,
  // from the free CF edge metadata + header coherence). Both are soft; combined
  // they decide retry/block against the admin thresholds.
  const behavior = assessBehavior(evidence, {
    issueToSubmitMs: Date.now() - game.issuedAtMs,
    gameType: game.type,
  });
  if (await isReplayedDrag(c, evidence)) {
    behavior.score += REPLAY_RISK;
    behavior.reasons.push("replayed-drag");
  }
  const reqSig = scoreRequest(reqEnv);
  const risk = {
    score: behavior.score + reqSig.score + transportRisk.score + repRisk.score,
    reasons: [...behavior.reasons, ...reqSig.reasons, ...transportRisk.reasons, ...repRisk.reasons],
  };
  if (risk.score >= cfg.riskMedium) {
    console.warn(
      "humancheck risk:",
      risk.score,
      risk.reasons.join(","),
      row.id.slice(0, 8),
    );
  }

  const valid = GAME_PLUGINS[game.type].validate({
    payload: game.payload,
    secret: game.secret,
    answer: input.answer,
    events: evidence.events,
    inputMode: evidence.inputMode,
    tolerance: cfg.toleranceMult,
  });
  // Shadow mode: when enforcement is off, a high risk score is logged but does
  // NOT block — the admin tunes thresholds on real traffic first. The game still
  // has to be solved correctly either way.
  // Accumulated BEHAVIORAL risk across VALID solves is the real teeth: a script
  // that forges benign-looking evidence still scores medium on each puzzle it
  // actually solves, and those add up across the (extra) games until they cross
  // the block line. Static per-request signals (request/transport/reputation)
  // are deliberately NOT accumulated — they recur on every request, so summing
  // them across games would slowly punish a steady real user (the false-positive
  // trap). Only the interaction physics accumulates, and only on a CORRECT solve
  // (a human's wrong-then-right retries never poison the accumulator).
  const blockRisk = row.riskScore + (valid ? behavior.score : 0);
  const wouldBlock = risk.score >= cfg.riskHigh || blockRisk >= cfg.riskHigh;
  const blocked = cfg.enforce && wouldBlock;
  if (wouldBlock && !cfg.enforce) {
    console.warn(
      "humancheck SHADOW would-block:",
      blockRisk,
      risk.reasons.join(","),
      row.id.slice(0, 8),
    );
  }

  if (!valid || blocked) {
    const retries = row.retries + 1;
    if (retries >= cfg.maxRetries) {
      await claimChallengeStep(db, schema, row.id, row.version, {
        status: "locked",
        powDone,
        riskScore: blockRisk,
      });
      return fail(true, blocked ? "risk-high" : "out-of-retries", row.id);
    }
    // Retry = a FRESH layout, never the same board twice (and a different game
    // type when the pool allows) — screenshots and learned patterns go stale.
    // An accessible (key-count) challenge stays key-count on retry.
    // A retry replaces the CURRENT slot; if it's the final slot, draw the
    // replacement from the strong pool so a script can't retry its way onto a
    // weak single-action game as the last puzzle. The accessible (key-count)
    // lane stays keyboard-only on every round.
    const retryPool: GameType[] =
      game.type === "key-count"
        ? ["key-count"]
        : row.gameIndex >= row.gamesTotal - 1
          ? finalPool()
          : cfg.games;
    // After a miss the motion game asks for three taps instead of two: a second more
    // for a person, five times fewer lucky guesses for a script.
    const difficulty = game.type === "motion-tap" ? "normal" : game.difficulty;
    const next = generateGame(retryPool, difficulty, [game.type]);
    const won = await claimChallengeStep(db, schema, row.id, row.version, {
      retries,
      game: next,
      playedTypes: [...row.playedTypes, next.type],
      powDone,
      riskScore: blockRisk,
    });
    if (!won) return fail(false, "step-conflict", row.id);
    await recordCheckFailure(c.env, ip);
    if (cfg.reputation) await recordAsnFailure(c.env, reqEnv.asn);
    return {
      ok: true,
      body: {
        status: "retry",
        game: toGameDTO(next),
        gamesTotal: row.gamesTotal,
        gameIndex: row.gameIndex,
        retriesLeft: cfg.maxRetries - retries,
        expiresAt: row.expiresAt.getTime(),
      },
    };
  }

  const nextIndex = row.gameIndex + 1;
  // A CORRECT answer that still scores MEDIUM risk earns one more game (up to the
  // admin max) instead of a token — so a single benign-looking-but-uncertain
  // solve is never enough on its own. riskHigh already hard-blocked above. This
  // is pure state (no extra compute), so it stays free + within the CPU budget.
  const wantExtra = risk.score >= cfg.riskMedium && row.gamesTotal < cfg.maxGames;
  if (nextIndex < row.gamesTotal || wantExtra) {
    const gamesTotal = wantExtra ? row.gamesTotal + 1 : row.gamesTotal;
    // The accessible lane stays keyboard-only every round; otherwise the LAST
    // game before a token must carry real behavioral signal — never a weak
    // single-action game a script can clean-solve for free.
    const pool: GameType[] =
      game.type === "key-count"
        ? ["key-count"]
        : nextIndex >= gamesTotal - 1
          ? finalPool()
          : cfg.games;
    const next = generateGame(pool, game.difficulty, row.playedTypes as GameType[]);
    const won = await claimChallengeStep(db, schema, row.id, row.version, {
      gameIndex: nextIndex,
      gamesTotal,
      retries: 0,
      game: next,
      playedTypes: [...row.playedTypes, next.type],
      powDone,
      riskScore: blockRisk,
    });
    if (!won) return fail(false, "step-conflict", row.id);
    return {
      ok: true,
      body: {
        status: "next",
        game: toGameDTO(next),
        gamesTotal,
        gameIndex: nextIndex,
        retriesLeft: cfg.maxRetries,
        expiresAt: row.expiresAt.getTime(),
      },
    };
  }

  // Mint: carry only the behavioral component into the stored accumulator (the
  // valid-only block risk), consistent with how it was tallied across the games.
  return issueToken(c, cfg, row, powDone, behavior.score);
}

/** Mark the challenge done (atomically — exactly one parallel submit can win
 *  the version race) and mint the one-time opaque verification token. */
async function issueToken(
  c: AppContext,
  cfg: CaptchaConfig,
  row: ChallengeRecord,
  powDone: boolean,
  addRisk: number,
): Promise<VerifyOutcome> {
  const db = c.var.db;
  const schema = c.var.schema;
  const won = await claimChallengeStep(db, schema, row.id, row.version, {
    status: "done",
    powDone,
    riskScore: row.riskScore + addRisk,
    game: null, // secret state is gone the moment it has served its purpose
  });
  if (!won) {
    console.warn("humancheck rejected:", "step-conflict", row.id.slice(0, 8));
    return { ok: false, status: 403 };
  }
  const token = newOpaqueSecret("hv1");
  const expiresAt = new Date(Date.now() + cfg.tokenTtlSec * 1000);
  await insertVerification(db, schema, {
    tokenHash: await sha256Hex(token),
    challengeId: row.id,
    action: row.action,
    hostname: row.hostname,
    clientKey: row.clientKey,
    // Carry the mint cohort so consume can soft-check the redeemer's transport.
    transport: row.transport,
    expiresAt,
  });
  return {
    ok: true,
    body: { status: "ok", token, expiresAt: expiresAt.getTime() },
  };
}

/**
 * The protected-action side (the in-process equivalent of a /siteverify call):
 * redeem a verification token exactly once, checking every binding. Returns a
 * plain boolean — callers respond generically either way.
 */
export async function consumeHumanToken(
  c: AppContext,
  token: unknown,
  action: CaptchaAction,
): Promise<boolean> {
  // A forged decoy token (ag_decoy_/dev_/…) reaching a protected action is a
  // clear bypass attempt: log it, escalate, and reject. It never had a record,
  // so it could never have verified anyway — this just makes the trap visible.
  if (isDecoyToken(token)) {
    const ip = getClientNet(c);
    c.executionCtx.waitUntil(
      recordDeception(c.env, "decoyToken", "DECOY_TOKEN_USED", ip ?? undefined).catch(() => {}),
    );
    c.executionCtx.waitUntil(recordHoneypotHit(c.env, ip).catch(() => {}));
    return false;
  }
  if (typeof token !== "string" || !VERIFY_TOKEN_RE.test(token)) return false;
  // Consume FIRST (atomic), then check bindings: a token presented with the
  // wrong action/host/network is burned, never left around for a second try.
  const row = await consumeVerification(
    c.var.db,
    c.var.schema,
    await sha256Hex(token),
  );
  if (!row) return false;
  const ok =
    row.expiresAt.getTime() >= Date.now() &&
    row.action === action &&
    row.hostname === (c.req.header("host") ?? "") &&
    row.clientKey === (await clientKeyFor(c.env, getClientNet(c)));
  if (!ok) {
    console.warn("humancheck consume rejected:", action, row.challengeId.slice(0, 8));
    return ok;
  }
  // Soft transport check (Phase D): a token minted on one TLS cohort redeemed
  // from another — same IP (clientKey matched) but a different client stack —
  // is the "solve in a real browser, redeem from a script" pattern. This is the
  // SUCCESS path (the login is allowed either way — a genuine reconnect can
  // renegotiate TLS), so we only LOG it: it must not bump `powfail`, which now
  // doubles as the reputation counter (Phase E) and would otherwise penalise a
  // real reconnecting user's next PoW and risk score. The shift was already
  // soft-scored at /verify where it belongs. Inert when no cohort was captured,
  // or when an admin has switched transport binding off (live kill switch).
  if (row.transport && captchaConfigFrom(await getCachedSettings(c.var.db, c.var.schema)).transportBind) {
    const current = await transportCohort(c.env, transportEnvFromContext(c));
    if (current && current !== row.transport) {
      console.warn("humancheck consume transport-shift:", action, row.challengeId.slice(0, 8));
    }
  }
  return ok;
}
