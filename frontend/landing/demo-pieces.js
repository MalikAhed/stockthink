// Share Chessground's bundled Cburnett set with the review board.
import 'chessground/assets/chessground.cburnett.css';

const roles = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };

export function pieceClass([side, role]) {
  return (side === 'w' ? 'white ' : 'black ') + roles[role];
}
