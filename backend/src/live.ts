/** One lazy Stockfish worker and a bounded position cache per review. */
import { Chess, normalizeMove } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { makeSanAndPlay } from 'chessops/san';
import { makeUci, parseUci } from 'chessops/util';
import type { NormalMove } from 'chessops/types';
import type { Ply } from './analysis/pgn';
import { branchPosition, drawStatus, positionKey } from './analysis/draw';
import type { MoveReport } from './analysis/report';
import { reconcileMate } from './analysis/refine';
import { defenseProbe, optionalDefense } from './analysis/defense';
import { Engine, WorkerTransport, type PositionAnalysis } from './engine/engine';

const LIVE_NODES = 75_000;
const MAX_POSITIONS = 128;
const ENGINE_URL = `${import.meta.env.BASE_URL}engine/stockfish-18-lite-single.js`;

let engine: Engine | undefined;
let queue: Promise<unknown> = Promise.resolve();
let session = new AbortController();
const cache = new Map<string, PositionAnalysis>();

function remember(key: string, analysis: PositionAnalysis): void {
  if (cache.has(key)) return;
  if (cache.size >= MAX_POSITIONS) cache.delete(cache.keys().next().value!);
  cache.set(key, analysis);
}

/** Use the seed's own history, which may differ from the line being tried. */
export function seedLiveAnalysis(
  fen: string, analysis: PositionAnalysis, previousFens: readonly string[] = [],
): void {
  if (fen !== analysis.fen || (previousFens.length && previousFens.at(-1) !== fen)) return;
  remember(branchPosition(fen, previousFens).key, analysis);
}

/** Only jobs belonging to the current review may start or write to its cache. */
function analyzeLive(fen: string, key: string, signal: AbortSignal): Promise<PositionAnalysis> {
  const job = queue.then(async () => {
    signal.throwIfAborted();
    const hit = cache.get(key);
    if (hit) return hit;
    try {
      if (!engine) {
        engine = new Engine(new WorkerTransport(ENGINE_URL), { multiPv: 3, hashMb: 16 });
        await engine.init();
        signal.throwIfAborted();
      }
      const history = key === fen ? undefined : new Map([[fen, key]]);
      const analysis = await engine.analyze(fen, { nodes: LIVE_NODES, history });
      signal.throwIfAborted();
      remember(key, analysis);
      return analysis;
    } catch (error) {
      // A failed worker can be recreated on the next attempt. An old
      // session's error must never close the next game's worker.
      if (!signal.aborted) {
        engine?.dispose();
        engine = undefined;
      }
      throw error;
    }
  });
  queue = job.catch(() => undefined);
  return job;
}

/** Use the same facts, classification and explanations as a PGN review. */
export async function liveMoveReport(
  fenBefore: string,
  rawMove: NormalMove,
  plyIndex: number,
  /** Positions on this branch only, including the initial and current FEN. */
  previousFens: readonly string[] = [],
): Promise<MoveReport | null> {
  const pos = Chess.fromSetup(parseFen(fenBefore).unwrap()).unwrap();
  const move = normalizeMove(pos, rawMove) as NormalMove; // castling → king-takes-rook
  if (pos.halfmoves >= 150 || pos.isEnd() || !pos.isLegal(move)) return null;
  const color = pos.turn;
  const after = pos.clone();
  const san = makeSanAndPlay(after, move);
  const fenAfter = makeFen(after.toSetup());
  const epdAfter = positionKey(fenAfter);
  const path = previousFens.at(-1) === fenBefore ? previousFens : [fenBefore];
  const current = branchPosition(fenBefore, path);
  if (current.occurrences >= 5) return null;
  const next = branchPosition(fenAfter, [...path, fenAfter]);
  const ply: Ply = {
    ply: plyIndex,
    moveNumber: pos.fullmoves,
    color,
    san,
    uci: makeUci(move),
    fenBefore,
    fenAfter,
    epdAfter,
    ...drawStatus(after, next.occurrences),
  };
  const { signal } = session;
  const [beforeAnalysis, afterAnalysis, { buildMoveReport }] = await Promise.all([
    analyzeLive(fenBefore, current.key, signal),
    after.isEnd() || ply.drawReason ? undefined : analyzeLive(fenAfter, next.key, signal),
    import('./analysis/report'),
  ]);
  signal.throwIfAborted();
  const before = reconcileMate(ply, beforeAnalysis, afterAnalysis);
  const probe = defenseProbe(ply, before, afterAnalysis);
  let defense: PositionAnalysis | undefined;
  if (probe) {
    // The probe follows the best alternative, not the move just played.
    const candidate = pos.clone();
    candidate.play(parseUci(before.lines[0].pvUci[0])!); // Already replayed by defenseProbe.
    const branch = branchPosition(probe.fen, [...path, makeFen(candidate.toSetup()), probe.fen]);
    if (branch.occurrences < 3 && (engine || cache.has(branch.key)))
      defense = await optionalDefense(analyzeLive(probe.fen, branch.key, signal), signal);
  }
  signal.throwIfAborted();
  return buildMoveReport(ply, before, afterAnalysis, undefined, false, defense);
}

/** Cancel active and queued work when leaving the review. */
export function disposeLive(): void {
  session.abort();
  session = new AbortController();
  engine?.dispose();
  engine = undefined;
  queue = Promise.resolve();
  cache.clear();
}
