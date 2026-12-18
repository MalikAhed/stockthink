/** One lazy Stockfish worker and a bounded position cache per review. */
import { Chess, normalizeMove } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { makeSanAndPlay } from 'chessops/san';
import { makeUci } from 'chessops/util';
import type { NormalMove } from 'chessops/types';
import type { Ply } from './analysis/pgn';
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

/** Seed the cache with an analysis already computed by the game review. */
export function seedLiveAnalysis(fen: string, analysis: PositionAnalysis): void {
  if (cache.has(fen)) return;
  if (cache.size >= MAX_POSITIONS) cache.delete(cache.keys().next().value!);
  cache.set(fen, analysis);
}

/** Only jobs belonging to the current review may start or write to its cache. */
function analyzeLive(fen: string, signal: AbortSignal): Promise<PositionAnalysis> {
  const job = queue.then(async () => {
    signal.throwIfAborted();
    const hit = cache.get(fen);
    if (hit) return hit;
    try {
      if (!engine) {
        engine = new Engine(new WorkerTransport(ENGINE_URL), { multiPv: 3, hashMb: 16 });
        await engine.init();
        signal.throwIfAborted();
      }
      const analysis = await engine.analyze(fen, { nodes: LIVE_NODES });
      signal.throwIfAborted();
      seedLiveAnalysis(fen, analysis);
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
): Promise<MoveReport | null> {
  const pos = Chess.fromSetup(parseFen(fenBefore).unwrap()).unwrap();
  const move = normalizeMove(pos, rawMove) as NormalMove; // castling → king-takes-rook
  if (!pos.isLegal(move)) return null;
  const color = pos.turn;
  const after = pos.clone();
  const san = makeSanAndPlay(after, move);
  const fenAfter = makeFen(after.toSetup());
  const ply: Ply = {
    ply: plyIndex,
    moveNumber: pos.fullmoves,
    color,
    san,
    uci: makeUci(move),
    fenBefore,
    fenAfter,
    epdAfter: makeFen(after.toSetup(), { epd: true }),
  };
  const { signal } = session;
  const [beforeAnalysis, afterAnalysis, { buildMoveReport }] = await Promise.all([
    analyzeLive(fenBefore, signal),
    after.isEnd() ? undefined : analyzeLive(fenAfter, signal),
    import('./analysis/report'),
  ]);
  signal.throwIfAborted();
  const before = reconcileMate(ply, beforeAnalysis, afterAnalysis);
  const probe = defenseProbe(ply, before, afterAnalysis);
  // Fully cached exploration should stay instant without spawning a new worker.
  const defense = probe && (engine || cache.has(probe.fen))
    ? await optionalDefense(analyzeLive(probe.fen, signal), signal)
    : undefined;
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
