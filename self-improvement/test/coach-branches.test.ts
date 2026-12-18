import { describe, expect, it } from 'vitest';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { parseSquare } from 'chessops/util';
import { seeSquare } from '@backend/concepts/primitives';
import { parseGame } from '@backend/analysis/pgn';
import { buildMoveReport } from '@backend/analysis/report';
import type { EvalScore } from '@backend/analysis/winprob';
import type { PositionAnalysis } from '@backend/engine/engine';
import { composeComment } from '@backend/compose/compose';
import { buildWalkthrough } from '@frontend/ui/walkthrough';
import { formatEval } from '@frontend/ui/coach';

function analysis(fen: string, pvUci: string[], score: EvalScore): PositionAnalysis {
  return {
    fen, lines: [{ multipv: 1, depth: 14, eval: score, pvUci }],
    bestmoveUci: pvUci[0], terminal: false,
  };
}

function review(pgn: string, best: string[], reply: string[], after: EvalScore = { cp: -400 }) {
  const ply = parseGame(pgn).plies.at(-1)!;
  return buildMoveReport(ply, analysis(ply.fenBefore, best, { cp: 0 }),
    analysis(ply.fenAfter, reply, after), new Map());
}

const trap = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5';

describe('commentary grounded in independent branches', () => {
  it('identifies the actual double attack instead of a vague loss of central control', () => {
    const move = review(trap, ['f3d4', 'e5d4'], ['d8g5', 'e5f7']);
    const { text, chips } = composeComment(move);
    expect(text).toContain('Qg5 attacks both the knight on e5 and the pawn on g2');
    expect(text).toContain('Nxd4');
    expect(chips.map(c => [c.kind, c.fen, c.sanPv[0]])).toEqual([
      ['best', move.fenBefore, 'Nxd4'],
      ['refutation', move.fenAfter, 'Qg5'],
    ]);
    for (const chip of chips)
      expect(buildWalkthrough(chip, move.san)).toHaveLength(chip.uciPv.length + 1);
  });

  it('finds a legal defense to the same mating attempt after the alternative', () => {
    const move = review(trap + ' Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2',
      ['d1e2', 'd4f3', 'e1d1'], ['d4f3', 'a2a3'], { mate: -1 });
    const { text, chips } = composeComment(move);
    expect(text).toContain('Nf3# is immediate checkmate');
    expect(text).toContain('After Qe2, Nf3+ can be met with Kd1');
    expect(chips[1].uciPv).toEqual(['d4f3']);
    expect(chips[1].sanPv).toEqual(['Nf3#']);
  });

  it('does not label an equal exchange as a loss when the reply recaptures', () => {
    const move = review('[FEN "3rk3/3r4/8/8/8/8/8/3RK3 w - - 0 1"]\n\n1. Rxd7',
      ['e1e2'], ['d8d7', 'e1e2']);
    expect(move.facts.some(f => f.kind === 'refutation')).toBe(false);
  });

  it('shows how accepting a queen sacrifice leads to mate on the next move', () => {
    const move = review('[FEN "4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16"]\n\n16. Qb8+',
      ['b3b8'], ['d7b8', 'd1d8'], { mate: 1 });
    const { text, chips } = composeComment(move);
    expect(text).toContain('If Nxb8 takes the queen, Rd8# delivers checkmate');
    expect(chips[0].sanPv).toEqual(['Qb8+', 'Nxb8', 'Rd8#']);
    expect(buildWalkthrough(chips[0], move.san, true)[0].caption).toContain('You found Qb8+');
  });

  it('counts capture promotion and excludes a rook used for castling', () => {
    const promote = Chess.fromSetup(parseFen('r3k3/1P6/8/8/8/8/8/4K3 w - - 0 1').unwrap()).unwrap();
    expect(seeSquare(promote, parseSquare('a8')!)).toBe(13); // rook + queen minus pawn
    const castle = Chess.fromSetup(parseFen('4k3/8/8/8/8/8/8/4K2R w K - 0 1').unwrap()).unwrap();
    expect(seeSquare(castle, parseSquare('h1')!)).toBe(0);
  });

  it('keeps the side delivering mate visible in the signed score', () => {
    expect(formatEval({ mate: -2 })).toBe('−M2');
    expect(formatEval({ mate: 2 })).toBe('+M2');
  });
});
