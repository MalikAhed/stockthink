import { describe, expect, it } from 'vitest';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { parseSquare } from 'chessops/util';
import { seeSquare } from '@backend/concepts/primitives';
import { parseGame } from '@backend/analysis/pgn';
import { buildMoveReport } from '@backend/analysis/report';
import type { EvalScore } from '@backend/analysis/winprob';
import type { PositionAnalysis } from '@backend/engine/engine';
import { composeComment } from '@backend/compose/compose';
import { buildWalkthrough } from '@frontend/ui/walkthrough';
import { formatEval } from '@frontend/ui/coach';

function analysis(fen: string, pvUci: string[], score: EvalScore): PositionAnalysis {
  return {
    fen, lines: [{ multipv: 1, depth: 14, eval: score, pvUci }],
    bestmoveUci: pvUci[0], terminal: false,
  };
}

function review(pgn: string, best: string[], reply: string[], after: EvalScore = { cp: -400 }) {
  const ply = parseGame(pgn).plies.at(-1)!;
  return buildMoveReport(ply, analysis(ply.fenBefore, best, { cp: 0 }),
    analysis(ply.fenAfter, reply, after), new Map());
}

const trap = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nd4 4. Nxe5';

describe('commentary grounded in independent branches', () => {
  it('identifies the actual double attack instead of a vague loss of central control', () => {
    const move = review(trap, ['f3d4', 'e5d4'], ['d8g5', 'e5f7']);
    const { text, chips } = composeComment(move);
    expect(text).toContain('Qg5 attacks both the knight on e5 and the pawn on g2');
    expect(text).toContain('Nxd4');
    expect(chips.map(c => [c.kind, c.fen, c.sanPv[0]])).toEqual([
      ['best', move.fenBefore, 'Nxd4'],
      ['refutation', move.fenAfter, 'Qg5'],
    ]);
    for (const chip of chips)
      expect(buildWalkthrough(chip, move.san)).toHaveLength(chip.uciPv.length + 1);
  });

  it('finds a legal defense to the same mating attempt after the alternative', () => {
    const move = review(trap + ' Qg5 5. Nxf7 Qxg2 6. Rf1 Qxe4+ 7. Be2',
      ['d1e2', 'd4f3', 'e1d1'], ['d4f3', 'a2a3'], { mate: -1 });
    const { text, chips } = composeComment(move);
    expect(text).toContain('Nf3# is immediate checkmate');
    expect(text).toContain('After Qe2, Nf3+ can be met with Kd1');
    expect(chips[1].uciPv).toEqual(['d4f3']);
    expect(chips[1].sanPv).toEqual(['Nf3#']);
  });

  it('does not label an equal exchange as a loss when the reply recaptures', () => {
    const move = review('[FEN "3rk3/3r4/8/8/8/8/8/3RK3 w - - 0 1"]\n\n1. Rxd7',
      ['e1e2'], ['d8d7', 'e1e2']);
    expect(move.facts.some(f => f.kind === 'refutation')).toBe(false);
  });

  it('shows how accepting a queen sacrifice leads to mate on the next move', () => {
    const move = review('[FEN "4kb1r/p2n1ppp/4q3/4p1B1/4P3/1Q6/PPP2PPP/2KR4 w k - 0 16"]\n\n16. Qb8+',
      ['b3b8'], ['d7b8', 'd1d8'], { mate: 1 });
    const { text, chips } = composeComment(move);
    expect(text).toContain('If Nxb8 takes the queen, Rd8# delivers checkmate');
    expect(chips[0].sanPv).toEqual(['Qb8+', 'Nxb8', 'Rd8#']);
    expect(buildWalkthrough(chips[0], move.san, true)[0].caption).toContain('You found Qb8+');
  });

  it('counts capture promotion and excludes a rook used for castling', () => {
    const promote = Chess.fromSetup(parseFen('r3k3/1P6/8/8/8/8/8/4K3 w - - 0 1').unwrap()).unwrap();
    expect(seeSquare(promote, parseSquare('a8')!)).toBe(13); // rook + queen minus pawn
    const castle = Chess.fromSetup(parseFen('4k3/8/8/8/8/8/8/4K2R w K - 0 1').unwrap()).unwrap();
    expect(seeSquare(castle, parseSquare('h1')!)).toBe(0);
  });

  it('keeps the side delivering mate visible in the signed score', () => {
    expect(formatEval({ mate: -2 })).toBe('−M2');
    expect(formatEval({ mate: 2 })).toBe('+M2');
  });
});

describe('consequences on replayed positions', () => {
  it('explains who protects the mating piece and shows how an alternative can recapture', () => {
    const move = review('1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6',
      ['d8e7', 'b1c3'], ['h5f7'], { mate: 1 });
    move.defenseLine = { sanPv: ['Qe7', 'Qxf7+', 'Qxf7'], uciPv: ['d8e7', 'h5f7', 'e7f7'], eval: { cp: -400 } };
    const { reason, alternative, chips } = composeComment(move);
    expect(reason).toContain('bishop on c4 protects f7, so the king cannot take the queen');
    expect(alternative).toContain('After Qe7, Qxf7+ can be met with Qxf7');
    const test = chips.find(chip => chip.testReply)!;
    expect(test.eval).toBeUndefined();
    expect(test.fen).toBe(move.fenBefore);
    expect(buildWalkthrough(test, move.san)).toHaveLength(4);
    const mate = chips.find(chip => chip.kind === 'refutation')!;
    expect(buildWalkthrough(mate, move.san)[1].caption).toContain('bishop on c4 protects f7');
  });

  it('explains the difference when both moves allow the same checking capture (00BJm)', () => {
    const move = review('[FEN "r2q1rk1/1Q2bppp/p1N1p3/1p6/2pP1n2/2P5/PP3PPP/R4RK1 b - - 1 18"]\n\n18... Qd5',
      ['d8d6', 'c6e7', 'g8h8'], ['c6e7', 'g8h8', 'e7d5', 'e6d5'], { cp: 600 });
    const { text } = composeComment(move);
    expect(text).toContain('Nxe7+ checks the king and attacks the queen on d5');
    expect(text).toContain('Nxd5 takes the queen');
    expect(text).toContain('After Qd6, Nxe7+ no longer attacks the queen on d6');
    expect(text).not.toContain('bishop on e7 hanging');
  });

  it('connects a discovered attack to the actual capture in the line (001XA)', () => {
    const move = review('[FEN "1qr2rk1/pb2bppp/8/8/2p1N3/P1Bn2P1/2Q2PBP/1R3RK1 b - - 3 23"]\n\n23... Qc7',
      ['b8a8'], ['b1b7', 'c7b7', 'e4f6', 'e7f6', 'g2b7'], { cp: 500 });
    const { text } = composeComment(move);
    expect(text).toContain('Nf6+ lets the bishop on g2 attack the queen on b7');
    expect(text).toContain('Bxb7 takes the queen');
    expect(text).not.toContain('forced');
  });

  it('identifies the diagonal and a legal flight square after a different pawn push', () => {
    const move = review('1. f3 e5 2. g4', ['e2e4', 'd8h4', 'e1e2'], ['d8h4'], { mate: -1 });
    const { text } = composeComment(move);
    expect(text).toContain('h4–e1 diagonal');
    expect(text).toContain('After e4, Qh4+ can be met with Ke2');
  });
});

it('separates an illustrative double check from the original short search (00GiQ)', () => {
  const move = review('[FEN "5r2/1p3p1k/6pp/p1qp1P2/7Q/5N2/6PP/5N1K b - - 4 31"]\n\n31... b5',
    ['c5d6'], ['f3g5', 'h7g7', 'f5f6', 'g7f6'], { cp: 400 });
  const { text, chips } = composeComment(move);
  expect(text).toContain('Kxf6 permits Ne4+');
  expect(text).toContain('queen on c5 with double check');
  expect(text).toContain('With Qd6, f6+ can be answered by Qxf6');
  expect(move.replyLine?.uciPv).toHaveLength(4);
  const example = chips.find(chip => chip.illustrativeEnd)!;
  expect(buildWalkthrough(example, move.san).at(-1)?.note).toContain('beyond the engine line');
});

it('looks beyond a shared recapture to explain why the second check fails (01GBu)', () => {
  const move = review('[FEN "5r1k/3p2bp/p4pp1/qp1br3/4P3/1Q4B1/PP2RPPP/4R1K1 w - - 0 23"]\n\n23. exd5',
    ['b3c2'], ['a5e1', 'e2e1', 'e5e1'], { mate: -2 });
  const { text } = composeComment(move);
  expect(text).toContain('After Qc2, the pawn on e4 blocks the rook on e5');
  expect(text).toContain('Rxe1# is no longer possible');
});

it('explains the blockers on the c-file instead of unrelated central control (01gcG)', () => {
  const move = review('[FEN "2r2rk1/pp3ppp/2n5/q2p4/3Pn3/P1P2B2/2QB1PPP/R1R3K1 b - - 0 16"]\n\n16... Nxd4',
    ['f7f5'], ['c3d4', 'a5d2', 'c2c8', 'd2f2', 'g1h1', 'f7f5', 'c8e6', 'g8h8', 'e6d5'], { cp: 347 });
  const { text } = composeComment(move);
  expect(text).toContain('After f5, the pawn on c3 and the knight on c6 still block the queen’s path to c8');
  expect(text).not.toContain('controls e4');
});

describe('verified coaching on practical mistakes', () => {
  it('uses the actual three captures on c3 from either side of the exchange', () => {
    const pgn = '[FEN "r3r1k1/p4ppp/5q2/2p5/3p2Q1/3P4/PPP2PPP/R4RK1 w - - 0 16"]\n\n16. c3';
    const loses = review(pgn, ['f1e1'], ['d4c3', 'b2c3', 'f6c3']);
    const takes = review(pgn + ' dxc3', ['d4c3'], ['b2c3', 'f6c3'], { cp: 0 });
    for (const m of [loses, takes]) {
      const { text } = composeComment(m);
      expect(text).toMatch(/dxc3.*bxc3.*Qxc3.*pawn/);
      expect(text).not.toMatch(/simply takes|without giving up|free pawn/);
    }
  });

  it('distinguishes en passant from attacking another pawn', () => {
    const pgn = '[FEN "r1b1r1k1/ppp2ppp/5q2/3P4/3p4/3P4/PPP1BPPP/R2Q1RK1 b - - 3 12"]\n\n12... c5';
    const allows = review(pgn, ['b7b6'], ['d5c6', 'f6c6'], { cp: 300 });
    const takes = review(pgn + ' 13. dxc6', ['d5c6'], ['f6c6'], { cp: 0 });
    for (const m of [allows, takes])
      expect(composeComment(m).text).toContain('dxc6 takes the pawn on c5 en passant');
  });

  it('checks that the alternative leaves a blocker in the mating path (02e9J)', () => {
    const move = review('[FEN "2rr2k1/1q1nbppp/3pp3/1p2n3/1P1QPP2/4N1P1/PB2N1KP/2RR4 b - - 0 23"]\n\n23... Nc6',
      ['c8a8'], ['d4g7'], { mate: 1 });
    expect(composeComment(move).alternative).toContain('After Ra8, the knight on e5 blocks the queen on d4');
  });

  it('distinguishes a distant check from a queen left next to the enemy king (07IhE)', () => {
    const move = review('[FEN "2Q5/1K2k2p/6p1/5p2/8/6PP/8/8 w - - 1 60"]\n\n60. Qd8+',
      ['c8c7'], ['e7d8']);
    expect(composeComment(move).alternative).toContain('queen on c7 is out of reach of the king on e7');
  });

  it('connects an absolute pin to the subsequent loss and verifies the castling defense', () => {
    const move = review('[FEN "r2qk2r/pp3p2/1bpp3p/6pb/3pP3/1BP3BP/P2Q1PP1/1R2K2R w Kkq - 0 18"]\n\n18. cxd4',
      ['e1h1'], ['b6a5', 'b3c2', 'a5d2', 'e1d2']);
    const { reason, alternative } = composeComment(move);
    expect(reason).toMatch(/Ba5 pins the queen on d2.*Bxd2\+/);
    expect(alternative).toContain('O-O puts the king on g1');
  });

  it('does not hide mate in one behind a small win probability change', () => {
    const move = review('1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. d3',
      ['h5f7'], ['d7d6'], { cp: 0 });
    const { text } = composeComment(move);
    expect(text).toContain('Qxf7# would have ended the game immediately.');
    expect(text).toContain('bishop on c4');
  });
});

it('replays both sides of a two-move back-rank mate to locate a new block', () => {
  const move = review('[FEN "r1br2k1/4bppp/5P2/1p6/p2p4/P6P/1PqNQPP1/R1B1R1K1 b - - 0 21"]\n\n21... Bxf6',
    ['e7c5'], ['e2e8', 'd8e8', 'e1e8'], { mate: 2 });
  expect(composeComment(move).alternative).toMatch(/After Bc5.*Rxe8\+.*check can be blocked with Bf8/);
});

it('explains the payoff of a missed attack even when both moves attack the same queen', () => {
  const move = review('[FEN "rnb1k2r/pp3ppp/4p3/8/2Pq4/PQn5/5PPP/R1B1KBNR w KQkq - 0 11"]\n\n11. Be3',
    ['g1f3', 'd4d1', 'b3d1', 'c3d1', 'e1d1'], ['d4f6', 'f1d3']);
  expect(composeComment(move).alternative).toMatch(/Nf3 attacks the queen.*Qd1\+.*Kxd1 wins the knight/);
});

it('shows what the promoted pawn gains after the queen comes off', () => {
  const move = review('[FEN "2R5/3P2k1/3r4/1K6/8/8/8/8 w - - 0 56"]\n\n56. d8=Q',
    ['d7d8q'], ['d6d8', 'c8d8'], { cp: 450 });
  expect(composeComment(move).text).toContain('The pawn has traded for a rook in this line.');
});

it('finds bishop development in a quiet alternative', () => {
  const move = review('[FEN "r1b2rk1/ppp2ppp/5q2/3P4/3p4/3P4/PPP1BPPP/R2QK2R b KQ - 1 11"]\n\n11... Re8',
    ['b7b6', 'e2f3', 'c8b7'], ['e1h1', 'c8d7'], { cp: 75 });
  expect(composeComment(move).text).toContain('Re8 pins the bishop on e2, but O-O breaks the pin. b6 frees b7 for the bishop on c8');
});

it('distinguishes two branches where exactly the same recapture is legal', () => {
  const move = review('[FEN "rn2kb1r/pp2qppp/2p2n2/4p1B1/2B1P3/1QN5/PPP2PPP/R3K2R b KQkq - 1 9"]\n\n9... b5',
    ['e7c7'], ['c3b5', 'e7b4'], { cp: 80 });
  const { reason, alternative } = composeComment(move);
  expect(reason).toMatch(/Nxb5.*If cxb5.*Bxb5\+.*c6/);
  expect(alternative).toMatch(/Qc7 keeps the pawn on b7.*Nb5 takes nothing.*cxb5/);
});

it('explains the queen exchange and the open file for the rook', () => {
  const move = review('[FEN "r5k1/5p1p/6p1/p7/P2q4/8/5PPP/R2Q2K1 b - - 1 24"]\n\n24... Qe5',
    ['d4d1', 'a1d1', 'a8c8'], ['g2g3', 'e5f6'], { cp: 75 });
  expect(composeComment(move).text).toContain('Qxd1+ offers a queen trade. After Rxd1, Rc8 takes the open c-file.');
});

it.each([
  ['8/5p2/p1k3p1/2Pb4/6K1/P3B3/5P1P/8 b - - 0 47', 'Ba2', 'd5a2', 'g4g5', 'a2d5'],
  ['8/5p2/p1k3p1/2P3K1/8/P3B3/b4P1P/8 b - - 2 48', 'Bb3', 'a2b3', 'g5f6', 'c6d7'],
  ['8/5p2/p1k2Kp1/2P5/8/Pb2B3/5P1P/8 b - - 4 49', 'Ba2', 'b3a2', 'f6e7', 'a2c4'],
])('identifies the pawn held by the bishop after %s', (fen, san, uci, reply, next) => {
  const move = review(`[FEN "${fen}"]\n\n${san}`, [uci], [reply, next], { cp: 0 });
  expect(composeComment(move).text).toContain('guards f7');
});
