/** Browser-side orchestration: PGN → local Stockfish workers → game review. */
import { parseGame } from './analysis/pgn';
import { repetitionHistory } from './analysis/draw';
import { checksToVerify } from './analysis/refine';
import { defenseProbes, optionalDefense } from './analysis/defense';
import type { GameReport, MoveReport } from './analysis/report';
import { WorkerTransport } from './engine/engine';
import { EnginePool } from './engine/pool';

export type Tier = 'fast' | 'standard' | 'deep';

// Search a fixed number of nodes so a slower device still gets the same budget.
const TIER_NODES: Record<Tier, number> = {
  fast: 75_000,
  standard: 200_000,
  deep: 500_000,
};

export type AnnotatedMove = MoveReport;

export interface AnnotatedReport extends GameReport {
  initialFen: string;
}

const ENGINE_URL = `${import.meta.env.BASE_URL}engine/stockfish-18-lite-single.js`;

export async function analyzeGame(
  pgnText: string,
  tier: Tier,
  onProgress: (done: number, total: number) => void,
  signal?: AbortSignal,
): Promise<AnnotatedReport> {
  signal?.throwIfAborted();
  const game = parseGame(pgnText);
  const history = repetitionHistory(game);
  const pool = await EnginePool.create(
    () => new WorkerTransport(ENGINE_URL),
    Math.min(game.fens.length, EnginePool.suggestedSize()),
    { multiPv: 3, hashMb: 16 },
    signal,
  );
  try {
    onProgress(0, game.fens.length);
    // Load the bundled opening book during the search. Looking up each FEN
    // on a public explorer leaked positions and stalled reviews when offline.
    const [analyses, { buildInteractiveReport }] = await Promise.all([
      pool.analyzeAll(
        game.fens,
        { nodes: TIER_NODES[tier], history },
        p => {
          // Only show completion after verification and report generation.
          if (p.done < p.total) onProgress(p.done, p.total);
        },
        signal,
      ),
      import('./analysis/report'),
    ]);
    if (tier === 'fast') {
      const indices = checksToVerify(game, analyses);
      if (indices.length) {
        const verified = await pool.analyzeAll(
          indices.map(i => game.fens[i]), { nodes: TIER_NODES.standard, history }, undefined, signal,
        );
        indices.forEach((i, j) => {
          analyses[i] = { ...verified[j], verification: 'deeper-search' };
        });
      }
    }
    const probes = defenseProbes(game, analyses);
    const evidence = probes.length
      ? await optionalDefense(pool.analyzeAll(
          probes.map(p => p.fen), { nodes: Math.min(150_000, TIER_NODES[tier]) }, undefined, signal,
        ), signal)
      : undefined;
    const defenses = evidence && new Map(evidence.map((result, i) => [probes[i].index, result]));
    const report = await buildInteractiveReport(game, analyses, signal, defenses);
    onProgress(game.fens.length, game.fens.length);
    return { ...report, initialFen: game.initialFen };
  } finally {
    pool.dispose();
  }
}
