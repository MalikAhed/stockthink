# Whole-game coaching audit

After **16.c3** in the blitz game, the original coach called the pawn loose. On the next move it said Black could take without giving up material. White immediately took that pawn back. The revised review follows **16...dxc3 17.bxc3 Qxc3** and explains that Black wins a pawn at the end of the exchange.

This is why we check the explanation alongside the engine line. Both versions could play the same legal sequence.

## Repeat the comparison

Run from the repository root after installing dependencies.

```sh
npx vite-node self-improvement/eval/game-audit.ts
DETAILS=1 npx vite-node self-improvement/eval/game-audit.ts > game-audit.jsonl
```

The [audit](../self-improvement/eval/game-audit.ts) runs each complete game through `analyzeGame` at Quick strength, including the shared budget for extra searches. It uses the bundled Stockfish 18 Lite WASM in Node processes in place of browser workers. No stored evaluations, player accounts or external engine calls are needed. The baseline used a separate checkout of `d2519a9` with the same script copied into it. Detailed output contains the position before each move, both engine lines, verdict, text and flags. The last record for each game contains totals.

### Fixed game scores

| ID and source | Why this game | Half-moves | Non-book | Generic comments before → after |
| --- | --- | ---: | ---: | ---: |
| [blitz](https://lichess.org/lBmP4sa5) | [Public amateur game](https://lichess.org/forum/game-analysis/my-rating-is-1100-please-can-you-tell-me-where-to-improve-and-what-my-mistakes-are), 1143 vs 1102. Includes en passant, recaptures and a dropped queen. | 55 | 49 | 5 → 0 |
| [endgame](https://mansubat.com/games/1924-capablanca-tartakower-new-york) | Capablanca–Tartakower, New York 1924. King activity, rook checks and promotion. | 113 | 111 | 25 → 10 |
| [opera](../self-improvement/test/gate.e2e.test.ts) | Morphy’s Opera Game. Sacrifices, development and forced mate. An existing regression fixture. | 33 | 28 | 0 → 0 |
| [draw](https://historicchessgames.com/games/world-championship-2018-carlsen-caruana-11/) | Carlsen–Caruana, London 2018, game 11. [Opposite-colored bishops](https://new.uschess.org/news/caruana-neutralizes-carlsens-last-white-championship-monday-looms) and a blocked passed pawn. | 110 | 101 | 22 → 10 |

## Automated diagnostics

Both runs reproduced every recorded move in standard algebraic notation. Each returned **311 half-moves**, **289 non-book comments**, **20 adverse verdicts** and **314 replayable variations**. Each variation started from its designated board, contained legal moves and matched its displayed notation. All adverse verdicts had a reply line.

The following counts cover non-book comments. These checks flag wording and board relationships. They cannot determine instructional quality.

| Check | Before | After |
| --- | ---: | ---: |
| Contains either generic fallback about no immediate tactic or no clear tactical cause | 52 | 20 |
| Entire comment just lists controlled squares | 34 | 12 |
| Says “This protects” a piece with no friendly defender and an enemy still attacking its square | 5 | 0 |
| Same wording with no direct defender and no remaining attacker | 2 | 2 |
| Promises no material given up next move while the top reply recaptures on that square | 2 | 0 |

The five suspect defenses all involved checks. They occurred after 37...Rxf4+, 40.Rg7+ and 43...Rf4+ in the rook ending, 11.Bxb5+ in the Opera Game and 17.Nxe7+ in the draw. Check can buy time while leaving the target exposed. The two cases with no remaining attacker were legitimate saves. In the draw, 20.Rxd3 removed the knight attacking f4 and 26.Kxd2 removed the rook attacking f2.

## Position-by-position review

The following judgments come from inspecting the moves, lines and prose. These 20 examples were selected to stress likely failures and include a few controls. They are separate from the 20 adverse verdicts. This is a single AI-assisted review of a development sample, without independent human grading.

A **useful** explanation gives a concrete reason the player can verify. **Partial** covers a relevant step but leaves the main consequence unclear. **Incidental** gives a true observation with little bearing on the decision. **Missing** gives no position-specific reason. **Error** includes a materially misleading claim about the board or next move. The most consequential defect determines the label.

| Position | Before → after | Reason for judgment |
| --- | --- | --- |
| Blitz 11...Re8 | Missing → Partial | The new text explains that castling breaks the pin and b6 makes room for Bb7. It could link the bishop to the target on d5 later in that line. |
| Blitz 12...c5 | Incidental → Useful | The old note mentions an attack on b7. The new one identifies the temporary right to capture the c5 pawn en passant by moving to c6. |
| Blitz 16.c3 | Partial → Useful | White can recapture. Black’s queen decides the exchange. |
| Blitz 16...dxc3 | Error → Useful | The old next-move promise conflicts with 17.bxc3. The revised line counts the second recapture. |
| Blitz 23...g6 | Missing → Useful | Moving the pawn frees g7 for the king on g8. |
| Blitz 27...Qb3 | Useful → Useful | Qxb3+ takes the queen with check. Both reviews identify the loss. |
| Endgame 36.Kh4 | Missing → Useful | The king now supports the passed pawn on g5. |
| Endgame 37.g6 | Missing → Useful | The pawn is two advances from promotion. |
| Endgame 40.Rg7+ | Error → Useful | The rook does not guard d4. The revision follows the check with an example in which Kf8 allows Rxc7, attacking a7. |
| Endgame 43...Rf4+ | Error → Useful | The rook does not guard a7. The revision gives a concrete line with Ke5 and renewed pressure on d4 from g4. |
| Endgame 53.d7 | Missing → Useful | White’s king on c6 guards the pawn one step from promotion. |
| Endgame 56.d8=Q | Partial → Useful | The revision follows the promotion with 56...Rxd8 57.Rxd8, showing how White wins the last black rook for a pawn. |
| Opera 6.Bc4 | Useful → Useful | The bishop supports the threat Qxf7#. |
| Opera 9...b5 | Partial → Useful | The revision explains how cxb5 vacates c6, opening a diagonal for a check on b5. After Qc7, Nb5 would take nothing. |
| Opera 10.Nxb5 | Partial → Useful | The new comment shows 10...cxb5 11.Bxb5+ and explains how White keeps the initiative with check. |
| Opera 11.Bxb5+ | Error → Partial | The false defense of e4 is gone. The explanation still emphasizes the pawn over the check. |
| Draw 20.Rxd3 | Useful → Useful | Removing the knight saves the bishop on f4. No direct defender is required. |
| Draw 21.Rxd6 | Error → Partial | The new text allows for 21...Rxd6. It could finish the count with 22.Bxd6. |
| Draw 40.c5 | Missing → Useful | The passed pawn cannot advance through Black’s king on c6. |
| Draw 49...Ba2 | Incidental → Useful | The bishop already controlled d5 from b3. The new comment identifies f7 as the pawn that the white king cannot capture. |

| Judgment across these 20 examples | Before | After |
| --- | ---: | ---: |
| Useful | 3 | 17 |
| Partial | 4 | 3 |
| Incidental | 2 | 0 |
| Missing | 6 | 0 |
| Error | 5 | 0 |

## What to test next

All 20 remaining generic fallbacks occur in the two long games, on moves without an adverse verdict. From 47...Ba2 through 53...Ba2 in the draw, the original seven consecutive Black comments only reported control of d5. The revised comments identify the defense of f7. After 49...Ba2, for example, the coach shows that 49...Bd1 would have allowed 50.Kxf7. Repeated positions can still lead to similar explanations. A useful next test is whether a player can spot another bishop move that abandons the pawn.

In a [chess endgame experiment by de Bruin, Rikers and Schmidt](https://repub.eur.nl/pub/66197), novices who predicted and explained moves applied the principles more successfully than those who only watched or predicted. [Butler, Godbole and Marsh](https://doi.org/10.1037/a0031026) tested explanatory feedback on new questions in a separate learning domain. Neither study measured StockThink. A follow-up test should ask learners to predict a recapture, explain it in their own words and then solve an unseen position with the same idea. Keep those test games out of development, use independent chess reviewers and report disagreements separately.
