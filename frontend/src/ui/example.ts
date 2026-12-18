import { Chessground } from 'chessground';
import type { Key } from 'chessground/types';
import { parseGame } from '@backend/analysis/pgn';

const sample = '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7# 1-0';

/** The preview and the example review share the same legal positions. */
export function setupExample(review: (pgn: string) => void): void {
  const { fens, plies } = parseGame(sample);
  let ply = plies.length - 1;
  const board = Chessground(document.getElementById('sample-board')!, {
    viewOnly: true,
    coordinates: true,
    drawable: { enabled: false },
    animation: { enabled: !matchMedia('(prefers-reduced-motion: reduce)').matches, duration: 160 },
  });
  const prev = document.querySelector<HTMLButtonElement>('#sample-prev')!;
  const next = document.querySelector<HTMLButtonElement>('#sample-next')!;
  function paint() {
    const m = plies[ply - 1];
    board.set({
      fen: fens[ply],
      lastMove: m ? [m.uci.slice(0, 2) as Key, m.uci.slice(2, 4) as Key] : undefined,
      check: ply === plies.length ? 'black' : false,
    });
    prev.disabled = ply === 0;
    next.disabled = ply === plies.length;
    document.getElementById('sample-state')!.textContent = !m ? 'Starting position'
      : `${m.moveNumber}${m.color === 'white' ? '.' : '…'} ${m.san} · ${ply === plies.length ? 'Checkmate' : m.color === 'white' ? 'Black to move' : 'White to move'}`;
  }
  prev.onclick = () => { ply--; paint(); };
  next.onclick = () => { ply++; paint(); };
  document.getElementById('sample-review')!.onclick = () => review(sample);
  paint();
}
