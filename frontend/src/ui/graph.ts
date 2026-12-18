/**
 * Eval graph: SVG area chart of White's win% per ply (lichess plots win
 * chance, not centipawns — "Plot winchance because logarithmic").
 */
import type { AnnotatedMove } from '@backend/analyze';
import { winPercent } from '@backend/analysis/winprob';

const W = 600;
const H = 110;

const rendered = new WeakMap<HTMLElement, AnnotatedMove[]>();

export function renderGraph(
  el: HTMLElement,
  moves: AnnotatedMove[],
  currentPly: number,
  onSeek: (ply: number) => void,
): void {
  if (rendered.get(el) === moves) {
    const cursor = el.querySelector('.cursor')!;
    const x = String(W * currentPly / Math.max(1, moves.length));
    el.querySelector('svg')!.setAttribute('aria-valuenow', String(currentPly));
    cursor.setAttribute('x1', x);
    cursor.setAttribute('x2', x);
    return;
  }
  rendered.set(el, moves);
  // win% sequence: start position + after every ply (white POV)
  const wins = [moves.length ? winPercent(moves[0].evalBefore) : 50];
  for (const m of moves) wins.push(m.winPercentAfter);

  const x = (i: number) => (i / (wins.length - 1)) * W;
  const y = (w: number) => H - (w / 100) * H;
  const pts = wins.map((w, i) => `${x(i).toFixed(1)},${y(w).toFixed(1)}`);

  // big-swing markers (≥20 win% lost) for quick navigation
  const dots = moves
    .map((m, i) =>
      m.winDrop >= 20
        ? `<circle cx="${x(i + 1).toFixed(1)}" cy="${y(wins[i + 1]).toFixed(1)}" r="4"` +
          ` fill="#fa412d" stroke="#262421" stroke-width="1.5"/>`
        : '',
    )
    .join('');

  const cursor = `<line class="cursor" x1="${x(currentPly)}" x2="${x(currentPly)}" y1="0" y2="${H}" stroke="#399777" stroke-width="4"/>`;

  el.innerHTML =
    `<svg preserveAspectRatio="none" viewBox="0 0 ${W} ${H}" class="eval-graph" tabindex="0" role="slider" aria-label="Position on evaluation graph" aria-valuemin="0" aria-valuemax="${moves.length}" aria-valuenow="${currentPly}">` +
    `<rect width="${W}" height="${H}" fill="#232427"/>` +
    `<path d="M0,${H} L${pts.join(' L')} L${W},${H} Z" fill="#f3f4f6" opacity="0.9"/>` +
    `<line x1="0" y1="${H / 2}" x2="${W}" y2="${H / 2}" stroke="#777" stroke-width="0.6" stroke-dasharray="3 3"/>` +
    cursor +
    dots +
    `</svg>`;

  const svg = el.querySelector('svg')!;
  svg.addEventListener('keydown', event => {
    if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
    event.preventDefault();
    onSeek(Number(svg.getAttribute('aria-valuenow')) + (event.key === 'ArrowUp' ? 1 : -1));
  });
  svg.addEventListener('click', e => {
    const rect = svg.getBoundingClientRect();
    const frac = (e.clientX - rect.left) / rect.width;
    onSeek(Math.max(0, Math.min(moves.length, Math.round(frac * (wins.length - 1)))));
  });
}
