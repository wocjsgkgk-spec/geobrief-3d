/**
 * src/lib/vendor/vworld3DTilesManager.ts
 *
 * [GeoBrief 3D: V-World 공식 LOD4 OGC 3D Tiles 트리 순회 & 캐시 렌더러 매니저]
 *
 * 국토교통부 브이월드(V-World / XDWorld)의 LOD4 실사 3D 타일셋(tileset.json)을
 * OGC 3D Tiles 1.0 규격에 맞춰 클라이언트에서 고속 파싱하고, 뷰포트 가시 영역과 LOD 레벨에 따라
 * 실사 건물 바이너리(.b3dm)를 Three.js 메인 씬에 무지연(60fps locked)으로 동적 스트리밍/부착하는 핵심 매니저입니다.
 */

import * as THREE from 'three';
import maplibregl from 'maplibre-gl';
import { VWorldB3dmLoader, ParsedB3dmResult } from '@/lib/vendor/vworldB3dmLoader';
import { vworldReverseApiClient, VWorldReverseApiClient, VWorld3DTileset, VWorld3DTilesetRoot } from '@/lib/vendor/vworldReverseApiClient';
import { jiangshanCameraCoalescer } from '@/lib/vendor/jiangshanCameraCoalescer';
import { elevationCache } from '@/utils/elevationCache';
import { computeTileSSE, disposeObject3DResources } from '@/lib/vendor/vworldOpenSourceSuite';

export interface TileBoundingRegion {
  westDeg: number;
  southDeg: number;
  eastDeg: number;
  northDeg: number;
  minHeightM: number;
  maxHeightM: number;
  centerLng: number;
  centerLat: number;
}

export interface CachedTileEntry {
  uri: string;
  region: TileBoundingRegion;
  rtcCenterWgs84?: { lng: number; lat: number; alt: number };
  localMinY: number;
  group: THREE.Group;
  totalVertices: number;
  modelNames: string[];
  lastUsedTime: number;
  visible: boolean;
}

export class VWorld3DTilesManager {
  private static instance: VWorld3DTilesManager | null = null;

  private rootTileset: VWorld3DTileset | null = null;
  private tilesetLoading: boolean = false;
  private currentRegion: string = 'wonju';

  // 240개 LRU 타일 캐시
  private tileCache = new Map<string, CachedTileEntry>();
  private readonly MAX_CACHE_SIZE = 240;

  // 현재 활성화되어 화면에 렌더링 중인 타일의 Bounding Box 목록 (가짜 박스 억제용)
  private activeTileBounds: TileBoundingRegion[] = [];

  // 메인 씬에 등록되는 3D 타일 전용 루트 그룹
  public readonly tilesGroup: THREE.Group = new THREE.Group();

  // 동시 로딩 제어
  private loadingUris = new Set<string>();
  private loadingSubTilesets = new Set<string>();
  private emptyRegions = new Set<string>();
  private onTilesUpdatedCallback: (() => void) | null = null;
  private loadQueue: { uri: string; region: TileBoundingRegion }[] = [];

  public setOnTilesUpdated(cb: (() => void) | null): void {
    this.onTilesUpdatedCallback = cb;
  }
  private isProcessingQueue = false;
  private lastUpdateCtx: {
    map: maplibregl.Map;
    originMercator: { x: number; y: number };
    originMeterScale: number;
    renderer?: THREE.WebGLRenderer | null;
  } | null = null;

  private constructor() {
    this.tilesGroup.name = 'VWorld3DTilesRootGroup';
  }

  public static getInstance(): VWorld3DTilesManager {
    if (!VWorld3DTilesManager.instance) {
      VWorld3DTilesManager.instance = new VWorld3DTilesManager();
    }
    return VWorld3DTilesManager.instance;
  }

  /**
   * OGC 3D Tiles region [west, south, east, north, minHeight, maxHeight] 라디안 배열을 도/미터 단위로 파싱
   */
  public static parseBoundingRegion(regionArray?: number[]): TileBoundingRegion | null {
    if (!Array.isArray(regionArray) || regionArray.length < 6) return null;
    const RAD2DEG = 180.0 / Math.PI;
    const westDeg = regionArray[0] * RAD2DEG;
    const southDeg = regionArray[1] * RAD2DEG;
    const eastDeg = regionArray[2] * RAD2DEG;
    const northDeg = regionArray[3] * RAD2DEG;
    const minHeightM = regionArray[4];
    const maxHeightM = regionArray[5];

    return {
      westDeg,
      southDeg,
      eastDeg,
      northDeg,
      minHeightM,
      maxHeightM,
      centerLng: (westDeg + eastDeg) * 0.5,
      centerLat: (southDeg + northDeg) * 0.5,
    };
  }

  /**
   * V-World .b3dm 타원체고(Ellipsoidal) 및 RTC_CENTER 기반 MapLibre DEM 정표고(Orthometric) 정밀 정합
   */
  public static computeTileElevationY(
    map: maplibregl.Map,
    targetLng: number,
    targetLat: number,
    rtcAlt: number,
    localMinY: number
  ): number {
    const GEOID_OFFSET_M = 26.8;
    if (!map.getTerrain()) {
      return -localMinY;
    }
    const terrainElev = Math.max(0, elevationCache.getFromMap(map, [targetLng, targetLat]) || 0);
    if (rtcAlt > 10) {
      const rawDelta = terrainElev - (rtcAlt - GEOID_OFFSET_M + localMinY);
      return rtcAlt - GEOID_OFFSET_M + Math.max(-15, Math.min(15, rawDelta));
    }
    const orthoBase = localMinY - GEOID_OFFSET_M;
    const demAdjust = terrainElev > 0 ? Math.max(-12, Math.min(12, terrainElev - orthoBase)) : 0;
    return -GEOID_OFFSET_M + demAdjust;
  }

  /**
   * 지역 전환 시 기존 타일셋 메쉬 및 캐시를 깨끗이 초기화하고 신규 지역 타일셋 로드
   */
  public switchRegion(region: string = 'wonju'): void {
    const normalized = (region || 'wonju').toLowerCase();
    if (this.currentRegion === normalized && this.rootTileset) return;

    this.loadQueue = [];
    this.activeTileBounds = [];
    this.loadingUris.clear();
    this.loadingSubTilesets.clear();
    this.rootTileset = null;
    this.tilesetLoading = false;

    this.tileCache.forEach((entry) => {
      this.tilesGroup.remove(entry.group);
      disposeObject3DResources(entry.group);
    });
    this.tileCache.clear();
    this.currentRegion = normalized;
    this.initTileset(normalized);
  }

  /**
   * 외부/보조 타일셋 트리의 모든 상대 content.uri에 디렉토리 접두사 재귀 부여
   */
  public static prefixTilesetUris(node: VWorld3DTilesetRoot, prefix: string): void {
    if (!node || !prefix) return;
    if (
      node.content?.uri &&
      !node.content.uri.startsWith(prefix) &&
      !node.content.uri.startsWith('TG9E') &&
      !node.content.uri.startsWith('Gangwon-do/')
    ) {
      node.content = { ...node.content, uri: `${prefix}${node.content.uri}` };
    }
    if (Array.isArray(node.children)) {
      for (let i = 0; i < node.children.length; i++) {
        VWorld3DTilesManager.prefixTilesetUris(node.children[i], prefix);
      }
    }
  }

  /**
   * 브이월드 지역 타일셋(tileset.json) + 강원 18개 시·군 전역 TG9EMURJRkY 격자 타일셋 병합 로드
   */
  public async initTileset(region: string = 'wonju'): Promise<void> {
    const normalized = (region || 'wonju').toLowerCase();
    if (this.emptyRegions.has(normalized)) return;
    if (this.rootTileset && this.currentRegion === normalized) return;
    if (this.tilesetLoading) return;

    this.tilesetLoading = true;
    this.currentRegion = normalized;

    try {
      const primaryTileset = await vworldReverseApiClient.fetchRegional3DTileset(normalized);
      if (this.currentRegion !== normalized) return;

      const rootTileset: VWorld3DTileset = primaryTileset && primaryTileset.root
        ? primaryTileset
        : {
            asset: { version: '1.0', tileType: 'b3dm' },
            geometricError: 2048.0,
            root: {
              boundingVolume: {
                // 강원특별자치도 전역 포괄 [127.0..129.5, 37.0..38.6] 라디안
                region: [2.216568, 0.645771, 2.259852, 0.673697, -50, 1800],
              },
              geometricError: 2048.0,
              refine: 'ADD',
              children: [],
            },
          };

      this.rootTileset = rootTileset;

      // 1. 원주·강릉 교량 전용 3D 타일셋 병합
      if (normalized === 'wonju' || normalized === 'gangneung') {
        const bridgeKey = normalized === 'wonju' ? 'wonju-bridge' : 'gangneung-bridge';
        const bridgePrefix = normalized === 'wonju' ? 'Gangwon-do/Wonju-si-bridge/' : 'Gangwon-do/Gangneung-si-bridge/';
        vworldReverseApiClient.fetchRegional3DTileset(bridgeKey).then((bridgeTs) => {
          if (bridgeTs?.root && this.rootTileset === rootTileset && this.currentRegion === normalized) {
            VWorld3DTilesManager.prefixTilesetUris(bridgeTs.root, bridgePrefix);
            const bridgeChildren = Array.isArray(bridgeTs.root.children) && bridgeTs.root.children.length > 0
              ? bridgeTs.root.children
              : [bridgeTs.root];
            rootTileset.root.children = [...(rootTileset.root.children || []), ...bridgeChildren];
            if (this.lastUpdateCtx) {
              const ctx = this.lastUpdateCtx;
              this.update(ctx.map, ctx.originMercator, ctx.originMeterScale, ctx.renderer);
            }
          }
        }).catch(() => {});
      }

      // 2. 강원 18개 시·군 전역 V-World LOD3 격자(TG9EMURJRkY) 타일셋 병합
      const gridIds = VWorldReverseApiClient.GANGWON_REGION_LOD_GRIDS[normalized] || ['517'];
      const gridPromises = gridIds.map(async (gridId) => {
        try {
          const gridTs = await vworldReverseApiClient.fetchRegional3DTileset(`lod-${gridId}`);
          if (gridTs?.root && this.rootTileset === rootTileset && this.currentRegion === normalized) {
            VWorld3DTilesManager.prefixTilesetUris(gridTs.root, `TG9EMURJRkY/${gridId}/`);
            const gridChildren = Array.isArray(gridTs.root.children) && gridTs.root.children.length > 0
              ? gridTs.root.children
              : [gridTs.root];
            rootTileset.root.children = [...(rootTileset.root.children || []), ...gridChildren];
          }
        } catch {
          // ignore individual grid fetch warning
        }
      });

      if (!primaryTileset?.root) {
        // 비-TG9ENA 14개 시·군은 첫 격자 로드 완료까지 대기 후 즉시 렌더링 트리거
        await Promise.allSettled(gridPromises);
      } else {
        Promise.allSettled(gridPromises).then(() => {
          if (this.rootTileset === rootTileset && this.currentRegion === normalized && this.lastUpdateCtx) {
            const ctx = this.lastUpdateCtx;
            this.update(ctx.map, ctx.originMercator, ctx.originMeterScale, ctx.renderer);
          }
        });
      }
    } catch (err) {
      console.warn('[VWorld3DTilesManager] Error initializing tileset:', err);
    } finally {
      this.tilesetLoading = false;
      if (this.rootTileset && this.lastUpdateCtx) {
        const ctx = this.lastUpdateCtx;
        this.update(ctx.map, ctx.originMercator, ctx.originMeterScale, ctx.renderer);
      }
    }
  }

  /**
   * 뷰포트 내 가시성 및 LOD 판단 후 타일 동적 로드/갱신 (60fps 무지연 보장)
   */
  public update(
    map: maplibregl.Map,
    originMercator: { x: number; y: number },
    originMeterScale: number,
    renderer?: THREE.WebGLRenderer | null
  ): void {
    this.lastUpdateCtx = { map, originMercator, originMeterScale, renderer };
    if (!this.rootTileset || !this.rootTileset.root) {
      if (!this.tilesetLoading) {
        this.initTileset(this.currentRegion);
      }
      return;
    }

    // 마우스 조작 중(드래그, 틸트, 줌, 회전)에는 무거운 연산 100% 동결
    if (map.isMoving() || map.isRotating() || map.isZooming()) {
      return;
    }

    // 강원 18개 시·군 전역 패닝 시 현재 카메라 좌표에 맞는 지역 3D Tiles로 자동 전환
    const mapCenter = map.getCenter();
    const detectedRegion = vworldReverseApiClient.getBest3DTilesRegion(mapCenter.lng, mapCenter.lat);
    if (detectedRegion && detectedRegion !== this.currentRegion) {
      this.switchRegion(detectedRegion);
      return;
    }

    const bounds = map.getBounds();
    const viewWest = bounds.getWest() - 0.002;
    const viewEast = bounds.getEast() + 0.002;
    const viewSouth = bounds.getSouth() - 0.002;
    const viewNorth = bounds.getNorth() + 0.002;
    const zoom = map.getZoom();

    const visibleTilesToRender: { uri: string; region: TileBoundingRegion }[] = [];
    this.traverseTilesetNode(
      this.rootTileset.root,
      viewWest,
      viewSouth,
      viewEast,
      viewNorth,
      zoom,
      visibleTilesToRender
    );

    // [NASA-AMMOS/3DTilesRendererJS (MIT)] 뷰포트 중심 거리 + SSE 기반 내림차순 우선순위 정렬 (최대 24개 근접 핵심 타일)
    const centerLng = mapCenter.lng;
    const centerLat = mapCenter.lat;
    visibleTilesToRender.sort((a, b) => {
      const da = Math.max(10, Math.hypot((a.region.centerLng - centerLng) * 88900, (a.region.centerLat - centerLat) * 111000));
      const db = Math.max(10, Math.hypot((b.region.centerLng - centerLng) * 88900, (b.region.centerLat - centerLat) * 111000));
      return computeTileSSE(40.0, db) < computeTileSSE(40.0, da) ? -1 : 1;
    });
    const prioritizedTiles = visibleTilesToRender.slice(0, 48);

    const now = Date.now();
    const activeUris = new Set<string>();
    const newActiveBounds: TileBoundingRegion[] = [];

    // 1. 이미 캐시에 존재하는 타일 즉각 표시 & 위치 보정
    for (let i = 0; i < prioritizedTiles.length; i++) {
      const item = prioritizedTiles[i];
      activeUris.add(item.uri);

      const cached = this.tileCache.get(item.uri);
      if (cached) {
        cached.lastUsedTime = now;
        if (!cached.visible) {
          cached.visible = true;
          cached.group.visible = true;
        }
        newActiveBounds.push(item.region);

        // 기준 원점(originMercator) 및 타원체고-정표고(DEM) 정밀 정합
        const targetLng = cached.rtcCenterWgs84?.lng ?? item.region.centerLng;
        const targetLat = cached.rtcCenterWgs84?.lat ?? item.region.centerLat;
        const elevY = VWorld3DTilesManager.computeTileElevationY(
          map,
          targetLng,
          targetLat,
          cached.rtcCenterWgs84?.alt ?? 0,
          cached.localMinY
        );
        const tileMerc = maplibregl.MercatorCoordinate.fromLngLat([targetLng, targetLat], 0);
        const dx = (tileMerc.x - originMercator.x) / originMeterScale;
        const dz = (tileMerc.y - originMercator.y) / originMeterScale;
        cached.group.position.set(dx, elevY, dz);
        cached.group.updateMatrix();
      } else if (!this.loadingUris.has(item.uri) && !this.loadQueue.some((q) => q.uri === item.uri)) {
        // 미캐싱 타일은 큐에 추가 (중복 적재 방지)
        this.loadQueue.push(item);
      }
    }

    // 2. 화면 밖으로 벗어난 타일 가시성 숨김 처리 (메모리는 보존)
    this.tileCache.forEach((entry, uri) => {
      if (!activeUris.has(uri) && entry.visible) {
        entry.visible = false;
        entry.group.visible = false;
      }
    });

    this.activeTileBounds = newActiveBounds;

    // 3. 비동기 점진적 타일 로드 실행
    this.processLoadQueue(map, originMercator, originMeterScale, renderer);
    this.cleanupLruCache();
  }

  /**
   * 타일 계층 트리 순회 및 Frustum/BBox 교차 검사
   */
  private traverseTilesetNode(
    node: VWorld3DTilesetRoot,
    vWest: number,
    vSouth: number,
    vEast: number,
    vNorth: number,
    zoom: number,
    outTiles: { uri: string; region: TileBoundingRegion }[]
  ): void {
    const region = VWorld3DTilesManager.parseBoundingRegion(node.boundingVolume?.region);
    if (!region) return;

    // 뷰포트 Bounding Box 교차 판정
    const overlaps =
      region.westDeg <= vEast &&
      region.eastDeg >= vWest &&
      region.southDeg <= vNorth &&
      region.northDeg >= vSouth;

    if (!overlaps) return;

    const uri = node.content?.uri;
    if (uri && uri.endsWith('.json')) {
      this.expandExternalSubTileset(node, uri, this.currentRegion);
      return;
    }

    const isB3dm = Boolean(uri && uri.endsWith('.b3dm'));
    const hasChildren = Boolean(node.children && node.children.length > 0);

    // [OGC 3D Tiles 1.0 사양 정밀 LOD 선별]:
    // - 줌 14.4 이상 도심 뷰에서는 상세 자식 노드(LOD 3/4)로 재귀(REPLACE)하여 최고 정밀도 메쉬 표출
    // - 자식 노드가 없는 리프(Leaf) 노드이거나 원거리 뷰일 때는 현재 노드의 b3dm 채택하여 중복 중첩 원천 차단
    if (isB3dm && (!hasChildren || zoom < 14.4 || node.refine === 'ADD')) {
      outTiles.push({ uri: uri!, region });
    }

    if (hasChildren && (zoom >= 14.4 || !isB3dm || node.refine === 'ADD')) {
      for (let i = 0; i < node.children!.length; i++) {
        this.traverseTilesetNode(node.children![i], vWest, vSouth, vEast, vNorth, zoom, outTiles);
      }
    }
  }

  /**
   * 춘천·강릉·원주 등에서 사용하는 외부 .json 서브 타일셋($S_1_2_from_tileset.json 등)을 비동기로 확장
   */
  private async expandExternalSubTileset(
    node: VWorld3DTilesetRoot,
    uri: string,
    regionAtStart: string
  ): Promise<void> {
    const key = `${regionAtStart}:${uri}`;
    if (this.loadingSubTilesets.has(key)) return;
    this.loadingSubTilesets.add(key);

    try {
      const sep = uri.includes('?') ? '&' : '?';
      const url = `/api/vworld/3dtiles/${uri}${sep}region=${encodeURIComponent(regionAtStart)}`;
      const res = await fetch(url);
      if (!res.ok) return;
      const text = (await res.text()).replace(/^\uFEFF/, '').trim();
      if (!text) return;
      const subJson = JSON.parse(text);
      if (this.currentRegion !== regionAtStart || !subJson?.root) return;

      const subRoot = subJson.root as VWorld3DTilesetRoot;
      const lastSlash = uri.lastIndexOf('/');
      const baseSubDir = lastSlash >= 0 ? uri.slice(0, lastSlash + 1) : '';
      if (baseSubDir) {
        VWorld3DTilesManager.prefixTilesetUris(subRoot, baseSubDir);
      }
      const expandedChildren =
        Array.isArray(subRoot.children) && subRoot.children.length > 0
          ? subRoot.children
          : [subRoot];
      node.children = [...(node.children || []), ...expandedChildren];
      node.content = undefined;

      if (this.lastUpdateCtx) {
        const ctx = this.lastUpdateCtx;
        this.update(ctx.map, ctx.originMercator, ctx.originMeterScale, ctx.renderer);
      }
    } catch {
      // ignore invalid external sub-tileset
    }
  }

  /**
   * 점진적 비동기 타일 다운로드 및 디코딩 (프레임 스톨 방지)
   */
  private async processLoadQueue(
    map: maplibregl.Map,
    originMercator: { x: number; y: number },
    originMeterScale: number,
    renderer?: THREE.WebGLRenderer | null
  ): Promise<void> {
    if (this.isProcessingQueue || this.loadQueue.length === 0) return;
    this.isProcessingQueue = true;
    const activeRegionAtStart = this.currentRegion;

    try {
      const CONCURRENT_TILE_LOADS = 6;
      while (this.loadQueue.length > 0) {
        if (this.currentRegion !== activeRegionAtStart) break;

        // 카메라 이동/회전/줌 중에는 3D 타일 디코딩을 양보하여 60fps 완벽 유지
        if (jiangshanCameraCoalescer.isInteracting || map.isMoving() || map.isRotating() || map.isZooming()) {
          await new Promise((r) => setTimeout(r, 120));
          continue;
        }

        const batch: { uri: string; region: TileBoundingRegion }[] = [];
        while (batch.length < CONCURRENT_TILE_LOADS && this.loadQueue.length > 0) {
          const item = this.loadQueue.shift();
          if (!item || this.tileCache.has(item.uri) || this.loadingUris.has(item.uri)) continue;
          this.loadingUris.add(item.uri);
          batch.push(item);
        }
        if (batch.length === 0) continue;

        let loadedInBatch = 0;
        await Promise.allSettled(
          batch.map(async (item) => {
            try {
              const sep = item.uri.includes('?') ? '&' : '?';
              const tileUrl = `/api/vworld/3dtiles/${item.uri}${sep}region=${encodeURIComponent(activeRegionAtStart)}`;
              const parsed: ParsedB3dmResult = await VWorldB3dmLoader.loadFromUrl(tileUrl, renderer);
              if (this.currentRegion !== activeRegionAtStart) return;

              const group = parsed.scene;
              group.name = `Tile_${item.uri}`;
              group.frustumCulled = false;

              // Mercator 상대 좌표 및 타원체고-정표고(DEM) 정밀 정합
              const targetLng = parsed.rtcCenterWgs84?.lng ?? item.region.centerLng;
              const targetLat = parsed.rtcCenterWgs84?.lat ?? item.region.centerLat;
              const elevY = VWorld3DTilesManager.computeTileElevationY(
                map,
                targetLng,
                targetLat,
                parsed.rtcCenterWgs84?.alt ?? 0,
                parsed.localMinY
              );

              const tileMerc = maplibregl.MercatorCoordinate.fromLngLat([targetLng, targetLat], 0);
              const dx = (tileMerc.x - originMercator.x) / originMeterScale;
              const dz = (tileMerc.y - originMercator.y) / originMeterScale;

              group.position.set(dx, elevY, dz);
              group.updateMatrix();

              this.tilesGroup.add(group);

              const modelNames = parsed.batchTable?.MODEL_NAME || [];

              this.tileCache.set(item.uri, {
                uri: item.uri,
                region: item.region,
                rtcCenterWgs84: parsed.rtcCenterWgs84 ?? undefined,
                localMinY: parsed.localMinY,
                group,
                totalVertices: parsed.totalVertices,
                modelNames,
                lastUsedTime: Date.now(),
                visible: true,
              });
              this.activeTileBounds.push(item.region);
              loadedInBatch++;
            } catch (tileErr) {
              console.warn(`[VWorld3DTilesManager] Tile load notice (${item.uri}):`, tileErr);
            } finally {
              this.loadingUris.delete(item.uri);
            }
          })
        );

        if (loadedInBatch > 0 && this.currentRegion === activeRegionAtStart) {
          this.onTilesUpdatedCallback?.();
        }
        map.triggerRepaint();
        await new Promise((r) => setTimeout(r, 4));
      }
    } finally {
      this.isProcessingQueue = false;
    }
  }

  /**
   * LRU 캐시 정리 (최대 개수 초과 시 가장 오래된 비가시 타일 안전 해제)
   */
  private cleanupLruCache(): void {
    if (this.tileCache.size <= this.MAX_CACHE_SIZE) return;

    const entries = Array.from(this.tileCache.entries()).sort(
      (a, b) => a[1].lastUsedTime - b[1].lastUsedTime
    );

    for (let i = 0; i < entries.length && this.tileCache.size > this.MAX_CACHE_SIZE; i++) {
      const [uri, entry] = entries[i];
      if (!entry.visible) {
        this.tilesGroup.remove(entry.group);
        disposeObject3DResources(entry.group);
        this.tileCache.delete(uri);
      }
    }
  }

  /**
   * 해당 건물의 좌표(cLng, cLat)가 현재 로드된 실사 3D 타일 영역에 포함되는지 여부 판별
   * (포함 시 절차적 직육면체 박스 생성을 100% 억제하여 Z-Fighting 및 중복 제거)
   */
  public isBuildingSuppressed(cLng: number, cLat: number): boolean {
    if (this.activeTileBounds.length === 0) return false;

    for (let i = 0; i < this.activeTileBounds.length; i++) {
      const b = this.activeTileBounds[i];
      if (
        cLng >= b.westDeg &&
        cLng <= b.eastDeg &&
        cLat >= b.southDeg &&
        cLat <= b.northDeg
      ) {
        return true;
      }
    }
    return false;
  }

  /**
   * 현재 로드된 실사 3D 타일 개수 반환
   */
  public getLoadedTilesCount(): number {
    return this.tileCache.size;
  }

  /**
   * 현재 씬에서 활성화된 실사 3D 타일 개수 반환
   */
  public getActiveTilesCount(): number {
    let count = 0;
    this.tileCache.forEach((entry) => {
      if (entry.visible) count++;
    });
    return count;
  }
}

export const vworld3DTilesManager = VWorld3DTilesManager.getInstance();
