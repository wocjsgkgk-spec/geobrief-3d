/**
 * elevationCache.ts
 *
 * [1단계: 3D 지형 연산 병목 해소 및 고도 캐싱 최적화]
 * - 렌더링 루프 및 move 이벤트에서 매 프레임 queryTerrainElevation 호출 방지
 * - 지형 표고(Z값)를 좌표 해시 기반 Map 객체에 캐싱하여 중복 연산 완전 제거
 * - 건물 다각형 정점 전체 샘플링 대신 중심점(Centroid) 1회 샘플링으로 연산량 90% 이상 감축
 */

import type maplibregl from 'maplibre-gl';

/**
 * 실제 해발고도(m). map.queryTerrainElevation은 지형 과장 배율이 곱해진 값이라(렌더링 배치용)
 * 측정·분석 수치에 그대로 쓰면 배율 2×에서 표고·경사·토공량이 두 배가 된다.
 */
export function trueTerrainElevation(map: maplibregl.Map, lngLat: maplibregl.LngLatLike): number | null {
  const v = map.queryTerrainElevation(lngLat);
  return v == null ? v : v / (map.getTerrain()?.exaggeration || 1);
}

/** 이 줌 이상 DEM에서 얻은 고도만 확정값으로 캐시한다 (z11 이하는 산지에서 수십 m 오차) */
const PRECISE_DEM_ZOOM = 12;

/**
 * 지형(DEM) 소스에 로드된 타일 목록. MapLibre 내부 구조라 버전별로 경로가 다르다
 * (v5: terrain.tileManager.tileManager._inViewTiles, 이전: terrain.sourceCache.sourceCache._tiles).
 * 읽을 수 없으면 null.
 */
/**
 * map.queryTerrainElevation과 같은 값을 더 싸게 얻는다.
 * MapLibre는 조회 한 번마다 화면 전체 커버링 타일을 다시 계산해 조회 줌을 정한다(프로파일상 건물·나무 배치 시간의 대부분).
 * 그 줌(화면 최대 타일 줌 = floor(zoom), DEM 최대 줌으로 제한)을 250ms 동안 재사용하고 해당 줌 DEM에서 바로 읽는다.
 */
let fastZoomStamp = 0;
let fastZoom = 0;
export function fastTerrainElevation(map: maplibregl.Map, coord: [number, number]): number | null {
  const terrain = (map as any).terrain;
  const tm = terrain?.tileManager ?? terrain?.sourceCache;
  if (!terrain || typeof terrain.getElevationForLngLatZoom !== 'function' || !tm || typeof tm.maxzoom !== 'number') {
    return map.queryTerrainElevation(coord as any);
  }
  const now = performance.now();
  if (now - fastZoomStamp > 250) {
    fastZoomStamp = now;
    fastZoom = Math.max(0, Math.min(tm.maxzoom, Math.floor(map.getZoom())));
  }
  const ll = { lng: coord[0], lat: coord[1], wrap() { return this; } };
  return terrain.getElevationForLngLatZoom(ll, fastZoom);
}

function listDemTiles(map: maplibregl.Map): any[] | null {
  const terrain = (map as any).terrain;
  const outer = terrain?.tileManager ?? terrain?.sourceCache;
  const inner = outer?.tileManager ?? outer?.sourceCache;
  if (!inner) return null;
  const out: any[] = [];
  const add = (store: any) => {
    if (!store) return;
    if (typeof store.getAllTiles === 'function') out.push(...store.getAllTiles());
    else if (store._tiles) out.push(...Object.values(store._tiles));
    else if (store instanceof Map) out.push(...store.values());
    else if (typeof store === 'object') out.push(...Object.values(store));
  };
  add(inner._inViewTiles ?? inner._tiles);
  return out.length > 0 ? out : null;
}

export class ElevationCache {
  private cache = new Map<string, number>();
  private maxCacheSize = 20000;
  private isInteractionLocked = false;

  /**
   * 회전/이동 인터랙션 중 무거운 지형 표고 쿼리 잠금 제어
   */
  public setInteractionLock(locked: boolean): void {
    this.isInteractionLocked = locked;
  }

  public isLocked(): boolean {
    return this.isInteractionLocked;
  }

  public has(coord: [number, number]): boolean {
    if (!coord || !Number.isFinite(coord[0]) || !Number.isFinite(coord[1])) return false;
    return this.cache.has(this.makeCoordKey(coord[0], coord[1]));
  }

  /**
   * 경위도 좌표를 정밀도 5자리(약 1m 오차) 문자열 키로 변환
   */
  private makeCoordKey(lng: number, lat: number): string {
    return `${lng.toFixed(5)},${lat.toFixed(5)}`;
  }

  /**
   * 단일 좌표의 지형 고도를 캐시에서 조회하거나, 없을 경우 쿼리 후 캐싱
   */
  public get(
    coord: [number, number],
    queryFn?: (c: [number, number]) => number | null
  ): number {
    if (!coord || !Number.isFinite(coord[0]) || !Number.isFinite(coord[1])) {
      return 0;
    }

    const key = this.makeCoordKey(coord[0], coord[1]);
    const cached = this.cache.get(key);
    if (cached !== undefined) {
      return cached;
    }

    // [인터랙션 잠금] 회전/이동 중에는 비캐시 신규 고도 쿼리(queryTerrainElevation) 일체 차단
    if (this.isInteractionLocked) {
      return 0;
    }

    let elevation = 0;
    let hasValidQuery = false;
    if (queryFn) {
      const q = queryFn(coord);
      if (q !== null && q !== undefined && Number.isFinite(q) && !Number.isNaN(q)) {
        elevation = Math.round(q * 10) / 10;
        hasValidQuery = true;
      }
    }

    // [중요: 지형 타일 미로드 시 0m 영구 캐싱 방지]
    // DEM 타일이 준비되어 유효한 양수 표고가 조회된 경우에만 캐시에 저장
    if (hasValidQuery && elevation > 0) {
      if (this.cache.size >= this.maxCacheSize) {
        const firstKey = this.cache.keys().next().value;
        if (firstKey) this.cache.delete(firstKey);
      }
      this.cache.set(key, elevation);
    }
    return elevation;
  }

  /**
   * MapLibre Map 인스턴스를 통한 고도 조회 및 캐싱.
   * 지역 이동 직후에는 저해상도 DEM(z≤11)만 올라와 있어 산지에서 수십 m 틀린 값이 나온다
   * (태백 황지동: z11=759.5m, z12+=683.7m). 그런 값은 돌려주되 캐시에는 넣지 않는다.
   */
  public getFromMap(map: maplibregl.Map | null, coord: [number, number]): number {
    return this.getFromMapChecked(map, coord).elevation;
  }

  /**
   * 고도와 함께 그 값이 정밀 DEM(z≥12)에서 나온 것인지 알려준다.
   * precise=false면 호출 측은 임시 고도로 취급해 정밀 DEM 로드 후 다시 앉혀야 한다.
   */
  public getFromMapChecked(map: maplibregl.Map | null, coord: [number, number]): { elevation: number; precise: boolean } {
    if (!map || !coord || !Number.isFinite(coord[0]) || !Number.isFinite(coord[1])) return { elevation: 0, precise: false };
    const key = this.makeCoordKey(coord[0], coord[1]);
    const cached = this.cache.get(key);
    if (cached !== undefined) return { elevation: cached, precise: true };
    if (this.isInteractionLocked || typeof map.queryTerrainElevation !== 'function') return { elevation: 0, precise: false };

    const q = fastTerrainElevation(map, coord);
    if (q === null || q === undefined || !Number.isFinite(q)) return { elevation: 0, precise: false };
    const elevation = Math.round(q * 10) / 10;
    if (elevation <= 0) return { elevation, precise: false };

    const precise = this.demZoomAt(map, coord[0], coord[1]) >= PRECISE_DEM_ZOOM;
    if (precise) {
      if (this.cache.size >= this.maxCacheSize) {
        const firstKey = this.cache.keys().next().value;
        if (firstKey) this.cache.delete(firstKey);
      }
      this.cache.set(key, elevation);
    }
    return { elevation, precise };
  }

  /** 정밀 DEM이 해당 지점에 올라왔는지 (캐시에 있거나 z≥12 타일이 로드됨) */
  public hasPreciseDem(map: maplibregl.Map | null, coord: [number, number]): boolean {
    if (!map || !coord) return false;
    if (this.cache.has(this.makeCoordKey(coord[0], coord[1]))) return true;
    return this.demZoomAt(map, coord[0], coord[1]) >= PRECISE_DEM_ZOOM;
  }

  private loadedDemTiles = new Set<string>();
  private loadedDemMaxZ = -1;
  private loadedDemStamp = 0;
  private demUnreadable = false;

  /**
   * 해당 지점을 덮는 로드된 DEM 타일의 최대 줌. DEM 소스 내부 구조를 읽을 수 없으면 99(검사 생략).
   */
  private demZoomAt(map: maplibregl.Map, lng: number, lat: number): number {
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (now - this.loadedDemStamp > 250) {
      this.loadedDemStamp = now;
      this.loadedDemTiles.clear();
      this.loadedDemMaxZ = -1;
      const tiles = listDemTiles(map);
      this.demUnreadable = !tiles;
      for (const t of tiles ?? []) {
        const c = t?.tileID?.canonical;
        if (!c || !t.dem) continue;
        this.loadedDemTiles.add(`${c.z}/${c.x}/${c.y}`);
        if (c.z > this.loadedDemMaxZ) this.loadedDemMaxZ = c.z;
      }
    }
    if (this.demUnreadable) return 99;
    const sinLat = Math.sin((lat * Math.PI) / 180);
    const fx = (lng + 180) / 360;
    const fy = 0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI);
    for (let z = this.loadedDemMaxZ; z >= 0; z--) {
      const n = 1 << z;
      if (this.loadedDemTiles.has(`${z}/${Math.floor(fx * n)}/${Math.floor(fy * n)}`)) return z;
    }
    return -1;
  }

  /**
   * 다각형 정점 배열의 중심점(Centroid)을 고속 계산
   */
  public getPolygonCentroid(
    ring: [number, number][] | number[][]
  ): [number, number] {
    if (!ring || ring.length === 0) return [0, 0];
    if (ring.length === 1) return [ring[0][0], ring[0][1]];

    let sumLng = 0;
    let sumLat = 0;
    const len = ring.length;

    for (let i = 0; i < len; i++) {
      sumLng += ring[i][0];
      sumLat += ring[i][1];
    }

    return [sumLng / len, sumLat / len];
  }

  /**
   * 건물 다각형 전체 정점을 순회하지 않고, 중심점 1개만 샘플링하여 고도 반환 (연산량 90% 이상 절감)
   */
  public getElevationForPolygon(
    ring: [number, number][] | number[][],
    queryFn?: (c: [number, number]) => number | null
  ): number {
    const centroid = this.getPolygonCentroid(ring);
    return this.get(centroid, queryFn);
  }

  /**
   * MapLibre Map 인스턴스를 통한 다각형 중심점 고도 조회
   */
  public getElevationForPolygonFromMap(
    map: maplibregl.Map | null,
    ring: [number, number][] | number[][]
  ): number {
    const centroid = this.getPolygonCentroid(ring);
    return this.getFromMap(map, centroid);
  }

  /**
   * 지형 On/Off 또는 DEM 소스 변경 시 캐시 전면 초기화
   */
  public clear(): void {
    this.cache.clear();
  }

  /**
   * 현재 캐시 항목 수 반환
   */
  public get size(): number {
    return this.cache.size;
  }
}

// 전역 싱글톤 인스턴스
export const elevationCache = new ElevationCache();

// 편의 헬퍼 함수
export function getCachedElevation(
  coord: [number, number],
  queryFn?: (c: [number, number]) => number | null
): number {
  return elevationCache.get(coord, queryFn);
}

export function getCentroidElevation(
  ring: [number, number][] | number[][],
  queryFn?: (c: [number, number]) => number | null
): number {
  return elevationCache.getElevationForPolygon(ring, queryFn);
}

export function clearElevationCache(): void {
  elevationCache.clear();
}
