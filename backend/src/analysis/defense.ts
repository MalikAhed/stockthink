/**
 * Ask a narrow question about a mistake. If the player had chosen the better
 * move and the opponent tried the very same reply, how could it be answered?
 * This is a conditional line, distinct from best play by both sides.
 */
import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { parseUci } from 'chessops/util';
import type { PositionAnalysis } from '../engine/engine';
import type { ParsedGame, Ply } from './pgn';
import { type EvalScore, winPercentDrop } from './winprob';

export interface DefenseProbe {
  index: number;
  fen: string;
  drop: number;
}

const MIN_LOSS = 5;

/** An optional branch failing should not erase a completed game search.
 * Cancellation still takes priority over returning a partial review. */
export async function optionalDefense<T extends PositionAnalysis | PositionAnalysis[]>(
  search: Promise<T>, signal?: AbortSignal,
): Promise<T | undefined> {
  try {
    return await search;
  } catch {
    signal?.throwIfAborted();
    return undefined;
  }
}

/** A defense is only meaningful if the same reply remains legal and the
 * alternative's own principal line doesn't already answer the question. */
export function defenseProbe(
  ply: Ply,
  before: PositionAnalysis,
  after: PositionAnalysis | undefined,
): DefenseProbe | undefined {
  const best = before.lines[0];
  const reply = after?.lines[0];
  if (ply.drawReason || ply.claimableDraw || !best || !reply || before.fen !== ply.fenBefore || after?.fen !== ply.fenAfter ||
      best.pvUci[0] === ply.uci || best.pvUci[1] === reply.pvUci[0]) return;
  const drop = winPercentDrop(ply.color, best.eval, reply.eval);
  if (drop < MIN_LOSS) return;

  const candidate = parseUci(best.pvUci[0] ?? '');
  const attempt = parseUci(reply.pvUci[0] ?? '');
  if (!candidate || !attempt) return;
  const real = Chess.fromSetup(parseFen(ply.fenAfter).unwrap()).unwrap();
  if (real.isEnd() || !real.isLegal(attempt)) return;
  const board = Chess.fromSetup(parseFen(ply.fenBefore).unwrap()).unwrap();
  if (board.turn !== ply.color || !board.isLegal(candidate)) return;
  board.play(candidate);
  if (board.isEnd() || !board.isLegal(attempt)) return;
  board.play(attempt);
  if (board.isEnd()) return;
  return { index: ply.ply - 1, fen: makeFen(board.toSetup()), drop };
}

/** Search the most consequential opportunities. Limit added work to one
 * position per twelve plies (rounded up), with an absolute cap of three. */
export function defenseProbes(game: ParsedGame, positions: PositionAnalysis[]): DefenseProbe[] {
  const candidates: DefenseProbe[] = [];
  for (const [i, ply] of game.plies.entries()) {
    const probe = defenseProbe(ply, positions[i], positions[i + 1]);
    if (probe) candidates.push(probe);
  }
  const limit = Math.min(3, Math.ceil(game.plies.length / 12));
  return candidates.sort((a, b) => b.drop - a.drop).slice(0, limit);
}

/** A stale or weak search must not become a coaching claim. The tested
 * response must improve on the game branch and approximately preserve the
 * advantage expected after the candidate. The caller replays the full PV. */
export function verifiedDefense(
  ply: Ply,
  before: PositionAnalysis,
  after: PositionAnalysis | undefined,
  probeResult: PositionAnalysis | undefined,
): { pvUci: string[]; eval: EvalScore } | undefined {
  const defense = probeResult?.lines[0];
  const reply = after?.lines[0];
  if (!defense || !reply || !defense.pvUci.length || probeResult?.terminal) return;
  const probe = defenseProbe(ply, before, after);
  if (!probe || probe.fen !== probeResult?.fen) return;
  const candidate = before.lines[0];
  if (winPercentDrop(ply.color, defense.eval, reply.eval) < MIN_LOSS ||
      winPercentDrop(ply.color, candidate.eval, defense.eval) > 5) return;
  return {
    eval: defense.eval,
    pvUci: [candidate.pvUci[0], reply.pvUci[0], ...defense.pvUci],
  };
}
