import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { QUALITY, onDemote, registerRenderer, sizeRenderer } from './perf.js';
import { peakRadiance, studioLight } from './studio-light.js';

const canvas = document.getElementById('c');
const slot = canvas.parentElement;
const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: QUALITY.antialias });
registerRenderer(renderer);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(34, 1440 / 900, 0.1, 100);
// The poster, CSS slot and camera share this framing. Nothing outside the
// central 480 × 738 region of the original composition needs a drawing buffer.
camera.setViewOffset(1440, 900, 540, 45, 480, 738);
const transform = {
  posX: 0.35, posY: 1.8, posZ: 1.7, scale: 0.7,
  rotX: 0, rotY: 2.62, rotZ: 0, camZ: 10.3, fov: 34,
};
const key = new THREE.DirectionalLight(0xffffff);
const rim = new THREE.DirectionalLight(0xfdb153);
const fill = new THREE.DirectionalLight(0x9fb8d0);
key.position.set(5, 7, 7);
rim.position.set(-4, 1, -3);
fill.position.set(-5, 3, 4);
scene.add(new THREE.HemisphereLight(0xffffff, 0x141414, 0.5), key, rim, fill);

const textures = new THREE.TextureLoader();
const assets = window.PIECES.knight;
async function loadMap(url) {
  const map = await textures.loadAsync(url);
  map.flipY = false;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  return map;
}

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const [{ scene: model }, environment, normalMap, roughnessMap] = await Promise.all([
  loader.loadAsync(assets.glb), studioLight, loadMap(assets.nrm), loadMap(assets.mr),
]);

scene.environment = environment;

const bounds = new THREE.Box3().setFromObject(model);
model.scale.setScalar(4.6 / (bounds.max.y - bounds.min.y));
model.position.y = -2.3;
model.rotation.y = Math.PI / 2;
const knight = new THREE.Group();
knight.add(model);
scene.add(knight);

const motion = matchMedia('(prefers-reduced-motion: no-preference)');
let visible = false;
let ready = false;
let frame = 0;
let last = 0;
let dirty = true;
let x = 0, y = 0, targetX = 0, targetY = 0;
function canDraw() {
  return ready && visible && QUALITY.hero && motion.matches && !document.hidden &&
    !renderer.getContext().isContextLost();
}
function draw(now) {
  frame = 0;
  if (!canDraw()) return;
  // CSS owns the continuous float. Only animate the mesh on arrival and
  // during pointer input. Hold the last frame without redrawing when idle.
  if (now - last >= 1000 / QUALITY.fpsCap - 1) {
    const step = 1 - Math.exp(-Math.min(now - last, 100) / 180);
    last = now;
    x += step * (targetX - x);
    y += step * (targetY - y);
    const t = transform;
    knight.position.set(t.posX, t.posY, t.posZ);
    knight.rotation.set(t.rotX + y * 0.1, t.rotY + x * 0.22, t.rotZ);
    knight.scale.setScalar(t.scale);
    camera.position.set(x * 0.5, -y * 0.35, t.camZ);
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
    if (dirty) slot.classList.add('live');
    dirty = false;
  }
  if (dirty || Math.abs(x - targetX) + Math.abs(y - targetY) > 0.002) {
    frame = requestAnimationFrame(draw);
  }
}
function wake() {
  if (!canDraw()) return;
  dirty = true;
  if (!frame) frame = requestAnimationFrame(draw);
}
function positionCamera() {
  camera.fov = transform.fov;
  camera.updateProjectionMatrix();
  wake();
}
positionCamera();
if (import.meta.env.DEV) {
  window.getPieceTransform = () => ({ ...transform });
  window.setPieceTransform = (key, value) => { transform[key] = value; positionCamera(); };
}
new ResizeObserver(() => {
  sizeRenderer(renderer, slot.clientWidth, slot.clientHeight);
  wake();
}).observe(slot);
new IntersectionObserver(([entry]) => {
  visible = entry.isIntersecting;
  wake();
}).observe(slot);
addEventListener('pointermove', event => {
  if (!visible || !event.isPrimary || event.pointerType === 'touch') return;
  targetX = 2 * event.clientX / innerWidth - 1;
  targetY = 2 * event.clientY / innerHeight - 1;
  wake();
}, { passive: true });
document.addEventListener('pointerleave', () => { targetX = targetY = 0; wake(); });
document.addEventListener('visibilitychange', wake);
motion.addEventListener('change', wake);
onDemote(wake);
canvas.addEventListener('webglcontextlost', () => slot.classList.remove('live'));
canvas.addEventListener('webglcontextrestored', wake);

let material;
let baseMap;
let generation = 0;
async function setTheme(light) {
  const current = ++generation;
  ready = false;
  slot.classList.remove('live');
  let map = null;
  if (light) {
    // Dark mode needs only the surface maps. Share pending requests across
    // quick theme switches, but only let the last switch change the scene.
    baseMap ??= loadMap(assets.base).catch(error => { baseMap = null; throw error; });
    map = await baseMap;
    map.colorSpace = THREE.SRGBColorSpace;
  }
  if (current !== generation) return;
  renderer.toneMappingExposure = light ? 2.2 : 0.96;
  key.intensity = light ? 6 : 3.2;
  rim.intensity = light ? 3.05 : 1.6;
  fill.intensity = light ? 3 : 0.8;
  material?.dispose();
  material = new THREE.MeshStandardMaterial({
    normalMap, roughnessMap, roughness: 1,
    color: light ? 0x161616 : new THREE.Color(0.82, 0.77, 0.66),
    map,
    metalness: light ? 0 : 0.32,
    envMapIntensity: peakRadiance * (light ? 0.98 : 1.6),
  });
  model.traverse(node => { if (node.isMesh) node.material = material; });
  ready = true;
  wake();
}
window.setHeroTheme = light => setTheme(light).catch(error => console.warn('Using knight portrait', error));
window.setHeroTheme(document.body.classList.contains('light'));
