/** Coaching built from claims the learner can check on either board. */
import {
  actualExchange, bishopDefense, checkingTempo, closedRay, compareBoards, counterplayExample, decisivePin, doubleCheckExample,
  finalMate, freesBishop, immediateFinish, laterDefense, matingReply, opensCheckingLine, playedPurpose, promotionTrade, queenTrade, sacrificeFollowUp, supportedCheck,
} from './evidence';
import { quietLesson, quietPlan } from './quiet';
import { endgameLesson } from './endgame';
import { renderDefense, renderFact, renderProblem } from './templates';
import type { MoveReport } from '../analysis/report';
import type { Fact } from '../concepts/facts';


export interface VariationChip {
  label: string;
  testReply?: boolean;
  /** Last step is an illustrative legal move beyond the engine search. */
  illustrativeEnd?: boolean;
  explanation?: string;
  /** What this line shows — drives the walkthrough intro & button styling. */
  kind: 'best' | 'refutation';
  /** White-POV eval of the line (focus-mode eval bar). */
  eval?: import('../analysis/winprob').EvalScore;
  sanPv: string[];
  uciPv: string[];
  /** Position the line starts from. */
  fen: string;
}

export interface Comment {
  text: string;
  reason: string;
  alternative?: string;
  /** Additional observations for the offline review tools. */
  more: string | null;
  chips: VariationChip[];
}

// exported for self-improvement/eval/score.ts — the truth harness must judge with the same
// kind sets the composer speaks with (drift here would corrupt the eval)
export const BAD_KINDS: Fact['kind'][] = ['contrast', 'hangs_piece', 'abandons_square', 'ignores_threat', 'allows_mate', 'allows_fork', 'allows_double_attack', 'refutation', 'invites_capture'];
export const MISSED_KINDS: Fact['kind'][] = [
  'missed_mate',
  'avoids_mate',
  'missed_free_piece',
  'missed_fork',
  'missed_pin',
  'missed_trap',
  'missed_mate_threat',
  'missed_idea',
];
export const CONTEXT_KINDS: Fact['kind'][] = ['only_move', 'forced', 'second_candidate', 'hard_to_find', 'quiet_strength'];

const adverse = (m: MoveReport): boolean =>
  ['inaccuracy', 'mistake', 'blunder', 'miss'].includes(m.classification);

const isPurpose = (f: Fact): boolean => !BAD_KINDS.includes(f.kind)
  && !MISSED_KINDS.includes(f.kind) && !CONTEXT_KINDS.includes(f.kind) && f.kind !== 'regression';

const join = (...parts: (string | undefined | null)[]) => parts.filter(Boolean).join(' ');
const sentence = (fact?: Fact) => fact ? renderFact(fact) ?? undefined : undefined;
const facingMate = (m: MoveReport, ev: MoveReport['evalBefore']) =>
  (ev.mate ?? 0) * (m.color === 'white' ? 1 : -1) < 0;

function matchesReply(f: Fact, reply?: string): boolean {
  if (!reply) return true;
  switch (f.kind) {
    case 'exchange_sequence':
      return !f.forOpponent || f.moves[0]?.uci === reply;
    case 'en_passant':
      return !f.forOpponent || f.move.uci === reply;
    case 'contrast':
    case 'allows_double_attack':
    case 'abandons_square':
    case 'invites_capture':
      return f.reply.uci === reply;
    case 'allows_fork':
      return f.forkMove.uci === reply;
    case 'hangs_piece':
    case 'ignores_threat':
      return f.capture.uci === reply;
    case 'allows_mate':
      return !f.firstMove || f.firstMove.uci === reply;
    case 'refutation':
      return f.moves[0]?.uci === reply;
    default:
      return true;
  }
}

function drawSummary(m: MoveReport): string | undefined {
  const side = m.color === 'white' ? 'Black' : 'White';
  switch (m.drawReason ?? m.claimableDraw) {
    case 'threefold':
      return m.drawReason
        ? 'The same position occurred at least three times with the same side to move. The game ended in a draw.'
        : `${side} can claim a draw by threefold repetition or play on.`;
    case 'fivefold':
      return 'The same position has appeared five times with the same side to move. The draw is automatic.';
    case 'fifty-move':
      return m.drawReason
        ? 'Both sides have played at least 50 moves without a capture or pawn move. The game ended in a draw.'
        : `${side} can claim a draw under the 50-move rule or play on.`;
    case 'seventy-five-move':
      return 'Each side has made 75 moves without a pawn move or capture. The draw is automatic.';
  }
}

export function composeComment(m: MoveReport): Comment {
  const facts = m.facts.filter(f => matchesReply(f, m.replyLine?.uciPv[0]));
  const contrast = facts.find(f => f.kind === 'contrast');
  const reply = m.replyLine?.sanPv[0];
  const forced = m.classification === 'forced';
  const mate = facts.find(f => f.kind === 'allows_mate');
  const alreadyLost = facingMate(m, m.evalBefore) && facingMate(m, m.evalAfter);
  const draw = facts.find(f => f.kind === 'gives_stalemate' || f.kind === 'draws_material');
  const missed = facts.find(f => MISSED_KINDS.includes(f.kind));
  const chips = buildChips(m, alreadyLost || !!mate);
  const shared = contrast?.defense?.what === 'answered' &&
    contrast.defense.answer.uci === m.replyLine?.uciPv[1];
  const defense = shared || (mate && !contrast?.defense)
    ? laterDefense(m) : contrast && renderDefense(contrast);

  function comment(reason: string, alternative?: string, more: string | null = null): Comment {
    for (const chip of chips)
      chip.explanation = chip.kind === 'refutation' ? reason : chip.testReply ? defense : alternative;
    return { text: join(reason, alternative), reason, alternative, more, chips };
  }

  const end = facts.find(f => f.kind === 'delivers_mate');
  if (end) {
    const detail = finalMate(m);
    return comment(detail ? `Checkmate — ${detail[0].toLowerCase()}${detail.slice(1)}` : 'Checkmate.');
  }
  const history = drawSummary(m);
  if (history) return comment(history);
  if (alreadyLost) {
    const side = m.color === 'white' ? 'White' : 'Black';
    const note = forced ? `${m.san} is the only legal move.` : undefined;
    const threat = reply?.endsWith('#') ? `${reply} delivers checkmate.`
      : reply ? `The mating line starts with ${reply}.` : undefined;
    return comment(join(note, `${side} was already facing forced mate.`, threat, matingReply(m)));
  }
  const finish = immediateFinish(m);
  if (mate || reply?.endsWith('#')) {
    const lead = sentence(mate) ?? `${reply} is immediate checkmate.`;
    const escape = facts.find(f => f.kind === 'avoids_mate');
    // A legal answer to a one-move mate is stronger evidence than a
    // general property of the suggested move, such as developing a piece.
    const line = m.lines[0];
    const response = line?.sanPv[2] && line.uciPv[1] === m.replyLine?.uciPv[0] &&
      line.uciPv[2] !== m.replyLine?.uciPv[1]
      ? `After ${m.bestSan}, ${line.sanPv[1]} can be met with ${line.sanPv[2]}.` : undefined;
    const alternative = finish ?? closedRay(m) ?? defense ?? sentence(escape) ?? response ?? sentence(facts.find(f => f.kind === 'missed_mate'));
    return comment(join(forced ? 'The only legal move.' : null, lead, matingReply(m)), alternative);
  }
  if (draw) return comment(renderFact(draw)!, finish ?? (adverse(m) ? sentence(missed) : undefined));
  if (finish) return comment(finish);
  if (forced) {
    const response = playedPurpose(m);
    return comment(join('The only legal move.', response));
  }
  if (m.classification === 'book') {
    const idea = facts.find(f => f.kind === 'mate_threat');
    const opening = m.openingName ? `Book: ${m.openingName}.` : 'A known book move.';
    return comment(join(opening, sentence(idea) ?? quietLesson(m) ?? playedPurpose(m)));
  }
  const exchange = facts.find(f => f.kind === 'exchange_sequence');
  const ep = facts.find(f => f.kind === 'en_passant');
  const ending = !exchange && !ep && !mate ? endgameLesson(m) : undefined;
  if (ending) return comment(ending);
  if (adverse(m)) {
    const attack = facts.find(f => f.kind === 'allows_fork' || f.kind === 'allows_double_attack');
    const other = facts.find(f => BAD_KINDS.includes(f.kind) && f.kind !== 'contrast'
      && !(f.kind === 'abandons_square' && missed?.kind === 'missed_fork'));
    const evidence = contrast ? renderProblem(contrast) ?? undefined : undefined;
    const example = !attack && !other && !evidence && doubleCheckExample(m);
    const chip = chips.find(c => c.kind === 'refutation');
    if (example && chip) {
      chip.sanPv = [...chip.sanPv, example.move.san];
      chip.uciPv = [...chip.uciPv, example.move.uci];
      chip.illustrativeEnd = true;
      return comment(example.reason, example.alternative ?? defense);
    }
    const opened = other?.kind === 'invites_capture' && !attack && opensCheckingLine(m);
    if (opened) return comment(opened.reason, opened.alternative);
    const pin = decisivePin(m, contrast?.problem);
    const boards = compareBoards(m, contrast?.problem);
    const recapture = other?.kind === 'invites_capture' && m.replyLine?.sanPv[1]?.includes('x') &&
      m.replyLine.uciPv[1].slice(2, 4) === m.replyLine.uciPv[0].slice(2, 4);
    const positional = missed?.kind === 'missed_idea' && missed.ideas[0].what === 'positional';
    if (!evidence && !attack && !exchange && !ep && (!missed || positional) && !defense && (!other || recapture)) {
      const lesson = quietLesson(m);
      if (lesson) return comment(lesson);
    }
    const tactic = missed && missed.kind !== 'missed_idea' ? sentence(missed) : undefined;
    const counter = contrast?.defense?.what === 'answered' && !shared ? undefined : defense;
    const specific = contrast?.defense?.what === 'check' ? undefined : counter;
    const idea = missed?.kind === 'missed_idea' ? missed.ideas[0] : undefined;
    // A true observation about development or center control does not
    // explain why a tactical loss disappears. Keep it for quiet positions.
    const concrete = idea && ['wins_material', 'captures', 'trades', 'prepares'].includes(idea.what);
    const sharedIntent = (idea?.what === 'defends' &&
        facts.some(f => f.kind === 'defends_piece' && f.piece.square === idea.piece.square)) ||
      (idea?.what === 'wins_tempo' &&
        facts.some(f => f.kind === 'wins_tempo' && f.target.square === idea.target.square));
    const quiet = idea?.what === 'positional' && ['mobility_gain', 'center_gain', 'develops'].includes(idea.fact.kind);
    const fallback = attack || evidence || other
      ? concrete ? sentence(missed) : undefined
      : quiet || sharedIntent ? undefined : sentence(missed) ?? boards.alternative;
    const alternative = tactic && (missed?.kind === 'missed_mate' || missed?.kind === 'missed_fork') ? tactic
      : specific ?? pin?.alternative ?? supportedCheck(m) ?? queenTrade(m) ?? defense ?? boards.defense ?? tactic ?? counterplayExample(m) ?? fallback;
    const line = contrast?.problem?.what === 'line' ? contrast.problem : undefined;
    const victim = line?.victim;
    const capture = facts.find(f => f.kind === 'ignores_threat' || f.kind === 'hangs_piece');
    const loss = facts.find(f => f.kind === 'refutation');
    let reason = sentence(attack) ?? evidence ?? sentence(other);
    if (contrast?.defense?.what === 'avoid_fork') {
      const { target } = contrast.defense;
      const fork = `${reply} checks the king and attacks the ${target.role} on ${target.square}.`;
      reason = join(fork, contrast.problem?.what === 'line'
        ? `In this line, ${contrast.problem.via.san} takes the ${target.role}.` : undefined);
    } else if (contrast?.mateLine?.length) {
      reason = join(`${reply} starts a mating attack in this line.`, matingReply(m));
    } else if (pin) {
      reason = pin.reason;
    } else if (contrast?.problem?.what === 'skewer' || contrast?.problem?.what === 'sacrifice'
        || (contrast?.problem?.what === 'line' && contrast.problem.discovered)) {
      reason = evidence;
    } else if (exchange?.forOpponent || ep?.forOpponent) {
      reason = sentence(exchange?.forOpponent ? exchange : ep);
    } else if (recapture && !evidence && !attack) {
      reason = boards.reason;
    } else if (capture && attack && attack.kind === 'allows_double_attack') {
      reason = join(sentence(capture), sentence(attack));
    } else if (attack?.kind === 'allows_double_attack' && loss?.lossRole &&
        line && victim?.role === loss.lossRole && loss.moves.some(move => move.uci === line.via.uci)) {
      // A double attack can force a concession elsewhere. State what was
      // actually taken instead of implying that either target must fall.
      reason = join(sentence(loss), sentence(attack));
    } else if (capture && !attack && contrast?.problem?.what === 'line' &&
        contrast.problem.via.uci === contrast.reply.uci && !contrast.problem.given.length) {
      reason = sentence(capture);
    } else if (attack && contrast?.problem?.what === 'line' && contrast.problem.via.uci !== contrast.reply.uci &&
        attack.targets.some(p => p.square === victim?.square)) {
      const { victim, via } = contrast.problem;
      reason = join(reason, `In this line, ${via.san} takes the ${victim.role} on ${victim.square}.`);
    }
    if (missed?.kind === 'missed_fork' && alternative && !attack && !evidence && !other) return comment(alternative);
    reason ??= boards.reason ?? sentence(facts.find(f => f.kind === 'regression'));
    // Give the alternative alone when it explains the missed opportunity.
    // Avoid inventing an unrelated defect just to fill a paragraph.
    if (!reason && alternative) return comment(alternative);
    if (!reason) {
      const development = freesBishop(m);
      if (development) return comment(development);
    }
    const prompt = m.bestSan ? `Compare the replies to ${m.san} and ${m.bestSan}.` : '';
    return comment(reason ?? join('No clear tactical cause was found.', prompt), alternative);
  }

  const promotion = promotionTrade(m);
  if (promotion) return comment(promotion);
  if (ep && !ep.forOpponent) return comment(renderFact(ep)!);
  if (exchange && !exchange.forOpponent) return comment(renderFact(exchange)!);
  const won = facts.some(f => f.kind === 'wins_free_piece' || f.kind === 'captures_higher');
  const purpose = facts.filter(f => isPurpose(f) && !(won && f.kind === 'trade'));
  const concrete = purpose.filter(f => f.kind !== 'positional' &&
    f.kind !== 'exchange_sequence' && f.kind !== 'en_passant');
  const payoff = concrete.find(f => f.kind === 'sacrifice_mate');
  const sacrifice = concrete.find(f => f.kind === 'sacrifice');
  if (payoff) return comment(join(sentence(sacrifice), sentence(payoff)));
  const check = concrete.find(f => f.kind === 'sacrifice_check');
  if (sacrifice) return comment(join(sentence(sacrifice), sacrificeFollowUp(m) ?? sentence(check)));
  if (check) return comment(renderFact(check)!);
  const trade = actualExchange(m);
  if (trade && concrete.every(f => ['wins_free_piece', 'trade', 'defends_piece', 'captures_higher'].includes(f.kind)))
    return comment(trade);
  if (!concrete.length || concrete.every(f => f.kind === 'defends_piece')) {
    const lesson = checkingTempo(m) ?? bishopDefense(m) ?? quietLesson(m);
    if (lesson) return comment(lesson);
  }
  if (!concrete.length && (!purpose.length || purpose.every(f => f.kind === 'positional' &&
      ['center_gain', 'develops', 'mobility_gain'].includes(f.fact.kind)))) {
    const observed = playedPurpose(m);
    if (observed) return comment(observed);
  }
  const lead = (concrete.length ? concrete : purpose).slice(0, 2);
  if (lead[0]?.kind === 'defends_piece' && lead[1]?.kind === 'prepares') lead.reverse();
  if (lead[0]?.kind === 'traps_piece' && lead[1]?.kind === 'wins_tempo') lead.pop();
  if (lead[0]?.kind === 'positional' && lead[1]?.kind === 'positional'
      && lead[1].fact.kind === 'center_gain') lead.pop();
  const more = purpose.filter(f => !lead.includes(f)).map(renderFact).join(' ') || null;
  const main = join(...lead.map(renderFact)) || playedPurpose(m) || quietPlan(m) || 'No immediate tactic stands out.';
  return comment(main, undefined, more);
}

function buildChips(m: MoveReport, mating: boolean): VariationChip[] {
  const chips: VariationChip[] = [];
  if (m.drawReason || m.classification === 'book' || m.facts.some(f => f.kind === 'delivers_mate')) return chips;
  const best = m.lines[0];
  if (!m.wasBest && m.bestSan && best?.sanPv.length)
    chips.push({ label: `Best: ${m.bestSan}`, kind: 'best', ...best, fen: m.fenBefore });
  const reply = m.replyLine;
  if (reply?.sanPv.length && (adverse(m) || mating)) {
    chips.push({ label: `Reply: ${reply.sanPv[0]}`, kind: 'refutation', ...reply, fen: m.fenAfter });
    const test = m.defenseLine;
    // Conditional search is scored two moves into this line. Using that
    // score for the starting board would misrepresent the alternative.
    if (test && test.uciPv.slice(0, 3).some((uci, i) => best?.uciPv[i] !== uci))
      chips.push({
        label: `Test ${test.sanPv[1]} after ${test.sanPv[0]}`,
        kind: 'best', testReply: true, fen: m.fenBefore, sanPv: test.sanPv, uciPv: test.uciPv,
      });
  } else if (m.wasBest && reply && m.bestSan && m.bestUci && m.classification !== 'forced') {
    chips.push({
      label: 'Show continuation', kind: 'best', eval: reply.eval, fen: m.fenBefore,
      sanPv: [m.bestSan, ...reply.sanPv].slice(0, 10),
      uciPv: [m.bestUci, ...reply.uciPv].slice(0, 10),
    });
  }
  return chips;
}
