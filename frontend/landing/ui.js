const toggle = document.getElementById('navThemeToggle');
toggle.hidden = false;
function syncTheme() {
  const light = document.body.classList.contains('light');
  toggle.setAttribute('aria-label', light ? 'Use dark theme' : 'Use light theme');
  toggle.querySelector('.nav-toggle-icon').textContent = light ? '🌙' : '☀️';
  toggle.querySelector('.nav-toggle-label').textContent = light ? 'Dark' : 'Light';
  window.setHeroTheme?.(light);
}
toggle.addEventListener('click', () => {
  const light = document.body.classList.toggle('light');
  try { localStorage.setItem('st-theme', light ? 'light' : 'dark'); } catch {}
  syncTheme();
});
syncTheme();

// Only sample the moving badge strip while visible. The color transition takes
// half a second, so 8 updates/second suffice even on a 120 Hz display.
const why = document.getElementById('whyWord');
const badges = document.querySelectorAll('.chainb');
let timer;
function syncColor() {
  const { left, width } = why.getBoundingClientRect();
  const center = left + width / 2;
  let distance = Infinity;
  let color;
  for (const badge of badges) {
    const rect = badge.getBoundingClientRect();
    const d = Math.abs(rect.left + rect.width / 2 - center);
    if (d < distance) {
      color = badge.dataset.color;
      distance = d;
    }
  }
  if (color) why.style.color = color;
}
if (why && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  new IntersectionObserver(([entry]) => {
    clearInterval(timer);
    if (entry.isIntersecting) timer = setInterval(syncColor, 125);
  }).observe(why);
}
