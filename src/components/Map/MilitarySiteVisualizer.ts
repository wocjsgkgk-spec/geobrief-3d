/**
 * components/Map/MilitarySiteVisualizer.ts
 *
 * [GeoBrief 3D 3단계: 강원 18개 시·군 군 유휴부지 정밀 표시 & 렌더링 무결성 마감]
 *
 * 1. 4중 초고시인성 3D 경계 시각화:
 *    - 선택된 군 유휴부지 외곽 에메랄드 네온 이중 경계선 (#10b981, 두께 4px, 블러 2px)
 *    - 내부 백색 전술 점선 (#ffffff, dasharray: [3, 2])
 *    - 반투명 구역 에메랄드 하이라이트 (opacity: 0.28)
 *
 * 2. 부지 상공 고정형 3D 플로팅 배지:
 *    - [🛡️ 부지명 | 총면적 ㎡ (평) | 용도지역]
 *    - 원클릭 [현재 영내 군 막사·연병장 3D] ↔ [미래 복합개발 마스터플랜 3D] 전환 스위치
 */

import maplibregl from 'maplibre-gl';
import { setMilitarySiteClearing } from '@/utils/master3DRendererManager';
import {
  GANGWON_18_MILITARY_SITES,
  Gangwon18MilitarySite,
  getGangwon18MilitarySiteById,
  generateAllMilitarySitesGeoJSON,
  MilitarySiteDisplayMode,
} from '@/constants/gangwon18MilitarySites';

export interface MilitarySiteVisualizerOptions {
  onSelectSite?: (siteId: string) => void;
  onModeChange?: (siteId: string, mode: MilitarySiteDisplayMode) => void;
  initialMode?: MilitarySiteDisplayMode;
}

export class MilitarySiteVisualizer {
  private map: maplibregl.Map | null = null;
  private markers: Map<string, maplibregl.Marker> = new Map();
  private currentMode: MilitarySiteDisplayMode = 'future_masterplan';
  private selectedSiteId: string = 'wj-1st-logistics';
  /** 사용자가 X로 닫은 부지 배지. 해당 부지를 다시 선택하면 다시 보인다. */
  private dismissedSiteIds = new Set<string>();
  private options: MilitarySiteVisualizerOptions;
  private isVisible = true;

  constructor(options: MilitarySiteVisualizerOptions = {}) {
    this.options = options;
    this.currentMode = options.initialMode || 'future_masterplan';
    setMilitarySiteClearing(this.currentMode === 'future_masterplan');
  }

  /**
   * 지도에 3D 군 유휴부지 레이어 및 홀로그램 브리핑 배지 초기화
   */
  public attach(map: maplibregl.Map): void {
    this.map = map;
    if (typeof window !== 'undefined') (window as any).__militarySiteVisualizer = this;
    this.setupMapLayers();
    this.updateLayersFilter();
    this.updateHologramBadges();
    map.on('moveend', this.cullMarkers);
    map.on('idle', this.refreshMarkerOcclusion);
    this.cullMarkers();
  }

  /**
   * 멀리 있는 부지의 정보 카드는 숨긴다.
   * 기울인 시점에서 18개 부지 카드가 지평선에 겹겹이 쌓여 하늘과 지형을 가리던 문제를 막는다.
   * 선택된 부지는 항상 보인다.
   */
  private cullMarkers = (): void => {
    const map = this.map;
    if (!map) return;
    const z = map.getZoom();
    const maxKm = z >= 13 ? 12 : z >= 11 ? 40 : z >= 9.5 ? 120 : Infinity;
    const c = map.getCenter();
    const cos = Math.cos((c.lat * Math.PI) / 180);
    this.markers.forEach((marker, id) => {
      const p = marker.getLngLat();
      const km = Math.hypot((p.lng - c.lng) * 111.32 * cos, (p.lat - c.lat) * 110.57);
      const show = this.isVisible && (id === this.selectedSiteId || km <= maxKm);
      // 숨길 마커는 지도에서 떼어 낸다. display:none으로만 숨기면 MapLibre가 지형 가림 판정을 위해
      // 마커마다 100ms 간격으로 깊이 버퍼를 readPixels(GPU 동기 대기)해서 화면이 끊겼다.
      if (show && !this.attachedMarkerIds.has(id)) {
        marker.addTo(map);
        this.attachedMarkerIds.add(id);
      } else if (!show && this.attachedMarkerIds.has(id)) {
        marker.remove();
        this.attachedMarkerIds.delete(id);
      }
    });
  };
  private attachedMarkerIds = new Set<string>();

  /** 지형·타일이 다 그려진 뒤(idle) 가림 여부를 한 번 더 판정한다. moveend 시점에는 지형이 덜 로드돼 오판할 수 있다. */
  private lastOcclusionAt = 0;
  private occlusionTrailTimer: ReturnType<typeof setTimeout> | null = null;
  private lastOcclusionCamera = '';
  private refreshMarkerOcclusion = (): void => {
    // idle은 건물 채움·타일 로드 중 계속 발생한다. 마커마다 깊이 버퍼를 readPixels로 읽어 첫 로딩에 4초 넘게 멈췄으므로
    // 카메라가 그대로면 다시 판정하지 않고, 판정도 2초에 한 번만 한다.
    if (!this.map || this.attachedMarkerIds.size === 0) return;
    const c = this.map.getCenter();
    const camera = `${c.lng.toFixed(5)},${c.lat.toFixed(5)},${this.map.getZoom().toFixed(2)},${this.map.getPitch().toFixed(1)},${this.map.getBearing().toFixed(1)}`;
    const now = performance.now();
    if (camera === this.lastOcclusionCamera && now - this.lastOcclusionAt < 10000) return;
    if (now - this.lastOcclusionAt < 2000) {
      // 마지막 idle이 버려지면 가림 상태가 남으므로 제한이 풀리는 시점에 한 번 더 판정
      if (!this.occlusionTrailTimer) {
        this.occlusionTrailTimer = setTimeout(() => {
          this.occlusionTrailTimer = null;
          this.refreshMarkerOcclusion();
        }, 2000 - (now - this.lastOcclusionAt));
      }
      return;
    }
    this.lastOcclusionAt = now;
    this.lastOcclusionCamera = camera;
    this.attachedMarkerIds.forEach((id) => {
      const marker = this.markers.get(id);
      if (marker) marker.getElement().style.opacity = this.isOccludedByTerrain(marker.getLngLat()) ? '0.2' : '1';
    });
  };

  /**
   * 카메라→마커 시선이 지형에 막히는지 CPU로 판정한다(MapLibre 기본 판정과 같은 결과, 2026-12 4개 시점 비교).
   * MapLibre는 마커마다 깊이 버퍼를 readPixels로 읽어 GPU가 프레임을 끝낼 때까지 멈췄다
   * (춘천 실사 화면 40초 프로파일에서 메인 스레드의 23%). 지형 높이 표본은 이미 받은 DEM에서 읽으므로 GPU를 기다리지 않는다.
   */
  private isOccludedByTerrain(target: maplibregl.LngLat): boolean {
    const map = this.map;
    if (!map || !map.getTerrain()) return false;
    const tr = (map as any).transform;
    const cam = tr?.getCameraLngLat?.();
    const camAlt = tr?.getCameraAltitude?.();
    if (!cam || typeof camAlt !== 'number') return false;
    const groundH = map.queryTerrainElevation(target) ?? 0;
    const cos = Math.cos((target.lat * Math.PI) / 180);
    const distM = Math.hypot((target.lng - cam.lng) * 111320 * cos, (target.lat - cam.lat) * 110570);
    if (distM < 60) return false;
    const N = 48;
    const tMax = 1 - 50 / distM; // 마커 바로 옆 지면은 자기 자신이라 제외
    for (let i = 1; i < N; i++) {
      const t = (i / N) * tMax;
      const h = camAlt + (groundH - camAlt) * t;
      const th = map.queryTerrainElevation([cam.lng + (target.lng - cam.lng) * t, cam.lat + (target.lat - cam.lat) * t]);
      if (th != null && th > h - 3) return true;
    }
    return false;
  }

  /**
   * 지도에서 레이어 및 마커 안전 해제
   */
  public detach(): void {
    this.clearMarkers();
    if (!this.map) return;
    this.map.off('moveend', this.cullMarkers);
    this.map.off('idle', this.refreshMarkerOcclusion);
    if (this.occlusionTrailTimer) clearTimeout(this.occlusionTrailTimer);
    this.occlusionTrailTimer = null;

    const layerIds = [
      'selected-military-site-dash',
      'selected-military-site-neon',
      'selected-military-site-glow',
      'selected-military-site-fill',
      'military-site-glow-outer',
      'military-site-fill',
    ];

    for (const lid of layerIds) {
      if (this.map.getLayer(lid)) {
        this.map.removeLayer(lid);
      }
    }

    if (this.map.getSource('military-sites-source')) {
      this.map.removeSource('military-sites-source');
    }

    this.map = null;
  }

  /**
   * 가시성 설정
   */
  public setVisible(visible: boolean): void {
    this.isVisible = visible;
    if (!this.map) return;

    const layerIds = [
      'selected-military-site-dash',
      'selected-military-site-neon',
      'selected-military-site-glow',
      'selected-military-site-fill',
      'military-site-glow-outer',
      'military-site-fill',
    ];

    const val = visible ? 'visible' : 'none';
    for (const lid of layerIds) {
      if (this.map.getLayer(lid)) {
        this.map.setLayoutProperty(lid, 'visibility', val);
      }
    }

    this.cullMarkers();
  }

  /**
   * 특정 군 유휴부지 선택 및 포커싱
   */
  public selectSite(siteId: string, shouldFly: boolean = false): void {
    const site = getGangwon18MilitarySiteById(siteId);
    if (!site) return;
    this.selectedSiteId = site.id;
    if (this.dismissedSiteIds.delete(site.id)) this.updateHologramBadges();
    this.cullMarkers();

    if (this.map) {
      if (shouldFly) {
        // 사용자 직접 맵 클릭 시에만 카메라 추천 위치로 플라이투 (flyToSignal과 충돌 방지)
        this.map.flyTo({
          center: site.center,
          zoom: site.recommendedCamera.zoom,
          pitch: site.recommendedCamera.pitch,
          bearing: site.recommendedCamera.bearing,
          essential: true,
          duration: 1500,
        });
      }

      this.updateLayersFilter();
      this.updateHologramBadges();
    }
  }

  /**
   * [현재 영내 군 막사·연병장 3D 뷰] vs [미래 복합개발 마스터플랜 3D 조감도] 모드 전환
   */
  public setDisplayMode(mode: MilitarySiteDisplayMode): void {
    this.currentMode = mode;
    setMilitarySiteClearing(mode === 'future_masterplan');
    this.updateHologramBadges();
    if (this.options.onModeChange) {
      this.options.onModeChange(this.selectedSiteId, mode);
    }
  }

  public getDisplayMode(): MilitarySiteDisplayMode {
    return this.currentMode;
  }

  /**
   * 선택된 부지 필터 업데이트 (선명한 네온 이중 경계선 동기화)
   */
  private updateLayersFilter(): void {
    if (!this.map) return;
    const site = getGangwon18MilitarySiteById(this.selectedSiteId);
    const targetId = site ? site.id : this.selectedSiteId;

    const selectedFilter: any = ['==', ['get', 'id'], targetId];

    if (this.map.getLayer('selected-military-site-fill')) {
      this.map.setFilter('selected-military-site-fill', selectedFilter);
    }
    if (this.map.getLayer('selected-military-site-glow')) {
      this.map.setFilter('selected-military-site-glow', selectedFilter);
    }
    if (this.map.getLayer('selected-military-site-neon')) {
      this.map.setFilter('selected-military-site-neon', selectedFilter);
    }
    if (this.map.getLayer('selected-military-site-dash')) {
      this.map.setFilter('selected-military-site-dash', selectedFilter);
    }
  }

  /**
   * 4중 3D 경계 시각화 레이어 등록
   */
  private setupMapLayers(): void {
    if (!this.map) return;

    const geojsonData = generateAllMilitarySitesGeoJSON();

    if (!this.map.getSource('military-sites-source')) {
      this.map.addSource('military-sites-source', {
        type: 'geojson',
        data: geojsonData,
      });
    }

    // 1. 전역 군 유휴부지 기본 반투명 바닥 (opacity: 0.12)
    if (!this.map.getLayer('military-site-fill')) {
      this.map.addLayer({
        id: 'military-site-fill',
        type: 'fill',
        source: 'military-sites-source',
        paint: {
          'fill-color': '#10b981',
          // 근경(z17+)에서는 채움을 옅게: 겹친 청록 막이 위성영상·건물 바닥을 가렸다(테두리는 유지)
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0.12, 17, 0.02],
        },
      });
    }

    // 2. 전역 군 유휴부지 기본 외곽선
    if (!this.map.getLayer('military-site-glow-outer')) {
      this.map.addLayer({
        id: 'military-site-glow-outer',
        type: 'line',
        source: 'military-sites-source',
        paint: {
          'line-color': '#10b981',
          'line-width': 2.0,
          'line-opacity': 0.5,
        },
      });
    }

    // 3. [선택된 부지 전용] 반투명 구역 하이라이트 (opacity: 0.28)
    if (!this.map.getLayer('selected-military-site-fill')) {
      this.map.addLayer({
        id: 'selected-military-site-fill',
        type: 'fill',
        source: 'military-sites-source',
        filter: ['==', ['get', 'id'], this.selectedSiteId],
        paint: {
          'fill-color': '#10b981',
          // 근경(z17+)에서는 채움을 옅게: 겹친 청록 막이 위성영상·건물 바닥을 가렸다(테두리는 유지)
          'fill-opacity': ['interpolate', ['linear'], ['zoom'], 14, 0.28, 17, 0.06],
        },
      });
    }

    // 4. [선택된 부지 전용] 선명한 에메랄드 네온 외곽 글로우 (#10b981, 두께 4px, 블러 2px)
    if (!this.map.getLayer('selected-military-site-glow')) {
      this.map.addLayer({
        id: 'selected-military-site-glow',
        type: 'line',
        source: 'military-sites-source',
        filter: ['==', ['get', 'id'], this.selectedSiteId],
        paint: {
          'line-color': '#10b981',
          'line-width': 4.0,
          'line-blur': 2.0,
          'line-opacity': 1.0,
        },
      });
    }

    // 5. [선택된 부지 전용] 중앙 선명한 네온 라인 (#34d399, 두께 2px)
    if (!this.map.getLayer('selected-military-site-neon')) {
      this.map.addLayer({
        id: 'selected-military-site-neon',
        type: 'line',
        source: 'military-sites-source',
        filter: ['==', ['get', 'id'], this.selectedSiteId],
        paint: {
          'line-color': '#34d399',
          'line-width': 2.0,
          'line-opacity': 1.0,
        },
      });
    }

    // 6. [선택된 부지 전용] 내부 백색 전술 점선 (#ffffff, dasharray: [3, 2])
    if (!this.map.getLayer('selected-military-site-dash')) {
      this.map.addLayer({
        id: 'selected-military-site-dash',
        type: 'line',
        source: 'military-sites-source',
        filter: ['==', ['get', 'id'], this.selectedSiteId],
        paint: {
          'line-color': '#ffffff',
          'line-width': 1.8,
          'line-dasharray': [3, 2],
          'line-opacity': 0.95,
        },
      });
    }

    // 클릭 시 해당 부지 자동 선택
    const clickHandler = (e: any) => {
      if (e.features && e.features[0]) {
        const sid = e.features[0].properties?.id;
        if (sid) {
          this.selectSite(sid, true);
          this.options.onSelectSite?.(sid);
        }
      }
    };

    this.map.on('click', 'military-site-fill', clickHandler);
    this.map.on('click', 'selected-military-site-fill', clickHandler);

    this.map.on('mouseenter', 'military-site-fill', () => {
      if (this.map) this.map.getCanvas().style.cursor = 'pointer';
    });
    this.map.on('mouseleave', 'military-site-fill', () => {
      if (this.map) this.map.getCanvas().style.cursor = '';
    });
  }

  /**
   * 부지 중앙 상공 고정형 [🛡️ 부지명 | 총면적 ㎡ (평) | 용도지역] 플로팅 배지
   */
  private updateHologramBadges(): void {
    if (!this.map) return;
    this.clearMarkers();

    for (const site of GANGWON_18_MILITARY_SITES) {
      if (this.dismissedSiteIds.has(site.id)) continue;
      const isSelected = this.selectedSiteId === site.id || site.aliasIds.includes(this.selectedSiteId);

      const el = document.createElement('div');
      el.className = `military-hologram-badge-container ${isSelected ? 'active-badge' : ''}`;
      el.style.cursor = 'pointer';
      el.style.zIndex = isSelected ? '120' : '50';

      const modeTitle =
        this.currentMode === 'future_masterplan'
          ? '🏢 미래 복합개발 마스터플랜 3D'
          : '🏛️ 현재 부지 (기존 시설 비공개)';

      const zoningShort = site.zoning.split('/')[0].trim();

      el.innerHTML = `
        <div style="
          position: relative;
          background: rgba(10, 20, 15, 0.93);
          backdrop-filter: blur(14px);
          -webkit-backdrop-filter: blur(14px);
          border: 1.5px solid ${isSelected ? '#10b981' : '#10b98150'};
          border-radius: 12px;
          padding: 8px 12px;
          box-shadow: 0 10px 25px -4px rgba(0, 0, 0, 0.85), 0 0 16px ${isSelected ? 'rgba(16, 185, 129, 0.55)' : 'transparent'};
          color: #f8fafc;
          font-family: 'Noto Sans KR', ui-sans-serif, system-ui, -apple-system, sans-serif;
          min-width: min(290px, 78vw);
          max-width: min(360px, 88vw);
          transition: all 0.25s ease;
          pointer-events: auto;
        ">
          <!-- 1. 플로팅 배지 헤더: [🛡️ 부지명 | 총면적 ㎡ (평) | 용도지역] -->
          <div style="
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 5px;
            font-size: 12.5px;
            font-weight: 800;
            color: #10b981;
            border-bottom: 1.5px solid rgba(16, 185, 129, 0.35);
            padding-bottom: 5px;
            margin-bottom: 5px;
          ">
            <div style="display: flex; align-items: center; gap: 4px; flex-wrap: wrap;">
              <span style="font-size: 14px;">🛡️</span>
              <strong style="color: #34d399; font-size: 12.5px;">${site.shortName}</strong>
              <span style="color: #64748b; font-weight: 400; font-size: 11px;">|</span>
              <span style="color: #f8fafc; font-size: 11.5px; font-weight: 700;">${site.areaSqm.toLocaleString()}㎡ (${site.areaPyeong.toLocaleString()}평)</span>
              <span style="color: #64748b; font-weight: 400; font-size: 11px;">|</span>
              <span style="color: #38bdf8; font-size: 11px; font-weight: 600;">${zoningShort}</span>
            </div>
            <span style="
              font-size: 9px;
              font-family: monospace, 'Noto Sans KR';
              background: #064e3b;
              color: #6ee7b7;
              padding: 2px 5px;
              border-radius: 4px;
              border: 1px solid #059669;
              flex-shrink: 0;
            ">
              ${site.regionName}
            </span>
            <button
              type="button"
              id="btn-close-${site.id}"
              title="이 배지 닫기 (부지를 다시 선택하면 보입니다)"
              style="background: transparent; border: none; color: #94a3b8; font-size: 15px; line-height: 1; cursor: pointer; padding: 0 2px; flex-shrink: 0;"
            >×</button>
          </div>

          <!-- 2. 현황 및 계획 세부 정보 -->
          <div style="font-size: 10px; line-height: 1.35; margin-bottom: 6px; color: #cbd5e1;">
            <div style="margin-bottom: 2px; text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">
              <span style="color: #38bdf8; font-weight: 600;">• 현황:</span> ${site.currentStatus.split('/')[0]}
            </div>
            <div style="text-overflow: ellipsis; overflow: hidden; white-space: nowrap;">
              <span style="color: #f59e0b; font-weight: 600;">• 구상:</span> ${site.targetUse.split('&')[0]}
            </div>
          </div>

          <!-- 3. 원클릭 [현재 막사 3D] vs [미래 마스터플랜 3D] 토글 스위치 -->
          <div style="
            display: flex;
            align-items: center;
            justify-content: space-between;
            background: #08150d;
            border: 1px solid rgba(16, 185, 129, 0.4);
            border-radius: 7px;
            padding: 4px 8px;
          ">
            <span style="font-size: 10px; font-weight: 700; color: ${this.currentMode === 'future_masterplan' ? '#38bdf8' : '#fbbf24'};">
              ${modeTitle}
            </span>
            <button
              type="button"
              id="btn-toggle-${site.id}"
              style="
                background: ${this.currentMode === 'future_masterplan' ? '#059669' : '#d97706'};
                color: #ffffff;
                font-size: 9.5px;
                font-weight: 700;
                padding: 3px 8px;
                border-radius: 4px;
                border: none;
                cursor: pointer;
                transition: background 0.15s;
              "
            >
              전환 ⇄
            </button>
          </div>
        </div>
      `;

      // 클릭 시 해당 부지 선택 및 모드 전환
      el.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target && target.id === `btn-close-${site.id}`) {
          e.stopPropagation();
          this.dismissedSiteIds.add(site.id);
          this.markers.get(site.id)?.remove();
          this.markers.delete(site.id);
          this.attachedMarkerIds.delete(site.id);
          return;
        }
        if (target && target.id === `btn-toggle-${site.id}`) {
          e.stopPropagation();
          const nextMode: MilitarySiteDisplayMode =
            this.currentMode === 'future_masterplan' ? 'current_military' : 'future_masterplan';
          this.setDisplayMode(nextMode);
          return;
        }

        this.selectSite(site.id, true);
        this.options.onSelectSite?.(site.id);
      });

      const marker = new maplibregl.Marker({
        element: el,
        anchor: 'bottom',
      })
        .setLngLat(site.center);
      // MapLibre는 지형이 켜져 있으면 마커마다 깊이 버퍼를 readPixels(GPU 동기 대기)로 읽어 가림을 판정한다.
      // 그 판정은 끄고 refreshMarkerOcclusion의 CPU 지형 판정으로 대신한다.
      // (_updateOpacity는 MapLibre 내부 메서드: maplibre-gl v5 Marker._update에서 호출)
      (marker as any)._updateOpacity = () => {};

      this.markers.set(site.id, marker);
    }
    this.cullMarkers();
  }

  private clearMarkers(): void {
    this.markers.forEach((marker) => marker.remove());
    this.markers.clear();
    this.attachedMarkerIds.clear();
  }
}
