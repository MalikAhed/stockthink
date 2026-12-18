/**
 * UCI engine wrapper for Stockfish WASM.
 *
 * Protocol patterns follow lichess lila's ui/lib/src/ceval/protocol.ts
 * (re-implemented): one search in flight per engine, info-line parsing,
 * side-to-move → white-POV score normalization at the parse layer.
 *
 * The transport is abstracted so the browser uses a Web Worker and tests
 * can use a Node child process running the same engine binary.
 */
import { type EvalScore, toWhitePov } from '../analysis/winprob';

export interface UciTransport {
  send(cmd: string): void;
  /** Register the single line listener (one UCI output line per call). */
  onLine(cb: (line: string) => void): void;
  onError?(cb: (error: Error) => void): void;
  terminate(): void;
}

/** Browser transport: the stockfish .js loader run as a Web Worker. */
export class WorkerTransport implements UciTransport {
  private worker: Worker;
  constructor(scriptUrl: string) {
    this.worker = new Worker(scriptUrl);
  }
  send(cmd: string): void {
    this.worker.postMessage(cmd);
  }
  onLine(cb: (line: string) => void): void {
    this.worker.onmessage = (e: MessageEvent<string>) => cb(e.data);
  }
  onError(cb: (error: Error) => void): void {
    this.worker.onerror = event => cb(new Error(event.message || 'Stockfish could not start'));
    this.worker.onmessageerror = () => cb(new Error('Could not read Stockfish output'));
  }
  terminate(): void {
    this.worker.terminate();
  }
}

export interface SearchLimits {
  depth?: number;
  movetime?: number;
  nodes?: number;
  /** Canonical starting FEN plus legal reversible moves, keyed by final FEN. */
  history?: ReadonlyMap<string, string>;
}

export interface EngineLine {
  multipv: number;
  depth: number;
  /** White-POV score. */
  eval: EvalScore;
  /** Principal variation in UCI long algebraic ("e2e4"), from this position. */
  pvUci: string[];
}

export interface PositionAnalysis {
  fen: string;
  /** Sorted by multipv index; [0] is the engine's best line. May be empty if terminal. */
  lines: EngineLine[];
  bestmoveUci: string | null;
  /** True when the position has no legal moves (mate/stalemate). */
  terminal: boolean;
  /**
   * White-POV eval of the FIRST (shallowest) completed mainline iteration.
   * |shallow − deep| is the per-position volatility margin: a divergence
   * beyond ~60–70cp marks a tactically volatile position whose static
   * features are about to be overturned (arXiv:2412.17948 quiet-position
   * filter, inverted).
   */
  shallowEval?: EvalScore;
  /** Additional evidence used to revise the initial result, if any. */
  verification?: 'forced-mate' | 'deeper-search';
}

export interface EngineOptions {
  multiPv?: number;
  hashMb?: number;
}

const sideToMove = (fen: string): 'white' | 'black' =>
  fen.split(' ')[1] === 'b' ? 'black' : 'white';

export class Engine {
  private transport: UciTransport;
  private lineHandler: ((line: string) => void) | null = null;
  private rejectPending: ((error: Error) => void) | null = null;
  private closed = false;
  readonly multiPv: number;

  constructor(transport: UciTransport, opts: EngineOptions = {}) {
    this.transport = transport;
    this.multiPv = opts.multiPv ?? 2;
    transport.onLine(line => this.lineHandler?.(line));
    transport.onError?.(error => this.dispose(error));
    this.optionCmds = [
      'setoption name UCI_AnalyseMode value true',
      `setoption name MultiPV value ${this.multiPv}`,
      `setoption name Hash value ${opts.hashMb ?? 16}`,
      'setoption name UCI_Chess960 value true',
    ];
  }

  private optionCmds: string[];

  /** A late response from an abandoned search must never settle a new one. */
  private request<T>(
    commands: string[],
    timeout: number,
    onLine: (line: string, finish: (result: T) => void) => void,
  ): Promise<T> {
    if (this.closed) return Promise.reject(new Error('Stockfish worker has stopped'));
    if (this.lineHandler) return Promise.reject(new Error('Stockfish is busy'));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.dispose(new Error('Stockfish timed out')), timeout);
      const clear = () => {
        clearTimeout(timer);
        this.lineHandler = null;
        this.rejectPending = null;
      };
      this.rejectPending = error => { clear(); reject(error); };
      const finish = (result: T) => { clear(); resolve(result); };
      this.lineHandler = line => {
        try {
          onLine(line, finish);
        } catch (error) {
          this.dispose(error instanceof Error ? error : new Error(String(error)));
        }
      };
      try {
        for (const cmd of commands) this.transport.send(cmd);
      } catch (error) {
        this.dispose(error instanceof Error ? error : new Error(String(error)));
      }
    });
  }

  /** UCI handshake; resolves when the engine is ready to search. */
  init(): Promise<void> {
    return this.request<void>(['uci'], 30_000, (line, finish) => {
      if (line === 'uciok') {
        for (const cmd of this.optionCmds) this.transport.send(cmd);
        this.transport.send('isready');
      } else if (line === 'readyok') finish();
    });
  }

  /** Resolve on bestmove with the deepest scored line per MultiPV slot. */
  analyze(
    fen: string,
    limits: SearchLimits,
    onDepth?: (depth: number, best: EngineLine) => void,
  ): Promise<PositionAnalysis> {
    const stm = sideToMove(fen);
    const lines = new Map<number, EngineLine>();
    // A node cap can cut off an iteration after the engine has reordered
    // MultiPV slots. Preserve the exact score for each root move as well.
    const scored = new Map<string, EngineLine>();
    let shallow: EngineLine | undefined;
    const go = limits.nodes !== undefined
      ? `go nodes ${limits.nodes}`
      : limits.movetime !== undefined
        ? `go movetime ${limits.movetime}`
        : `go depth ${limits.depth ?? 14}`;

    // Reset search history between positions. Otherwise the pool's scheduling
    // changes evaluations even at identical node budgets.
    return this.request<PositionAnalysis>(
      ['ucinewgame', `position fen ${limits.history?.get(fen) ?? fen}`, go],
      Math.max(120_000, (limits.movetime ?? 0) * 4),
      (raw, finish) => {
        if (raw.startsWith('info ')) {
          const line = parseInfo(raw, stm);
          if (!line) return;
          if (line.multipv === 1 && shallow === undefined) shallow = line;
          const root = line.pvUci[0];
          const last = scored.get(root);
          if (!last || last.depth < line.depth ||
              (last.depth === line.depth && last.pvUci.length <= line.pvUci.length))
            scored.set(root, line);
          const prev = lines.get(line.multipv);
          if (!prev || line.depth >= prev.depth) lines.set(line.multipv, line);
          if (line.multipv === 1 && (!prev || line.depth > prev.depth))
            onDepth?.(line.depth, line);
        } else if (raw.startsWith('bestmove ')) {
          const best = raw.split(/\s+/)[1];
          const terminal = best === '(none)' || best === '0000';
          const ranked = [...lines.values()].sort((a, b) => a.multipv - b.multipv);
          // Never attach a lower/upper bound to a different move. If bestmove
          // has never received an exact score, use the last scored PV1.
          const exact = scored.get(best);
          const main = lines.get(1);
          // An opening iteration's score can be wildly out of date. Accept
          // at most a single depth of lag from an interrupted iteration.
          const principal = exact && (!main || exact.depth >= main.depth - 1) ? exact : main;
          if (!terminal && !principal)
            throw new Error('Stockfish returned no scored variation');
          const result: EngineLine[] = [];
          if (principal && !terminal) {
            result.push({ ...principal, multipv: 1 });
            for (const line of ranked) {
              if (result.length >= this.multiPv) break;
              // A left-over opening iteration is not evidence for an
              // only-move claim against a fully searched principal line.
              if (Math.abs(line.depth - principal.depth) > 1) continue;
              if (result.some(other => other.pvUci[0] === line.pvUci[0])) continue;
              result.push({ ...line, multipv: result.length + 1 });
            }
          }
          finish({
            fen, lines: result,
            bestmoveUci: result[0]?.pvUci[0] ?? null,
            terminal,
            shallowEval: shallow?.eval,
          });
        }
      },
    );
  }

  dispose(error: Error = new DOMException('Analysis aborted', 'AbortError')): void {
    if (this.closed) return;
    this.closed = true;
    this.rejectPending?.(error);
    this.transport.terminate();
  }
}

/**
 * Parse one `info …` line into an EngineLine (white POV), or null when the
 * line carries no usable pv/score (bound-only lines, currmove chatter…).
 */
export function parseInfo(raw: string, stm: 'white' | 'black'): EngineLine | null {
  const parts = raw.trim().split(/\s+/);
  let depth = 0;
  let multipv = 1;
  let isMate = false;
  let score: number | undefined;
  let bound = false;
  let pv: string[] = [];

  for (let i = 1; i < parts.length; i++) {
    switch (parts[i]) {
      case 'depth':
        depth = parseInt(parts[++i]);
        break;
      case 'multipv':
        multipv = parseInt(parts[++i]);
        break;
      case 'score':
        if (parts[i + 1] !== 'mate' && parts[i + 1] !== 'cp') return null;
        isMate = parts[++i] === 'mate';
        score = Number(parts[++i]);
        if (parts[i + 1] === 'lowerbound' || parts[i + 1] === 'upperbound') {
          bound = true;
          i++;
        }
        break;
      case 'pv':
        pv = parts.slice(i + 1);
        i = parts.length;
        break;
    }
  }

  if (score === undefined || !Number.isInteger(score) || pv.length === 0) return null;
  if (isMate && score === 0) return null; // "mate 0" = game over, skip like lila
  if (bound || !(depth > 0) || !(multipv > 0)) return null;

  const povEval: EvalScore = isMate ? { mate: score } : { cp: score };
  return { multipv, depth, eval: toWhitePov(stm, povEval), pvUci: pv };
}
