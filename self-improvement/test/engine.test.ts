/**
 * Integration tests: drive the REAL Stockfish 18 Lite WASM binary through our
 * UCI protocol layer, using a Node child-process transport in place of the
 * browser Worker (same engine file, same line protocol).
 */
import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Engine, parseInfo } from '@backend/engine/engine';
import { parseGame } from '@backend/analysis/pgn';
import { buildReport } from '@backend/analysis/report';
import { checksToVerify } from '@backend/analysis/refine';
import { EnginePool } from '@backend/engine/pool';
import { ChildProcessTransport, setupEngineFiles } from './helpers/transport';

let enginePath: string;
afterAll(() => {
  if (enginePath) rmSync(dirname(enginePath), { recursive: true, force: true });
});
beforeAll(() => {
  enginePath = setupEngineFiles();
});

describe('parseInfo', () => {
  const raw =
    'info depth 12 seldepth 20 multipv 2 score cp -9 nodes 177263 nps 135833 time 1305 pv c6b4 c2c3';
  it('parses depth, multipv, score, pv', () => {
    const line = parseInfo(raw, 'white')!;
    expect(line).toMatchObject({ multipv: 2, depth: 12, eval: { cp: -9 } });
    expect(line.pvUci).toEqual(['c6b4', 'c2c3']);
  });
  it('negates score for black to move (white POV)', () => {
    expect(parseInfo(raw, 'black')!.eval).toEqual({ cp: 9 });
  });
  it('skips mate 0 and bound-only mainlines', () => {
    expect(parseInfo('info depth 5 score mate 0 pv e2e4', 'white')).toBeNull();
    expect(parseInfo('info depth 9 multipv 1 score cp 30 lowerbound pv e2e4', 'white')).toBeNull();
  });
});

describe('Engine (real Stockfish 18 WASM)', () => {
  let engine: Engine;
  beforeAll(async () => {
    engine = new Engine(new ChildProcessTransport(enginePath), { multiPv: 2, hashMb: 32 });
    await engine.init();
  }, 60_000);
  afterAll(() => engine.dispose());

  it('analyzes the start position with two lines, near-equal eval', async () => {
    const a = await engine.analyze(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      { depth: 10 },
    );
    expect(a.terminal).toBe(false);
    expect(a.lines.length).toBe(2);
    expect(a.bestmoveUci).toMatch(/^[a-h][1-8][a-h][1-8]$/);
    expect(Math.abs(a.lines[0].eval.cp ?? 0)).toBeLessThan(120);
  }, 60_000);

  it('reproduces a fixed-node result after an unrelated search on the same worker', async () => {
    const start = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';
    const budget = { nodes: 30_000 };
    const first = await engine.analyze(start, budget);
    await engine.analyze('rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1', budget);
    expect(await engine.analyze(start, budget)).toEqual(first);
  }, 60_000);

  it('reports white POV mate for a back-rank mate in 1 (white to move)', async () => {
    const a = await engine.analyze('6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1', { depth: 12 });
    expect(a.lines[0].eval.mate).toBe(1);
    expect(a.bestmoveUci).toBe('a1a8');
  }, 60_000);

  it('reports positive white mate when BLACK to move is getting mated (POV flip)', async () => {
    // Ladder mate: Ra6 + Rb7 vs lone king — any black move, then Ra8#.
    const a = await engine.analyze('6k1/1R6/R7/8/8/8/8/6K1 b - - 0 1', { depth: 14 });
    expect(a.lines[0].eval.mate).toBeGreaterThan(0); // white POV
  }, 60_000);

  it('flags checkmated positions as terminal', async () => {
    const a = await engine.analyze('R5k1/5ppp/8/8/8/8/8/6K1 b - - 0 1', { depth: 5 });
    expect(a.terminal).toBe(true);
    expect(a.bestmoveUci).toBeNull();
  }, 60_000);
});

describe('EnginePool', () => {
  it('finishes the example PGN even when the node cap reorders the last MultiPV slots', async () => {
    const pool = await EnginePool.create(() => new ChildProcessTransport(enginePath), 1, {
      multiPv: 3,
      hashMb: 16,
    });
    try {
      const game = parseGame('1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0');
      const results = await pool.analyzeAll(game.fens, { nodes: 75_000 });
      expect(results).toHaveLength(8);
      expect(results[3].lines[0].pvUci[0]).toBe(results[3].bestmoveUci);
      expect(results[6].lines[0].eval.mate).toBe(1);
      expect(results[7].terminal).toBe(true);
    } finally {
      pool.dispose();
    }
  }, 60_000);

  it('verifies a disputed check and rejects a line that walks into forced mate', async () => {
    const game = parseGame('[FEN "4kb1r/p2r1ppp/4qn2/1B2p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 2 15"]\n\n15. Bxd7+ Nxd7');
    const pool = await EnginePool.create(() => new ChildProcessTransport(enginePath), 1, {
      multiPv: 3,
      hashMb: 16,
    });
    try {
      const analyses = await pool.analyzeAll(game.fens, { nodes: 75_000 });
      const indices = checksToVerify(game, analyses);
      expect(indices).toEqual([0]);
      const [verified] = await pool.analyzeAll([game.initialFen], { nodes: 200_000 });
      analyses[0] = verified;
      const [check, reply] = buildReport(game, analyses).moves;
      expect(check.bestSan).toBe('Bxd7+');
      expect(check.winDrop).toBe(0);
      expect(check.replyLine?.sanPv[0]).toBe('Qxd7');
      expect(reply.bestSan).toBe('Qxd7');
      expect(reply.verification).toBe('forced-mate');
      expect(reply.replyLine?.sanPv).toEqual(['Qb8+', 'Nxb8', 'Rd8#']);
      expect(reply.facts).toContainEqual(expect.objectContaining({ kind: 'allows_mate', mateIn: 2 }));
    } finally {
      pool.dispose();
    }
  }, 60_000);

  it('analyzes multiple positions in input order across 2 engines', async () => {
    const pool = await EnginePool.create(() => new ChildProcessTransport(enginePath), 2, {
      multiPv: 2,
      hashMb: 32,
    });
    const fens = [
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1',
      '6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1',
    ];
    const seen: number[] = [];
    const results = await pool.analyzeAll(fens, { depth: 10 }, p => seen.push(p.index));
    pool.dispose();
    expect(results).toHaveLength(3);
    expect(results[2].lines[0].eval.mate).toBe(1); // order preserved
    expect(seen.sort()).toEqual([0, 1, 2]);
  }, 120_000);
});
