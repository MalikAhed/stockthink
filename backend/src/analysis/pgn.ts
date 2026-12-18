/**
 * PGN ingestion: one pasted PGN → headers + per-ply records with FENs,
 * ready for the engine queue. Built on chessops/pgn (handles chess.com
 * exports: [%clk] comments, NAGs, FEN/SetUp headers, variations ignored).
 */
import { Chess } from 'chessops/chess';
import { makeFen } from 'chessops/fen';
import { parsePgn, parseComment, startingPosition, type PgnNodeData } from 'chessops/pgn';
import { makeSanAndPlay, parseSan } from 'chessops/san';
import { makeUci } from 'chessops/util';
import { drawStatus, positionKey } from './draw';

export type DrawClaim = 'threefold' | 'fifty-move';
export type DrawReason = DrawClaim | 'fivefold' | 'seventy-five-move';

export interface Ply {
  /** 1-based ply index (1 = first move in the input). */
  ply: number;
  moveNumber: number;
  color: 'white' | 'black';
  san: string;
  uci: string;
  fenBefore: string;
  fenAfter: string;
  /** EPD (first four FEN fields) of the position AFTER the move — book lookups. */
  epdAfter: string;
  /** Remaining clock time in seconds, when the PGN carries [%clk]. */
  clockSeconds?: number;
  /** A draw has ended the recorded game, or is automatic under FIDE 9.6. */
  drawReason?: DrawReason;
  /** A claim is available to the player to move. Play may continue. */
  claimableDraw?: DrawClaim;
}

export interface ParsedGame {
  headers: Record<string, string>;
  initialFen: string;
  plies: Ply[];
  /** initialFen followed by every fenAfter — engine queue, length = plies + 1. */
  fens: string[];
}

/** Parse the first game in a PGN string. Throws with a clear message on bad input. */
export function parseGame(pgn: string): ParsedGame {
  const games = parsePgn(pgn);
  if (games.length === 0 || (!games[0].moves.children.length && games[0].headers.size === 0))
    throw new Error('No game found in PGN');
  const game = games[0];

  const start = startingPosition(game.headers).unwrap(
    pos => pos,
    err => {
      throw new Error(`Bad starting position in PGN: ${err.message}`);
    },
  ) as Chess;

  if (start.rules !== 'chess') throw new Error('Only standard chess is supported');
  const headers: Record<string, string> = {};
  for (const [k, v] of game.headers) headers[k] = v;

  const initialFen = makeFen(start.toSetup());
  const pos = start.clone();
  const plies: Ply[] = [];
  const fens: string[] = [initialFen];
  const seen = new Map([[positionKey(initialFen), 1]]);

  let ply = 0;
  for (const node of game.moves.mainline()) {
    if (plies.at(-1)?.drawReason || pos.halfmoves >= 150)
      throw new Error(`Move ${ply + 1} follows an automatic draw`);
    const move = parseSan(pos, node.san);
    if (!move) throw new Error(`Illegal or unreadable move ${ply + 1}: "${node.san}"`);
    ply++;
    const color = pos.turn;
    const moveNumber = pos.fullmoves;
    const fenBefore = fens[fens.length - 1];
    const san = makeSanAndPlay(pos, move); // normalized SAN (adds +/# consistently)
    const fenAfter = makeFen(pos.toSetup());
    const epdAfter = positionKey(fenAfter);
    const count = (seen.get(epdAfter) ?? 0) + 1;
    seen.set(epdAfter, count);
    plies.push({
      ply,
      moveNumber,
      color,
      san,
      uci: makeUci(move),
      fenBefore,
      fenAfter,
      epdAfter,
      ...drawStatus(pos, count),
      clockSeconds: clockFrom(node),
    });
    fens.push(fenAfter);
  }

  if (plies.length === 0) throw new Error('PGN contains no moves');
  const last = plies[plies.length - 1];
  if (last.claimableDraw && headers.Result === '1/2-1/2') {
    last.drawReason = last.claimableDraw;
    delete last.claimableDraw;
  }
  return { headers, initialFen, plies, fens };
}

const clockFrom = (node: PgnNodeData): number | undefined => {
  for (const c of node.comments ?? []) {
    const clock = parseComment(c).clock;
    if (clock !== undefined) return clock;
  }
  return undefined;
};
