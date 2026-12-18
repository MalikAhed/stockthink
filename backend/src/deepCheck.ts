/** A second opinion on a single decision. Load only when the user asks. */
import { makeFen } from 'chessops/fen';
import { makeSanAndPlay } from 'chessops/san';
import type { AnnotatedReport, AnnotatedMove } from './analyze';
import { buildMoveReport } from './analysis/report';
import { defenseProbe, optionalDefense } from './analysis/defense';
import { branchPosition, repetitionHistory } from './analysis/draw';
import { reconcileMate } from './analysis/refine';
import { winPercentDrop, type EvalScore } from './analysis/winprob';
import { EnginePool } from './engine/pool';
import { WorkerTransport, type PositionAnalysis, type UciTransport } from './engine/engine';
import { boardAt, legal, legalMoves, mateReplies, type Example } from './lesson';
import { mateDetail } from './compose/evidence';

export interface Reading {
  move: AnnotatedMove;
  defenses: Example[];
  /** Both branches were searched independently at the same budget. */
  tested?: { san: string; score: EvalScore; unstable: boolean };
}

export function tryDefenses(m: AnnotatedMove, search: PositionAnalysis): Example[] {
  const start = boardAt(m.fenAfter);
  const initial = legal(start, m.replyLine?.uciPv[0]);
  if (!initial) return [];
  makeSanAndPlay(start, initial);
  if (start.isEnd() || makeFen(start.toSetup()) !== search.fen) return [];
  const examples: Example[] = [];
  for (const line of search.lines.slice(0, 3)) {
    const pos = boardAt(m.fenAfter);
    const sanPv: string[] = [], uciPv: string[] = [];
    let explanation = '';
    for (const uci of [m.replyLine!.uciPv[0], ...line.pvUci].slice(0, 8)) {
      const move = legal(pos, uci);
      if (!move) break;
      const victim = pos.board.get(move.to);
      const takes = victim && victim.color !== pos.turn;
      const san = makeSanAndPlay(pos, move);
      sanPv.push(san);
      uciPv.push(uci);
      if (pos.isCheckmate()) {
        const finish = sanPv.length === 2 ? `${san} is checkmate.` : `After ${sanPv[1]}, this line ends with ${san}.`;
        explanation = `${finish} ${mateDetail(pos) ?? ''}`.trim();
        break;
      }
      if (sanPv.length === 3) {
        const detail = takes ? ` takes the ${victim.role}` : san.endsWith('+') ? ' gives check' : ' is one continuation';
        explanation = `After ${sanPv[1]}, ${san}${detail}.`;
      }
      if (pos.isEnd()) {
        explanation = pos.isStalemate() ? `${san} leaves a stalemate.` : `After ${san} neither side has mating material.`;
        break;
      }
    }
    if (explanation && sanPv.length >= 2 && !examples.some(e => e.label === sanPv[1]))
      examples.push({ label: sanPv[1], explanation, sanPv, uciPv });
  }
  return examples;
}

/** Never display a recommendation as robust if a separate search from
 * the suggested position reverses the proposed advantage. */
export function unstableChoice(m: AnnotatedMove, score: EvalScore): boolean {
  if (m.wasBest) return false;
  const mateAgainst = score.mate !== undefined && (score.mate > 0) !== (m.color === 'white');
  return (mateAgainst && !m.evalBefore.mate)
    || winPercentDrop(m.color, score, m.evalAfter) < 2 && m.winDrop >= 5
    || winPercentDrop(m.color, m.evalAfter, score) > 5;
}

export async function deepCheck(
  report: AnnotatedReport, ply: number, signal: AbortSignal,
  transport: () => UciTransport = () => new WorkerTransport(`${import.meta.env.BASE_URL}engine/stockfish-18-lite-single.js`),
): Promise<Reading> {
  const original = report.moves[ply - 1];
  const history = repetitionHistory({
    ...report, plies: report.moves, fens: [report.initialFen, ...report.moves.map(m => m.fenAfter)],
  });
  const pool = await EnginePool.create(transport, EnginePool.suggestedSize(), { multiPv: 3, hashMb: 16 }, signal);
  try {
    const [raw, after] = await pool.analyzeAll(
      [original.fenBefore, original.fenAfter], { nodes: 500_000, history }, undefined, signal,
    );
    const before = reconcileMate(original, raw, after);
    const provisional = buildMoveReport(original, before, after);
    const reading: Reading = { move: provisional, defenses: [] };
    if (original.drawReason || original.claimableDraw || !provisional.replyLine) return reading;
    const probe = defenseProbe(original, before, after);
    const alt = boardAt(original.fenBefore);
    const best = legal(alt, provisional.bestUci);
    const response = boardAt(original.fenAfter);
    const reply = legal(response, provisional.replyLine.uciPv[0]);
    if (!best || !reply) return reading;
    alt.play(best);
    response.play(reply);
    const altFen = makeFen(alt.toSetup());
    const defenseFen = makeFen(response.toSetup());
    const proof = mateReplies(provisional);
    const defenses = response.isEnd() ? [] : legalMoves(response);
    const fens = new Set<string>();
    if (probe) fens.add(probe.fen);
    if (!provisional.wasBest && !alt.isEnd()) fens.add(altFen);
    // A verified mate covers all legal answers. A single forced reply
    // already appears on the principal line.
    if (defenses.length > 1 && !proof.length && provisional.winDrop >= 5) fens.add(defenseFen);
    if (!fens.size) return reading;
    const paths = new Map<string, string>();
    const prefix = [report.initialFen, ...report.moves.slice(0, ply - 1).map(m => m.fenAfter)];
    for (const fen of fens) {
      const path = fen === altFen ? [...prefix, fen]
        : [...prefix, fen === defenseFen ? original.fenAfter : altFen, fen];
      paths.set(fen, branchPosition(fen, path).key);
    }
    const results = await optionalDefense(pool.analyzeAll([...fens], { nodes: 500_000, history: paths }, undefined, signal), signal);
    if (!results) return reading;
    const at = (fen: string) => results.find(r => r.fen === fen);
    if (probe) reading.move = buildMoveReport(original, before, after, undefined, false, at(probe.fen));
    const score = at(altFen)?.lines[0]?.eval;
    if (score && provisional.bestSan)
      reading.tested = { san: provisional.bestSan, score, unstable: unstableChoice(provisional, score) };
    const replies = at(defenseFen);
    if (replies && !reading.tested?.unstable) reading.defenses = tryDefenses(reading.move, replies);
    return reading;
  } finally {
    pool.dispose();
  }
}
