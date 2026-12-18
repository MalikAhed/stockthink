import './promotion.css';
import { normalizeMove, type Chess } from 'chessops/chess';
import type { Key } from 'chessground/types';
import type { Color, NormalMove } from 'chessops/types';
import { parseSquare, roleToChar } from 'chessops/util';

const roles = ['queen', 'rook', 'bishop', 'knight'] as const;
type Promotion = typeof roles[number];

/** Reuse the board's embedded SVG set. Native modal focus and Escape also
 * keep review shortcuts from changing the position during a choice. */
function choosePiece(color: Color, dest: Key): Promise<Promotion | undefined> {
  const dialog = document.createElement('dialog');
  dialog.id = 'promotion-dialog';
  dialog.setAttribute('aria-labelledby', 'promotion-title');
  const title = document.createElement('h2');
  title.id = 'promotion-title';
  title.textContent = `Promote on ${dest}`;
  const options = document.createElement('div');
  options.className = 'cg-wrap promotion-options';
  for (const role of roles) {
    const button = document.createElement('button');
    button.value = role;
    button.setAttribute('aria-keyshortcuts', roleToChar(role).toUpperCase());
    button.autofocus = role === 'queen';
    const piece = document.createElement('piece');
    piece.className = `${role} ${color}`;
    piece.setAttribute('aria-hidden', 'true');
    button.append(piece, role[0].toUpperCase() + role.slice(1));
    button.onclick = () => dialog.close(role);
    options.append(button);
  }
  const cancel = document.createElement('button');
  cancel.textContent = 'Cancel';
  cancel.onclick = () => dialog.close();
  dialog.append(title, options, cancel);
  dialog.onkeydown = event => {
    if (event.metaKey || event.ctrlKey || event.altKey || event.repeat) return;
    const role = roles.find(r => roleToChar(r) === event.key.toLowerCase());
    if (role) dialog.close(role);
  };
  return new Promise(resolve => {
    dialog.onclose = () => {
      dialog.remove();
      resolve(roles.find(role => role === dialog.returnValue));
    };
    document.body.append(dialog);
    dialog.showModal();
  });
}

/** Chessground supplies only two squares. Resolve special moves before
 * sending the same legal move to the board, SAN renderer and Stockfish. */
export async function resolveBoardMove(
  pos: Chess, orig: Key, dest: Key,
): Promise<NormalMove | undefined> {
  const from = parseSquare(orig);
  const to = parseSquare(dest);
  if (from === undefined || to === undefined) return;
  if (pos.board.get(from)?.role === 'pawn' && (to >= 56 || to < 8)) {
    if (!pos.isLegal({ from, to, promotion: 'queen' })) return;
    const promotion = await choosePiece(pos.turn, dest);
    if (promotion) return { from, to, promotion };
    return;
  }
  const move = normalizeMove(pos, { from, to }) as NormalMove;
  return pos.isLegal(move) ? move : undefined;
}
