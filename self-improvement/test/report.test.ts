import { describe, expect, it } from 'vitest';
import { parseGame } from '@backend/analysis/pgn';
import { buildMoveReport, buildReport } from '@backend/analysis/report';
import type { PositionAnalysis } from '@backend/engine/engine';

function result(fen: string, cp: number, ...pvUci: string[]): PositionAnalysis {
  return {
    fen,
    bestmoveUci: pvUci[0] ?? null,
    lines: pvUci.length ? [{ multipv: 1, depth: 12, eval: { cp }, pvUci }] : [],
    terminal: !pvUci.length,
  };
}

describe('report evidence', () => {
  it('treats a stalemate from a winning position as a draw and lost advantage', () => {
    const [ply] = parseGame('[FEN "7k/5K2/8/6Q1/8/8/8/8 w - - 0 45"]\n\n45. Qg6').plies;
    const m = buildMoveReport(ply, result(ply.fenBefore, 900, 'g5h6'), result(ply.fenAfter, 0));
    expect(m.facts).toContainEqual({ kind: 'gives_stalemate' });
    expect(m.winPercentAfter).toBe(50);
    expect(m.winDrop).toBeGreaterThan(40);
    expect(m.classification).toBe('blunder');
    expect(m.replyLine).toBeUndefined();
  });

  it('resolves insufficient material from the board even with a scored engine continuation', () => {
    const [ply] = parseGame('[FEN "7k/8/8/8/8/8/5b2/4K3 w - - 0 1"]\n\n1. Kxf2').plies;
    const m = buildMoveReport(ply, result(ply.fenBefore, 0, 'e1f2'), result(ply.fenAfter, 80, 'h8g8'));
    expect(m.evalAfter).toEqual({ cp: 0 });
    expect(m.replyLine).toBeUndefined();
  });

  it('scores checkmate for Black even if the earlier search missed it', () => {
    const ply = parseGame('1. f3 e5 2. g4 Qh4#').plies[3];
    const m = buildMoveReport(ply, result(ply.fenBefore, -20, 'b8c6'), undefined);
    expect(m.evalAfter).toEqual({ mate: -1 });
    expect(m.classification).toBe('best');
    expect(m.winPercentAfter).toBeLessThan(1);
  });

  it('replays both candidate and reply lines, retaining only legal prefixes', () => {
    const [ply] = parseGame('1. f3').plies;
    const m = buildMoveReport(
      ply,
      result(ply.fenBefore, 20, 'e2e4', 'e7e5', 'e2e4'),
      result(ply.fenAfter, -70, 'e7e5', 'g2g4', 'd8h4', 'e1e2'),
    );
    expect(m.lines[0]).toMatchObject({ sanPv: ['e4', 'e5'], uciPv: ['e2e4', 'e7e5'] });
    expect(m.replyLine).toMatchObject({
      sanPv: ['e5', 'g4', 'Qh4#'],
      uciPv: ['e7e5', 'g2g4', 'd8h4'],
    });
  });

  it('fails explicitly for stale or missing engine evidence', () => {
    const [ply] = parseGame('1. d4').plies;
    expect(() => buildMoveReport(ply, result(ply.fenAfter, 0, 'e2e4'), undefined)).toThrow(/Mismatched/);
    expect(() => buildMoveReport(ply, result(ply.fenBefore, 0, 'e2e6'), undefined)).toThrow(/legal/);
    expect(() => buildMoveReport(ply, result(ply.fenBefore, 0, 'e2e4'), undefined)).toThrow(/Missing/);
  });

  it('does not charge search drift as centipawn loss for the engine’s first choice', () => {
    const game = parseGame('1. e4');
    const report = buildReport(game, [result(game.fens[0], 60, 'e2e4'), result(game.fens[1], -60, 'e7e5')]);
    expect(report.moves[0]).toMatchObject({ wasBest: true, winDrop: 0, accuracy: 100 });
    expect(report.players.white.acpl).toBe(0);
  });
});
