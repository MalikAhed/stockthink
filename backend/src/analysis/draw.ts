import { Chess } from 'chessops/chess';
import { makeFen, parseFen } from 'chessops/fen';
import { makeUci } from 'chessops/util';
import type { ParsedGame, Ply } from './pgn';

/** In chessops FENs the first four fields already include the turn,
 * castling rights and only *legal* en passant targets. The clocks differ
 * on every repetition and must not be compared. */
export const positionKey = (fen: string): string => fen.split(' ', 4).join(' ');

/** FIDE articles 9.2, 9.3 and 9.6 distinguish the option to claim from an
 * automatic draw. Checkmate on the last move takes precedence. */
export function drawStatus(pos: Chess, occurrences: number): Pick<Ply, 'drawReason' | 'claimableDraw'> {
  if (occurrences < 3 && pos.halfmoves < 100) return {};
  if (pos.isEnd()) return {};
  if (occurrences >= 5) return { drawReason: 'fivefold' };
  if (pos.halfmoves >= 150) return { drawReason: 'seventy-five-move' };
  return { claimableDraw: occurrences >= 3 ? 'threefold' : 'fifty-move' };
}

/** A FEN carries the halfmove clock but loses earlier occurrences. Once
 * a position repeats, supply Stockfish with the reversible moves back to
 * the last irreversible move. Keep ordinary single-FEN searches cheap. */
export function repetitionHistory(game: ParsedGame): ReadonlyMap<string, string> {
  const history = new Map<string, string>();
  const seen = new Set([positionKey(game.initialFen)]);
  let start = 0;
  let repeated = false;
  let rights = game.initialFen.split(' ')[2];
  for (const [i, ply] of game.plies.entries()) {
    const fields = ply.fenAfter.split(' ');
    if (fields[4] === '0' || fields[2] !== rights) {
      rights = fields[2];
      start = i + 1;
      seen.clear();
      repeated = false;
    }
    if (seen.has(ply.epdAfter)) repeated = true;
    seen.add(ply.epdAfter);
    if (repeated) {
      const moves = game.plies.slice(start, i + 1).map(p => p.uci).join(' ');
      history.set(ply.fenAfter, `${game.fens[start]} moves ${moves}`);
    }
  }
  return history;
}

/** Interactive lines include rewind points and walkthroughs, so never use
 * the original game history just because a branch reaches the same FEN.
 * Reconstruct only the reversible suffix, and only once a position repeats.
 * A pawn move, capture, or loss of castling rights rules out earlier repeats. */
export function branchPosition(fen: string, path: readonly string[]) {
  const single = { key: fen, occurrences: 1 };
  if (path.at(-1) !== fen) return single;
  const fields = fen.split(' ');
  const length = Math.min(path.length - 1, Number(fields[4]));
  if (!Number.isInteger(length) || length < 4) return single;
  const counts = new Map<string, number>();
  let repeated = false;
  let start = path.length - 1;
  for (let i = start; i >= path.length - 1 - length; i--) {
    const entry = path[i].split(' ', 4);
    if (entry[2] !== fields[2]) break;
    const key = entry.join(' ');
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count > 1) repeated = true;
    start = i;
  }
  if (!repeated) return single;

  // Each remaining ply moves exactly one piece. Reject a disconnected
  // history rather than submitting an unrelated position to Stockfish.
  const setup = parseFen(path[start]);
  if (setup.isErr) return single;
  const initial = Chess.fromSetup(setup.value);
  if (initial.isErr) return single;
  const board = initial.value;
  const base = makeFen(board.toSetup());
  const moves: string[] = [];
  for (let i = start + 1; i < path.length; i++) {
    const next = parseFen(path[i]);
    if (next.isErr) return single;
    const prior = board.board[board.turn];
    const current = next.value.board[board.turn];
    const from = prior.diff(current).singleSquare();
    const to = current.diff(prior).singleSquare();
    if (from === undefined || to === undefined || !board.isLegal({ from, to })) return single;
    board.play({ from, to });
    if (makeFen(board.toSetup()) !== path[i]) return single;
    moves.push(makeUci({ from, to }));
  }
  return { key: `${base} moves ${moves.join(' ')}`, occurrences: counts.get(positionKey(fen)) ?? 1 };
}
