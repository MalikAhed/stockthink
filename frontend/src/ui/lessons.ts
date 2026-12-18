import type { AnnotatedMove } from '@backend/analyze';
import type { Reading } from '@backend/deepCheck';
import type { VariationChip } from '@backend/compose/compose';
import { escapeSquares, mateReplies, retryFeedback, type Example } from '@backend/lesson';
import type { Chess } from 'chessops/chess';
import { makeSquare } from 'chessops/util';
import type { Key } from 'chessground/types';
import type { DrawShape } from 'chessground/draw';
import { formatEval } from './coach';
import { CLASS_LABELS } from './badges';

function button(label: string, click: () => void) {
  const el = document.createElement('button');
  el.textContent = label;
  el.onclick = click;
  return el;
}

/** Show the actual block or attacker for each possible king destination. */
export function showEscapes(container: HTMLElement, pos: Chess, paint: (shapes: DrawShape[]) => void) {
  const exits = escapeSquares(pos);
  if (!exits.length) return;
  const king = makeSquare(pos.board.kingOf(pos.turn)!);
  const map = document.createElement('div');
  map.className = 'flight-map';
  const note = document.createElement('p');
  note.setAttribute('aria-live', 'polite');
  note.textContent = 'Select a square to see why the king can’t escape.';
  for (const exit of exits) {
    const b = button(exit.square, () => {
      map.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed', 'false');
      b.setAttribute('aria-pressed', 'true');
      const support = exit.coveredBy;
      const to = exit.square as Key;
      note.textContent = support
        ? `The ${support.role} on ${support.from} covers ${to} if the king leaves ${king}.`
        : `The king’s own ${exit.blockedBy} occupies ${to}.`;
      const shapes: DrawShape[] = [{ orig: to, brush: 'red' }];
      if (support) shapes.push({ orig: support.from as Key, dest: to, brush: 'green' });
      paint(shapes);
    });
    b.setAttribute('aria-pressed', 'false');
    map.append(b);
  }
  map.append(note);
  container.append(map);
}

const proven = new WeakMap<AnnotatedMove, Example[]>();

export function showBranches(coach: HTMLElement, move: AnnotatedMove, reading: Reading | undefined,
  open: (chip: VariationChip) => void) {
  const bubble = coach.querySelector('.bubble')!;
  const reply = move.replyLine?.sanPv[0];
  if (reading?.tested?.unstable) return;
  let proof = proven.get(move);
  if (!proof) { proof = mateReplies(move); proven.set(move, proof); }
  const choices = proof.length ? proof : reading?.defenses;
  if (!choices?.length || !reply) return;
  const details = document.createElement('details');
  details.className = 'defense-tree';
  const title = document.createElement('summary');
  title.textContent = proof.length
    ? proof.length === 1 ? `Why is ${proof[0].label} forced after ${reply}?`
      : `All ${proof.length} replies to ${reply} allow mate`
    : `What if you defend after ${reply}?`;
  details.append(title);
  const intro = document.createElement('p');
  intro.textContent = proof.length
    ? proof.length === 1 ? `Only ${proof[0].label} answers the check. ${proof[0].sanPv[2]} then mates.`
      : 'Every legal reply was checked. Choose one to replay the finish.'
    : 'Stockfish searched these continuations from the position after the reply.';
  details.append(intro);
  for (const option of choices) {
    details.append(button(option.label, () => open({
      ...option, kind: 'refutation', fen: move.fenAfter,
    })));
  }
  bubble.append(details);
}

export function showComparison(coach: HTMLElement, original: AnnotatedMove, reading: Reading) {
  const { move, tested } = reading;
  const note = document.createElement('div');
  note.className = 'comparison';
  const label = document.createElement('strong');
  label.textContent = move.classification === original.classification
    ? 'Deep check' : `Deep check · previously ${CLASS_LABELS[original.classification].toLowerCase()}`;
  note.append(label);
  note.title = '500,000 nodes per position. Game scores stay unchanged.';
  if (tested) {
    const pair = document.createElement('span');
    pair.title = 'After each move, from White’s perspective';
    pair.textContent = `${move.san} ${formatEval(move.evalAfter)}  ·  ${tested.san} ${formatEval(tested.score)}`;
    note.append(pair);
  }
  const bubble = coach.querySelector('.bubble')!;
  if (tested?.unstable) {
    // Do not show a confident diagnosis beside a contradictory search.
    coach.dataset.grade = 'uncertain';
    const reason = document.createElement('p');
    reason.textContent = `The first search preferred ${tested.san}. When checked separately, it didn’t hold up as a clear improvement over ${move.san}. Treat the original verdict as uncertain.`;
    bubble.replaceChildren(reason);
  }
  bubble.prepend(note);
}

export function showRetry(coach: HTMLElement, original: AnnotatedMove, trial: AnnotatedMove,
  retry: () => void, next?: () => void) {
  const reason = retryFeedback(original, trial);
  const same = original.uci === trial.uci;
  const stillMated = trial.evalAfter.mate && (trial.evalAfter.mate > 0) !== (trial.color === 'white');
  const sound = !same && !stillMated && (trial.wasBest || trial.winDrop <= 3);
  const block = document.createElement('div');
  block.className = 'retry-result';
  const label = document.createElement('strong');
  label.textContent = sound ? 'Good solution' : same ? 'Same move' :
    original.winDrop - trial.winDrop > 5 ? 'An improvement' : 'Try another idea';
  block.append(label);
  if (reason && !same) block.append(' ' + reason);
  const live = coach.querySelector('.live-row')!;
  live.after(block);
  if (sound && next) block.append(button('Next position →', next));
  else block.append(button('Try again', retry));
}

export function exercises(moves: AnnotatedMove[], color: 'white' | 'black') {
  return moves.filter(m => m.color === color && !m.wasBest && m.bestUci && m.winDrop >= 5 &&
    !m.drawReason && !m.claimableDraw && ['blunder','miss','mistake','inaccuracy'].includes(m.classification))
    .sort((a, b) => b.winDrop - a.winDrop).map(m => m.ply);
}
