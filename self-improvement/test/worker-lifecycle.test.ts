import { afterEach, describe, expect, it, vi } from 'vitest';
import { Engine, parseInfo, type UciTransport } from '@backend/engine/engine';
import { EnginePool } from '@backend/engine/pool';
import { analyzeGame } from '@backend/analyze';
import { disposeLive, liveMoveReport } from '@backend/live';
import { INITIAL_FEN } from 'chessops/fen';

class Transport implements UciTransport {
  line!: (line: string) => void;
  fail!: (error: Error) => void;
  terminate = vi.fn();
  onLine(cb: typeof this.line) { this.line = cb; }
  onError(cb: typeof this.fail) { this.fail = cb; }
  send(cmd: string) {
    if (cmd === 'uci') this.line('uciok');
    if (cmd === 'isready') this.line('readyok');
    // A pending search never responds unless the test provides a line.
  }
}

afterEach(() => {
  disposeLive();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('worker lifecycle', () => {
  it('cleans up a partially initialized pool', async () => {
    const first = new Transport();
    let n = 0;
    await expect(EnginePool.create(() => {
      if (n++ > 0) throw new Error('Worker unavailable');
      return first;
    }, 2)).rejects.toThrow('Worker unavailable');
    expect(first.terminate).toHaveBeenCalledOnce();
  });

  it('aborts all active workers immediately without publishing stale progress', async () => {
    const transports = [new Transport(), new Transport()];
    let n = 0;
    const pool = await EnginePool.create(() => transports[n++], 2);
    const ctrl = new AbortController();
    const progress = vi.fn();
    const pending = pool.analyzeAll([INITIAL_FEN, INITIAL_FEN], {}, progress, ctrl.signal);
    ctrl.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    pool.dispose();
    for (const t of transports) {
      expect(t.terminate).toHaveBeenCalledOnce();
      t.line('bestmove e2e4');
    }
    expect(progress).not.toHaveBeenCalled();
  });

  it('reports worker errors immediately and prevents a timed-out search being reused', async () => {
    vi.useFakeTimers();
    const transport = new Transport();
    const engine = new Engine(transport);
    const pending = engine.analyze(INITIAL_FEN, {});
    await expect(engine.analyze(INITIAL_FEN, {})).rejects.toThrow(/busy/);
    vi.advanceTimersByTime(120_000);
    await expect(pending).rejects.toThrow(/timed out/);
    await expect(engine.analyze(INITIAL_FEN, {})).rejects.toThrow(/stopped/);
    const next = new Transport();
    const job = new Engine(next).analyze(INITIAL_FEN, {});
    next.fail(new Error('Worker crashed'));
    await expect(job).rejects.toThrow(/crashed/);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('ignores invalid/bounded scores and prioritizes the returned best move', async () => {
    expect(parseInfo('info depth 4 score cp abc pv e2e4', 'white')).toBeNull();
    expect(parseInfo('info depth 4 multipv 2 score cp 300 lowerbound pv e2e4', 'white')).toBeNull();
    const transport = new Transport();
    const engine = new Engine(transport);
    const pending = engine.analyze(INITIAL_FEN, {});
    transport.line('info depth 8 multipv 1 score cp 8 pv d2d4');
    transport.line('info depth 8 multipv 2 score cp 12 pv e2e4');
    transport.line('bestmove e2e4');
    expect((await pending).lines[0]).toMatchObject({ multipv: 1, eval: { cp: 12 }, pvUci: ['e2e4'] });
    engine.dispose();
  });

  it('preserves a scored candidate when a final bound reorders the MultiPV slots', async () => {
    const transport = new Transport();
    const engine = new Engine(transport);
    const pending = engine.analyze(INITIAL_FEN, {});
    transport.line('info depth 9 multipv 1 score cp 20 pv d2d4');
    transport.line('info depth 9 multipv 2 score cp 15 pv e2e4 e7e5');
    transport.line('info depth 10 multipv 1 score cp 40 lowerbound pv e2e4');
    transport.line('info depth 9 multipv 2 score cp 20 pv d2d4');
    transport.line('bestmove e2e4');
    const result = await pending;
    expect(result.lines[0]).toMatchObject({ eval: { cp: 15 }, pvUci: ['e2e4', 'e7e5'] });
    expect(result.lines[1].pvUci).toEqual(['d2d4']);
    engine.dispose();
  });

  it('does not spawn a live worker from a queued request belonging to a closed review', async () => {
    const worker = vi.fn();
    vi.stubGlobal('Worker', worker);
    const pending = liveMoveReport(INITIAL_FEN, { from: 12, to: 28 }, 1);
    disposeLive();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(worker).not.toHaveBeenCalled();
  });

  it('cancels while the WASM loader is still initializing', async () => {
    const terminate = vi.fn();
    vi.stubGlobal('Worker', class { postMessage() {} terminate = terminate; });
    const ctrl = new AbortController();
    const pending = analyzeGame('1. e4', 'fast', vi.fn(), ctrl.signal);
    ctrl.abort();
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    expect(terminate).toHaveBeenCalled();
  });

  it('limits concurrency on small devices and preserves local-only PGN analysis', async () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 16, deviceMemory: 8 });
    expect(EnginePool.suggestedSize()).toBe(2);
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 2 });
    expect(EnginePool.suggestedSize()).toBe(1);
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const sent: string[] = [];
    vi.stubGlobal('Worker', class {
      onmessage!: (event: { data: string }) => void;
      white = true;
      postMessage(cmd: string) {
        sent.push(cmd);
        if (cmd === 'uci') this.onmessage({ data: 'uciok' });
        if (cmd === 'isready') this.onmessage({ data: 'readyok' });
        if (cmd.startsWith('position')) this.white = cmd.includes(' w ');
        if (cmd.startsWith('go')) {
          const move = this.white ? 'e2e4' : 'e7e5';
          this.onmessage({ data: `info depth 7 score cp 10 pv ${move}` });
          this.onmessage({ data: `bestmove ${move}` });
        }
      }
      terminate() {}
    });
    const result = await analyzeGame('1. e4', 'fast', vi.fn());
    expect(result.moves[0].replyLine?.sanPv).toEqual(['e5']);
    expect(sent).toContain('setoption name Hash value 16');
    expect(fetch).not.toHaveBeenCalled();
  });
});
