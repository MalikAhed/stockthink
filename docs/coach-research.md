# How to explain a losing move

In [00BJm](https://lichess.org/training/00BJm), Black plays **18...Qd5**. The old review blamed the loss of the bishop on e7. There is a simple test for that diagnosis. Try the engine's **18...Qd6** instead. White can still take the bishop with check.

A useful explanation tells the player what changed.

> After 18...Qd5, 19.Nxe7+ checks the king and forks the queen on d5. If Black plays 19...Kh8, White takes the queen with 20.Nxd5. On d6 the queen would be out of the knight's reach.

This example separates three questions. How costly was the move? What can the opponent do? Why does the alternative help?

## Evidence behind the design

| Source | What it establishes | Decision for StockThink |
| --- | --- | --- |
| Chess.com [move classifications](https://support.chess.com/en/articles/8572705-how-are-moves-classified-what-is-a-blunder-or-brilliant-etc) and [changes with search strength](https://support.chess.com/en/articles/11845102-why-did-my-move-classification-change-in-game-review) | Most labels use a change in expected points with player strength taken into account. Special cases include missed opportunities and sacrifices. A deeper search can change a verdict. | Keep the grade separate from the reason. Give a forced mate priority over a small change in winning chances. Avoid attributing a motive to a sacrifice. |
| Chess.com [Game Review](https://support.chess.com/en/articles/8584089-how-does-game-review-work) and [arrows](https://support.chess.com/en/articles/17665907-what-do-the-colored-arrows-in-game-review-mean) | A player can retry a position, inspect moves and see the idea highlighted separately from the top move. | Keep the played line and the suggested move independently replayable. When the same reply can be tested, label it as a conditional example. |
| [Lichess accuracy](https://lichess.org/page/accuracy) and [Stockfish's win/draw/loss model](https://github.com/official-stockfish/WDL_model) | Lichess maps evaluations to estimated winning chances. Stockfish's normalized +100 centipawns corresponds to about a 50% win rate in its calibration games. | Use the mover's perspective for changes in chances. A change of 100 centipawns does not establish that a pawn was lost. Count actual captures on the board. |

Chess.com documents the user experience and parts of the rating model. Those sources do not specify its private commentary generator. StockThink uses local Stockfish searches and chess rules. It does not require a remote language model or send the game to one for commentary.

[Kim et al., NAACL 2025](https://aclanthology.org/2025.naacl-long.481/) study how chess concepts can guide commentary. Two later preprints suggest useful checks. [Hebbar et al.](https://arxiv.org/abs/2608.04240) evaluate individual claims separately from concept coverage and move judgment. [Press and Golubev](https://arxiv.org/abs/2610.23166) examine whether an explanation captures an idea that transfers to other positions. For review here, ask whether each sentence is true and whether it distinguishes the played move from its alternative. The audit below is a local diagnostic, independent of those studies' benchmarks.

## How far a claim can go

- **One line.** A legal Stockfish continuation illustrates one way a position can develop. The [whole-game audit](game-audit.md) separately checks legality, wording and examples of misleading advice. A score alone cannot establish why one move is better.
- **Alternative defenses.** [Deep check](../backend/src/deepCheck.ts) re-evaluates the starting and played positions, then can search the suggested alternative, the same threat against that alternative and the position after the opponent’s reply. Each search uses 500,000 nodes. The last position can supply three candidate defenses. They are examples, and the review does not assume all defenses lose.
- **Exhaustive checks.** For a reported mate in two starting with check, [the lesson builder](../backend/src/lesson.ts) tests every legal response, including underpromotions. It shows a response tree only when each defense has an immediate mating answer. In [000hf](https://lichess.org/training/000hf) both Ke8 and Kf8 allow mate. Removing Black’s queen leaves the same Kf8 line legal but Ke8 escapes. The [regression test](../self-improvement/test/history.test.ts) requires the tree to disappear.
- **Claims and endings.** A threefold repetition or fifty-move claim can be declined. An automatic fivefold or seventy-five-move draw ends play, with mate taking precedence. See [FIDE Articles 9.2–9.6](https://handbook.fide.com/chapter/e012023). The engine can only examine the history available in the supplied game and the active variation.
- **Practice.** A player can request a hint without seeing the proposed move. The coach plays the original threat against the user’s move and recomputes legal captures, checks and blocks. After mate, selecting a neighboring square distinguishes a friendly blocker from an attacker, including sliding attacks revealed by moving the king.

## From search to a claim

1. **Find the reply.** The [search coordinator](../backend/src/analyze.ts) evaluates the position before and after the move. The principal variation is one line Stockfish expects. A reply in that line is a possibility. To say it is the only legal move, count all legal moves.
2. **Replay the consequence.** Start the opponent's reply after the played move. Check each move, whose turn it is, the target square and the resulting check or capture. Use the full exchange when a recapture changes the result. [Static exchange evaluation](https://www.chessprogramming.org/Static_Exchange_Evaluation) concerns one square and can miss a check elsewhere. A pinned piece can still deny a king an escape under [FIDE article 3.1.3](https://handbook.fide.com/chapter/e012023), even when recapturing with that piece would expose its own king.
3. **Test the alternative.** Go back to the position before the mistake, play the suggested move and try the same reply by origin and destination. Recompute its notation because it may lose its check or capture. If the usual line takes a different route, [targeted searches](../backend/src/analysis/defense.ts) can find a concrete answer. These are limited to the largest eligible losses, at most three per game. A response to a hypothetical attempt need not be the opponent's best play.
4. **Choose the lesson.** Lead with mate, a verified tactical loss or the concrete threat. If both lines lose by force, explain what changes about the mate. A limited search may stop mid-combination. In that case show the continuation, qualify the finding and avoid promising a material win or a saving defense.

## Positions worth checking by hand

These are review criteria, not verbatim output requirements.

| Puzzle | What a player should learn | Misleading shortcut |
| --- | --- | --- |
| [00cJo](https://lichess.org/training/00cJo) | After 30...Rxc1, 31.Ra8+ Rc8 32.Rxc8# ends the game. After 30...Rd8, 31.Ra8 is no longer check and 31...Rxa8 is possible. | Crediting control of the center while omitting the back-rank defense. |
| [008cl](https://lichess.org/training/008cl) | White already faces mate. 16.fxg4 allows 16...Qh2# because the bishop on g3 guards h2. 16.Rf2 Qh2+ 17.Kf1 Qh1# only delays the finish. | Praising the capture or offering Rf2 as a rescue. |
| [00Bul](https://lichess.org/training/00Bul) | After 8...dxc4, 9.Nc6+ opens the e-file for the queen on e2. The knight attacks d8 and takes the queen after 9...Kd7. | Saying the knight itself gives check. |
| [001XA](https://lichess.org/training/001XA) | After 23...Qc7 24.Rxb7 Qxb7, 25.Nf6+ clears e4. Following 25...Bxf6, the bishop on g2 takes the queen on b7. | Calling the first rook capture a free win or overlooking the intervening check. |

### What to do when a line ends too early

In [00GiQ](https://lichess.org/training/00GiQ) the Quick search after 31...b5 stopped at 32.Ng5+ Kg7 33.f6+ Kxf6. One more move reveals the point. **34.Ne4+** gives double check from the knight on e4 and the queen on h4. The knight also attacks Black's queen on c5. If Black had played 31...Qd6, the queen could answer 33.f6+ with 33...Qxf6 in that sequence.

In a separate check, searches at both 200,000 and 500,000 nodes continued with 34.Ne4+ Kg7 35.Nxc5. At the lower budget, the coach labels the extra legal move as an illustration and leaves the engine's original line intact. To check this specific case, use `OFFSET=8 ROWS=1 DETAILS=1` with the command below.

## Reproducing the audit

From the repository root after installing dependencies, run the following command.

```sh
DETAILS=1 npx vite-node self-improvement/eval/coach-audit.ts
```

The [script](../self-improvement/eval/coach-audit.ts) uses the bundled Stockfish WASM, with a Node process standing in for each browser worker. It runs a fresh Quick review for each position. For each [Lichess puzzle](https://database.lichess.org/#puzzles), the first move in the CSV is the setup move and the second is the reference reply. The default sample takes ten rows from each of ten theme files and deduplicates puzzle IDs. Omit `DETAILS=1` for just the totals and flagged IDs. Set `OFFSET=10 ROWS=10` for a different slice.

### Results on the default slice

The baseline is `b69661d` with the same audit script copied into it. Both runs used the bundled Stockfish 18 Lite and 89 unique positions from 100 rows.

| Diagnostic | Baseline | Revised |
| --- | ---: | ---: |
| Top reply matched the puzzle's first solution move | 89/89 | 89/89 |
| Walkthroughs replayed legally from the expected starting board with matching notation | 164/164 | 224/224 |
| Comments that gave only the two moves using the exact old “reply to watch for … better way” wording | 7 | 0 |
| Comments omitting any mention of mate when the mover faced forced mate both before and after | 9/9 | 0/9 |

The seven old two-move comments occurred in `001XA`, `00AdI`, `004Op`, `00GiQ`, `005f3`, `009FP` and `01sqg`. The nine omissions occurred in `00HAM`, `001pC`, `001wb`, `002Q2`, `005x9`, `008cl`, `002Mm`, `006pe` and `00FND`. Five were forced moves. The review should explain the forced loss without blaming the player for their only legal choice.

**A remaining difficulty.** In [005f3](https://lichess.org/training/005f3), the coach can show how a rook sacrifice opens the king's shelter. Both 32...Rh5 and 32...Rf5 can lead to 33.Rxg6+ fxg6 34.Rxg6+ Kf7. The shared sequence alone cannot explain why the rook belongs on f5. To improve that explanation, test the same follow-up checks against both rook placements and look for a defense available on only one branch.

**Limits.** This sample was used during development. It overrepresents tactics and gives every position its own search budget. A long game shares the extra defense searches across many moves. Legal replay cannot establish that every sentence is true, and removing a particular wording does not measure teaching quality. A stronger validation would use unseen full games, include quiet positions and endgames, and ask independent players to score factual errors, missing causes and whether the explanation helped them find the defense.

### A second sample

Run `OFFSET=40 ROWS=8 npx vite-node self-improvement/eval/coach-audit.ts` for another 80 positions. The Quick search matched 79 first replies exactly. In [00lio](https://lichess.org/training/00lio), the reference plays Qg8# and Stockfish prefers Rg8#. The script replays both moves and checks the resulting positions for mate. Both end the game immediately. All 205 walkthroughs replayed legally.

We read the commentary on this slice and used it to remove unrelated positional advice from tactical explanations. For example, in [01gcG](https://lichess.org/training/01gcG), saying that f5 controls e4 was true but did not explain the lost rook. After f5 the pawn on c3 and the knight on c6 still interrupt the queen’s route to c8. This slice is now a regression sample too.

The older 18-case rubric (`npm run eval -- --dry`) stayed at 72/76. Two remaining deductions involve the types of facts used to lead a comment. The Opera Game's 9...b5 now explains the check through c6 if Black takes the knight, while the rubric still scores the lead fact. The Blackburne example after 4.Nxe5 correctly describes the double attack on e5 and g2, but the original rubric does not include that fact type among its accepted leads.
