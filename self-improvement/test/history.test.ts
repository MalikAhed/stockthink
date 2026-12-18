import { dirname } from 'node:path';
import { rmSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { parseUci } from 'chessops/util';
import type { NormalMove } from 'chessops/types';
import { parseGame } from '@backend/analysis/pgn';
import { branchPosition, repetitionHistory } from '@backend/analysis/draw';
import { classifyMove } from '@backend/analysis/classify';
import { checksToVerify, reconcileMate } from '@backend/analysis/refine';
import { winPercent } from '@backend/analysis/winprob';
import { buildMoveReport, type MoveReport } from '@backend/analysis/report';
import { mateReplies } from '@backend/lesson';
import { Engine, type PositionAnalysis } from '@backend/engine/engine';
import { disposeLive, liveMoveReport, seedLiveAnalysis } from '@backend/live';
import { ChildProcessTransport, setupEngineFiles } from './helpers/transport';

function position(fen: string, cp: number, ...pvUci: string[]): PositionAnalysis {
  return { fen, terminal: false, bestmoveUci: pvUci[0], lines: [
    { depth: 14, multipv: 1, pvUci, eval: { cp } },
  ] };
}

const cycle = 'Nf3 Nf6 Ng1 Ng8 ';
const repeated = cycle.repeat(2);
const fifty = '[FEN "7k/8/8/8/8/8/6R1/4K3 w - - 99 51"]\n\n51. Rg3';

describe('game history', () => {
  it('counts the starting board, distinguishes a pending claim and retains a played continuation', () => {
    const pending = parseGame(repeated + 'e4 *');
    expect(pending.plies[7].claimableDraw).toBe('threefold');
    expect(pending.plies[7].drawReason).toBeUndefined();
    expect(pending.plies[8].claimableDraw).toBeUndefined();
    const history = repetitionHistory(pending);
    expect(history.get(pending.fens[7])).toContain('moves g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1');
    expect(history.has(pending.fens[8])).toBe(true);
    expect(history.has(pending.fens[9])).toBe(false);
    expect(parseGame(repeated + '1/2-1/2').plies.at(-1)?.drawReason).toBe('threefold');
    expect(parseGame('1. e4 e5 1/2-1/2').plies[1].drawReason).toBeUndefined();
  });

  it('distinguishes identical piece placement with changed rights or legal en passant', () => {
    const moves = '1. Rh2 Ka7 2. Rh1 Ka8 3. Rh2 Ka7 4. Rh1 Ka8 1/2-1/2';
    for (const fen of ['k7/8/8/8/8/8/8/4K2R w K - 0 1', 'k7/8/8/3pP3/8/8/8/4K2R w - d6 0 1']) {
      expect(parseGame('[FEN "' + fen + '"]\n\n' + moves).plies.at(-1)?.drawReason).toBeUndefined();
    }
  });

  it('applies fivefold and 75 moves automatically but gives checkmate priority', () => {
    expect(parseGame(cycle.repeat(4)).plies.at(-1)?.drawReason).toBe('fivefold');
    expect(() => parseGame(cycle.repeat(4) + 'e4')).toThrow(/automatic draw/);
    const auto = fifty.replace('99 51', '149 51');
    expect(parseGame(auto).plies[0].drawReason).toBe('seventy-five-move');
    const [mate] = parseGame('[FEN "7k/5K2/8/6Q1/8/8/8/8 w - - 149 90"]\n\n90. Qg7#').plies;
    expect(mate.drawReason).toBeUndefined();
    expect(mate.claimableDraw).toBeUndefined();
  });

  it('honors the FEN clock, resets on pawn moves and captures and discards continuations after a draw', () => {
    expect(parseGame(fifty).plies[0].claimableDraw).toBe('fifty-move');
    for (const san of ['g3', 'gxh3']) {
      const [ply] = parseGame('[FEN "7k/8/8/8/8/7r/6P1/4K3 w - - 99 51"]\n\n51. ' + san).plies;
      expect(ply.claimableDraw).toBeUndefined();
    }
    const [ply] = parseGame(fifty + ' 1/2-1/2').plies;
    const m = buildMoveReport(ply, position(ply.fenBefore, 0, 'g2g3', 'h8h7'),
      position(ply.fenAfter, 600, 'h8h7'));
    expect(m).toMatchObject({ drawReason: 'fifty-move', evalAfter: { cp: 0 }, winPercentAfter: 50 });
    expect(m.replyLine).toBeUndefined();
    expect(m.lines[0].sanPv).toEqual(['Rg3']);
  });

  it('does not call repeating into a draw best when a winning alternative was scored', () => {
    const [ply] = parseGame('[FEN "6nk/8/8/8/8/8/8/3QK1N1 w - - 0 1"]\n\n' + repeated + 'Nf3 1/2-1/2').plies.slice(-1);
    const before = position(ply.fenBefore, 800, 'g1f3', 'g8f6');
    before.lines.push({ depth: 14, multipv: 2, eval: { cp: 700 }, pvUci: ['d1d4'] });
    const m = buildMoveReport(ply, before, undefined, new Map());
    expect(m).toMatchObject({ drawReason: 'threefold', wasBest: false, bestUci: 'd1d4', classification: 'blunder' });
  });

  it('retains a forced capture and the resulting bare kings draw', () => {
    const [ply] = parseGame('[FEN "7k/6Q1/8/8/8/8/8/K7 b - - 0 1"]\n\n1... Kxg7').plies;
    const m = buildMoveReport(ply, position(ply.fenBefore, 0, 'h8g7'), undefined);
    expect(m.classification).toBe('forced');
    expect(m.facts).toContainEqual({ kind: 'draws_material' });
  });

  it('recognizes repetitions during exploration without forcing a draw on the third appearance', async () => {
    const game = parseGame(repeated);
    const ply = game.plies[7];
    try {
      seedLiveAnalysis(ply.fenBefore, position(ply.fenBefore, 20, 'f6g8'), game.fens.slice(0, 8));
      seedLiveAnalysis(ply.fenAfter, position(ply.fenAfter, 40, 'e2e4'), game.fens);
      const move = await liveMoveReport(ply.fenBefore, parseUci(ply.uci) as NormalMove, 8, game.fens.slice(0, 8));
      expect(move?.claimableDraw).toBe('threefold');
      expect(move?.replyLine?.sanPv[0]).toBe('e4');
    } finally { disposeLive(); }
  });

  it('reconstructs reversible history only, excluding castling and stale paths', () => {
    const game = parseGame('1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. O-O Ng8 5. Ng5 Nf6 6. Nf3');
    const fen = game.fens.at(-1)!;
    expect(branchPosition(fen, game.fens)).toEqual({
      key: `${game.fens[7]} moves f6g8 f3g5 g8f6 g5f3`, occurrences: 2,
    });
    expect(repetitionHistory(game).get(fen)).toBe(branchPosition(fen, game.fens).key);
    const wrong = [...game.fens];
    wrong[9] = wrong[8];
    expect(branchPosition(fen, wrong)).toEqual({ key: fen, occurrences: 1 });
    expect(branchPosition(fen, game.fens.slice(0, -1))).toEqual({ key: fen, occurrences: 1 });
  });

  it('sends distinct UCI histories for transpositions and reuses only the matching live search', async () => {
    const sent: string[] = [];
    vi.stubGlobal('Worker', class {
      onmessage!: (e: { data: string }) => void;
      postMessage(cmd: string) {
        if (cmd === 'uci') this.onmessage({ data: 'uciok' });
        if (cmd === 'isready') this.onmessage({ data: 'readyok' });
        if (cmd.startsWith('position')) sent.push(cmd);
        if (cmd.startsWith('go')) {
          const fen = sent.at(-1)!;
          const uci = (fen.includes(' moves ') ? fen.endsWith('f3g1') : fen.includes(' b ')) ? 'f6g8' : 'e2e4';
          this.onmessage({ data: `info depth 9 score cp 0 pv ${uci}` });
          this.onmessage({ data: `bestmove ${uci}` });
        }
      }
      terminate() {}
    });
    const a = parseGame(repeated);
    const b = parseGame('Nc3 Nc6 Nb1 Nb8 ' + cycle);
    const c = parseGame('Nf3 Nc6 Nc3 Nf6 Nb1 Nb8 Ng1 Ng8');
    const ply = a.plies[7];
    const review = (fens: string[]) => liveMoveReport(ply.fenBefore, parseUci(ply.uci) as NormalMove, 8, fens.slice(0, 8));
    try {
      expect(a.fens[7]).toBe(b.fens[7]);
      expect(a.fens[7]).toBe(c.fens[7]);
      expect((await review(a.fens))?.claimableDraw).toBe('threefold');
      expect((await review(b.fens))?.claimableDraw).toBe('threefold');
      expect((await review(c.fens))?.claimableDraw).toBeUndefined();
      await review(a.fens);
      expect(sent).toEqual([a, b, c].flatMap(game => {
        const history = repetitionHistory(game);
        return game.fens.slice(7).map(fen => 'position fen ' + (history.get(fen) ?? fen));
      }));
    } finally {
      disposeLive();
      vi.unstubAllGlobals();
    }
  });

  it('gives real Stockfish the repetition that saves Black in an otherwise lost position', async () => {
    const game = parseGame('[FEN "6nk/8/8/8/8/8/8/3QK1N1 w - - 0 1"]\n\n' + repeated);
    const fen = game.fens[7];
    const path = setupEngineFiles();
    const engine = new Engine(new ChildProcessTransport(path), { multiPv: 3 });
    try {
      await engine.init();
      const bare = await engine.analyze(fen, { nodes: 75000 });
      const reply = await engine.analyze(fen, { nodes: 75000, history: repetitionHistory(game) });
      expect(winPercent(bare.lines[0].eval)).toBeGreaterThan(90);
      expect(reply.bestmoveUci).toBe('f6g8');
      expect(Math.abs(reply.lines[0].eval.cp!)).toBeLessThan(5);
      // The live path must ignore a different line's cached FEN-only score.
      seedLiveAnalysis(fen, bare);
      vi.stubGlobal('Worker', class {
        onmessage!: (e: { data: string }) => void;
        worker = new ChildProcessTransport(path);
        constructor() { this.worker.onLine(data => this.onmessage({ data })); }
        postMessage(cmd: string) { this.worker.send(cmd); }
        terminate() { this.worker.terminate(); }
      });
      const live = await liveMoveReport(fen, parseUci('f6g8') as NormalMove, 8, game.fens.slice(0, 8));
      expect(live).toMatchObject({ wasBest: true, claimableDraw: 'threefold', evalBefore: reply.lines[0].eval });
    } finally {
      disposeLive();
      vi.unstubAllGlobals();
      engine.dispose();
      rmSync(dirname(path), { recursive: true, force: true });
    }
  }, 60_000);
});

describe('exceptional labels', () => {
  it('excludes stale alternatives when a search ends in a partial iteration', async () => {
    let line!: (raw: string) => void;
    const engine = new Engine({ onLine(cb) { line = cb; }, send() {}, terminate() {} });
    const job = engine.analyze(parseGame('1. e4').initialFen, { nodes: 75000 });
    line('info depth 1 multipv 2 score cp -400 pv d2d4');
    line('info depth 12 multipv 1 score cp 50 pv e2e4');
    line('bestmove e2e4');
    expect((await job).lines).toHaveLength(1);
    engine.dispose();
  });

  it('rechecks an engine choice contradicted by a longer forced mate, within the normal cap', () => {
    const game = parseGame('1. f3');
    const before = position(game.fens[0], 0, 'f2f3');
    const after = position(game.fens[1], 0, 'e7e5');
    after.lines[0].eval = { mate: -4 };
    expect(checksToVerify(game, [before, after])).toEqual([0]);
  });

  it('never substitutes a candidate that also permits immediate mate', () => {
    const [ply] = parseGame('[FEN "4r1k1/ppp2ppp/8/8/8/8/P4PPP/6K1 w - - 0 1"]\n\n1. a3').plies;
    const before = position(ply.fenBefore, 0, 'a2a3');
    const after = position(ply.fenAfter, 0, 'e8e1');
    after.lines[0].eval = { mate: -1 };
    before.lines.push({ depth: 14, multipv: 2, eval: { cp: -5 }, pvUci: ['a2a4'] });
    expect(reconcileMate(ply, before, after)).toBe(before);
    before.lines.push({ depth: 14, multipv: 3, eval: { cp: -10 }, pvUci: ['h2h3'] });
    const updated = reconcileMate(ply, before, after);
    expect(updated.bestmoveUci).toBe('h2h3');
    expect(updated.lines.map(l => l.pvUci[0])).toEqual(['h2h3', 'a2a3']);
  });

  it('does not reward search contradictions or lost positions as brilliant or great', () => {
    const [ply] = parseGame('1. e4').plies;
    const m = buildMoveReport(ply, position(ply.fenBefore, 300, 'e2e4'), position(ply.fenAfter, 0, 'e7e5'));
    expect(m.wasBest).toBe(true);
    expect(classifyMove({ ...m, facts: [{ kind: 'only_move' }] }, false)).toBe('best');
    expect(classifyMove({ ...m, facts: [{ kind: 'sacrifice', piece: 'bishop' }] }, false)).toBe('best');
    expect(classifyMove({ ...m, evalBefore: { cp: -600 }, winPercentAfter: 8,
      facts: [{ kind: 'only_move' }] }, false)).toBe('best');
  });
});

describe('complete mate coverage', () => {
  const report = (fenAfter: string) => ({
    color: 'black',
    fenAfter, evalAfter: { mate: 2 },
    replyLine: { eval: { mate: 2 }, uciPv: ['e2e6', 'f7f8', 'e6f7'], sanPv: ['Qxe6+', 'Kf8', 'Qf7#'] },
  } as MoveReport);

  it('proves both defenses in 000hf and rejects the same PV if Ke8 escapes', () => {
    const move = report('r1bq3r/pp1nbkp1/2p1p2p/8/2BP4/1PN3P1/P3QP1P/3R1RK1 w - - 0 20');
    const answers = mateReplies(move);
    expect(answers.map(line => line.label).sort()).toEqual(['Ke8', 'Kf8']);
    for (const line of answers) expect(line.sanPv.at(-1)).toMatch(/#$/);
    // Without Black's queen the king can get away. The reported PV is
    // still legal and ends in mate, but it no longer proves a forced win.
    expect(mateReplies(report(move.fenAfter.replace('r1bq3r', 'r1b4r')))).toEqual([]);
    expect(mateReplies({ ...move, claimableDraw: 'threefold' })).toEqual([]);
    expect(mateReplies({ ...move, drawReason: 'fivefold' })).toEqual([]);
    expect(mateReplies({ ...move, color: 'white' })).toEqual([]);
  });
});
