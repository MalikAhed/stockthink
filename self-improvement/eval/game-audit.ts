/**
 * Whole-game Quick audit. From the repository root use
 * DETAILS=1 npx vite-node self-improvement/eval/game-audit.ts
 * The source links and manual review criteria are in docs/game-audit.md.
 */
import { rmSync } from 'node:fs';
import { dirname } from 'node:path';
import { attacks } from 'chessops/attacks';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { parseSquare, parseUci } from 'chessops/util';
import { analyzeGame, type AnnotatedMove } from '../../backend/src/analyze';
import { composeComment } from '../../backend/src/compose/compose';
import { ChildProcessTransport, setupEngineFiles } from '../test/helpers/transport';

// Freeze the game scores and order. Exclude handles, clock data, annotations and side lines.
const games: Record<string, string> = {
  blitz: '1. e4 e5 2. Nf3 Nc6 3. Nc3 Nf6 4. d3 d5 5. Bg5 Be7 6. Bxf6 Bxf6 7. exd5 Nd4 8. Nxd4 exd4 9. Ne4 O-O 10. Nxf6+ Qxf6 11. Be2 Re8 12. O-O c5 13. dxc6 bxc6 14. Bg4 Bxg4 15. Qxg4 c5 16. c3 dxc3 17. bxc3 Qxc3 18. Qd1 c4 19. dxc4 Qxc4 20. Qc1 Qd4 21. Re1 Rxe1+ 22. Qxe1 a5 23. a4 g6 24. Qd1 Qe5 25. g3 f5 26. f4 Qc3 27. Rc1 Qb3 28. Qxb3+ 1-0',
  endgame: '1. d4 e6 2. Nf3 f5 3. c4 Nf6 4. Bg5 Be7 5. Nc3 O-O 6. e3 b6 7. Bd3 Bb7 8. O-O Qe8 9. Qe2 Ne4 10. Bxe7 Nxc3 11. bxc3 Qxe7 12. a4 Bxf3 13. Qxf3 Nc6 14. Rfb1 Rae8 15. Qh3 Rf6 16. f4 Na5 17. Qf3 d6 18. Re1 Qd7 19. e4 fxe4 20. Qxe4 g6 21. g3 Kf8 22. Kg2 Rf7 23. h4 d5 24. cxd5 exd5 25. Qxe8+ Qxe8 26. Rxe8+ Kxe8 27. h5 Rf6 28. hxg6 hxg6 29. Rh1 Kf8 30. Rh7 Rc6 31. g4 Nc4 32. g5 Ne3+ 33. Kf3 Nf5 34. Bxf5 gxf5 35. Kg3 Rxc3+ 36. Kh4 Rf3 37. g6 Rxf4+ 38. Kg5 Re4 39. Kf6 Kg8 40. Rg7+ Kh8 41. Rxc7 Re8 42. Kxf5 Re4 43. Kf6 Rf4+ 44. Ke5 Rg4 45. g7+ Kg8 46. Rxa7 Rg1 47. Kxd5 Rc1 48. Kd6 Rc2 49. d5 Rc1 50. Rc7 Ra1 51. Kc6 Rxa4 52. d6 Rd4 53. d7 b5 54. Kxb5 Rd6 55. Rc8+ Kxg7 56. d8=Q Rxd8 57. Rxd8 1-0',
  opera: '1. e4 e5 2. Nf3 d6 3. d4 Bg4 4. dxe5 Bxf3 5. Qxf3 dxe5 6. Bc4 Nf6 7. Qb3 Qe7 8. Nc3 c6 9. Bg5 b5 10. Nxb5 cxb5 11. Bxb5+ Nbd7 12. O-O-O Rd8 13. Rxd7 Rxd7 14. Rd1 Qe6 15. Bxd7+ Nxd7 16. Qb8+ Nxb8 17. Rd8# 1-0',
  draw: '1. e4 e5 2. Nf3 Nf6 3. Nxe5 d6 4. Nf3 Nxe4 5. Nc3 Nxc3 6. dxc3 Be7 7. Be3 O-O 8. Qd2 Nd7 9. O-O-O Nf6 10. Bd3 c5 11. Rhe1 Be6 12. Kb1 Qa5 13. c4 Qxd2 14. Bxd2 h6 15. Nh4 Rfe8 16. Ng6 Ng4 17. Nxe7+ Rxe7 18. Re2 Ne5 19. Bf4 Nxd3 20. Rxd3 Rd7 21. Rxd6 Rxd6 22. Bxd6 Rd8 23. Rd2 Bxc4 24. Kc1 b6 25. Bf4 Rxd2 26. Kxd2 a6 27. a3 Kf8 28. Bc7 b5 29. Bd6+ Ke8 30. Bxc5 h5 31. Ke3 Kd7 32. Kd4 g6 33. g3 Be2 34. Bf8 Kc6 35. b3 Bd1 36. Kd3 Bg4 37. c4 Be6 38. Kd4 bxc4 39. bxc4 Bg4 40. c5 Be6 41. Bh6 Bd5 42. Be3 Be6 43. Ke5 Bd5 44. Kf4 Be6 45. Kg5 Bd5 46. g4 hxg4 47. Kxg4 Ba2 48. Kg5 Bb3 49. Kf6 Ba2 50. h4 Bb3 51. f4 Ba2 52. Ke7 Bb3 53. Kf6 Ba2 54. f5 Bb1 55. Bf2 Bc2 1/2-1/2',
};

function position(fen: string) {
  return Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
}

// A check can postpone a capture without adding a defender. Flag the literal
// claim for review only if no friendly piece even attacks that square.
function protectionFlag(m: AnnotatedMove, text: string) {
  for (const match of text.matchAll(/This protects the \w+ on ([a-h][1-8])/g)) {
    const to = parseSquare(match[1])!;
    const { board, turn } = position(m.fenAfter);
    const reaches = (from: number) => attacks(board.get(from)!, from, board.occupied).has(to);
    if (![...board[m.color]].some(reaches))
      return [...board[turn]].some(reaches) ? 'stillAttacked' : 'noDirectDefender';
  }
}

function inspect(m: AnnotatedMove) {
  const { text, reason, alternative, chips } = composeComment(m);
  const adverse = ['blunder', 'mistake', 'miss', 'inaccuracy'].includes(m.classification);
  const first = m.replyLine?.uciPv[0];
  const reply = first ? parseUci(first) : undefined;
  const move = parseUci(m.uci)!;
  const flags: string[] = [];
  if (/No immediate tactic stands out|No clear tactical cause was found/i.test(text))
    flags.push('generic');
  if (/^\S+ controls [a-h][1-8](?: and [a-h][1-8])*\.$/.test(text))
    flags.push('squareListOnly');
  if (adverse && !m.wasBest && !chips.some(c => c.kind === 'refutation'))
    flags.push('missingReplyLine');
  const protection = protectionFlag(m, text);
  if (protection) flags.push(protection);
  if (/without giving up material on the next move/i.test(text) && reply?.to === move.to
      && m.replyLine?.sanPv[0]?.includes('x')) flags.push('immediateRecapture');

  for (const chip of chips) {
    const board = position(chip.kind === 'refutation' ? m.fenAfter : m.fenBefore);
    if (!chip.uciPv.length || chip.uciPv.length !== chip.sanPv.length ||
        chip.fen !== (chip.kind === 'refutation' ? m.fenAfter : m.fenBefore))
      throw new Error('Bad variation at ' + m.san);
    for (const [i, uci] of chip.uciPv.entries()) {
      const step = parseUci(uci);
      if (!step || !board.isLegal(step) || makeSan(board, step) !== chip.sanPv[i])
        throw new Error('Cannot replay ' + uci + ' at ' + chip.fen);
      board.play(step);
    }
  }
  return {
    ply: m.moveNumber + (m.color === 'white' ? '.' : '...') + m.san,
    fen: m.fenBefore, cls: m.classification, adverse, flags, text, reason, alternative,
    variations: chips.length, reply: m.replyLine?.sanPv.join(' '),
    best: m.lines[0]?.sanPv.join(' '), before: m.evalBefore, after: m.evalAfter,
  };
}

async function audit() {
  for (const [id, pgn] of Object.entries(games)) {
    const { moves } = await analyzeGame(pgn, 'fast', () => {});
    const expected = pgn.split(' ').filter(token => !token.endsWith('.')).slice(0, -1);
    if (moves.length !== expected.length || moves.some((m, i) => m.san !== expected[i]))
      throw new Error('Game score mismatch in ' + id);
    const rows = moves.map(inspect);
    if (process.env.DETAILS === '1')
      for (const row of rows) console.log(JSON.stringify({ id, ...row }));
    const reviewed = rows.filter(row => row.cls !== 'book');
    const flags: Record<string, string[]> = {};
    for (const row of reviewed)
      for (const key of row.flags) (flags[key] ??= []).push(row.ply);
    console.log(JSON.stringify({
      id, plies: rows.length, nonBook: reviewed.length,
      adverse: rows.filter(row => row.adverse).length,
      variations: rows.reduce((sum, row) => sum + row.variations, 0), flags,
    }));
  }
}

// Substitute only the Worker transport. The real coordinator allocates its
// search budget over an entire game, including all verification searches.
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
