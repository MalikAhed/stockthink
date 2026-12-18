import { describe, expect, it } from 'vitest';
import { parseGame } from '@backend/analysis/pgn';
import type { MoveReport } from '@backend/analysis/report';
import { boardAt, escapeSquares, hint, legalMoves, mateReplies, retryFeedback } from '@backend/lesson';
import { tryDefenses, unstableChoice } from '@backend/deepCheck';
import type { PositionAnalysis } from '@backend/engine/engine';

const opening = '1. e4 e5 2. Bc4 Nc6 3. Qh5 ';
const game = parseGame(opening + 'Nf6 4. Qxf7#');
const error = {
  ...game.plies[5], replyLine: { uciPv: ['h5f7'], sanPv: ['Qxf7#'], eval: { mate: 1 } },
  evalAfter: { mate: 1 }, evalBefore: { cp: 0 }, winDrop: 50, bestUci: 'd8e7',
} as MoveReport;

describe('interactive lessons', () => {
  it('separates blocked flight squares from defended ones after mate', () => {
    const exits = escapeSquares(boardAt(game.fens[7]));
    expect(exits).toHaveLength(5);
    expect(exits).toContainEqual({ square: 'f7', coveredBy: { role: 'bishop', from: 'c4' } });
    expect(exits).toContainEqual({ square: 'd7', blockedBy: 'pawn' });
    expect(escapeSquares(boardAt(game.fens[6]))).toEqual([]);
  });

  it('does not let the king hide a rook attack on the square behind it', () => {
    const pos = boardAt('1k5R/8/1K6/8/8/8/8/8 b - - 0 1');
    expect(escapeSquares(pos)).toContainEqual({ square: 'a8', coveredBy: { role: 'rook', from: 'h8' } });
  });

  it('hints without giving away the correct move and checks how the same threat changes', () => {
    expect(hint(error)).toContain('f7');
    expect(hint(error)).not.toContain('Qe7');
    const defend = parseGame(opening + 'Qe7').plies[5] as MoveReport;
    expect(retryFeedback(error, defend)).toContain('Qxf7+ is no longer mate. You can answer with Qxf7');
    expect(retryFeedback(error, error)).toContain('repeated');
    expect(retryFeedback(error, parseGame(opening + 'a6').plies[5] as MoveReport)).toContain('still allows Qxf7#');
    expect(retryFeedback(error, { ...defend, fenBefore: game.initialFen })).toBeUndefined();
  });

  it('counts underpromotions as separate defenses', () => {
    const pos = boardAt('7k/P7/8/8/8/8/8/4K3 w - - 0 1');
    expect(legalMoves(pos).flatMap(m => m.promotion ?? [])).toEqual(['queen', 'rook', 'bishop', 'knight']);
  });

  it('requires agreement on the mate score even when the line is legal', () => {
    const candidate = { ...error, fenAfter: 'r1bq3r/pp1nbkp1/2p1p2p/8/2BP4/1PN3P1/P3QP1P/3R1RK1 w - - 99 20',
      replyLine: { eval: { mate: 2 }, uciPv: ['e2e6'], sanPv: ['Qxe6+'] } };
    expect(mateReplies(candidate)).toEqual([]);
    expect(mateReplies({ ...candidate, evalAfter: { mate: 2 } })).toHaveLength(2);
  });

  it('withholds a recommendation contradicted by the independent search, for either color', () => {
    expect(unstableChoice(error, { cp: 0 })).toBe(false);
    expect(unstableChoice(error, { mate: 2 })).toBe(true);
    const white = { ...error, color: 'white' as const, evalAfter: { cp: -280 } };
    expect(unstableChoice(white, { cp: -275 })).toBe(true);
    expect(unstableChoice(white, { cp: 95 })).toBe(false);
  });

  it('replays only matching, legal defense branches and removes duplicate lines', () => {
    const tested = parseGame(opening + 'Qe7 4. Qxf7+ Qxf7 5. Bxf7+');
    const move = { ...error, ...tested.plies[5] };
    const search: PositionAnalysis = { fen: tested.fens[7], bestmoveUci: 'e7f7', terminal: false,
      lines: [['e7f7','c4f7'], ['e7f7','c4f7'], ['e8f7','c4f7']].map((pvUci, i) =>
        ({ multipv: i + 1, depth: 10, pvUci, eval: { cp: -100 } })) };
    expect(tryDefenses(move, search).map(v => v.sanPv)).toEqual([['Qxf7+', 'Qxf7', 'Bxf7+']]);
    expect(tryDefenses(move, { ...search, fen: move.fenAfter })).toEqual([]);
  });
});
