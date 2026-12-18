// Code OSS workbench captures. The real editor opens only on demand.
// Regenerate the example with self-improvement/eval/demo.ts.
import { Reel, DemoPlayer } from './scrub.js';
import { pieceClass } from './demo-pieces.js';
import analysis from '../../docs/example/analysis.json';
import review from '../../docs/example/review.json';
import source from './workbench/analyze.webp';
import search from './workbench/analysis.webp';
import result from './workbench/review.webp';

const stage = document.getElementById('n2rStage');
const wrap = document.getElementById('n2rFit');
const host = wrap.parentElement;
const reel = new Reel({ name: 'From engine to explanation', endHold: 2600 });
const files = 'abcdefgh';
const x = square => files.indexOf(square[0]);
const y = square => 8 - Number(square[1]);
const place = square => 'translate(' + x(square) * 100 + '%, ' + y(square) * 100 + '%)';

stage.innerHTML = `
  <div class="workbench">
    <img alt="" src="${source}" decoding="async">
    <img alt="" src="${search}" decoding="async">
    <img alt="" src="${result}" decoding="async">
  </div>
  <div class="workbench-caption"><span></span><strong></strong></div>
  <div class="demo-proof">
    <div class="proof-board cg-wrap">
      <svg viewBox="0 0 8 8" aria-hidden="true">
        <path d="M2.5 4.5 5.5 1.5" />
        <circle cx="5.5" cy="1.5" r=".48" />
      </svg>
    </div>
    <div class="proof-copy"><span></span><strong></strong><p></p></div>
  </div>`;

const camera = stage.querySelector('.workbench');
const [, raw, reviewed] = camera.children;
const caption = stage.querySelector('.workbench-caption');
const proof = stage.querySelector('.demo-proof');
const board = proof.querySelector('.proof-board');
const support = board.querySelector('svg');
const copy = proof.querySelector('.proof-copy');
const pieces = new Map();
for (const [row, rank] of analysis.position.split(' ')[0].split('/').entries()) {
  let file = 0;
  for (const code of rank) {
    if (Number(code)) { file += Number(code); continue; }
    const square = files[file++] + (8 - row);
    const piece = document.createElement('piece');
    const side = code === code.toUpperCase() ? 'w' : 'b';
    piece.className = pieceClass(side + code.toLowerCase());
    pieces.set(square, piece);
    board.append(piece);
  }
}

function reset() {
  for (const [square, piece] of pieces) {
    piece.style.transform = place(square);
    piece.style.opacity = 1;
  }
  camera.style.transform = 'none';
  raw.style.opacity = reviewed.style.opacity = caption.style.opacity = proof.style.opacity = support.style.opacity = 0;
}

function narrate(kicker, text) {
  caption.firstElementChild.textContent = kicker;
  caption.lastElementChild.textContent = text;
  caption.style.opacity = 1;
}
function explain(kicker, move, detail) {
  copy.children[0].textContent = kicker;
  copy.children[1].textContent = move;
  copy.children[2].textContent = detail;
}
function timeline() {
  const at = (ms, fn) => reel.at(ms, fn);
  at(800, () => narrate('01   /   analyze.ts', 'Stockfish searches each position.'));
  at(1300, () => { camera.style.transform = 'translate(-246px, -146px) scale(1.65)'; });
  at(3200, () => { caption.style.opacity = 0; camera.style.transform = 'none'; });
  at(3800, () => { raw.style.opacity = 1; });
  at(4100, () => narrate('02   /   analysis.json', 'After 3…Nf6, White has mate in one.'));
  at(4500, () => { camera.style.transform = 'translate(-430px, -125px) scale(2.28)'; });
  at(7300, () => { caption.style.opacity = 0; camera.style.transform = 'none'; });
  at(7900, () => { reviewed.style.opacity = 1; });
  at(8300, () => narrate('03   /   review.json', 'Why can’t the king take the queen?'));
  at(8600, () => { camera.style.transform = 'translate(-323px, -92px) scale(1.55)'; });
  at(11100, () => {
    caption.style.opacity = 0;
    explain('The game', '3…' + analysis.played, 'Both the queen and the bishop are aiming at f7.');
    proof.style.opacity = 1;
  });
  at(12600, () => {
    pieces.get('h5').style.transform = place('f7');
    pieces.get('f7').style.opacity = 0;
    explain('Checkmate', '4.' + analysis.reply[0], review.reason[1]);
  });
  at(13000, () => { support.style.opacity = 1; });
  at(16100, () => {
    support.style.opacity = 0;
    pieces.get('h5').style.transform = place('h5');
    pieces.get('f7').style.opacity = 1;
    pieces.get('f6').style.transform = place('g8');
    explain('Try the defense', '3…' + analysis.best, 'Put the queen on e7 so it can defend f7.');
  });
  at(16800, () => { pieces.get('d8').style.transform = place('e7'); });
  at(18600, () => {
    pieces.get('h5').style.transform = place('f7');
    pieces.get('f7').style.opacity = 0;
    explain('This time it’s check', '4.' + analysis.defense[1], 'Black can take the attacking queen.');
  });
  at(20200, () => {
    pieces.get('d8').style.transform = place('f7');
    pieces.get('h5').style.opacity = 0;
    explain('The defense works', '4…' + analysis.defense[2], 'The queen from e7 captures on f7. The king stays safe on e8.');
  });
  at(21400, () => {});
}
reset();
stage.closest('.lay-theater').classList.add('n2r-playing');
function fit() {
  const scale = Math.min((host.clientWidth - (document.fullscreenElement === host ? 24 : 0)) / 960, (host.clientHeight - 56) / 540, document.fullscreenElement === host ? 2 : 1);
  if (scale <= 0) return;
  stage.style.transform = 'translateX(-50%) scale(' + scale + ')';
  wrap.style.height = 540 * scale + 'px';
}
fit();
new ResizeObserver(fit).observe(host);
reel.load(timeline, reset);
new DemoPlayer(reel, wrap, {
  scope: stage, label: 'From engine to explanation', autoplay: true,
  link: { label: 'Open in VS Code', href: 'https://vscode.dev/github/MalikAhed/stockthink/blob/main/backend/src/analyze.ts' },
});
