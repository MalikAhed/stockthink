/**
 * Small, replayable observations for quiet positions and mating patterns.
 * A change in control is descriptive evidence, not a claim about a forced win.
 */
import { Chess } from 'chessops/chess';
import { attacks, between, kingAttacks, knightAttacks } from 'chessops/attacks';
import { parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { makeSquare, makeUci, opposite, parseSquare, parseUci, squareFile, squareRank } from 'chessops/util';
import type { NormalMove, Piece } from 'chessops/types';
import { attackersTo, PIECE_VALUES } from '../concepts/board';
import { pinRay, seeCapture } from '../concepts/primitives';
import type { Problem } from '../concepts/contrast';
import type { SanMove } from '../concepts/facts';
import type { MoveReport } from '../analysis/report';

export function position(fen: string): Chess | undefined {
  const setup = parseFen(fen);
  if (setup.isErr) return;
  const position = Chess.fromSetup(setup.unwrap());
  if (position.isOk) return position.unwrap();
}

export interface Step {
  before: Chess;
  after: Chess;
  move: NormalMove;
  piece: Piece;
}

export function replay(before: Chess | undefined, uci: string | undefined): Step | undefined {
  const move = uci && parseUci(uci);
  if (!before || !move || !('from' in move) || before.isEnd() || !before.isLegal(move)) return;
  const piece = before.board.get(move.from);
  if (!piece) return;
  const after = before.clone();
  after.play(move);
  return { before, after, move, piece };
}

/** The board is already checkmate. Name the support or the escape constraint. */
export function mateDetail(pos: Chess): string | undefined {
  if (!pos.isCheckmate()) return;
  const board = pos.board;
  const king = board.kingOf(pos.turn)!;
  const enemy = opposite(pos.turn);
  const checkers = attackersTo(board, king, enemy, board.occupied);
  const sq = checkers.singleSquare();
  if (sq === undefined) return 'Both checks must be answered at once, and the king has no escape.';
  const role = board.get(sq)!.role;
  const target = makeSquare(sq);
  if (kingAttacks(king).has(sq)) {
    // Re-evaluate the checking square *after* removing the king from its
    // original square. Its departure can reveal a supporting slider.
    const defender = attackersTo(board, sq, enemy, board.occupied.without(king)).first();
    if (defender !== undefined) {
      const protector = board.get(defender)!.role;
      return `The ${protector} on ${makeSquare(defender)} protects ${target}, so the king cannot take the ${role}.`;
    }
  }
  const exits = kingAttacks(king).diff(board[pos.turn]);
  if (role === 'knight' && exits.isEmpty())
    return 'The king is boxed in by its own pieces, and a knight check cannot be blocked.';
  if (role === 'knight') return 'The knight check cannot be blocked, and the king has no escape.';
  if (role === 'rook' || role === 'queen') {
    const home = pos.turn === 'white' ? 0 : 7;
    if (squareRank(king) === home && squareRank(sq) === home)
      return 'The king is trapped on the back rank with no way to block the check or take the attacker.';
  }
  const line = squareFile(sq) === squareFile(king) ? 'file'
    : squareRank(sq) === squareRank(king) ? 'rank' : 'diagonal';
  if (between(sq, king).nonEmpty())
    return `No piece can block the ${target}–${makeSquare(king)} ${line}, and the king cannot escape.`;
  return 'The checking piece cannot be captured, and the king has no safe square.';
}

export function finalMate(m: MoveReport): string | undefined {
  const pos = position(m.fenAfter);
  if (pos) return mateDetail(pos);
}

/** A line can illustrate a mating finish. Never infer that all replies lose
 * from the presence of a mate in a single variation. */
export function matingReply(m: MoveReport): string | undefined {
  const line = m.replyLine;
  if (!line) return;
  const last = line.sanPv.findIndex(san => san.endsWith('#'));
  if (last < 0 || last % 2 || last > 6) return;
  let pos = position(m.fenAfter);
  for (const uci of line.uciPv.slice(0, last + 1)) pos = replay(pos, uci)?.after;
  if (!pos?.isCheckmate()) return;
  if (last === 0) return mateDetail(pos);
  if (last === 2) return `If ${line.sanPv[1]} follows, ${line.sanPv[2]} is checkmate.`;
  return `In this line, ${line.sanPv[last]} delivers checkmate.`;
}

const center = [27, 28, 35, 36]; // d4, e4, d5, e5

function targets(step: Step): string[] {
  const { after, move } = step;
  const piece = after.board.get(move.to);
  if (!piece || piece.color === after.turn || piece.role === 'king') return [];
  const controlled = attacks(piece, move.to, after.board.occupied);
  return [...controlled.intersect(after.board[after.turn])]
    .filter(to => after.board.get(to)?.role !== 'king')
    .sort((a, b) => PIECE_VALUES[after.board.get(b)!.role] - PIECE_VALUES[after.board.get(a)!.role])
    .map(to => `the ${after.board.get(to)!.role} on ${makeSquare(to)}`);
}

function pieceFreedom(step: Step): string | undefined {
  const { before, after, move, piece } = step;
  if (piece.role !== 'pawn') return;
  for (const from of before.board[piece.color]) {
    const behind = before.board.get(from)!;
    if (behind.role !== 'bishop' && behind.role !== 'queen') continue;
    const reach = attacks(behind, from, after.board.occupied);
    const opened = reach.diff(attacks(behind, from, before.board.occupied))
      .diff(after.board[piece.color]);
    if (opened.size() >= 2 && reach.has(move.from))
      return `opens a line for the ${behind.role} on ${makeSquare(from)}`;
  }
  return;
}

function purpose(step: Step, san: string): string | undefined {
  const { after, before, move, piece } = step;
  const sq = makeSquare(move.to);
  if (after.isCheckmate()) return `${san} gives immediate checkmate.`;
  if (san.startsWith('O-O')) return `${san} castles and brings the rook to the ${san.startsWith('O-O-O') ? 'd' : 'f'}-file.`;
  if (move.promotion) return `${san} promotes the pawn to a ${move.promotion}.`;
  const victim = before.board.get(move.to);
  const check = after.isCheck();
  const capture = victim && victim.color !== piece.color;
  const [first] = targets(step);
  if (capture) return `${san} takes the ${victim.role} on ${sq}${check ? ' with check' : ''}.`;
  if (check) return `${san} gives check, so the ${piece.color === 'white' ? 'black' : 'white'} king must be defended first.`;
  if (first) return `${san} attacks ${first}.`;
  const control = attacks(piece, move.to, after.board.occupied);
  const contested = center.filter(to => control.has(to)).map(makeSquare);
  const opens = pieceFreedom(step);
  const develops = (piece.role === 'bishop' || piece.role === 'knight')
    && squareRank(move.from) === (piece.color === 'white' ? 0 : 7);
  const idea = opens ?? (develops ? `develops the ${piece.role}` : undefined);
  const action = contested.length ? `controls ${contested.join(' and ')}` : undefined;
  const why = [idea, action].filter(Boolean).join(' and ');
  if (why) return `${san} ${why}.`;
  return;
}

/** Identify a pawn move that has actually exposed a diagonal to its own
 * king. The changed ray must be open before naming its endpoint. */
function exposedKing({ before, after, move, piece }: Step): string | undefined {
  if (piece.role !== 'pawn') return;
  const king = before.board.kingOf(piece.color);
  if (king === undefined || Math.abs(squareFile(king) - squareFile(move.from)) !== 1
    || Math.abs(squareRank(king) - squareRank(move.from)) !== 1) return;
  const dx = move.from - king;
  let last = move.from;
  while (last + dx >= 0 && last + dx < 64 && Math.abs(squareFile(last + dx) - squareFile(last)) === 1
      && !after.board.occupied.has(last + dx)) last += dx;
  if (last === move.from) return;
  return `opens the ${makeSquare(king)}–${makeSquare(last)} diagonal to the king`;
}

/** Return a board change that can be checked on the first step of a branch.
 * Never use a central-square count alone to explain a large tactical loss. */
export function compareBoards(m: MoveReport, problem?: Problem): { reason?: string; alternative?: string; defense?: string } {
  const before = position(m.fenBefore);
  const played = replay(before, m.uci);
  if (!played || !m.bestUci || !m.bestSan) return {};
  const reply = replay(played.after, m.replyLine?.uciPv[0]);
  const response = m.replyLine?.sanPv[0];
  const best = replay(before, m.bestUci);
  if (!best) return {};
  if (reply && problem?.what === 'line' && problem.discovered && problem.discovered.move.uci === m.replyLine?.uciPv[0]
      && !best.after.isLegal(reply.move)) {
    // The same discovered attack is impossible if the original slider,
    // victim and blockers are still in place after the alternative.
    const { slider, target } = problem.discovered;
    const from = parseSquare(slider.square);
    const to = parseSquare(target.square);
    const board = best.after.board;
    if (from !== undefined && to !== undefined &&
        board.get(from)?.role === slider.role && board.get(from)?.color !== m.color &&
        board.get(to)?.role === target.role && board.get(to)?.color === m.color) {
      const blocks = [...between(from, to).intersect(board.occupied)];
      if (blocks.length) {
        const pieces = blocks.map(sq => `the ${board.get(sq)!.role} on ${makeSquare(sq)}`).join(' and ');
        return { defense: `After ${m.bestSan}, ${pieces} still block${blocks.length === 1 ? 's' : ''} the ${slider.role}’s path to ${target.square}.` };
      }
    }
  }
  const alternative = purpose(best, m.bestSan);
  const exposed = exposedKing(played);
  if (exposed) return { reason: `${m.san} ${exposed}.`, alternative };
  if (!reply || !response) return { alternative };
  const capture = reply.before.board.get(reply.move.to);
  const responseTo = replay(reply.after, m.replyLine?.uciPv[1]);
  if (capture && capture.color === m.color && responseTo?.move.to === reply.move.to) {
    const exchange = capture.role === reply.piece.role
      ? `the ${capture.role}s are exchanged on ${makeSquare(reply.move.to)}`
      : `${m.replyLine!.sanPv[1]} trades the ${capture.role} for the ${reply.piece.role}`;
    return { reason: `After ${response}, ${exchange}.`, alternative };
  }
  const target = targets(reply)[0];
  if (target || reply.after.isCheck() || capture?.color === m.color)
    return { reason: purpose(reply, response), alternative };
  // Describe a quiet alternative as an observation rather than pretending
  // that a positional heuristic proves the exact reason for the verdict.
  return { alternative };
}

export function playedPurpose(m: MoveReport): string | undefined {
  const step = replay(position(m.fenBefore), m.uci);
  if (step) return purpose(step, m.san);
}

/** A shallow PV can stop on the king's capture, one move before a royal
 * fork. Only add a legal example when the knight gives double check and
 * attacks the queen. No evaluation or claim of forced loss is inferred. */
export function doubleCheckExample(m: MoveReport): {
  move: SanMove; reason: string; alternative?: string;
} | undefined {
  const line = m.replyLine;
  if (!line || line.uciPv.length > 6 || line.uciPv.length % 2 ||
      !line.sanPv.at(-1)?.startsWith('K') || !line.sanPv.at(-2)?.endsWith('+')) return;
  let pos = position(m.fenAfter);
  const best = replay(position(m.fenBefore), m.bestUci ?? undefined);
  let alt = best?.after;
  for (const uci of line.uciPv.slice(0, -1)) {
    pos = replay(pos, uci)?.after;
    alt = replay(alt, uci)?.after;
  }
  const last = replay(pos, line.uciPv.at(-1));
  if (!last || last.after.isEnd()) return;
  const board = last.after.board;
  const queens = board.queen.intersect(board[m.color]);
  if (queens.isEmpty()) return;
  for (const from of board.knight.intersect(board[last.after.turn])) {
    for (const to of last.after.dests(from).intersect(knightAttacks(last.move.to))) {
      const target = knightAttacks(to).intersect(queens).first();
      if (target === undefined) continue;
      const move = { from, to };
      const result = last.after.clone();
      result.play(move);
      if (result.isEnd() || result.ctx().checkers.size() !== 2) continue;
      const san = makeSan(last.after, move);
      let alternative: string | undefined;
      if (alt && best && m.bestSan && alt.board.get(last.move.to)?.color === opposite(m.color)) {
        const capture = { from: best.move.to, to: last.move.to };
        if (alt.isLegal(capture) && seeCapture(alt, capture) >= 0)
          alternative = `With ${m.bestSan}, ${line.sanPv.at(-2)} can be answered by ${makeSan(alt, capture)} instead of ${line.sanPv.at(-1)}.`;
      }
      return {
        move: { san, uci: makeUci(move) },
        reason: `In the line after ${line.sanPv[0]}, ${line.sanPv.at(-1)} permits ${san}. The knight attacks the queen on ${makeSquare(target)} with double check.`,
        alternative,
      };
    }
  }
}

/** If the first answer is shared, it cannot explain the difference. Find
 * the first later check that can be met differently, or the first sliding
 * attack that the alternative actually blocks. Stop at any divergence. */
export function laterDefense(m: MoveReport): string | undefined {
  const line = m.replyLine;
  const test = m.defenseLine;
  if (!m.bestSan || !m.bestUci || !line || line.uciPv.length < 3) return;
  const before = position(m.fenBefore);
  let alt = replay(before, m.bestUci)?.after;
  let real = replay(before, m.uci)?.after;
  for (const [i, uci] of line.uciPv.slice(0, 7).entries()) {
    const played = replay(real, uci);
    if (!alt || !played || alt.isEnd()) return;
    const same = replay(alt, uci);
    if (i >= 2 && i % 2 === 0 && !same) return closedRay(m, i);
    if (!same) return;
    if (i % 2 === 1 && test && test.uciPv[i + 1] !== uci) {
      const answer = replay(alt, test.uciPv[i + 1]);
      if (i >= 3 && answer && alt.isCheck())
        return `With ${m.bestSan}, the ${answer.piece.role} on ${makeSquare(answer.move.from)} can answer ${test.sanPv[i]} with ${test.sanPv[i + 1]}.`;
      return;
    }
    if (i >= 2 && i % 2 === 0 && played.after.isCheck() && !same.after.isCheck())
      return `After ${m.bestSan}, ${makeSan(alt, same.move)} no longer gives check in this line.`;
    if (i >= 2 && i % 2 === 0 && played.after.isCheckmate() && !same.after.isEnd()) {
      const board = same.after;
      for (const [from, dests] of board.allDests()) {
        for (const to of dests) {
          const answer = { from, to };
          if (!board.isLegal(answer)) continue;
          const action = board.board.king.has(from) ? 'the king can escape'
            : board.board.get(to) ? 'the attacker can be taken' : 'the check can be blocked';
          return `After ${m.bestSan}, the same line ends in ${makeSan(alt, same.move)} instead of mate. In that position, ${action} with ${makeSan(board, answer)}.`;
        }
      }
    }
    real = played.after;
    alt = same.after;
  }
}

/** Verify what the defender actually left open. This includes blockers
 * that stayed put when the suggested move was played elsewhere. */
export function closedRay(m: MoveReport, index = 0): string | undefined {
  const line = m.replyLine;
  if (!line || !m.bestUci || !m.bestSan) return;
  let alt = replay(position(m.fenBefore), m.bestUci)?.after;
  let real = position(m.fenAfter);
  for (const uci of line.uciPv.slice(0, index)) {
    real = replay(real, uci)?.after;
    alt = replay(alt, uci)?.after;
  }
  const step = replay(real, line.uciPv[index]);
  if (!step || !alt || alt.isLegal(step.move) || alt.isEnd()) return;
  const { from, to } = step.move;
  const slider = alt.board.get(from);
  if (slider?.color !== alt.turn || slider.role !== step.piece.role ||
      !['rook', 'bishop', 'queen'].includes(slider.role)) return;
  const square = between(from, to).intersect(alt.board.occupied).first();
  if (square === undefined) return;
  const blocker = alt.board.get(square)!;
  return `After ${m.bestSan}, the ${blocker.role} on ${makeSquare(square)} blocks the ${slider.role} on ${makeSquare(from)}, so ${line.sanPv[index]} is no longer possible in this line.`;
}

/** When the played move uncovers an absolute pin, explain why the
 * opponent's next capture works and test that pin after the alternative. */
export function decisivePin(m: MoveReport, problem?: Problem): { reason: string; alternative?: string } | undefined {
  if (problem?.what !== 'line' || !m.replyLine || problem.via.uci !== m.replyLine.uciPv[2]) return;
  const reply = replay(position(m.fenAfter), m.replyLine.uciPv[0]);
  const via = parseUci(problem.via.uci);
  if (!reply || !via || !('from' in via) || via.from !== reply.move.to) return;
  const board = reply.after.board;
  const king = board.kingOf(m.color);
  if (king === undefined || !between(via.from, king).has(via.to) ||
      board.get(via.to)?.role !== problem.victim.role ||
      !attackersTo(board, king, reply.piece.color, board.occupied.without(via.to)).has(via.from)) return;
  const role = problem.victim.role;
  const reason = `${m.replyLine.sanPv[0]} pins the ${role} on ${problem.victim.square} to the king. Moving off the line is illegal, and ${problem.via.san} takes the ${role} in this line.`;
  const best = replay(position(m.fenBefore), m.bestUci ?? undefined);
  const attempt = replay(best?.after, m.replyLine.uciPv[0]);
  const movedKing = attempt?.after.board.kingOf(m.color);
  if (attempt && movedKing !== undefined && movedKing !== king && !between(via.from, movedKing).has(via.to))
    return { reason, alternative: `${m.bestSan} puts the king on ${makeSquare(movedKing)}, outside that pin.` };
  return { reason };
}

/** A legal recapture on the same square is worth mentioning even if the
 * longer sequence favors the first player. SEE does not prove that the
 * opponent cannot take a different piece on the very next turn. */
export function actualExchange(m: MoveReport): string | undefined {
  const line = m.replyLine;
  if (!line || !m.san.includes('x') || !line.sanPv[0]?.includes('x') ||
      m.uci.slice(2, 4) !== line.uciPv[0]?.slice(2, 4)) return;
  const played = replay(position(m.fenBefore), m.uci);
  const reply = replay(played?.after, line.uciPv[0]);
  if (!played || !reply || played.move.promotion || reply.move.promotion) return;
  const victim = played.before.board.get(played.move.to);
  if (!victim) return;
  const square = makeSquare(played.move.to);
  if (victim.role === played.piece.role)
    return `After ${line.sanPv[0]}, the ${victim.role}s are exchanged on ${square}.`;
  return `${m.san} takes the ${victim.role} on ${square}. If ${line.sanPv[0]} follows, the ${played.piece.role} comes off too.`;
}

/** A line can show the compensation for a sacrifice without implying it
 * is forced. Name a follow-up check, pin, or attack on the recapturing piece. */
export function sacrificeFollowUp(m: MoveReport): string | undefined {
  const line = m.replyLine;
  if (!line || !line.sanPv[0]?.includes('x') || m.uci.slice(2, 4) !== line.uciPv[0].slice(2, 4)) return;
  const start = position(m.fenAfter);
  const take = replay(start, line.uciPv[0]);
  const next = replay(take?.after, line.uciPv[1]);
  if (!take || !next || !start || next.after.isEnd()) return;
  const offered = start.board.get(take.move.to);
  if (!offered) return;
  const open = `If ${line.sanPv[0]} takes the ${offered.role}, ${line.sanPv[1]}`;
  const king = next.after.board.kingOf(next.after.turn)!;
  if (next.after.isCheck()) {
    const reveal = between(next.move.to, king).has(take.move.from);
    return `${open} gives check${reveal ? ` through the newly opened ${makeSquare(take.move.from)} square` : ''}.`;
  }
  if (attacks(next.piece, next.move.to, next.after.board.occupied).has(take.move.to)) {
    const pinned = pinRay(next.after.board, take.move.to);
    return `${open} attacks the ${take.piece.role} on ${makeSquare(take.move.to)}${pinned ? `, which is pinned to the king on ${makeSquare(king)}` : ''}.`;
  }
}

/** Distinguish two checking moves by testing the king capture on both
 * boards. A defending piece on the new square makes the difference. */
export function supportedCheck(m: MoveReport): string | undefined {
  if (!m.san.endsWith('+') || !m.bestSan?.endsWith('+') || !m.replyLine?.sanPv[0]?.startsWith('Kx')) return;
  const before = position(m.fenBefore);
  const actual = replay(before, m.uci);
  const check = replay(before, m.bestUci ?? undefined);
  const take = replay(actual?.after, m.replyLine.uciPv[0]);
  if (!check || !take || !actual || take.move.to !== actual.move.to ||
      check.move.from !== actual.move.from || !check.after.isCheck()) return;
  if (!kingAttacks(take.move.from).has(check.move.to))
    return `${m.bestSan} still gives check, but the ${check.piece.role} on ${makeSquare(check.move.to)} is out of reach of the king on ${makeSquare(take.move.from)}.`;
  const board = check.after.board;
  const guard = attackersTo(board, check.move.to, m.color, board.occupied.without(take.move.from)).first();
  if (guard === undefined) return;
  return `${m.bestSan} also gives check. The ${board.get(guard)!.role} on ${makeSquare(guard)} guards ${makeSquare(check.move.to)}, so the king cannot take the ${check.piece.role}.`;
}

/** A win-probability curve may barely change when a player delays mate.
 * Report a verifiable one-move finish even if the grade is still good. */
export function immediateFinish(m: MoveReport): string | undefined {
  if (!m.bestSan?.endsWith('#') || m.wasBest || !m.bestUci) return;
  const mate = replay(position(m.fenBefore), m.bestUci);
  if (!mate?.after.isCheckmate()) return;
  return `${m.bestSan} would have ended the game immediately. ${mateDetail(mate.after)}`;
}

/** Show what happens after the alternative attacks a piece. A common
 * defensive resource is to gain a tempo, then take something elsewhere.
 * Only report the captures played on this branch. */
export function counterplayExample(m: MoveReport): string | undefined {
  const line = m.lines[0];
  if (!line || m.wasBest || !m.bestSan || line.uciPv[0] !== m.bestUci || line.uciPv.length < 3) return;
  const best = replay(position(m.fenBefore), m.bestUci ?? undefined);
  const reply = replay(best?.after, line.uciPv[1]);
  const follow = replay(reply?.after, line.uciPv[2]);
  if (!best || !reply || !follow || best.move.promotion || best.piece.role === 'king' ||
      reply.piece.role === 'pawn' || !line.sanPv[2].includes('x')) return;
  const attacked = attacks(best.piece, best.move.to, best.after.board.occupied).has(reply.move.from);
  if (!attacked || attacks(best.piece, best.move.from, best.before.board.occupied).has(reply.move.from)) return;
  const target = follow.before.board.get(follow.move.to);
  if (!target || target.color !== reply.piece.color) return;
  const start = `${m.bestSan} attacks the ${reply.piece.role} on ${makeSquare(reply.move.from)}.`;
  if (reply.move.to !== follow.move.to) {
    if (seeCapture(follow.before, follow.move) < 0) return;
    return `${start} If ${line.sanPv[1]} follows, ${line.sanPv[2]} takes the ${target.role} on ${makeSquare(follow.move.to)}${follow.after.isCheck() ? ' with check' : ''}.`;
  }
  const take = replay(follow.after, line.uciPv[3]);
  const retake = replay(take?.after, line.uciPv[4]);
  if (take && retake && follow.piece.role === target.role && take.move.to === follow.move.to &&
      retake.move.to === take.move.to && !take.move.promotion &&
      seeCapture(retake.before, retake.move) >= PIECE_VALUES[take.piece.role])
    return `${start} In the line after ${line.sanPv[1]}, the ${target.role}s come off and ${line.sanPv[4]} wins the ${take.piece.role}.`;
}

/** Sometimes a promotion is immediately exchanged for the last opposing
 * piece. The recapture explains why promoting still pays off. */
export function promotionTrade(m: MoveReport): string | undefined {
  const pv = m.replyLine;
  if (!m.san.includes('=') || !pv) return;
  const promoted = replay(position(m.fenBefore), m.uci);
  const take = replay(promoted?.after, pv.uciPv[0]);
  const retake = replay(take?.after, pv.uciPv[1]);
  if (!promoted?.move.promotion || !take || !retake || take.move.to !== promoted.move.to ||
      retake.move.to !== take.move.to || !pv.sanPv[0].includes('x') || !pv.sanPv[1].includes('x')) return;
  return `If ${pv.sanPv[0]} takes the new ${promoted.move.promotion}, ${pv.sanPv[1]} captures the ${take.piece.role}. The pawn has traded for a ${take.piece.role} in this line.`;
}

/** A check can buy a second move by the same piece. Only describe
 * pressure confirmed by an attack on the next board. */
export function checkingTempo(m: MoveReport): string | undefined {
  if (!m.san.endsWith('+') || !m.replyLine) return;
  const played = replay(position(m.fenBefore), m.uci);
  const answer = replay(played?.after, m.replyLine.uciPv[0]);
  const next = replay(answer?.after, m.replyLine.uciPv[1]);
  if (!played || !answer || !next || played.move.to !== next.move.from || next.move.promotion) return;
  const target = targets(next)[0];
  if (!target) return;
  return `${m.san} gives check. In the line after ${m.replyLine.sanPv[0]}, ${m.replyLine.sanPv[1]} attacks ${target}.`;
}

/** A pawn break may clear the bishop's square first and put the bishop
 * on it one turn later. Require the exact development in the best line. */
export function freesBishop(m: MoveReport): string | undefined {
  const line = m.lines[0];
  if (!line || !m.bestSan || m.bestUci !== line.uciPv[0]) return;
  const best = replay(position(m.fenBefore), m.bestUci);
  const answer = replay(best?.after, line.uciPv[1]);
  const next = replay(answer?.after, line.uciPv[2]);
  if (!best || !next || best.piece.role !== 'pawn' || next.piece.role !== 'bishop' ||
      next.move.to !== best.move.from) return;
  const alternative = `${m.bestSan} frees ${makeSquare(best.move.from)} for the bishop on ${makeSquare(next.move.from)}. In this line, ${line.sanPv[2]} follows ${line.sanPv[1]}.`;
  const played = replay(best.before, m.uci);
  const reply = replay(played?.after, m.replyLine?.uciPv[0]);
  if (played && reply && reply.piece.role === 'king') {
    const board = played.after.board;
    const exposed = between(played.move.to, reply.move.from).intersect(board[reply.piece.color]).singleSquare();
    if (exposed !== undefined && pinRay(board, exposed)?.has(played.move.to) &&
        !pinRay(best.before.board, exposed) && !pinRay(reply.after.board, exposed) &&
        reply.after.board.get(exposed)?.color === reply.piece.color)
      return `${m.san} pins the ${board.get(exposed)!.role} on ${makeSquare(exposed)}, but ${makeSan(reply.before, reply.move)} breaks the pin. ${alternative}`;
  }
  return alternative;
}

/** A checking recapture can explain an apparently free sacrifice. This
 * is a conditional example, separate from the searched continuation. */
export function opensCheckingLine(m: MoveReport): { reason: string; alternative: string } | undefined {
  const line = m.replyLine;
  if (!m.bestSan || !m.bestUci || !line?.sanPv[0]?.includes('x')) return;
  const start = position(m.fenBefore);
  const played = replay(start, m.uci);
  const best = replay(start, m.bestUci);
  const take = replay(played?.after, line.uciPv[0]);
  const other = replay(best?.after, line.uciPv[0]);
  if (!played || !take || !other || take.move.to !== played.move.to ||
      played.piece.role !== 'pawn' || other.before.board.occupied.has(take.move.to) ||
      take.piece.role === 'pawn') return;
  const square = take.move.to;
  const board = take.after.board;
  for (const from of attackersTo(board, square, m.color, board.occupied).intersect(board.pawn)) {
    const back = { from, to: square };
    if (!take.after.isLegal(back) || !other.after.isLegal(back)) continue;
    const accepted = take.after.clone();
    accepted.play(back);
    const king = accepted.board.kingOf(m.color)!;
    if (!between(square, king).has(from)) continue;
    const attackers = [...attackersTo(accepted.board, square, accepted.turn, accepted.board.occupied)]
      .sort((a, b) => PIECE_VALUES[accepted.board.get(a)!.role] - PIECE_VALUES[accepted.board.get(b)!.role]);
    for (const attacker of attackers) {
      const recapture = { from: attacker, to: square };
      if (!accepted.isLegal(recapture) || seeCapture(accepted, recapture) < 0) continue;
      const finish = accepted.clone();
      finish.play(recapture);
      if (!finish.ctx().checkers.has(square)) continue;
      return {
        reason: `${line.sanPv[0]} takes the pawn. If ${makeSan(take.after, back)} takes the ${take.piece.role}, ${makeSan(accepted, recapture)} gives check through the newly opened ${makeSquare(from)} square.`,
        alternative: `${m.bestSan} keeps the pawn on ${makeSquare(played.move.from)}. Now ${makeSan(other.before, other.move)} takes nothing and can still be met with ${makeSan(other.after, back)}.`,
      };
    }
  }
}

/** Verify an actual queen trade into a rook ending rather than stopping
 * at “it gives check”. Require the rook's file to be pawn-free. */
export function queenTrade(m: MoveReport): string | undefined {
  const line = m.lines[0];
  if (!line || !m.bestSan?.startsWith('Qx') || m.bestUci !== line.uciPv[0]) return;
  const take = replay(position(m.fenBefore), m.bestUci);
  const back = replay(take?.after, line.uciPv[1]);
  const rook = replay(back?.after, line.uciPv[2]);
  if (!take || !back || !rook || rook.piece.role !== 'rook' ||
      take.before.board.get(take.move.to)?.role !== 'queen' || take.move.to !== back.move.to ||
      back.after.board.queen.nonEmpty()) return;
  const file = squareFile(rook.move.to);
  const open = [...rook.after.board.pawn].every(pawn => squareFile(pawn) !== file);
  if (!open) return;
  return `${m.bestSan} offers a queen trade. After ${line.sanPv[1]}, ${line.sanPv[2]} takes the open ${makeSquare(rook.move.to)[0]}-file.`;
}

/** In bishop endings, the same diagonal can be a defensive resource over
 * many moves. Verify the king could take the pawn without this bishop. */
export function bishopDefense(m: MoveReport): string | undefined {
  if (!m.san.startsWith('B') || m.san.includes('x') || m.san.endsWith('+')) return;
  const step = replay(position(m.fenBefore), m.uci);
  if (!step || step.after.board.occupied.diff(step.after.board.pawn)
      .diff(step.after.board.king).diff(step.after.board.bishop).nonEmpty()) return;
  const { move, after, piece } = step;
  const response = replay(after, m.replyLine?.uciPv[0]);
  const next = replay(response?.after, m.replyLine?.uciPv[1]);
  const guarded = attacks(piece, move.to, after.board.occupied).intersect(after.board.pieces(m.color, 'pawn'));
  for (const pawn of guarded) {
    const king = after.board.kingOf(after.turn)!;
    const when = `The bishop on ${makeSquare(move.to)} guards ${makeSquare(pawn)}`;
    if (kingAttacks(king).has(pawn)) {
      const without = after.clone();
      without.board.take(move.to);
      if (without.isLegal({ from: king, to: pawn }) && !after.isLegal({ from: king, to: pawn })) {
        // Show a legal distraction instead of assuming that removing a
        // bishop from the board demonstrates a playable alternative.
        for (const to of step.before.dests(move.from).diff(step.before.board.occupied)) {
          const other = { from: move.from, to };
          const trial = step.before.clone();
          trial.play(other);
          const capture = { from: king, to: pawn };
          if (trial.isCheck() || trial.isEnd() || !trial.isLegal(capture)) continue;
          const san = makeSan(step.before, other);
          return `${when}. Moving off that diagonal with ${san} instead would allow ${makeSan(trial, capture)}.`;
        }
        return `${when}, so the king on ${makeSquare(king)} cannot take that pawn.`;
      }
    }
    if (response?.piece.role === 'king' && kingAttacks(response.move.to).has(pawn)
        && attacks(piece, move.to, response.after.board.occupied).has(pawn))
      return `${when} even if the enemy king approaches with ${makeSan(after, response.move)}.`;
    if (next && response && next.move.from === move.to &&
        attacks(piece, next.move.to, next.after.board.occupied).has(pawn))
      return `${when}. After ${makeSan(after, response.move)}, ${makeSan(next.before, next.move)} keeps the same pawn defended.`;
  }
}
