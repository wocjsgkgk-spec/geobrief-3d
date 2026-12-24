/**
 * AerialTreesLayer
 *
 * 항공사진에서 실제 나무가 있는 자리를 찾아 그 자리에만 입체 나무를 세운다(시가지 한정).
 * - 화면 중심 주변 z18 항공 타일을 약 3.8m 칸으로 나눠, 짙은 녹색이고 무늬가 거친 칸을 나무로 본다
 *   (잔디·논밭은 밝고 매끈해서, 물은 녹색이 우세하지 않아서 걸러진다).
 * - 건물 외곽선 안쪽(녹색 우레탄 옥상)은 빼고, 건물에서 먼 산림은 항공사진만으로 충분하므로 세우지 않는다.
 * - 나무 색은 그 칸의 실제 사진 색을 써서 계절·수종 톤을 맞춘다.
 * - 실사 3D 모델이 덮은 구역은 이미 나무가 있으므로 건너뛴다.
 */
import maplibregl from 'maplibre-gl';
import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { extractCustomLayerMatrix } from '@/utils/customLayerMatrix';
import { elevationCache } from '@/utils/elevationCache';
import { photorealCoverage } from '@/utils/photorealCoverage';
import { vworldSatelliteUrl } from '@/utils/satelliteTiles';

type Footprint = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
export interface TreeSourceLayer {
  getBuildingFootprints(): Iterable<Footprint>;
  getVisible(): boolean;
}

const Z = 18;
const GRID = 8; // 8×8장, 강원 위도에서 약 ±480m
const CELL_PX = 8; // 약 3.8m
const CELLS_PER_TILE = 256 / CELL_PX;
const SIDE = GRID * CELLS_PER_TILE; // 칸 단위 한 변
const URBAN_BLOCK = 8; // 약 30m 블록. 건물이 있는 블록과 그 이웃 블록만 '시가지'
const MIN_MAP_ZOOM = 15.5;
const RECENTER_M = 300;
const MAX_TREES = 9000;

/** 타일 한 장에서 나무로 판정된 칸: [cx, cy, r, g, b] 반복 */
type TileCells = Float32Array;

function isTreeCell(d: Uint8ClampedArray, px: number, py: number): [number, number, number] | null {
  let r = 0, g = 0, b = 0, l2 = 0;
  const n = CELL_PX * CELL_PX;
  for (let y = 0; y < CELL_PX; y++) {
    for (let x = 0; x < CELL_PX; x++) {
      const i = ((py + y) * 256 + px + x) * 4;
      r += d[i]; g += d[i + 1]; b += d[i + 2];
      const l = (d[i] + d[i + 1] + d[i + 2]) / 3;
      l2 += l * l;
    }
  }
  r /= n; g /= n; b /= n;
  const lum = (r + g + b) / 3;
  const sd = Math.sqrt(Math.max(0, l2 / n - lum * lum));
  // 녹색 우세 + 어두운 편(수관 그늘) + 거친 무늬(잎사귀). 잔디는 밝고 sd가 작다.
  // 아스팔트·차량 그늘(회색)을 거르려면 녹색이 뚜렷이 우세해야 한다
  if (g < r + 7 || g < b + 6) return null;
  if ((g - Math.min(r, b)) / Math.max(1, g) < 0.12) return null;
  if (lum < 22 || lum > 120) return null;
  if (sd < 9) return null;
  return [r, g, b];
}

async function loadTile(x: number, y: number): Promise<ImageBitmap | null> {
  // V-World만 쓴다: 보안처리로 빠진 타일을 다른 영상으로 채우지 않는다
  try {
    const res = await fetch(vworldSatelliteUrl(Z, x, y));
    return res.ok ? await createImageBitmap(await res.blob()) : null;
  } catch {
    return null;
  }
}

/**
 * 색·법선 정리 공통: uv 제거 → 정점 병합(매끈한 음영) → 정점색.
 * 수관은 아래가 어둡고 위가 밝게(잎 그늘), 정점마다 약간씩 달라 잎 뭉치처럼 보이게 한다.
 */
function finishPart(geo: THREE.BufferGeometry, base: readonly number[], foliage: boolean, lump = 0): THREE.BufferGeometry {
  geo.deleteAttribute('uv');
  geo.deleteAttribute('normal');
  const g = BufferGeometryUtils.mergeVertices(geo);
  const pos = g.attributes.position as THREE.BufferAttribute;
  let minY = Infinity, maxY = -Infinity;
  for (let i = 0; i < pos.count; i++) { minY = Math.min(minY, pos.getY(i)); maxY = Math.max(maxY, pos.getY(i)); }
  const cols = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const h = (Math.sin(x * 12.9898 + y * 78.233 + z * 37.719) * 43758.5453) % 1;
    const rnd = h - Math.floor(h);
    if (lump > 0) {
      const k = 1 + (rnd - 0.5) * lump;
      pos.setXYZ(i, x * k, y + (rnd - 0.5) * lump * 0.6, z * k);
    }
    let shade = 1;
    if (foliage) {
      const t = (y - minY) / Math.max(0.001, maxY - minY);
      shade = 0.62 + 0.5 * t + (rnd - 0.5) * 0.22;
    }
    cols[i * 3] = base[0] * shade; cols[i * 3 + 1] = base[1] * shade; cols[i * 3 + 2] = base[2] * shade;
  }
  g.setAttribute('color', new THREE.BufferAttribute(cols, 3));
  return g;
}

function createTreeGeometry(): THREE.BufferGeometry {
  const trunk = new THREE.CylinderGeometry(0.16, 0.24, 3.0, 6);
  trunk.translate(0, 1.5, 0);
  // 공 하나짜리 수관은 매끈한 초록 공처럼 보였다: 잎 덩어리 여러 개를 엇갈려 붙여 실제 활엽수처럼 울퉁불퉁한 윤곽을 만든다
  const parts = [finishPart(trunk, [0.55, 0.42, 0.34], false)];
  const clumps: [number, number, number, number][] = [
    [0, 4.4, 0, 1.9], [1.3, 4.0, 0.4, 1.35], [-1.1, 4.2, 0.9, 1.3], [-0.5, 3.9, -1.2, 1.3], [0.7, 4.3, -1.0, 1.25], [0.2, 5.6, 0.2, 1.4],
  ];
  for (const [x, y, z, r] of clumps) {
    const c = new THREE.IcosahedronGeometry(r, 1);
    c.scale(1, 0.85, 1);
    c.translate(x, y, z);
    parts.push(finishPart(c, [1, 1, 1], true, 0.32));
  }
  const merged = BufferGeometryUtils.mergeGeometries(parts)!;
  merged.computeVertexNormals();
  return merged;
}

/** 소나무·잣나무류: 가는 줄기 + 층층이 좁아지는 원뿔 수관 */
function createConiferGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const trunk = new THREE.CylinderGeometry(0.14, 0.22, 2.4, 6);
  trunk.translate(0, 1.2, 0);
  parts.push(finishPart(trunk, [0.5, 0.38, 0.3], false));
  const tiers: [number, number, number][] = [[2.1, 3.0, 3.4], [1.6, 2.6, 5.0], [1.0, 2.2, 6.5]];
  for (const [r, h, y] of tiers) {
    const cone = new THREE.ConeGeometry(r, h, 9, 2);
    cone.translate(0, y, 0);
    parts.push(finishPart(cone, [1, 1, 1], true, 0.12));
  }
  const merged = BufferGeometryUtils.mergeGeometries(parts)!;
  merged.computeVertexNormals();
  return merged;
}

export class AerialTreesLayer implements maplibregl.CustomLayerInterface {
  readonly id = 'aerial-trees-layer';
  readonly type = 'custom' as const;
  readonly renderingMode = '3d' as const;

  private map: maplibregl.Map | null = null;
  private renderer: THREE.WebGLRenderer | null = null;
  private scene = new THREE.Scene();
  private camera = new THREE.Camera();
  private meshes: THREE.InstancedMesh[] = [];
  /** [활엽수, 침엽수] */
  private geometries = [createTreeGeometry(), createConiferGeometry()];
  private material = new THREE.MeshLambertMaterial({ vertexColors: true });

  /** 밤(0~1)에는 나무도 어둡게: 건물만 어두워지고 나무는 한낮처럼 밝아 어색했다 */
  public setNightFactor(f: number): void {
    this.material.color.setScalar(1 - 0.72 * Math.max(0, Math.min(1, f)));
    this.map?.triggerRepaint();
  }
  /** 나무 밑 바닥 그림자: 건물 바닥 그림자와 같은 색·농도, 해 반대쪽(남동→북서 조명 기준 동남쪽)으로 살짝 밀어 둔다 */
  private shadowGeometry = (() => {
    const g = new THREE.CircleGeometry(2.6, 14);
    g.rotateX(-Math.PI / 2);
    g.translate(0.9, 0.8, -0.6); // 지도 지형면이 DEM 샘플보다 1m 안팎 높을 수 있어 묻히지 않게
    return g;
  })();
  private shadowMaterial = new THREE.MeshBasicMaterial({
    color: 0x0b1220,
    transparent: true,
    opacity: 0.22,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    side: THREE.DoubleSide,
  });
  private tileCache = new Map<string, TileCells>();
  private center: [number, number] | null = null;
  private origin = { x: 0, y: 0, s: 1 };
  private generation = 0;
  private builtFootprints = 0;
  private hasImpreciseElevation = false;
  private lastIdleFix = 0;
  private visible = true;
  private renderMatrix = new THREE.Matrix4();
  private localMatrix = new THREE.Matrix4();
  private readonly rotX = new THREE.Matrix4().makeRotationX(Math.PI / 2);

  constructor(private getSource: () => TreeSourceLayer | null) {
    this.scene.add(new THREE.HemisphereLight(0xf2f6ff, 0x5a5a48, 1.15));
    const sun = new THREE.DirectionalLight(0xfff6e6, 1.1);
    sun.position.set(-0.4, 1, 0.5);
    this.scene.add(sun);
  }

  setVisible(v: boolean) {
    this.visible = v;
    this.map?.triggerRepaint();
  }

  onAdd(map: maplibregl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext) {
    this.map = map;
    this.camera.matrixAutoUpdate = false;
    this.renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
    this.renderer.autoClear = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    map.on('moveend', this.handleMoveEnd);
    map.on('idle', this.handleIdle);
    map.on('terrain', this.handleTerrain);
    this.handleMoveEnd();
  }

  onRemove(map: maplibregl.Map) {
    map.off('moveend', this.handleMoveEnd);
    map.off('idle', this.handleIdle);
    map.off('terrain', this.handleTerrain);
    this.generation++;
    this.disposeMesh();
    this.geometries.forEach((g) => g.dispose());
    this.shadowGeometry.dispose();
    this.shadowMaterial.dispose();
    this.material.dispose();
    this.map = null;
  }

  private handleMoveEnd = () => {
    const map = this.map;
    if (!map || map.getZoom() < MIN_MAP_ZOOM) return;
    const c = map.getCenter();
    if (this.center) {
      const dx = (c.lng - this.center[0]) * 111320 * Math.cos((c.lat * Math.PI) / 180);
      const dy = (c.lat - this.center[1]) * 110574;
      if (Math.hypot(dx, dy) < RECENTER_M) return;
    }
    void this.rebuild([c.lng, c.lat]);
  };

  /** 지형을 켜고 끄거나 배율을 바꾸면 바닥 고도가 달라진다(그대로 두면 나무가 떠 있거나 묻힌다) */
  private handleTerrain = () => {
    if (this.center) void this.rebuild(this.center);
  };

  /** 건물이 더 들어왔거나(첫 로딩) 정밀 지형이 늦게 도착하면 캐시된 판정으로 다시 배치(타일 재다운로드 없음) */
  private handleIdle = () => {
    if (!this.center || !this.map) return;
    const now = performance.now();
    if (now - this.lastIdleFix < 4000) return;
    const count = this.countFootprintsNear(this.center);
    if (this.hasImpreciseElevation || count > this.builtFootprints * 1.25 + 30) {
      this.lastIdleFix = now;
      void this.rebuild(this.center);
    }
  };

  /** 나무 격자 범위(약 ±480m) 안 건물 수. 지역을 옮긴 직후엔 이전 지역 건물만 있어 시가지 판정이 비므로 비교 기준으로 쓴다. */
  private countFootprintsNear(center: [number, number]): number {
    const src = this.getSource();
    if (!src) return 0;
    const dLat = 480 / 110574;
    const dLng = 480 / (111320 * Math.cos((center[1] * Math.PI) / 180));
    let n = 0;
    for (const f of src.getBuildingFootprints()) {
      const g = f.geometry;
      const p = g.type === 'Polygon' ? g.coordinates[0]?.[0] : g.coordinates[0]?.[0]?.[0];
      if (p && Math.abs(p[0] - center[0]) < dLng && Math.abs(p[1] - center[1]) < dLat) n++;
    }
    return n;
  }

  private async rebuild(center: [number, number]) {
    const map = this.map;
    if (!map) return;
    const gen = ++this.generation;
    this.center = center;
    const n = 2 ** Z;
    const fx = ((center[0] + 180) / 360) * n;
    const latRad = (center[1] * Math.PI) / 180;
    const fy = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
    const x0 = Math.floor(fx) - GRID / 2;
    const y0 = Math.floor(fy) - GRID / 2;

    // 1. 타일별 나무 칸 판정(캐시). 오래된 판정은 받기 전에 정리한다(받은 뒤 지우면 지금 격자가 빠질 수 있다)
    if (this.tileCache.size > 400) {
      for (const k of [...this.tileCache.keys()].slice(0, this.tileCache.size - 200)) this.tileCache.delete(k);
    }
    const jobs: Promise<void>[] = [];
    for (let i = 0; i < GRID; i++) {
      for (let j = 0; j < GRID; j++) {
        const key = `${x0 + i}/${y0 + j}`;
        if (this.tileCache.has(key)) continue;
        jobs.push(
          loadTile(x0 + i, y0 + j).then((bm) => {
            if (!bm) return; // 실패는 기억하지 않는다: 일시 오류가 그 자리 나무를 계속 없앴다
            const cv = new OffscreenCanvas(256, 256);
            const ctx = cv.getContext('2d', { willReadFrequently: true })!;
            ctx.drawImage(bm, 0, 0, 256, 256);
            bm.close();
            const d = ctx.getImageData(0, 0, 256, 256).data;
            const out: number[] = [];
            for (let cy = 0; cy < CELLS_PER_TILE; cy++)
              for (let cx = 0; cx < CELLS_PER_TILE; cx++) {
                const t = isTreeCell(d, cx * CELL_PX, cy * CELL_PX);
                if (t) out.push(cx, cy, t[0], t[1], t[2]);
              }
            this.tileCache.set(key, new Float32Array(out));
          })
        );
      }
    }
    await Promise.all(jobs);
    if (gen !== this.generation || !this.map) return;

    // 2. 건물 마스크(칸 단위) + 시가지 블록
    const inside = new Uint8Array(SIDE * SIDE);
    const blocks = SIDE / URBAN_BLOCK;
    const blockHas = new Uint8Array(blocks * blocks);
    const toCell = (lng: number, lat: number): [number, number] => {
      const gx = ((lng + 180) / 360) * n;
      const lr = (lat * Math.PI) / 180;
      const gy = ((1 - Math.log(Math.tan(lr) + 1 / Math.cos(lr)) / Math.PI) / 2) * n;
      return [(gx - x0) * CELLS_PER_TILE, (gy - y0) * CELLS_PER_TILE];
    };
    const src = this.getSource();
    if (src) {
      for (const f of src.getBuildingFootprints()) {
        const g = f.geometry;
        const polys = g.type === 'Polygon' ? [g.coordinates] : g.coordinates;
        for (const poly of polys) {
          const ring = poly[0]?.map((p) => toCell(p[0], p[1]));
          if (!ring || ring.length < 3) continue;
          let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
          for (const [x, y] of ring) {
            minX = Math.min(minX, x); maxX = Math.max(maxX, x);
            minY = Math.min(minY, y); maxY = Math.max(maxY, y);
          }
          if (maxX < 0 || maxY < 0 || minX >= SIDE || minY >= SIDE) continue;
          const bx = Math.floor((minX + maxX) / 2 / URBAN_BLOCK);
          const by = Math.floor((minY + maxY) / 2 / URBAN_BLOCK);
          if (bx >= 0 && by >= 0 && bx < blocks && by < blocks) blockHas[by * blocks + bx] = 1;
          // 외곽선 안쪽 칸 + 벽에 붙은 한 칸(나무가 벽을 뚫지 않게)
          for (let cy = Math.max(0, Math.floor(minY) - 1); cy <= Math.min(SIDE - 1, Math.ceil(maxY)); cy++) {
            for (let cx = Math.max(0, Math.floor(minX) - 1); cx <= Math.min(SIDE - 1, Math.ceil(maxX)); cx++) {
              const px = cx + 0.5, py = cy + 0.5;
              let inPoly = false;
              for (let a = 0, b = ring.length - 1; a < ring.length; b = a++) {
                const [xa, ya] = ring[a];
                const [xb, yb] = ring[b];
                if (ya > py !== yb > py && px < ((xb - xa) * (py - ya)) / (yb - ya) + xa) inPoly = !inPoly;
              }
              if (inPoly) {
                for (let dy = -1; dy <= 1; dy++)
                  for (let dx = -1; dx <= 1; dx++) {
                    const ix = cx + dx, iy = cy + dy;
                    if (ix >= 0 && iy >= 0 && ix < SIDE && iy < SIDE) inside[iy * SIDE + ix] = 1;
                  }
              }
            }
          }
        }
      }
    }
    // 도로 위 칸도 뺀다: 가로수 그늘·녹색 차량이 나무로 잡혀 차도 한가운데 나무가 섰다(반폭은 칸≈3.8m 단위)
    const ROAD_HALF: Record<string, number> = { motorway: 2.5, trunk: 2.2, primary: 2, secondary: 1.6, tertiary: 1.4, minor: 1, service: 0.8, rail: 1 };
    for (const f of map.getSource('openmaptiles-vector') ? map.querySourceFeatures('openmaptiles-vector', { sourceLayer: 'transportation' }) : []) {
      const half = ROAD_HALF[f.properties?.class as string];
      const g = f.geometry;
      if (!half || (g.type !== 'LineString' && g.type !== 'MultiLineString')) continue;
      for (const line of g.type === 'LineString' ? [g.coordinates] : g.coordinates) {
        for (let q = 1; q < line.length; q++) {
          const [ax, ay] = toCell(line[q - 1][0], line[q - 1][1]);
          const [bx, by] = toCell(line[q][0], line[q][1]);
          const steps = Math.ceil(Math.hypot(bx - ax, by - ay) * 2) + 1;
          if (steps > 4000) continue;
          for (let t = 0; t <= steps; t++) {
            const px = ax + ((bx - ax) * t) / steps, py = ay + ((by - ay) * t) / steps;
            const r = Math.ceil(half);
            for (let cy = Math.floor(py) - r; cy <= Math.floor(py) + r; cy++)
              for (let cx = Math.floor(px) - r; cx <= Math.floor(px) + r; cx++)
                if (cx >= 0 && cy >= 0 && cx < SIDE && cy < SIDE && Math.hypot(cx + 0.5 - px, cy + 0.5 - py) <= half) inside[cy * SIDE + cx] = 1;
          }
        }
      }
    }
    const urban = (cx: number, cy: number) => {
      const bx = Math.floor(cx / URBAN_BLOCK), by = Math.floor(cy / URBAN_BLOCK);
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const x = bx + dx, y = by + dy;
          if (x >= 0 && y >= 0 && x < blocks && y < blocks && blockHas[y * blocks + x]) return true;
        }
      return false;
    };

    // 숲 블록: 블록 칸의 40% 이상이 나무면 연속된 산림(그늘진 산비탈은 나무 칸이 덜 잡혀 60%로는 걸러지지 않았다). 건물이 없는 숲 블록은 항공사진만으로 충분하다.
    const blockTrees = new Uint16Array(blocks * blocks);
    for (let i = 0; i < GRID; i++)
      for (let j = 0; j < GRID; j++) {
        const cells = this.tileCache.get(`${x0 + i}/${y0 + j}`);
        if (!cells) continue;
        for (let k = 0; k < cells.length; k += 5) {
          const bx = Math.floor((i * CELLS_PER_TILE + cells[k]) / URBAN_BLOCK);
          const by = Math.floor((j * CELLS_PER_TILE + cells[k + 1]) / URBAN_BLOCK);
          blockTrees[by * blocks + bx]++;
        }
      }
    const forestLimit = URBAN_BLOCK * URBAN_BLOCK * 0.4;
    const isForest = (cx: number, cy: number) => {
      const b = Math.floor(cy / URBAN_BLOCK) * blocks + Math.floor(cx / URBAN_BLOCK);
      return !blockHas[b] && blockTrees[b] >= forestLimit;
    };

    // 3. 나무 배치
    const o = maplibregl.MercatorCoordinate.fromLngLat(center);
    this.origin = { x: o.x, y: o.y, s: o.meterInMercatorCoordinateUnits() };
    const pixToLngLat = (gx: number, gy: number): [number, number] => [
      (gx / n) * 360 - 180,
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n))) * 180) / Math.PI,
    ];
    let seed = 1;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const trees: { x: number; z: number; y: number; s: number; rot: number; c: THREE.Color; kind: number }[] = [];
    let imprecise = false;
    for (let i = 0; i < GRID && trees.length < MAX_TREES; i++) {
      for (let j = 0; j < GRID; j++) {
        const cells = this.tileCache.get(`${x0 + i}/${y0 + j}`);
        if (!cells) continue;
        seed = ((x0 + i) * 73856093) ^ ((y0 + j) * 19349663);
        seed = (Math.abs(seed) % 2147483646) + 1;
        for (let k = 0; k < cells.length && trees.length < MAX_TREES; k += 5) {
          const cx = i * CELLS_PER_TILE + cells[k];
          const cy = j * CELLS_PER_TILE + cells[k + 1];
          const keep = rnd();
          if (inside[cy * SIDE + cx] || !urban(cx, cy) || isForest(cx, cy) || keep > 0.75) continue;
          const gx = x0 + i + (cells[k] + 0.2 + rnd() * 0.6) / CELLS_PER_TILE;
          const gy = y0 + j + (cells[k + 1] + 0.2 + rnd() * 0.6) / CELLS_PER_TILE;
          const ll = pixToLngLat(gx, gy);
          if (photorealCoverage.isCovered(ll[0], ll[1])) continue;
          const el = elevationCache.getFromMapChecked(map, ll);
          if (!el.precise) imprecise = true;
          const m = maplibregl.MercatorCoordinate.fromLngLat(ll);
          // 사진 색은 그늘이 섞여 어둡고 탁하므로 밝히고 채도를 올려 잎 색에 가깝게
          const c = new THREE.Color().setRGB(cells[k + 2] / 255, cells[k + 3] / 255, cells[k + 4] / 255, THREE.SRGBColorSpace);
          // 사진에서 아주 짙은 수관은 상록 침엽수(소나무·잣나무)일 가능성이 높다
          const lum = (cells[k + 2] + cells[k + 3] + cells[k + 4]) / 3;
          const kind = lum < 58 ? 1 : 0;
          // 사진 녹색은 푸른 기가 돌아 채도만 올리면 청록 플라스틱처럼 보였다 → 노란 쪽으로 살짝 돌리고 나무마다 색·밝기를 흩뜨린다
          const jitter = rnd() - 0.5;
          c.offsetHSL(-0.04 + jitter * 0.05, 0.16, 0.05 + jitter * 0.06).multiplyScalar(1.2);
          trees.push({
            x: (m.x - o.x) / this.origin.s,
            z: (m.y - o.y) / this.origin.s,
            y: el.elevation,
            s: 0.75 + rnd() * 0.6,
            rot: rnd() * Math.PI * 2,
            c,
            kind,
          });
        }
      }
    }
    this.hasImpreciseElevation = imprecise;
    this.builtFootprints = this.countFootprintsNear(center);

    // 4. 인스턴스 메시 교체
    this.disposeMesh();
    if (!trees.length) return;
    const mat = new THREE.Matrix4();
    const q = new THREE.Quaternion();
    const up = new THREE.Vector3(0, 1, 0);
    const pos = new THREE.Vector3();
    const scl = new THREE.Vector3();
    const shadows = new THREE.InstancedMesh(this.shadowGeometry, this.shadowMaterial, trees.length);
    trees.forEach((t, idx) => {
      pos.set(t.x, t.y, t.z);
      scl.setScalar(t.s);
      shadows.setMatrixAt(idx, mat.compose(pos, q.identity(), scl));
    });
    shadows.frustumCulled = false;
    shadows.renderOrder = -1;
    this.meshes.push(shadows);
    this.scene.add(shadows);
    for (let kind = 0; kind < this.geometries.length; kind++) {
      const list = trees.filter((t) => t.kind === kind);
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(this.geometries[kind], this.material, list.length);
      list.forEach((t, idx) => {
        q.setFromAxisAngle(up, t.rot);
        pos.set(t.x, t.y - 0.3, t.z);
        // 수관 폭·높이 비율을 나무마다 달리해 같은 모양이 반복돼 보이지 않게(둥근 나무 ~ 키 큰 타원형)
        const h = 0.8 + ((Math.sin(t.rot * 7.3) + 1) / 2) * 0.55;
        const w = 0.85 + ((Math.cos(t.rot * 5.1) + 1) / 2) * 0.35;
        scl.set(t.s * w, t.s * h, t.s * w);
        mesh.setMatrixAt(idx, mat.compose(pos, q, scl));
        mesh.setColorAt(idx, t.c);
      });
      mesh.frustumCulled = false;
      this.meshes.push(mesh);
      this.scene.add(mesh);
    }
    this.map.triggerRepaint();
  }

  private disposeMesh() {
    for (const m of this.meshes) {
      this.scene.remove(m);
      m.dispose();
    }
    this.meshes = [];
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, options: any) {
    const map = this.map;
    if (!map || !this.renderer || !this.meshes.length || !this.visible) return;
    if (map.getZoom() < MIN_MAP_ZOOM - 0.5) return;
    const src = this.getSource();
    if (src && !src.getVisible()) return;
    const raw = extractCustomLayerMatrix(options, map);
    if (!raw) return;
    this.renderMatrix.fromArray(raw as any);
    this.localMatrix
      .makeTranslation(this.origin.x, this.origin.y, 0)
      .scale(new THREE.Vector3(this.origin.s, -this.origin.s, this.origin.s))
      .multiply(this.rotX);
    this.camera.projectionMatrix.copy(this.renderMatrix).multiply(this.localMatrix);
    const prevFbo = options?.defaultFramebuffer ?? null;
    this.renderer.resetState();
    this.renderer.render(this.scene, this.camera);
    (gl as any).bindFramebuffer?.(gl.FRAMEBUFFER, prevFbo);
  }
}
