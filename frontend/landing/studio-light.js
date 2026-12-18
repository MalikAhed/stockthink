import * as THREE from 'three';

const lightmapUrl = new URL('./posters/lightmap.svg', import.meta.url).href;

// Three's RoomEnvironment prefiltered at 128px per face, sigma 0.04.
// The atlas stores linear radiance divided by its peak, then encoded as
// sRGB. Multiply the material's envMapIntensity by that peak at draw time.
export const peakRadiance = 66.5;
export const studioLight = new THREE.TextureLoader().loadAsync(lightmapUrl).then(map => {
  map.flipY = false;
  map.colorSpace = THREE.SRGBColorSpace;
  map.mapping = THREE.CubeUVReflectionMapping;
  map.generateMipmaps = false;
  map.minFilter = THREE.LinearFilter;
  return map;
});
