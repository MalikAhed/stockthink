/**
 * Best-move Spotlight — a user-paced, step-by-step walkthrough of an engine
 * line (no autoplay). Each step is one move, played with a board animation,
 * an arrow, and ONE friendly sentence derived purely from the board
 * (capture / check / mate / castle / promotion — all machine-verified, R4).
 *
 * Captions cover three full moves. Later plies show the continuation.
 */
import { Chess } from 'chessops/chess';
import { parseFen, makeFen } from 'chessops/fen';
import { parseUci } from 'chessops/util';
import { makeSan } from 'chessops/san';
import type { NormalMove, Role } from 'chessops/types';
import type { VariationChip } from '@backend/compose/compose';
import { createsFork, createsMateThreat, trapsPieces, winsTempo } from '@backend/concepts/detectors';
import { pinsCreatedEx, materialDiff } from '@backend/concepts/primitives';
import { PIECE_VALUES } from '@backend/concepts/board';
import { positionalPurposes } from '@backend/concepts/positional';
import type { PositionalFact } from '@backend/concepts/positional';
import { mateDetail } from '@backend/compose/evidence';
import { composeComment } from '@backend/compose/compose';
import type { MoveReport } from '@backend/analysis/report';
import { badgeUrl, CLASS_COLORS } from './badges';
import { formatEval, headline } from './coach';
import { renderRich } from './santag';

/** Plies we explain with confidence (3 full moves). */
export const CONFIDENT_PLIES = 6;
/** Hard cap — a couple of extra "engine only" plies for the curious. */
const MAX_PLIES = 10;

export interface WalkthroughStep {
  /** Position shown on the board at this step. */
  fen: string;
  /** Squares of the move just played (board highlight), if any. */
  lastMove?: [string, string];
  /** Arrow to draw: the move just played, or (intro step) the move to come. */
  arrow?: { orig: string; dest: string; brush: 'green' | 'yellow' };
  /** One friendly sentence. */
  caption: string;
  /** Small secondary note (honesty footer on deep steps). */
  note?: string;
  /** Whose move this step shows (styling). */
  side: 'you' | 'opponent' | 'intro';
}

const ROLE_NAME: Record<Role, string> = {
  pawn: 'pawn',
  knight: 'knight',
  bishop: 'bishop',
  rook: 'rook',
  queen: 'queen',
  king: 'king',
};

const SQUARE = (sq: number): string =>
  'abcdefgh'[sq & 7] + String((sq >> 3) + 1);

/** What the line concretely achieves for its first mover — the WHY proof. */
export interface LineOutcome {
  kind: 'mate' | 'material';
  /** Full moves by the first mover until mate. */
  mateIn?: number;
  /** Name a piece only for a clean, unreciprocated capture. */
  pieceWon?: Role;
}

/**
 * Walk up to `maxPlies` of the PV and report the machine-verified outcome:
 * mate in this line, or a net material gain measured at a quiet point (so a PV cut
 * mid-exchange never miscounts). Null = nothing concrete to promise.
 */
export function lineOutcome(
  fen: string,
  uciPv: string[],
  maxPlies = MAX_PLIES,
): LineOutcome | null {
  const setup = parseFen(fen);
  if (setup.isErr) return null;
  let pos: Chess;
  try {
    pos = Chess.fromSetup(setup.unwrap()).unwrap();
  } catch {
    return null;
  }

  const first = pos.turn;
  const start = materialDiff(pos.board, first);
  let captures = 0;
  let victimRole: Role | undefined;
  let settled = false;
  for (const [i, uci] of uciPv.slice(0, maxPlies).entries()) {
    const move = parseUci(uci);
    if (!move || !('from' in move) || !pos.isLegal(move)) return null;
    const target = pos.board.get(move.to);
    const takes = target && target.color !== pos.turn;
    const isEp = !target && pos.board.pawn.has(move.from) && move.to === pos.epSquare;
    if (takes || isEp) {
      captures++;
      if (pos.turn === first) victimRole = target?.role ?? 'pawn';
    }
    const turn = pos.turn;
    pos.play(move);
    if (pos.isCheckmate()) {
      const mateIn = Math.floor(i / 2) + 1;
      return turn === first ? { kind: 'mate', mateIn } : null;
    }
    if (pos.isEnd()) return null;
    settled = !takes && !isEp && !move.promotion && !pos.isCheck();
  }

  const net = materialDiff(pos.board, first) - start;
  if (!settled || net <= 0) return null;
  return captures === 1 && victimRole && PIECE_VALUES[victimRole] === net
    ? { kind: 'material', pieceWon: victimRole }
    : { kind: 'material' };
}

/** One principal variation illustrates a possible continuation. Only a
 * mating move on the very next ply is mate by inspection. */
const outcomeClause = (o: LineOutcome): string =>
  o.kind === 'mate'
    ? o.mateIn === 1
      ? 'it gives immediate checkmate'
      : 'this line ends in checkmate'
    : o.pieceWon
      ? `this line wins a ${o.pieceWon}`
      : 'this line gains material';

/** Friendly lead-ins so consecutive steps don't read like a metronome. */
const YOUR_LEADS = ['You play', 'Now', 'Then comes', 'And now'];
const OPP_LEADS = [
  'One reply is',
  'The reply in this line is',
  'The line continues with',
  'The opponent tries',
];

/**
 * The strongest tactical consequence of a move, provable on the board after
 * it (W2): mate threat > fork > pin > trap > tempo. One clause max — captions
 * teach one idea per step. Null when the move has no provable sting.
 */
function whyClause(before: Chess, move: NormalMove): string | null {
  const afterPos = before.clone();
  afterPos.play(move);
  const board = afterPos.board;
  const role = (sq: number): string => ROLE_NAME[board.get(sq)?.role ?? 'pawn'];

  if (createsMateThreat(before, move)) return 'threatening checkmate next move';
  const fork = createsFork(before, move);
  if (fork.length >= 2) return `forking the ${role(fork[0])} and the ${role(fork[1])}`;
  // a pinned PAWN is rarely the story — only narrate piece pins (W3)
  const pins = pinsCreatedEx(before, move).filter(p => board.get(p.pinned)?.role !== 'pawn');
  if (pins.length) {
    const p = pins[0];
    return p.absolute
      ? `pinning the ${role(p.pinned)} to the king`
      : `pinning the ${role(p.pinned)} against the ${role(p.against)}`;
  }
  const trapped = trapsPieces(before, move);
  if (trapped.length) return `restricting the ${role(trapped[0])} on ${SQUARE(trapped[0])}`;
  const tempo = winsTempo(before, move);
  if (tempo !== null) return `attacking the ${role(tempo)}`;
  return null;
}

/** Which positional purpose to lead with when several fire (most teachable first). */
const POS_RANK: Record<PositionalFact['kind'], number> = {
  castles: 0,
  develops: 1,
  center_gain: 2,
  knight_outpost: 3,
  rook_open_file: 4,
  rook_seventh: 5,
  passed_pawn: 6,
  file_battery: 7,
  fianchetto: 8,
  releases_pin: 9,
  simplifies_ahead: 10,
  improves_shield: 11,
  mobility_gain: 12,
};

/** A board-verified positional purpose as a present-participle clause. */
function positionalWhy(f: PositionalFact): string {
  switch (f.kind) {
    case 'castles':
      return f.side === 'king'
        ? 'moving the king off the center and the rook to the f-file'
        : 'castling long and placing the rook on the d-file';
    case 'passed_pawn':
      return `creating a passed pawn on ${f.square}`;
    case 'simplifies_ahead':
      return 'trading down while ahead in material';
    case 'releases_pin':
      return `freeing the ${ROLE_NAME[f.role]} from the pin`;
    case 'rook_open_file':
      return `seizing the open ${'abcdefgh'[f.file]}-file`;
    case 'rook_seventh':
      return `planting the rook on the seventh rank at ${f.square}`;
    case 'knight_outpost':
      return `landing the knight on a strong outpost at ${f.square}`;
    case 'file_battery':
      return `doubling the heavy pieces on the ${'abcdefgh'[f.file]}-file`;
    case 'fianchetto':
      return 'fianchettoing the bishop onto the long diagonal';
    case 'develops': {
      // small deterministic rotation so consecutive developing moves don't drone
      const v = [
        `developing the ${ROLE_NAME[f.role]} into the game`,
        `bringing the ${ROLE_NAME[f.role]} into play`,
        `getting the ${ROLE_NAME[f.role]} off its starting square and into the action`,
      ];
      return v[(f.square.charCodeAt(0) + f.square.charCodeAt(1)) % v.length];
    }
    case 'improves_shield':
      return "shoring up the king's pawn cover";
    case 'center_gain':
      return 'strengthening the grip on the center';
    case 'mobility_gain':
      return `giving the ${ROLE_NAME[f.role]} much more room`;
  }
}

/** The single strongest positional purpose of a move, or null. */
function topPositional(before: Chess, move: NormalMove): PositionalFact | null {
  const facts = positionalPurposes(before, move);
  if (!facts.length) return null;
  return facts.reduce((a, b) => (POS_RANK[a.kind] <= POS_RANK[b.kind] ? a : b));
}

// A capture may be a recapture or the start of a trade. Describe what
// happened on the board without inferring the outcome of the exchange.
function reasonClauses(before: Chess, move: NormalMove): string[] {
  const clauses: string[] = [];
  const piece = before.board.get(move.from);
  const victim = before.board.get(move.to);
  const isEp = piece?.role === 'pawn' && (move.from & 7) !== (move.to & 7) && !victim;

  if (victim && victim.color !== before.turn) {
    const target = `the ${ROLE_NAME[victim.role]} on ${SQUARE(move.to)}`;
    clauses.push(`taking ${target}`);
  } else if (isEp) {
    clauses.push('capturing en passant');
  }

  // strongest tactical sting the move creates (mate threat > fork > pin > trap > tempo)
  const why = whyClause(before, move);
  if (why) clauses.push(why);

  // fill the remaining slot with the move's positional purpose
  if (clauses.length < 2) {
    const pf = topPositional(before, move);
    if (pf) clauses.push(positionalWhy(pf));
  }

  return clauses.slice(0, 2);
}

/**
 * One board-verified sentence for a move that leads with its PURPOSE (why the
 * engine plays it) rather than narrating coordinates.
 * Every clause is machine-verified (R4); when nothing concrete fires we fall
 * back to a plain factual statement rather than inventing a reason.
 */
function describeMove(
  pos: Chess,
  move: NormalMove,
  san: string,
  yours: boolean,
  moveIdx: number,
): string {
  const lead = yours
    ? YOUR_LEADS[Math.floor(moveIdx / 2) % YOUR_LEADS.length]
    : OPP_LEADS[Math.floor(moveIdx / 2) % OPP_LEADS.length];

  const piece = pos.board.get(move.from);
  const target = pos.board.get(move.to);
  const victim = target?.color !== pos.turn ? target : undefined;
  const after = pos.clone();
  after.play(move);
  const mate = after.isCheckmate();
  const check = !mate && after.isCheck();

  if (mate) {
    const cap = victim ? `taking the ${ROLE_NAME[victim.role]} on ${SQUARE(move.to)} and delivering ` : '';
    return `${lead} ${san} — ${cap}checkmate. ${mateDetail(after)}`;
  }

  if (after.isStalemate()) return `${san} leaves no legal move without giving check. Stalemate.`;
  if (after.isInsufficientMaterial()) return `${san} leaves insufficient material for checkmate.`;
  let clauses: string[];
  if (san.startsWith('O-O-O'))
    clauses = ['castling long and placing the rook on the d-file'];
  else if (san.startsWith('O-O')) clauses = ['castling and placing the rook on the f-file'];
  else if (move.promotion) clauses = [`promoting to a ${ROLE_NAME[move.promotion]}`];
  else clauses = reasonClauses(pos, move);

  // honest fallback: no verified purpose found — name the move, claim nothing
  if (!clauses.length) clauses = [`bringing the ${ROLE_NAME[piece?.role ?? 'pawn']} to ${SQUARE(move.to)}`];

  const body = clauses.join(' and ');
  return check ? `${lead} ${san} — ${body}, with check.` : `${lead} ${san} — ${body}.`;
}

/**
 * Build the full step list for a chip. Step 0 is an intro (start position,
 * arrow previewing the first move); each later step plays one ply.
 */
export function buildWalkthrough(
  chip: VariationChip,
  playedSan: string | null,
  /** True when the played move was itself fine (best/excellent/good…) —
   *  the intro then reads as a curiosity, never as a correction. */
  playedWasFine = false,
): WalkthroughStep[] {
  const setup = parseFen(chip.fen);
  if (setup.isErr) return [];
  let pos: Chess;
  try {
    pos = Chess.fromSetup(setup.unwrap()).unwrap();
  } catch {
    return [];
  }

  // "you" = whoever is to move at the line's start for a best line; for a
  // refutation the line starts with the OPPONENT punishing the played move.
  const youAreFirstMover = chip.kind === 'best';

  const steps: WalkthroughStep[] = [];
  const firstUci = chip.uciPv[0];
  const initial = firstUci ? parseUci(firstUci) : undefined;
  if (!initial || !('from' in initial) || !pos.isLegal(initial)) return [];
  const firstSan = makeSan(pos, initial);
  const destination = (uci: string, san: string): string =>
    san.startsWith('O-O') ? (san.startsWith('O-O-O') ? 'c' : 'g') + uci[1] : uci.slice(2, 4);

  // Replay the line before naming its outcome.
  const outcome = lineOutcome(chip.fen, chip.uciPv);
  let intro: string;
  if (chip.explanation && chip.kind === 'refutation') {
    intro = chip.explanation;
  } else if (chip.testReply) {
    intro = chip.explanation ?? `Try ${firstSan}. What changes if the opponent still plays ${chip.sanPv[1]}?`;
  } else if (chip.explanation && !playedWasFine) {
    intro = chip.explanation;
  } else if (chip.kind === 'best') {
    const opener = firstSan === playedSan
      ? `You found ${firstSan}`
      : playedWasFine
        ? `${playedSan ?? 'Your move'} was a fine choice. Compare it with ${firstSan}`
        : playedSan
          ? `Instead of ${playedSan}, consider ${firstSan}`
          : `The suggested move is ${firstSan}`;
    intro = outcome
      ? `${opener} — ${outcomeClause(outcome)}. Step through to see how.`
      : `${opener}. Step through it at your own pace.`;
  } else {
    const reply = outcome?.kind === 'mate'
      ? `The line starting with ${firstSan} ends in checkmate`
      : `Follow the reply ${firstSan} on the board`;
    intro = `What was wrong with ${playedSan ?? 'that move'}? ${reply}.`;
  }

  steps.push({
    fen: chip.fen,
    arrow: firstUci
      ? {
          orig: firstUci.slice(0, 2),
          dest: destination(firstUci, firstSan),
          brush: youAreFirstMover ? 'green' : 'yellow',
        }
      : undefined,
    caption: intro,
    side: 'intro',
  });

  const plies = Math.min(chip.uciPv.length, MAX_PLIES);
  for (let i = 0; i < plies; i++) {
    const move = parseUci(chip.uciPv[i]) as NormalMove | undefined;
    if (!move || !pos.isLegal(move)) break;
    const san = makeSan(pos, move);
    const yours = youAreFirstMover ? i % 2 === 0 : i % 2 === 1;
    const confident = i < CONFIDENT_PLIES;
    const example = chip.illustrativeEnd && i === plies - 1;
    const caption = confident || example || san.endsWith('#')
      ? describeMove(pos, move, san, yours, i)
      : `The engine continues with ${san}.`;
    pos.play(move);
    steps.push({
      fen: makeFen(pos.toSetup()),
      lastMove: [chip.uciPv[i].slice(0, 2), destination(chip.uciPv[i], san)],
      arrow: {
        orig: chip.uciPv[i].slice(0, 2),
        dest: destination(chip.uciPv[i], san),
        brush: yours ? 'green' : 'yellow',
      },
      caption,
      // the honesty note shows once, on the first beyond-our-depth step (W3)
      note: example
        ? 'One legal continuation beyond the engine line.'
        : i === CONFIDENT_PLIES
          ? 'After 3 moves, the remaining steps show the continuation without commentary.'
          : undefined,
      side: yours ? 'you' : 'opponent',
    });
    if (pos.isEnd()) break;
  }

  return steps;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The Spotlight card (rendered into the coach slot while focus mode is on):
 * tag · title · one caption · progress dots · big prev/next. The user drives —
 * there is no autoplay anywhere here.
 */
export function renderSpotlightCard(
  el: HTMLElement,
  title: string,
  kind: 'best' | 'refutation',
  steps: WalkthroughStep[],
  i: number,
  on: { go: (i: number) => void; exit: () => void },
): void {
  const step = steps[i];
  const last = i === steps.length - 1;
  const dots = steps
    .map(
      (_, d) =>
        `<button class="spot-dot${d === i ? ' active' : d < i ? ' done' : ''}" data-dot="${d}" aria-label="step ${d + 1}"></button>`,
    )
    .join('');
  el.innerHTML = `
    <div class="spotlight-card ${kind}">
      <div class="spot-head">
        <span class="spot-tag">${kind === 'best' ? 'Best move' : 'Opponent’s reply'}</span>
        <button class="spot-exit" aria-label="Return to game" title="Back to the game (Esc)">✕</button>
      </div>
      <div class="spot-title">${renderRich(title, [steps[0].fen])}</div>
      <div class="spot-caption ${step.side}">${renderRich(step.caption, [i > 0 ? steps[i - 1].fen : steps[0].fen, step.fen])}</div>
      ${step.note ? `<div class="spot-note">${esc(step.note)}</div>` : ''}
      <div class="spot-dots">${dots}</div>
      <div class="spot-controls">
        <button class="spot-btn" data-nav="prev" ${i === 0 ? 'disabled' : ''}>← Back</button>
        <button class="spot-btn primary" data-nav="next">${last ? 'Done' : 'Next →'}</button>
      </div>
      <div class="spot-hint">${Chess.fromSetup(parseFen(step.fen).unwrap()).unwrap().isEnd() ? '' : 'Move a piece to try your own idea.'}</div>
    </div>`;
  el.querySelector('.spot-exit')?.addEventListener('click', on.exit);
  el.querySelectorAll<HTMLButtonElement>('.spot-dot').forEach(b =>
    b.addEventListener('click', () => on.go(Number(b.dataset.dot))),
  );
  el.querySelector('[data-nav="prev"]')?.addEventListener('click', () => on.go(i - 1));
  el.querySelector('[data-nav="next"]')?.addEventListener('click', () =>
    last ? on.exit() : on.go(i + 1),
  );
}

/**
 * "Your move" card inside the Spotlight: the user grabbed a piece mid-
 * walkthrough and our live engine rated it. Visually distinct (blue) so it
 * can never be confused with the engine's best line.
 */
export function renderTryCard(
  el: HTMLElement,
  m: MoveReport | null,
  san: string,
  on: { undo: () => void; back: () => void },
): void {
  const body = m
    ? `
      <div class="spot-verdict">
        <img class="spot-badge" src="${badgeUrl(m.classification)}" alt="${m.classification}" draggable="false">
        <span class="spot-verdict-label"><span class="san">${renderRich(m.san, [m.fenBefore])}</span> is <span style="color:${CLASS_COLORS[m.classification]}">${headline(m.classification)}</span></span>
        <span class="spot-eval">${m.san.endsWith('#') ? 'Mate' : formatEval(m.evalAfter)}</span>
      </div>
      <div class="spot-caption you">${renderRich(composeComment(m).text, [m.fenBefore, m.fenAfter])}</div>`
    : `
      <div class="spot-caption intro">Checking ${esc(san)}…</div>`;
  el.innerHTML = `
    <div class="spotlight-card trymode">
      <div class="spot-head">
        <span class="spot-tag try">Your move</span>
      </div>
      ${body}
      <div class="spot-controls">
        <button class="spot-btn" data-nav="undo" ${m ? '' : 'disabled'}>← Undo</button>
        <button class="spot-btn primary" data-nav="back">↩ Back to the best line</button>
      </div>
      <div class="spot-hint">keep moving pieces — every move gets rated</div>
    </div>`;
  el.querySelector('[data-nav="undo"]')?.addEventListener('click', on.undo);
  el.querySelector('[data-nav="back"]')?.addEventListener('click', on.back);
}