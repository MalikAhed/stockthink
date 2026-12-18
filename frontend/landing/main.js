// The HTML, fonts and static frames are independent of WebGL startup.
import './ui.js';
import './scroll-engine.js';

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
  if (navigator.connection?.saveData || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const { QUALITY, startWatchdog } = await import('./perf.js');
  if (!QUALITY.hero) return;
  await import('./pieces.js');
  startWatchdog();
  near('.portrait.knight', () => import('./scene.js'), 0);
  if (QUALITY.gears) {
    near('.gearSec', () => import('./gears.js'));
    near('.sf-stage', () => import('./logoGears.js'));
  }
  if (QUALITY.cinema) {
    near('section.ender', async () => {
      try {
        const { enderReady } = await import('./ender.js');
        await enderReady;
      } catch (error) {
        document.querySelector('section.ender').hidden = true;
        throw error;
      }
    }, 2);
  }
}

// Let the entrance animation finish before probing WebGL. Its final frame
// is also the placeholder shown while a slow network delivers the mesh.
const entrance = document.querySelector('.portrait.knight').getAnimations?.() || [];
Promise.allSettled(entrance.filter(a => a.animationName === 'grow').map(a => a.finished))
  .then(startPresentation)
  .catch(error => console.warn('Using static chess pieces', error));

if (import.meta.env.DEV && new URLSearchParams(location.search).has('edit')) {
  import('./editor/editor.js');
}
