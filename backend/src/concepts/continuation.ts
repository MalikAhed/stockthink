/** Compare two branches of a search by replaying moves on their own boards.
 * A legal example line is evidence of a possibility, not proof that all
 * other defenses fail. Keep these checks independent of score thresholds.
 */
import type { Chess } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import type { NormalMove, Role } from 'chessops/types';
import { makeSquare, makeUci, parseUci } from 'chessops/util';
import { attacks, PIECE_VALUES } from './board';
import { seeCapture, seeSquare } from './primitives';
import type { Fact, PieceOn, SanMove } from './facts';

const sanMove = (pos: Chess, move: NormalMove): SanMove =>
  ({ san: makeSan(pos, move), uci: makeUci(move) });

function legal(pos: Chess, uci: string | undefined): NormalMove | undefined {
  const m = uci && parseUci(uci);
  return m && 'from' in m && pos.isLegal(m) ? m : undefined;
}

/** Unlike a fork that wins material, pressure can include a pawn. Require
 * two profitable captures by this precise piece if the opponent passes.
 * This catches the double attack on e5 and g2 after ...Qg5 in the Italian. */
export function doubleAttack(after: Chess, move: NormalMove): PieceOn[] {
  const piece = after.board.get(move.to);
  if (!piece || piece.color === after.turn || piece.role === 'king' || after.isCheck()) return [];
  if (seeSquare(after, move.to) > 0) return [];
  const targets = attacks(piece, move.to, after.board.occupied).intersect(after.board[after.turn]);
  if (targets.size() < 2) return [];
  const probe = after.clone();
  probe.turn = piece.color;
  probe.epSquare = undefined;
  const loose: PieceOn[] = [];
  for (const to of targets) {
    const take = { from: move.to, to };
    if (probe.isLegal(take) && seeCapture(probe, take) > 0)
      loose.push({ square: makeSquare(to), role: probe.board.get(to)!.role });
  }
  return loose.sort((a, b) => PIECE_VALUES[b.role] - PIECE_VALUES[a.role]).slice(0, 2);
}

/** Test the *same* mating attempt after the alternative. Distinguish a
 * stopped threat from a check the defender can now meet on the board. */
export function avoidsMate(
  before: Chess, after: Chess, best: NormalMove, reply: NormalMove,
): Fact | null {
  const played = after.clone();
  played.play(reply);
  if (!played.isCheckmate()) return null;
  const move = sanMove(before, best);
  const alt = before.clone();
  alt.play(best);
  if (alt.isEnd()) return null;
  if (!alt.isLegal(reply)) return { kind: 'avoids_mate', move };
  const check = sanMove(alt, reply);
  alt.play(reply);
  if (alt.isCheckmate() || alt.isEnd()) return null;
  if (!alt.isCheck()) return { kind: 'avoids_mate', move, reply: check };
  // Prefer capturing the checking piece to other legal defenses.
  const escapes: NormalMove[] = [];
  for (const [from, dests] of alt.allDests()) {
    for (const to of dests) {
      const candidate = { from, to };
      if (alt.isLegal(candidate)) escapes.push(candidate);
    }
  }
  const escape = escapes.find(m => m.to === reply.to) ?? escapes[0];
  return escape ? { kind: 'avoids_mate', move, reply: check, escape: sanMove(alt, escape) } : null;
}

/** Name a sacrifice's payoff only if the line actually accepts the offer
 * and reaches checkmate. Never infer mate from a large centipawn number. */
export function sacrificeMate(
  after: Chess, move: NormalMove, piece: Role, pv: string[] | undefined,
): Fact | null {
  const reply = legal(after, pv?.[0]);
  if (!reply || reply.to !== move.to) return null;
  const next = after.clone();
  next.play(reply);
  const mate = legal(next, pv?.[1]);
  if (!mate) return null;
  const finish = sanMove(next, mate);
  next.play(mate);
  return next.isCheckmate()
    ? { kind: 'sacrifice_mate', piece, reply: sanMove(after, reply), mate: finish }
    : null;
}
