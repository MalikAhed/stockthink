/**
 * Mode A composer (V2 M4) — structure (cause→consequence→better) and the
 * hard rules R1 (no eval numbers in prose) / R2 (no PV dumps) / R3 (no
 * eval-speak fallback).
 */
import { describe, expect, it } from 'vitest';
import { composeComment } from '@backend/compose/compose';
import type { MoveReport } from '@backend/analysis/report';
import type { Fact } from '@backend/concepts/facts';

const move = (over: Partial<MoveReport>): MoveReport =>
  ({
    ply: 9,
    moveNumber: 5,
    color: 'white',
    san: 'Qh6',
    uci: 'd2h6',
    fenBefore: 'fenB',
    fenAfter: 'fenA',
    epdAfter: '',
    evalBefore: { cp: 0 },
    evalAfter: { cp: -300 },
    winPercentAfter: 38,
    winDrop: 24,
    accuracy: 30,
    bestUci: 'd2e3',
    bestSan: 'Qe3',
    wasBest: false,
    lines: [{ eval: { cp: 0 }, sanPv: ['Qe3', 'Rc7'], uciPv: ['d2e3', 'c8c7'] }],
    facts: [] as Fact[],
    classification: 'blunder',
    openingName: null,
    ...over,
  }) as MoveReport;

/** R1/R3 watchdog: no eval-speak may ever reach prose. */
const assertNoEvalSpeak = (text: string) => {
  expect(text).not.toMatch(/%|centipawn|\beval\b|win(ning)? chance|accuracy|\d+\.\d+/i);
  expect(text).not.toMatch(/cost (White|Black|you)/i);
};

/** R2 watchdog: three or more consecutive SAN tokens = a PV dump. */
const assertNoPvDump = (text: string) => {
  expect(text).not.toMatch(/([KQRBN]?[a-h]?x?[a-h][1-8][+#]?\s+){3,}/);
};

describe('composeComment — bad moves (cause → consequence → better)', () => {
  const hangFact: Fact = {
    kind: 'hangs_piece',
    piece: { role: 'knight', square: 'c3' },
    capture: { san: 'Rxc3', uci: 'c8c3' },
  };
  const missedFact: Fact = {
    kind: 'missed_fork',
    move: { san: 'Nd4', uci: 'b3d4' },
    targets: [
      { role: 'king', square: 'g8' },
      { role: 'queen', square: 'd7' },
    ],
  };

  it('cause comes before the better move, and the better move has a WHY', () => {
    const c = composeComment(move({ facts: [hangFact, missedFact] }));
    expect(c.text).toContain('knight on c3 hanging');
    expect(c.text).toContain('Rxc3');
    expect(c.text).toContain('Nd4 would have forked');
    expect(c.text.indexOf('hanging')).toBeLessThan(c.text.indexOf('Nd4'));
    assertNoEvalSpeak(c.text);
    assertNoPvDump(c.text);
  });

  it('marks an unsupported diagnosis as uncertain and suggests a comparison', () => {
    const c = composeComment(move({ facts: [] }));
    expect(c.text).toBe('No clear tactical cause was found. Compare the replies to Qh6 and Qe3.');
    assertNoEvalSpeak(c.text);
  });

  it('"explain more" on a bad move never recites purpose facts as praise (U1)', () => {
    const c = composeComment(
      move({
        facts: [
          hangFact,
          { kind: 'positional', fact: { kind: 'develops', role: 'knight', square: 'f3' } },
          { kind: 'defends_piece', piece: { role: 'bishop', square: 'd3' } } as Fact,
        ],
      }),
    );
    expect(c.more).toBeNull();
    expect(c.text).not.toMatch(/develop|protect/i);
    expect(c.text).toContain('Rxc3');
    assertNoEvalSpeak(c.text);
  });

  it('excludes unrelated threats even when another capture ranks higher', () => {
    const c = composeComment(move({
      facts: [
        hangFact,
        { kind: 'ignores_threat', piece: { role: 'bishop', square: 'g5' },
          capture: { san: 'hxg5', uci: 'h6g5' } },
      ],
      replyLine: { eval: { cp: -300 }, sanPv: ['hxg5'], uciPv: ['h6g5'] },
    }));
    expect(c.reason).toContain('bishop on g5');
    expect(c.reason).toContain('hxg5');
    expect(c.text + c.more).not.toMatch(/Rxc3|knight/);
  });

  it('keeps the explanation and the alternative separate for the interface', () => {
    const c = composeComment(move({ facts: [hangFact, missedFact] }));
    expect(c.text).toBe(`${c.reason} ${c.alternative}`);
    expect(c.reason).toContain('Rxc3');
    expect(c.alternative).toContain('Nd4');
    expect(c.reason).not.toContain('Nd4');
  });

  it('cancels matching captures before describing the material cost', () => {
    const c = composeComment(move({
      facts: [{ kind: 'contrast', reply: { san: 'Qb3', uci: 'd1b3' },
        best: { san: 'Qe3', uci: 'd2e3' }, problem: {
          what: 'line', via: { san: 'Qxb4', uci: 'b3b4' },
          victim: { role: 'queen', square: 'b4' },
          taken: ['queen', 'pawn', 'pawn', 'pawn'], given: ['queen', 'pawn'],
        },
      }],
    }));
    expect(c.text).toContain('two pawns');
    expect(c.text).not.toMatch(/wins the queen|a pawn and a pawn/);
  });

  it('names a missed opportunity without blaming an unproven error', () => {
    const c = composeComment(
      move({ classification: 'miss', winDrop: 12, winPercentAfter: 80, facts: [missedFact] }),
    );
    expect(c.text).toBe('Nd4 would have forked the king and the queen on d7.');
    const withCause = composeComment(
      move({ classification: 'miss', winDrop: 12, facts: [hangFact, missedFact] }),
    );
    expect(withCause.reason).toContain('Rxc3');
  });

  it('material gains are limited to the analyzed line', () => {
    const c = composeComment(
      move({
        facts: [
          { kind: 'missed_idea', move: { san: 'Qb4+', uci: 'e7b4' }, ideas: [{ what: 'wins_material', role: 'bishop' }] } as Fact,
        ],
      }),
    );
    expect(c.text).toBe('Qb4+ would have won the bishop in this line.');
  });

  it('non-best moves carry a Best-line chip instead of a PV in prose', () => {
    const c = composeComment(move({ facts: [hangFact] }));
    expect(c.chips.some(ch => ch.label === 'Best: Qe3')).toBe(true);
    assertNoPvDump(c.text);
  });
});

describe('composeComment — good moves (purpose)', () => {
  it('renders the top purpose facts', () => {
    const c = composeComment(
      move({
        classification: 'best',
        wasBest: true,
        winDrop: 0,
        facts: [
          {
            kind: 'creates_fork',
            forker: { role: 'knight', square: 'c7' },
            targets: [
              { role: 'king', square: 'e8' },
              { role: 'rook', square: 'a8' },
            ],
          },
        ],
      }),
    );
    expect(c.text).toContain('knight on c7 forks the king and the rook on a8');
    assertNoEvalSpeak(c.text);
  });

  it('same evidence gives the same verdict regardless of move number', () => {
    const c = composeComment(move({ classification: 'good', winDrop: 3, facts: [] }));
    expect(c.text.length).toBeGreaterThan(0);
    expect(c.text.length).toBeLessThan(60);
    // deterministic: same ply → same sentence
    expect(composeComment(move({ classification: 'good', winDrop: 3, facts: [] })).text).toBe(c.text);
    const other = composeComment(move({ ply: 11, classification: 'good', winDrop: 3, facts: [] }));
    expect(other.text).toBe(c.text);
    assertNoEvalSpeak(c.text);
  });

  it.each(['forced', 'best', 'inaccuracy'] as const)('shows the existing mating threat on a %s move', classification => {
    const c = composeComment(
      move({
        classification,
        evalBefore: { mate: -3 },
        evalAfter: { mate: -2 },
        replyLine: { eval: { mate: -2 }, sanPv: ['Qb8+'], uciPv: ['b2b8'] },
        winDrop: 2,
        facts: [
          { kind: 'defends_piece', piece: { role: 'bishop', square: 'd3' } } as Fact,
          { kind: 'allows_mate', mateIn: 2, firstMove: { san: 'Qb8+', uci: 'b2b8' } } as Fact,
        ],
      }),
    );
    expect(c.text).toContain('White was already facing forced mate.');
    expect(c.text).toContain('Qb8+');
    expect(c.text).not.toMatch(/protects|allows|better|saved/);
    if (classification === 'forced') expect(c.text).toContain('only legal move');
    expect(c.chips.some(chip => chip.kind === 'refutation')).toBe(true);
  });

  it('a candidate ranking is never presented as an explanation', () => {
    const sc = { kind: 'second_candidate', best: { san: 'Qe3', uci: 'd2e3' } } as Fact;
    const c = composeComment(move({ classification: 'good', winDrop: 4, facts: [sc] }));
    expect(c.text).toBe('No immediate tactic stands out.');
    // but a real purpose fact still outranks it
    const c2 = composeComment(
      move({
        classification: 'good',
        winDrop: 4,
        facts: [sc, { kind: 'positional', fact: { kind: 'develops', role: 'knight', square: 'f3' } }],
      }),
    );
    expect(c2.text).toContain('knight');
    expect(c2.more ?? '').not.toContain('candidate'); // context fact, never spilled into "more"
  });

  it('acknowledges uncertainty on an inaccuracy without a proven cause', () => {
    const c = composeComment(
      move({
        classification: 'inaccuracy',
        winDrop: 6,
        facts: [{ kind: 'second_candidate', best: { san: 'Qe3', uci: 'd2e3' } } as Fact],
      }),
    );
    expect(c.text).toContain('No clear tactical cause was found.');
    expect(c.text).toContain('Qe3');
    expect(c.text).not.toMatch(/better|candidate/);
  });

  it('focuses on the missed tactical idea even when the move is hard to find', () => {
    const c = composeComment(
      move({
        classification: 'mistake',
        winDrop: 15,
        facts: [
          { kind: 'missed_mate_threat', move: { san: 'Qf6', uci: 'f4f6' } } as Fact,
          { kind: 'hard_to_find', move: { san: 'Qf6', uci: 'f4f6' } } as Fact,
        ],
      }),
    );
    expect(c.text).toBe('Qf6 would have set up a direct mating threat.');
    expect(c.more).toBeNull(); // context fact never leaks into "more"
  });

  it('book moves name the opening', () => {
    const c = composeComment(move({ classification: 'book', openingName: "King's Indian Defense" }));
    expect(c.text).toBe("Book: King's Indian Defense.");
  });

  it('extra facts go to "explain more", not the main text', () => {
    const c = composeComment(
      move({
        classification: 'best',
        wasBest: true,
        winDrop: 0,
        facts: [
          { kind: 'wins_tempo', target: { role: 'queen', square: 'h4' } },
          { kind: 'positional', fact: { kind: 'develops', role: 'knight', square: 'f3' } },
          { kind: 'positional', fact: { kind: 'center_gain' } },
        ],
      }),
    );
    expect(c.text).toContain('gains time');
    expect(c.more).toContain('center');
    assertNoEvalSpeak(c.text + ' ' + (c.more ?? ''));
  });
});

describe('draw rules in commentary', () => {
  it.each([
    ['threefold', 'at least three times'],
    ['fivefold', 'five times'],
    ['fifty-move', '50 moves'],
    ['seventy-five-move', '75 moves'],
  ] as const)('makes a final %s draw explicit without suggesting more play', (drawReason, phrase) => {
    const report = move({ drawReason, facts: [{ kind: 'wins_tempo', target: { role: 'bishop', square: 'c3' } }] });
    const c = composeComment(report);
    expect(c.text).toContain(phrase);
    expect(c.text).not.toContain('bishop');
    expect(c.chips).toEqual([]);
  });

  it.each(['threefold', 'fifty-move'] as const)('does not end the game when %s is optional', claimableDraw => {
    const c = composeComment(move({ claimableDraw }));
    expect(c.text).toContain('Black can claim a draw');
    expect(c.text).toContain('or play on');
    expect(c.chips.length).toBeGreaterThan(0);
  });
});
