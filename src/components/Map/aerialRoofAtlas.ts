/**
 * AerialRoofAtlas
 *
 * 절차적 건물 지붕에 실제 항공사진(V-World 위성 영상)을 입히는 텍스처 아틀라스.
 * 화면 중심 주변 z18 위성 타일 GRID×GRID장을 캔버스 하나에 모으고,
 * 지붕 UV는 정점 위치로부터 셰이더에서 계산한다(V-World 3D 지도의 LoD1 지붕과 같은 방식).
 * 그래서 아틀라스를 옮겨도 건물 지오메트리를 다시 만들 필요가 없다(끊김 없음).
 */
import * as THREE from 'three';
import { vworldSatelliteUrl } from '@/utils/satelliteTiles';
import { SHARED_PBR_UNIFORMS, PBR_FOG_VERTEX } from '@/lib/vendor/photorealisticPbrShader';

// 근접 화면(지도 줌 17.5 이상)은 z19(약 0.24m/px, 차량·태양광 패널이 보임), 그 밖은 z18(약 0.5m/px)
const NEAR_ZOOM = 19;
const FAR_ZOOM = 18;
const NEAR_MAP_ZOOM = 17.5;
const GRID = 12; // 12×12장 = 3072px. z18이면 강원 위도에서 약 ±0.7km, z19면 ±0.35km
const TILE_PX = 256;
const SIZE = GRID * TILE_PX;
const CONCURRENCY = 6;
const UPLOAD_BATCH_MS = 500;
/** 아틀라스 중심에서 이만큼(m) 벗어나면 다시 잡는다. */
export const AERIAL_RECENTER_M = 350;


export class AerialRoofAtlas {
  readonly material: THREE.MeshBasicMaterial;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private texture: THREE.CanvasTexture;
  private x0 = 0;
  private y0 = 0;
  private center: [number, number] | null = null;
  private origin = { x: 0, y: 0, scale: 0 };
  private generation = 0;
  private zoom = FAR_ZOOM;
  private uploadTimer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  /** 캔버스에 실제로 그려진 타일(x/y). 받는 중에 화면을 옮기면 빈 칸이 받은 칸으로 잘못 넘어가 지붕이 회색으로 남았다 */
  private loaded = new Set<string>();
  private uniforms = {
    uAtlas: { value: null as THREE.Texture | null },
    uAtlasOffset: { value: new THREE.Vector2() },
    uScaleTiles: { value: 0 },
    uReady: { value: 0 },
  };

  constructor(private onUpdate: () => void) {
    this.canvas = document.createElement('canvas');
    this.canvas.width = SIZE;
    this.canvas.height = SIZE;
    this.ctx = this.canvas.getContext('2d')!;
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 4;
    this.texture.generateMipmaps = true;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.uniforms.uAtlas.value = this.texture;

    this.material = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
    this.material.color.setScalar(0.96);
    this.material.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, this.uniforms, { uCameraPosition: SHARED_PBR_UNIFORMS.uCameraPosition });
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          `#include <common>
uniform vec2 uAtlasOffset;
uniform float uScaleTiles;
uniform vec3 uCameraPosition;
varying vec2 vAtlasUv;
varying vec3 vRoofN;
varying float vRoofY;`
        )
        .replace(
          '#include <begin_vertex>',
          `#include <begin_vertex>
vec2 atlasTile = uAtlasOffset + vec2(position.x, position.z) * uScaleTiles;
vAtlasUv = vec2(atlasTile.x / ${GRID.toFixed(1)}, 1.0 - atlasTile.y / ${GRID.toFixed(1)});
vRoofN = normal;
vRoofY = position.y;`
        )
        .replace('#include <fog_vertex>', PBR_FOG_VERTEX);
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
uniform sampler2D uAtlas;
uniform float uReady;
varying vec2 vAtlasUv;
varying vec3 vRoofN;
varying float vRoofY;`
        )
        .replace(
          '#include <map_fragment>',
          `#include <map_fragment>
bool atlasInside = all(greaterThan(vAtlasUv, vec2(0.0005))) && all(lessThan(vAtlasUv, vec2(0.9995)));
// 아틀라스 밖이거나 아직 못 받았으면 콘크리트 톤 지붕
vec3 roofPhoto = texture2D(uAtlas, vAtlasUv).rgb;
// 경사 지붕(박공): 모형 용마루가 사진과 어긋나면 이웃 지붕·땅이 섞여 번지므로
// 사진은 약 2m 평균 색만 쓰고, 처마와 나란한 기와·슁글 줄(0.32m)을 얹는다
if (abs(vRoofN.y) < 0.97) {
  roofPhoto = texture2D(uAtlas, vAtlasUv, 2.5).rgb;
  float course = fract(vRoofY / 0.32);
  roofPhoto *= mix(0.78, 1.0, smoothstep(0.0, 0.3, course));
  // 해를 받는 면은 밝게, 반대 면은 어둡게(나무 레이어와 같은 해 방향)
  float sunTerm = dot(normalize(vRoofN), normalize(vec3(-0.4, 1.0, 0.5)));
  roofPhoto *= mix(0.72, 1.12, clamp(sunTerm, 0.0, 1.0));
}
diffuseColor.rgb *= (atlasInside && uReady > 0.5) ? roofPhoto : vec3(0.26, 0.26, 0.25);`
        );
    };
    this.material.customProgramCacheKey = () => 'aerial-roof-v3';
  }

  /** 지도 줌에 맞는 아틀라스 줌. 경계(17.5) 근처를 오갈 때 144장을 반복해 받지 않도록 ±0.3 여유를 둔다. */
  private zoomFor(mapZoom: number): number {
    if (this.zoom === NEAR_ZOOM) return mapZoom < NEAR_MAP_ZOOM - 0.3 ? FAR_ZOOM : NEAR_ZOOM;
    return mapZoom >= NEAR_MAP_ZOOM + 0.3 ? NEAR_ZOOM : FAR_ZOOM;
  }

  needsRecenter(lng: number, lat: number, mapZoom = 0): boolean {
    if (!this.center) return true;
    if (this.zoomFor(mapZoom) !== this.zoom) return true;
    const dx = (lng - this.center[0]) * 111320 * Math.cos((lat * Math.PI) / 180);
    const dy = (lat - this.center[1]) * 110574;
    // z19는 덮는 범위가 절반이라 절반 거리에서 다시 잡는다
    return Math.hypot(dx, dy) > AERIAL_RECENTER_M / 2 ** (this.zoom - FAR_ZOOM);
  }

  /** 지붕 정점 좌표계(레이어 원점 기준 미터)를 알려 준다. 원점이 바뀔 때마다 호출. */
  setFrame(originMercX: number, originMercY: number, meterScale: number) {
    this.origin = { x: originMercX, y: originMercY, scale: meterScale };
    this.updateUniforms();
  }

  private updateUniforms() {
    const n = 2 ** this.zoom;
    // 큰 값끼리의 뺄셈은 JS(배정밀도)에서 끝내 GPU 정밀도 손실을 막는다
    this.uniforms.uAtlasOffset.value.set(this.origin.x * n - this.x0, this.origin.y * n - this.y0);
    this.uniforms.uScaleTiles.value = this.origin.scale * n;
  }

  setCenter(lng: number, lat: number, mapZoom = 0) {
    if (this.disposed) return;
    this.center = [lng, lat];
    const gen = ++this.generation;
    const zoom = this.zoomFor(mapZoom);
    const zoomChanged = zoom !== this.zoom;
    this.zoom = zoom;
    const n = 2 ** zoom;
    const fx = ((lng + 180) / 360) * n;
    const latRad = (lat * Math.PI) / 180;
    const fy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    const nx0 = Math.floor(fx) - Math.floor(GRID / 2);
    const ny0 = Math.floor(fy) - Math.floor(GRID / 2);

    // 이전 아틀라스와 겹치는 부분은 캔버스에서 옮겨 재사용(다시 받지 않음)
    const dxT = nx0 - this.x0;
    const dyT = ny0 - this.y0;
    const reuse = !zoomChanged && this.uniforms.uReady.value > 0.5 && Math.abs(dxT) < GRID && Math.abs(dyT) < GRID;
    const have = new Set<string>();
    if (reuse) {
      const copy = document.createElement('canvas');
      copy.width = SIZE;
      copy.height = SIZE;
      copy.getContext('2d')!.drawImage(this.canvas, 0, 0);
      this.ctx.fillStyle = '#8a8a86';
      this.ctx.fillRect(0, 0, SIZE, SIZE);
      this.ctx.drawImage(copy, -dxT * TILE_PX, -dyT * TILE_PX);
      for (let i = 0; i < GRID; i++)
        for (let j = 0; j < GRID; j++) {
          const oi = i + dxT;
          const oj = j + dyT;
          if (oi >= 0 && oi < GRID && oj >= 0 && oj < GRID && this.loaded.has(`${nx0 + i}/${ny0 + j}`)) have.add(`${i}:${j}`);
        }
    } else {
      this.loaded.clear();
      this.ctx.fillStyle = '#8a8a86';
      this.ctx.fillRect(0, 0, SIZE, SIZE);
    }
    this.loaded = new Set([...have].map((k) => k.split(':')).map(([i, j]) => `${nx0 + +i}/${ny0 + +j}`));
    this.x0 = nx0;
    this.y0 = ny0;
    this.updateUniforms();
    this.uniforms.uReady.value = 1;
    this.scheduleUpload();

    const queue: [number, number][] = [];
    for (let i = 0; i < GRID; i++) for (let j = 0; j < GRID; j++) if (!have.has(`${i}:${j}`)) queue.push([i, j]);
    const c = (GRID - 1) / 2;
    queue.sort((a, b) => (a[0] - c) ** 2 + (a[1] - c) ** 2 - ((b[0] - c) ** 2 + (b[1] - c) ** 2));

    const next = () => {
      if (gen !== this.generation || this.disposed) return;
      const item = queue.shift();
      if (!item) return;
      const [i, j] = item;
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.decoding = 'async';
      img.onload = () => {
        if (gen === this.generation && !this.disposed) {
          this.ctx.drawImage(img, i * TILE_PX, j * TILE_PX, TILE_PX, TILE_PX);
          this.loaded.add(`${this.x0 + i}/${this.y0 + j}`);
          this.scheduleUpload();
        }
        next();
      };
      // 보안처리로 V-World 영상이 없는 타일은 비워 둔다(다른 사업자 영상으로 대체하지 않음)
      img.onerror = () => next();
      img.src = vworldSatelliteUrl(zoom, this.x0 + i, this.y0 + j);
    };
    for (let k = 0; k < CONCURRENCY; k++) next();
  }

  private scheduleUpload() {
    if (this.uploadTimer) return;
    this.uploadTimer = setTimeout(() => {
      this.uploadTimer = null;
      if (this.disposed) return;
      this.texture.needsUpdate = true;
      this.onUpdate();
    }, UPLOAD_BATCH_MS);
  }

  dispose() {
    this.disposed = true;
    this.generation++;
    if (this.uploadTimer) clearTimeout(this.uploadTimer);
    this.texture.dispose();
    this.material.dispose();
  }
}
