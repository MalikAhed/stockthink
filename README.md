# StockThink

Review a chess game in your browser. StockThink runs Stockfish 18 Lite locally, finds the biggest change in the evaluation and shows what your opponent could have played. You can step through the alternative or move a piece to test your own idea.

[**Review a game**](https://malikahed.github.io/stockthink/app.html) · [Product tour](https://malikahed.github.io/stockthink/) · [Tests and deployment](https://github.com/MalikAhed/stockthink/actions/workflows/deploy.yml)

![The review board after 3…Nf6 with the threat on f7 and a choice between viewing mate and exploring Qe7](docs/review.png)

## Try it in under a minute

Choose **Try an example**. The review opens on the turning point. After 3…Nf6 the knight attacks White’s queen, but White can ignore the attack. The bishop on c4 protects f7, so the king cannot take the queen after 4.Qxf7#. Explore 3…Qe7 instead and the black queen can recapture on f7.

Select **See mate**, step forward and choose **f7** to see the bishop’s diagonal. Use **Retry move** to try your own defense. The coach checks what happens if White tries the same capture against it.

- **Practice as White** and **Practice as Black** in Key moments hide the game move, graph and evaluation. Exercises start with the largest missed chances. You can ask for a hint, try again or move on after a sound solution.
- **Deep check** searches the decision at 500,000 nodes per position. It can check the proposed move independently and test up to three defenses to the opponent’s reply. If the suggested move loses its advantage on recheck, StockThink warns that the verdict is uncertain. The original graph and game scores stay intact.

You can also paste or upload a PGN. StockThink reads the main line of the first game, including standard games with a custom starting FEN. Use the arrow keys to step through moves, F to flip the board and Escape to leave a variation.

## How a move becomes an explanation

1. [Parse the game](backend/src/analysis/pgn.ts). Replay legal moves with chessops and record the positions before and after each move.
2. [Search each position](backend/src/engine/engine.ts). Stockfish runs in one or two Web Workers with a 16 MiB hash table per worker. Each search starts clean. [Reversible move histories](backend/src/analysis/draw.ts) help the engine recognize repeated positions. A custom starting FEN can’t recover earlier moves. When a search ends mid-iteration, the parser looks up the last exact score for the chosen move.
3. [Check the line](backend/src/analysis/report.ts). Convert evaluations to White’s perspective, compare the mover’s chances and truncate illegal continuations. Quick mode can [recheck two conflicting evaluations](backend/src/analysis/refine.ts) at the Standard budget.
4. [Test the same threat](backend/src/analysis/defense.ts). If the same reply is still legal after the suggested move, try it on that board. Up to three extra positions per game get a targeted search. Label the result as a conditional line so it is clear which moves actually happened.
5. [Explain the consequence](backend/src/compose/compose.ts). Board detectors and replayed lines supply facts for the text. The [walkthrough](frontend/src/ui/walkthrough.ts) starts a better alternative before the mistake and the opponent’s reply after it.

The initial design drew on [Chess.com’s Game Review](https://support.chess.com/en/articles/8584089-how-does-game-review-work) and its [visual explanations](https://www.chess.com/news/view/chesscom-launches-game-review-v2). StockThink uses its own [classification rules](backend/src/analysis/classify.ts) and [estimates accuracy](backend/src/analysis/winprob.ts) by combining a volatility-weighted mean with the harmonic mean of move accuracy, following the [Lichess approach](https://lichess.org/page/accuracy). Finite searches can miss tactics. An engine line shows one continuation and does not establish that every reply is forced.

[How the coach works](docs/coach-research.md) includes a fork that the previous coach misdiagnosed, sources, a reproducible puzzle audit and examples where a short search can still miss the point.

The [whole-game audit](docs/game-audit.md) compares two versions across four games. It includes a pawn that looked free until the recapture, a bishop guarding f7 and a queen promotion that wins a rook. The report separates legal replay from explanation quality.

## Performance and privacy

- The [landing page](frontend/landing/README.md) starts with portraits from the original meshes. A live Three.js knight replaces its portrait on supported devices and stops redrawing when idle. At 1440 × 900, a cold Chromium run loaded 0.99 MB of decoded first-screen resources, down from 7.20 MB in the original 3D version. Reduced motion used 0.24 MB. These are resource sizes, not a frame-rate measurement.
- The [offline asset build](self-improvement/scripts/optimize-landing.mjs) reduced the 28 active model and texture files from 5.65 MB to 1.14 MB and the triangle count from 88,416 to 44,232.
- The review screen loads the engine and opening book when analysis starts. The Stockfish WASM file is about 7.3 MB before compression. Pasted positions stay in the browser during standard review.
- Searching a username queries Chess.com. IndexedDB caches up to 60 reports by game, search level and report version. A blocked lookup can be replaced with a PGN export.
- Optional AI commentary is labeled separately. The API option sends game facts and a one-use key to Anthropic. Local generation requires WebGPU and a large model download. Checking move names cannot establish that a sentence is true.

## Development

Use Node.js 22 and npm. The browser suite uses an installed Google Chrome or a Chromium executable selected with `CHROME_BIN`.

```sh
git clone https://github.com/MalikAhed/stockthink.git
cd stockthink
npm ci
npm run dev
```

Open the dev server’s `/app.html` route. For a production preview use `npm run build`, then `npm run preview` and visit `/stockthink/app.html`. The optional landing editor’s save endpoint requires `STOCKTHINK_EDITOR=1` during development. Its video encoder uses a system FFmpeg or the `FFMPEG` environment variable.

| Command | What it checks |
| --- | --- |
| `npm run check` | Vitest, TypeScript, production build and the [browser review flow](self-improvement/test/browser.mjs) |
| `npm test` | Includes the [real Stockfish binary](self-improvement/test/engine.test.ts), [tactical explanations](self-improvement/test/coach-branches.test.ts), queue cancellation and cache behavior |
| `npm run eval -- --dry` | Scores the fixed [18-position commentary sample](self-improvement/eval/positions.json) without writing results |
| `npx vite-node self-improvement/eval/coach-audit.ts` | Checks Quick replies against puzzle solutions and replays each variation from its expected board |
| `npx vite-node self-improvement/eval/game-audit.ts` | Replays four complete games and flags unsupported claims and generic wording |

The browser suite runs the local engine, checks responsive layouts, retries a move, tests underpromotion and verifies that standard review makes only local requests. It uses a simulated Chess.com archive so CI does not depend on a public account or network access.

## Credits

[GPL-3.0](LICENSE). The browser engine comes from [Stockfish.js](https://github.com/nmrugg/stockfish.js), based on [Stockfish](https://github.com/official-stockfish/Stockfish). The opening book uses [Lichess CC0 data](https://github.com/lichess-org/chess-openings). The board uses Chessground with Cburnett pieces. The original classification badge images are credited to Chess.com. StockThink is an independent project.
