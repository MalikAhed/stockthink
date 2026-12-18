/** Resolve a narrow search-horizon failure without rerunning an entire game. */
import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { parseUci } from 'chessops/util';
import type { PositionAnalysis } from '../engine/engine';
import type { ParsedGame, Ply } from './pgn';
import { winPercentDrop } from './winprob';

/** Spend at most two standard searches on suspect Quick verdicts. Look for
 * checks that seem to lose and for the same move scored very differently
 * before and after playing it. A forced mating reply needs no extra search. */
export function checksToVerify(game: ParsedGame, analyses: PositionAnalysis[]): number[] {
  const candidates: { index: number; drop: number }[] = [];
  game.plies.forEach((ply, index) => {
    const before = analyses[index].lines[0];
    const after = analyses[index + 1].lines[0];
    if (!before || !after || after.eval.mate !== undefined) return;
    const drop = winPercentDrop(ply.color, before.eval, after.eval);
    if (drop <= 10) return;
    const played = analyses[index].lines.find(line => line.pvUci[0] === ply.uci);
    const disputedCheck = ply.san.endsWith('+') && played !== before;
    const refuted = played && winPercentDrop(ply.color, played.eval, after.eval) > 10;
    if (disputedCheck || refuted) candidates.push({ index, drop });
  });
  return candidates.sort((a, b) => b.drop - a.drop).slice(0, 2).map(c => c.index);
}

/** A shallow search can recommend a move that the very next search proves
 * loses by force. Only override that candidate when we can independently
 * replay checkmate in one, or checkmate in two with a unique legal defense.
 * Use another *scored* MultiPV candidate, never an invented alternative. */
export function reconcileMate(
  ply: Ply,
  before: PositionAnalysis,
  after?: PositionAnalysis,
): PositionAnalysis {
  const first = before.lines[0];
  const reply = after?.lines[0];
  const mate = reply?.eval.mate;
  if (!reply || !mate || Math.abs(mate) > 2 || (mate > 0) === (ply.color === 'white'))
    return before;
  if (before.fen !== ply.fenBefore || after?.fen !== ply.fenAfter ||
      first?.pvUci[0] !== ply.uci || first.eval.mate === mate || before.lines.length < 2)
    return before;
  const alternative = before.lines[1];
  if (alternative.eval.mate !== undefined || !alternative.pvUci[0] || alternative.pvUci[0] === ply.uci) return before;
  const board = Chess.fromSetup(parseFen(before.fen).unwrap()).unwrap();
  const played = parseUci(ply.uci);
  const other = parseUci(alternative.pvUci[0]);
  if (!played || !other || !board.isLegal(played) || !board.isLegal(other)) return before;
  board.play(played);
  if (makeFen(board.toSetup()) !== after.fen) return before;
  const plies = 2 * Math.abs(mate) - 1;
  if (reply.pvUci.length < plies) return before;
  for (let i = 0; i < plies; i++) {
    const move = parseUci(reply.pvUci[i]);
    if (!move || !board.isLegal(move)) return before;
    if (i === 1) {
      // Multiple promotions share a destination. None is a unique reply.
      if ('promotion' in move && move.promotion) return before;
      let count = 0;
      for (const [, dests] of board.allDests()) count += dests.size();
      if (count !== 1) return before;
    }
    board.play(move);
  }
  if (!board.isCheckmate()) return before;
  const refuted = { ...first, eval: { mate }, pvUci: [ply.uci, ...reply.pvUci.slice(0, plies)] };
  const lines = [...before.lines.slice(1), refuted].map((line, i) => ({ ...line, multipv: i + 1 }));
  return { ...before, lines, bestmoveUci: lines[0].pvUci[0], verification: 'forced-mate' };
}
