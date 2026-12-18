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
import { seeCapture } from '../concepts/primitives';
import type { Problem } from '../concepts/contrast';
import type { SanMove } from '../concepts/facts';
import type { MoveReport } from '../analysis/report';

function position(fen: string): Chess | undefined {
  const setup = parseFen(fen);
  if (setup.isErr) return;
  const position = Chess.fromSetup(setup.unwrap());
  if (position.isOk) return position.unwrap();
}

interface Step {
  before: Chess;
  after: Chess;
  move: NormalMove;
  piece: Piece;
}

function replay(before: Chess | undefined, uci: string | undefined): Step | undefined {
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
    if (i >= 2 && i % 2 === 0 && !same) {
      const { from, to } = played.move;
      const slider = alt.board.get(from);
      const covered = between(from, to).intersect(alt.board.occupied).first();
      if (slider?.color === alt.turn && slider.role === played.piece.role &&
          ['rook', 'bishop', 'queen'].includes(slider.role) && covered !== undefined) {
        const blocker = alt.board.get(covered)!;
        return `After ${m.bestSan}, the ${blocker.role} on ${makeSquare(covered)} blocks the ${slider.role} on ${makeSquare(from)}, so ${line.sanPv[i]} is no longer possible in this line.`;
      }
    }
    if (!same) return;
    if (i % 2 === 1 && test && test.uciPv[i + 1] !== uci) {
      const answer = replay(alt, test.uciPv[i + 1]);
      if (i >= 3 && answer && alt.isCheck())
        return `With ${m.bestSan}, the ${answer.piece.role} on ${makeSquare(answer.move.from)} can answer ${test.sanPv[i]} with ${test.sanPv[i + 1]}.`;
      return;
    }
    if (i >= 2 && i % 2 === 0 && played.after.isCheck() && !same.after.isCheck())
      return `After ${m.bestSan}, ${makeSan(alt, same.move)} no longer gives check in this line.`;
    real = played.after;
    alt = same.after;
  }
}
