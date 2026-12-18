/** Pawn endings only. A line demonstrates a plan, never a tablebase verdict. */
import { Chess } from 'chessops/chess';
import { kingAttacks } from 'chessops/attacks';
import { makeFen, parseFen } from 'chessops/fen';
import { makeSanAndPlay } from 'chessops/san';
import { makeSquare, parseUci, squareFile, squareRank } from 'chessops/util';
import type { Color, NormalMove, Square } from 'chessops/types';
import type { EngineLineReport, MoveReport } from '../analysis/report';
import { isPassedPawn } from '../concepts/positional';

interface Step {
  before: Chess;
  after: Chess;
  move: NormalMove;
  san: string;
}

const side = (color: Color) => color === 'white' ? 'White' : 'Black';
const distance = (a: Square, b: Square) =>
  Math.max(Math.abs(squareFile(a) - squareFile(b)), Math.abs(squareRank(a) - squareRank(b)));
const destination = (pawn: Square, color: Color) => squareFile(pawn) + (color === 'white' ? 56 : 0);

// Only describe moves visible in the walkthrough. Reject stale or incomplete reports.
function replay(start: Chess, line: Pick<EngineLineReport, 'uciPv' | 'sanPv'>): Step[] {
  const steps: Step[] = [];
  let before = start;
  for (const [i, uci] of line.uciPv.slice(0, 10).entries()) {
    const move = parseUci(uci);
    if (!move || !('from' in move) || before.isEnd() || !before.isLegal(move)) return [];
    const after = before.clone();
    const san = makeSanAndPlay(after, move);
    if (san !== line.sanPv[i]) return [];
    steps.push({ before, move, after, san });
    before = after;
  }
  return steps;
}

// A queen that can be taken immediately, or a promotion that ends in a draw,
// isn't evidence of winning a race. Never skip it to quote a later promotion.
function promotion(line: Step[]): Step | undefined {
  const step = line.find(s => s.move.promotion);
  if (!step || step.after.isStalemate() || step.after.isInsufficientMaterial()) return;
  for (const [, dests] of step.after.allDests()) if (dests.has(step.move.to)) return;
  return step;
}

function opposition({ move, after, before }: Step): Square | undefined {
  if (!before.board.king.has(move.from) || after.board.pawn.size() !== 1 || after.isEnd()) return;
  const king = after.board.kingOf(after.turn)!;
  if (distance(move.to, king) !== 2 ||
      (squareFile(move.to) !== squareFile(king) && squareRank(move.to) !== squareRank(king))) return;
  const gap = (move.to + king) / 2;
  if (!after.board.occupied.has(gap)) return gap;
}

function rookPawnCorner({ after, move }: Step): boolean {
  const pawn = after.board.pieces(after.turn, 'pawn').singleSquare();
  return pawn !== undefined && after.board.pawn.size() === 1 && after.board.king.has(move.to)
    && (squareFile(pawn) === 0 || squareFile(pawn) === 7) && destination(pawn, after.turn) === move.to;
}

function compare(played: Step[], best: Step[]): string | undefined {
  const [actual, reply] = played;
  const [other] = best;
  const color = actual.before.turn;
  const lost = promotion(played);
  const found = promotion(best);
  const lead = `After ${actual.san}, ${reply.san}`;
  if (lost && lost.before.turn !== color) {
    const race = `${lead} starts a line where ${side(lost.before.turn)} promotes first with ${lost.san}.`;
    if (found?.before.turn === color)
      return `${race} In the ${other.san} line, ${side(color)} promotes first with ${found.san}.`;
    const catchPawn = best.find(s => s.after.isInsufficientMaterial());
    if (catchPawn?.before.turn === color && catchPawn.before.board.pawn.size() === 1 &&
        catchPawn.before.board.pawn.has(catchPawn.move.to) && actual.before.board.pawn.size() === 1)
      return `${race} In the ${other.san} line, ${catchPawn.san} takes the last pawn and leaves just the two kings.`;
  }

  if (actual.before.board.pawn.size() !== 1) return;
  const gap = opposition(other);
  const conceded = opposition(reply);
  if (gap !== undefined && conceded !== undefined && opposition(actual) === undefined)
    return `${lead} takes the opposition and keeps your king off ${makeSquare(conceded)}. ${other.san} takes the opposition instead, keeping their king off ${makeSquare(gap)}.`;

  if (found?.before.turn !== color) return;
  const alternative = `In the ${other.san} line, ${found.san} promotes to a ${found.move.promotion}.`;
  if (rookPawnCorner(reply))
    return `${lead} blocks the rook pawn's promotion square. There's no file beyond the edge for your king to go around. ${alternative}`;
  const last = played.at(-1)!;
  if (last.after.isStalemate())
    return `${actual.san} allows a stalemate in this line. After ${last.san}, ${side(last.after.turn)} has no legal move and isn't in check. ${alternative}`;
  if (last.after.isInsufficientMaterial() && last.before.board.pawn.has(last.move.to))
    return `In the ${actual.san} line, ${last.san} takes the last pawn and leaves only the kings. ${alternative}`;
}

function kingPlan([step, reply, follow]: Step[]): string | undefined {
  const { before, after, move, san } = step;
  if (rookPawnCorner(step))
    return `${san} blocks the rook pawn's promotion square. With no file beyond the edge, the attacking king can't go around on that side.`;
  const gap = opposition(step);
  if (gap !== undefined) {
    const start = `${san} takes the opposition. Neither king can step onto ${makeSquare(gap)}.`;
    if (follow?.move.from === move.to && after.board.king.has(reply.move.from) &&
        kingAttacks(reply.move.from).has(follow.move.to))
      return `${start} If ${reply.san}, ${follow.san} steps onto a square the other king just gave up.`;
    if (after.board[after.turn].size() === 1)
      return `${start} ${side(after.turn)} has only the king and must give way.`;
    return start;
  }

  for (const pawn of after.board.pieces(before.turn, 'pawn')) {
    if (!isPassedPawn(after.board, before.turn, pawn)) continue;
    const next = pawn + (before.turn === 'white' ? 8 : -8);
    if (follow?.move.from === pawn && follow.move.to === next && distance(move.to, next) === 1
        && distance(move.from, next) > 1)
      return `${san} brings the king close enough to guard ${makeSquare(next)}. After ${reply.san}, the passed pawn can play ${follow.san} under the king's protection.`;
    if (distance(move.to, pawn) === 1 && distance(move.from, pawn) > 1 &&
        distance(after.board.kingOf(after.turn)!, pawn) === 1)
      return `${san} protects the passed pawn on ${makeSquare(pawn)}. The opposing king is next to it but can't take it.`;
  }
}

function pawnPlan(line: Step[]): string | undefined {
  const [{ before, after, move, san }, reply] = line;
  const color = before.turn;
  if (move.promotion) {
    if (move.promotion === 'queen') return;
    const queen = before.clone();
    queen.play({ ...move, promotion: 'queen' });
    if (queen.isStalemate() && promotion(line))
      return `${san} avoids stalemate. A queen would leave ${side(after.turn)} with no legal move and no check.`;
    return;
  }
  if (!isPassedPawn(after.board, color, move.to) || after.toSetup().epSquare !== undefined) return;
  const enemy = after.board.kingOf(after.turn)!;
  if (after.isLegal({ from: enemy, to: move.to })) return;
  const goal = destination(move.to, color);
  const pushes = distance(move.to, goal);
  const steps = distance(enemy, goal);
  const promoted = promotion(line);
  // Track this exact pawn, not another passer in the variation.
  const ours = line.slice(2).filter(s => s.before.turn === color);
  const straight = ours.slice(0, pushes).every((s, i) =>
    s.move.from === move.to + i * (color === 'white' ? 8 : -8) && squareFile(s.move.to) === squareFile(move.to));
  if (promoted && ours[pushes - 1] === promoted && straight) {
    if (steps > pushes + 1 && after.board.pawn.size() === 1)
      return `${san} puts the pawn outside the king's reach. The pawn needs ${pushes} more ${pushes === 1 ? 'push' : 'pushes'} to reach ${makeSquare(goal)}, but the king on ${makeSquare(enemy)} needs at least ${steps} moves to get there.`;
    return `${san} advances a passed pawn. In the line starting with ${reply.san}, ${promoted.san} promotes${promoted.after.isCheck() ? ' with check' : ''}.`;
  }
  if (pushes > 3 || after.board.occupied.has(move.to + (color === 'white' ? 8 : -8))) return;
  return `${san} advances a passed pawn toward ${makeSquare(goal)}. No opposing pawn stands ahead on its file or a neighboring file.`;
}

export function endgameLesson(m: MoveReport): string | undefined {
  if (!m.replyLine || m.drawReason || !/^[pPkK1-8/]+ /.test(m.fenBefore)) return;
  const setup = parseFen(m.fenBefore);
  if (setup.isErr) return;
  const position = Chess.fromSetup(setup.unwrap());
  if (position.isErr) return;
  const start = position.unwrap();
  if (start.turn !== m.color || start.board.pawn.isEmpty()) return;
  const played = replay(start, {
    uciPv: [m.uci, ...m.replyLine.uciPv],
    sanPv: [m.san, ...m.replyLine.sanPv],
  });
  if (played.length < 2 || makeFen(played[0].after.toSetup()) !== m.fenAfter) return;
  if (['blunder', 'mistake', 'miss', 'inaccuracy'].includes(m.classification)) {
    const best = m.lines[0];
    if (!best || best.uciPv[0] !== m.bestUci || m.bestUci === m.uci) return;
    const alternative = replay(start, best);
    if (alternative.length) return compare(played, alternative);
    return;
  }
  // A sound second choice has only the suggested move's walkthrough.
  // Stick to the immediate board when the played continuation isn't shown.
  const visible = m.wasBest ? played : played.slice(0, 1);
  return start.board.king.has(played[0].move.from) ? kingPlan(visible) : pawnPlan(visible);
}
