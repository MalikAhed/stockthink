import type { AnnotatedMove } from '@backend/analyze';
import { badgeHtml } from './badges';

const previous = new WeakMap<HTMLElement, AnnotatedMove[]>();

/** Keep the move buttons and focus intact when just the selection changes. */
export function renderMoveList(
  el: HTMLElement,
  moves: AnnotatedMove[],
  currentPly: number,
  onSeek: (ply: number) => void,
): void {
  if (previous.get(el) !== moves) {
    previous.set(el, moves);
    el.replaceChildren();
    let row: HTMLElement | undefined;
    for (const m of moves) {
      if (!row || m.color === 'white') {
        row = document.createElement('div');
        row.className = 'moverow';
        row.innerHTML = `<span class="mvnum">${m.moveNumber}.</span>`;
        if (m.color === 'black') row.append(document.createElement('span'));
        el.append(row);
      }
      const button = document.createElement('button');
      button.className = 'mv';
      button.dataset.ply = String(m.ply);
      button.textContent = m.san;
      button.setAttribute('aria-label', `${m.color} ${m.moveNumber}. ${m.san}, ${m.classification}`);
      if (['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder'].includes(m.classification))
        button.insertAdjacentHTML('beforeend', badgeHtml(m.classification));
      button.onclick = () => onSeek(m.ply);
      row.append(button);
    }
  }
  el.querySelector('[aria-current]')?.removeAttribute('aria-current');
  const active = el.querySelector<HTMLElement>(`[data-ply="${currentPly}"]`);
  if (!active) {
    el.scrollTop = 0;
    return;
  }
  active.setAttribute('aria-current', 'step');
  // Only scroll this panel. scrollIntoView also moves the board off small screens.
  const top = active.offsetTop;
  if (top < el.scrollTop) el.scrollTop = top;
  else if (top + active.offsetHeight > el.scrollTop + el.clientHeight)
    el.scrollTop = top + active.offsetHeight - el.clientHeight;
}
