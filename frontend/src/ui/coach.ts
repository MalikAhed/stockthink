/**
 * Coach panel with a verdict row (badge ·
 * "<san> is <classification>" · eval chip) + composed commentary +
 * clickable variation chips (engine lines live HERE, never in prose — R2).
 */
import type { AnnotatedMove, AnnotatedReport } from '@backend/analyze';
import { composeComment, type VariationChip } from '@backend/compose/compose';
import type { EvalScore } from '@backend/analysis/winprob';
import { badgeHtml, CLASS_COLORS } from './badges';
import { renderRich } from './santag';

/** "+1.3" / "−0.5" / "M5" — numbers belong to chips/bars, not prose. */
export function formatEval(ev: EvalScore): string {
  if (ev.mate !== undefined) return `${ev.mate < 0 ? '−' : '+'}M${Math.abs(ev.mate)}`;
  const pawns = (ev.cp ?? 0) / 100;
  return `${pawns > 0 ? '+' : pawns < 0 ? '−' : ''}${Math.abs(pawns).toFixed(1)}`;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export const headline = (c: AnnotatedMove['classification']): string => {
  switch (c) {
    case 'best': return 'the best move';
    case 'book': return 'a book move';
    case 'forced': return 'forced';
    case 'brilliant': return 'brilliant!';
    case 'great': return 'a great move';
    case 'excellent': return 'excellent';
    case 'good': return 'good';
    case 'inaccuracy': return 'an inaccuracy';
    case 'mistake': return 'a mistake';
    case 'miss': return 'a miss';
    case 'blunder': return 'a blunder';
  }
};

/** "Thinking…" bubble while the live engine checks the user's own move. */
export function renderCoachThinking(el: HTMLElement, san: string): void {
  el.innerHTML = `
    <div id="commentary-card">
      <div class="bubble">
        <div class="verdict-row">
          <span class="verdict-label">You played <span class="san">${esc(san)}</span></span>
        </div>
        <div class="commentary-text live-thinking">Checking your move…</div>
      </div>
    </div>`;
}

export function renderCoach(
  el: HTMLElement,
  _report: AnnotatedReport,
  move: AnnotatedMove | null,
  onChip: (chip: VariationChip) => void,
  aiComment: string | null = null,
  live = false,
): void {
  if (!move) {
    el.innerHTML = `
      <div id="commentary-card">
        <div class="bubble">
          <div class="verdict-row"><span class="verdict-label">Game Review</span></div>
          <div class="commentary-text">Choose a move or use the arrow keys. Drag a piece to try an alternative.</div>
        </div>
      </div>`;
    return;
  }
  const c = move.classification;
  const comment = composeComment(move);
  const ctaLabel = (chip: VariationChip): string => {
    const first = chip.sanPv[0];
    if (chip.kind === 'best') return move.wasBest ? 'Show continuation' : `Explore ${first}`;
    if (first.endsWith('#')) return `See mate · ${first}`;
    if (move.facts.some(f => f.kind === 'allows_fork')) return `See fork · ${first}`;
    return `See reply · ${first}`;
  };
  const chipsHtml = comment.chips
    .map(
      (chip, i) => `
      <button class="var-chip cta-${chip.kind}" data-chip="${i}">
        ${esc(ctaLabel(chip))}
      </button>`,
    )
    .join('');
  el.innerHTML = `
    <div id="commentary-card">
      <div class="bubble">
        ${live ? '<div class="live-row"><span class="live-tag">Your move</span><button id="live-back" title="Return to the game">↩ Back to review</button></div>' : ''}
        <div class="verdict-row">
          ${badgeHtml(c)}
          <span class="verdict-label"><span class="san">${renderRich(move.san, [move.fenBefore])}</span> is <span class="verdict-class" style="color:${CLASS_COLORS[c]}">${headline(c)}</span></span>
          <span class="score-chip" title="White’s perspective · positive favors White, negative favors Black">${move.san.endsWith('#') ? 'Mate' : formatEval(move.evalAfter)}</span>
        </div>
        <div class="commentary-text">${renderRich(comment.text, [move.fenBefore, move.fenAfter])}</div>
        ${move.verification === 'deeper-search' ? '<small>Rechecked at 200,000 nodes.</small>' : ''}
        ${move.verification === 'forced-mate' ? '<small>Verified by replaying the forced mate.</small>' : ''}
        ${chipsHtml ? `<div class="chips-row">${chipsHtml}</div>` : ''}
        ${
          aiComment
            ? `<details class="coach-more"><summary>AI commentary · unverified</summary>
               <div class="commentary-text">${renderRich(aiComment, [move.fenBefore, move.fenAfter])}</div></details>`
            : ''
        }
      </div>
    </div>`;
  el.querySelectorAll<HTMLButtonElement>('.var-chip').forEach(btn => {
    btn.addEventListener('click', () => onChip(comment.chips[Number(btn.dataset.chip)]));
  });
}
