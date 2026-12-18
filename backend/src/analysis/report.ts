/** Replays engine lines on the board before classifying and explaining each ply. */
import type { PositionAnalysis } from '../engine/engine';
import type { ParsedGame, Ply } from './pgn';
import {
  type EvalScore,
  moveAccuracy,
  winPercent,
  winPercentDrop,
} from './winprob';
import { Chess } from 'chessops/chess';
import { parseFen } from 'chessops/fen';
import { makeSan } from 'chessops/san';
import { parseUci } from 'chessops/util';
import type { NormalMove } from 'chessops/types';
import { annotateMove } from '../concepts/annotate';
import type { Fact } from '../concepts/facts';
import { classificationScore, classifyMove, type Classification } from './classify';
import { openingBook } from './openings';
import { reconcileMate } from './refine';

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
): MoveReport {
  const pos = Chess.fromSetup(parseFen(ply.fenBefore).unwrap()).unwrap();
  if (ply.fenBefore !== before.fen || (after && ply.fenAfter !== after.fen))
    throw new Error(`Mismatched engine position at move ${ply.moveNumber}`);
  const played = parseUci(ply.uci) as NormalMove | undefined;
  if (!played || !pos.isLegal(played)) throw new Error(`Illegal move: ${ply.uci}`);
  const next = pos.clone();
  next.play(played);

  const lines = before.lines.map(line => sanifyLine(pos, line.eval, line.pvUci));
  const bestUci = lines[0]?.uciPv[0];
  if (!bestUci) throw new Error(`No legal principal variation before ${ply.san}`);
  const evalBefore = lines[0].eval;
  const wasBest = bestUci === ply.uci;
  const reply = after?.lines[0];
  let replyLine: EngineLineReport | undefined;
  let evalAfter: EvalScore;
  if (next.isCheckmate()) {
    // The signed mate-in-one score names the winner. UCI "mate 0" loses that sign.
    evalAfter = { mate: ply.color === 'white' ? 1 : -1 };
  } else if (next.isStalemate() || next.isInsufficientMaterial()) {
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
  const facts = annotateMove(pos, played, {
    evalBefore,
    evalAfter,
    winDrop,
    bestUci,
    lines: legalLines.map(l => ({ eval: l.eval, pvUci: l.uciPv })),
    replyPv: replyLine?.uciPv,
  });
  const m: MoveReport = {
    ...ply,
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
): Generator<MoveReport> {
  const book = openingBook();
  // The same corrected position feeds both adjacent moves and the graph.
  const positions = analyses.slice();
  for (let i = game.plies.length - 1; i >= 0; i--)
    positions[i] = reconcileMate(game.plies[i], positions[i], positions[i + 1]);
  for (const [i, ply] of game.plies.entries())
    yield buildMoveReport(ply, positions[i], positions[i + 1], book, masterBook?.has(i));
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
): Promise<GameReport> {
  signal?.throwIfAborted();
  const moves: MoveReport[] = [];
  let started = performance.now();
  for (const move of reviewPlies(game, analyses)) {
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
  // StockThink's own classification average. It is not a Chess.com rating.
  let scoreSum = 0;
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
    scoreSum += classificationScore[m.classification];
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
    accuracy: scoreMoves ? Math.round((scoreSum / scoreMoves) * 1000) / 10 : 100,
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
    sanPv.push(makeSan(probe, move));
    probe.play(move);
  }
  return { eval: ev, sanPv, uciPv: uciPv.slice(0, sanPv.length) };
}
