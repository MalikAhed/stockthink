// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from 'vitest';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeUci } from 'chessops/util';
import { resolveBoardMove } from '@frontend/ui/promotion';
import { disposeLive, liveMoveReport, seedLiveAnalysis } from '@backend/live';

const white = '7k/P7/8/8/8/8/8/4K3 w - - 0 1';
const black = '7k/8/8/8/8/8/1p6/R3K3 b - - 0 1';
const position = (fen: string) => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
const picker = () => document.querySelector<HTMLDialogElement>('#promotion-dialog')!;

afterEach(() => {
  disposeLive();
  document.body.replaceChildren();
});

describe('interactive promotion', () => {
  it.each(['queen', 'rook', 'bishop', 'knight'])('selects a white %s without mutating the board', async role => {
    const pos = position(white);
    const pending = resolveBoardMove(pos, 'a7', 'a8');
    expect(picker().open).toBe(true);
    expect(picker().querySelectorAll('piece.white')).toHaveLength(4);
    picker().querySelector<HTMLButtonElement>(`button[value="${role}"]`)!.click();
    const move = await pending;
    expect(move?.promotion).toBe(role);
    expect(pos.isLegal(move!)).toBe(true);
    expect(picker()).toBeNull();
  });

  it('preserves a black capture underpromotion through live review and recognizes the draw', async () => {
    const pending = resolveBoardMove(position(black), 'b2', 'a1');
    expect(picker().querySelectorAll('piece.black')).toHaveLength(4);
    picker().dispatchEvent(new KeyboardEvent('keydown', { key: 'N' }));
    const move = await pending;
    seedLiveAnalysis(black, {
      fen: black, terminal: false, bestmoveUci: 'b2a1q',
      lines: [{ multipv: 1, pvUci: ['b2a1q'], depth: 16, eval: { cp: -900 } }],
    });
    const result = await liveMoveReport(black, move!, 1);
    expect(result?.uci).toBe('b2a1n');
    expect(result?.san).toBe('bxa1=N');
    expect(result?.evalAfter).toEqual({ cp: 0 });
    expect(result?.fenAfter).toContain('/n3K3 w');
  });

  it('returns no move after a cancel button or native dismissal', async () => {
    const pos = position(white);
    const first = resolveBoardMove(pos, 'a7', 'a8');
    picker().querySelector<HTMLButtonElement>(':scope > button')!.click();
    expect(await first).toBeUndefined();
    const second = resolveBoardMove(pos, 'a7', 'a8');
    picker().close();
    expect(await second).toBeUndefined();
    expect(picker()).toBeNull();
  });

  it('ignores illegal promotions and preserves castling and ordinary moves without a prompt', async () => {
    expect(await resolveBoardMove(position(white), 'a7', 'b8')).toBeUndefined();
    const castle = position('r3k2r/8/8/8/8/8/8/R3K2R w KQkq - 0 1');
    expect(makeUci((await resolveBoardMove(castle, 'e1', 'g1'))!)).toBe('e1h1');
    expect(makeUci((await resolveBoardMove(Chess.default(), 'e2', 'e4'))!)).toBe('e2e4');
    expect(picker()).toBeNull();
  });
});
