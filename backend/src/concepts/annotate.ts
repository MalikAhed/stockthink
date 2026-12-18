/**
 * Stage-2 concept annotator (V2 spec) — the "python step", in TS.
 *
 * Runs the deterministic detectors over the played move, the engine's
 * refutation line (position after the move), and the engine's best move
 * (position before the move) and produces sorted typed facts.
 *
 * No prose here, and no evals leak into facts except as mate distances and
 * the winDrop gates that decide whether "missed/refutation" facts apply.
 */
import { Chess, normalizeMove } from 'chessops/chess';
import { makeSan } from 'chessops/san';
import type { Color, NormalMove, Role, Square } from 'chessops/types';
import { makeSquare, makeUci, opposite, parseUci } from 'chessops/util';
import type { EvalScore } from '../analysis/winprob';
import { winPercent } from '../analysis/winprob';
import { captureSquare, compareBranches, sameCapture } from './contrast';
import { acceptedSacrifice, avoidsMate, checkingRecapture, doubleAttack, exchangeSequence, sacrificeMate } from './continuation';
import { attackersTo, attacks, isInBadSpot, PIECE_VALUES } from './board';
import {
  blocksCheck,
  attackedPieces,
  capturesFreePiece,
  capturesHigherPiece,
  createsFork,
  createsMateThreat,
  defendsHangingPieces,
  hangsPieces,
  isSacrifice,
  isTrade,
  trapsPieces,
  winsTempo,
} from './detectors';
import { between } from 'chessops/attacks';
import type { Fact, MissedIdea, PieceOn, SanMove } from './facts';
import { factPriority, sortFacts } from './facts';
import type { PinFound } from './primitives';
import {
  cheapestLegalCapture,
  effectiveDefenders,
  givesDiscoveredCheck,
  materialDiff,
  pinsCreatedEx,
  pinsHeld,
  seeCapture,
  seeSquare,
} from './primitives';
import { positionalPurposes, positionalRegressions, undevelopedMinors } from './positional';
import { kingAttacks } from 'chessops/attacks';

export interface EngineLineInput {
  /** White-POV eval of this line (from the position BEFORE the move). */
  eval: EvalScore;
  pvUci: string[];
}

export interface AnnotateContext {
  /** White-POV evals around the move. */
  evalBefore: EvalScore;
  evalAfter: EvalScore;
  /** Mover-POV win% lost (0 if the move gained). */
  winDrop: number;
  /** Engine best move from the position before the move. */
  bestUci: string | null;
  /** MultiPV lines from the position before the move (lines[0] = best). */
  lines: EngineLineInput[];
  /** Best-line UCIs from the position AFTER the move (opponent's refutation). */
  replyPv?: string[];
  /** Engine search after best and the same reply, prefixed by those two moves. */
  defenseLine?: EngineLineInput;
}

/** winDrop (mover POV, win%) at which "missed X" / refutation facts apply. */
const MISS_GATE = 10;
/** Top-2 win% gap that makes the best move an "only move". */
const ONLY_MOVE_GAP = 10;
/** Refutation walk depth (plies) and material loss (pawns) that count. */
const REFUTATION_PLIES = 6;
const REFUTATION_LOSS = 2;

const play = (pos: Chess, move: NormalMove): Chess => {
  const b = pos.clone();
  b.play(move);
  return b;
};

const pieceOn = (pos: Chess, sq: Square): PieceOn => ({
  role: pos.board.get(sq)!.role,
  square: makeSquare(sq),
});

const sanMove = (pos: Chess, move: NormalMove): SanMove => ({
  san: makeSan(pos, move),
  uci: makeUci(move),
});

/** Mover-POV mate distance from a white-POV eval, if the MOVER is mating. */
const mateFor = (mover: 'white' | 'black', ev: EvalScore): number | null => {
  if (ev.mate === undefined || ev.mate === 0) return null;
  const moverMate = mover === 'white' ? ev.mate : -ev.mate;
  return moverMate > 0 ? moverMate : null;
};

/** Mover-POV mate distance if the OPPONENT is mating (mover is getting mated). */
const mateAgainst = (mover: 'white' | 'black', ev: EvalScore): number | null =>
  mateFor(opposite(mover), ev);

/** Legal moves by the side to move that give check (GM-6 prophylaxis gate). */
function checkingMoves(pos: Chess): number {
  let n = 0;
  for (const [from, dests] of pos.allDests()) {
    for (const to of dests) {
      const role = pos.board.get(from)?.role;
      const move: NormalMove =
        role === 'pawn' && (to >= 56 || to < 8) ? { from, to, promotion: 'queen' } : { from, to };
      const probe = pos.clone();
      probe.play(move);
      if (probe.isCheck()) n++;
    }
  }
  return n;
}

/** GM-10: does the piece on `sq` attack at least one enemy pawn (a lever)? */
function attacksEnemyPawn(pos: Chess, mover: Color, sq: Square): boolean {
  const p = pos.board.get(sq);
  if (!p) return false;
  for (const t of attacks(p, sq, pos.board.occupied)) {
    const v = pos.board.get(t);
    if (v && v.color !== mover && v.role === 'pawn') return true;
  }
  return false;
}

/** Mover slider (R/B/Q) attacks into the enemy king's zone (king + ring). */
function sliderKingZonePressure(pos: Chess, mover: Color): number {
  const king = pos.board.kingOf(opposite(mover));
  if (king === undefined) return 0;
  const zone = kingAttacks(king).with(king);
  const sliders = pos.board.rook.union(pos.board.bishop).union(pos.board.queen);
  let n = 0;
  for (const from of pos.board[mover].intersect(sliders))
    n += attacks(pos.board.get(from)!, from, pos.board.occupied).intersect(zone).size();
  return n;
}

/** GM-10 confirm-gate: walk the engine's best line (≤6 plies); the mover's
 *  sliders must end up bearing on the enemy king zone harder than before —
 *  the proof that the break actually OPENS lines toward the king. */
function opensLinesTowardKing(before: Chess, mover: Color, pvUci: string[] | undefined): boolean {
  if (!pvUci?.length) return false;
  const end = before.clone();
  for (const uci of pvUci.slice(0, 6)) {
    const m = parseUci(uci);
    if (!m || !('from' in m) || !end.isLegal(m)) break;
    end.play(m);
  }
  return sliderKingZonePressure(end, mover) > sliderKingZonePressure(before, mover);
}

/**
 * A pin is only worth talking about when it bites — a new pin relation alone
 * is geometry, not a reason. Confirmed when either the board proves it
 * (capturing the pinned piece wins material right now, or it is attacked more
 * than effectively defended), the engine's own continuation shows the mover
 * exploiting it within their next two moves (taking the pinned piece, piling
 * another attacker on it, or winning something it was defending — the
 * confirming move is returned so prose can cite it), or it is a quiet
 * absolute pin of a real piece by a pinner the opponent cannot win.
 *
 * `pv` is a line from `after` (opponent to move first), so the mover's
 * follow-ups sit at odd indices. If the opponent's reply dissolves the pin,
 * the walk stops — a pin the engine immediately lets go of proved nothing.
 */
function pinSignificance(
  after: Chess,
  mover: 'white' | 'black',
  pin: PinFound,
  pv: string[] | undefined,
): { keep: boolean; exploit?: SanMove } {
  // capturing the pinned piece wins material right now (legal-move SEE,
  // so the pin itself is what disarms the defenders)
  const ghost = after.clone();
  ghost.turn = mover;
  ghost.epSquare = undefined;
  if (seeSquare(ghost, pin.pinned) > 0) return { keep: true };

  // under real pressure: attacked more times than effectively defended
  const attackerCount = attackersTo(after.board, pin.pinned, mover, after.board.occupied).size();
  if (attackerCount > effectiveDefenders(after.board, pin.pinned).length) return { keep: true };

  // engine intent: does the continuation use the pin?
  const probe = after.clone();
  for (let i = 0; i < Math.min(pv?.length ?? 0, 4); i++) {
    const m = parseUci(pv![i]) as NormalMove | undefined;
    if (!m || !probe.isLegal(m)) break;
    if (probe.turn !== mover) {
      probe.play(m);
      // the opponent may break the pin (move it, block, take the pinner)
      const held = pinsHeld(probe.board, mover).some(
        p => p.pinned === pin.pinned && p.against === pin.against,
      );
      if (!held) break;
      continue;
    }
    const victim = probe.board.get(m.to);
    const paralysisCapture =
      victim !== undefined &&
      victim.color !== mover &&
      attackersTo(probe.board, m.to, opposite(mover), probe.board.occupied).has(pin.pinned);
    if (m.to === pin.pinned || m.to === pin.against || paralysisCapture)
      return { keep: true, exploit: sanMove(probe, m) };
    const exploitSan = sanMove(probe, m);
    probe.play(m);
    // piling on: the moved piece now adds an attacker to the pinned square
    if (attackersTo(probe.board, pin.pinned, mover, probe.board.occupied).has(m.to))
      return { keep: true, exploit: exploitSan };
  }

  // a quiet absolute pin still restrains, but only of a real piece and only
  // when the opponent cannot simply win the pinning piece
  if (
    pin.absolute &&
    after.board.get(pin.pinned)!.role !== 'pawn' &&
    seeSquare(after, pin.pinner) === 0
  )
    return { keep: true };

  return { keep: false };
}

/**
 * "They cannot all be saved" is checked against the engine's best defense:
 * after the opponent's PV reply, the fork stands if a non-king target is
 * still winnable on the spot (legal-move SEE), or the PV itself harvests one
 * next move. Capturing the forker also confirms it — the forker was safe, so
 * best play choosing to take it means material is conceded either way.
 * With no PV to check against, the geometric fork is taken at face value.
 */
function forkConfirmed(
  after: Chess,
  mover: 'white' | 'black',
  forker: Square,
  targets: Square[],
  pv: string[] | undefined,
): boolean {
  if (!pv?.length) return true;
  const reply = parseUci(pv[0]) as NormalMove | undefined;
  if (!reply || !after.isLegal(reply)) return false;
  if (reply.to === forker) return true;
  const probe = play(after, reply);
  const next = pv[1] ? (parseUci(pv[1]) as NormalMove | undefined) : undefined;
  if (next && probe.isLegal(next) && targets.includes(next.to)) {
    const victim = probe.board.get(next.to);
    if (victim && victim.color !== mover) return true;
  }
  for (const t of targets) {
    const p = probe.board.get(t);
    if (!p || p.color === mover || p.role === 'king') continue;
    if (seeSquare(probe, t) > 0) return true;
  }
  return false;
}

/**
 * A tempo claim needs the engine's defense to actually react — move the
 * attacked piece, capture or block the attacker, or reinforce the target.
 * An "attack" best play simply ignores, winning nothing, was never forcing.
 */
function tempoConfirmed(
  after: Chess,
  mover: 'white' | 'black',
  attacker: Square,
  target: Square,
  pv: string[] | undefined,
): boolean {
  if (!pv?.length) return true;
  const reply = parseUci(pv[0]) as NormalMove | undefined;
  if (!reply || !after.isLegal(reply)) return false;
  if (reply.from === target || reply.to === attacker) return true;
  if (between(attacker, target).has(reply.to)) return true;
  const probe = play(after, reply);
  const t = probe.board.get(target);
  if (!t || t.color === mover) return false;
  const defBefore = attackersTo(after.board, target, opposite(mover), after.board.occupied).size();
  const defAfter = attackersTo(probe.board, target, opposite(mover), probe.board.occupied).size();
  if (defAfter > defBefore) return true; // they spent the move reinforcing it
  return seeSquare(probe, target) > 0; // ignored a real threat — it just wins
}

/**
 * Quiet-move reason finder: when a decent move produced no concrete fact of
 * its own, look one move deeper into the engine's line — the opponent's best
 * reply, then the mover's follow-up — and if that follow-up carries a strong
 * idea (mate threat / winning a piece / fork / significant pin) that was NOT
 * already available before the move, the two moves are explained as one plan.
 */
function preparedIdea(before: Chess, move: NormalMove, pv?: string[]): Fact | null {
  const mover = before.turn;
  if (!pv || pv.length < 2) return null;
  const after = play(before, move);
  const reply = parseUci(pv[0]) as NormalMove | undefined;
  if (!reply || !after.isLegal(reply)) return null;
  const probe = play(after, reply);
  const follow = parseUci(pv[1]) as NormalMove | undefined;
  if (!follow || !probe.isLegal(follow) || probe.turn !== mover) return null;
  if (follow.to === reply.to) return null; // a recapture is not a plan
  const san = sanMove(probe, follow);
  const afterFollow = play(probe, follow);
  const availableBefore = (test: (pos: Chess, m: NormalMove) => boolean): boolean =>
    before.isLegal(follow) && test(before, follow);

  if (createsMateThreat(probe, follow) && !availableBefore((p, m) => createsMateThreat(p, m) !== null))
    return { kind: 'prepares', move: san, idea: { what: 'mate_threat' } };

  const victim = probe.board.get(follow.to);
  if (
    victim &&
    victim.color !== mover &&
    victim.role !== 'pawn' &&
    capturesFreePiece(probe, follow) &&
    seeSquare(before, follow.to) === 0 // was not simply winnable already
  )
    return {
      kind: 'prepares',
      move: san,
      idea: { what: 'wins_piece', piece: { role: victim.role, square: makeSquare(follow.to) } },
    };

  const forks = createsFork(probe, follow);
  if (forks.length && !availableBefore((p, m) => createsFork(p, m).length > 0))
    return {
      kind: 'prepares',
      move: san,
      idea: { what: 'fork', targets: forks.map(sq => pieceOn(afterFollow, sq)) },
    };

  const pins = pinsCreatedEx(probe, follow).filter(
    p => pinSignificance(afterFollow, mover, p, pv.slice(2)).keep,
  );
  if (pins.length && !availableBefore((p, m) => pinsCreatedEx(p, m).length > 0))
    return { kind: 'prepares', move: san, idea: { what: 'pin', piece: pieceOn(afterFollow, pins[0].pinned) } };

  return null;
}

export function annotateMove(before: Chess, move: NormalMove, ctx: AnnotateContext): Fact[] {
  const mover = before.turn;
  const after = play(before, move);
  const facts: Fact[] = [];
  const movedRole = before.board.get(move.from)!.role;
  const playedUci = makeUci(move);

  /* ---- terminal ------------------------------------------------------- */
  if (after.isCheckmate()) return [{ kind: 'delivers_mate' }];
  if (after.isStalemate()) return [{ kind: 'gives_stalemate' }];

  /* ---- context -------------------------------------------------------- */
  let legalMoves = 0;
  for (const [from, dests] of before.allDests()) {
    legalMoves += dests.size();
    if (before.board.pawn.has(from)) {
      for (const to of dests) if (to < 8 || to >= 56) legalMoves += 3;
    }
    if (legalMoves > 1) break;
  }
  if (legalMoves === 1) return [{ kind: 'forced' }];
  if (after.isInsufficientMaterial()) return [{ kind: 'draws_material' }];

  if (ctx.lines.length >= 2 && ctx.bestUci === playedUci && ctx.lines[0].pvUci[0] === playedUci) {
    const sign = mover === 'white' ? 1 : -1;
    const selected = makeUci(normalizeMove(before, move));
    let runnerUp: number | undefined;
    // Lines may be unsorted or repeat the same move (including the two
    // encodings of castling). Only compare independent legal choices.
    for (const line of ctx.lines.slice(1)) {
      const alternative = line.pvUci[0] && parseUci(line.pvUci[0]);
      if (!alternative || !before.isLegal(alternative) ||
          makeUci(normalizeMove(before, alternative)) === selected) continue;
      const score = sign * winPercent(line.eval);
      runnerUp = runnerUp === undefined ? score : Math.max(runnerUp, score);
    }
    if (runnerUp !== undefined && sign * winPercent(ctx.lines[0].eval) - runnerUp >= ONLY_MOVE_GAP)
      facts.push({ kind: 'only_move' });
  }

  // GM-1 (Think Like a Super-GM §4.1): the move was on the engine's own
  // shortlist — PV2's first move — and the drop stayed below mistake size.
  // Candidate framing instead of generic praise/criticism.
  if (
    ctx.lines.length >= 2 &&
    ctx.bestUci !== null &&
    ctx.bestUci !== playedUci &&
    ctx.lines[1].pvUci[0] === playedUci &&
    ctx.winDrop < 10
  ) {
    const bestMove = parseUci(ctx.bestUci) as NormalMove | undefined;
    if (bestMove && before.isLegal(bestMove))
      facts.push({ kind: 'second_candidate', best: sanMove(before, bestMove) });
  }

  /* ---- what the played move achieves ----------------------------------- */
  const target = before.board.get(move.to);
  const victim = target && target.color !== mover ? target : undefined;
  const parsedReply = ctx.replyPv?.[0] ? parseUci(ctx.replyPv[0]) : undefined;
  const replyMove = parsedReply && 'from' in parsedReply && after.isLegal(parsedReply)
    ? parsedReply : undefined;
  const taken = captureSquare(before, move);
  if (taken !== undefined && taken !== move.to)
    facts.push({ kind: 'en_passant', move: sanMove(before, move), victim: pieceOn(before, taken), forOpponent: false });
  if (victim && ctx.winDrop < 5 && ctx.replyPv) {
    const series = exchangeSequence(before, [playedUci, ...ctx.replyPv], false);
    if (series) facts.push(series);
  }
  if (victim && capturesFreePiece(before, move) &&
      (!replyMove || captureSquare(after, replyMove) === undefined))
    facts.push({ kind: 'wins_free_piece', victim: { role: victim.role, square: makeSquare(move.to) } });
  else if (victim && capturesHigherPiece(before, move))
    facts.push({
      kind: 'captures_higher',
      victim: { role: victim.role, square: makeSquare(move.to) },
      attacker: movedRole,
    });

  const forkTargets = createsFork(before, move);
  if (forkTargets.length && forkConfirmed(after, mover, move.to, forkTargets, ctx.replyPv))
    facts.push({
      kind: 'creates_fork',
      forker: pieceOn(after, move.to),
      targets: forkTargets.map(sq => pieceOn(after, sq)),
    });

  for (const pin of pinsCreatedEx(before, move)) {
    const sig = pinSignificance(after, mover, pin, ctx.replyPv);
    if (!sig.keep) continue;
    facts.push({
      kind: 'creates_pin',
      pinned: pieceOn(after, pin.pinned),
      against: pieceOn(after, pin.against),
      exploit: sig.exploit,
    });
  }

  if (givesDiscoveredCheck(before, move)) facts.push({ kind: 'discovered_check' });

  for (const sq of trapsPieces(before, move))
    facts.push({ kind: 'traps_piece', piece: pieceOn(after, sq) });

  const mateMove = createsMateThreat(before, move);
  if (mateMove) {
    // render the threat SAN on the after-position with the turn handed back
    const ghost = after.clone();
    ghost.turn = mover;
    ghost.epSquare = undefined;
    facts.push({ kind: 'mate_threat', mateMove: sanMove(ghost, mateMove) });
  }

  if (blocksCheck(before, move)) facts.push({ kind: 'blocks_check' });
  if (isTrade(before, move)) facts.push({ kind: 'trade', piece: movedRole });
  if (ctx.winDrop < 5 && isSacrifice(before, move) && acceptedSacrifice(before, after, move, ctx.replyPv)) {
    facts.push({ kind: 'sacrifice', piece: movedRole });
    const payoff = sacrificeMate(after, move, movedRole, ctx.replyPv);
    if (payoff) facts.push(payoff);
  } else if (ctx.winDrop < 5 && replyMove && replyMove.to !== move.to) {
    const check = checkingRecapture(before, after, move, movedRole);
    if (check) facts.push(check);
  }
  if (!forkTargets.length) {
    const targets = doubleAttack(after, move);
    if (targets.length > 1)
      facts.push({ kind: 'double_attack', attacker: pieceOn(after, move.to), targets });
  }

  const tempoTarget = winsTempo(before, move);
  if (tempoTarget !== null && tempoConfirmed(after, mover, move.to, tempoTarget, ctx.replyPv))
    facts.push({ kind: 'wins_tempo', target: pieceOn(after, tempoTarget) });

  const defended = defendsHangingPieces(before, move);
  if (defended.length) facts.push({ kind: 'defends_piece', piece: pieceOn(after, defended[0]) });

  for (const f of positionalPurposes(before, move)) facts.push({ kind: 'positional', fact: f });
  for (const f of positionalRegressions(before, move)) facts.push({ kind: 'regression', fact: f });

  /* ---- what the played move concedes ------------------------------------ */
  const newMateAgainst = mateAgainst(mover, ctx.evalAfter);
  if (newMateAgainst !== null && mateAgainst(mover, ctx.evalBefore) === null)
    facts.push({
      kind: 'allows_mate',
      mateIn: newMateAgainst,
      firstMove: replyMove && after.isLegal(replyMove) ? sanMove(after, replyMove) : null,
    });

  // Do not revive a misleading "hang" through the older single-board
  // detectors when the better move concedes the exact same exchange.
  const candidate = ctx.winDrop >= 5 && ctx.bestUci && ctx.bestUci !== playedUci
    ? parseUci(ctx.bestUci) : undefined;
  const shared = replyMove && candidate && 'from' in candidate && before.isLegal(candidate) &&
    sameCapture(after, play(before, candidate), replyMove);
  const pickedUp = materialDiff(after.board, mover) - materialDiff(before.board, mover);
  if (!shared && ctx.winDrop >= 5 && replyMove && ctx.replyPv) {
    const square = captureSquare(after, replyMove);
    if (square !== undefined && square !== replyMove.to)
      facts.push({ kind: 'en_passant', move: sanMove(after, replyMove), victim: pieceOn(after, square), forOpponent: true });
    if (square !== undefined && !pickedUp) {
      const series = exchangeSequence(after, ctx.replyPv, true);
      if (series) facts.push(series);
    }
  }
  const hung = hangsPieces(before, move);
  for (const sq of hung) {
    const capMove =
      replyMove && replyMove.to === sq && after.isLegal(replyMove)
        ? replyMove
        : cheapestLegalCapture(after, sq);
    if (!capMove || (shared && replyMove?.to === sq) || seeCapture(after, capMove) <= pickedUp) continue;
    facts.push({ kind: 'hangs_piece', piece: pieceOn(after, sq), capture: sanMove(after, capMove) });
  }

  // ignored threat: the engine reply captures a mover piece that was ALREADY
  // loose before the move (hangsPieces excludes those by design) — the deeper
  // story is "you were under attack and did nothing about it"
  if (ctx.winDrop >= 5 && replyMove && after.isLegal(replyMove)) {
    const sq = replyMove.to;
    const victim = after.board.get(sq);
    if (
      victim &&
      victim.color === mover &&
      victim.role !== 'king' &&
      sq !== move.to &&
      !shared && !hung.includes(sq) &&
      isInBadSpot(before.board, sq) &&
      seeCapture(after, replyMove) > pickedUp
    )
      facts.push({ kind: 'ignores_threat', piece: pieceOn(after, sq), capture: sanMove(after, replyMove) });
  }

  if (ctx.winDrop >= 5 && replyMove && after.isLegal(replyMove)) {
    const replyForks = createsFork(after, replyMove);
    if (!replyForks.length) {
      const targets = doubleAttack(play(after, replyMove), replyMove);
      if (targets.length > 1)
        facts.push({ kind: 'allows_double_attack', reply: sanMove(after, replyMove), targets });
    }
    if (replyForks.length) {
      const afterReply = play(after, replyMove);
      // confirmed against the mover's own best defense in the same line
      if (forkConfirmed(afterReply, opposite(mover), replyMove.to, replyForks, ctx.replyPv?.slice(1)))
        facts.push({
          kind: 'allows_fork',
          forkMove: sanMove(after, replyMove),
          targets: replyForks.map(sq => pieceOn(afterReply, sq)),
        });
    }
  }

  // GM-7 (book §4.3, Adams' 1.Ne5?!): a move can fail by what it STOPS doing.
  // The engine's punishing reply lands on an empty square that ONLY the moved
  // piece used to cover from its old post — it walked away from its job.
  if (ctx.winDrop >= MISS_GATE && replyMove && after.isLegal(replyMove) && movedRole !== 'pawn') {
    const t = replyMove.to;
    const movedBefore = before.board.get(move.from);
    if (
      movedBefore &&
      t !== move.to &&
      !before.board.get(t) && // infiltration, not a capture story
      attacks(movedBefore, move.from, before.board.occupied).has(t) &&
      attackersTo(before.board, t, mover, before.board.occupied).without(move.from).isEmpty() &&
      attackersTo(after.board, t, mover, after.board.occupied).isEmpty()
    )
      facts.push({
        kind: 'abandons_square',
        role: movedBefore.role,
        from: makeSquare(move.from),
        square: makeSquare(t),
        reply: sanMove(after, replyMove),
      });
  }

  /* ---- quiet good move: explain it together with the engine's plan ------ */
  if (ctx.winDrop < 5 && !facts.some(f => factPriority(f) < 20)) {
    const prep = preparedIdea(before, move, ctx.replyPv ?? ctx.lines.find(l => l.pvUci[0] === playedUci)?.pvUci.slice(1));
    if (prep) facts.push(prep);
  }

  // generic refutation walk — only when nothing concrete explained the drop
  const hasConcreteBad = facts.some(
    f => f.kind === 'hangs_piece' || f.kind === 'allows_mate' || f.kind === 'allows_fork',
  );
  if (!shared && !hasConcreteBad && ctx.winDrop >= MISS_GATE && ctx.replyPv?.length) {
    const ref = refutationWalk(before, after, ctx.replyPv, mover);
    if (ref) facts.push(ref);
  }

  // U2 — symmetric why-bad: the move walked a piece/pawn onto an EMPTY square and
  // the engine's best reply captures it right there. Name the punishing reply
  // (no material claim — the cost can be positional, e.g. 9...b5? 10.Nxb5!).
  // Last resort: only when no concrete material story already led.
  if (
    !hasConcreteBad &&
    !facts.some(f => f.kind === 'refutation') &&
    ctx.winDrop >= 5 &&
    replyMove &&
    after.isLegal(replyMove) &&
    replyMove.to === move.to &&
    !before.board.get(move.to)
  ) {
    const taken = after.board.get(move.to);
    if (taken && taken.color === mover && taken.role !== 'king')
      facts.push({ kind: 'invites_capture', reply: sanMove(after, replyMove), piece: pieceOn(after, move.to) });
  }

  /* ---- what the best move would have done ------------------------------- */
  // gentle "better way" ideas from winDrop>=5 (inaccuracies); accusatory
  // missed-tactic facts keep the stricter MISS_GATE
  if (ctx.winDrop >= 5 && ctx.bestUci && ctx.bestUci !== playedUci) {
    const best = parseUci(ctx.bestUci) as NormalMove | undefined;
    if (best && before.isLegal(best)) {
      const bestSan = sanMove(before, best);
      const contrast = compareBranches(before, move, best, ctx);
      if (contrast) facts.push(contrast);
      const missedMate = mateFor(mover, ctx.lines[0]?.eval ?? ctx.evalBefore);
      if (ctx.winDrop >= MISS_GATE && missedMate !== null)
        facts.push({ kind: 'missed_mate', mateIn: missedMate, move: bestSan });

      const bestTarget = before.board.get(best.to);
      const bestVictim = bestTarget && bestTarget.color !== mover ? bestTarget : undefined;
      const afterBest = play(before, best);
      const bestReply = ctx.lines[0]?.pvUci[1];
      const counter = bestReply && parseUci(bestReply);
      const givesBack = counter && 'from' in counter && afterBest.isLegal(counter) &&
        captureSquare(afterBest, counter) !== undefined;
      if (ctx.winDrop >= MISS_GATE && bestVictim && !givesBack && capturesFreePiece(before, best))
        facts.push({
          kind: 'missed_free_piece',
          move: bestSan,
          victim: { role: bestVictim.role, square: makeSquare(best.to) },
        });

      if (replyMove && newMateAgainst === 1 && missedMate === null) {
        const prevention = avoidsMate(before, after, best, replyMove);
        if (prevention) facts.push(prevention);
      }
      const missedForks = createsFork(before, best);
      if (
        ctx.winDrop >= MISS_GATE &&
        missedForks.length &&
        forkConfirmed(afterBest, mover, best.to, missedForks, ctx.lines[0]?.pvUci.slice(1))
      )
        facts.push({
          kind: 'missed_fork',
          move: bestSan,
          targets: missedForks.map(sq => pieceOn(afterBest, sq)),
        });

      // same significance bar as creates_pin — the best line's continuation
      // (pvUci[0] is the best move itself) confirms the missed pin mattered
      const missedPins = pinsCreatedEx(before, best).filter(
        p => pinSignificance(afterBest, mover, p, ctx.lines[0]?.pvUci.slice(1)).keep,
      );
      if (ctx.winDrop >= MISS_GATE && missedPins.length)
        facts.push({
          kind: 'missed_pin', move: bestSan,
          pinned: pieceOn(afterBest, missedPins[0].pinned),
          against: pieceOn(afterBest, missedPins[0].against),
        });

      const missedTraps = trapsPieces(before, best);
      if (ctx.winDrop >= MISS_GATE && missedTraps.length)
        facts.push({ kind: 'missed_trap', move: bestSan, piece: pieceOn(afterBest, missedTraps[0]) });

      if (
        ctx.winDrop >= MISS_GATE &&
        missedMate === null &&
        !missedForks.length &&
        !bestVictim &&
        createsMateThreat(before, best)
      )
        facts.push({ kind: 'missed_mate_threat', move: bestSan });

      // no tactical miss found: explain the quiet best move by its own purpose
      // so the suggestion always carries a WHY (never a bare "was better")
      const MISSED: Fact['kind'][] = [
        'missed_mate', 'missed_free_piece', 'missed_fork',
        'missed_pin', 'missed_trap', 'missed_mate_threat',
      ];
      if (!facts.some(f => MISSED.includes(f.kind))) {
        const ideas: MissedIdea[] = [];
        const movedRoleBest = before.board.get(best.from)!.role;
        // a sound non-free capture: the point was the exchange itself
        if (bestVictim && isTrade(before, best))
          ideas.push({ what: 'trades', victim: { role: bestVictim.role, square: makeSquare(best.to) } });
        if (isInBadSpot(before.board, best.from) && seeSquare(afterBest, best.to) === 0)
          ideas.push({ what: 'escapes', role: movedRoleBest });
        const saved = defendsHangingPieces(before, best);
        if (saved.length) ideas.push({ what: 'defends', piece: pieceOn(afterBest, saved[0]) });
        const tempo = winsTempo(before, best);
        if (tempo !== null && tempoConfirmed(afterBest, mover, best.to, tempo, ctx.lines[0]?.pvUci.slice(1)))
          ideas.push({ what: 'wins_tempo', target: pieceOn(afterBest, tempo) });
        // GM-9 (book §4.5): the strongest answer to a threat is sometimes a
        // bigger threat — the best move leaves the attacked piece alone and
        // wins time elsewhere; lead the explanation with that lesson.
        if (ideas.some(i => i.what === 'wins_tempo')) {
          const threatened = attackedPieces(before, mover).find(
            t => t !== best.from && isInBadSpot(before.board, t) && !saved.includes(t),
          );
          if (threatened !== undefined)
            ideas.unshift({ what: 'counterattack', threatened: pieceOn(before, threatened) });
        }
        // GM-6 (book §4.3, Carlsen-Nakamura Kh2): a quiet king move that
        // strips EVERY opponent check while standing better — prophylaxis,
        // "putting the ball in the opponent's court"
        const beforePovPct =
          mover === 'white' ? winPercent(ctx.evalBefore) : 100 - winPercent(ctx.evalBefore);
        if (
          movedRoleBest === 'king' &&
          !bestVictim &&
          Math.abs((best.from & 7) - (best.to & 7)) <= 1 && // not castling
          !afterBest.isCheck() &&
          beforePovPct >= 55 &&
          checkingMoves(after) > 0 &&
          checkingMoves(afterBest) === 0
        )
          ideas.push({ what: 'removes_checks' });
        // GM-10 (book §4.6, Puzzle 34 bayonet): with a clear development
        // lead, the move to find is often a pawn BREAK toward the enemy
        // king — a quiet continuation lets the moment pass. The engine's
        // own line must confirm the lines actually open (slider pressure
        // on the king zone rises by the end of the PV walk).
        if (
          movedRoleBest === 'pawn' &&
          !bestVictim &&
          !best.promotion &&
          !afterBest.isCheck() &&
          attacksEnemyPawn(afterBest, mover, best.to) &&
          undevelopedMinors(before.board, opposite(mover)) >=
            undevelopedMinors(before.board, mover) + 2 &&
          opensLinesTowardKing(before, mover, ctx.lines[0]?.pvUci)
        )
          ideas.push({ what: 'open_lines' });
        for (const f of positionalPurposes(before, best))
          ideas.push({ what: 'positional', fact: f });
        // still nothing? the point may be the follow-up one move deeper in
        // the best line (same machinery as the played-move 'prepares' fact)
        if (!ideas.length) {
          const prep = preparedIdea(before, best, ctx.lines[0]?.pvUci.slice(1));
          if (prep && prep.kind === 'prepares')
            ideas.push({ what: 'prepares', move: prep.move, idea: prep.idea });
        }
        // last resort: the best line simply wins material by force (the same
        // walk used for refutations, mirrored onto the opponent)
        if (!ideas.length) {
          const pv = ctx.lines[0]?.pvUci;
          if (pv && pv.length > 1) {
            const gain = refutationWalk(before, afterBest, pv.slice(1), opposite(mover));
            if (gain && gain.kind === 'refutation')
              ideas.push({ what: 'wins_material', role: gain.lossRole });
          }
        }
        // a capture the static SEE couldn't bless: the engine vouches for it,
        // so at least say WHAT it takes (covers recaptures — C1/C8)
        if (!ideas.length && bestVictim)
          ideas.push({ what: 'captures', victim: { role: bestVictim.role, square: makeSquare(best.to) } });
        if (ideas.length)
          facts.push({ kind: 'missed_idea', move: bestSan, ideas: ideas.slice(0, 2) });
      }

      // GM-2 (Think Like a Super-GM §4.1): a QUIET tactical move — no capture,
      // no check, no promotion — is the hardest kind to spot. Soften the
      // verdict when the engine shows the miss was exactly that.
      const TACTICAL_MISS: Fact['kind'][] = [
        'missed_mate', 'missed_free_piece', 'missed_fork',
        'missed_pin', 'missed_trap', 'missed_mate_threat',
      ];
      const bestIsPawnCapture =
        before.board.get(best.from)!.role === 'pawn' && (best.from & 7) !== (best.to & 7);
      // GM-8 (book §4.5, Storey-Crouch 1.Bd1!): a RETREAT toward the back
      // rank is just as notoriously hard to spot as a quiet move.
      const bestRank = best.to >> 3;
      const fromRank = best.from >> 3;
      const isRetreat =
        mover === 'white' ? bestRank < fromRank : bestRank > fromRank;
      if (
        ctx.winDrop >= MISS_GATE &&
        !bestVictim &&
        !bestIsPawnCapture &&
        best.promotion === undefined &&
        !play(before, best).isCheck() &&
        facts.some(f => TACTICAL_MISS.includes(f.kind))
      )
      {
        // GM-12 (book §4.6, Puzzle 34 "bayonet attack"): a non-capturing pawn
        // advance is the hardest miss of all — Adams notes novices "will not
        // suspect that a pawn move can have such strength". A pawn never
        // retreats, so it short-circuits the retreat/quiet split.
        const bestRole = before.board.get(best.from)!.role;
        const reason =
          bestRole === 'pawn'
            ? 'pawn_break'
            : isRetreat && bestRole !== 'king'
              ? 'retreat'
              : 'quiet';
        facts.push({ kind: 'hard_to_find', move: bestSan, reason });
      }
    }
  }

  // GM-2 praise side (book §4.1): the player FOUND a quiet move carrying a
  // real tactical point — the kind club players find only ~40% of the time.
  if (ctx.bestUci === playedUci && ctx.winDrop <= 2) {
    const TACTICAL_POINT: Fact['kind'][] = ['creates_fork', 'creates_pin', 'traps_piece', 'mate_threat'];
    const victim = before.board.get(move.to);
    const isPawnCapture = movedRole === 'pawn' && (move.from & 7) !== (move.to & 7);
    if (
      !victim &&
      !isPawnCapture &&
      move.promotion === undefined &&
      !after.isCheck() &&
      facts.some(f => TACTICAL_POINT.includes(f.kind))
    )
      facts.push({ kind: 'quiet_strength' });
  }

  return sortFacts(facts);
}

/**
 * Count the *whole* exchange, including what the played move captured.
 * Stop at the final supplied position, never at the first temporary deficit.
 * When a capture ends the sample, discard gains a legal recapture can erase.
 */
function refutationWalk(
  before: Chess,
  after: Chess,
  replyPv: string[],
  mover: Color,
): Fact | null {
  const startDiff = materialDiff(before.board, mover);
  const probe = after.clone();
  const moves: SanMove[] = [];
  let lossRole: Role | null = null;
  let lastCapture: Square | undefined;
  for (const uci of replyPv.slice(0, REFUTATION_PLIES)) {
    const m = parseUci(uci);
    if (!m || !('from' in m) || !probe.isLegal(m) || probe.isEnd()) return null;
    // On en passant the victim is behind the destination. A later
    // recapture, if any, still targets the capturing pawn on m.to.
    const victim = m.to === probe.epSquare && probe.board.get(m.from)?.role === 'pawn'
      ? probe.board.get(m.to + (probe.turn === 'white' ? -8 : 8))
      : probe.board.get(m.to);
    lastCapture = victim && victim.color !== probe.turn ? m.to : undefined;
    if (victim && probe.turn !== mover && victim.color === mover) lossRole = victim.role;
    moves.push(sanMove(probe, m));
    probe.play(m);
  }
  if (!moves.length || probe.isEnd()) return null;
  const recapture = lastCapture !== undefined && probe.turn === mover ? seeSquare(probe, lastCapture) : 0;
  const loss = startDiff - materialDiff(probe.board, mover) - recapture;
  if (loss < REFUTATION_LOSS) return null;
  // A rook for a bishop is a two-point gain, never a free rook.
  if (lossRole && PIECE_VALUES[lossRole] > loss) lossRole = null;
  return { kind: 'refutation', moves, lossRole };
}
