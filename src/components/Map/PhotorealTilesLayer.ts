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
/** 화면 공간 허용 오차(px). 작을수록 정밀하고 무겁다. */
const ERROR_TARGET = 8;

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

export function hasPhotorealTiles(region: string): boolean {
  return Boolean(LOD4_CITY_DIRS[region]);
}

export class PhotorealTilesLayer implements maplibregl.CustomLayerInterface {
  readonly id = 'photoreal-3d-tiles';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private map: maplibregl.Map | null = null;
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
    this.syncRegion();
  }

  onRemove() {
    this.map?.off('moveend', this.syncRegion);
    this.disposeTilesets();
    this.dracoLoader?.dispose();
    this.ktx2Loader?.dispose();
    this.renderer = null;
    this.map = null;
  }

  setVisible(visible: boolean) {
    if (this.visible === visible) return;
    this.visible = visible;
    photorealCoverage.setEnabled(visible);
    this.map?.triggerRepaint();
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
    this.tilesets = tilesetUrls(region).map((url) => this.createTileset(url));
    this.map.triggerRepaint();
  };

  private createTileset(url: string): TilesRenderer {
    const tiles = new TilesRenderer(url);
    tiles.manager = this.manager;
    tiles.errorTarget = ERROR_TARGET;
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
    tiles.addEventListener('load-model', ({ scene, tile }: any) => {
      scene.traverse((child: any) => {
        if (!child.isMesh) return;
        for (const mat of Array.isArray(child.material) ? child.material : [child.material]) {
          // 구워진 실사 텍스처는 톤매핑/안개 없이 원색 그대로
          mat.toneMapped = false;
          mat.fog = false;
          mat.side = THREE.DoubleSide;
          if (mat.map) {
            mat.map.colorSpace = THREE.NoColorSpace;
            mat.map.anisotropy = Math.min(8, this.renderer?.capabilities.getMaxAnisotropy() ?? 1);
            mat.map.needsUpdate = true;
          }
        }
      });
      const region = tile.boundingVolume?.region;
      if (region && (this.groundHeight === null || region[4] < this.groundHeight)) this.groundHeight = region[4];
      repaint();
    });
    // 절차적 건물은 실사 타일이 실제로 화면에 표시된 영역에서만 숨긴다.
    tiles.addEventListener('tile-visibility-change', ({ tile, visible }: any) => {
      const region = tile.boundingVolume?.region;
      if (!region) return;
      if (visible) photorealCoverage.add(tile, region);
      else photorealCoverage.remove(tile);
    });
    tiles.addEventListener('dispose-model', ({ tile }: any) => photorealCoverage.remove(tile));
    return tiles;
  }

  private disposeTilesets() {
    for (const tiles of this.tilesets) {
      this.scene.remove(tiles.group);
      tiles.dispose();
    }
    this.tilesets = [];
    photorealCoverage.clear();
  }

  render(_gl: WebGLRenderingContext | WebGL2RenderingContext, args: any) {
    const map = this.map;
    if (!map || !this.renderer || !this.visible || this.tilesets.length === 0) return;
    const matrix = extractCustomLayerMatrix(args, map);
    if (!matrix) return;

    this.updateCamera(matrix);

    const exaggeration = map.getTerrain()?.exaggeration;
    // 지형이 꺼져 있으면 평면(0m)에 내려앉힌다.
    const lift = exaggeration !== undefined
      ? -GEOID_OFFSET_M * exaggeration
      : -(this.groundHeight ?? GEOID_OFFSET_M);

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
