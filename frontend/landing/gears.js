import { mountGears } from './gear-scene.js';

// ---- spin feel ----
// idle    = radians/frame of the always-on spin · scrollK = radians per px of scroll
// resume  = how fast idle fades back in after scrolling stops (0..1)
const SPIN={ idle:0.0025, scrollK:0.0018, resume:0.12 };

// ---- the gears (locked-in layout) ----
const GEARS=[
  { x:-2.15, y: 2.0, z:-0.6, s:2.4, dir: 1, spin:1.00, front:true },   // shifted left 0.4 — was covering the title text
  { x:-3.65, y: 2.35, z: 0.05, s:1.4, dir:-1, spin:1.30, front:true },
  { x:-6.35, y: 0.25, z: 4.0, s:2.7, dir:-1, spin:1.60, front:true },
  { x:-3.80, y: 1.12, z:-0.25, s:1.05, dir:-1, spin:1.40, front:true },
];

await mountGears(document.querySelector('.gearSec'), 'gear', GEARS, SPIN);
