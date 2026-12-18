/**
 * Run from the repo root with npx vite-node self-improvement/eval/coach-audit.ts
 * ROWS=10 OFFSET=0 select a slice per theme. DETAILS=1 prints JSONL for review.
 * This exercises the actual Quick review pipeline, substituting only Node I/O
 * for browser Workers. No position cache, network, or model API is required.
 */
import { readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import { analyzeGame } from '../../backend/src/analyze';
import { composeComment, type VariationChip } from '../../backend/src/compose/compose';
import { ChildProcessTransport, setupEngineFiles } from '../test/helpers/transport';

function readPuzzles() {
  const count = Number(process.env.ROWS ?? 10);
  const offset = Number(process.env.OFFSET ?? 0);
  if (!Number.isSafeInteger(count) || count < 1 || !Number.isSafeInteger(offset) || offset < 0)
    throw new Error('Expected positive ROWS and nonnegative OFFSET');
  const dir = 'self-improvement/test/fixtures/puzzles';
  const puzzles = new Map<string, { fen: string; setup: string; target: string }>();
  let rows = 0;
  for (const file of readdirSync(dir).filter(f => f.endsWith('.csv')).sort()) {
    const csv = readFileSync(join(dir, file), 'utf8').trim().split(/\r?\n/);
    for (const row of csv.slice(offset + 1, offset + count + 1)) {
      // The first three fields of these Lichess exports are unquoted.
      const [id, fen, moves] = row.split(',');
      const [setup, target] = moves.split(' ');
      if (!id || !fen || !target) throw new Error('Malformed puzzle row in ' + file);
      puzzles.set(id, { fen, setup, target });
      rows++;
    }
  }
  if (!rows) throw new Error('Empty puzzle sample');
  return { puzzles, rows };
}

function replay(chip: VariationChip, expectedFen: string) {
  if (chip.fen !== expectedFen || !chip.uciPv.length || chip.sanPv.length !== chip.uciPv.length)
    return false;
  const board = Chess.fromSetup(parseFen(chip.fen).unwrap()).unwrap();
  for (const [i, uci] of chip.uciPv.entries()) {
    const move = parseUci(uci);
    if (!move || !board.isLegal(move) || makeSan(board, move) !== chip.sanPv[i]) return false;
    board.play(move);
  }
  return true;
}

async function audit() {
  const { puzzles, rows } = readPuzzles();
  const grades: Record<string, number> = {};
  const flags = {
    replyDiffers: [] as string[],
    alternativeMateInOne: [] as string[],
    invalidVariation: [] as string[],
    legacyReplyOnly: [] as string[],
    mateOmitted: [] as string[],
  };
  let variations = 0;
  let losingMateBothSidesOfMove = 0;
  for (const [id, { fen, setup, target }] of puzzles) {
    const board = Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
    const move = parseUci(setup);
    if (!move || !board.isLegal(move)) throw new Error('Illegal setup move for ' + id);
    const san = makeSan(board, move);
    const pgn = '[FEN "' + fen + '"]\n\n' + san;
    const [m] = (await analyzeGame(pgn, 'fast', () => {})).moves;
    const { text, chips } = composeComment(m);
    grades[m.classification] = (grades[m.classification] ?? 0) + 1;
    const first = m.replyLine?.uciPv[0];
    if (first !== target) {
      flags.replyDiffers.push(id);
      const mates = (uci: string | undefined) => {
        const pos = Chess.fromSetup(parseFen(m.fenAfter).unwrap()).unwrap();
        const reply = uci && parseUci(uci);
        if (!reply || !pos.isLegal(reply)) return false;
        pos.play(reply);
        return pos.isCheckmate();
      };
      if (mates(first) && mates(target)) flags.alternativeMateInOne.push(id);
    }
    variations += chips.length;
    if (chips.some(c => !replay(c, c.kind === 'refutation' ? m.fenAfter : m.fenBefore)))
      flags.invalidVariation.push(id);
    // Two narrow text diagnostics. Passing either says nothing about overall correctness.
    if (/^The reply to watch for is \S+\. \S+ was the better way\.$/.test(text))
      flags.legacyReplyOnly.push(id);
    const losingSign = m.color === 'white' ? -1 : 1;
    if ((m.evalBefore.mate ?? 0) * losingSign > 0 && (m.evalAfter.mate ?? 0) * losingSign > 0) {
      losingMateBothSidesOfMove++;
      if (!/\b(?:check)?mat(?:e|ed|es|ing)\b|#/i.test(text)) flags.mateOmitted.push(id);
    }
    if (process.env.DETAILS === '1') {
      console.log(JSON.stringify({
        id, fen, san, target, first, before: m.evalBefore, after: m.evalAfter,
        cls: m.classification, reply: m.replyLine?.sanPv.join(' '),
        better: m.lines[0]?.sanPv.join(' '), text,
      }));
    }
  }
  console.log(JSON.stringify({
    rows, unique: puzzles.size, grades, variations, matchingReply: puzzles.size - flags.replyDiffers.length,
    losingMateBothSidesOfMove, flags,
  }));
  // An engine disagreement is worth reviewing, but a broken walkthrough is a hard failure.
  if (flags.invalidVariation.length) process.exitCode = 1;
}

const previous = Object.getOwnPropertyDescriptor(globalThis, 'Worker');
const enginePath = setupEngineFiles();
class LocalWorker {
  private readonly transport = new ChildProcessTransport(enginePath);
  onmessage?: (e: { data: string }) => void;
  constructor() {
    this.transport.onLine(data => this.onmessage?.({ data }));
  }
  postMessage(cmd: string) { this.transport.send(cmd); }
  terminate() { this.transport.terminate(); }
}
try {
  Object.defineProperty(globalThis, 'Worker', { value: LocalWorker, configurable: true });
  await audit();
} finally {
  if (previous) Object.defineProperty(globalThis, 'Worker', previous);
  else Reflect.deleteProperty(globalThis, 'Worker');
  rmSync(dirname(enginePath), { recursive: true, force: true });
}
