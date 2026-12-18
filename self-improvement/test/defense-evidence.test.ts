import { dirname } from 'node:path';
import { rmSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseGame } from '@backend/analysis/pgn';
import { checksToVerify } from '@backend/analysis/refine';
import { defenseProbe, defenseProbes, optionalDefense, verifiedDefense } from '@backend/analysis/defense';
import { buildInteractiveReport, buildMoveReport } from '@backend/analysis/report';
import { gameAccuracy } from '@backend/analysis/winprob';
import type { PositionAnalysis } from '@backend/engine/engine';
import { EnginePool } from '@backend/engine/pool';
import { ChildProcessTransport, setupEngineFiles } from './helpers/transport';

function analysis(fen: string, cp: number, ...moves: string[]): PositionAnalysis {
  return {
    fen, terminal: false, bestmoveUci: moves[0],
    lines: [{ depth: 12, multipv: 1, pvUci: moves, eval: { cp } }],
  };
}

describe('same-threat verification', () => {
  const game = parseGame('1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7#');
  const ply = game.plies[5];
  const before = analysis(ply.fenBefore, -20, 'd8e7', 'b1c3');
  const after = analysis(ply.fenAfter, 900, 'h5f7');
  const probe = defenseProbe(ply, before, after)!;

  it('omits failed optional searches while still honoring cancellation', async () => {
    const controller = new AbortController();
    const failed = () => optionalDefense(Promise.reject(new Error('Worker closed')), controller.signal);
    await expect(failed()).resolves.toBeUndefined();
    controller.abort();
    await expect(failed()).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('links a legal defense to the candidate, not the played board', () => {
    expect(probe.index).toBe(5);
    const defense = analysis(probe.fen, -400, 'e7f7');
    const result = buildMoveReport(ply, before, after, new Map(), false, defense);
    expect(result.replyLine?.sanPv).toEqual(['Qxf7#']);
    expect(result.defenseLine?.sanPv).toEqual(['Qe7', 'Qxf7+', 'Qxf7']);
    expect(result.defenseLine?.eval.cp).toBe(-400);
  });

  it('rejects the wrong FEN, a branch that still loses, or an illegal answer', () => {
    expect(verifiedDefense(ply, before, after, analysis(ply.fenAfter, -400, 'e7f7'))).toBeUndefined();
    expect(verifiedDefense(ply, before, after, analysis(probe.fen, 600, 'e7f7'))).toBeUndefined();
    const illegal = analysis(probe.fen, -400, 'e7a8');
    expect(buildMoveReport(ply, before, after, new Map(), false, illegal).defenseLine).toBeUndefined();
  });

  it('skips already-covered or impossible threats and alternatives that make them illegal', () => {
    expect(defenseProbe(ply, analysis(ply.fenBefore, 0, 'd8e7', 'h5f7'), after)).toBeUndefined();
    expect(defenseProbe(ply, before, analysis(ply.fenAfter, 900, 'h5a8'))).toBeUndefined();
    expect(defenseProbe(ply, analysis(ply.fenBefore, 0, 'g7g6'), after)).toBeUndefined();
  });

  it('finds real defenses against Scholar’s mate and Fool’s mate for opposite sides', async () => {
    const path = setupEngineFiles();
    const pool = await EnginePool.create(() => new ChildProcessTransport(path), 1, { multiPv: 3 });
    try {
      for (const sample of [game, parseGame('1. f3 e5 2. g4 Qh4#')]) {
        const scores = await pool.analyzeAll(sample.fens, { nodes: 75_000 });
        const probes = defenseProbes(sample, scores);
        expect(probes).toHaveLength(1);
        expect(probes[0].index).toBe(sample.plies.length - 2);
        const defenses = await pool.analyzeAll([probes[0].fen], { nodes: 75_000 });
        const report = await buildInteractiveReport(sample, scores, undefined,
          new Map([[probes[0].index, defenses[0]]]));
        const mistake = report.moves[probes[0].index];
        expect(mistake.defenseLine?.sanPv.length).toBeGreaterThanOrEqual(3);
        expect(mistake.defenseLine?.uciPv[0]).toBe(mistake.bestUci);
        expect(mistake.defenseLine?.uciPv[1]).toBe(mistake.replyLine?.uciPv[0]);
        expect(mistake.replyLine?.sanPv[0]).toMatch(/#$/);
        expect(mistake.defenseLine?.sanPv[1]).not.toMatch(/#$/);
      }
    } finally {
      pool.dispose();
      rmSync(dirname(path), { recursive: true, force: true });
    }
  }, 60_000);
});

describe('resistance and accuracy', () => {
  it.each([
    ['w', '1. O-O', 'e1g1', 'e1h1', 'e8g8', 'e8h8'],
    ['w', '1. O-O-O', 'e1c1', 'e1a1', 'e8g8', 'e8h8'],
    ['b', '1... O-O', 'e8g8', 'e8h8', 'e1c1', 'e1a1'],
    ['b', '1... O-O-O', 'e8c8', 'e8a8', 'e1c1', 'e1a1'],
  ])('recognizes both UCI castling conventions for %s %s', (turn, san, hop, rook, reply, canonicalReply) => {
    const [ply] = parseGame(`[FEN "r3k2r/pppppppp/8/8/8/8/PPPPPPPP/R3K2R ${turn} KQkq - 0 1"]\n\n${san}`).plies;
    const after = analysis(ply.fenAfter, turn === 'w' ? -300 : 300, reply);
    for (const [played, best] of [[rook, hop], [hop, rook]]) {
      const report = buildMoveReport({ ...ply, uci: played }, analysis(ply.fenBefore, 0, best), after, new Map());
      expect(report).toMatchObject({ wasBest: true, winDrop: 0, bestUci: rook, uci: rook });
      expect(report.replyLine?.uciPv).toEqual([canonicalReply]);
    }
  });

  it('does not conflate an ordinary rook move with castling', () => {
    const [ply] = parseGame('[FEN "7k/8/8/8/8/8/8/K3R3 w - - 0 1"]\n\n1. Rg1').plies;
    const move = buildMoveReport(ply, analysis(ply.fenBefore, 0, 'e1g1'),
      analysis(ply.fenAfter, 0, 'h8h7'), new Map());
    expect(move).toMatchObject({ wasBest: true, uci: 'e1g1', bestSan: 'Rg1' });
  });

  it('does not praise shortening unavoidable mate, or criticize equal resistance', () => {
    const [ply] = parseGame('[FEN "R2q1r1k/1p3Qpp/1n6/3P2pP/2PP2P1/1P6/2K5/5R2 b - - 0 29"]\n\n29... Qxa8').plies;
    const before = analysis(ply.fenBefore, 0, 'd8e8');
    const after = analysis(ply.fenAfter, 0, 'f7f8', 'a8f8', 'f1f8');
    before.lines[0].eval = { mate: 3 };
    after.lines[0].eval = { mate: 2 };
    expect(buildMoveReport(ply, before, after, new Map()).classification).toBe('inaccuracy');
    before.lines[0].eval = { mate: 2 };
    expect(buildMoveReport(ply, before, after, new Map()).classification).toBe('best');
    before.lines[0].eval = { cp: 1000 };
    expect(buildMoveReport(ply, before, after, new Map()).classification).toBe('inaccuracy');
  });

  it('rechecks only the two largest contradictions, even for quiet engine recommendations', () => {
    const game = parseGame('1. e4 e5 2. Nf3');
    const positions = game.fens.map((fen, i) =>
      analysis(fen, [0, -150, 200, -300][i], game.plies[i]?.uci ?? 'b8c6'));
    expect(checksToVerify(game, positions)).toEqual([2, 1]);
    positions[3].lines[0].eval = { mate: -2 };
    expect(checksToVerify(game, positions)).toEqual([1, 0]);
  });

  it('weights sharp positions, handles zero accuracy and respects the actual starting color', () => {
    const quiet = { color: 'black' as const, accuracy: 100, evalBefore: { cp: 0 }, winPercentAfter: 50 };
    const sharp = { ...quiet, accuracy: 50, winPercentAfter: 85 };
    const other = { ...quiet, color: 'white' as const };
    expect(gameAccuracy([quiet, other, sharp], 'white')).toBe(100);
    expect(gameAccuracy([quiet, other, sharp], 'black')).toBeLessThan(65);
    expect(gameAccuracy([quiet, other, { ...sharp, accuracy: 0 }], 'black')).toBeLessThan(5);
    expect(gameAccuracy([quiet], 'black')).toBe(100);
  });
});
