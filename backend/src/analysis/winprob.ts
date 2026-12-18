/**
 * Evaluation → win-probability math.
 *
 * Formulas verified against primary sources (2026-06):
 *  - lichess lila ui/lib/src/ceval/winningChances.ts (sigmoid, clamps, mate mapping)
 *  - https://lichess.org/page/accuracy (move accuracy curve)
 *
 * Game accuracy combines local volatility with the harmonic mean.
 * This is an estimate of move quality, not a player rating.
 *
 * Everything downstream (eval bar, classification ladder, accuracy, graph)
 * speaks win-probability, never raw centipawns. All evals are stored from
 * White's point of view.
 */

/** Engine score for one position, white POV. Exactly one of cp/mate is set. */
export interface EvalScore {
  cp?: number;
  mate?: number;
}

/** Fit constant from lila PR #11148 (curve_fit on 75k positions). */
const MULTIPLIER = -0.00368208;

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), hi);

/** Raw sigmoid: cp → winning chances in [-1, 1] (no clamping). */
const rawWinningChances = (cp: number): number => 2 / (1 + Math.exp(MULTIPLIER * cp)) - 1;

/** cp → winning chances, cp clamped to ±1000 like lichess. */
const cpWinningChances = (cp: number): number => rawWinningChances(clamp(cp, -1000, 1000));

/**
 * Mate-in-N → winning chances via synthetic cp = (21 − min(10, N)) · 100,
 * fed through the UNclamped sigmoid: M1 ≈ 0.9987, M10+ ≈ 0.9657 — always
 * above the cp ceiling (0.9509 at ±1000cp), so a forced mate always fills
 * the bar more than any cp eval, without pinning at 100%.
 */
const mateWinningChances = (mate: number): number => {
  const cp = (21 - Math.min(10, Math.abs(mate))) * 100;
  return rawWinningChances(cp * (mate > 0 ? 1 : -1));
};

/** Eval → winning chances in [-1, 1], white POV. */
export const winningChances = (ev: EvalScore): number =>
  ev.mate !== undefined ? mateWinningChances(ev.mate) : cpWinningChances(ev.cp ?? 0);

/** Eval → Win% in [0, 100] for White. Win% = 50 + 50·chances. */
export const winPercent = (ev: EvalScore): number => 50 + 50 * winningChances(ev);

/** Winning chances for a given color (white chances negated for black). */
export const povChances = (color: 'white' | 'black', ev: EvalScore): number =>
  color === 'white' ? winningChances(ev) : -winningChances(ev);

/**
 * Mover's win% drop caused by a move: Win%(before) − Win%(after), from the
 * mover's POV, floored at 0 (improving on the expected eval is not a gain
 * to punish). This is the input to the classification ladder and accuracy.
 */
export const winPercentDrop = (
  mover: 'white' | 'black',
  before: EvalScore,
  after: EvalScore,
): number => {
  const b = 50 + 50 * povChances(mover, before);
  const a = 50 + 50 * povChances(mover, after);
  return Math.max(0, b - a);
};

/**
 * Per-move accuracy in [0, 100] — lichess curve, verified verbatim:
 * 103.1668100711649·e^(−0.04354415386753951·drop) − 3.166924740191411 (+1 bonus).
 */
export const moveAccuracy = (winDrop: number): number => {
  if (winDrop <= 0) return 100;
  const raw = 103.1668100711649 * Math.exp(-0.04354415386753951 * winDrop) - 3.166924740191411;
  return clamp(raw + 1, 0, 100);
};

/**
 * UCI scores arrive from the SIDE TO MOVE's perspective: normalize to white POV
 * once, at the parse layer, and never think about it again.
 */
export const toWhitePov = (sideToMove: 'white' | 'black', ev: EvalScore): EvalScore =>
  sideToMove === 'white'
    ? ev
    : { cp: ev.cp !== undefined ? -ev.cp : undefined, mate: ev.mate !== undefined ? -ev.mate : undefined };

interface ScoredMove {
  color: 'white' | 'black';
  evalBefore: EvalScore;
  winPercentAfter: number;
  accuracy: number;
}

/**
 * Based on the method published at https://lichess.org/page/accuracy.
 * A mistake that changes the game should matter more than an uneventful
 * endgame move. Bound the spread so neither a quiet nor a volatile window
 * can dominate. Use the color of each ply for games that start with Black.
 */
export function gameAccuracy(moves: readonly ScoredMove[], color: ScoredMove['color']): number {
  if (!moves.length) return 100;
  const chances = [winPercent(moves[0].evalBefore), ...moves.map(m => m.winPercentAfter)];
  const width = clamp(Math.floor(moves.length / 10), 2, 8);
  let count = 0, totalWeight = 0, weighted = 0, reciprocals = 0;
  for (let i = 0; i < moves.length; i++) {
    const m = moves[i];
    if (m.color !== color) continue;
    // Share the first complete window across the opening plies.
    const start = Math.max(0, i + 2 - width);
    const window = chances.slice(start, start + width);
    const mean = window.reduce((a, b) => a + b, 0) / width;
    const variance = window.reduce((a, b) => a + (b - mean) ** 2, 0) / width;
    const weight = clamp(Math.sqrt(variance), 0.5, 12);
    weighted += weight * m.accuracy;
    totalWeight += weight;
    reciprocals = m.accuracy === 0 ? Infinity : reciprocals + 1 / m.accuracy;
    count++;
  }
  if (!count) return 100; // The UI displays a dash when this side never moved.
  const harmonic = count / reciprocals;
  return Math.round(10 * (weighted / totalWeight + harmonic) / 2) / 10;
}
