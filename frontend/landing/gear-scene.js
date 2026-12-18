import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { fpsGate, QUALITY, registerRenderer, sizeRenderer, onDemote } from './perf.js';
import { peakRadiance, studioLight } from './studio-light.js';

const TUNE = { tiltX:0.017, tiltY:0.192, sat:0.56, tint:'#d1e5ff', bright:2.00, rough:1.00, metal:1.00, env:2.00 };

const uSat = { value:TUNE.sat }, uTint = { value:new THREE.Color(TUNE.tint) }, uBright = { value:TUNE.bright };
function faceCameraWrap(model){
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3()), center = box.getCenter(new THREE.Vector3());
  model.position.sub(center);
  model.scale.setScalar(1/(Math.max(size.x,size.y,size.z)||1));
  const inner = new THREE.Group(); inner.add(model);
  if(size.y<=size.x && size.y<=size.z) inner.rotation.x=Math.PI/2;
  else if(size.x<=size.y && size.x<=size.z) inner.rotation.y=Math.PI/2;
  const outer = new THREE.Group(); outer.add(inner);
  return outer;
}
function convertMaterials(root){
  root.traverse(o=>{
    if(!o.isMesh) return;
    const s=o.material;
    const p=new THREE.MeshPhysicalMaterial({
      map:s.map||null, normalMap:s.normalMap||null, roughnessMap:s.roughnessMap||null,
      metalnessMap:s.metalnessMap||null, aoMap:s.aoMap||null,
      color:s.color?s.color.clone():new THREE.Color(0xffffff),
      metalness:TUNE.metal, roughness:TUNE.rough, envMapIntensity:TUNE.env * peakRadiance, clearcoat:0.25, clearcoatRoughness:0.35,
    });
    if(p.map) p.map.colorSpace=THREE.SRGBColorSpace;
    p.onBeforeCompile=(sh)=>{
      sh.uniforms.uSat=uSat; sh.uniforms.uTint=uTint; sh.uniforms.uBright=uBright;
      sh.fragmentShader=sh.fragmentShader
        .replace('#include <common>','#include <common>\nuniform float uSat;\nuniform vec3 uTint;\nuniform float uBright;')
        .replace('#include <map_fragment>',
          `#include <map_fragment>
           { float g=dot(diffuseColor.rgb,vec3(0.299,0.587,0.114));
             diffuseColor.rgb=mix(vec3(g),diffuseColor.rgb,uSat)*uTint*uBright; }`);
    };
    o.material=p;
  });
}

function makeLayer(canvas, environment){
  const renderer=new THREE.WebGLRenderer({canvas,antialias:QUALITY.antialias,alpha:true});
  registerRenderer(renderer);   // perf manager owns the pixel ratio (and can lower it live)
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=THREE.ACESFilmicToneMapping; renderer.toneMappingExposure=1.05;
  const scene=new THREE.Scene();
  const camera=new THREE.PerspectiveCamera(35,1,0.1,100); camera.position.set(0,0,12);
  scene.add(new THREE.HemisphereLight(0xffffff,0x12150e,0.6));
  const key=new THREE.DirectionalLight(0xffffff,2.4); key.position.set(4,6,8); scene.add(key);
  const grn=new THREE.DirectionalLight(0x8fe06a,1.0); grn.position.set(-5,2,-3); scene.add(grn);
  const cool=new THREE.DirectionalLight(0x9fb8d0,0.5); cool.position.set(-4,3,6); scene.add(cool);

  scene.environment = environment;
  new ResizeObserver(([{ contentRect: { width, height } }]) => {
    if (!width || !height) return;
    sizeRenderer(renderer, width, height);
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }).observe(canvas);
  return { renderer, scene, camera };
}

// Both scroll sections share one decoded model, material and environment.
// Only allocate a WebGL context for a layer that actually contains a gear.
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const model = loader.loadAsync(new URL('./models/gear.glb', import.meta.url).href).then(gltf => {
  const gear = faceCameraWrap(gltf.scene);
  convertMaterials(gear);
  return gear;
});

export async function mountGears(section, prefix, gears, spin) {
  const [gear, environment] = await Promise.all([model, studioLight]);
  const layers = new Map();
  const place = item => {
    if (!item.mesh) return;
    item.mesh.position.set(item.x, item.y, item.z);
    item.mesh.scale.setScalar(item.s);
  };
  function spawn(item) {
    const side = item.front ? 'front' : 'back';
    if (!layers.has(side)) {
      const canvas = section.querySelector('.' + prefix + '-' + side);
      layers.set(side, makeLayer(canvas, environment));
    }
    item.mesh = gear.clone(true);
    layers.get(side).scene.add(item.mesh);
    place(item);
  }
  gears.forEach(spawn);
  if (import.meta.env.DEV) {
    window[prefix === 'lg' ? 'stLogoGears' : 'stGears'] = {
      count: () => gears.length,
      get: i => {
        const { x, y, z, s, spin } = gears[i];
        return { x, y, z, s, spin };
      },
      set: (i, key, value) => { gears[i][key] = value; place(gears[i]); },
      alive: i => !!gears[i]?.mesh,
      del: i => { gears[i].mesh?.removeFromParent(); gears[i].mesh = null; },
      restore: i => { if (!gears[i].mesh) spawn(gears[i]); },
      isFront: i => !!gears[i]?.front,
      setFront: (i, value) => {
        const item = gears[i];
        item.front = !!value;
        if (item.mesh) { item.mesh.removeFromParent(); spawn(item); }
      },
    };
  }

  const gate = fpsGate();
  const motion = matchMedia('(prefers-reduced-motion: no-preference)');
  let visible = false, frame = 0;
  let lastDraw = 0, prevY = 0, direction = 1, idle = 1;
  function loop(now) {
    frame = requestAnimationFrame(loop);
    if (!gate()) return;
    const delta = scrollY - prevY;
    prevY = scrollY;
    const dt = Math.min(4, (now - lastDraw) / 16.667);
    lastDraw = now;
    if (delta) direction = Math.sign(delta);
    idle += ((delta ? 0 : 1) - idle) * (delta ? 0.6 : spin.resume);
    const angle = spin.idle * direction * idle * dt + delta * spin.scrollK;
    for (const item of gears) {
      if (!item.mesh) continue;
      const rotation = item.mesh.rotation;
      rotation.set(TUNE.tiltX, TUNE.tiltY, rotation.z + item.dir * item.spin * angle);
    }
    for (const { renderer, scene, camera } of layers.values()) renderer.render(scene, camera);
  }

  function sync() {
    if (visible && !document.hidden && motion.matches && QUALITY.gears) {
      if (frame) return;
      prevY = scrollY;
      lastDraw = performance.now();
      frame = requestAnimationFrame(loop);
    } else {
      cancelAnimationFrame(frame);
      frame = 0;
    }
  }
  document.addEventListener('visibilitychange', sync);
  motion.addEventListener('change', sync);
  onDemote(sync);
  new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting && entry.intersectionRatio > 0;
    sync();
  }, { threshold: [0, 0.001] }).observe(section);
}
