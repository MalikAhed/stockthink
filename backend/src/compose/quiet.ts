/** Local changes a learner can check on the board, with short examples
 * from the played line. A quiet move can have several useful effects, so
 * describe the one we can demonstrate without guessing the player's plan. */
import { attacks, between, kingAttacks, pawnAttacks } from 'chessops/attacks';
import { castlingSide, type Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import type { Color, Square } from 'chessops/types';
import { makeSquare as sq, squareFile, squareRank } from 'chessops/util';
import type { MoveReport } from '../analysis/report';
import { attackersTo, PIECE_VALUES } from '../concepts/board';
import { isPassedPawn } from '../concepts/positional';
import { effectiveDefenders, pinRay, seeCapture } from '../concepts/primitives';
import { position, replay, type Step } from './evidence';

const center = [27, 28, 35, 36]; // d4, e4, d5, e5
const home = (color: Color) => color === 'white' ? 0 : 7;
const side = (color: Color) => color === 'white' ? 'White' : 'Black';
const notation = (step: Step) => makeSan(step.before, step.move);

// A turn swap is only used to inspect mobility on a fixed, non-check
// position. Actual continuations are always replayed in turn order.
function mobility(step: Step): Chess {
  const pos = step.after.clone();
  pos.turn = step.piece.color;
  pos.epSquare = undefined;
  return pos;
}

function reach(step: Step) {
  const { after, move, piece } = step;
  const targets = attacks(piece, move.to, after.board.occupied);
  const pin = pinRay(after.board, move.to);
  return pin ? targets.intersect(pin) : targets;
}

function newSupport(step: Step, target: Square): boolean {
  const { before, move, piece } = step;
  return reach(step).has(target) && !attacks(piece, move.from, before.board.occupied).has(target);
}

/** The specific defender has to be able to recapture after the capture.
 * Counting geometric attacks can credit a pinned or overloaded piece. */
function recapture(step: Step, target: Square): string | undefined {
  const { after, move } = step;
  const victim = after.board.get(target);
  if (!victim || victim.color !== step.piece.color || victim.role === 'king') return;
  for (const from of attackersTo(after.board, target, after.turn, after.board.occupied)) {
    const take = { from, to: target };
    if (!after.isLegal(take)) continue;
    const next = after.clone();
    next.play(take);
    const back = { from: move.to, to: target };
    if (!next.isLegal(back) || seeCapture(next, back) < PIECE_VALUES[victim.role]) continue;
    return `If ${side(after.turn)} plays ${makeSan(after, take)}, ${side(next.turn)} can reply with ${makeSan(next, back)}.`;
  }
}

function pawnLesson(step: Step): string | undefined {
  const { after, move, piece } = step;
  const { from, to } = move;
  const board = after.board;
  const san = notation(step);
  const king = board.kingOf(piece.color)!;
  if (piece.role === 'king') {
    for (const pawn of board.pieces(piece.color, 'pawn')) {
      if (!isPassedPawn(board, piece.color, pawn)) continue;
      if (newSupport(step, pawn))
        return `${san} brings the king close enough to protect the passed pawn on ${sq(pawn)}.`;
      const forward = pawn + (piece.color === 'white' ? 8 : -8);
      if (newSupport(step, forward) && !board.occupied.has(forward))
        return `${san} puts ${sq(forward)} under the king’s protection, supporting the passed pawn on ${sq(pawn)}.`;
    }
  }
  if (piece.role !== 'pawn') return;
  const distance = Math.abs(home(after.turn) - squareRank(to));
  if (distance <= 4 && isPassedPawn(board, piece.color, to)) {
    const promotion = 8 * home(after.turn) + squareFile(to);
    const blockers = between(to, promotion).with(promotion).intersect(board.occupied);
    const blocker = piece.color === 'white' ? blockers.first() : blockers.last();
    if (blocker !== undefined)
      return `${san} advances the passed pawn. The ${board.get(blocker)!.role} on ${sq(blocker)} still blocks its path to promotion.`;
    const guarded = effectiveDefenders(board, to).find(d => d === king);
    const support = guarded !== undefined ? ` The king on ${sq(king)} guards it.` : '';
    return `${san} puts the passed pawn ${distance === 1 ? 'one square' : `${distance} squares`} from promotion on ${sq(promotion)}.${support}`;
  }
  if (squareRank(king) === home(piece.color) && (squareFile(king) <= 2 || squareFile(king) >= 6)
      && kingAttacks(king).has(from) && Math.abs(to - from) === 8
      && mobility(step).isLegal({ from: king, to: from })) {
    return `${san} gives the king on ${sq(king)} an escape square on ${sq(from)}.`;
  }
  if (reach(step).isEmpty()) return;
  const ahead = to + (piece.color === 'white' ? 8 : -8);
  const controlled = [...reach(step)].map(sq).join(' and ');
  if (board.pieces(after.turn, 'pawn').has(ahead))
    return `${san} blocks the pawn on ${sq(ahead)} and controls ${controlled}.`;
  if (squareFile(to) === 0 || squareFile(to) === 7) {
    const rook = effectiveDefenders(board, to).find(from =>
      board.rook.has(from) && squareFile(from) === squareFile(to));
    if (rook !== undefined)
      return `${san} controls ${controlled} while the rook on ${sq(rook)} guards the pawn.`;
  }
}

/** Use the next two legal plies to distinguish an actual route or pawn
 * challenge from merely pointing a piece at an empty square. */
function continuation(step: Step, reply: Step, next?: Step): string | undefined {
  const { move, piece } = step;
  const san = notation(step);
  const response = notation(reply);
  const target = reply.move.to;
  if (target === move.to) return;
  if (reach(step).has(reply.move.from) && reply.piece.role !== 'pawn'
      && !attacks(piece, move.from, step.before.board.occupied).has(reply.move.from)
      && !castlingSide(reply.before, reply.move) && !reach({ ...step, after: reply.after }).has(target)) {
    return `${san} attacks the ${reply.piece.role} on ${sq(reply.move.from)}. In this line, ${response} moves it out of the way.`;
  }
  if (!next || next.piece.color !== piece.color) return;
  const following = notation(next);
  const { from, to } = next.move;
  if (castlingSide(next.before, next.move) && !step.before.isLegal(next.move)
      && mobility(step).isLegal(next.move))
    return `${san} clears ${sq(move.from)} for castling. After ${response}, ${side(piece.color)} can play ${following}.`;
  if (from !== move.to && !step.before.isLegal(next.move)
      && (move.from === to || between(from, to).has(move.from))
      && mobility(step).isLegal(next.move))
    return `${san} clears ${sq(move.from)} for the ${next.piece.role} on ${sq(from)}. After ${response}, it can play ${following}.`;
  if (next.piece.role === 'pawn' && from !== move.to && !next.before.board.occupied.has(to)
      && newSupport(step, to) && effectiveDefenders(next.after.board, to).includes(move.to)) {
    const victim = pawnAttacks(piece.color, to).intersect(next.after.board.pieces(reply.piece.color, 'pawn')).first();
    if (victim !== undefined && reach(next).has(victim)) {
      const answer = recapture({ ...step, after: next.after }, to);
      if (answer) return `${san} supports the pawn advance to ${sq(to)}. After ${response}, ${following} challenges the pawn on ${sq(victim)}. ${answer}`;
    }
  }
  if (from === move.to && !next.before.board.occupied.has(to) && next.piece.role !== 'pawn'
      && !next.after.isCheck() && !step.before.isLegal({ from: move.from, to })) {
    const victim = reach(next).intersect(next.after.board[reply.piece.color]).first();
    if (victim !== undefined)
      return `${san} gives the ${piece.role} a route to ${sq(to)}. After ${response}, ${following} attacks the ${next.after.board.get(victim)!.role} on ${sq(victim)}.`;
  }
}

function development(step: Step): string | undefined {
  const { before, after, move, piece } = step;
  const san = notation(step);
  const free = mobility(step);
  const controls = reach(step);
  const squares = center.filter(to => controls.has(to) && !after.board.occupied.has(to)).map(sq);
  const target = [...controls.intersect(after.board[after.turn])]
    .sort((a, b) => PIECE_VALUES[after.board.get(b)!.role] - PIECE_VALUES[after.board.get(a)!.role])[0];
  const effects: string[] = [];
  if (target !== undefined)
    effects.push(`attacks the ${after.board.get(target)!.role} on ${sq(target)}`);
  if (piece.role === 'bishop' || piece.role === 'knight') {
    const king = after.board.kingOf(piece.color)!;
    for (const rook of after.board.pieces(piece.color, 'rook')) {
      if (between(king, rook).has(move.from) && free.isLegal({ from: king, to: rook }))
        effects.push(`clears ${sq(move.from)} for ${rook > king ? 'kingside' : 'queenside'} castling`);
    }
    if (!effects.length && squareRank(move.from) === home(piece.color))
      effects.push(`develops the ${piece.role}`);
  }
  if (piece.role === 'pawn') {
    for (const from of after.board.pieces(piece.color, 'bishop')) {
      const opened = free.dests(from).diff(before.dests(from)).diff(after.board.occupied);
      if (!opened.has(move.from)) continue;
      const far = [...opened].find(to => Math.abs(squareRank(to) - squareRank(from)) >= 2) ?? move.from;
      effects.push(`opens the ${sq(from)} bishop’s diagonal to ${sq(far)}`);
      break;
    }
  }
  if (squares.length) {
    const list = squares.length > 2 ? squares.slice(0, -1).join(', ') + ' and ' + squares.at(-1) : squares.join(' and ');
    effects.push(`controls ${list}`);
  }
  if (effects.length >= 2 || effects[0]?.includes('castling') || effects[0]?.includes('diagonal'))
    return `${san} ${effects.slice(0, 2).join(' and ')}.`;
}

/** Only contrast quiet alternatives if the opponent's very same move can
 * be punished on one board but not the other. Never infer a forced win. */
function counterplay(step: Step, reply: Step, best: Step): string | undefined {
  if (best.after.isCheck() || reply.after.isCheck() || castlingSide(reply.before, reply.move)) return;
  const { from, to } = reply.move;
  if (step.after.board.occupied.has(to) || best.after.board.occupied.has(to)
      || !best.after.isLegal(reply.move)) return;
  const test = best.after.clone();
  test.play(reply.move);
  const answer = { from: best.move.to, to };
  if (!test.isLegal(answer) || seeCapture(test, answer) <= 0) return;
  for (const square of attackersTo(reply.after.board, to, step.piece.color, reply.after.board.occupied)) {
    const capture = { from: square, to };
    if (reply.after.isLegal(capture) && seeCapture(reply.after, capture) > 0) return;
  }
  return `${notation(step)} lets the ${reply.piece.role} come from ${sq(from)} to ${sq(to)}. After ${notation(best)}, ${makeSan(best.after, reply.move)} allows ${makeSan(test, answer)}.`;
}

export function quietLesson(m: MoveReport): string | undefined {
  const step = replay(position(m.fenBefore), m.uci);
  if (!step || step.piece.color !== m.color || step.after.isCheck() || step.after.isEnd()
      || makeFen(step.after.toSetup()) !== m.fenAfter || notation(step) !== m.san
      || step.move.promotion || step.before.board.occupied.has(step.move.to)
      || (step.piece.role === 'pawn' && step.before.epSquare === step.move.to)
      || castlingSide(step.before, step.move)) return;
  const reply = replay(step.after, m.replyLine?.uciPv[0]);
  if (reply && notation(reply) !== m.replyLine?.sanPv[0]) return;
  if (['inaccuracy', 'mistake', 'blunder', 'miss'].includes(m.classification)) {
    const best = replay(step.before, m.bestUci ?? undefined);
    return reply && best ? counterplay(step, reply, best) : undefined;
  }
  const pawn = pawnLesson(step);
  if (pawn) return pawn;
  const guarded = reach(step).intersect(step.after.board[m.color]);
  for (const to of guarded) {
    if (!newSupport(step, to)) continue;
    const answer = recapture(step, to);
    if (answer) return `${notation(step)} protects the ${step.after.board.get(to)!.role} on ${sq(to)}. ${answer}`;
  }
  const next = reply && replay(reply.after, m.replyLine?.uciPv[1]);
  if (next && notation(next) !== m.replyLine?.sanPv[1]) return;
  return (reply && continuation(step, reply, next)) ?? development(step);
}

/** Quiet endings often hinge on which pawn a bishop can reach, or which
 * entry square the king can deny. Report a concrete change, never a verdict
 * based on the color of a square or on a single cooperative line. */
export function quietPlan(m: MoveReport): string | undefined {
  const step = replay(position(m.fenBefore), m.uci);
  if (!step || step.piece.color !== m.color || notation(step) !== m.san ||
      makeFen(step.after.toSetup()) !== m.fenAfter || step.after.isEnd() ||
      step.after.isCheck() || m.drawReason || m.claimableDraw ||
      m.san.includes('x') || castlingSide(step.before, step.move)) return;
  const { piece, before, after, move } = step;
  const { from, to } = move;
  const board = after.board;
  if (board.queen.nonEmpty()) return;
  const enemyKing = board.kingOf(after.turn)!;
  const king = board.kingOf(piece.color)!;
  if (piece.role === 'king' && before.isCheck()) {
    const checker = before.ctx().checkers.singleSquare();
    if (checker !== undefined) {
      const name = before.board.get(checker)!.role;
      if (kingAttacks(from).has(checker)) {
        const defenders = attackersTo(before.board, checker, after.turn, before.board.occupied.without(from).without(checker));
        const guard = defenders.first();
        if (guard !== undefined)
          return `The king can’t take the checking ${name} on ${sq(checker)}. The ${before.board.get(guard)!.role} on ${sq(guard)} protects it.`;
      }
      const choices = [...before.dests(from)].map(sq);
      if (choices.length === 1) return `Only ${sq(to)} is open to the king under check from the ${name} on ${sq(checker)}.`;
      if (choices.length === 2)
        return `The ${name} on ${sq(checker)} checks the king on ${sq(from)}. The king has two legal destinations, ${choices.join(' and ')}.`;
    }
  }
  if (piece.role === 'pawn' || piece.role === 'king' || piece.role === 'bishop') {
    // An entry must be physically adjacent to the enemy king, unoccupied
    // and denied solely by this piece. Never treat a pin as a king escape.
    for (const entry of kingAttacks(enemyKing).intersect(reach(step)).diff(board.occupied)) {
      if (!newSupport(step, entry) || attackersTo(board, entry, piece.color, board.occupied.without(enemyKing)).size() !== 1) continue;
      const target = kingAttacks(entry).intersect(board.pieces(piece.color, 'pawn'))
        .diff(kingAttacks(enemyKing)).first();
      if (target !== undefined)
        return `${m.san} keeps the king on ${sq(enemyKing)} out of ${sq(entry)}, where it would attack the pawn on ${sq(target)}.`;
    }
  }
  if (piece.role === 'pawn' && board.rook.isEmpty() && board.knight.isEmpty() && board.bishop.nonEmpty()) {
    const onLight = (s: Square) => (squareFile(s) + squareRank(s)) % 2;
    const bishop = board.pieces(after.turn, 'bishop').singleSquare();
    if (bishop !== undefined && onLight(from) === onLight(bishop) && onLight(to) !== onLight(bishop)) {
      const shade = onLight(to) ? 'light' : 'dark';
      return `${m.san} puts this pawn on a ${shade} square. The bishop on ${sq(bishop)} can’t capture it while it stays on ${sq(to)}.`;
    }
    const own = board.pieces(piece.color, 'bishop').singleSquare();
    if (own !== undefined && onLight(from) === onLight(own) && onLight(to) !== onLight(own)) {
      const newlyOpen = attacks(board.get(own)!, own, board.occupied)
        .diff(attacks(board.get(own)!, own, before.board.occupied)).diff(board.occupied);
      const far = [...newlyOpen].sort((a, b) => Math.abs(b - own) - Math.abs(a - own))[0];
      if (far !== undefined && mobility(step).isLegal({ from: own, to: far }))
        return `${m.san} clears ${sq(from)}. The bishop on ${sq(own)} now has an open diagonal to ${sq(far)}.`;
    }
  }
  if (!m.wasBest || !m.replyLine || m.classification === 'forced') return;
  // Follow the exact piece through at most four plies of the visible line.
  let pos = after, square = to;
  const route = [m.san];
  for (let i = 0; i < 4; i++) {
    const next = replay(pos, m.replyLine.uciPv[i]);
    if (!next || notation(next) !== m.replyLine.sanPv[i] || next.after.isEnd() ||
        next.move.to === square || castlingSide(pos, next.move)) return;
    pos = next.after;
    route.push(notation(next));
    if (next.move.from !== square) continue;
    square = next.move.to;
    if (piece.role === 'king') {
      const pawn = kingAttacks(square).intersect(pos.board.pieces(pos.turn, 'pawn'))
        .diff(kingAttacks(king)).first();
      if (pawn !== undefined)
        return `In the line ${route.join(' ')}, the king reaches ${sq(square)} and attacks the pawn on ${sq(pawn)}.`;
    }
    if (piece.role === 'rook' && squareFile(square) !== squareFile(to) && pos.isCheck() && reach(next).has(pos.board.kingOf(pos.turn)!))
      return `In the line ${route.join(' ')}, the rook switches to the ${sq(square)[0]}-file with check.`;
  }
}
