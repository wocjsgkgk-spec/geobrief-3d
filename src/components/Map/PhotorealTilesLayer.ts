/**
 * PhotorealTilesLayer
 *
 * V-World 실사 3D Tiles(b3dm)를 MapLibre 위에 그리는 커스텀 레이어.
 * LOD/컬링/캐시/up-axis 처리는 벤더링한 3d-tiles-renderer(NASA-AMMOS)에 맡기고,
 * 여기서는 ECEF -> 지도 좌표 정합, 카메라 분리, 지역 전환만 담당한다.
 */
import * as THREE from 'three';
import maplibregl from 'maplibre-gl';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { TilesRenderer, WGS84_ELLIPSOID } from '@/lib/vendor/3d-tiles-renderer/three/renderer/index.js';
import { extractCustomLayerMatrix } from '@/utils/customLayerMatrix';
import { vworldReverseApiClient } from '@/lib/vendor/vworldReverseApiClient';
import { photorealCoverage } from '@/utils/photorealCoverage';

/** 강원권 지오이드고(m): 타일의 타원체고를 DEM과 같은 정표고로 내린다. */
const GEOID_OFFSET_M = 26.8;
/**
 * 화면 공간 허용 오차(px). 작을수록 정밀하고 무겁다.
 * 춘천 근경(줌 17.5·19.2)에서 8과 14의 화면 차이가 없었고, 14가 타일을 12~22% 덜 받아 로딩이 약 30% 빨랐다.
 */
const ERROR_TARGET = 14;

/**
 * V-World LoD4(TG9ENA) 실사 텍스처 모델이 있는 강원 시·군 (2026-12 cdn.vworld.kr 확인).
 * 나머지 14개 시·군은 LoD4가 비어 있고 LoD3(TG9EMw)도 강원을 포함하지 않는다.
 * LoD1DIFF(TG9EMURJRkY)는 텍스처 없는 흰 상자 모델이라 실사 모드에서 쓰지 않는다.
 * 실사가 없는 곳은 RealisticKoreanCityLayer(facade)가 채운다.
 */
const LOD4_CITY_DIRS: Record<string, string[]> = {
  wonju: ['Wonju-si', 'Wonju-si-bridge'],
  chuncheon: ['Chuncheon-si'],
  gangneung: ['Gangneung-si', 'Gangneung-si-bridge'],
  sokcho: ['Sokcho-si'],
};

function tilesetUrls(region: string): string[] {
  return (LOD4_CITY_DIRS[region] || []).map((d) => `/api/vworld/3dtiles/Gangwon-do/${d}/tileset.json`);
}

const _m = new THREE.Matrix4();
const _v = new THREE.Vector3();
const _carto: { lat: number; lon: number; height: number } = { lat: 0, lon: 0, height: 0 };
const EARTH_R = 6378137;

/** 실사 건물 바닥(타원체고) 표본: 지형(DEM)과의 높이 차를 실측해 수직 정합에 쓴다. */
const MAX_GROUND_SAMPLES = 4000;
const groundSamples: { lng: number; lat: number; h: number }[] = [];
let groundSampleCursor = 0;
function pushGroundSample(lng: number, lat: number, h: number) {
  const sample = { lng, lat, h };
  if (groundSamples.length < MAX_GROUND_SAMPLES) groundSamples.push(sample);
  else {
    groundSamples[groundSampleCursor] = sample;
    groundSampleCursor = (groundSampleCursor + 1) % MAX_GROUND_SAMPLES;
  }
}

/**
 * 실사 모델의 건물(batch)별 수평 경계를 계산해 photorealCoverage에 등록한다.
 * 정점을 타일 중심의 국지 ENU 평면으로 옮겨 동·북 최솟값/최댓값만 모으므로 가볍다.
 */
function registerBuildings(scene: THREE.Object3D) {
  const batchTable: any = (scene as any).batchTable;
  // 타일 중심(ECEF) → 경위도, ENU 프레임
  scene.updateMatrix();
  _v.setFromMatrixPosition(scene.matrix);
  if (_v.lengthSq() < 1) return;
  WGS84_ELLIPSOID.getPositionToCartographic(_v, _carto as any);
  const enuInv = WGS84_ELLIPSOID.getEastNorthUpFrame(_carto.lat, _carto.lon, 0, new THREE.Matrix4()).invert();
  const lat0 = _carto.lat;
  const lon0 = _carto.lon;
  const cosLat = Math.cos(lat0);
  const deg = 180 / Math.PI;

  scene.traverse((child: any) => {
    if (!child.isMesh) return;
    const pos = child.geometry?.attributes?.position;
    if (!pos) return;
    const batch = child.geometry.attributes._batchid || child.geometry.attributes._BATCHID;

    // mesh → scene(ECEF) 행렬 합성 (load-model 시점엔 부모가 없을 수 있어 직접 누적)
    _m.identity();
    for (let o: any = child; o; o = o.parent) {
      o.updateMatrix?.();
      _m.premultiply(o.matrix);
      if (o === scene) break;
    }
    _m.premultiply(enuInv);

    const boxes = new Map<number, [number, number, number, number, number]>();
    for (let i = 0; i < pos.count; i++) {
      _v.fromBufferAttribute(pos, i).applyMatrix4(_m);
      const id = batch ? batch.getX(i) : 0;
      const b = boxes.get(id);
      if (b) {
        if (_v.x < b[0]) b[0] = _v.x;
        if (_v.y < b[1]) b[1] = _v.y;
        if (_v.x > b[2]) b[2] = _v.x;
        if (_v.y > b[3]) b[3] = _v.y;
        if (_v.z < b[4]) b[4] = _v.z;
      } else boxes.set(id, [_v.x, _v.y, _v.x, _v.y, _v.z]);
    }
    for (const [id, [e0, n0, e1, n1, zMin]] of boxes) {
      // 지나치게 작거나(부속물) 큰(교량·지형) 경계는 건물로 보지 않음
      const w = e1 - e0;
      const h = n1 - n0;
      if (w < 2 || h < 2 || w > 400 || h > 400) continue;
      let name = '';
      try {
        name = batchTable?.getDataFromId?.(id)?.MODEL_NAME || '';
      } catch {
        /* 배치 테이블 없음 */
      }
      const west = (lon0 + e0 / (EARTH_R * cosLat)) * deg;
      const east = (lon0 + e1 / (EARTH_R * cosLat)) * deg;
      const south = (lat0 + n0 / EARTH_R) * deg;
      const north = (lat0 + n1 / EARTH_R) * deg;
      const key = name || `${((west + east) / 2).toFixed(5)},${((south + north) / 2).toFixed(5)}`;
      photorealCoverage.addBuilding(key, [west, south, east, north]);
      // 바닥 높이 표본(타원체고, 곡률 보정 포함)
      const cx = (e0 + e1) / 2;
      const cy = (n0 + n1) / 2;
      pushGroundSample((west + east) / 2, (south + north) / 2, zMin + (cx * cx + cy * cy) / (2 * EARTH_R));
    }
  });
}

/** 디버그/검증용: 등록된 실사 영역 수와 특정 좌표 포함 여부 */
export const photorealCoverageDebug = {
  size: () => photorealCoverage.size,
  groundSamples: () => groundSamples.length,
  lift: () => (globalThis as any).__photorealTilesLayer?.terrainLift ?? null,
  sample: (n?: number) => photorealCoverage.sample(n),
  isCovered: (lng: number, lat: number) => photorealCoverage.isCovered(lng, lat),
};

export function hasPhotorealTiles(region: string): boolean {
  return Boolean(LOD4_CITY_DIRS[region]);
}

export class PhotorealTilesLayer implements maplibregl.CustomLayerInterface {
  readonly id = 'photoreal-3d-tiles';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private map: maplibregl.Map | null = null;
  private maxAnisotropy = -1;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera();
  private manager = new THREE.LoadingManager();
  private tilesets: TilesRenderer[] = [];
  private dracoLoader: DRACOLoader | null = null;
  private ktx2Loader: KTX2Loader | null = null;
  private region = '';
  private origin = { lng: 127.9351, lat: 37.3422 };
  private visible = true;
  private groundHeight: number | null = null;
  /** 실측 수직 보정값(m): 화면 중심 주변 실사 건물 바닥을 지형 표면에 맞춘다. */
  private terrainLift: number | null = null;
  private terrainLiftTarget: number | null = null;
  private liftTimer: ReturnType<typeof setTimeout> | null = null;

  onAdd(map: maplibregl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl as WebGL2RenderingContext });
    this.renderer.autoClear = false;
    this.renderer.toneMapping = THREE.NoToneMapping;
    // V-World 타일은 조명이 구워진 unlit 사진이다. 텍스처 픽셀을 변환 없이 그대로 내보내야
    // 원본과 같은 색이 나온다(디코드 누락 + 출력 인코딩으로 하얗게 뜨는 문제 방지).
    this.renderer.outputColorSpace = THREE.LinearSRGBColorSpace;

    this.dracoLoader = new DRACOLoader().setDecoderPath('/draco/');
    this.ktx2Loader = new KTX2Loader().setTranscoderPath('/basis/').detectSupport(this.renderer);
    const gltf = new GLTFLoader(this.manager);
    gltf.setDRACOLoader(this.dracoLoader);
    gltf.setKTX2Loader(this.ktx2Loader);
    this.manager.addHandler(/\.(gltf|glb)$/i, gltf);

    map.on('moveend', this.syncRegion);
    map.on('moveend', this.scheduleLift);
    map.on('terrain', this.handleTerrain);
    this.syncRegion();
  }

  onRemove() {
    this.map?.off('moveend', this.syncRegion);
    this.map?.off('moveend', this.scheduleLift);
    this.map?.off('terrain', this.handleTerrain);
    this.map?.off('idle', this.scheduleLift);
    if (this.liftTimer) clearTimeout(this.liftTimer);
    this.disposeTilesets();
    this.dracoLoader?.dispose();
    this.ktx2Loader?.dispose();
    this.renderer = null;
    this.map = null;
  }

  /** 실사 사진은 조명을 받지 않아 밤에도 낮처럼 밝았다: 땅·지붕과 같은 비율로 어둡게 */
  private nightScale = 1;
  private loadedMaterials = new Set<any>();
  setNightFactor(f: number) {
    this.nightScale = 1 - 0.68 * Math.max(0, Math.min(1, f));
    // 장면 밖 캐시 타일까지 맞추려고 그래프 순회 대신 불러온 재질 목록을 쓴다
    for (const m of this.loadedMaterials) m.color?.setScalar(this.nightScale);
    this.map?.triggerRepaint();
  }

  setVisible(visible: boolean) {
    if (this.visible === visible) return;
    this.visible = visible;
    photorealCoverage.setEnabled(visible);
    this.map?.triggerRepaint();
  }

  /** 지형 켜기·배율 변경: 바로 한 번, 지형 타일이 다 온 뒤 한 번 더 높이를 맞춘다 */
  private handleTerrain = () => {
    this.scheduleLift();
    this.map?.once('idle', this.scheduleLift);
  };

  private scheduleLift = () => {
    if (this.liftTimer) return;
    this.liftTimer = setTimeout(() => {
      this.liftTimer = null;
      this.measureTerrainLift();
    }, 300);
  };

  /**
   * 화면 중심 근처 실사 건물 바닥 표본과 지형 표면 높이의 차이(중앙값)로 수직 보정값을 구한다.
   * 지오이드고·DEM 원천 차이·지형 과장 배율이 한 번에 흡수된다.
   */
  private measureTerrainLift() {
    const map = this.map;
    if (!map || !map.getTerrain() || groundSamples.length < 5) return;
    const c = map.getCenter();
    const cosLat = Math.cos((c.lat * Math.PI) / 180);
    const near = groundSamples
      .map((s) => ({ s, d: ((s.lng - c.lng) * cosLat) ** 2 + (s.lat - c.lat) ** 2 }))
      .sort((a, b) => a.d - b.d)
      .slice(0, 150);
    const diffs: number[] = [];
    for (const { s } of near) {
      const t = map.queryTerrainElevation([s.lng, s.lat]);
      if (typeof t === 'number' && Number.isFinite(t) && t > 1) diffs.push(t - s.h);
    }
    if (diffs.length < 5) return;
    diffs.sort((a, b) => a - b);
    // 원점 ENU 평면은 원점에서 멀수록 지구 곡률만큼 낮아지므로 화면 중심 거리만큼 보정
    const dx = (c.lng - this.origin.lng) * cosLat * 111320;
    const dy = (c.lat - this.origin.lat) * 110574;
    this.terrainLiftTarget = diffs[Math.floor(diffs.length / 2)] + (dx * dx + dy * dy) / (2 * EARTH_R);
    if (this.terrainLift === null) this.terrainLift = this.terrainLiftTarget;
    map.triggerRepaint();
  }

  private syncRegion = () => {
    if (!this.map) return;
    const center = this.map.getCenter();
    const region = vworldReverseApiClient.getBest3DTilesRegion(center.lng, center.lat);
    if (region === this.region) return;

    this.disposeTilesets();
    this.region = region;
    this.origin = { lng: center.lng, lat: center.lat };
    this.groundHeight = null;
    this.terrainLift = null;
    this.terrainLiftTarget = null;
    this.tilesets = tilesetUrls(region).map((url) => this.createTileset(url));
    this.map.triggerRepaint();
  };

  private createTileset(url: string): TilesRenderer {
    const tiles = new TilesRenderer(url);
    tiles.manager = this.manager;
    tiles.errorTarget = ERROR_TARGET;
    // 휴대폰: GPU 메모리가 작아 큰 캐시에서 탭이 강제 종료되므로 덜 세밀하게 받고 캐시를 줄인다.
    if (typeof window !== 'undefined' && window.innerWidth < 768) {
      tiles.errorTarget = ERROR_TARGET * 1.7;
      tiles.lruCache.minBytesSize = 0.12 * 2 ** 30;
      tiles.lruCache.maxBytesSize = 0.2 * 2 ** 30;
    }
    tiles.setCamera(this.camera);

    // ECEF -> 원점 기준 ENU -> Three(x=동, y=상, z=남)
    const enu = WGS84_ELLIPSOID.getEastNorthUpFrame(
      THREE.MathUtils.degToRad(this.origin.lat),
      THREE.MathUtils.degToRad(this.origin.lng),
      0,
      new THREE.Matrix4()
    );
    const enuToThree = new THREE.Matrix4().set(1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1);
    tiles.group.matrixAutoUpdate = false;
    tiles.group.userData.base = enuToThree.multiply(enu.invert());
    this.scene.add(tiles.group);

    const repaint = () => this.map?.triggerRepaint();
    tiles.addEventListener('load-root-tileset', repaint);
    tiles.addEventListener('needs-update', repaint);
    tiles.addEventListener('dispose-model', ({ scene }: any) => {
      scene.traverse((c: any) => {
        if (c.isMesh) for (const m of Array.isArray(c.material) ? c.material : [c.material]) this.loadedMaterials.delete(m);
      });
    });
    tiles.addEventListener('load-model', ({ scene, tile }: any) => {
      scene.traverse((child: any) => {
        if (!child.isMesh) return;
        for (const mat of Array.isArray(child.material) ? child.material : [child.material]) {
          // 구워진 실사 텍스처는 톤매핑/안개 없이 원색 그대로
          mat.toneMapped = false;
          mat.fog = false;
          mat.side = THREE.DoubleSide;
          mat.color?.setScalar(this.nightScale);
          this.loadedMaterials.add(mat);
          if (mat.map) {
            mat.map.colorSpace = THREE.NoColorSpace;
            // 최대 이방성 값은 한 번만 읽는다(타일마다 GPU 질의하면 로딩 중 수백 ms가 쌓였다)
            if (this.maxAnisotropy < 0) this.maxAnisotropy = Math.min(8, this.renderer?.capabilities.getMaxAnisotropy() ?? 1);
            mat.map.anisotropy = this.maxAnisotropy;
            mat.map.needsUpdate = true;
          }
        }
      });
      // 실사 건물이 있는 자리만 절차적 건물을 대체(건물 단위)
      registerBuildings(scene);
      if (this.terrainLift === null) this.scheduleLift();
      const region = tile.boundingVolume?.region;
      if (region && (this.groundHeight === null || region[4] < this.groundHeight)) this.groundHeight = region[4];
      repaint();
    });
    return tiles;
  }

  private disposeTilesets() {
    for (const tiles of this.tilesets) {
      this.scene.remove(tiles.group);
      tiles.dispose();
    }
    this.tilesets = [];
    photorealCoverage.clear();
    groundSamples.length = 0;
    groundSampleCursor = 0;
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: any) {
    const map = this.map;
    if (!map || !this.renderer || !this.visible || this.tilesets.length === 0) return;
    const matrix = extractCustomLayerMatrix(args, map);
    if (!matrix) return;

    this.updateCamera(matrix);

    const exaggeration = map.getTerrain()?.exaggeration;
    // 지형이 꺼져 있으면 평면(0m)에 내려앉힌다.
    let lift: number;
    if (exaggeration === undefined) {
      lift = -(this.groundHeight ?? GEOID_OFFSET_M);
    } else if (this.terrainLift !== null && this.terrainLiftTarget !== null) {
      // 보정값이 바뀌면 프레임마다 부드럽게 따라간다(튀는 현상 방지)
      const delta = this.terrainLiftTarget - this.terrainLift;
      this.terrainLift = Math.abs(delta) < 0.05 ? this.terrainLiftTarget : this.terrainLift + delta * 0.2;
      if (this.terrainLift !== this.terrainLiftTarget) map.triggerRepaint();
      lift = this.terrainLift;
    } else {
      lift = -GEOID_OFFSET_M * exaggeration;
    }

    const canvas = map.getCanvas();
    for (const tiles of this.tilesets) {
      tiles.group.matrix.makeTranslation(0, lift, 0).multiply(tiles.group.userData.base);
      tiles.group.matrixWorldNeedsUpdate = true;
      tiles.group.updateMatrixWorld(true);
      tiles.setResolution(this.camera, canvas.clientWidth, canvas.clientHeight);
      tiles.update();
    }

    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
  }

  /**
   * MapLibre의 합쳐진 MVP 행렬을 view(위치+회전)와 projection으로 분리한다.
   * 타일 LOD(SSE)와 절두체 컬링은 실제 카메라 위치가 있어야 정확하다.
   */
  private updateCamera(matrix: ArrayLike<number>) {
    const merc = maplibregl.MercatorCoordinate.fromLngLat([this.origin.lng, this.origin.lat], 0);
    const s = merc.meterInMercatorCoordinateUnits();
    const model = new THREE.Matrix4()
      .makeTranslation(merc.x, merc.y, 0)
      .scale(new THREE.Vector3(s, -s, s))
      .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
    const mvp = new THREE.Matrix4().fromArray(Array.from(matrix)).multiply(model);

    const e = mvp.elements;
    const k = Math.hypot(e[3], e[7], e[11]);
    mvp.multiplyScalar(1 / k);
    const eye4 = new THREE.Vector4(0, 0, 1, 0).applyMatrix4(mvp.clone().invert());
    const eye = new THREE.Vector3(eye4.x, eye4.y, eye4.z).divideScalar(eye4.w);

    const forward = new THREE.Vector3(e[3] / k, e[7] / k, e[11] / k);
    const up = new THREE.Vector3(e[1], e[5], e[9]).divideScalar(k);
    up.addScaledVector(forward, -up.dot(forward)).normalize();
    const right = new THREE.Vector3().crossVectors(forward, up).normalize();

    this.camera.matrixAutoUpdate = false;
    this.camera.matrixWorld.makeBasis(right, up, forward.clone().negate()).setPosition(eye);
    this.camera.matrix.copy(this.camera.matrixWorld);
    this.camera.matrixWorldAutoUpdate = false;
    this.camera.matrixWorldInverse.copy(this.camera.matrixWorld).invert();
    this.camera.projectionMatrix.multiplyMatrices(mvp, this.camera.matrixWorld);
    this.camera.projectionMatrixInverse.copy(this.camera.projectionMatrix).invert();
  }
}
