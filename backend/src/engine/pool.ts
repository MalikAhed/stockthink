/**
 * Independent, single-threaded Stockfish workers. Each worker claims the
 * next position when it finishes, with no shared-memory requirements.
 */
import {
  Engine,
  type EngineOptions,
  type PositionAnalysis,
  type SearchLimits,
  type UciTransport,
} from './engine';

export interface PoolProgress {
  done: number;
  total: number;
  /** Index of the position that just finished. */
  index: number;
  analysis: PositionAnalysis;
}

export class EnginePool {
  private engines: Engine[] = [];

  private constructor() {}

  static async create(
    makeTransport: () => UciTransport,
    size: number,
    opts: EngineOptions = {},
    signal?: AbortSignal,
  ): Promise<EnginePool> {
    if (!Number.isInteger(size) || size < 1) throw new RangeError('Invalid worker count');
    signal?.throwIfAborted();
    const pool = new EnginePool();
    const abort = () => pool.dispose();
    signal?.addEventListener('abort', abort);
    try {
      for (let i = 0; i < size; i++) pool.engines.push(new Engine(makeTransport(), opts));
      await Promise.all(pool.engines.map(e => e.init()));
      signal?.throwIfAborted();
      return pool;
    } catch (error) {
      // A failed worker must not strand the rest of a partially built pool.
      pool.dispose();
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }

  /** Leave a core for rendering and limit WASM heaps on memory-constrained devices. */
  static suggestedSize(): number {
    const device = typeof navigator === 'undefined'
      ? undefined
      : navigator as Navigator & { deviceMemory?: number };
    const cores = device?.hardwareConcurrency ?? 4;
    const memory = device?.deviceMemory;
    const cap = memory !== undefined && memory <= 2 ? 1 : 2;
    return Math.max(1, Math.min(cap, cores - 1));
  }

  /** Results stay in input order. Aborting terminates this pool immediately. */
  async analyzeAll(
    fens: string[],
    limits: SearchLimits,
    onProgress?: (p: PoolProgress) => void,
    signal?: AbortSignal,
  ): Promise<PositionAnalysis[]> {
    signal?.throwIfAborted();
    if (!this.engines.length) throw new Error('Engine pool is disposed');
    const results: PositionAnalysis[] = new Array(fens.length);
    let next = 0;
    let done = 0;
    const abort = () => this.dispose();
    signal?.addEventListener('abort', abort);
    const runOn = async (engine: Engine): Promise<void> => {
      while (next < fens.length) {
        signal?.throwIfAborted();
        const index = next++;
        const analysis = await engine.analyze(fens[index], limits);
        signal?.throwIfAborted();
        results[index] = analysis;
        done++;
        onProgress?.({ done, total: fens.length, index, analysis });
      }
    };

    try {
      await Promise.all(this.engines.map(runOn));
      signal?.throwIfAborted();
      return results;
    } catch (error) {
      this.dispose();
      throw error;
    } finally {
      signal?.removeEventListener('abort', abort);
    }
  }

  dispose(): void {
    for (const e of this.engines) e.dispose();
    this.engines = [];
  }
}
