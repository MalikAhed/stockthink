// The headline, review links and piece portraits work before any scripts load.
// Demo timelines and the optional WebGL presentation have separate load budgets.
import './ui.js';
import './scroll-engine.js';

window.HERO_READY = true;
const mode = document.querySelector('.mode');
const cinematic = new URLSearchParams(location.search).get('view') === '3d';
const presentation = matchMedia('(min-aspect-ratio: 6/5) and (min-width: 860px) and (min-height: 540px) and (prefers-reduced-motion: no-preference)');
presentation.addEventListener('change', () => { mode.hidden = !presentation.matches && !cinematic; });
if (presentation.matches || cinematic) {
  mode.hidden = false;
  if (cinematic) {
    mode.href = './';
    mode.textContent = 'Exit 3D';
  }
}

function near(selector, load, screensAhead = 1) {
  const section = document.querySelector(selector);
  if (!section) return;
  const observer = new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    load().catch(error => console.warn('Optional landing demo unavailable', error));
  }, { rootMargin: Math.round(innerHeight * screensAhead) + 'px 0px' });
  observer.observe(section);
}

// Also handle deep links, restored scroll positions and jumps past the first demo.
function loadDemos() {
  import('./sections.js').catch(error => console.warn('Landing demos unavailable', error));
}
if (location.hash || scrollY > 0) loadDemos();
else addEventListener('scroll', loadDemos, { passive: true, once: true });
near('#n2rFit', () => import('./number-to-reason.js'));

async function startPresentation() {
  const { QUALITY, startWatchdog } = await import('./perf.js');
  if (!QUALITY.hero) {
    mode.textContent = '3D unavailable · Exit';
    return;
  }
  await import('./pieces.js');
  await import('./scene.js');
  document.body.classList.add('live-hero');
  startWatchdog();
  if (QUALITY.gears) {
    near('.gearSec', () => import('./gears.js'));
    near('.sf-stage', () => import('./logoGears.js'));
  }
  if (QUALITY.cinema) {
    near('section.ender', async () => {
      const { enderReady } = await import('./ender.js');
      await enderReady;
    }, 2);
  }
}

if (cinematic && presentation.matches) {
  startPresentation().catch(error => {
    mode.textContent = '3D unavailable · Exit';
    document.body.classList.add('lite-cinema', 'lite-gears');
    console.warn('Using the static presentation', error);
  });
}

if (import.meta.env.DEV && new URLSearchParams(location.search).has('edit')) {
  import('./editor/editor.js');
}
