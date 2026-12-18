/** Regenerate the two VS Code examples with the actual Quick review engine.
 * npx vite-node self-improvement/eval/demo.ts path/to/output-directory
 */
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseGame } from '@backend/analysis/pgn';
import { buildInteractiveReport } from '@backend/analysis/report';
import { defenseProbes } from '@backend/analysis/defense';
import { composeComment } from '@backend/compose/compose';
import { EnginePool } from '@backend/engine/pool';
import { ChildProcessTransport, setupEngineFiles } from '../test/helpers/transport';

const output = process.argv.at(-1)!;
if (!output || output.endsWith('.ts')) throw new Error('Supply a new output directory');
const game = parseGame('1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7#');
const engine = setupEngineFiles();
const pool = await EnginePool.create(() => new ChildProcessTransport(engine), 1, { multiPv: 3, hashMb: 16 });
try {
  const positions = await pool.analyzeAll(game.fens, { nodes: 75_000 });
  const probes = defenseProbes(game, positions);
  const checks = await pool.analyzeAll(probes.map(p => p.fen), { nodes: 75_000 });
  const report = await buildInteractiveReport(game, positions, undefined, new Map(probes.map((p,i) => [p.index, checks[i]])));
  const move = report.moves[5];
  const { reason, alternative } = composeComment(move);
  if (!move.defenseLine || !alternative) throw new Error('No tested defense');
  mkdirSync(output, { recursive: true });
  const save = (name: string, data: unknown) =>
    writeFileSync(join(output, name + '.json'), JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
  save('analysis', {
    position: move.fenAfter, played: move.san, reply: move.replyLine?.sanPv,
    score: move.evalAfter, best: move.bestSan, defense: move.defenseLine.sanPv.slice(0, 3),
  });
  save('review', {
    move: move.san, verdict: move.classification,
    reason: reason.split(/(?<=\.) /), alternative,
  });
} finally {
  pool.dispose();
  rmSync(dirname(engine), { recursive: true, force: true });
}
