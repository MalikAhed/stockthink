import { Chessground } from 'chessground';
import type { Key } from 'chessground/types';
import { parseGame } from '@backend/analysis/pgn';

const sample = '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0';

/** Reuse the review parser to preview the actual game before starting Stockfish. */
export function setupExample(review: (pgn: string) => void) {
  const example = parseGame(sample);
  let game = example;
  let ply = game.plies.length - 1;
  const board = Chessground(document.getElementById('sample-board')!, {
    viewOnly: true, coordinates: true, drawable: { enabled: false },
    animation: { enabled: !matchMedia('(prefers-reduced-motion: reduce)').matches, duration: 160 },
  });
  const prev = document.querySelector<HTMLButtonElement>('#sample-prev')!;
  const next = document.querySelector<HTMLButtonElement>('#sample-next')!;
  const field = document.querySelector<HTMLTextAreaElement>('#pgn-input')!;
  const status = document.getElementById('notation-status')!;
  const tag = document.getElementById('preview-tag')!;
  const title = document.getElementById('preview-title')!;
  function paint() {
    const m = game.plies[ply - 1];
    const turn = game.fens[ply].split(' ')[1] === 'w' ? 'white' : 'black';
    let lastMove: Key[] | undefined;
    if (m) {
      const to = m.san.startsWith('O-O')
        ? (m.san.startsWith('O-O-O') ? 'c' : 'g') + m.uci[1] : m.uci.slice(2, 4);
      lastMove = [m.uci.slice(0, 2) as Key, to as Key];
    }
    board.set({ fen: game.fens[ply], lastMove, turnColor: turn, check: m && /[+#]$/.test(m.san) ? turn : false });
    prev.disabled = ply === 0;
    next.disabled = ply === game.plies.length;
    document.getElementById('sample-state')!.textContent = !m ? 'Starting position'
      : `${m.moveNumber}${m.color === 'white' ? '.' : '…'} ${m.san} · ${m.san.endsWith('#') ? 'Checkmate' : turn === 'black' ? 'Black to move' : 'White to move'}`;
  }
  function update() {
    const input = field.value.trim();
    try {
      game = input ? parseGame(input) : example;
      status.textContent = input ? `${game.plies.length} half-moves` : '';
    } catch {
      game = example;
      status.textContent = 'Check notation';
    }
    const demo = game === example;
    const { White, Black } = game.headers;
    title.textContent = demo ? 'Scholar’s mate'
      : White && White !== '?' && Black && Black !== '?' ? `${White} vs ${Black}` : 'Your game';
    tag.textContent = demo ? 'Example' : 'Preview';
    ply = game.plies.length - Number(demo);
    paint();
  }
  let timer: ReturnType<typeof setTimeout>;
  field.oninput = () => {
    document.getElementById('clear-pgn')!.classList.toggle('hidden', !field.value);
    document.getElementById('input-error')!.classList.add('hidden');
    clearTimeout(timer);
    timer = setTimeout(update, 220);
  };
  document.getElementById('clear-pgn')!.onclick = () => {
    field.value = '';
    field.dispatchEvent(new Event('input'));
    field.focus();
  };
  prev.onclick = () => { ply--; paint(); };
  next.onclick = () => { ply++; paint(); };
  document.getElementById('preview-flip')!.onclick = () => board.toggleOrientation();
  document.getElementById('sample-review')!.onclick = () => review(sample);
  update();
  return board;
}
