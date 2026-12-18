import type { AnnotatedMove } from '@backend/analyze';
import { badgeHtml, CLASS_LABELS } from './badges';

const element = (id: string) => document.getElementById(id)!;
export const isSet = (id: string) => (element(id) as HTMLInputElement).checked;

export function setupSettings(onChange: () => void): void {
  for (const name of ['settings', 'help']) {
    const dialog = element(name) as HTMLDialogElement;
    element('show-' + name).onclick = () => dialog.showModal();
    dialog.addEventListener('click', e => {
      if (e.target === dialog && !dialog.matches(':hover')) dialog.close();
    });
  }
  const controls = element('settings').querySelectorAll<HTMLInputElement>('input');
  const theme = () => element('settings').querySelector<HTMLInputElement>('input[name=theme]:checked')!.value;
  const key = 'stockthink.board';
  (element('animate') as HTMLInputElement).checked = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '{}');
    controls.forEach(input => {
      if (input.name === 'theme' && input.value === saved.theme) input.checked = true;
      else if (typeof saved[input.id] === 'boolean') input.checked = saved[input.id];
    });
  } catch { /* Settings are optional when storage is unavailable. */ }
  document.body.dataset.theme = theme();
  element('settings').onchange = () => {
    document.body.dataset.theme = theme();
    try {
      localStorage.setItem(key, JSON.stringify({
        theme: theme(), coords: isSet('coords'), hints: isSet('hints'), animate: isSet('animate'),
      }));
    } catch { /* Keep the preference for this page only. */ }
    onChange();
  };
  onChange();
}

const tabs = Array.from(document.querySelectorAll<HTMLButtonElement>('.panel-tabs button'));

export function selectPanel(id: string): void {
  for (const tab of tabs) {
    const target = tab.getAttribute('aria-controls')!;
    const active = target === id;
    tab.setAttribute('aria-selected', String(active));
    tab.tabIndex = active ? 0 : -1;
    element(target).classList.toggle('hidden', !active);
  }
}

export function setupPanels(onSwitch: () => void): void {
  tabs.forEach((tab, index) => {
    tab.onclick = () => {
      selectPanel(tab.getAttribute('aria-controls')!);
      onSwitch();
    };
    tab.onkeydown = event => {
      if (!['ArrowLeft','ArrowRight'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      const next = tabs[(index + (event.key === 'ArrowLeft' ? -1 : 1) + tabs.length) % tabs.length];
      next.focus();
      next.click();
    };
  });
}

/** Build the chapter list once. Never substitute an evaluation swing for a lesson. */
export function renderMoments(moves: AnnotatedMove[], seek: (ply: number) => void): void {
  const list = element('moments');
  list.replaceChildren();
  for (const m of moves) {
    if (!['inaccuracy','mistake','blunder','miss','great','brilliant'].includes(m.classification)
        && !m.san.endsWith('#')) continue;
    const row = document.createElement('button');
    row.dataset.ply = String(m.ply);
    row.innerHTML = badgeHtml(m.classification);
    const label = document.createElement('strong');
    label.textContent = `${m.moveNumber}${m.color === 'white' ? '.' : '…'} ${m.san}`;
    row.append(label, m.san.endsWith('#') ? 'Checkmate' : CLASS_LABELS[m.classification]);
    row.onclick = () => seek(m.ply);
    list.append(row);
  }
  if (!list.childElementCount) list.textContent = 'No major swings. Select any move to review it.';
}

export function markMoment(ply: number) {
  const list = element('moments');
  list.querySelector('[aria-current]')?.removeAttribute('aria-current');
  const active = list.querySelector<HTMLElement>(`[data-ply="${ply}"]`);
  if (!active) return;
  active.setAttribute('aria-current', 'step');
  if (active.offsetTop < list.scrollTop || active.offsetTop + active.offsetHeight > list.scrollTop + list.clientHeight)
    list.scrollTop = active.offsetTop;
}
