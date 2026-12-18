// Use one short-lived context to check WebGL support and renderer type.
// Software GL can still rotate the cropped knight, but the full-screen
// endgame and multiple gears would compete with scrolling on the CPU.
function detectTier() {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || navigator.connection?.saveData) return 'min';
  let gl;
  try {
    const canvas = document.createElement('canvas');
    gl = canvas.getContext('webgl2') || canvas.getContext('webgl');
    if (!gl) return 'min';
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
    if (/swiftshader|software|llvmpipe|microsoft basic|mesa offscreen/i.test(renderer)) return 'software';
    if (navigator.deviceMemory <= 2 || matchMedia('(pointer: coarse)').matches) return 'low';
    return (navigator.hardwareConcurrency || 4) <= 8 ? 'mid' : 'high';
  } catch {
    return 'min';
  } finally {
    gl?.getExtension('WEBGL_lose_context')?.loseContext();
  }
}

// Limit the drawing buffer, preserving the CSS size and the camera framing.
const PRESETS = {
  min:      { dpr: 1,    maxPixels: 350_000,   antialias: false, fpsCap: 24, hero: false, gears: false, cinema: false },
  software: { dpr: 1,    maxPixels: 350_000,   antialias: false, fpsCap: 24, hero: true,  gears: false, cinema: false },
  low:      { dpr: 1,    maxPixels: 680_000,   antialias: false, fpsCap: 30, hero: true,  gears: true,  cinema: false },
  mid:      { dpr: 1.25, maxPixels: 1_450_000, antialias: false, fpsCap: 36, hero: true,  gears: true,  cinema: true },
  high:     { dpr: 1.5,  maxPixels: 2_500_000, antialias: true,  fpsCap: 45, hero: true,  gears: true,  cinema: true },
};

// `?perf=high|mid|low|min` forces a tier — for testing/debugging on a specific device.
function tierOverride() {
  try { const p = new URLSearchParams(location.search).get('perf'); if (Object.hasOwn(PRESETS, p)) return p; } catch (e) {}
  return null;
}
const _tier = tierOverride() || detectTier();
export const QUALITY = { tier: _tier, ...PRESETS[_tier] };
// expose for debugging — check `__perf.tier` in the console to see what the device was classified as
try { window.__perf = QUALITY; } catch (e) {}

// ---- renderer registry (so the watchdog can change pixel ratio live — runtime-safe, unlike MSAA) --
const _renderers = new Set();
const _rendererSizes = new WeakMap();
export function registerRenderer(renderer) {
  _renderers.add(renderer);
  try { renderer.setPixelRatio(Math.min(devicePixelRatio, QUALITY.dpr)); } catch (e) {}
  return renderer;
}
function rendererDpr(width, height) {
  const requested = Math.min(devicePixelRatio || 1, QUALITY.dpr);
  const byPixels = Math.sqrt(QUALITY.maxPixels / Math.max(1, width * height));
  return Math.max(0.55, Math.min(requested, byPixels));
}
// The only supported resize path for live landing-page renderers. CSS still receives the full requested
// size; only the internal drawing buffer is capped, so composition and layout remain pixel-identical.
export function sizeRenderer(renderer, width, height, updateStyle = false) {
  const w = Math.max(1, Math.round(width));
  const h = Math.max(1, Math.round(height));
  _rendererSizes.set(renderer, { width: w, height: h, updateStyle });
  try {
    renderer.setPixelRatio(rendererDpr(w, h));
    renderer.setSize(w, h, updateStyle);
  } catch (e) {}
}
function applyDprToAll() {
  _renderers.forEach((r) => {
    const s = _rendererSizes.get(r);
    if (s) sizeRenderer(r, s.width, s.height, s.updateStyle);
    else { try { r.setPixelRatio(Math.min(devicePixelRatio, QUALITY.dpr)); } catch (e) {} }
  });
}
function applyLiteClasses() {
  const b = document.body;
  b.classList.toggle('no-hero', !QUALITY.hero);
  b.classList.toggle('lite-gears', !QUALITY.gears);
  b.classList.toggle('lite-cinema', !QUALITY.cinema);
}

// ---- graduated demotion LADDER, now RECOVERABLE --------------------------------------------------
// Each rung applies the next-cheapest relief, in the user's priority order:
// lower DPR → drop the hovering hero → lower DPR → drop the story → lower DPR → drop the gears (last).
// The old watchdog was ONE-WAY: two janky seconds (a fast scroll flick, a lazy GLB parse, a GC pause)
// permanently killed the hero, then the coach cinematic, then the gears until a refresh — the reported
// "3D vanishes until I reload" bugs. Now the level is a NUMBER on this ladder: demote() steps down,
// promote() steps back UP once frames have been clean for a sustained stretch, re-deriving QUALITY
// from the boot preset each time so the two directions can never drift apart.
const _boot = { dpr: QUALITY.dpr, maxPixels: QUALITY.maxPixels, fpsCap: QUALITY.fpsCap, hero: QUALITY.hero, cinema: QUALITY.cinema, gears: QUALITY.gears };
const LADDER = [
  (q) => { q.dpr = Math.min(q.dpr, 1.0); },
  (q) => { q.hero = false; },                                        // drop the hovering first
  (q) => { q.dpr = Math.min(q.dpr, 0.8); q.fpsCap = Math.min(q.fpsCap, 30); },
  (q) => { q.cinema = false; },                                      // then the story
  (q) => { q.dpr = Math.min(q.dpr, 0.6); q.fpsCap = Math.min(q.fpsCap, 24); },
  (q) => { q.gears = false; },                                       // spinning gears dropped last
];
const _demoteCbs = [];
export function onDemote(cb) { _demoteCbs.push(cb); }
let _level = 0;
function applyLevel(dir, reason) {
  QUALITY.dpr = _boot.dpr; QUALITY.maxPixels = _boot.maxPixels; QUALITY.fpsCap = _boot.fpsCap;
  QUALITY.hero = _boot.hero; QUALITY.cinema = _boot.cinema; QUALITY.gears = _boot.gears;
  for (let i = 0; i < _level; i++) LADDER[i](QUALITY);
  applyDprToAll();
  applyLiteClasses();
  _demoteCbs.forEach((cb) => { try { cb(QUALITY); } catch (e) {} });
  try { console.warn(`[perf] ${dir} (${reason}) → level ${_level}/${LADDER.length} dpr=${QUALITY.dpr} hero=${QUALITY.hero} cinema=${QUALITY.cinema} gears=${QUALITY.gears}`); } catch (e) {}
}
function demote(reason) {
  if (_level >= LADDER.length) return false;
  _level++; applyLevel('demote', reason);
  return true;
}
function promote(reason) {
  if (_level <= 0) return false;
  _level--; applyLevel('promote', reason);
  return true;
}

// ---- adaptive FPS watchdog (two-way) ---------------------------------------------------------------
// Counts dropped frames (interval > 34ms ≈ slower than 30fps) over rolling ~1s windows.
// DOWN: 3 consecutive bad windows → one demotion + a cooldown so the relief can take effect.
// UP:   `goodNeeded` consecutive clean windows → one promotion back toward the boot tier. If a promotion
//       is quickly followed by another demotion (a flap — the device really can't afford that level),
//       goodNeeded doubles, so an overloaded GPU settles instead of oscillating.
// Windows judged while the user is FLICK-scrolling need a much worse ratio to count as bad: fast wheel
// flicks always drop frames (layout + compositing, not the GPU), and demoting 3D for that is what made
// scenes vanish. Hidden-tab windows are discarded entirely (rAF is throttled to a crawl there).
export function startWatchdog() {
  applyLiteClasses();                          // reflect the boot tier immediately
  if (QUALITY.tier === 'min') return;
  let winStart = performance.now(), last = winStart, frames = 0, dropped = 0;
  let badStreak = 0, goodStreak = 0, cooldownUntil = 0;
  let goodNeeded = 5, lastPromoteAt = -1e9;
  let winScroll = 0, lastY = scrollY;
  // No permanent polling loop at the top of the page. Sample during
  // interaction and while a continuously rendered scene is on screen.
  const continuous = new Set();
  let frame = 0;
  let until = 0;
  function wake() {
    until = performance.now() + 1800;
    if (frame || document.hidden) return;
    winStart = last = performance.now();
    frames = dropped = winScroll = badStreak = 0;
    lastY = scrollY;
    frame = requestAnimationFrame(tick);
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (entry.isIntersecting) continuous.add(entry.target);
      else continuous.delete(entry.target);
    }
    wake();
  });
  if (QUALITY.gears) document.querySelectorAll('.gearSec, .sf-stage').forEach(el => observer.observe(el));
  if (QUALITY.cinema) observer.observe(document.querySelector('section.ender'));
  document.addEventListener('visibilitychange', wake);
  addEventListener('pointermove', wake, { passive: true });
  addEventListener('scroll', wake, { passive: true });
  function tick(now) {
    frame = 0;
    if (document.hidden || (!continuous.size && now > until && !_level)) return;
    frame = requestAnimationFrame(tick);
    const dt = now - last; last = now;
    const y = scrollY; winScroll += Math.abs(y - lastY); lastY = y;
    frames++; if (dt > 34) dropped++;
    if (now - winStart < 1000) return;
    const ratio = dropped / Math.max(1, frames);
    const flicking = winScroll > innerHeight * 1.2;   // >1.2 viewports/sec = a flick, not browsing
    winStart = now; frames = 0; dropped = 0; winScroll = 0;
    if (document.hidden) { badStreak = 0; return; }
    if (now < cooldownUntil) return;
    if (ratio > (flicking ? 0.6 : 0.3)) {
      goodStreak = 0;
      if (++badStreak >= 3) {
        badStreak = 0;
        if (demote('sustained jank')) {
          cooldownUntil = now + 3000;
          if (now - lastPromoteAt < 15000) goodNeeded = Math.min(goodNeeded * 2, 48);   // flap → back off
        }
      }
    } else {
      badStreak = 0;
      if (ratio < 0.12 && !flicking && ++goodStreak >= goodNeeded) {
        goodStreak = 0;
        if (promote('recovered')) { lastPromoteAt = now; cooldownUntil = now + 2500; }
      }
    }
  }
  wake();
}

// ---- fps gate (reads the LIVE cap, so demotion tightens every loop at once) -----------------------
export function fpsGate() {
  let last = -1e9;
  return function gate() {
    const now = performance.now();
    if (now - last < 1000 / QUALITY.fpsCap) return false;
    last = now;
    return true;
  };
}
