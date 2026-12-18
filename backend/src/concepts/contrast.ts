/** Board evidence for comparing the SAME reply after two candidate moves.
 * All squares, roles and moves are from legal replay in the named branch. */
import { between } from 'chessops/attacks';
import type { Chess } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import type { NormalMove, Role, Square } from 'chessops/types';
import { makeSquare, makeUci, opposite, parseUci } from 'chessops/util';
import type { AnnotateContext } from './annotate';
import { attackersTo, attacks, PIECE_VALUES } from './board';
import { isPassedPawn } from './positional';
import {
  cheapestLegalCapture, isBackRankMate, materialDiff, pinRay, pinsCreatedEx,
  seeCapture, seeSquare,
} from './primitives';
import type { PieceOn, SanMove } from './facts';

export interface Contrast {
  kind: 'contrast';
  /** Opponent's first move after the move played. */
  reply: SanMove;
  /** Alternative to the move played, from the original board. */
  best: SanMove;
  /** Replayed example ending in checkmate, not proof all defenses fail. */
  mateLine?: SanMove[];
  problem?: Problem;
  defense?: Defense;
}

interface Discovery {
  move: SanMove;
  slider: PieceOn;
  target: PieceOn;
}

export type Problem =
  | { what: 'capture'; victim: PieceOn; attacker: PieceOn;
      reason: 'unanswered' | 'pinned' | 'abandoned' | 'outvalues'; defender?: PieceOn }
  /** In this continuation, the opponent takes 'taken', the player takes 'given'.
   * 'via' is the enemy capture of 'victim', possibly several moves later. */
  | { what: 'line'; via: SanMove; victim: PieceOn; taken: Role[]; given: Role[]; discovered?: Discovery }
  | { what: 'skewer'; check: SanMove; flee: SanMove; via: SanMove; victim: PieceOn }
  | { what: 'sacrifice'; piece: PieceOn; accepts: SanMove; check: SanMove; victim: PieceOn }
  | { what: 'threat'; attacker: PieceOn; target: PieceOn }
  | { what: 'mate'; attacker: PieceOn; support?: PieceOn; backRank: boolean }
  | { what: 'promotion'; role: Role }
  | { what: 'passed'; pawn: PieceOn }
  | { what: 'pin'; target: PieceOn; against: PieceOn };

export type Defense =
  // 'piece' is the friendly piece recapturing, at its square after best.
  | { what: 'recapture'; attempt: SanMove; recapture: SanMove; piece: PieceOn }
  // Escape names the friendly victim at its starting square, block the enemy
  // attacker cut off, capture the enemy attacker removed, guard the saved target.
  | { what: 'escape' | 'block' | 'capture' | 'guard'; piece: PieceOn }
  | { what: 'check'; king: PieceOn }
  | { what: 'avoid_fork'; attempt: SanMove; target: PieceOn; safe: PieceOn }
  | { what: 'avoid_attack'; attempt: SanMove; target: PieceOn; safe: PieceOn }
  | { what: 'avoid_skewer'; attempt: SanMove; target: PieceOn; safe: PieceOn }
  | { what: 'diverges'; attempt: SanMove; answer: SanMove; stops: SanMove; target: PieceOn }
  | { what: 'answered'; attempt: SanMove; answer: SanMove }
  | { what: 'remove_mate'; attempt: SanMove; escape: SanMove };

const pieceAt = (pos: Chess, square: Square): PieceOn =>
  ({ square: makeSquare(square), role: pos.board.get(square)!.role });

const notation = (pos: Chess, move: NormalMove): SanMove =>
  ({ san: makeSan(pos, move), uci: makeUci(move) });

const legal = (pos: Chess, uci: string | undefined): NormalMove | undefined => {
  const move = uci && parseUci(uci);
  return move && 'from' in move && pos.isLegal(move) ? move : undefined;
};

const next = (pos: Chess, move: NormalMove): Chess => {
  const n = pos.clone();
  n.play(move);
  return n;
};

/** UCI encodes castling as king-to-rook in the engine. For en passant the
 * captured pawn and the responding piece occupy different squares. */
export function captureSquare(pos: Chess, move: NormalMove): Square | undefined {
  const target = pos.board.get(move.to);
  if (target) return target.color !== pos.turn ? move.to : undefined;
  if (pos.epSquare === move.to && pos.board.pawn.has(move.from))
    return (move.from & 56) + (move.to & 7);
  return undefined;
}

/** A concession both moves make cannot distinguish the mistake. The
 * opponent may be able to capture on the same square after either move,
 * but on different terms (for example, with a new recapture available). */
export function sameCapture(after: Chess, alternative: Chess, reply: NormalMove): boolean {
  const square = captureSquare(after, reply);
  return square !== undefined && alternative.isLegal(reply) &&
    captureSquare(alternative, reply) === square &&
    alternative.board.get(square)?.role === after.board.get(square)?.role &&
    seeCapture(alternative, reply) >= seeCapture(after, reply);
}

/** A contact check can be mate because the king cannot take the checker.
 * Even a pinned piece covers the king's destination (FIDE 3.1.3). */
function matingMove(finish: Chess): Problem | undefined {
  const king = finish.board.kingOf(finish.turn)!;
  const color = opposite(finish.turn);
  const checkers = finish.kingAttackers(king, color, finish.board.occupied);
  if (checkers.size() !== 1) return undefined;
  const checker = checkers.first()!;
  const adjacent = attacks({ role: 'king', color: finish.turn }, king, finish.board.occupied).has(checker);
  const guard = adjacent
    ? attackersTo(finish.board, checker, color, finish.board.occupied.without(king)).first()
    : undefined;
  return {
    what: 'mate', attacker: pieceAt(finish, checker),
    backRank: isBackRankMate(finish),
    support: guard === undefined ? undefined : pieceAt(finish, guard),
  };
}

interface LineEvidence {
  mateLine?: SanMove[];
  material?: Extract<Problem, { what: 'line' }>;
  skewer?: Extract<Problem, { what: 'skewer' }>;
}

interface Attack {
  pos: Chess;
  move: NormalMove;
  via: SanMove;
}

/** Require the win to be made by the uncovered slider or by the piece
 * that vacated its line with check, on its very next turn. */
function discovery(attack: Attack, take: NormalMove): Discovery | undefined {
  const { pos, move, via } = attack;
  const board = pos.board;
  const enemy = opposite(pos.turn);
  const king = board.kingOf(pos.turn)!;
  if (move.to === take.from) {
    for (const checker of pos.kingAttackers(king, enemy, board.occupied)) {
      if (between(checker, king).has(move.from))
        return { move: via, slider: pieceAt(pos, checker), target: pieceAt(pos, king) };
    }
  }
  if (board.get(take.to)?.color === pos.turn && between(take.from, take.to).has(move.from) &&
      attackersTo(board, take.to, enemy, board.occupied).has(take.from))
    return { move: via, slider: pieceAt(pos, take.from), target: pieceAt(pos, take.to) };
  return undefined;
}

/** Keep a capture ledger for the whole short variation, starting with the
 * player's move. Avoid naming a reward halfway through an exchange. A line
 * ending in a check or an available winning recapture is still unresolved. */
function replay(before: Chess, played: NormalMove, pv: string[]): LineEvidence {
  const pos = before.clone();
  const taken: Role[] = [];
  const given: Role[] = [];
  const moves: SanMove[] = [];
  let biggest: { via: SanMove; victim: PieceOn; discovered?: Discovery } | undefined;
  let previous: Attack | undefined;
  let skewer: LineEvidence['skewer'];
  let promoted = false;
  for (const [index, uci] of [makeUci(played), ...pv.slice(0, 10)].entries()) {
    const move = legal(pos, uci);
    if (!move) return {};
    const target = captureSquare(pos, move);
    const via = notation(pos, move);
    if (index) moves.push(via);
    if (target !== undefined) {
      const victim = pieceAt(pos, target);
      if (pos.turn === before.turn) given.push(victim.role);
      else {
        taken.push(victim.role);
        // Only name a skewer if the checking slider actually takes the
        // piece behind the fleeing king on its very next turn.
        if (!skewer && previous && previous.move.to === move.from && victim.role !== 'pawn') {
          const board = previous.pos.board;
          const king = board.kingOf(before.turn)!;
          if (between(move.from, target).has(king) && board.get(target)?.role === victim.role &&
              previous.pos.kingAttackers(king, pos.turn, board.occupied).has(move.from)) {
            skewer = { what: 'skewer', check: previous.via, flee: moves[index - 2], via, victim };
          }
        }
        if (!biggest || PIECE_VALUES[victim.role] > PIECE_VALUES[biggest.victim.role])
          biggest = { via, victim, discovered: previous && discovery(previous, move) };
      }
    }
    promoted ||= !!move.promotion;
    pos.play(move);
    if (pos.turn === before.turn) previous = { pos: pos.clone(), move, via };
    if (pos.isEnd()) return pos.isCheckmate() && pos.turn === before.turn ? { mateLine: moves } : {};
  }
  // Promotion changes material without a capture. Keep the capture-only
  // ledger out of prose in such positions, and explain promotions directly.
  if (!biggest || promoted || pos.isCheck()) return { skewer };
  const deficit = materialDiff(before.board, before.turn) - materialDiff(pos.board, before.turn);
  if (deficit < 1) return { skewer };
  if (pos.turn === before.turn) {
    for (const square of pos.board[opposite(pos.turn)]) {
      const gain = seeSquare(pos, square);
      if (gain >= deficit) return { skewer };
      // Don't report a net balance if the last capture can still be
      // profitably answered. A verified discovery describes only the moves.
      if (gain > 0 && square === previous?.move.to && !biggest.discovered) return { skewer };
    }
  }
  return { skewer, material: { what: 'line', ...biggest, taken, given } };
}

function captureProblem(
  before: Chess, played: NormalMove, after: Chess, reply: NormalMove, finish: Chess,
): Extract<Problem, { what: 'capture' }> | undefined {
  const target = captureSquare(after, reply);
  if (target === undefined || reply.promotion || finish.isEnd()) return undefined;
  // Include the value of what the played move picked up. In particular an
  // equal recapture is not leaving a piece en prise.
  if (materialDiff(before.board, before.turn) <= materialDiff(finish.board, before.turn) +
      seeSquare(finish, reply.to)) return undefined;
  const victim = pieceAt(after, target);
  const attacker = pieceAt(after, reply.from);
  if (cheapestLegalCapture(finish, reply.to)) {
    if (PIECE_VALUES[attacker.role] >= PIECE_VALUES[victim.role]) return undefined;
    return { what: 'capture', reason: 'outvalues', victim, attacker };
  }
  // Test the ACTUAL post-capture board: a newly opened diagonal or the
  // capturing move itself can create or dissolve a pin.
  for (const sq of attackersTo(finish.board, reply.to, before.turn, finish.board.occupied)) {
    const pin = pinRay(finish.board, sq);
    if (pin && !pin.has(reply.to))
      return { what: 'capture', reason: 'pinned', victim, attacker, defender: pieceAt(finish, sq) };
  }
  if (target !== played.to && before.board.get(target)?.color === before.turn &&
      !attackersTo(after.board, target, before.turn, after.board.occupied).has(played.to) &&
      attackersTo(before.board, target, before.turn, before.board.occupied).has(played.from) &&
      !pinRay(before.board, played.from)) {
    return { what: 'capture', reason: 'abandoned', victim, attacker, defender: pieceAt(before, played.from) };
  }
  return { what: 'capture', reason: 'unanswered', victim, attacker };
}

/** A forcing sacrifice on the pawn shield. Require two actual checks,
 * a pawn recapturing the more valuable piece, then a second attacker
 * removing that pawn on the same square. This does not assert forced mate. */
function sacrifice(after: Chess, reply: NormalMove, finish: Chess, pv: string[]): Problem | undefined {
  if (!finish.isCheck() || after.board.get(reply.to)?.role !== 'pawn' || reply.promotion ||
      !finish.board.get(reply.to) || finish.board.pawn.has(reply.to)) return undefined;
  const accept = legal(finish, pv[1]);
  if (!accept || accept.to !== reply.to || !finish.board.pawn.has(accept.from) || accept.promotion) return;
  const accepted = next(finish, accept);
  const check = legal(accepted, pv[2]);
  if (!check || check.to !== reply.to || !next(accepted, check).isCheck()) return;
  return {
    what: 'sacrifice', piece: pieceAt(finish, reply.to), accepts: notation(finish, accept),
    check: notation(accepted, check), victim: pieceAt(accepted, reply.to),
  };
}

/** Identify a new threat only if the attack by this exact piece would be
 * legal and profitable, the piece cannot just be taken, and the variation
 * confirms a reaction or the threat being carried out. */
function pressure(after: Chess, reply: NormalMove, finish: Chess, pv: string[]): Problem | undefined {
  const piece = finish.board.get(reply.to);
  if (!piece || piece.color !== after.turn || piece.role === 'king' || finish.isEnd()) return undefined;
  if (seeSquare(finish, reply.to) > 0) return undefined;
  const response = legal(finish, pv[1]);
  if (!response) return undefined;
  const later = next(finish, response);
  const follow = legal(later, pv[2]);
  const pin = pinsCreatedEx(after, reply).find(p =>
    p.pinner === reply.to && p.absolute &&
    (follow?.to === p.pinned || response.from === p.against));
  if (pin)
    return { what: 'pin', target: pieceAt(finish, pin.pinned), against: pieceAt(finish, pin.against) };
  const probe = finish.clone();
  probe.turn = piece.color;
  probe.epSquare = undefined;
  for (const to of attacks(piece, reply.to, finish.board.occupied).intersect(finish.board[finish.turn])) {
    const target = pieceAt(finish, to);
    if (target.role === 'king' || target.role === 'pawn') continue;
    if (response.from !== to && !(follow?.from === reply.to && follow.to === to)) continue;
    const take = { from: reply.to, to };
    if (!probe.isLegal(take) || seeCapture(probe, take) <= 0) continue;
    if (attacks(piece, reply.from, after.board.occupied).has(to)) continue;
    return { what: 'threat', attacker: pieceAt(finish, reply.to), target };
  }
  if (piece.role === 'pawn' && isPassedPawn(finish.board, piece.color, reply.to) &&
      (piece.color === 'white' ? reply.to >= 40 : reply.to < 24))
    return { what: 'passed', pawn: pieceAt(finish, reply.to) };
  return undefined;
}

/** Probe exactly the same tactic against the alternative position. The
 * opponent's move may disappear, cease to give check, or now be answered.
 * A different engine line alone never establishes any of these claims. */
function compareDefense(
  before: Chess, played: NormalMove, best: NormalMove, after: Chess, reply: NormalMove, finish: Chess,
  problem: Problem | undefined, ctx: AnnotateContext,
): Defense | undefined {
  const alt = next(before, best);
  if (alt.isEnd()) return undefined;
  const target = captureSquare(after, reply);
  if (best.to === reply.from && before.board.get(best.to)?.color === after.turn)
    return { what: 'capture', piece: pieceAt(before, reply.from) };
  if (!alt.isLegal(reply)) {
    if (alt.isCheck()) return { what: 'check', king: pieceAt(alt, alt.board.kingOf(alt.turn)!) };
    if (between(reply.from, reply.to).has(best.to) && alt.board.get(best.to)?.color === before.turn)
      return { what: 'block', piece: pieceAt(before, reply.from) };
  }
  // The move played may have *created* the victim by walking into a capture.
  // Moving some other piece instead is not an escape by that victim.
  if (target !== undefined && target === best.from && before.board.get(target)?.color === before.turn &&
      alt.board.get(best.to)?.color === before.turn && seeSquare(alt, best.to) === 0)
    return { what: 'escape', piece: pieceAt(before, best.from) };
  if (!alt.isLegal(reply)) return undefined;
  const answered = next(alt, reply);
  if (answered.isEnd()) return undefined;
  const attempt = notation(alt, reply);
  // Same check, same king, different placement of the piece behind it.
  // Verify the checked king is no longer between the slider and that piece.
  if (problem?.what === 'skewer' && problem.check.uci === attempt.uci && played.from === best.from &&
      !played.promotion && !best.promotion && problem.victim.square === makeSquare(played.to) &&
      answered.board.get(best.to)?.color === before.turn &&
      !between(reply.to, best.to).has(answered.board.kingOf(before.turn)!)) {
    return { what: 'avoid_skewer', attempt, target: problem.victim, safe: pieceAt(answered, best.to) };
  }
  // A shared capture with check can hide the real difference: the checker
  // also attacks a valuable piece, and the continuation actually takes it.
  const forker = finish.board.get(reply.to);
  if (played.from === best.from && !played.promotion && !best.promotion && finish.isCheck() &&
      forker?.color === after.turn && finish.board.get(played.to)?.color === before.turn &&
      answered.board.get(best.to)?.color === before.turn) {
    const attacked = attacks(forker, reply.to, finish.board.occupied);
    const response = legal(finish, ctx.replyPv?.[1]);
    if (response && attacked.has(finish.board.kingOf(before.turn)!) && attacked.has(played.to) &&
        !attacks(forker, reply.to, answered.board.occupied).has(best.to)) {
      const later = next(finish, response);
      const take = legal(later, ctx.replyPv?.[2]);
      if (take?.from === reply.to && take.to === played.to && response.from !== played.to &&
          seeCapture(later, take) > 0) {
        return {
          what: 'avoid_fork', attempt, target: pieceAt(finish, played.to), safe: pieceAt(answered, best.to),
        };
      }
    }
  }
  // The same move may still attack a second piece (e.g. ...Qg5 in the
  // Italian). Say precisely which target is no longer reached.
  if (played.from === best.from && !played.promotion && !best.promotion &&
      forker?.color === after.turn && !finish.isCheck() && !pinRay(finish.board, reply.to) &&
      !finish.board.pawn.has(played.to) &&
      finish.board.get(played.to)?.color === before.turn &&
      answered.board.get(best.to)?.color === before.turn &&
      attacks(forker, reply.to, finish.board.occupied).has(played.to) &&
      !attacks(forker, reply.to, answered.board.occupied).has(best.to)) {
    return { what: 'avoid_attack', attempt, target: pieceAt(finish, played.to), safe: pieceAt(answered, best.to) };
  }
  const tested = ctx.defenseLine?.pvUci;
  const primary = ctx.lines[0]?.pvUci;
  const sameReply = (line: string[] | undefined): NormalMove | undefined =>
    line?.[0] === makeUci(best) && line[1] === attempt.uci ? legal(answered, line[2]) : undefined;
  const probed = sameReply(tested);
  const defense = probed ?? sameReply(primary);
  // A reply that is still possible on both boards may lose its follow-up.
  // Use an actual line for the defense and test the next capture on BOTH
  // boards. Never infer prevention from a different engine recommendation.
  const response = legal(finish, ctx.replyPv?.[1]);
  if (defense && response) {
    const later = next(finish, response);
    const answeredLater = next(answered, defense);
    const take = legal(later, ctx.replyPv?.[2]);
    const target = take && captureSquare(later, take);
    if (take && target !== undefined && seeCapture(later, take) > 0 &&
        answeredLater.board.get(target)?.color === before.turn &&
        answeredLater.board.get(target)?.role === later.board.get(target)?.role &&
        answeredLater.board.get(take.from)?.color === later.turn &&
        answeredLater.board.get(take.from)?.role === later.board.get(take.from)?.role &&
        !answeredLater.isEnd() && !answeredLater.isLegal(take)) {
      return {
        what: 'diverges', attempt, answer: notation(answered, defense),
        stops: notation(later, take), target: pieceAt(later, target),
      };
    }
  }
  const canTake = defense?.to === reply.to ? defense : cheapestLegalCapture(answered, reply.to);
  if (canTake && answered.board.get(reply.to)?.color === after.turn &&
      (!cheapestLegalCapture(finish, reply.to) || finish.isCheckmate() || finish.isCheck() && !answered.isCheck()) &&
      seeCapture(answered, canTake) >= 0) {
    const recovered = next(answered, canTake);
    const recovery = materialDiff(recovered.board, before.turn) - seeSquare(recovered, canTake.to);
    if (finish.isCheckmate() || recovery >= materialDiff(before.board, before.turn))
      return {
        what: 'recapture', attempt, recapture: notation(answered, canTake),
        piece: pieceAt(answered, canTake.from),
      };
  }
  if (finish.isCheckmate() && answered.isCheck()) {
    if (defense) return { what: 'remove_mate', attempt, escape: notation(answered, defense) };
    for (const [from, dests] of answered.allDests()) {
      for (const to of dests) {
        const move = { from, to };
        if (answered.isLegal(move)) return { what: 'remove_mate', attempt, escape: notation(answered, move) };
      }
    }
  }
  if (problem?.what === 'threat') {
    const square = Array.from(answered.board[before.turn]).find(s => makeSquare(s) === problem.target.square);
    if (square !== undefined && answered.board.get(square)?.role === problem.target.role &&
        attackersTo(answered.board, square, before.turn, answered.board.occupied).has(best.to) &&
        !pinRay(answered.board, best.to)) {
      const probe = answered.clone();
      probe.turn = after.turn;
      probe.epSquare = undefined;
      const take = { from: reply.to, to: square };
      if (probe.isLegal(take) && seeCapture(probe, take) <= 0)
        return { what: 'guard', piece: problem.target };
    }
  }
  // A familiar answer is not a new defense just because the engine
  // preferred a different reply in the other line (e.g. ...cxb5 in the
  // Opera Game). Do not suggest a capture that works on both boards.
  if (probed && (!response || makeUci(response) !== makeUci(probed)) &&
      !(finish.isLegal(probed) && sameCapture(answered, finish, probed)))
    return { what: 'answered', attempt, answer: notation(answered, probed) };
  return undefined;
}

/** All branch evidence is bounded by the supplied search, with no additional
 * engine calls. Never claim the same capture is a distinguishing loss if
 * the alternative allows it on the same terms. */
export function compareBranches(
  before: Chess, played: NormalMove, best: NormalMove, ctx: AnnotateContext,
): Contrast | undefined {
  const pv = ctx.replyPv;
  if (!pv?.length || !before.isLegal(played) || !before.isLegal(best) || makeUci(played) === makeUci(best))
    return undefined;
  const after = next(before, played);
  if (after.isEnd()) return undefined;
  const reply = legal(after, pv[0]);
  if (!reply) return undefined;
  const finish = next(after, reply);
  const evidence = replay(before, played, pv);
  const immediate = captureProblem(before, played, after, reply, finish);
  let problem: Problem | undefined;
  if (finish.isEnd() && !finish.isCheckmate()) return undefined;
  if (finish.isCheckmate()) problem = matingMove(finish);
  else if (!evidence.mateLine) {
    if (reply.promotion) problem = { what: 'promotion', role: reply.promotion };
    else if (evidence.skewer) problem = evidence.skewer;
    else if (immediate && captureSquare(before, played) === undefined && !played.promotion &&
             (!evidence.material || evidence.material.taken.length === 1)) problem = immediate;
    else problem = evidence.material ?? sacrifice(after, reply, finish, pv) ?? pressure(after, reply, finish, pv);
  }
  const defense = compareDefense(before, played, best, after, reply, finish, problem, ctx);
  if (defense?.what === 'avoid_fork') {
    // The largest capture anywhere in a long line need not be the forked
    // piece. Never attach an unrelated capture to this particular tactic.
    problem = evidence.material?.via.uci === pv[2] ? evidence.material : undefined;
  }
  if ((problem?.what === 'capture' ||
      problem?.what === 'line' && problem.taken.length === 1 && problem.via.uci === pv[0]) &&
      sameCapture(after, next(before, best), reply)) problem = undefined;
  if (!problem && !defense && !evidence.mateLine) return undefined;
  return {
    kind: 'contrast', best: notation(before, best), reply: notation(after, reply),
    problem, defense,
    mateLine: evidence.mateLine && evidence.mateLine.length > 1 ? evidence.mateLine : undefined,
  };
}
