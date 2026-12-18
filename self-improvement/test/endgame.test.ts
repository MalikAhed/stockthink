import { describe, expect, it } from 'vitest';
import { parseGame } from '@backend/analysis/pgn';
import { buildMoveReport } from '@backend/analysis/report';
import { endgameLesson } from '@backend/compose/endgame';
import { composeComment } from '@backend/compose/compose';
import type { PositionAnalysis } from '@backend/engine/engine';

// Legal illustrative branches, not assumed to be unique or exhaustive.
function review(board: string, san: string, reply: string, alternative?: string) {
  const ply = parseGame(`[FEN "${board} - - 0 1"]\n\n${san}`).plies[0];
  function analysis(fen: string, pv: string, cp: number): PositionAnalysis {
    const pvUci = pv.split(' ');
    return { fen, terminal: false, bestmoveUci: pvUci[0], lines: [{ multipv: 1, depth: 14, eval: { cp }, pvUci }] };
  }
  return buildMoveReport(ply,
    analysis(ply.fenBefore, alternative ?? ply.uci, 0),
    analysis(ply.fenAfter, reply, alternative ? -400 : 0), new Map());
}

describe('pawn endgame lessons', () => {
  const opposition = '8/2k5/8/8/2K5/2P5/8/8 w';
  const race = '8/8/P2k4/8/8/3K3p/8/8 w';

  it('identifies the newly accessible square after gaining the opposition', () => {
    const move = review(opposition, 'Kc5', 'c7b7 c5d6');
    expect(endgameLesson(move)).toMatch(/Kc5 takes the opposition.*c6.*Kb7.*Kd6/);
  });

  it('does not reference hidden follow-ups on a sound second choice', () => {
    const move = review(opposition, 'Kc5', 'c7b7 c5d6', 'c4d5');
    move.classification = 'good';
    expect(endgameLesson(move)).toContain('Kc5 takes the opposition');
    expect(endgameLesson(move)).not.toContain('Kd6');
  });

  it('contrasts who takes the opposition after a king misstep', () => {
    const move = review(opposition, 'Kd5', 'c7d7', 'c4c5 c7b7 c5d6');
    expect(endgameLesson(move)).toMatch(/Kd5.*Kd7 takes the opposition.*d6.*Kc5.*c6/);
  });

  it('shows both promotion squares when a king move costs a tempo', () => {
    const move = review(race, 'Kc3', 'h3h2 a6a7 h2h1q', 'a6a7 h3h2 a7a8q');
    expect(endgameLesson(move)).toMatch(/Kc3.*h2.*Black promotes first with h1=Q.*a7.*White promotes first with a8=Q/);
    expect(composeComment(move).text).toEqual(endgameLesson(move));
  });

  it('does not invent a second promotion when the engine stopped at the seventh rank', () => {
    expect(endgameLesson(review(race, 'Kc3', 'h3h2 a6a7 h2h1q', 'a6a7 h3h2'))).toBeUndefined();
  });

  it('verifies that the king protects the destination of the exact passing pawn', () => {
    const move = review('8/2P4k/1K6/8/8/8/8/8 w', 'Kb7', 'h7g6 c7c8q');
    expect(endgameLesson(move)).toMatch(/Kb7.*guard c8.*Kg6.*c8=Q/);
  });

  it('distinguishes a rook pawn blockade from a guaranteed promotion', () => {
    const move = review('6k1/8/6KP/8/8/8/8/8 b', 'Kh8', 'h6h7');
    expect(endgameLesson(move)).toContain("Kh8 blocks the rook pawn's promotion square");
  });

  it('checks the actual stalemate after a hypothetical queen promotion', () => {
    const move = review('8/k1P5/2K5/8/8/8/8/8 w', 'c8=R', 'a7a6');
    expect(endgameLesson(move)).toMatch(/c8=R avoids stalemate.*queen/);
  });

  it('counts actual pushes after a two-square advance, allowing king moves on diagonals', () => {
    const move = review('7k/8/8/8/8/8/P7/7K w', 'a4', 'h8g7 a4a5 g7f6 a5a6 f6e5 a6a7 e5d4 a7a8q');
    expect(endgameLesson(move)).toMatch(/4 more pushes.*a8.*h8.*7 moves/);
  });

  it('counts in the opposite direction for black', () => {
    const move = review('7k/8/8/8/p7/8/8/7K b', 'a3', 'h1g2 a3a2 g2f3 a2a1q');
    expect(endgameLesson(move)).toMatch(/2 more pushes.*a1.*h1.*7 moves/);
  });

  it('does not describe a capturable promotion as winning a race', () => {
    const taken = review('7k/8/P7/8/8/5K1p/8/8 w', 'Kg3', 'h3h2 g3g2 h2h1q g2h1', 'a6a7 h3h2 a7a8q');
    expect(taken.replyLine?.sanPv).toContain('Kxh1');
    expect(endgameLesson(taken)).toBeUndefined();
  });

  it('rejects malformed continuations instead of trusting their SAN', () => {
    const move = review('8/8/PK6/8/8/5k1p/8/8 b', 'h2', 'b6c7 h2h1q');
    move.replyLine!.uciPv[1] = 'h2h1x';
    expect(endgameLesson(move)).toBeUndefined();
  });

  it('skips en passant, a hostile adjacent pawn, and a tied-up passer', () => {
    expect(endgameLesson(review('k7/8/8/8/3p4/8/4P3/7K w', 'e4', 'd4e3'))).toBeUndefined();
    expect(endgameLesson(review('k7/8/3p4/8/4P3/8/8/7K w', 'e5', 'd6e5'))).toBeUndefined();
    expect(endgameLesson(review('8/8/4k3/8/4P3/8/8/7K w', 'e5', 'e6e5'))).toBeUndefined();
  });

  it('keeps pawn-only laws out of piece endings and ended games', () => {
    expect(endgameLesson(review('7k/8/8/P7/8/8/8/6RK w', 'a6', 'h8h7'))).toBeUndefined();
    const move = review(opposition, 'Kc5', 'c7b7 c5d6');
    move.drawReason = 'threefold';
    expect(endgameLesson(move)).toBeUndefined();
  });
});
