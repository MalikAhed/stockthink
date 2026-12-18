// Offline build, run from the repository root. Always start from the original
// unmodified assets so repeated builds never simplify or encode the same file twice.
// work=$(mktemp -d)
// git archive 2449fcdb frontend/public/landing/{models,textures} frontend/landing/models | tar -x -C "$work"
// cp self-improvement/scripts/optimize-landing.mjs "$work/"
// npm install --prefix "$work" meshoptimizer@1.3.0 sharp@0.35.6
// node "$work/optimize-landing.mjs" "$work/frontend" "$work/result"
// Review the generated files in $work/result before copying them into frontend/.
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';

const [, , source, out] = process.argv;
assert.notEqual(resolve(source), resolve(out));
await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
for (const dir of ['public/landing/models', 'public/landing/textures', 'landing/models']) mkdirSync(resolve(out, dir), { recursive: true });

const ext = 'EXT_meshopt_compression';
const align = n => (n + 3) & ~3;
function chunk(bytes, type, fill = 0) {
  const data = Buffer.alloc(8 + align(bytes.length), fill);
  data.writeUInt32LE(data.length - 8);
  data.writeUInt32LE(type, 4);
  data.set(bytes, 8);
  return data;
}
function encodeGlb(json, payload) {
  const header = Buffer.from('676c54460200000000000000', 'hex');
  const doc = chunk(Buffer.from(JSON.stringify(json)), 0x4e4f534a, 32);
  const glb = Buffer.concat([header, doc, chunk(payload, 0x004e4942)]);
  glb.writeUInt32LE(glb.length, 8);
  return glb;
}

// Each original has one mesh with float positions, signed byte normals, UVs,
// and 16-bit triangle indices. The landing page supplies materials separately.
async function optimize(glb, name, embedded = false) {
  const end = 20 + glb.readUInt32LE(12);
  const json = JSON.parse(glb.subarray(20, end));
  const binary = glb.subarray(end + 8);
  assert.equal(json.meshes.length, 1);
  assert.equal(json.images.length, 3);
  assert.deepEqual(json.accessors.map(a => a.componentType), [5126, 5120, 5126, 5123]);
  const originalViews = json.bufferViews;
  const views = json.accessors.map(a => originalViews[a.bufferView]);
  const decode = (i, filter = true) => {
    const view = views[i];
    const e = view.extensions[ext];
    const bytes = new Uint8Array(view.byteLength);
    const packed = binary.subarray(e.byteOffset, e.byteOffset + e.byteLength);
    MeshoptDecoder.decodeGltfBuffer(bytes, e.count, e.byteStride, packed, e.mode, filter ? e.filter : undefined);
    return bytes.buffer;
  };
  const p = new Float32Array(decode(0));
  const n = new Int8Array(decode(1));
  const uv = new Float32Array(decode(2));
  const indices = Uint32Array.from(new Uint16Array(decode(3)));
  const count = p.length / 3;
  const attrs = new Float32Array(count * 5);
  const lock = new Uint8Array(count);
  // Recalculate from decoded values. The original accessor bounds predate quantization.
  const bounds = json.accessors[0];
  for (let j = 0; j < 3; ++j) {
    const values = p.filter((_, i) => i % 3 === j);
    bounds.min[j] = Math.min(...values);
    bounds.max[j] = Math.max(...values);
  }
  for (let i = 0; i < count; ++i) {
    for (let j = 0; j < 3; ++j) {
      attrs[i * 5 + j] = n[i * 4 + j] / 127;
      const val = p[i * 3 + j];
      if (val === bounds.min[j] || val === bounds.max[j]) lock[i] = 1;
    }
    attrs.set(uv.subarray(i * 2, i * 2 + 2), i * 5 + 3);
  }
  const hero = name === 'knight' || name === 'gear';
  const [reduced, error] = MeshoptSimplifier.simplifyWithAttributes(
    indices, p, 3, attrs, 5, [.18, .18, .18, .35, .35], lock,
    Math.floor(indices.length / 3 * (hero ? .62 : .43)) * 3, hero ? .002 : .004,
    ['PreserveFolds']
  );
  const [remap, used] = MeshoptEncoder.reorderMesh(reduced, true, true);
  // Reorder packed attributes without re-quantizing any retained vertex.
  const streams = views.slice(0, 3).map((view, i) => {
    const raw = new Uint8Array(decode(i, false));
    const stride = view.byteStride;
    const packed = new Uint8Array(used * stride);
    for (let v = 0; v < remap.length; ++v) {
      if (remap[v] === 0xffffffff) continue;
      packed.set(raw.subarray(v * stride, (v + 1) * stride), remap[v] * stride);
    }
    return packed;
  });
  streams.push(new Uint8Array(Uint16Array.from(reduced).buffer));
  if (!embedded) {
    delete json.images;
    delete json.materials;
    delete json.textures;
    delete json.meshes[0].primitives[0].material;
  }
  json.asset.generator = 'StockThink / meshoptimizer 1.3.0';
  json.nodes[0].name = name;
  json.bufferViews = views;
  let offset = 0, fallbackOffset = 0;
  const payload = streams.map((bytes, i) => {
    const view = views[i];
    const e = view.extensions[ext];
    const elements = bytes.length / e.byteStride;
    const data = MeshoptEncoder.encodeGltfBuffer(bytes, elements, e.byteStride, e.mode);
    Object.assign(e, { count: elements, byteOffset: offset, byteLength: data.length });
    Object.assign(view, { byteOffset: fallbackOffset, byteLength: bytes.length });
    Object.assign(json.accessors[i], { count: elements, bufferView: i });
    offset += align(data.length);
    fallbackOffset += align(bytes.length);
    const buf = Buffer.alloc(align(data.length));
    buf.set(data);
    return buf;
  });
  json.buffers[0].byteLength = offset;
  json.buffers[1].byteLength = fallbackOffset;
  // The gears keep their embedded material, unlike the themed chess pieces.
  if (embedded) {
    for (const image of json.images) {
      const { byteOffset, byteLength } = originalViews[image.bufferView];
      const pixels = binary.subarray(byteOffset, byteOffset + byteLength);
      const jpg = await sharp(pixels).resize(512, 512)
        .jpeg({ quality: 90, chromaSubsampling: '4:4:4', mozjpeg: true }).toBuffer();
      image.bufferView = views.length;
      views.push({ buffer: 0, byteOffset: offset, byteLength: jpg.length });
      payload.push(jpg, Buffer.alloc(align(jpg.length) - jpg.length));
      offset += align(jpg.length);
    }
    json.buffers[0].byteLength = offset;
  }
  const encoded = encodeGlb(json, Buffer.concat(payload));
  console.log(name, 'triangles', indices.length / 3, '→', reduced.length / 3, 'error', error.toFixed(6),
    'vertices', count, '→', used, 'bytes', glb.length, '→', encoded.length);
  return encoded;
}

for (const piece of ['knight', 'bishop', 'rook', 'king', 'queen', 'pawn', 'board']) {
  const name = piece === 'board' ? 'chess-board' : piece;
  const path = 'public/landing/models/' + name + '.glb';
  writeFileSync(resolve(out, path), await optimize(readFileSync(resolve(source, path)), name));
  for (const map of piece === 'board' ? ['base', 'mr'] : ['base', 'mr', 'nrm']) {
    const file = 'public/landing/textures/' + piece + '_' + map + '.jpg';
    const size = piece === 'knight' || (piece === 'board' && map === 'base') ? 1024 : 512;
    await sharp(resolve(source, file)).resize(size, size)
      .jpeg({ quality: map === 'base' ? 87 : 91, chromaSubsampling: '4:4:4', mozjpeg: true })
      .toFile(resolve(out, file));
  }
}

const gear = 'landing/models/gear.glb';
writeFileSync(resolve(out, gear), await optimize(readFileSync(resolve(source, gear)), 'gear', true));
