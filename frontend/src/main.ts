/**
 * StockThink app shell: input → progress → review screens.
 */
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.cburnett.css';
import './style.css';
import { setupExample } from './ui/example';

import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { Chess, normalizeMove } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { makeFen, parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import type { NormalMove } from 'chessops/types';
import { parseSquare, parseUci } from 'chessops/util';
import type { AnnotatedMove, AnnotatedReport, Tier } from '@backend/analyze';
import { winPercent } from '@backend/analysis/winprob';
import type { CcGame } from '@backend/chesscom/api';
import { analysisQueue, type QueueJob } from '@backend/chesscom/queue';
import { getReport, reportKey } from '@backend/chesscom/store';
import type { VariationChip } from '@backend/compose/compose';
import { disposeLive, liveMoveReport, seedLiveAnalysis } from '@backend/live';
import { initChesscomTab, refreshCached } from './ui/chesscom';
import { startLoader, stopLoader } from './ui/loader';
import { badgeSvg } from './ui/badges';
import { formatEval, renderCoach, renderCoachThinking } from './ui/coach';
import { renderDeepReview } from './ui/deepreview';
import { buildWalkthrough, renderSpotlightCard, renderTryCard, type WalkthroughStep } from './ui/walkthrough';
import { attachPreviews } from './ui/santag';
import { renderGraph } from './ui/graph';
import { renderMoveList } from './ui/movelist';
import { renderSummary } from './ui/summary';

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T =>
  document.querySelector(sel) as T;

/* ------------------------------------------------------------ state --- */
let report: AnnotatedReport | null = null;
let ply = 0; // 0 = initial position, n = after move n
let board: Api | null = null;
let orientation: 'white' | 'black' = 'white';
/** Best-move Spotlight (focus mode): user-paced engine-line walkthrough. */
let spotlight: {
  steps: WalkthroughStep[];
  i: number;
  title: string;
  kind: 'best' | 'refutation';
  chip: VariationChip;
  /** User's own moves played from the current step (live-rated). */
  tryLine: AnnotatedMove[];
  thinking: boolean;
} | null = null;
/** Hover preview of a move tag — remembers how to restore the view. */
let previewTimer: ReturnType<typeof setTimeout> | null = null;
let previewing = false;
let aiComments: Map<number, string> = new Map();
/** Live "try a move" line played by the user from the current ply. */
let exploreLine: AnnotatedMove[] = [];
let exploreThinking = false;
let liveToken = 0; // stale-search guard: bumped whenever the user navigates

/* ---------------------------------------------------------- screens --- */
const screens = {
  input: () => $('#screen-input'),
  progress: () => $('#screen-progress'),
  review: () => $('#screen-review'),
};

function show(name: keyof typeof screens): void {
  if (name !== 'progress') fgSeq++;
  if (name !== 'progress' && foregroundJobId) {
    analysisQueue.cancel(foregroundJobId);
    foregroundJobId = null;
  }
  if (name !== 'review') {
    clearPreview();
    exitExplore();
    disposeLive();
    spotlight = null;
    document.body.classList.remove('focus-mode');
  }
  for (const [key, get] of Object.entries(screens))
    get().classList.toggle('hidden', key !== name);
  if (name === 'progress') startLoader($('#loader-board'));
  else stopLoader();
  for (const nav of ['input', 'review']) {
    const active = nav === (name === 'progress' ? 'input' : name);
    const item = $(`#nav-${nav}`);
    item.classList.toggle('active', active);
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  window.scrollTo(0, 0);
}

/* ----------------------------------------------------------- analyze --- */
const currentTier = (): Tier => ($('#tier') as unknown as HTMLSelectElement).value as Tier;

const isAbortError = (e: unknown): boolean =>
  e instanceof DOMException && e.name === 'AbortError';

function openReport(r: AnnotatedReport): void {
  report = r;
  $('#nav-review').classList.remove('hidden');
  initReview();
}

let pasteSeq = 0;
/** Id of the analysis the progress screen is showing (Cancel targets it). */
let foregroundJobId: string | null = null;
/** Bumped per foreground run — a superseded run must not drive the UI. */
let fgSeq = 0;

/**
 * Progress screen + queue-front analysis (preempts any background job).
 * Resolves null when a newer foreground analysis took over meanwhile
 * (the user navigated away and started something else).
 */
async function runForeground(job: QueueJob, sub: string | null): Promise<AnnotatedReport | null> {
  const seq = ++fgSeq;
  show('progress');
  const subEl = $('#progress-sub');
  subEl.textContent = sub ?? '';
  subEl.classList.toggle('hidden', !sub);
  $('#progress-text').textContent = 'Starting engines…';
  $('#progress-fill').style.width = '0%';
  $('#progress-pct').textContent = '0%';
  foregroundJobId = job.id;
  try {
    const r = await analysisQueue.runNow(job, (done, total) => {
      if (seq !== fgSeq) return;
      const pct = `${Math.round((done / total) * 100)}%`;
      $('#progress-fill').style.width = pct;
      $('#progress-pct').textContent = pct;
      $('#progress-text').textContent = `Evaluating position ${done} / ${total}`;
    });
    return seq === fgSeq ? r : null;
  } catch (e) {
    if (seq !== fgSeq) return null; // superseded — outcome no longer drives the UI
    throw e;
  } finally {
    if (seq === fgSeq) foregroundJobId = null;
  }
}

async function startAnalysis(example?: string): Promise<void> {
  const pgn = example ?? ($('#pgn-input') as HTMLTextAreaElement).value.trim();
  const errEl = $('#input-error');
  errEl.classList.add('hidden');
  if (!pgn) {
    errEl.textContent = 'Paste a PGN first.';
    errEl.classList.remove('hidden');
    return;
  }
  try {
    const job = { id: `paste-${++pasteSeq}`, pgn, tier: currentTier(), label: 'Pasted game' };
    const r = await runForeground(job, null);
    if (r) openReport(r);
  } catch (e) {
    show('input');
    setTab('pgn');
    if (isAbortError(e)) return;
    errEl.textContent = e instanceof Error ? e.message : String(e);
    errEl.classList.remove('hidden');
  }
}

/** A game picked from the chess.com list: cached → instant, else analyze now. */
async function reviewCcGame(game: CcGame): Promise<void> {
  const tier = currentTier();
  const request = ++fgSeq;
  const cached = await getReport(game.uuid, tier);
  if (request !== fgSeq || screens.input().classList.contains('hidden') || tier !== currentTier()) return;
  if (cached) return openReport(cached);
  const label = `${game.white.username} vs ${game.black.username}`;
  const tc = game.timeClass ? ` · ${game.timeClass.charAt(0).toUpperCase()}${game.timeClass.slice(1)}` : '';
  try {
    const r = await runForeground(
      { id: reportKey(game.uuid, tier), pgn: game.pgn, tier, label, cacheUuid: game.uuid },
      `${label}${tc}`,
    );
    if (r) openReport(r);
  } catch (e) {
    // cancelled or failed — back to the list (a failed row wears its chip)
    show('input');
    setTab('cc');
    if (!isAbortError(e)) {
      $('#input-error').textContent = e instanceof Error ? e.message : 'Could not review this game.';
      $('#input-error').classList.remove('hidden');
      void refreshCached();
    }
  }
}

/* ------------------------------------------------------------ review --- */
function initReview(): void {
  const r = report!;
  clearPreview();
  exitExplore();
  disposeLive();
  board?.destroy();
  show('review');
  ply = 0;
  orientation = 'white';
  aiComments = new Map();
  exploreLine = [];
  exploreThinking = false;
  renderDeepReview($('#deep-review'), r, imported => {
    if (report !== r) return;
    aiComments = imported;
    render();
  });
  board = Chessground($('#board'), {
    fen: r.initialFen,
    coordinates: true,
    animation: { enabled: !matchMedia('(prefers-reduced-motion: reduce)').matches, duration: 150 },
    movable: { free: false, color: undefined, events: { after: onUserMove } },
    draggable: { enabled: true },
    selectable: { enabled: true },
    drawable: {
      enabled: false, visible: true,
      brushes: {
        green: { key: 'best', color: '#28374c', opacity: 0.82, lineWidth: 10 },
        yellow: { key: 'reply', color: '#ba452c', opacity: 0.86, lineWidth: 10 },
        red: { key: 'red', color: '#ae272c', opacity: 0.85, lineWidth: 10 },
        blue: { key: 'blue', color: '#486ebc', opacity: 0.85, lineWidth: 10 },
      },
    },
  });
  renderSummary($('#summary'), r);
  const swing = r.moves.reduce((a, b) => b.winDrop > a.winDrop ? b : a);
  const jump = $('#turning-point');
  jump.classList.toggle('hidden', swing.winDrop < 5);
  jump.textContent = `Biggest swing · ${swing.moveNumber}${swing.color === 'white' ? '.' : '…'} ${swing.san} →`;
  jump.onclick = () => seek(swing.ply);
  render();
}

/* -------------------------------------------------- live "try a move" --- */

/** FEN currently shown on the board (game position or explored line). */
function shownFen(): string {
  const r = report!;
  if (exploreLine.length) return exploreLine[exploreLine.length - 1].fenAfter;
  return ply > 0 ? r.moves[ply - 1].fenAfter : r.initialFen;
}

/** Hand the report's already-computed analysis of `fen` to the live cache. */
function seedFromReport(fen: string): void {
  const r = report!;
  const m = r.moves.find(mv => mv.fenBefore === fen);
  if (!m) return;
  seedLiveAnalysis(fen, {
    fen,
    lines: m.lines.map((l, i) => ({ multipv: i + 1, depth: 0, eval: l.eval, pvUci: l.uciPv })),
    bestmoveUci: m.bestUci,
    terminal: m.lines.length === 0,
  });
}

// Preserve the newly played position while Stockfish searches. Rendering
// the original report here would make the piece jump back to its old square.
function showTrialMove(pos: Chess, move: NormalMove): void {
  pos.play(move);
  board?.set({
    fen: makeFen(pos.toSetup()),
    turnColor: pos.turn,
    check: pos.isCheck() ? pos.turn : false,
    movable: { color: undefined, dests: new Map() },
  });
  board?.setAutoShapes([]);
  renderPlayerBars();
}

function showTrialFailure(): void {
  const message = document.createElement('p');
  message.className = 'error';
  message.textContent = 'Stockfish could not evaluate this move. Try again or return to the game.';
  $('#coach').append(message);
}

/** User dropped a piece: run the move through the normal analysis pipeline. */
function onUserMove(orig: Key, dest: Key): void {
  if (!report || exploreThinking) return;
  if (spotlight) return onSpotlightMove(orig, dest);
  const fenBefore = shownFen();
  const pos = Chess.fromSetup(parseFen(fenBefore).unwrap()).unwrap();
  const from = parseSquare(orig);
  const to = parseSquare(dest);
  if (from === undefined || to === undefined) return render();
  let move: NormalMove = { from, to };
  if (pos.board.get(from)?.role === 'pawn' && (to >= 56 || to < 8))
    move = { ...move, promotion: 'queen' }; // auto-queen
  move = normalizeMove(pos, move) as NormalMove;
  if (!pos.isLegal(move)) return render();

  const san = makeSan(pos, move);
  const token = ++liveToken;
  exploreThinking = true;
  showTrialMove(pos, move);
  renderCoachThinking($('#coach'), san);

  seedFromReport(fenBefore);
  const plyIndex = ply + exploreLine.length + 1;
  void liveMoveReport(fenBefore, move, plyIndex)
    .then(m => {
      if (token !== liveToken) return; // user navigated away meanwhile
      exploreThinking = false;
      if (m) exploreLine.push(m);
      render();
    })
    .catch(() => {
      if (token !== liveToken) return;
      exploreThinking = false;
      render();
      showTrialFailure();
    });
}

function exitExplore(): void {
  liveToken++;
  exploreLine = [];
  exploreThinking = false;
}

/** Squares to highlight for a move (castling shown as the king's hop). */
function displaySquares(m: AnnotatedMove): [Key, Key] {
  if (m.san.startsWith('O-O')) {
    const rank = m.color === 'white' ? '1' : '8';
    return [`e${rank}` as Key, (m.san.startsWith('O-O-O') ? `c${rank}` : `g${rank}`) as Key];
  }
  return [m.uci.slice(0, 2) as Key, m.uci.slice(2, 4) as Key];
}

/* ------------------------------------------- best-move Spotlight --- */

/** Chip click → enter focus mode and walk the line at the user's pace. */
function enterSpotlight(chip: VariationChip): void {
  if (!board || !report) return;
  const m = exploreLine.length
    ? exploreLine[exploreLine.length - 1]
    : ply > 0
      ? report.moves[ply - 1]
      : null;
  const fine = m
    ? !['inaccuracy', 'mistake', 'blunder', 'miss'].includes(m.classification)
    : false;
  const steps = buildWalkthrough(chip, m?.san ?? null, fine);
  if (steps.length < 2) return;
  spotlight = {
    steps,
    i: 0,
    title:
      chip.kind === 'best'
        ? `The best move was ${chip.sanPv[0] ?? ''}`
        : `Why ${m?.san ?? 'that move'} falls short`,
    kind: chip.kind,
    chip,
    tryLine: [],
    thinking: false,
  };
  document.body.classList.add('focus-mode');
  renderSpotlight();
}

/** Eval bar update — shared by review, spotlight steps and try moves. */
function setEvalBar(ev: { cp?: number; mate?: number }, win: number): void {
  ($('#eval-bar .white-fill') as HTMLElement).style.height = `${win}%`;
  $('#eval-bar .eval-label').textContent = formatEval(ev);
}

function renderSpotlight(): void {
  clearPreview();
  if (!board || !spotlight) return;
  const { steps, i, title, kind, chip } = spotlight;
  const step = steps[i];
  // pieces stay movable — trying your own idea is one drag away
  const pos = Chess.fromSetup(parseFen(step.fen).unwrap()).unwrap();
  board.set({
    fen: step.fen,
    lastMove: step.lastMove as Key[] | undefined,
    turnColor: pos.turn,
    check: pos.isCheck() ? pos.turn : false,
    movable: {
      free: false,
      color: spotlight.thinking || pos.isEnd() ? undefined : pos.turn,
      dests: chessgroundDests(pos),
    },
  });
  board.setAutoShapes(
    step.arrow ? [{ orig: step.arrow.orig as Key, dest: step.arrow.dest as Key, brush: step.arrow.brush }] : [],
  );
  if (chip.eval) setEvalBar(chip.eval, winPercent(chip.eval));
  renderPlayerBars();
  renderSpotlightCard($('#coach'), title, kind, steps, i, {
    go: n => {
      if (!spotlight) return;
      spotlight.i = Math.max(0, Math.min(steps.length - 1, n));
      renderSpotlight();
    },
    exit: exitSpotlight,
  });
  attachPreviews($('#coach'), startPreview, endPreview);
}

/** Board position the Spotlight is currently showing (step or try line). */
function spotlightFen(): string {
  const sp = spotlight!;
  return sp.tryLine.length ? sp.tryLine[sp.tryLine.length - 1].fenAfter : sp.steps[sp.i].fen;
}

/** A piece moved inside the Spotlight → rate it live, switch to try mode. */
function onSpotlightMove(orig: Key, dest: Key): void {
  if (!board || !spotlight || spotlight.thinking) return;
  const fenBefore = spotlightFen();
  const pos = Chess.fromSetup(parseFen(fenBefore).unwrap()).unwrap();
  const from = parseSquare(orig);
  const to = parseSquare(dest);
  if (from === undefined || to === undefined) return renderSpotView();
  let move: NormalMove = { from, to };
  if (pos.board.get(from)?.role === 'pawn' && (to >= 56 || to < 8))
    move = { ...move, promotion: 'queen' };
  move = normalizeMove(pos, move) as NormalMove;
  if (!pos.isLegal(move)) return renderSpotView();

  const san = makeSan(pos, move);
  const token = ++liveToken;
  spotlight.thinking = true;
  showTrialMove(pos, move);
  renderTryCard($('#coach'), null, san, { undo: () => {}, back: backToLine });
  const plyIndex = ply + exploreLine.length + spotlight.i + spotlight.tryLine.length + (spotlight.kind === 'best' ? 0 : 1);
  void liveMoveReport(fenBefore, move, plyIndex)
    .then(m => {
      if (!spotlight || token !== liveToken) return;
      spotlight.thinking = false;
      if (m) spotlight.tryLine.push(m);
      renderSpotView();
    })
    .catch(() => {
      if (!spotlight || token !== liveToken) return;
      spotlight.thinking = false;
      renderSpotView();
      showTrialFailure();
    });
}

/** Render whichever Spotlight view applies (best line or the user's try). */
function renderSpotView(): void {
  if (!spotlight) return;
  if (spotlight.tryLine.length) renderSpotTry();
  else renderSpotlight();
}

function backToLine(): void {
  if (!spotlight) return;
  liveToken++;
  spotlight.tryLine = [];
  spotlight.thinking = false;
  renderSpotlight();
}

function undoTryMove(): void {
  if (!spotlight) return;
  liveToken++;
  spotlight.thinking = false;
  spotlight.tryLine.pop();
  renderSpotView();
}

/** Try mode: user's own move on the board, rated — visually distinct card. */
function renderSpotTry(): void {
  clearPreview();
  if (!board || !spotlight) return;
  const m = spotlight.tryLine[spotlight.tryLine.length - 1];
  const pos = Chess.fromSetup(parseFen(m.fenAfter).unwrap()).unwrap();
  const [from, to] = displaySquares(m);
  board.set({
    fen: m.fenAfter,
    lastMove: [from, to],
    turnColor: pos.turn,
    check: pos.isCheck() ? pos.turn : false,
    movable: {
      free: false,
      color: spotlight.thinking || pos.isEnd() ? undefined : pos.turn,
      dests: chessgroundDests(pos),
    },
  });
  board.setAutoShapes([
    { orig: to, customSvg: { html: badgeSvg(m.classification), center: 'orig' } },
  ]);
  setEvalBar(m.evalAfter, m.winPercentAfter);
  renderPlayerBars();
  renderTryCard($('#coach'), m, m.san, { undo: undoTryMove, back: backToLine });
  attachPreviews($('#coach'), startPreview, endPreview);
}

/* --------------------------------------------- move-tag hover preview --- */

function startPreview(fen: string, uci: string): void {
  if (!board || exploreThinking || spotlight?.thinking) return;
  previewing = true;
  if (previewTimer !== null) clearTimeout(previewTimer);
  board.set({ fen, check: false, lastMove: undefined, movable: { color: undefined } });
  board.setAutoShapes([
    { orig: uci.slice(0, 2) as Key, dest: uci.slice(2, 4) as Key, brush: 'green' },
  ]);
  // a beat to read the arrow, then the move plays itself
  previewTimer = setTimeout(() => {
    // Replay the full position so en passant, castling and promotions are visible.
    const pos = Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
    const move = parseUci(uci);
    if (!move || !pos.isLegal(move)) return;
    pos.play(move);
    board?.set({ fen: makeFen(pos.toSetup()), check: pos.isCheck() ? pos.turn : false });
  }, 380);
}

function clearPreview(): void {
  if (previewTimer !== null) {
    clearTimeout(previewTimer);
    previewTimer = null;
  }
  previewing = false;
}

function endPreview(): void {
  if (!previewing) return;
  clearPreview();
  if (spotlight) renderSpotView();
  else renderBoardOnly();
}

function exitSpotlight(): void {
  if (!spotlight) return;
  spotlight = null;
  document.body.classList.remove('focus-mode');
  render();
}

/** Board + arrow + badge + eval bar from the current review state only. */
function renderBoardOnly(): void {
  const r = report!;
  if (!r.moves.length || !board) return;
  const live = exploreLine.length > 0;
  const m = live ? exploreLine[exploreLine.length - 1] : ply > 0 ? r.moves[ply - 1] : null;

  // Show threats from the position currently on screen.
  const shapes: DrawShape[] = [];
  let lastMove: Key[] | undefined;
  if (m) {
    const [from, to] = displaySquares(m);
    lastMove = [from, to];
    // A best-move arrow belongs on the pre-move board in the walkthrough.
    // On the actual board show only the opponent's legal reply.
    const reply = m.replyLine?.uciPv[0];
    if (m.winDrop >= 5 && reply && !m.wasBest) {
      const san = m.replyLine!.sanPv[0];
      const dest = san.startsWith('O-O')
        ? (san.startsWith('O-O-O') ? 'c' : 'g') + reply[1]
        : reply.slice(2, 4);
      shapes.push({ orig: reply.slice(0, 2) as Key, dest: dest as Key, brush: 'yellow' });
    }
    shapes.push({ orig: to, customSvg: { html: badgeSvg(m.classification), center: 'orig' } });
  }

  // the user may move a piece from any shown position (live commentary)
  const fen = m ? m.fenAfter : r.initialFen;
  const pos = Chess.fromSetup(parseFen(fen).unwrap()).unwrap();
  const movableColor = exploreThinking || pos.isEnd() ? undefined : pos.turn;
  board.set({
    fen,
    lastMove,
    orientation,
    turnColor: pos.turn,
    check: pos.isCheck() ? pos.turn : false,
    movable: { free: false, color: movableColor, dests: chessgroundDests(pos) },
  });
  board.setAutoShapes(shapes);

  const ev = m ? m.evalAfter : r.moves[0].evalBefore;
  setEvalBar(ev, m ? m.winPercentAfter : winPercent(ev));
}

function render(): void {
  clearPreview();
  const r = report!;
  if (!r.moves.length || !board) return;
  if (spotlight) {
    // navigating anywhere else dissolves the Spotlight back into the review
    spotlight = null;
    document.body.classList.remove('focus-mode');
  }
  const live = exploreLine.length > 0;
  const m = live ? exploreLine[exploreLine.length - 1] : ply > 0 ? r.moves[ply - 1] : null;
  renderBoardOnly();

  // panels (move list & graph stay anchored to the game while exploring)
  renderCoach(
    $('#coach'),
    r,
    m,
    enterSpotlight,
    m && !live ? (aiComments.get(m.ply) ?? null) : null,
    live,
  );
  $('#coach')
    .querySelector('#live-back')
    ?.addEventListener('click', () => {
      exitExplore();
      render();
    });
  attachPreviews($('#coach'), startPreview, endPreview);
  renderGraph($('#graph'), r.moves, ply, seek);
  renderMoveList($('#moves'), r.moves, ply, seek);
  renderPlayerBars();
}

function renderPlayerBars(): void {
  const r = report!;
  const h = r.headers;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const strip = (name: string, elo: string | undefined): string =>
    `<div class="player-avatar">${esc(name.charAt(0).toUpperCase() || '?')}</div>
     <div class="player-info">
       <span class="player-name">${esc(name)}</span>
       <span class="elo">${elo ? `(${esc(elo)})` : ''}</span>
     </div>`;
  const white = strip(h.White && h.White !== '?' ? h.White : 'White', h.WhiteElo);
  const black = strip(h.Black && h.Black !== '?' ? h.Black : 'Black', h.BlackElo);
  const top = $('#player-top');
  const bottom = $('#player-bottom');
  top.innerHTML = orientation === 'white' ? black : white;
  bottom.innerHTML = orientation === 'white' ? white : black;
  const toMove = board?.state.movable.color;
  top.classList.toggle('active', !!toMove && toMove !== orientation);
  $('#eval-bar').classList.toggle('flipped', orientation === 'black');
  bottom.classList.toggle('active', toMove === orientation);
}

function seek(p: number): void {
  if (!report) return;
  exitExplore();
  ply = Math.max(0, Math.min(report.moves.length, p));
  render();
}

/* ------------------------------------------------------------ wiring --- */
function setTab(tab: 'pgn' | 'cc'): void {
  if (screens.progress().classList.contains('hidden')) fgSeq++;
  $('#input-error').classList.add('hidden');
  $('#pgn-actions').classList.toggle('hidden', tab !== 'pgn');
  $('#tab-pgn').classList.toggle('hidden', tab !== 'pgn');
  $('#tab-cc').classList.toggle('hidden', tab !== 'cc');
  $('#tab-btn-pgn').classList.toggle('active', tab === 'pgn');
  $('#tab-btn-cc').classList.toggle('active', tab === 'cc');
  $('#tab-btn-pgn').setAttribute('aria-selected', String(tab === 'pgn'));
  $('#tab-btn-cc').setAttribute('aria-selected', String(tab === 'cc'));
}
$('.input-tabs').addEventListener('keydown', event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  const tab = $('#tab-pgn').classList.contains('hidden') ? 'pgn' : 'cc';
  setTab(tab);
  $(`#tab-btn-${tab}`).focus();
});
$('#tab-btn-pgn').addEventListener('click', () => setTab('pgn'));
$('#tab-btn-cc').addEventListener('click', () => setTab('cc'));

$('#nav-input').addEventListener('click', () => show('input'));
$('#nav-review').addEventListener('click', () => {
  if (!report) return;
  show('review');
  render();
});
setupExample(pgn => void startAnalysis(pgn));
const fileInput = $<HTMLInputElement>('#pgn-file');
$('#choose-file').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (!file) return;
  const field = $<HTMLTextAreaElement>('#pgn-input');
  const err = $('#input-error');
  try {
    if (file.size > 1_000_000) throw new Error('Choose a single game under 1 MB.');
    field.value = await file.text();
    err.classList.add('hidden');
  } catch (error) {
    err.textContent = error instanceof Error ? error.message : 'Could not read this file.';
    err.classList.remove('hidden');
  }
});

initChesscomTab($('#tab-cc'), {
  review: game => void reviewCcGame(game),
  getTier: currentTier,
});
$('#tier').addEventListener('change', () => void refreshCached());

$('#progress-cancel').addEventListener('click', () => {
  if (foregroundJobId) analysisQueue.cancel(foregroundJobId);
});

// topbar pill: background analysis keeps the user posted on any screen
// (hidden on the progress screen, which already shows the same numbers)
analysisQueue.subscribe(snap => {
  const pill = $('#queue-pill');
  const busy = snap.pendingCount + (snap.active ? 1 : 0);
  if (!busy || !screens.progress().classList.contains('hidden')) {
    pill.classList.add('hidden');
    return;
  }
  const pct = snap.active?.total
    ? ` · ${Math.round((snap.active.done / snap.active.total) * 100)}%`
    : '';
  const n = Math.min(snap.doneCount + 1, snap.totalCount);
  pill.innerHTML = `<span class="cc-spin"></span>Analyzing ${n} of ${snap.totalCount}${pct}`;
  pill.classList.remove('hidden');
});

$('#analyze-btn').addEventListener('click', () => void startAnalysis());
$('#btn-start').addEventListener('click', () => seek(0));
$('#btn-prev').addEventListener('click', () => seek(ply - 1));
$('#btn-next').addEventListener('click', () => seek(ply + 1));
$('#btn-end').addEventListener('click', () => seek(report?.moves.length ?? 0));
$('#btn-flip').addEventListener('click', () => {
  orientation = orientation === 'white' ? 'black' : 'white';
  render();
});
$('#btn-new').addEventListener('click', () => {
  board?.destroy();
  board = null;
  report = null;
  spotlight = null;
  document.body.classList.remove('focus-mode');
  exitExplore();
  disposeLive();
  $('#nav-review').classList.add('hidden');
  show('input');
});

show('input');

document.addEventListener('keydown', e => {
  if (!report || screens.review().classList.contains('hidden')) return;
  if (e.target instanceof HTMLElement && e.target.matches('textarea, input, select, [contenteditable]')) return;
  if (e.altKey || e.ctrlKey || e.metaKey) return;
  if (['Home', 'End', 'ArrowLeft', 'ArrowRight'].includes(e.key)) e.preventDefault();
  if (spotlight) {
    // try mode first: ← undoes, Esc returns to the line
    if (spotlight.tryLine.length || spotlight.thinking) {
      if (e.key === 'ArrowLeft') undoTryMove();
      else if (e.key === 'Escape') backToLine();
      return;
    }
    // focus mode: arrows step the line, Esc returns — nothing else
    if (e.key === 'ArrowRight') {
      if (spotlight.i >= spotlight.steps.length - 1) exitSpotlight();
      else {
        spotlight.i++;
        renderSpotlight();
      }
    } else if (e.key === 'ArrowLeft' && spotlight.i > 0) {
      spotlight.i--;
      renderSpotlight();
    } else if (e.key === 'Escape') exitSpotlight();
    return;
  }
  switch (e.key) {
    case 'ArrowLeft':
      if (exploreLine.length) {
        // step back through the explored line before leaving it
        liveToken++;
        exploreThinking = false;
        exploreLine.pop();
        render();
      } else seek(ply - 1);
      break;
    case 'ArrowRight':
      seek(ply + 1);
      break;
    case 'Home':
      seek(0);
      break;
    case 'End':
      seek(report.moves.length);
      break;
    case 'f':
      orientation = orientation === 'white' ? 'black' : 'white';
      render();
      break;
  }
});
