# StockThink landing page

The root opens this page. The review links open `../../app.html`, a separate Vite entry that can run without the marketing scenes.

## Rendering

The first frame uses the original dark card, a live HTML heading and link, local fonts and transparent portraits rendered from the project’s own chess models. A saved light theme overrides the default. The portrait layout stacks the two words on narrow screens and leaves room for the review link.

After the entrance, WebGL starts automatically where supported. The central knight draws in a cropped canvas. At a 1440 × 900 viewport its CSS footprint is 480 × 738, replacing two viewport-sized drawing surfaces. Pointer movement updates the pose. Once it settles, the GPU holds the last frame while CSS handles the float and scroll exit. The bishop and rook use their rendered portraits throughout. The knight portrait stays visible until the first successful frame and returns on context loss.

The knight, gears and finale reuse a prefiltered studio light map in `posters/lightmap.svg`. The atlas stores a 128-pixel-per-face CubeUV projection of Three.js RoomEnvironment with blur 0.04. The material multiplier in `studio-light.js` restores the peak radiance after decoding. Changing the light map or camera framing also requires regenerating the matching portrait frames.

Scroll demos, gears and the game finale load near their sections. Gears share a decoded model and only draw while visible. Software rendering keeps the live knight and skips the additional WebGL scenes. The low tier skips the finale. With reduced motion, data saving or no WebGL, the page keeps its portraits and review links. The old overnight-learning scene stays excluded because the app does not retrain itself.

## Tour and replay

All five players share the [playback controls](scrub.js). Focus the timeline to seek with the arrow keys, or use Home and End. Playback suspends outside the viewport. With reduced motion, the final frame stays visible until the viewer chooses to play.

The [source walkthrough](number-to-reason.js) uses three lossless WebP captures of Code OSS Web 1.151.0 at 1440 × 820. The editor frames total about 129 KB and load near the walkthrough. **Open in VS Code** opens [the repository in VS Code for the Web](https://vscode.dev/github/MalikAhed/stockthink/blob/main/backend/src/analyze.ts) in a separate tab. The page does not load an IDE or run a live engine during the tour.

The clip shows [analyze.ts](../../backend/src/analyze.ts) and two [example files](../../docs/example) from a real Scholar’s Mate review. Regenerate both with `npx vite-node self-improvement/eval/demo.ts /tmp/stockthink-example` using an empty destination. Before updating the captures, check the mating move and queen recapture against the board animation.

The finale’s [board builder](ender-board.js) maps a1–h8 to the painted squares inside the label strip. In a 960-pixel overhead render of the original mesh, the playing surface spans x = 58–902 and y = 64–896. Recalibrate these bounds when changing the mesh or texture. The knight uses its base center. After 8.O-O-O, White’s king should be on c1 and rook on d1.

In a Chromium software-rendered test at that scale, mean distance to the nearest square center across 64 markers fell from 41.5 to 1.6 pixels. Checking the files separately caught a reversed axis. Sharing textures among pieces reduced texture load calls from 86 to 20 for this position. A single height probe replaces 556 raycasts. These are setup counts and alignment measurements. Physical-device frame rates vary.

## First-screen measurements

A cold production build in headless Chromium with SwiftShader, 1440 × 900 viewport, device scale 1, dark theme and no scrolling gave the following results. The comparison uses the original landing revision `2449fcdb`. Third-party requests were blocked in both runs.

| Mode | Same-origin resources | Decoded bytes |
| --- | ---: | ---: |
| Original | 49 | 7,198,159 |
| Restored, live knight | 17 | ~992,000 |
| Restored, reduced motion | 9 | ~239,000 |

The live first screen loaded about 86% fewer decoded bytes. These are resource sizes, excluding the document, transfer encoding, subsequent scrolling and the analysis app. They do not measure frame rate or memory on a physical device.

## Verification

From the repository root, run `npm run build` and `npm run preview`. Open the preview at `/stockthink/` with caching disabled.

1. Stay at the top until `.portrait.knight.live` appears. The dark hero should fetch only the knight GLB and its normal and roughness maps. Check the link before the model loads.
2. Switch themes during loading, then reload. Verify the saved theme and a single knight. Block the GLB, disable WebGL or emulate reduced motion and check that all three portraits still appear on desktop.
3. Compare desktop, narrow portrait and short landscape. The wordmark should fit inside the card and the review link should remain visible.
4. Scroll through both game examples and the analysis walkthrough. Check the board, badges and final review link. Use `?perf=mid` on a WebGL test browser to exercise the gears and finale, or `?perf=min` for the fallback.

After a fresh load and before scrolling, run this in the browser console to repeat the resource measurement.

```js
const assets = performance.getEntriesByType('resource')
  .filter(resource => new URL(resource.name).origin === location.origin)
console.table({
  requests: assets.length,
  decodedBytes: assets.reduce((sum, resource) => sum + resource.decodedBodySize, 0)
})
```
