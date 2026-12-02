const frame = document.querySelector('#preview'), size = document.querySelector('#size');
let observer;
function measure() {
  const win = frame.contentWindow, root = frame.contentDocument?.documentElement;
  if (root) document.querySelector('#measurement').textContent = `Viewport ${win.innerWidth} px · page ${root.scrollWidth} px · ${root.scrollWidth <= win.innerWidth ? 'No horizontal page overflow' : 'OVERFLOW'}`;
}
frame.addEventListener('load', () => {
  observer?.disconnect(); observer = new ResizeObserver(measure); observer.observe(frame.contentDocument.documentElement); measure();
});
size.addEventListener('change', () => { frame.width = size.value; requestAnimationFrame(measure); });
