/** A closed knight tour on the perimeter of a 3×3 board. */
const ring = [[0, 0], [2, 1], [0, 2], [1, 0], [2, 2], [0, 1], [2, 0], [1, 2]];
let timer: ReturnType<typeof setInterval> | undefined;

export function startLoader(board: HTMLElement): void {
  stopLoader();
  board.classList.add('cg-wrap');
  const knight = document.createElement('piece');
  knight.className = 'loader-knight black knight';
  board.replaceChildren(knight);
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  let i = 0;
  timer = setInterval(() => {
    if (document.hidden) return;
    const [x, y] = ring[++i % ring.length];
    knight.style.transform = `translate(${100 * x}%, ${100 * y}%)`;
  }, 640);
}

export function stopLoader(): void {
  clearInterval(timer);
  timer = undefined;
}
