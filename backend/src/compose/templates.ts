/**
 * Stage-4 sentence renderers (Mode A). One renderer per fact kind; slots are
 * filled ONLY from the fact (rule R4). No win%, no centipawns, no eval words
 * tied to numbers (R1); at most the first move or two of any line, always
 * with its purpose stated (R2).
 */
import type { Contrast } from '../concepts/contrast';
import type { Fact, MissedIdea, PieceOn } from '../concepts/facts';
import type { PositionalFact, RegressionFact } from '../concepts/positional';

const FILES = 'abcdefgh';

const NUM_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven'];
const inWords = (n: number): string => NUM_WORDS[n] ?? String(n);

const pieceAt = (p: PieceOn): string => `${p.role} on ${p.square}`;

const listTargets = (targets: PieceOn[]): string => {
  const names = targets.map(t => (t.role === 'king' ? 'the king' : `the ${pieceAt(t)}`));
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
};

function renderPositional(f: PositionalFact): string {
  switch (f.kind) {
    case 'castles':
      return f.side === 'king'
        ? 'Castling moves the king off the central files and puts the rook on the f-file.'
        : 'Castling long moves the king off the central files and puts the rook on the d-file.';
    case 'passed_pawn':
      return `The pawn on ${f.square} is now passed. No enemy pawn lies ahead on its file or either neighboring file.`;
    case 'simplifies_ahead':
      return 'This trades pieces while ahead in material.';
    case 'releases_pin':
      return `This frees the ${f.role} on ${f.square} from the pin.`;
    case 'rook_open_file':
      return `The rook takes the open ${FILES[f.file]}-file, where no pawn blocks it.`;
    case 'rook_seventh':
      return `The rook lands on the seventh rank at ${f.square}, attacking from behind.`;
    case 'knight_outpost':
      return `The knight settles on ${f.square}, where no enemy pawn on an adjacent file can advance to attack it.`;
    case 'file_battery':
      return f.partnerRole === 'rook'
        ? `Heavy pieces double on the ${FILES[f.file]}-file, stacking pressure.`
        : `A queen-and-rook battery forms on the ${FILES[f.file]}-file.`;
    case 'fianchetto':
      return `The bishop takes the long diagonal from ${f.square}.`;
    case 'develops':
      return `This develops the ${f.role} to ${f.square}.`;
    case 'improves_shield':
      return 'This shores up the pawn cover in front of the king.';
    case 'center_gain':
      return 'This strengthens the grip on the center.';
    case 'mobility_gain':
      return `The ${f.role} gains real scope from its new square.`;
  }
}

/** Verb phrase for what the missed best move WOULD have done. */
function ideaClause(i: MissedIdea): string {
  switch (i.what) {
    case 'defends':
      return `defended the ${pieceAt(i.piece)}`;
    case 'trades':
      return `traded off the ${pieceAt(i.victim)}`;
    case 'wins_material':
      return i.role ? `won the ${i.role} in this line` : `won material in this line`;
    case 'captures':
      return `taken the ${pieceAt(i.victim)}`;
    case 'removes_checks':
      return 'left the opponent without a check';
    case 'counterattack':
      return `answered the threat to the ${pieceAt(i.threatened)} with a bigger one`;
    case 'open_lines':
      return 'struck at once, tearing open lines toward the king before the defender could untangle';
    case 'prepares':
      switch (i.idea.what) {
        case 'mate_threat':
          return `set up ${i.move.san} next, threatening checkmate`;
        case 'wins_piece':
          return `prepared ${i.move.san}, winning the ${pieceAt(i.idea.piece)}`;
        case 'fork':
          return `prepared ${i.move.san}, forking ${listTargets(i.idea.targets)}`;
        case 'pin':
          return `prepared ${i.move.san}, pinning the ${pieceAt(i.idea.piece)}`;
      }
    case 'escapes':
      return `stepped the ${i.role} out of danger`;
    case 'wins_tempo':
      return `gained time by attacking the ${pieceAt(i.target)}`;
    case 'positional':
      return positionalIdea(i.fact);
  }
}

function positionalIdea(f: PositionalFact): string {
  switch (f.kind) {
    case 'castles':
      return 'moved the king off the central files and activated the rook';
    case 'passed_pawn':
      return `created a passed pawn on ${f.square}`;
    case 'simplifies_ahead':
      return 'traded down while ahead in material';
    case 'releases_pin':
      return `freed the ${f.role} from the pin`;
    case 'rook_open_file':
      return `taken the open ${FILES[f.file]}-file`;
    case 'rook_seventh':
      return 'planted the rook on the seventh rank';
    case 'knight_outpost':
      return `settled the knight on the ${f.square} outpost`;
    case 'file_battery':
      return `doubled the heavy pieces on the ${FILES[f.file]}-file`;
    case 'fianchetto':
      return 'put the bishop on the long diagonal';
    case 'develops':
      return `developed the ${f.role}`;
    case 'improves_shield':
      return "shored up the king's pawn cover";
    case 'center_gain':
      return 'strengthened the grip on the center';
    case 'mobility_gain':
      return `given the ${f.role} more scope`;
  }
}

function renderRegression(f: RegressionFact): string {
  switch (f.kind) {
    case 'weakens_shield':
      return 'It loosens the pawn cover in front of the king.';
    case 'opens_king_file':
      return `It opens the ${FILES[f.file]}-file toward the king — an invitation for the heavy pieces.`;
    case 'doubled_pawns':
      return `It leaves doubled pawns on the ${FILES[f.file]}-file.`;
    case 'isolated_pawn':
      return `The ${FILES[f.file]}-pawn is left isolated, with no neighbor to defend it.`;
    case 'rim_knight':
      return `The knight heads to the rim on ${f.square}, where it controls little.`;
    case 'lags_development':
      return 'It falls further behind in development while the opponent brings pieces out.';
    case 'cedes_center':
      return 'It gives up control of the center.';
    case 'early_queen':
      return 'The queen comes out early, giving the opponent a chance to develop with an attack on it.';
  }
}

/** One sentence per fact. Returns null for context kinds rendered elsewhere. */
export function renderFact(f: Fact): string | null {
  switch (f.kind) {
    case 'exchange_sequence': {
      const [first, reply, last] = f.moves;
      return `After ${first.san}, ${reply.san} takes back on ${reply.uci.slice(2, 4)}. Then ${last.san} wins a ${f.gain} in this exchange.`;
    }
    case 'en_passant':
      return `${f.move.san} takes the pawn on ${f.victim.square} en passant. The capture is legal only on the turn immediately after the two-square advance.`;
    case 'contrast':
      return renderProblem(f);
    case 'delivers_mate':
      return 'Checkmate';
    case 'double_attack':
      return `The ${pieceAt(f.attacker)} attacks both ${listTargets(f.targets)}.`;
    case 'allows_double_attack':
      return `${f.reply.san} attacks both ${listTargets(f.targets)}.`;
    case 'sacrifice_check':
      return `If ${f.reply.san} takes the ${f.piece}, ${f.check.san} recaptures with check.`;
    case 'sacrifice_mate':
      return `If ${f.reply.san} takes the ${f.piece}, ${f.mate.san} delivers checkmate.`;
    case 'avoids_mate':
      if (!f.reply) return `${f.move.san} prevents that mating move.`;
      return f.escape
        ? `After ${f.move.san}, ${f.reply.san} can be met with ${f.escape.san}.`
        : `After ${f.move.san}, ${f.reply.san} no longer gives check.`;
    case 'draws_material':
      return 'The game is drawn because neither side has enough material to checkmate.';
    case 'gives_stalemate':
      return 'Stalemate — the game is drawn on the spot.';
    case 'forced':
      return 'The only legal move.';
    case 'only_move':
    case 'quiet_strength':
    case 'second_candidate':
    case 'hard_to_find':
      // Search rankings and difficulty tags do not establish a chess lesson.
      return null;
    case 'wins_free_piece':
      return `This takes the ${pieceAt(f.victim)} without allowing a profitable recapture on that square.`;
    case 'captures_higher':
      return `The ${f.attacker} takes a more valuable piece, the ${pieceAt(f.victim)}.`;
    case 'creates_fork':
      return `The ${pieceAt(f.forker)} forks ${listTargets(f.targets)}.`;
    case 'creates_pin': {
      const base =
        f.against.role === 'king'
          ? `This pins the ${pieceAt(f.pinned)} against the king. Moving off the pin line would expose the king to check.`
          : `This pins the ${pieceAt(f.pinned)} against the ${pieceAt(f.against)}. Moving off the line exposes that piece.`;
      return f.exploit ? `${base} ${f.exploit.san} exploits that pin in the suggested line.` : base;
    }
    case 'discovered_check':
      return 'A discovered check — the moved piece steps aside and unmasks an attack on the king.';
    case 'traps_piece':
      return `The enemy ${pieceAt(f.piece)} is now trapped — it has no safe square left.`;
    case 'mate_threat':
      return `This threatens checkmate with ${f.mateMove.san} next.`;
    case 'wins_tempo':
      return `This gains time by attacking the ${pieceAt(f.target)}.`;
    case 'blocks_check':
      return 'This blocks the check.';
    case 'trade':
      return `The ${f.piece} offers an equal-value exchange.`;
    case 'sacrifice':
      return `This offers a ${f.piece} sacrifice.`;
    case 'defends_piece':
      return `This protects the ${pieceAt(f.piece)}, which was under attack.`;
    case 'prepares':
      switch (f.idea.what) {
        case 'mate_threat':
          return `In this line, ${f.move.san} threatens checkmate on the following move.`;
        case 'wins_piece':
          return `In this line, ${f.move.san} follows, winning the ${pieceAt(f.idea.piece)}.`;
        case 'fork':
          return `In this line, ${f.move.san} follows, forking ${listTargets(f.idea.targets)}.`;
        case 'pin':
          return `In this line, ${f.move.san} follows, pinning the ${pieceAt(f.idea.piece)}.`;
      }
    case 'positional':
      return renderPositional(f.fact);
    case 'regression':
      return renderRegression(f.fact);
    case 'hangs_piece':
      return `This leaves the ${pieceAt(f.piece)} hanging — ${f.capture.san} simply takes it.`;
    case 'ignores_threat':
      return `The ${pieceAt(f.piece)} was already under attack and falls to ${f.capture.san}.`;
    case 'invites_capture':
      return `${f.reply.san} takes the ${pieceAt(f.piece)}.`;
    case 'allows_mate':
      if (f.firstMove?.san.endsWith('#')) return `${f.firstMove.san} is immediate checkmate.`;
      return f.firstMove
        ? `This allows mate in ${inWords(f.mateIn)}, starting with ${f.firstMove.san}.`
        : `This allows a forced mate in ${inWords(f.mateIn)}.`;
    case 'allows_fork':
      return `Now ${f.forkMove.san} forks ${listTargets(f.targets)}.`;
    case 'refutation': {
      const capture = f.moves.filter((move, index) => index % 2 === 0 && move.san.includes('x')).at(-1);
      if (capture && f.lossRole && capture !== f.moves[0])
        return `In the line after ${f.moves[0].san}, ${capture.san} takes the ${f.lossRole}.`;
      return f.lossRole
        ? `In the line after ${f.moves[0].san}, the ${f.lossRole} falls.`
        : `The opponent gains material in the line after ${f.moves[0].san}.`;
    }
    case 'missed_mate':
      return `${f.move.san} would have given mate in ${inWords(f.mateIn)}.`;
    case 'missed_free_piece':
      return `${f.move.san} was available, winning the ${pieceAt(f.victim)} outright.`;
    case 'missed_fork':
      return `${f.move.san} would have forked ${listTargets(f.targets)}.`;
    case 'missed_pin':
      return `${f.move.san} would have pinned the ${pieceAt(f.pinned)} against the ${pieceAt(f.against)}.`;
    case 'missed_trap':
      return `${f.move.san} would have trapped the ${pieceAt(f.piece)}.`;
    case 'missed_idea':
      return `${f.move.san} would have ${ideaClause(f.ideas[0])}.`;
    case 'abandons_square':
      return `Moving the ${f.role} from ${f.from} leaves ${f.square} uncovered, allowing ${f.reply.san}.`;
    case 'missed_mate_threat':
      return `${f.move.san} would have set up a direct mating threat.`;
  }
}

/** A principal variation is an example. Its material balance is conditional. */
function material(roles: string[]): string {
  const items = [...new Set(roles)].map(role => {
    const count = roles.filter(value => value === role).length;
    return count === 1 ? `a ${role}` : `${inWords(count)} ${role}s`;
  });
  return items.length < 2 ? items[0] : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

export function renderProblem({ problem, reply }: Contrast): string | null {
  if (!problem) return null;
  const move = reply.san;
  switch (problem.what) {
    case 'capture': {
      const { victim, reason, defender, attacker } = problem;
      const taken = `${move} takes the ${pieceAt(victim)}`;
      if (reason === 'pinned' && defender)
        return `${taken}. The ${pieceAt(defender)} is pinned and cannot recapture.`;
      if (reason === 'abandoned' && defender)
        return `Moving the ${pieceAt(defender)} leaves the ${pieceAt(victim)} undefended against ${move}.`;
      if (reason === 'outvalues')
        return `${taken} with a ${attacker.role}. Even a recapture trades down in material.`;
      return `${taken} with no immediate recapture.`;
    }
    case 'line': {
      const { via, taken, given, victim, discovered } = problem;
      if (discovered) {
        const { slider, target } = discovered;
        const start = discovered.move.uci === reply.uci ? '' : `In the line after ${move}, `;
        const opens = target.role === 'king'
          ? `uncovers a check from the ${pieceAt(slider)}`
          : `lets the ${pieceAt(slider)} attack the ${pieceAt(target)}`;
        const next = start ? 'Then' : 'In this line,';
        return `${start}${discovered.move.san} ${opens}. ${next} ${via.san} takes the ${pieceAt(victim)}.`;
      }
      const start = via.uci === reply.uci ? `In this line, ${move}` : `In the line after ${move}, ${via.san}`;
      if (taken.length === 1 && given.length === 0) return `${start} wins the ${pieceAt(victim)}.`;
      // Cancel identical captures. Never imply a queen was won when the
      // example actually traded queens and gained a single pawn.
      const cost = [...given];
      const gain = taken.filter(role => {
        const i = cost.indexOf(role);
        if (i < 0) return true;
        cost.splice(i, 1);
        return false;
      });
      const net = cost.length ? `gains ${material(gain)} for ${material(cost)}` : `gains ${material(gain)}`;
      if (!gain.includes(victim.role))
        return `In the exchanges following ${move}, the opponent ${net}.`;
      if (!cost.length && gain.length === 1)
        return `${start} wins the ${pieceAt(victim)}.`;
      return `${start} takes the ${pieceAt(victim)}. Overall, the opponent ${net}.`;
    }
    case 'skewer': {
      const { check, flee, via, victim } = problem;
      const start = check.uci === reply.uci ? '' : `In the line after ${move}, `;
      return `${start}${check.san} skewers the king and the ${pieceAt(victim)}. If the king moves with ${flee.san}, ${via.san} takes the ${victim.role}.`;
    }
    case 'sacrifice': {
      const { piece, accepts, check, victim } = problem;
      return `${move} offers the ${pieceAt(piece)}. If ${accepts.san} takes it, ${check.san} removes the ${pieceAt(victim)} with check.`;
    }
    case 'threat':
      return `${move} attacks the ${pieceAt(problem.target)}${move.endsWith('+') ? ' while giving check' : ''}.`;
    case 'mate':
      return `${move} is immediate checkmate.`;
    case 'promotion':
      return `${move} promotes the pawn to a ${problem.role}.`;
    case 'passed':
      return `${move} leaves a passed pawn on ${problem.pawn.square}. No enemy pawn stands ahead on its file or either neighboring file.`;
    case 'pin':
      return `${move} pins the ${pieceAt(problem.target)} against the ${pieceAt(problem.against)}.`;
  }
}

export function renderDefense({ best, defense, reply }: Contrast): string | undefined {
  if (!defense) return;
  const move = best.san;
  switch (defense.what) {
    case 'recapture':
      return `After ${move}, ${defense.attempt.san} can be met with ${defense.recapture.san} by the ${pieceAt(defense.piece)}.`;
    case 'escape':
      return `${move} moves the ${pieceAt(defense.piece)} out of danger.`;
    case 'block':
      return `${move} blocks the ${pieceAt(defense.piece)} from reaching ${reply.uci.slice(2, 4)}.`;
    case 'capture':
      return `${move} removes the attacking ${pieceAt(defense.piece)}.`;
    case 'guard':
      return `${move} protects the ${pieceAt(defense.piece)}.`;
    case 'check':
      return `${move} gives check, so the opponent must defend the king on ${defense.king.square} first.`;
    case 'avoid_skewer':
      return `After ${move}, ${defense.attempt.san} no longer lines up the king and the ${pieceAt(defense.safe)}.`;
    case 'diverges':
      return `After ${move}, ${defense.attempt.san} can be met with ${defense.answer.san}. The same ${defense.stops.san} capture is then impossible.`;
    case 'answered':
      if (defense.answer.san.endsWith('#'))
        return `After ${move}, ${defense.attempt.san} allows checkmate with ${defense.answer.san}.`;
      if (reply.san.endsWith('+') && !defense.attempt.san.endsWith('+'))
        return `After ${move}, ${defense.attempt.san} no longer gives check, leaving time for ${defense.answer.san}.`;
      if (defense.answer.uci.slice(2, 4) === defense.attempt.uci.slice(2, 4) && defense.answer.san.includes('x'))
        return `After ${move}, ${defense.attempt.san} can be answered by ${defense.answer.san} from ${defense.answer.uci.slice(0, 2)}.`;
      return `After ${move}, one answer to ${defense.attempt.san} is ${defense.answer.san}.`;
    case 'remove_mate':
      if (defense.escape.san.startsWith('K') && defense.escape.uci.slice(2, 4) === best.uci.slice(0, 2))
        return `After ${move}, ${defense.attempt.san} can be met with ${defense.escape.san} because ${best.uci.slice(0, 2)} is now free.`;
      return `After ${move}, ${defense.attempt.san} can be met with ${defense.escape.san}.`;
    case 'avoid_attack':
    case 'avoid_fork':
      return `After ${move}, ${defense.attempt.san} no longer attacks the ${pieceAt(defense.safe)}.`;
  }
}
