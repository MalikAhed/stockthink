import { describe, expect, it } from 'vitest';
import { parseGame } from '@backend/analysis/pgn';
import { buildMoveReport } from '@backend/analysis/report';
import { bishopDefense } from '@backend/compose/evidence';
import { quietLesson, quietPlan } from '@backend/compose/quiet';
import type { PositionAnalysis } from '@backend/engine/engine';

function report(pgn: string, index = 0) {
  const { plies } = parseGame(pgn);
  const score = (start: number): PositionAnalysis => ({
    fen: plies[start].fenBefore, bestmoveUci: plies[start].uci, terminal: false,
    lines: [{ depth: 12, multipv: 1, eval: { cp: 0 }, pvUci: plies.slice(start).map(m => m.uci) }],
  });
  return buildMoveReport(plies[index], score(index), score(index + 1), new Map());
}

describe('quiet coaching from legal positions and played continuations', () => {
  it('identifies a supported break and the exact recapture', () => {
    const m = report('1. e4 e5 2. Nf3 Nc6 3. d4', 2);
    expect(quietLesson(m)).toMatch(/supports.*d4.*Nc6.*e5.*exd4.*Nxd4/);
    expect(quietLesson({ ...m, fenAfter: m.fenBefore })).toBeUndefined();
    expect(quietLesson({ ...m, replyLine: { ...m.replyLine!, sanPv: ['Nc6', 'd3'] } })).toBeUndefined();
    expect(quietLesson({ ...m, replyLine: undefined })).not.toContain('exd4');
  });

  it('demonstrates a real defense instead of relying on a geometric attack', () => {
    const m = report('1. e4 e5 2. Nf3 Nc6 3. Bc4', 3);
    expect(quietLesson(m)).toContain('White plays Nxe5, Black can reply with Nxe5');
    const pinned = report('[FEN "4r1k1/8/8/8/1b6/2P5/8/4K1N1 w - - 0 1"]\n\n1. Ne2 Bxc3+');
    expect(quietLesson(pinned) ?? '').not.toContain('Nxc3');
  });

  it('names the cleared square only where castling is legal', () => {
    const m = report('1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. O-O', 4);
    expect(quietLesson(m)).toMatch(/clears f1.*Nf6.*O-O/);
    const blocked = report('1. e4 e5 2. Bc4 Nf6', 2);
    expect(quietLesson(blocked) ?? '').not.toContain('castling');
    expect(quietLesson(report('1. e4 e5'))).toMatch(/bishop.*d5/);
  });

  it('distinguishes a king flight square from an attacked square', () => {
    const safe = report('[FEN "r5k1/5p1p/6p1/p3q3/P7/8/5PPP/R2Q2K1 w - - 2 25"]\n\n25. g3 Rc8');
    expect(quietLesson(safe)).toContain('escape square on g2');
    const attacked = report('[FEN "6k1/8/8/8/7n/8/6P1/R5K1 w - - 0 1"]\n\n1. g3 Nf5');
    expect(quietLesson(attacked) ?? '').not.toContain('escape square');
  });

  it('requires a legal answer to the same quiet reply on the alternative board', () => {
    const m = report('[FEN "r3r1k1/p4ppp/2p2q2/8/3p2Q1/3P4/PPP2PPP/R4RK1 b - - 0 15"]\n\n15... c5 16. Rae1');
    const bad = { ...m, classification: 'inaccuracy' as const, bestUci: 'f6e5', bestSan: 'Qe5' };
    expect(quietLesson(bad)).toMatch(/Qe5.*Rae1.*Qxe1/);
    expect(quietLesson({ ...bad, bestUci: 'f6f8' })).toBeUndefined();
  });

  it('checks a real rook ending without assuming promotion is inevitable', () => {
    const game = '[FEN "6k1/2R3P1/1pK5/3P4/r7/8/8/8 w - - 0 52"]\n\n52. d6 Rd4 53. d7 b5';
    expect(quietLesson(report(game))).toMatch(/passed pawn.*d8.*king on c6 guards/);
    expect(quietLesson(report(game, 2))).toContain('one square from promotion');
  });
});

describe('quiet endgame examples', () => {
  it('explains why the king cannot take the checking piece', () => {
    const m = report('[FEN "6k1/p1p3R1/1p3KP1/3p1p2/P2Pr3/8/8/8 b - - 5 40"]\n\n40... Kh8 41. Rxc7');
    expect(quietPlan(m)).toMatch(/checking rook on g7.*king on f6 protects it/);
  });

  it('checks the color of a pawn against the opposing bishop', () => {
    const m = report('[FEN "5k2/5pp1/p6p/1pp5/2b5/P1B5/1PPK1PPP/8 b - - 1 29"]\n\n29... h5 30. Ke3');
    expect(quietPlan(m)).toMatch(/light square.*bishop on c3/);
  });

  it('identifies a guarded pawn using an actual legal counterexample', () => {
    const m = report('[FEN "8/5p2/p1k2Kp1/2P5/8/Pb2B3/5P1P/8 b - - 4 49"]\n\n49... Ba2 50. Ke7');
    expect(bishopDefense(m)).toContain('Bd1 instead would allow Kxf7');
  });

  it('checks the exact rook path, including whose turn it is', () => {
    const m = report('[FEN "7k/8/8/3PK3/8/8/2r5/8 b - - 0 49"]\n\n49... Rc1 50. Ke6 Re1+');
    expect(quietPlan(m)).toContain('Rc1 Ke6 Re1+');
    expect(quietPlan({ ...m, wasBest: false })).toBeUndefined();
    expect(quietPlan({ ...m, replyLine: { ...m.replyLine!, sanPv: ['Ke6', 'Re2'] } })).toBeUndefined();
  });
});
