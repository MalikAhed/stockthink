import { mountGears } from './gear-scene.js';

// ---- spin feel ----
// idle    = radians/frame of the always-on "processing" spin (cuts out while scrolling)
// scrollK = radians per px of scroll (gears track scroll speed + direction)
// resume  = how fast the idle spin fades back in after scrolling stops (0..1)
const SPIN = { idle:0.009, scrollK:0.0024, resume:0.12 };

// ---- the gears wrapped around the logo, clustered + meshed so it reads as an ENGINE.
// Mix of BIG and SMALL gears at DIFFERENT depths (z) split across the two layers (front:true → in
// front of the logo, false → behind). Neighbours spin opposite directions (dir) like a real gear
// train. x/y are world units (the logo spans roughly ±1.6); s = scale; spin = relative speed. ----
const LGEARS = [
  // user-tuned layout (baked 2026-06-17 via the Edit Interface) — 6 gears, mixed sizes/depths
  { x: 1.05, y: 1.30, z:-1.30, s:2.00, dir: 1, spin:0.85, front:false },  // big anchor, behind upper-right
  { x:-0.10, y: 1.45, z:-1.10, s:1.20, dir:-1, spin:1.05, front:false },  // behind, top-centre
  { x:-1.25, y:-0.95, z:-1.40, s:1.30, dir: 1, spin:1.40, front:true  },  // front, lower-left
  { x: 1.40, y: 0.10, z:-0.90, s:0.90, dir:-1, spin:1.70, front:false },  // behind, right
  { x:-0.30, y:-1.20, z:-2.70, s:0.95, dir:-1, spin:3.85, front:true  },  // front, fast spinner, lower-centre
  { x:-1.25, y:-0.15, z: 0.25, s:0.75, dir: 1, spin:2.35, front:true  },  // front, small, mid-left
];

await mountGears(document.querySelector('.sf-stage'), 'lg', LGEARS, SPIN);
