/**
 * StockThink app shell: input → progress → review screens.
 */
import 'chessground/assets/chessground.base.css';
import 'chessground/assets/chessground.cburnett.css';
import './style.css';
import { isSet, setupSettings, selectPanel, setupPanels, renderMoments, markMoment } from './ui/workspace';
import { setupExample } from './ui/example';

import { Chessground } from 'chessground';
import type { Api } from 'chessground/api';
import type { DrawShape } from 'chessground/draw';
import type { Key } from 'chessground/types';
import { Chess } from 'chessops/chess';
import { chessgroundDests } from 'chessops/compat';
import { makeFen, parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import type { NormalMove } from 'chessops/types';
import { parseUci } from 'chessops/util';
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
import type { Reading } from '@backend/deepCheck';
import { boardAt, hint } from '@backend/lesson';
import { showBranches, showEscapes, showRetry, showComparison, exercises } from './ui/lessons';
import { resolveBoardMove } from './ui/promotion';

const $ = <T extends HTMLElement = HTMLElement>(sel: string): T =>
  document.querySelector(sel) as T;

/* ------------------------------------------------------------ state --- */
let report: AnnotatedReport | null = null;
let retryPly: number | null = null;
let turningPly = 0;
// Deeper readings are local comparisons. Never mix search budgets in the
// game graph, grades, aggregate accuracy, or the shared archive cache.
const comparisons = new WeakMap<AnnotatedMove, Reading>();
let reading: Reading | undefined;
let training: number[] = [];
let comparison: AnnotatedMove | undefined;
let checking: AbortController | undefined;
function endCheck(): void {
  checking?.abort();
  checking = undefined;
  comparison = undefined;
  reading = undefined;
}

async function recheck(): Promise<void> {
  const original = report?.moves[ply - 1];
  if (!original || exploreLine.length || exploreThinking || retryPly !== null) return;
  if (comparison || checking) {
    endCheck();
    return render();
  }
  reading = comparisons.get(original);
  comparison = reading?.move;
  if (comparison) return render();
  const job = new AbortController();
  checking = job;
  $('#deeper').textContent = 'Cancel check';
  const game = report!;
  const index = ply;
  try {
    const { deepCheck } = await import('@backend/deepCheck');
    if (job.signal.aborted) return;
    const checked = await deepCheck(game, index, job.signal);
    if (job.signal.aborted) return;
    comparison = checked.move;
    reading = checked;
    comparisons.set(original, checked);
    checking = undefined;
    render();
  } catch {
    if (job.signal.aborted) return;
    endCheck();
    $('#deeper').textContent = 'Retry deep check';
  }
}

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
  document.body.dataset.screen = name;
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
    coordinates: isSet('coords'),
    animation: { enabled: isSet('animate'), duration: 150 },
    movable: { free: false, color: undefined, events: { after: onUserMove } },
    draggable: { enabled: true },
    selectable: { enabled: true },
    drawable: {
      enabled: false, visible: true,
      brushes: {
        green: { key: 'best', color: '#176749', opacity: 0.82, lineWidth: 10 },
        yellow: { key: 'reply', color: '#ba452c', opacity: 0.86, lineWidth: 10 },
        red: { key: 'red', color: '#ae272c', opacity: 0.85, lineWidth: 10 },
        blue: { key: 'blue', color: '#486ebc', opacity: 0.85, lineWidth: 10 },
      },
    },
  });
  renderSummary($('#summary'), r);
  selectPanel('moves');
  renderMoments(r.moves, seek);
  for (const color of ['black', 'white'] as const) {
    const queue = exercises(r.moves, color);
    if (!queue.length) continue;
    const start = document.createElement('button');
    start.textContent = `Practice as ${color === 'white' ? 'White' : 'Black'} · ${queue.length}`;
    start.className = 'practice-start';
    start.onclick = () => {
      orientation = color;
      startRetry(queue[0], queue);
    };
    $('#moments').prepend(start);
  }
  $('#moments').scrollTop = $('#stats').scrollTop = 0;
  const swing = r.moves.reduce((a, b) => b.winDrop > a.winDrop ? b : a);
  turningPly = swing.winDrop >= 5 ? swing.ply : 0;
  ply = turningPly || 1;
  $('#turning-point').textContent = 'Turning point →';
  $('#turning-point').onclick = () => seek(turningPly);
  render();
}

/* -------------------------------------------------- live "try a move" --- */

/** FEN currently shown on the board (game position or explored line). */
function shownFen(): string {
  const r = report!;
  if (exploreLine.length) return exploreLine[exploreLine.length - 1].fenAfter;
  if (retryPly !== null) return r.moves[retryPly - 1].fenBefore;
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
  }, [r.initialFen, ...r.moves.slice(0, m.ply - 1).map(item => item.fenAfter)]);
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
async function onUserMove(orig: Key, dest: Key): Promise<void> {
  if (!report || !board || exploreThinking || spotlight?.thinking) return;
  const view = spotlight;
  if (checking) {
    endCheck();
    $('#deeper').textContent = 'Deep check';
  }
  const fenBefore = view ? spotlightFen() : shownFen();
  const pos = Chess.fromSetup(parseFen(fenBefore).unwrap()).unwrap();
  const token = ++liveToken;
  const move = await resolveBoardMove(pos, orig, dest);
  // A promotion can outlive the position that requested it. Chessground
  // has already moved the pawn, so redraw the original FEN on cancellation.
  if (token !== liveToken || view !== spotlight || !report || !board ||
      fenBefore !== (view ? spotlightFen() : shownFen())) return;
  if (!move) return view ? renderSpotView() : renderBoardOnly();
  if (view) return onSpotlightMove(pos, fenBefore, move, token);
  endCheck();

  const san = makeSan(pos, move);
  exploreThinking = true;
  $('.lesson-nav').classList.add('hidden');
  showTrialMove(pos, move);
  renderCoachThinking($('#coach'), san);

  seedFromReport(fenBefore);
  const history = branchFens();
  void liveMoveReport(fenBefore, move, history.length, history)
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

/** Repetitions belong to this line only. A best line rewinds one half-move. */
function branchFens(): string[] {
  const r = report!;
  const path = [r.initialFen, ...r.moves.slice(0, retryPly === null ? ply : retryPly - 1).map(m => m.fenAfter),
    ...exploreLine.map(m => m.fenAfter)];
  if (spotlight) {
    if (spotlight.kind === 'best') path.pop();
    path.push(...spotlight.steps.slice(1, spotlight.i + 1).map(step => step.fen),
      ...spotlight.tryLine.map(m => m.fenAfter));
  }
  return path;
}

function exitExplore(): void {
  document.body.classList.remove('practicing');
  training = [];
  endCheck();
  retryPly = null;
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
  if (checking) endCheck();
  const m = exploreLine.length
    ? exploreLine[exploreLine.length - 1]
    : ply > 0
      ? comparison ?? report.moves[ply - 1]
      : null;
  const fine = m
    ? !['inaccuracy', 'mistake', 'blunder', 'miss'].includes(m.classification)
    : false;
  const steps = buildWalkthrough(chip, m?.san ?? null, fine);
  if (steps.length < 2) return;
  spotlight = {
    steps,
    i: 0,
    title: chip.testReply ? `How ${chip.sanPv[0]} answers ${chip.sanPv[1]}`
      : chip.kind === 'best'
        ? m?.wasBest ? 'One possible continuation' : `Explore ${chip.sanPv[0]}`
        : `The reply to ${m?.san ?? 'that move'}`,
    kind: chip.kind,
    chip,
    tryLine: [],
    thinking: false,
  };
  document.body.classList.add('focus-mode');
  $('.sidebar').scrollTop = 0;
  renderSpotlight();
}

/** Eval bar update — shared by review, spotlight steps and try moves. */
function setEvalBar(ev: { cp?: number; mate?: number }, win: number): void {
  $('#eval-bar').classList.remove('unscored');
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
      color: spotlight.thinking || pos.isEnd() || spotlight.tryLine.at(-1)?.drawReason ? undefined : pos.turn,
      dests: chessgroundDests(pos),
    },
  });
  board.setAutoShapes(
    isSet('hints') && step.arrow ? [{ orig: step.arrow.orig as Key, dest: step.arrow.dest as Key, brush: step.arrow.brush }] : [],
  );
  // A root score isn't an evaluation of each intermediate position.
  $('#eval-bar').classList.toggle('unscored', i > 0 || !chip.eval);
  if (i === 0 && chip.eval) setEvalBar(chip.eval, winPercent(chip.eval));
  renderPlayerBars();
  renderSpotlightCard($('#coach'), title, kind, steps, i, {
    go: n => {
      if (!spotlight) return;
      spotlight.i = Math.max(0, Math.min(steps.length - 1, n));
      renderSpotlight();
    },
    exit: exitSpotlight,
  });
  if (pos.isCheckmate()) showEscapes($('.spotlight-card'), pos, s => board?.setAutoShapes(s));
  attachPreviews($('#coach'), startPreview, endPreview);
}

/** Board position the Spotlight is currently showing (step or try line). */
function spotlightFen(): string {
  const sp = spotlight!;
  return sp.tryLine.length ? sp.tryLine[sp.tryLine.length - 1].fenAfter : sp.steps[sp.i].fen;
}

/** A piece moved inside the Spotlight → rate it live, switch to try mode. */
function onSpotlightMove(pos: Chess, fenBefore: string, move: NormalMove, token: number): void {
  if (!board || !spotlight || spotlight.thinking) return;
  const san = makeSan(pos, move);
  spotlight.thinking = true;
  showTrialMove(pos, move);
  renderTryCard($('#coach'), null, san, { undo: () => {}, back: backToLine });
  const history = branchFens();
  void liveMoveReport(fenBefore, move, history.length, history)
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
      color: spotlight.thinking || pos.isEnd() || spotlight.tryLine.at(-1)?.drawReason ? undefined : pos.turn,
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
  const activePly = retryPly === null ? ply : retryPly - 1;
  const m = exploreLine.at(-1) ?? comparison ?? r.moves[activePly - 1] ?? null;

  // Show threats from the position currently on screen.
  const shapes: DrawShape[] = [];
  let lastMove: Key[] | undefined;
  if (m && !reading?.tested?.unstable && (retryPly === null || exploreLine.length > 0)) {
    const [from, to] = displaySquares(m);
    lastMove = [from, to];
    // A best-move arrow belongs on the pre-move board in the walkthrough.
    // On the actual board show only the opponent's legal reply.
    const reply = m.replyLine?.uciPv[0];
    if (isSet('hints') && m.winDrop >= 5 && reply && !m.wasBest) {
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
  const movableColor = exploreThinking || pos.isEnd() || m?.drawReason ? undefined : pos.turn;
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
  if (exploreThinking) return;
  const r = report!;
  if (!r.moves.length || !board) return;
  if (spotlight) {
    // navigating anywhere else dissolves the Spotlight back into the review
    spotlight = null;
    document.body.classList.remove('focus-mode');
  }
  const live = exploreLine.length > 0;
  const m = live ? exploreLine[exploreLine.length - 1] : ply > 0 ? comparison ?? r.moves[ply - 1] : null;
  renderBoardOnly();

  const retrying = retryPly !== null && !live;
  document.body.classList.toggle('practicing', retryPly !== null);
  const move = r.moves[ply - 1];
  const coach = $('#coach');
  coach.dataset.grade = retrying ? 'retry' : m?.classification ?? 'start';
  $('#retry').classList.toggle('hidden', !move || live || retrying || m?.wasBest || m?.classification === 'forced');
  $('#deeper').classList.toggle('hidden', !move || live || retrying || !!move.drawReason || move.san.endsWith('#'));
  $('#deeper').textContent = checking ? 'Cancel check' : comparison ? 'Original review' : 'Deep check';
  const atTurn = turningPly === ply && !!ply;
  $('#turning-point').classList.toggle('hidden', !turningPly || atTurn || live || retrying);
  $('#review-context').textContent = live ? 'Analysis line' : retrying ? 'Practice'
    : atTurn ? 'Turning point' : move ? `Move ${move.moveNumber}` : 'Start';
  $('#position-count').textContent = `${retryPly && !live ? ply - 1 : ply} / ${r.moves.length}`;
  $<HTMLButtonElement>('#btn-prev').disabled = ply === 0 && !live && !exploreThinking;
  $<HTMLButtonElement>('#btn-next').disabled = ply === r.moves.length && !live && !retrying;
  if (retrying) {
    const color = move.color === 'white' ? 'White' : 'Black';
    const counter = training.length ? ` · ${training.indexOf(ply) + 1} of ${training.length}` : '';
    coach.innerHTML = `<div class="bubble"><div class="verdict-row">${color} to move${counter}</div>
      <div class="commentary-text">Choose your move on the board.</div>
      <details class="practice-hint"><summary>Show hint</summary><p></p></details>
      <button id="live-back">Show game move</button></div>`;
    $('.practice-hint p').textContent = hint(move);
  } else renderCoach(
    $('#coach'),
    r,
    m,
    enterSpotlight,
    m && !live && !comparison ? (aiComments.get(m.ply) ?? null) : null,
    live,
  );
  if (reading && comparison) showComparison(coach, move, reading);
  if (m && !retrying) {
    showBranches(coach, m, reading, enterSpotlight);
    if (m.san.endsWith('#')) showEscapes($('.bubble'), boardAt(m.fenAfter), s => board?.setAutoShapes(s));
    if (retryPly !== null && exploreLine.length === 1) {
      const next = training[training.indexOf(ply) + 1];
      showRetry(coach, move, m, () => startRetry(ply, training), next ? () => startRetry(next, training) : undefined);
    }
  }
  $('.lesson-nav').classList.toggle('hidden', !$('.lesson-nav button:not(.hidden)'));
  $('#coach')
    .querySelector('#live-back')
    ?.addEventListener('click', () => {
      exitExplore();
      render();
    });
  attachPreviews($('#coach'), startPreview, endPreview);
  markMoment(ply);
  renderGraph($('#graph'), r.moves, ply, seek);
  renderMoveList($('#moves'), r.moves, ply, seek);
  renderPlayerBars();
}

function renderPlayerBars(): void {
  const r = report!;
  const h = r.headers;
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  const strip = (color: 'white' | 'black', name: string, elo: string | undefined): string =>
    `<div class="player-avatar ${color}" aria-label="${color}"></div>
     <div class="player-info">
       <span class="player-name">${esc(name)}</span>
       <span class="elo">${elo && elo !== '?' ? `(${esc(elo)})` : ''}</span>
     </div>
     <span class="accuracy" title="Game accuracy">${r.moves[0]?.color === color || r.moves.length > 1 ? r.players[color].accuracy.toFixed(1) + '%' : ''}</span>`;
  const white = strip('white', h.White && h.White !== '?' ? h.White : 'White', h.WhiteElo);
  const black = strip('black', h.Black && h.Black !== '?' ? h.Black : 'Black', h.BlackElo);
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
  $('.sidebar').scrollTop = 0;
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
  $('#tab-btn-pgn').tabIndex = tab === 'pgn' ? 0 : -1;
  $('#tab-btn-cc').tabIndex = tab === 'cc' ? 0 : -1;
  $('#tab-btn-pgn').setAttribute('aria-selected', String(tab === 'pgn'));
  $('#tab-btn-cc').setAttribute('aria-selected', String(tab === 'cc'));
}
$('.input-tabs').addEventListener('keydown', event => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
  event.preventDefault();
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
const previewBoard = setupExample(pgn => void startAnalysis(pgn));
setupSettings(() => {
  const options = { coordinates: isSet('coords'), animation: { enabled: isSet('animate'), duration: 150 } };
  previewBoard.set(options);
  previewBoard.redrawAll();
  if (board && report) {
    board.set(options);
    board.redrawAll();
    if (!exploreThinking && !spotlight?.thinking && screens.review().offsetWidth) {
      if (spotlight) renderSpotView();
      else renderBoardOnly();
    }
  }
});
setupPanels(() => {
  if (!report) return;
  renderMoveList($('#moves'), report.moves, ply, seek);
  markMoment(ply);
});
$('#deeper').onclick = recheck;
function startRetry(index: number, queue: number[] = []) {
  if (!report || !index) return;
  exitExplore();
  training = queue;
  retryPly = ply = index;
  $('.sidebar').scrollTop = 0;
  render();
  if (window.matchMedia('(max-width: 900px)').matches) window.scrollTo(0, 0);
}
$('#retry').onclick = () => startRetry(ply);

const fileInput = $<HTMLInputElement>('#pgn-file');
$('#choose-file').addEventListener('click', () => fileInput.click());
fileInput.addEventListener('change', async () => {
  const file = fileInput.files?.[0];
  fileInput.value = '';
  if (file) void importFile(file);
});
const dropZone = $('#tab-pgn');
dropZone.ondragover = event => {
  if (!event.dataTransfer?.types.includes('Files')) return;
  event.preventDefault();
  dropZone.classList.add('dragging');
};
dropZone.ondragleave = () => dropZone.classList.remove('dragging');
dropZone.ondrop = event => {
  dropZone.classList.remove('dragging');
  const file = event.dataTransfer?.files[0];
  if (!file) return;
  event.preventDefault();
  void importFile(file);
};
async function importFile(file: File) {
  const field = $<HTMLTextAreaElement>('#pgn-input');
  const err = $('#input-error');
  try {
    if (file.size > 1_000_000) throw new Error('Choose a single game under 1 MB.');
    field.value = await file.text();
    field.dispatchEvent(new Event('input'));
    err.classList.add('hidden');
  } catch (error) {
    err.textContent = error instanceof Error ? error.message : 'Could not read this file.';
    err.classList.remove('hidden');
  }
}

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
$('#btn-prev').addEventListener('click', () => {
  if (!exploreLine.length && !exploreThinking && retryPly === null) return seek(ply - 1);
  liveToken++;
  if (!exploreThinking) {
    if (exploreLine.length) exploreLine.pop();
    else exitExplore();
  }
  exploreThinking = false;
  render();
});
$('#btn-next').addEventListener('click', () => seek(ply + 1));
$('#btn-end').addEventListener('click', () => seek(report?.moves.length ?? 0));
$('#btn-flip').addEventListener('click', () => {
  if (exploreThinking) return;
  orientation = orientation === 'white' ? 'black' : 'white';
  render();
});

show('input');

document.addEventListener('keydown', e => {
  if (!report || screens.review().classList.contains('hidden') || document.querySelector('dialog[open]')) return;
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
    case 'Escape':
      if (comparison || checking) { endCheck(); render(); }
      else if (retryPly !== null || exploreLine.length || exploreThinking) seek(ply);
      break;
    case 'ArrowLeft':
      $('#btn-prev').click();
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
      $('#btn-flip').click();
      break;
  }
});
