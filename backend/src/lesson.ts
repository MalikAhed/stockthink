/** Board-level questions for review, replay and practice. No engine requests. */
import { Chess } from 'chessops/chess';
import { kingAttacks, between } from 'chessops/attacks';
import { parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { makeSquare, makeUci, opposite, parseUci } from 'chessops/util';
import type { NormalMove, Role } from 'chessops/types';
import type { MoveReport } from './analysis/report';
import { attackersTo } from './concepts/board';

export const boardAt = (fen: string) => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();

export function legalMoves(pos: Chess): NormalMove[] {
  const result: NormalMove[] = [];
  for (const [from, targets] of pos.allDests()) {
    for (const to of targets) {
      if (pos.board.pawn.has(from) && (to < 8 || to >= 56)) {
        for (const promotion of ['queen', 'rook', 'bishop', 'knight'] as const)
          result.push({ from, to, promotion });
      } else result.push({ from, to });
    }
  }
  return result;
}

export function legal(pos: Chess, uci?: string | null): NormalMove | undefined {
  const move = uci && parseUci(uci);
  if (move && 'from' in move && !pos.isEnd() && pos.isLegal(move)) return move;
}

export interface Flight {
  square: string;
  blockedBy?: Role;
  coveredBy?: { role: Role; from: string };
}

/** Re-evaluate after the king vacates its square, including x-rays. Pinned
 * defenders still control squares the king would enter (FIDE 3.1.3). */
export function escapeSquares(pos: Chess): Flight[] {
  if (!pos.isCheckmate()) return [];
  const king = pos.board.kingOf(pos.turn)!;
  const flights: Flight[] = [];
  for (const to of kingAttacks(king)) {
    const square = makeSquare(to);
    if (pos.board[pos.turn].has(to)) {
      flights.push({ square, blockedBy: pos.board.get(to)!.role });
      continue;
    }
    const from = attackersTo(pos.board, to, opposite(pos.turn), pos.board.occupied.without(king).without(to)).first();
    if (from !== undefined)
      flights.push({ square, coveredBy: { role: pos.board.get(from)!.role, from: makeSquare(from) } });
  }
  return flights;
}

export interface Example {
  label: string;
  explanation: string;
  uciPv: string[];
  sanPv: string[];
}

/** Prove an immediate mating follow-up for *each* legal defense, without
 * assuming a cooperative engine line. Stay silent on incomplete coverage. */
export function mateReplies(m: MoveReport): Example[] {
  const line = m.replyLine;
  if (!line || Math.abs(line.eval.mate ?? 0) !== 2 || m.drawReason || m.claimableDraw ||
      (line.eval.mate! > 0) !== (m.color === 'black')) return [];
  const pos = boardAt(m.fenAfter);
  const first = legal(pos, line.uciPv[0]);
  if (!first || pos.turn === m.color || line.eval.mate !== m.evalAfter.mate) return [];
  const start = makeSan(pos, first);
  pos.play(first);
  if (pos.halfmoves >= 99 || pos.isEnd() || !pos.isCheck()) return [];
  const options = legalMoves(pos);
  const examples: Example[] = [];
  for (const defense of options) {
    const next = pos.clone();
    next.play(defense);
    if (next.isEnd()) return [];
    let finish: NormalMove | undefined;
    for (const attempt of legalMoves(next)) {
      const final = next.clone();
      final.play(attempt);
      if (final.isCheckmate()) { finish = attempt; break; }
    }
    if (!finish) return [];
    const label = makeSan(pos, defense);
    const mate = makeSan(next, finish);
    examples.push({
      label, explanation: `If ${label} answers ${start}, ${mate} gives checkmate.`,
      uciPv: [first, defense, finish].map(makeUci), sanPv: [start, label, mate],
    });
  }
  return examples;
}

/** A hint should expose the risk without revealing the solution. */
export function hint(m: MoveReport): string {
  const pos = boardAt(m.fenBefore);
  const reply = m.replyLine?.uciPv[0];
  const move = legal(boardAt(m.fenAfter), reply);
  if (move) {
    const target = makeSquare(move.to);
    const piece = pos.board.get(move.to);
    if (m.replyLine?.sanPv[0]?.endsWith('#'))
      return `Watch ${target}. Can you prevent the mating move or arrange a recapture?`;
    if (piece?.color === m.color && m.replyLine?.sanPv[0]?.includes('x'))
      return `Check the safety of the ${piece.role} on ${target}. Count the recaptures too.`;
    if (m.replyLine?.sanPv[0]?.endsWith('+'))
      return `Look for a check on ${target}. Which other pieces would it attack?`;
  }
  const best = legal(pos, m.bestUci);
  return best ? `Look at the ${pos.board.get(best.from)!.role} on ${makeSquare(best.from)}. Which moves change the position?`
    : 'Look for checks, captures and threats for both sides.';
}

/** Compare the student's actual reply with the original tactical problem.
 * Legal availability and giving check are distinct from engine approval. */
export function retryFeedback(original: MoveReport, trial: MoveReport): string | undefined {
  if (original.fenBefore !== trial.fenBefore || original.color !== trial.color) return;
  if (trial.uci === original.uci) return 'You repeated the game move.';
  if (trial.drawReason || trial.claimableDraw) return;
  const before = boardAt(original.fenAfter);
  const pos = boardAt(trial.fenAfter);
  if (pos.isEnd()) return;
  const threat = legal(before, original.replyLine?.uciPv[0]);
  if (!threat) return;
  const was = makeSan(before, threat);
  const old = before.board.get(threat.from)!;
  const to = makeSquare(threat.to);
  if (!pos.isLegal(threat)) {
    if (pos.board.get(threat.from)?.color === trial.color)
      return `${trial.san} removes the ${old.role} that played ${was} in the original line.`;
    if (pos.isCheck()) return `${trial.san} gives check. The opponent can’t play ${was} in reply.`;
    const blocker = between(threat.from, threat.to).intersect(pos.board.occupied).first();
    if (blocker !== undefined && ['queen', 'bishop', 'rook'].includes(old.role))
      return `The ${pos.board.get(blocker)!.role} on ${makeSquare(blocker)} blocks the route to ${to}.`;
    return `${was} was possible after ${original.san}. It is illegal after ${trial.san}.`;
  }
  const now = makeSan(pos, threat);
  pos.play(threat);
  if (pos.isCheckmate()) return `${trial.san} still allows ${now}.`;
  if (was.endsWith('#')) {
    const answer = legalMoves(pos).find(a => a.to === threat.to) ?? legalMoves(pos)[0];
    if (answer) return `${now} is no longer mate. You can answer with ${makeSan(pos, answer)}.`;
  }
  if (was.includes('x') && !now.includes('x'))
    return `After ${trial.san}, ${now} no longer takes anything on ${to}.`;
  if (was.endsWith('+') && !pos.isCheck()) return `${now} no longer gives check.`;
  if (trial.replyLine?.uciPv[0] === original.replyLine?.uciPv[0] && trial.winDrop > 5)
    return `The same reply, ${now}, still works against ${trial.san}.`;
}
