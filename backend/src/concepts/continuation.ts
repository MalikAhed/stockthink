/** Compare two branches of a search by replaying moves on their own boards.
 * A legal example line is evidence of a possibility, not proof that all
 * other defenses fail. Keep these checks independent of score thresholds.
 */
import type { Chess } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import type { NormalMove, Role } from 'chessops/types';
import { makeSquare, makeUci, parseUci } from 'chessops/util';
import { attackersTo, attacks, PIECE_VALUES } from './board';
import { cheapestLegalCapture, pinRay, seeCapture, seeSquare } from './primitives';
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

/** A three-capture sequence can be more informative than calling the first
 * pawn loose. Require equal material through the first recapture and no
 * profitable immediate answer to the last one. */
export function exchangeSequence(
  before: Chess, pv: string[], forOpponent: boolean,
): Fact | undefined {
  if (pv.length < 3) return;
  const pos = before.clone();
  const moves: SanMove[] = [];
  let firstValue: number | undefined;
  let target: number | undefined;
  for (const uci of pv.slice(0, 3)) {
    const move = legal(pos, uci);
    if (!move || move.promotion || pos.isEnd()) return;
    target ??= move.to;
    const victim = pos.board.get(target);
    if (move.to !== target || !victim || victim.color === pos.turn) return;
    if (!moves.length) firstValue = PIECE_VALUES[victim.role];
    if (moves.length === 1 && PIECE_VALUES[victim.role] !== firstValue) return;
    moves.push(sanMove(pos, move));
    pos.play(move);
    if (moves.length === 3 && !pos.isEnd() && seeSquare(pos, target) === 0)
      return { kind: 'exchange_sequence', moves, gain: victim.role, forOpponent };
  }
}

/** An *illustrative* acceptance of a declined sacrifice. Limit the example
 * to the exact square offered, legal recapture with check, and no immediate
 * win of that second attacker. Never use this hypothetical for a label. */
export function checkingRecapture(
  before: Chess, after: Chess, move: NormalMove, piece: Role,
): Fact | undefined {
  if (piece === 'king' || piece === 'pawn' || after.isEnd()) return;
  const cost = before.board.get(move.to);
  const accept = cheapestLegalCapture(after, move.to);
  if (!accept || seeCapture(after, accept) <= (cost ? PIECE_VALUES[cost.role] : 0)) return;
  const accepted = after.clone();
  accepted.play(accept);
  if (accepted.isEnd()) return;
  const candidates = [...attackersTo(accepted.board, move.to, before.turn, accepted.board.occupied)];
  const value = (sq: number) => PIECE_VALUES[accepted.board.get(sq)!.role];
  for (const from of candidates.sort((a, b) => value(a) - value(b))) {
    const check = { from, to: move.to };
    if (!accepted.isLegal(check)) continue;
    const finish = accepted.clone();
    finish.play(check);
    if (finish.isCheck() && seeSquare(finish, check.to) === 0)
      return { kind: 'sacrifice_check', piece, reply: sanMove(after, accept), check: sanMove(accepted, check) };
  }
}

/** Keep the offer detector separate from an engine-backed sacrifice.
 * A loose piece alone is not sufficient to award a brilliant move. */
export function acceptedSacrifice(
  before: Chess, after: Chess, move: NormalMove, pv: string[] | undefined,
): boolean {
  const reply = legal(after, pv?.[0]);
  if (!reply || reply.to !== move.to) return false;
  const pickup = before.board.get(move.to);
  const offered = PIECE_VALUES[after.board.get(move.to)!.role] - (pickup ? PIECE_VALUES[pickup.role] : 0);
  if (offered < 2) return false;
  const accepted = after.clone();
  accepted.play(reply);
  if (accepted.isEnd()) return false;
  const follow = legal(accepted, pv?.[1]);
  if (!follow) return false;
  const finish = accepted.clone();
  finish.play(follow);
  // A quiet move can add pressure to the piece that just took the
  // sacrifice. Require that exact piece to remain absolutely pinned and
  // the new attacker to be free to capture it (Opera Game, 14.Rd1).
  if (finish.board.get(reply.to)?.color === after.turn && pinRay(finish.board, reply.to) &&
      attackersTo(finish.board, reply.to, before.turn, finish.board.occupied).has(follow.to) &&
      !attackersTo(accepted.board, reply.to, before.turn, accepted.board.occupied).has(follow.from) &&
      !pinRay(finish.board, follow.to) && seeSquare(finish, follow.to) === 0) return true;
  // Without the verified pin, require the specific acceptance to win
  // material even after ordinary recaptures on the contested square.
  if (seeCapture(after, reply) - (pickup ? PIECE_VALUES[pickup.role] : 0) < 2) return false;
  if (finish.isCheck()) return true;
  const target = accepted.board.get(follow.to);
  return !!target && target.color !== before.turn && seeCapture(accepted, follow) > 0;
}
