/** Replays engine lines on the board before classifying and explaining each ply. */
import type { PositionAnalysis } from '../engine/engine';
import type { ParsedGame, Ply } from './pgn';
import {
  type EvalScore,
  moveAccuracy,
  gameAccuracy,
  winPercent,
  winPercentDrop,
} from './winprob';
import { Chess, normalizeMove } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeSanAndPlay } from 'chessops/san';
import { makeUci, parseUci } from 'chessops/util';
import type { NormalMove } from 'chessops/types';
import { annotateMove } from '../concepts/annotate';
import type { Fact } from '../concepts/facts';
import { classifyMove, type Classification } from './classify';
import { openingBook } from './openings';
import { reconcileMate } from './refine';
import { verifiedDefense } from './defense';
import { drawStatus } from './draw';

export interface EngineLineReport {
  /** White-POV eval of this line. */
  eval: EvalScore;
  sanPv: string[];
  uciPv: string[];
}

export interface MoveReport extends Ply {
  /** White-POV eval before/after the move. */
  evalBefore: EvalScore;
  evalAfter: EvalScore;
  winPercentAfter: number;
  /** Mover-POV win% lost by this move (0 if it gained). */
  winDrop: number;
  accuracy: number;
  /** Engine best move from the position before the move. */
  bestUci: string | null;
  bestSan: string | null;
  wasBest: boolean;
  /** Top engine lines (MultiPV) from the position before the move. */
  lines: EngineLineReport[];
  /** First legal engine variation after the played move, omitted at game end. */
  replyLine?: EngineLineReport;
  /** Conditional example from fenBefore. Score is for the position after
   * the suggested alternative and the opponent's repeated attempt. */
  defenseLine?: EngineLineReport;
  verification?: PositionAnalysis['verification'];
  /** Stage-2 typed facts (concept annotator), priority-sorted. */
  facts: Fact[];
  classification: Classification;
  /** Opening name when this move is still in book. */
  openingName: string | null;
}

export interface PlayerSummary {
  accuracy: number;
  /** Average centipawn loss (mate ≈ ±1000, per-move loss capped at 1000). */
  acpl: number;
  counts: Record<Classification, number>;
}

export interface GameReport {
  headers: Record<string, string>;
  moves: MoveReport[];
  players: { white: PlayerSummary; black: PlayerSummary };
  /** Deepest book match in the game. */
  opening: string | null;
}

const PV_PLIES = 10;

/** Eval → mover-independent white-POV cp, mate mapped to ±1000 for ACPL. */
const cpForAcpl = (ev: EvalScore): number =>
  ev.mate !== undefined ? (ev.mate > 0 ? 1000 : -1000) : Math.max(-1000, Math.min(1000, ev.cp ?? 0));

/**
 * One ply + its before/after engine analyses → a fully classified MoveReport.
 * Shared by the PGN review (buildReport) and the live "try a move" path —
 * one pipeline, one set of rules.
 */
export function buildMoveReport(
  ply: Ply,
  before: PositionAnalysis,
  after: PositionAnalysis | undefined,
  book: Map<string, { name: string }> = openingBook(),
  /** Deep-book override (lichess masters explorer) — EPD map is the fallback. */
  inMasterBook = false,
  defenseSearch?: PositionAnalysis,
): MoveReport {
  const pos = Chess.fromSetup(parseFen(ply.fenBefore).unwrap()).unwrap();
  if (ply.fenBefore !== before.fen || (after && ply.fenAfter !== after.fen))
    throw new Error(`Mismatched engine position at move ${ply.moveNumber}`);
  const raw = parseUci(ply.uci);
  if (!raw || !pos.isLegal(raw)) throw new Error(`Illegal move: ${ply.uci}`);
  const played = normalizeMove(pos, raw) as NormalMove;
  const playedUci = makeUci(played);
  const next = pos.clone();
  next.play(played);
  if (!ply.drawReason && !ply.claimableDraw && next.halfmoves >= 100)
    ply = { ...ply, ...drawStatus(next, 1) };

  const lines = before.lines.map(line => sanifyLine(pos, line.eval, line.pvUci));
  if (!lines[0]?.uciPv.length) throw new Error(`No legal principal variation before ${ply.san}`);
  const drawn = !!ply.drawReason || next.isStalemate() || next.isInsufficientMaterial();
  if (drawn) {
    // A search from a bare FEN cannot see a repetition. Do not suggest
    // playing on after a recorded draw or overlook a scored winning option.
    for (const line of lines) {
      if (line.uciPv[0] !== playedUci) continue;
      line.eval = { cp: 0 };
      line.uciPv.length = line.sanPv.length = 1;
    }
    if (lines[0].uciPv[0] === playedUci) {
      const sign = ply.color === 'white' ? 1 : -1;
      const alternatives = lines.slice(1).filter(l => l.uciPv.length && sign * (winPercent(l.eval) - 50) > 5);
      alternatives.sort((a, b) => sign * (winPercent(b.eval) - winPercent(a.eval)));
      if (alternatives.length) lines.unshift(...lines.splice(lines.indexOf(alternatives[0]), 1));
    }
  }
  const bestUci = lines[0]?.uciPv[0];
  const evalBefore = lines[0].eval;
  const wasBest = bestUci === playedUci;
  const reply = after?.lines[0];
  let replyLine: EngineLineReport | undefined;
  let evalAfter: EvalScore;
  if (next.isCheckmate()) {
    // The signed mate-in-one score names the winner. UCI "mate 0" loses that sign.
    evalAfter = { mate: ply.color === 'white' ? 1 : -1 };
  } else if (drawn) {
    evalAfter = { cp: 0 };
  } else {
    if (!reply) throw new Error(`Missing engine analysis after ${ply.san}`);
    replyLine = sanifyLine(next, reply.eval, reply.pvUci);
    if (!replyLine.uciPv.length) throw new Error(`No legal reply after ${ply.san}`);
    evalAfter = reply.eval;
  }

  // Two independent searches can disagree on the same continuation. Do not
  // penalize a player for following the top move in the reference search.
  const winDrop = wasBest ? 0 : winPercentDrop(ply.color, evalBefore, evalAfter);
  const legalLines = lines.filter(line => line.uciPv.length);
  const defense = verifiedDefense(ply, before, after, defenseSearch);
  const replay = defense && sanifyLine(pos, defense.eval, defense.pvUci);
  const defenseLine = replay && replay.uciPv.length >= 3 ? replay : undefined;
  let facts = annotateMove(pos, played, {
    evalBefore,
    evalAfter,
    winDrop,
    bestUci,
    lines: legalLines.map(l => ({ eval: l.eval, pvUci: l.uciPv })),
    replyPv: replyLine?.uciPv,
    defenseLine: defenseLine && { eval: defenseLine.eval, pvUci: defenseLine.uciPv },
  });
  if (ply.drawReason) facts = facts.filter(f => f.kind === 'forced');
  if (next.isInsufficientMaterial() && !facts.some(f => f.kind === 'draws_material'))
    facts.push({ kind: 'draws_material' });
  const m: MoveReport = {
    ...ply,
    uci: playedUci,
    evalBefore,
    evalAfter,
    winPercentAfter: winPercent(evalAfter),
    winDrop,
    accuracy: moveAccuracy(winDrop),
    bestUci,
    bestSan: lines[0].sanPv[0],
    wasBest,
    lines: legalLines,
    replyLine,
    defenseLine,
    verification: before.verification,
    facts,
    classification: 'good',
    openingName: book.get(ply.epdAfter)?.name ?? null,
  };
  m.classification = classifyMove(m, m.openingName !== null || inMasterBook);
  return m;
}

function* reviewPlies(
  game: ParsedGame,
  analyses: PositionAnalysis[],
  masterBook?: Set<number>,
  defenses?: ReadonlyMap<number, PositionAnalysis>,
): Generator<MoveReport> {
  const book = openingBook();
  // The same corrected position feeds both adjacent moves and the graph.
  const positions = analyses.slice();
  for (let i = game.plies.length - 1; i >= 0; i--)
    positions[i] = reconcileMate(game.plies[i], positions[i], positions[i + 1]);
  for (const [i, ply] of game.plies.entries())
    yield buildMoveReport(ply, positions[i], positions[i + 1], book, masterBook?.has(i), defenses?.get(i));
}

export function buildReport(
  game: ParsedGame,
  analyses: PositionAnalysis[],
  masterBook?: Set<number>,
): GameReport {
  return summarizeGame(game, [...reviewPlies(game, analyses, masterBook)]);
}

/** Leave time for input, painting and cancellation during expensive tactical annotation. */
export async function buildInteractiveReport(
  game: ParsedGame,
  analyses: PositionAnalysis[],
  signal?: AbortSignal,
  defenses?: ReadonlyMap<number, PositionAnalysis>,
): Promise<GameReport> {
  signal?.throwIfAborted();
  const moves: MoveReport[] = [];
  let started = performance.now();
  for (const move of reviewPlies(game, analyses, undefined, defenses)) {
    moves.push(move);
    if (performance.now() - started >= 8) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      signal?.throwIfAborted();
      started = performance.now();
    }
  }
  return summarizeGame(game, moves);
}

function summarizeGame(game: ParsedGame, moves: MoveReport[]): GameReport {
  return {
    headers: game.headers,
    moves,
    players: {
      white: summarize('white', moves),
      black: summarize('black', moves),
    },
    opening: [...moves].reverse().find(m => m.openingName)?.openingName ?? null,
  };
}

function summarize(color: 'white' | 'black', moves: MoveReport[]): PlayerSummary {
  let scoreMoves = 0;
  let cpLossSum = 0;
  const counts = Object.fromEntries(
    (
      [
        'brilliant', 'great', 'best', 'excellent', 'good', 'book',
        'forced', 'inaccuracy', 'mistake', 'miss', 'blunder',
      ] as Classification[]
    ).map(c => [c, 0]),
  ) as Record<Classification, number>;

  for (const m of moves) {
    if (m.color !== color) continue;
    counts[m.classification]++;
    scoreMoves++;
    // ACPL from mover-POV cp drop, mate ≈ ±1000
    const drop =
      color === 'white'
        ? cpForAcpl(m.evalBefore) - cpForAcpl(m.evalAfter)
        : cpForAcpl(m.evalAfter) - cpForAcpl(m.evalBefore);
    if (!m.wasBest) cpLossSum += Math.min(1000, Math.max(0, drop));
  }

  const acpl = scoreMoves ? cpLossSum / scoreMoves : 0;
  return {
    accuracy: gameAccuracy(moves, color),
    acpl: Math.round(acpl),
    counts,
  };
}

function sanifyLine(pos: Chess, ev: EvalScore, pvUci: string[]): EngineLineReport {
  const probe = pos.clone();
  const sanPv: string[] = [];
  const uciPv = pvUci.slice(0, PV_PLIES);
  for (const uci of uciPv) {
    const move = parseUci(uci);
    if (!move || !probe.isLegal(move)) break;
    // UCI may name the king's destination (e1g1) or rook (e1h1).
    // Canonicalize on the current board so rook moves are left alone.
    const normalized = normalizeMove(probe, move);
    if (normalized !== move) uciPv[sanPv.length] = makeUci(normalized);
    sanPv.push(makeSanAndPlay(probe, normalized));
  }
  return { eval: ev, sanPv, uciPv: uciPv.slice(0, sanPv.length) };
}
