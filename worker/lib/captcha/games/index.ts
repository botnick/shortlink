/**
 * The game pool. Adding a game = implement GamePlugin, register it here, add a
 * client renderer, and it shows up in the admin "Enabled games" list — the
 * engine, storage and risk layers are game-agnostic.
 */
import type { GameDifficulty, GameType } from "@shared/captcha";
import { pick, sceneId } from "../rng";
import type { GamePlugin, GeneratedGame } from "./types";
import { dragTarget } from "./dragTarget";
import { motionLink } from "./motionLink";
import { slide } from "./slide";
import { tapMatch } from "./tapMatch";
import { rotate } from "./rotate";
import { connect } from "./connect";
import { sortThree } from "./sortThree";
import { pathTrace } from "./pathTrace";
import { keyCount } from "./keyCount";

export const GAME_PLUGINS: Record<GameType, GamePlugin> = {
  "motion-link": motionLink,
  slide,
  "drag-target": dragTarget,
  "tap-match": tapMatch,
  rotate,
  connect,
  "sort-3": sortThree,
  "path-trace": pathTrace,
  "key-count": keyCount,
};

export interface GameInstance extends GeneratedGame {
  /** Per-instance id the client must echo back — guards step sequencing. */
  id: string;
  difficulty: GameDifficulty;
  /** Server clock when this slot was issued — feeds the too-fast risk signal. */
  issuedAtMs: number;
}

/**
 * Every v3 game ships its own answer: the notch position, the dot's angle, the
 * vertex count of the wanted shape. A script reads it from the JSON and passes
 * every time (tests/captcha-attack.ts), so none of them may be the last puzzle
 * before a token. They stay available as warm-ups when an admin asks for more
 * than one game; the final slot is always the motion game.
 */
export function finalPool(): GameType[] {
  return ["motion-link"];
}

/**
 * Generate a fresh game instance. `exclude` avoids repeating a type within one
 * challenge (and across retries), so no single automation pattern gets a
 * second look at the same kind of puzzle.
 */
export function generateGame(
  enabled: GameType[],
  difficulty: GameDifficulty,
  exclude: string[] = [],
): GameInstance {
  const pool = enabled.filter((t) => !exclude.includes(t));
  const type = pick(pool.length > 0 ? pool : enabled);
  const game = GAME_PLUGINS[type].generate({ difficulty });
  return { ...game, id: sceneId(), difficulty, issuedAtMs: Date.now() };
}
