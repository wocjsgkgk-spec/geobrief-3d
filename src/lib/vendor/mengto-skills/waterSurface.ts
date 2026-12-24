// MengTo/Skills 3d-harbour-water (MIT)에서 가져와 TypeScript로 옮김. VENDOR.md 참고.
import * as THREE from 'three';

/** 정수 주파수만 더해 양방향으로 이음매 없이 반복되는 물결 기울기(xy)·높이(z) 텍스처 */
export function makeWaterSpectrum(): THREE.DataTexture {
  const size = 128;
  const data = new Uint8Array(size * size * 4);
  const modes = [[1, 2, .83], [2, -1, .71], [3, 2, .44], [2, 5, .39], [-4, 3, .33], [5, 7, .22],
    [8, 3, .23], [-6, 7, .19], [11, -3, .16], [-5, 12, .12], [10, 9, .12], [17, 5, .08], [19, -7, .06]];
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    let sx = 0, sz = 0, height = 0;
    modes.forEach(([x, z, weight], n) => {
      const phase = 2 * Math.PI * (x * i + z * j) / size + n * n * 1.735;
      const slope = weight * Math.cos(phase) / Math.hypot(x, z);
      sx += slope * x; sz += slope * z; height += weight * Math.sin(phase);
    });
    const offset = (j * size + i) * 4;
    [sx, sz, height].forEach((v, k) => { data[offset + k] = Math.round(127.5 + 124 * Math.tanh(v * .82)); });
    data[offset + 3] = 255;
  }
  const map = new THREE.DataTexture(data, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.magFilter = THREE.LinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}

/** p(m)에서의 물결 기울기. 멀어서 한 픽셀보다 작아진 잔물결은 밉맵과 nearWeight로 사라진다 */
export const WATER_SLOPE_GLSL = /* glsl */ `
  uniform sampler2D uSpectrum;
  uniform float uTime;
  vec2 waterSlope(vec2 p, float footprint) {
    mat2 turn = mat2(.80, .60, -.60, .80);
    vec2 a = texture2D(uSpectrum, p / 41.6 + uTime * vec2(-.006, -.010)).rg - .5;
    vec2 b = texture2D(uSpectrum, turn * p / 18.8 + uTime * vec2(.010, .004) + .39).rg - .5;
    vec2 c = texture2D(uSpectrum, p / 7.0 + uTime * vec2(-.009, .017) + .12).rg - .5;
    float nearWeight = 1. - smoothstep(.14, .76, footprint);
    // 넓게 볼수록 41.6m 반복 무늬가 드러나므로 전체 물결도 서서히 가라앉힌다
    float wide = 1. - .85 * smoothstep(.5, 2.5, footprint);
    return .40 * wide * (a * .47 + transpose(turn) * b * .30 + c * .22 * nearWeight);
  }
  float waterFresnel(float facing) { return .021 + .979 * pow(1. - facing, 5.); }
`;
