/**
 * StockThink labels use the engine pass and tactical facts.
 *
 * - Heuristic ladder on mover-POV win% drop:
 *   Best PV1 / Excellent ≤2 / Good ≤5 / Inaccuracy ≤10 / Mistake ≤20 / Blunder >20,
 *   softened one step in already-decided positions
 * - Book: named position with at most five percentage points lost.
 * - Forced: single legal move (stage-2 fact).
 * - Brilliant: clean-room freechess rule — a SEE-verified sacrifice that is
 *   (near-)best and doesn't leave the mover lost.
 * - Great: the only good move in a critical position (top-2 gap ≥10 win%).
 * - Miss: a concrete winning resource (mate / free piece / fork) existed and
 *   the played move let it go.
 */
import type { Fact } from '../concepts/facts';
import type { MoveReport } from './report';
import { winPercent } from './winprob';

export type Classification =
  | 'brilliant'
  | 'great'
  | 'best'
  | 'excellent'
  | 'good'
  | 'book'
  | 'forced'
  | 'inaccuracy'
  | 'mistake'
  | 'blunder'
  | 'miss';

const has = (facts: Fact[], kind: Fact['kind']): boolean => facts.some(f => f.kind === kind);

/** Mover-POV win% from a white-POV eval-derived percentage. */
const povPercent = (color: 'white' | 'black', whitePercent: number): number =>
  color === 'white' ? whitePercent : 100 - whitePercent;

export function classifyMove(
  m: MoveReport,
  isBook: boolean,
): Classification {
  const facts = m.facts;

  if (has(facts, 'forced')) return 'forced';
  if (has(facts, 'delivers_mate')) return 'best';

  // Mate scores retain their sign in White's perspective. In a position
  // already lost by force, the chance curve is nearly flat. Only criticize
  // a shorter defense when a scored alternative actually lasts longer.
  const beforeMate = m.evalBefore.mate;
  const afterMate = m.evalAfter.mate;
  const against = m.color === 'black' ? 1 : -1;
  if (beforeMate && afterMate && Math.sign(beforeMate) === against && Math.sign(afterMate) === against) {
    if (!m.wasBest && Math.abs(afterMate) < Math.abs(beforeMate)) return 'inaccuracy';
    return 'best';
  }

  const drop = m.winDrop;
  // A newly discovered mating attack against the mover can cost only a
  // couple of points on the saturated chance curve. Don't praise it.
  const matedSoon = afterMate !== undefined && Math.sign(afterMate) === against;
  if (matedSoon && !m.wasBest && drop <= 5) return 'inaccuracy';
  // Named openings include unsound gambits and traps, not just sound moves.
  if (isBook && !m.drawReason && !m.claimableDraw && drop <= 5) return 'book';
  const afterPov = povPercent(m.color, m.winPercentAfter);
  const beforePov = povPercent(m.color, winPercent(m.evalBefore));

  // A top candidate gets zero loss for accuracy, but that must not mask a
  // contradiction between searches when handing out exceptional labels.
  const supported = !m.drawReason && !m.claimableDraw && !matedSoon &&
    beforePov - afterPov <= 5 && drop <= 2;
  if (supported && has(facts, 'sacrifice') && afterPov >= 40 && beforePov < 95)
    return 'brilliant';

  // Great: found the only good move in a critical position.
  if (supported && m.wasBest && afterPov >= 30 && has(facts, 'only_move')) return 'great';

  // Miss: a concrete winning resource existed and was let go (shown instead
  // of inaccuracy/mistake when the player is still not lost).
  const missedConcrete =
    has(facts, 'missed_mate') || has(facts, 'missed_free_piece') || has(facts, 'missed_fork');
  if (missedConcrete && drop >= 10 && afterPov >= 45) return 'miss';

  let verdict: Classification;
  if (m.wasBest) verdict = 'best';
  else if (drop <= 2) verdict = 'excellent';
  else if (drop <= 5) verdict = 'good';
  else if (drop <= 10) verdict = 'inaccuracy';
  else if (drop <= 20) verdict = 'mistake';
  else verdict = 'blunder';

  // chess.com-style leniency (Game Review behavior, mirrored from the
  // freechess clean-room reimplementation): when the game is already decided
  // — still completely winning after the move, or completely lost before it —
  // the drop barely changes the expected result, so the label softens one
  // step. Never softened into a forced mate against the mover.
  if ((afterPov >= 80 || beforePov <= 20) && !matedSoon) {
    if (verdict === 'blunder') verdict = 'mistake';
    else if (verdict === 'mistake') verdict = 'inaccuracy';
    else if (verdict === 'inaccuracy') verdict = 'good';
  }
  return verdict;
}
