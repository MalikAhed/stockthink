/** Resolve a narrow search-horizon failure without rerunning an entire game. */
import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { parseUci } from 'chessops/util';
import type { PositionAnalysis } from '../engine/engine';
import type { ParsedGame, Ply } from './pgn';
import { legalMoves } from '../lesson';
import { winPercentDrop } from './winprob';

/** Spend at most two standard searches on suspect Quick verdicts. Look for
 * checks that seem to lose and for the same move scored very differently
 * before and after playing it. If the engine's top choice walks into a
 * long mate, recheck the recommendation. Short mates are handled below. */
export function checksToVerify(game: ParsedGame, analyses: PositionAnalysis[]): number[] {
  const candidates: { index: number; drop: number }[] = [];
  game.plies.forEach((ply, index) => {
    const before = analyses[index].lines[0];
    const after = analyses[index + 1].lines[0];
    if (ply.drawReason || ply.claimableDraw || !before || !after) return;
    if (after.eval.mate && (Math.abs(after.eval.mate) <= 2 || before.pvUci[0] !== ply.uci)) return;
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
  if (ply.drawReason || ply.claimableDraw) return before;
  const first = before.lines[0];
  const reply = after?.lines[0];
  const mate = reply?.eval.mate;
  if (!reply || !mate || Math.abs(mate) > 2 || (mate > 0) === (ply.color === 'white'))
    return before;
  if (before.fen !== ply.fenBefore || after?.fen !== ply.fenAfter ||
      first?.pvUci[0] !== ply.uci || first.eval.mate === mate || before.lines.length < 2)
    return before;
  const initial = Chess.fromSetup(parseFen(before.fen).unwrap()).unwrap();
  const board = initial.clone();
  const played = parseUci(ply.uci);
  if (!played || !board.isLegal(played)) return before;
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
  // An interrupted search can miss the very same mate in another slot.
  // Test every legal reply before presenting it as a safer defense.
  const alternatives = before.lines.slice(1).filter(line => {
    if (line.eval.mate !== undefined || !line.pvUci[0] || line.pvUci[0] === ply.uci) return false;
    const other = parseUci(line.pvUci[0]);
    if (!other || !initial.isLegal(other)) return false;
    const candidate = initial.clone();
    candidate.play(other);
    return !legalMoves(candidate).some(answer => {
      const finish = candidate.clone();
      finish.play(answer);
      return finish.isCheckmate();
    });
  });
  if (!alternatives.length) return before;
  const refuted = { ...first, eval: { mate }, pvUci: [ply.uci, ...reply.pvUci.slice(0, plies)] };
  const lines = [...alternatives, refuted].map((line, i) => ({ ...line, multipv: i + 1 }));
  return { ...before, lines, bestmoveUci: lines[0].pvUci[0], verification: 'forced-mate' };
}
