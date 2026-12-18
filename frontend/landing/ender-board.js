// Finale board builder — the basement endgame. Ports buildBoardScene from
// '3D assets/black-chess-basement (3).html', but with two differences from coach-board.js:
//   1. pieces are placed from a FEN (not the default LAYOUT) — we open on Réti–Tartakower
//      after 8.O-O-O, the position right before the blunder.
//   2. every piece stays its OWN THREE.Group (NOT merged), kept in a Map keyed by square,
//      so each one can be glided, glowed and toppled independently during the cinematic.
// Returns { root, pieces, GRID, squareXYZ, tableTopY }. The scene adds `root`.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
// Pieces + board are real URL files (window.PIECES / window.BOARD3D from pieces.js) — the same assets
// the hero already loads and caches. We pull ONLY the piece types this FEN needs, not a 6.8 MB blob.

const FEN_TO_TYPE = { k: 'king', q: 'queen', r: 'rook', b: 'bishop', n: 'knight', p: 'pawn' };
const FILES = 'abcdefgh';

// Only the emissive material changes per piece. All pieces of the same
// type can use one copy of each immutable map, including both MR channels.
function loadMaps(asset, loader) {
  const load = uri => {
    const map = loader.load(uri);
    map.flipY = false;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = 8;
    return map;
  };
  const base = load(asset.base);
  base.colorSpace = THREE.SRGBColorSpace;
  return { base, mr: load(asset.mr), nrm: asset.nrm ? load(asset.nrm) : null };
}
function pieceMaterial({ base, nrm, mr }, army) {
  const dark = army === 'black';
  return new THREE.MeshStandardMaterial({
    map: dark ? base : null, normalMap: nrm, roughnessMap: mr, metalnessMap: dark ? mr : null,
    color: dark ? new THREE.Color(0.2, 0.2, 0.2) : new THREE.Color(0.82, 0.77, 0.66),
    roughness: dark ? 1 : 0.3, metalness: dark ? 1 : 0.05, envMapIntensity: dark ? 1 : 0.9,
  });
}

// FEN placement field -> [{ square, type, army }]
function parseFen(fen) {
  const rows = fen.split(' ')[0].split('/');
  const out = [];
  for (let r = 0; r < 8; r++) {
    const rank = 8 - r;            // FEN row 0 is rank 8
    let file = 0;
    for (const ch of rows[r]) {
      if (/\d/.test(ch)) { file += +ch; continue; }
      const army = ch === ch.toUpperCase() ? 'white' : 'black';
      out.push({ square: FILES[file] + rank, type: FEN_TO_TYPE[ch.toLowerCase()], army });
      file++;
    }
  }
  return out;
}

export async function buildEnderBoard(fen, tableTopY = -0.80) {
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  await MeshoptDecoder.ready;
  const BOARD = window.BOARD3D, A = window.PIECES;       // real URL files (loaded + cached on demand)
  const textures = new THREE.TextureLoader();
  const slots = parseFen(fen);
  const types = [...new Set(slots.map(p => p.type))];
  const maps = new Map(types.map(type => [type, loadMaps(A[type], textures)]));
  const boardMaps = loadMaps(BOARD, textures);
  const [bg, ...models] = await Promise.all([BOARD, ...types.map(type => A[type])].map(asset => loader.loadAsync(asset.glb)));
  const root = new THREE.Group();

  // ---- board (identical orientation/fit logic to the source scene) ----
  const boardMat = new THREE.MeshStandardMaterial({
    map: boardMaps.base, roughnessMap: boardMaps.mr,
    roughness: 0, metalness: 0.0, envMapIntensity: 0,
  });
  const bm = bg.scene; bm.traverse((o) => { if (o.isMesh) { o.material = boardMat; o.receiveShadow = true; o.castShadow = true; } });
  let rb = new THREE.Box3().setFromObject(bm); const rs = rb.getSize(new THREE.Vector3());
  bm.position.sub(rb.getCenter(new THREE.Vector3()));
  const board = new THREE.Group(); board.add(bm);
  const thin = (rs.x <= rs.y && rs.x <= rs.z) ? 'x' : (rs.y <= rs.x && rs.y <= rs.z) ? 'y' : 'z';
  if (thin === 'x') board.rotation.z = Math.PI / 2; else if (thin === 'z') board.rotation.x = -Math.PI / 2;
  board.rotation.y += Math.PI / 2;       // files (a–h) face the players
  let fb = new THREE.Box3().setFromObject(board); const fs = fb.getSize(new THREE.Vector3());
  const BOARD_W = 4.2; const foot = Math.max(fs.x, fs.z) || 1;
  board.scale.setScalar(BOARD_W / foot);
  let gb = new THREE.Box3().setFromObject(board); const gc = gb.getCenter(new THREE.Vector3());
  board.position.x -= gc.x; board.position.z -= gc.z - 0.1;
  board.position.y += tableTopY - gb.min.y;   // rest board bottom on the table top
  root.add(board);

  const finalBox = new THREE.Box3().setFromObject(board); const finalSize = finalBox.getSize(new THREE.Vector3());
  const topY = finalBox.max.y;
  const cx = (finalBox.min.x + finalBox.max.x) / 2, cz = (finalBox.min.z + finalBox.max.z) / 2;

  // The squares are painted on the flat top. Their boundaries in a 960px
  // orthographic view of chess-board.glb span x=58..902 and y=64..896.
  // The label strip is also flat, so probing for height changes includes
  // the strip. From White's seat (-Z), a1 is on the left (+X).
  const stepX = -finalSize.x * (844 / 960) / 8;
  const stepZ = finalSize.z * (832 / 960) / 8;
  board.updateMatrixWorld(true);
  const ray = new THREE.Raycaster(new THREE.Vector3(cx, topY + 1, cz), new THREE.Vector3(0, -1, 0));
  const y = ray.intersectObject(board, true)[0]?.point.y ?? topY;
  const GRID = { x0: cx - 3.5 * stepX, z0: cz - 3.5 * stepZ, stepX, stepZ, y };
  const squareXYZ = sq => new THREE.Vector3(
    GRID.x0 + FILES.indexOf(sq[0]) * stepX, y - 0.002, GRID.z0 + (Number(sq[1]) - 1) * stepZ,
  );

  const GEO = {};
  models.forEach(({ scene }, i) => {
    const box = new THREE.Box3().setFromObject(scene);
    const center = box.getCenter(new THREE.Vector3());
    // The knight's muzzle projects beyond its base. Center its footprint.
    if (types[i] === 'knight') center.z = 0.012;
    scene.position.set(-center.x, -box.min.y, -center.z);
    GEO[types[i]] = scene;
  });

  const KING_H = 0.85;
  const pieces = new Map();
  for (const slot of slots) {
    const P = A[slot.type];
    const inst = GEO[slot.type].clone(true);
    const mat = pieceMaterial(maps.get(slot.type), slot.army);
    inst.traverse((o) => { if (o.isMesh) { o.material = mat; o.castShadow = true; o.receiveShadow = true; } });
    const wrap = new THREE.Group(); wrap.add(inst);
    wrap.scale.setScalar(KING_H * P.ratio);
    if (slot.type === 'knight') wrap.rotation.y = slot.army === 'white' ? Math.PI : 0;
    wrap.position.copy(squareXYZ(slot.square));
    wrap.userData = { type: slot.type, army: slot.army, square: slot.square, material: mat };
    root.add(wrap);
    pieces.set(slot.square, wrap);
  }

  return { root, pieces, GRID, squareXYZ, tableTopY };
}
