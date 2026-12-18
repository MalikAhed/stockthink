import { describe, expect, it } from 'vitest';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { parseUci } from 'chessops/util';
import type { NormalMove } from 'chessops/types';
import { annotateMove } from '@backend/concepts/annotate';
import { parseGame } from '@backend/analysis/pgn';

function compare(fen: string, move: string, best: string, reply: string[], probe?: string[]) {
  const pos = Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
  for (const branch of [[move, ...reply], [best]]) {
    const board = pos.clone();
    for (const uci of branch) {
      const parsed = parseUci(uci) as NormalMove;
      expect(board.isLegal(parsed), uci).toBe(true);
      board.play(parsed);
    }
  }
  // The artificial evaluation drop only opens the annotation gate. Every
  // assertion below concerns the moves, not a predicted engine evaluation.
  return annotateMove(pos, parseUci(move) as NormalMove, {
    bestUci: best, winDrop: 30, evalBefore: { cp: 0 },
    evalAfter: { cp: pos.turn === 'white' ? -500 : 500 },
    lines: [{ eval: { cp: 0 }, pvUci: [best] }], replyPv: reply,
    defenseLine: probe && { eval: { cp: 0 }, pvUci: probe },
  }).find(f => f.kind === 'contrast');
}

describe('testing the same reply against an alternative move', () => {
  it('00BJm loses the queen to a checking fork, both lines allow the bishop capture', () => {
    const fen = 'r2q1rk1/1Q2bppp/p1N1p3/1p6/2pP1n2/2P5/PP3PPP/R4RK1 b - - 1 18';
    const fact = compare(fen, 'd8d5', 'd8d6', ['c6e7', 'g8h8', 'e7d5', 'e6d5']);
    expect(fact).toMatchObject({
      reply: { san: 'Nxe7+' },
      problem: {
        what: 'line', via: { san: 'Nxd5' }, victim: { role: 'queen', square: 'd5' },
        taken: ['bishop', 'queen'], given: ['knight'],
      },
      defense: { what: 'avoid_fork', safe: { role: 'queen', square: 'd6' } },
    });
    expect(compare(fen, 'd8d5', 'd8d6', ['c6e7'])?.problem).toBeUndefined();
  });

  it('001XA connects the knight check to the line opened for the bishop taking the queen', () => {
    const fen = '1qr2rk1/pb2bppp/8/8/2p1N3/P1Bn2P1/2Q2PBP/1R3RK1 b - - 3 23';
    const fact = compare(fen, 'b8c7', 'b8a8', ['b1b7', 'c7b7', 'e4f6', 'e7f6', 'g2b7']);
    expect(fact?.problem).toMatchObject({
      what: 'line', via: { san: 'Bxb7' }, taken: ['bishop', 'queen'], given: ['rook', 'knight'],
      discovered: {
        move: { san: 'Nf6+' }, slider: { role: 'bishop', square: 'g2' }, target: { role: 'queen', square: 'b7' },
      },
    });
  });

  it('00Bul recognizes the discovered check by the queen and the subsequent knight capture', () => {
    const fen = 'rnbqk2r/pp3ppp/5n2/3pN3/2B5/2P5/P1PPQPPP/R1B1K2R b KQkq - 1 8';
    const fact = compare(fen, 'd5c4', 'd8e7', ['e5c6', 'c8e6', 'c6d8']);
    expect(fact?.problem).toMatchObject({
      what: 'line', via: { san: 'Nxd8' },
      discovered: {
        move: { san: 'Nc6+' }, slider: { role: 'queen', square: 'e2' }, target: { role: 'king', square: 'e8' },
      },
    });
  });

  it('004Op checks and skewers the king and queen even when the exchange is complex', () => {
    const fen = '2kr2r1/1bp4n/1pq1p2p/p1P5/1P3B2/P6P/5RP1/RB2Q1K1 w - - 3 26';
    const reply = ['d8d1', 'f1d1', 'g8g2', 'g1f1', 'g2g1', 'f1e2', 'g1d1', 'e2d1'];
    const fact = compare(fen, 'e1f1', 'a1a2', reply);
    expect(fact?.problem).toMatchObject({
      what: 'skewer', check: { san: 'Rg1+' }, flee: { san: 'Ke2' }, via: { san: 'Rxd1' },
      victim: { role: 'queen', square: 'd1' },
    });
  });

  it('005f3 confirms the second rook entering with check after the sacrifice is accepted', () => {
    const fen = 'r5k1/2p1pp2/pp4p1/1q1r4/5P2/2QP2R1/PP6/1K4R1 b - - 0 32';
    const fact = compare(fen, 'd5h5', 'd5f5', ['g3g6', 'f7g6', 'g1g6']);
    expect(fact?.problem).toMatchObject({
      what: 'sacrifice', piece: { role: 'rook' }, accepts: { san: 'fxg6' },
      check: { san: 'Rxg6+' }, victim: { role: 'pawn', square: 'g6' },
    });
  });

  it('00cJo verifies Rd8 lets the rook take the invading rook instead of suffering back-rank mate', () => {
    const fen = '2r3k1/5ppp/8/8/1P2p3/3bQpP1/1q1P1K1P/R1R5 b - - 1 30';
    const fact = compare(fen, 'c8c1', 'c8d8', ['a1a8', 'c1c8', 'a8c8']);
    expect(fact?.mateLine?.map(m => m.san)).toEqual(['Ra8+', 'Rc8', 'Rxc8#']);
    expect(fact?.defense).toMatchObject({
      what: 'recapture', attempt: { san: 'Ra8' }, recapture: { san: 'Rxa8' }, piece: { square: 'd8' },
    });
  });

  it('identifies the protector of the mating queen and a legal answer to the same attempt', () => {
    const fen = parseGame('1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6').plies.at(-1)!.fenBefore;
    expect(compare(fen, 'g8f6', 'd8e7', ['h5f7'])).toMatchObject({
      problem: { what: 'mate', support: { role: 'bishop', square: 'c4' } },
      defense: { what: 'recapture', attempt: { san: 'Qxf7+' }, recapture: { san: 'Qxf7' } },
    });
  });

  it('distinguishes a pinned defender from a missing one', () => {
    const fen = '4r1k1/8/8/8/1p6/2B5/4N2P/4K3 w - - 0 1';
    expect(compare(fen, 'h2h3', 'c3d4', ['b4c3'])).toMatchObject({
      problem: { what: 'capture', reason: 'pinned', defender: { role: 'knight', square: 'e2' } },
      defense: { what: 'escape', piece: { role: 'bishop', square: 'c3' } },
    });
  });

  it('tests the actual recapture after a defender moves off a file', () => {
    const fen = '6k1/6b1/8/8/3B4/8/7P/3R2K1 w - - 0 1';
    expect(compare(fen, 'd1a1', 'h2h3', ['g7d4'])).toMatchObject({
      problem: { what: 'capture', reason: 'abandoned', defender: { role: 'rook', square: 'd1' } },
      defense: { what: 'recapture', recapture: { san: 'Rxd4' } },
    });
    expect(compare(fen, 'd1a1', 'd1b1', ['g7d4'])?.problem).toBeUndefined();
  });

  it('counts what both players took, including the original capture', () => {
    const fen = '3rk3/3b4/8/8/8/8/8/3RK3 w - - 0 1';
    expect(compare(fen, 'd1d7', 'e1e2', ['d8d7', 'e1e2'])?.problem).toMatchObject({
      what: 'line', taken: ['rook'], given: ['bishop'],
    });
    const equal = fen.replace('3b4', '3r4');
    expect(compare(equal, 'd1d7', 'e1e2', ['d8d7', 'e1e2'])?.problem).toBeUndefined();
  });

  it('records the correct en passant victim and the actual promotion piece', () => {
    expect(compare('6k1/8/8/8/3p4/8/4P3/6K1 w - - 0 1', 'e2e4', 'g1f1', ['d4e3'])?.problem)
      .toMatchObject({ what: 'capture', victim: { square: 'e4', role: 'pawn' } });
    expect(compare('6k1/8/8/8/8/8/p6P/1R4K1 w - - 0 1', 'b1b2', 'b1a1', ['a2a1r'])?.problem)
      .toMatchObject({ what: 'promotion', role: 'rook' });
  });

  it('proves a threat and a guard by comparing the legal capture on both boards', () => {
    const fen = '6k1/8/8/2n5/8/2B5/7P/3R2K1 w - - 0 1';
    expect(compare(fen, 'h2h3', 'd1c1', ['c5e4', 'c3d4'])).toMatchObject({
      problem: { what: 'threat', target: { role: 'bishop', square: 'c3' } },
      defense: { what: 'guard', piece: { role: 'bishop', square: 'c3' } },
    });
  });

  it('describes a new absolute pin confirmed by the king stepping off the line', () => {
    const fen = '3r2k1/8/8/8/4N3/8/7P/4K3 w - - 0 1';
    expect(compare(fen, 'h2h3', 'e4c5', ['d8e8', 'e1f1'])?.problem).toMatchObject({
      what: 'pin', target: { role: 'knight', square: 'e4' }, against: { role: 'king', square: 'e1' },
    });
  });

  it('does not call an advanced pawn passed if an adjacent pawn can still intervene', () => {
    const fen = '6k1/8/8/8/p7/8/7P/1R4K1 w - - 0 1';
    const check = (start: string) => compare(start, 'h2h3', 'b1a1', ['a4a3', 'b1a1'])?.problem;
    expect(check(fen)).toMatchObject({ what: 'passed', pawn: { square: 'a3' } });
    expect(check(fen.replace('7P', '1P5P'))).toBeUndefined();
  });

  it('requires the engine defense to start on exactly the compared branch', () => {
    const fen = parseGame('1. e4').plies[0].fenBefore;
    const fact = (probe: string[]) => compare(fen, 'e2e4', 'd2d4', ['g8f6'], probe)?.defense;
    expect(fact(['d2d4', 'g8f6', 'c2c4'])).toMatchObject({ what: 'answered', answer: { san: 'c4' } });
    expect(fact(['e2e4', 'g8f6', 'c2c4'])).toBeUndefined();
    expect(fact(['d2d4', 'g8f6', 'a1a8'])).toBeUndefined();
  });
});
