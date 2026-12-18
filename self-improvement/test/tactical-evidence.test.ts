import { describe, expect, it } from 'vitest';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { parseSan } from 'chessops/san';
import { makeUci, parseSquare, parseUci } from 'chessops/util';
import type { NormalMove } from 'chessops/types';
import { annotateMove } from '@backend/concepts/annotate';
import { isTrapped } from '@backend/concepts/primitives';

const board = (fen: string) => Chess.fromSetup(parseFen(fen).unwrap()).unwrap();

function observe(fen: string, san: string, replies: string, alternative?: string) {
  const pos = board(fen);
  const line = (text: string) => {
    const branch = pos.clone();
    return text.split(' ').map(token => {
      const move = parseSan(branch, token);
      if (!move || !branch.isLegal(move)) throw new Error(`Invalid sample move ${token}`);
      branch.play(move);
      return makeUci(move);
    });
  };
  const [played, ...replyPv] = line(san + ' ' + replies);
  const pvUci = alternative ? line(alternative) : [played, ...replyPv];
  return annotateMove(pos, parseUci(played) as NormalMove, {
    evalBefore: { cp: 0 }, evalAfter: { cp: 0 }, winDrop: alternative ? 15 : 0,
    bestUci: pvUci[0], lines: [{ pvUci, eval: { cp: 0 } }], replyPv,
  });
}

describe('claims checked against both sides of a real game', () => {
  it.each([
    ['6k1/p1p4R/1p3KP1/3p1p2/P2Pr3/8/8/8 w - - 4 40', 'Rg7+', 'Kf8 Rxc7'],
    ['7k/p1R5/1p3KP1/3p4/P2Pr3/8/8/8 b - - 2 43', 'Rf4+', 'Ke5 Rg4 Rxa7'],
  ])('a check temporarily prevents a capture but does not defend the pawn', (fen, move, line) => {
    expect(observe(fen, move, line).some(f => f.kind === 'defends_piece')).toBe(false);
  });

  it('16.c3 dxc3 17.bxc3 Qxc3 is a pawn loss, neither a free pawn nor an equal trade', () => {
    const before = 'r3r1k1/p4ppp/5q2/2p5/3p2Q1/3P4/PPP2PPP/R4RK1 w - - 0 16';
    const after = 'r3r1k1/p4ppp/5q2/2p5/3p2Q1/2PP4/PP3PPP/R4RK1 b - - 0 16';
    const white = observe(before, 'c3', 'dxc3 bxc3 Qxc3', 'Rae1');
    const black = observe(after, 'dxc3', 'bxc3 Qxc3');
    for (const facts of [white, black]) {
      const exchange = facts.find(f => f.kind === 'exchange_sequence');
      expect(exchange).toMatchObject({ gain: 'pawn', forOpponent: facts === white });
      expect(exchange?.moves.map(m => m.san)).toEqual(['dxc3', 'bxc3', 'Qxc3']);
    }
    expect(black.some(f => f.kind === 'wins_free_piece' || f.kind === 'trade')).toBe(false);
  });

  it('recognizes en passant as the consequence of c5 and the purpose of dxc6', () => {
    const before = 'r1b1r1k1/ppp2ppp/5q2/3P4/3p4/3P4/PPP1BPPP/R2Q1RK1 b - - 3 12';
    const after = 'r1b1r1k1/pp3ppp/5q2/2pP4/3p4/3P4/PPP1BPPP/R2Q1RK1 w - c6 0 13';
    const black = observe(before, 'c5', 'dxc6 Qxc6', 'b6');
    const white = observe(after, 'dxc6', 'Qxc6 Bf3');
    for (const facts of [black, white]) {
      expect(facts.find(f => f.kind === 'en_passant')).toMatchObject({
        forOpponent: facts === black, victim: { square: 'c5' }, move: { san: 'dxc6' },
      });
    }
  });

  it('Opera Game 9...b5 does not present cxb5 as unique to the better line', () => {
    const fen = 'rn2kb1r/pp2qppp/2p2n2/4p1B1/2B1P3/1QN5/PPP2PPP/R3K2R b KQkq - 1 9';
    const facts = annotateMove(board(fen), parseUci('b7b5') as NormalMove, {
      evalBefore: { cp: 161 }, evalAfter: { cp: 274 }, winDrop: 9, bestUci: 'e7c7',
      lines: [{ eval: { cp: 161 }, pvUci: ['e7c7', 'a2a4'] }],
      replyPv: ['c3b5', 'e7b4', 'b3b4'],
      defenseLine: { eval: { cp: 20 }, pvUci: ['e7c7', 'c3b5', 'c6b5'] },
    });
    expect(facts.find(f => f.kind === 'contrast')?.defense?.what).not.toBe('answered');
  });

  it('Opera Game 10.Nxb5 shows the checking recapture as conditional when the search declines it', () => {
    const fen = 'rn2kb1r/p3qppp/2p2n2/1p2p1B1/2B1P3/1QN5/PPP2PPP/R3K2R w KQkq - 0 10';
    const facts = observe(fen, 'Nxb5', 'Na6 O-O-O');
    expect(facts.find(f => f.kind === 'sacrifice_check')).toMatchObject({
      piece: 'knight', reply: { san: 'cxb5' }, check: { san: 'Bxb5+' },
    });
    expect(facts.some(f => f.kind === 'sacrifice')).toBe(false);
  });

  it('Opera Game 7...Qe7 can both protect f7 and prepare a countercheck', () => {
    const fen = 'rn1qkb1r/ppp2ppp/5n2/4p3/2B1P3/1Q6/PPP2PPP/RNB1K2R b KQkq - 3 7';
    const facts = observe(fen, 'Qe7', 'Qxb7 Qb4+ Qxb4 Bxb4+');
    expect(facts.find(f => f.kind === 'prepares')).toMatchObject({ move: { san: 'Qb4+' } });
  });

  it('Opera Game 13.Rxd7 leaves Rd1 attacking the pinned rook on d7', () => {
    const fen = '3rkb1r/p2nqppp/5n2/1B2p1B1/4P3/1Q6/PPP2PPP/2KR3R w k - 3 13';
    expect(observe(fen, 'Rxd7', 'Rxd7 Rd1').some(f => f.kind === 'sacrifice')).toBe(true);
    expect(observe(fen, 'Rxd7', 'Rxd7 h3').some(f => f.kind === 'sacrifice')).toBe(false);
  });

  it('requires the same target for an interrupted follow-up', () => {
    const fen = 'r5k1/8/8/8/8/2N5/6BP/6K1 w - - 0 1';
    const contrast = (best: string) => observe(fen, 'h3', 'Rc8 Kh2 Rxc3', best).find(f => f.kind === 'contrast');
    expect(contrast('Kf1 Rc8 Bc6')?.defense).toMatchObject({
      what: 'diverges', stops: { san: 'Rxc3' }, target: { square: 'c3', role: 'knight' },
    });
    expect(contrast('Kf1 Rc8 Ne4')?.defense?.what).not.toBe('diverges');
  });

  it('a loose queen alone cannot earn a sacrifice label', () => {
    const facts = observe('6k1/8/8/4r3/8/8/7P/3Q2K1 w - - 0 1', 'Qd5', 'Rxd5 h3');
    expect(facts.some(f => f.kind === 'sacrifice')).toBe(false);
  });

  it('a check by the same queen does not skewer a queen on a different diagonal (00AB1)', () => {
    const fen = '8/7Q/3p1kp1/1p6/2b5/2P4P/5PPK/4q3 b - - 8 36';
    const fact = observe(fen, 'Qxc3', 'Qh8+ Ke7 Qxc3', 'Qxf2 Qh8+ Ke7').find(f => f.kind === 'contrast');
    expect(fact?.defense).toMatchObject({
      what: 'avoid_skewer', target: { square: 'c3' }, safe: { square: 'f2' },
    });
  });

  it('Bxb6 escapes when the only recapturing pawn is pinned on the c-file', () => {
    const pos = board('r1k5/B1p5/1p6/8/8/8/8/2R1K3 w - - 0 1');
    expect(isTrapped(pos, parseSquare('a7')!)).toBe(false);
  });

  it('does not call a move unique based on duplicate, illegal, or unsorted alternatives', () => {
    const pos = Chess.default();
    const only = (pairs: [string, number][]) => annotateMove(pos, parseUci('e2e4') as NormalMove, {
      evalBefore: { cp: 0 }, evalAfter: { cp: 0 }, winDrop: 0, bestUci: 'e2e4',
      lines: pairs.map(([uci, cp]) => ({ pvUci: [uci], eval: { cp } })),
    }).some(f => f.kind === 'only_move');
    expect(only([['e2e4', 0], ['e2e4', -500], ['a1a8', -500]])).toBe(false);
    expect(only([['e2e4', 0], ['a2a4', -500], ['d2d4', -2]])).toBe(false);
    expect(only([['e2e4', 0], ['a2a4', -500], ['d2d4', -400]])).toBe(true);
  });
});
