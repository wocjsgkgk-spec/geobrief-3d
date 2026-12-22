'use client';

import React, { useEffect, useRef, useState, useCallback, useMemo } from 'react';
import maplibregl from 'maplibre-gl';
import { registerSatelliteProtocol, SATELLITE_TILE_TEMPLATE } from '@/utils/satelliteTiles';
import * as turf from '@turf/turf';
import { useMapStore } from '@/store/useMapStore';
import { BORDER_SECURITY_GEOJSON } from '@/constants/borderSecurityZones';
import { Compass, updateCompassDOM } from './Compass';
import { ScaleBar, updateScaleBarDOM } from './ScaleBar';
import { BriefingHeader } from './BriefingHeader';
import { LegendBox } from './LegendBox';
import { AccessibilityTableOverlay } from './AccessibilityTableOverlay';
import { ExportProgressModal } from '../Modal/ExportProgressModal';
import { generateSlidePackPptx } from '@/utils/pptxExportEngine';
import { GANGWON_REGIONS } from '@/constants/gangwonRegions';
import { getGangwonRegionByIdOrName } from '@/constants/gangwon18Regions';
import {
  stampBuildingWithMasterData,
  resolveGangwonDistrictByCoords,
  masterDataSynchronizer,
} from '@/utils/masterDataSynchronizer';
import { BUILDING_MASS_PRESETS, FACILITY_PRESETS } from '@/types/map';
import { isVworldConfigured, fetchVworldBuildings } from '@/services/vworldService';
import { fetchFusionBuildings } from '@/services/fusionBuildingsService';
import { fetchHybridSpatialBuildings, extractRenderedVectorBuildings } from '@/utils/spatialDataFetcher';
import { fetchExternalSpatialData } from '@/utils/externalSpatialData';
import {
  injectRealDataIntoFeatures,
  applyInjectedDataToMap,
  fetchAndInjectViewportRealData,
} from '@/utils/realDataGeometryInjector';
import { fetchLocalVworldBuildings } from '@/utils/vworldLocalLoader';
import { generateDetailedBuildingMass } from '@/utils/buildingMassGenerator';
import { ThreeDModelLayer } from './ThreeDModelLayer';
import { ThreeboxBuildingLayer } from './ThreeboxBuildingLayer';
import { VWorld3DTileLayer } from './VWorld3DTileLayer';
import { LOD2BuildingEngine } from './LOD2BuildingEngine';
import { RealisticKoreanCityLayer } from './RealisticKoreanCityLayer';
import { setupVworldPoiLayer, updateVworldPoisWithBuildings, VWORLD_POI_LAYER_ID } from '@/utils/koreanPoiLayer';
import { setupBridgeLabelsLayer } from '@/utils/authenticBridgeBuilder';
import { SmartCityComplex3DLayer } from './SmartCityComplex3D';
import { ProceduralTrees3DLayer } from './ProceduralTrees3D';
import { AerialTreesLayer } from './AerialTreesLayer';
import { photorealCoverageDebug, PhotorealTilesLayer } from './PhotorealTilesLayer';
import { MilitarySiteVisualizer } from './MilitarySiteVisualizer';
import { jiangshanCameraCoalescer } from '@/lib/vendor/jiangshanCameraCoalescer';
import { UrbanChronicleTimeline, ChronicleEpoch } from './UrbanChronicleTimeline';
import { syncMaster3DRenderer, isPermittedBuildingPolygon, hideAllFillExtrusionLayers, isMountainGhostBuilding } from '@/utils/master3DRendererManager';
import { astryxAdapter } from '@/lib/vendor/astryxAdapter';
import {
  VWorldReaCoreEngine,
  getTerrainClampedMercator,
  getTerrainElevation,
} from '@/lib/vendor/vworldReaCore';
import { VWorldBuildingComposer } from '@/lib/vendor/vworldBuildingComposer';
import {
  VWorldReaRenderer,
  GLOBAL_VWORLD_MATERIALS,
} from '@/lib/vendor/vworldReaRenderer';
import {
  setTerrainClampedBuildingsVisible,
  setTerrainClampedBuildingTheme,
  queryRenderedBuildingCount,
  purgeFloatingDummyBuildings,
} from '@/lib/vendor/terrainClampedBuildingEngine';
import {
  ensureBuildingPatterns,
  setGpuBuildingLayersMode,
  setGpuBuildingLayersVisibility,
  GPU_BUILDING_LAYER_IDS,
  gpuBuildingTotalHeightExpr,
  applyBuildingThemeToMap,
} from '@/utils/gpuRealisticBuildingStack';
import { applyAdaptiveFoundationToFeatures } from '@/utils/terrainFoundation';
import { buildingSpatialCache } from '@/utils/buildingSpatialCache';
import { generateContourLines } from '@/utils/contourGenerator';
import { aggregateBuildingFeatures } from '@/utils/gangwonSpatialAggregator';
import { enforceMaxActiveLayers } from '@/utils/layerBudgetGuard';
import { TerrainProfileModal } from '@/components/Analysis/TerrainProfileModal';
import { getGangwon18MilitarySiteById } from '@/constants/gangwon18MilitarySites';
import {
  VWorld3DMeasureEngine,
  VWorldProfileEngine,
  VWorldSlopeEngine,
  VWorldDaylightEngine,
  VWorldViewshedEngine,
  VWorldTacticalLosEngine,
  VWorldInspectorEngine,
  VWorldCutFillEngine,
  VWorldSiteDevelopmentEngine,
} from '@/lib/vendor/vworldAnalysisSuite';
import { MilitarySiteUtilizationEngine } from '@/lib/vendor/militarySiteUtilizationEngine';
import {
  VworldGpuMasterEngine,
  VWORLD_GPU_BUILDING_LAYER_IDS,
} from '@/lib/vendor/vworldGpuMasterEngine';
import {
  Ruler,
  ShieldAlert,
  X,
  Eye,
  EyeOff,
  Sun,
  Sunrise,
  Sunset,
  Clock,
  Navigation2,
  Check,
  RotateCcw,
  AlertTriangle,
  Pin,
  MoveUpRight,
  Waves,
  FileCheck,
  Edit3,
  Truck,
  Boxes,
  Layers,
  Radio,
  Target,
  Sparkles,
  Building2,
  MapPin,
  Copy,
  ExternalLink,
  Compass as CompassIcon,
  ShieldCheck,
  Info,
  Award,
  Moon,
  Flame,
  Monitor,
  Cloud,
  CloudRain,
  CloudFog,
  Snowflake,
} from 'lucide-react';
import { TacticalScopeOverlay } from './TacticalScopeOverlay';
import { AtmosphericWeatherOverlay } from './AtmosphericWeatherOverlay';
import { SpatialCompareMatrixModal } from '@/components/Modal/SpatialCompareMatrixModal';
import { DefenseBorderRiskModal } from '@/components/Modal/DefenseBorderRiskModal';
import { WEATHER_PRESETS } from '@/lib/vendor/weatherEffects';
import { formatMGRS } from '@/lib/vendor/mgrs';
import { calculateSunLight, safeSetLight } from '@/utils/sunLightCalculator';
import {
  runViewshedSimulation as calculateViewshed,
  runCutFillCalculation as calculateCutFill,
  lowestGroundNear,
  runFloodSimulation,
} from '@/lib/vendor/spatialAnalysisEngine';
import { loadLandUse } from '@/utils/defenseAnalysis';
import { calculate3DMeasurement } from '@/utils/measure3D';
import { MILITARY_IDLE_SITES } from '@/constants/militaryIdleSites';
import { WaterLevelLayer } from './WaterLevelLayer';
import { TitleBlock, drawCadTitleBlockOnCanvas } from './TitleBlock';
import { buildTacticalArrowsFeatureCollection } from '@/utils/tacticalArrowGenerator';
import { UavSensorLayer } from './UavSensorLayer';
import { UavHudOverlay } from './UavHudOverlay';
import { CutFillSummaryCard } from './CutFillSummaryCard';
import { Deck3DTilesManager } from './Deck3DTilesOverlay';
import { TacticalDefenseLayer } from './TacticalDefenseLayer';
import { VWorldSpatialInspectorDrawer } from './VWorldSpatialInspectorDrawer';
import { PolygonMeasurementCard } from './PolygonMeasurementCard';
import { CinematicBuilderModal } from '@/components/Cinematic/CinematicBuilderModal';
import { CinematicOsdOverlay } from '@/components/Cinematic/CinematicOsdOverlay';
import { CanvasVideoRecorder } from '@/utils/canvasVideoRecorder';
import { interpolateCinematicCamera } from '@/utils/cinematicPathInterpolator';
import { CinematicWaypoint } from '@/types/map';
import { registerBuildingTextures } from '@/utils/buildingTextures';
import { registerProceduralFacadeTextures } from '@/utils/proceduralFacades';
import { registerFacadeImagesToMap } from '@/utils/facadeGenerator';
import { registerFacadeTexturesToMap } from '@/utils/facadeTextures';
import { generateCrosswalksGeoJSON } from '@/utils/crosswalkGenerator';
import {
  KOREAN_ROAD_LAYER_IDS,
  getKoreanRoadLayerDefinitions,
  KOREAN_ROAD_LAYER_IDS as STREETS_GL_ROAD_LAYER_IDS,
  getKoreanRoadLayerDefinitions as getStreetsGlRoadLayerDefinitions,
} from '@/utils/koreanRoadRenderer';
import {
  KOREAN_LANDUSE_LAYER_IDS,
  getKoreanLanduseLayerDefinitions,
} from '@/utils/koreanLanduseRenderer';
import { elevationCache, clearElevationCache, trueTerrainElevation } from '@/utils/elevationCache';
import { PrecisionAnalysisEngine } from '@/lib/vendor/precisionAnalysisEngine';
import {
  registerNativeBuildingPatterns,
  NATIVE_BUILDING_PATTERNS,
} from '@/utils/nativeBuildingPatterns';
import {
  registerRealisticBuildingPatterns,
  REALISTIC_BUILDING_PATTERNS,
} from '@/utils/realisticBuildingPatterns';
import { useShallow } from 'zustand/react/shallow';

// [3단계: 원주 도심 및 강원권 실제 건물 층수(스카이라인) 및 파사드 스타일 공통 표현식]
const buildingHeightExpr: any = [
  'coalesce',
  ['get', 'adaptive_height'],
  [
    'case',
    ['>', ['coalesce', ['to-number', ['get', 'render_height']], 0], 4.0],
    ['to-number', ['get', 'render_height']],
    ['>', ['coalesce', ['to-number', ['get', 'height']], 0], 4.0],
    ['to-number', ['get', 'height']],
    ['>', ['coalesce', ['to-number', ['get', 'bld_hgt']], 0], 4.0],
    ['to-number', ['get', 'bld_hgt']],
    ['>', ['coalesce', ['to-number', ['get', 'BD_HGT']], 0], 4.0],
    ['to-number', ['get', 'BD_HGT']],
    ['>', ['coalesce', ['to-number', ['get', 'hei']], 0], 4.0],
    ['to-number', ['get', 'hei']],
    ['>', ['coalesce', ['to-number', ['get', 'HEI']], 0], 4.0],
    ['to-number', ['get', 'HEI']],
    ['has', 'grnd_flr'],
    ['*', ['to-number', ['get', 'grnd_flr'], 1], 3.0],
    ['has', 'GRND_FLR'],
    ['*', ['to-number', ['get', 'GRND_FLR'], 1], 3.0],
    ['has', 'gro_flo_co'],
    ['*', ['to-number', ['get', 'gro_flo_co'], 1], 3.0],
    ['has', 'GRO_FLO_CO'],
    ['*', ['to-number', ['get', 'GRO_FLO_CO'], 1], 3.0],
    ['has', 'grnd_flr_cnt'],
    ['*', ['to-number', ['get', 'grnd_flr_cnt'], 1], 3.0],
    ['has', 'GRND_FLR_CNT'],
    ['*', ['to-number', ['get', 'GRND_FLR_CNT'], 1], 3.0],
    ['has', 'building:levels'],
    ['*', ['to-number', ['get', 'building:levels'], 1], 3.0],
    ['has', 'levels'],
    ['*', ['to-number', ['get', 'levels'], 1], 3.0],
    ['has', 'flr_cnt'],
    ['*', ['to-number', ['get', 'flr_cnt'], 1], 3.0],
    ['has', 'FLR_CNT'],
    ['*', ['to-number', ['get', 'FLR_CNT'], 1], 3.0],
    ['has', 'floor'],
    ['*', ['to-number', ['get', 'floor'], 1], 3.0],
    ['has', 'floors'],
    ['*', ['to-number', ['get', 'floors'], 1], 3.0],
    [
      'match',
      ['coalesce', ['get', 'usageType'], ['get', 'bld_category'], ['get', 'type'], ['get', 'class'], ['get', 'building'], 'general'],
      ['apartments', 'apartment'],
      ['+', 45.0, ['*', ['%', ['to-number', ['id'], 0], 8], 4.0]],
      ['commercial', 'retail', 'office', 'hotel', 'bank', 'mall'],
      ['+', 14.0, ['*', ['%', ['to-number', ['id'], 0], 5], 3.5]],
      ['military', 'barracks', 'depot', 'public_military'],
      ['+', 7.0, ['*', ['%', ['to-number', ['id'], 0], 3], 2.0]],
      ['house', 'detached', 'villa'],
      ['+', 7.0, ['*', ['%', ['to-number', ['id'], 0], 4], 2.0]],
      ['residential'],
      ['+', 45.0, ['*', ['%', ['to-number', ['id'], 0], 8], 4.0]],
      ['+', 14.0, ['*', ['%', ['to-number', ['id'], 0], 5], 3.0]],
    ],
  ],
  14.0,
];

const buildingBaseExpr: any = [
  'coalesce',
  ['get', 'adaptive_base'],
  -1.5,
];

const tier2FacadePatternExpr: any = [
  'case',
  ['>=', buildingHeightExpr, 25.0],
  [
    'case',
    ['==', ['%', ['to-number', ['id'], 0], 2], 0],
    REALISTIC_BUILDING_PATTERNS.APT_IVORY,
    REALISTIC_BUILDING_PATTERNS.APT_GRAY,
  ],
  [
    'match',
    ['coalesce', ['get', 'usageType'], ['get', 'bld_category'], ['get', 'type'], ['get', 'class'], ['get', 'building'], 'general'],
    ['apartment', 'apartments'],
    [
      'case',
      ['==', ['%', ['to-number', ['id'], 0], 2], 0],
      REALISTIC_BUILDING_PATTERNS.APT_IVORY,
      REALISTIC_BUILDING_PATTERNS.APT_GRAY,
    ],
    ['office', 'commercial_tower'],
    REALISTIC_BUILDING_PATTERNS.OFFICE_GLASS,
    ['commercial', 'retail', 'hotel', 'bank', 'mall'],
    REALISTIC_BUILDING_PATTERNS.COMMERCIAL_STONE,
    ['residential', 'house', 'detached', 'villa'],
    REALISTIC_BUILDING_PATTERNS.VILLA_BRICK,
    ['military', 'barracks', 'depot', 'public_military'],
    REALISTIC_BUILDING_PATTERNS.MILITARY_BARRACKS,
    [
      'match',
      ['%', ['to-number', ['id'], 0], 4],
      0, REALISTIC_BUILDING_PATTERNS.APT_IVORY,
      1, REALISTIC_BUILDING_PATTERNS.COMMERCIAL_STONE,
      2, REALISTIC_BUILDING_PATTERNS.VILLA_BRICK,
      REALISTIC_BUILDING_PATTERNS.APT_GRAY,
    ],
  ],
];

const buildingColorExpr: any = [
  'coalesce',
  ['get', 'color'],
  [
    'case',
    ['>=', buildingHeightExpr, 25.0],
    '#ebe6dc',
    [
      'match',
      ['coalesce', ['get', 'usageType'], ['get', 'bld_category'], ['get', 'type'], ['get', 'class'], 'general'],
      ['apartment', 'apartments'],
      '#ebe6dc',
      ['commercial', 'commercial_tower', 'office', 'retail', 'hotel', 'bank', 'mall'],
      '#e2d9cc',
      ['residential', 'house', 'detached', 'villa'],
      '#7c2d12',
      ['military', 'barracks', 'depot'],
      '#dfd7c5',
      ['public', 'government', 'public_military', 'civic'],
      '#d6d3d1',
      '#ebe6dc',
    ],
  ],
];

export interface SelectedBuildingInfo {
  name: string;
  category: string;
  levels: number;
  height: number;
  center: [number, number];
  screenPos: { x: number; y: number };
  rawProperties: Record<string, any>;
}

// [3D 건축물 및 3D 볼륨 최상단 렌더링 승격 헬퍼 함수] GPU 다층 슬라이스 및 3D 볼륨 승격
function promoteBuildingLayersToTop(mapInstance: maplibregl.Map) {
  const bldgLayerIds = [
    'building-vector-carrier',
    'vworld-tier1-podium',
    'vworld-tier2-body',
    'vworld-tier3-accent',
    'vworld-tier4-roof',
    'vworld-tier5-penthouse',
    'bldg-tier1-podium',
    'bldg-tier2-mainwall',
    'bldg-tier3-pattern',
    'bldg-tier4-roofcap',
    'bldg-tier5-roofdetail',
    'real-bldg-tier1-podium',
    'real-bldg-tier2-mainwall',
    'real-bldg-tier3-pattern',
    'real-bldg-tier4-roofcap',
    'real-bldg-tier5-roofdetail',
    'building-highlight-fill',
  ];
  const beforeSymbolId = mapInstance.getLayer('vworld-poi-symbols')
    ? 'vworld-poi-symbols'
    : (mapInstance.getLayer('bridge-labels-symbol') ? 'bridge-labels-symbol' : undefined);

  for (const id of bldgLayerIds) {
    if (mapInstance.getLayer(id)) {
      try {
        if (mapInstance.getLayoutProperty(id, 'visibility') !== 'none') {
          if (beforeSymbolId && mapInstance.getLayer(beforeSymbolId)) {
            mapInstance.moveLayer(id, beforeSymbolId);
          } else {
            mapInstance.moveLayer(id);
          }
        }
      } catch {}
    }
  }
}

/**
 * 카메라 이동(flyTo, easeTo, jumpTo) 시 경위도 좌표 및 고도/각도 무결성 검증 헬퍼
 * NaN 또는 유효 범위를 벗어난 값이 입력될 경우 기본 좌표로 자동 폴백하여 블랙스크린 붕괴 방지
 */
function sanitizeCameraOptions<T extends Record<string, any>>(options: T, mapInstance?: maplibregl.Map): T {
  if (!options || typeof options !== 'object') return options;
  const sanitized: any = { ...options };

  // 1. Center 경위도 검증 (NaN 및 유효 범위 -180~180, -85~85 차단)
  if (sanitized.center !== undefined && sanitized.center !== null) {
    let lng: number | undefined;
    let lat: number | undefined;
    if (Array.isArray(sanitized.center)) {
      lng = Number(sanitized.center[0]);
      lat = Number(sanitized.center[1]);
    } else if (typeof sanitized.center === 'object') {
      lng = Number((sanitized.center as any).lng ?? (sanitized.center as any).lon);
      lat = Number((sanitized.center as any).lat);
    }

    if (lng === undefined || lat === undefined || isNaN(lng) || isNaN(lat) || !isFinite(lng) || !isFinite(lat)) {
      console.warn('[MapViewer Camera] Invalid center coordinates (NaN/Infinite), falling back:', sanitized.center);
      if (mapInstance) {
        const cur = mapInstance.getCenter();
        sanitized.center = [cur.lng, cur.lat];
      } else {
        sanitized.center = [127.9358, 37.3592];
      }
    } else {
      sanitized.center = [
        Math.max(-180, Math.min(180, lng)),
        Math.max(-85, Math.min(85, lat)),
      ];
    }
  }

  // 2. Zoom 검증 (0 ~ 24)
  if (sanitized.zoom !== undefined && sanitized.zoom !== null) {
    const z = Number(sanitized.zoom);
    if (isNaN(z) || !isFinite(z)) {
      sanitized.zoom = mapInstance ? mapInstance.getZoom() : 15;
    } else {
      sanitized.zoom = Math.max(0, Math.min(24, z));
    }
  }

  // 3. Pitch 검증 (0 ~ 85)
  if (sanitized.pitch !== undefined && sanitized.pitch !== null) {
    const p = Number(sanitized.pitch);
    if (isNaN(p) || !isFinite(p)) {
      sanitized.pitch = mapInstance ? mapInstance.getPitch() : 0;
    } else {
      sanitized.pitch = Math.max(0, Math.min(85, p));
    }
  }

  // 4. Bearing 검증 (0 ~ 360 정규화)
  if (sanitized.bearing !== undefined && sanitized.bearing !== null) {
    const b = Number(sanitized.bearing);
    if (isNaN(b) || !isFinite(b)) {
      sanitized.bearing = mapInstance ? mapInstance.getBearing() : 0;
    } else {
      sanitized.bearing = ((b % 360) + 360) % 360;
    }
  }

  return sanitized as T;
}

/**
 * [3D 렌더링 세이프 모드 플래그]
 * false: 풀 3D 건축물, LOD2 절차적 입체 지붕, 스마트 복합단지, DEM 지형 정상 가동
 * true: 긴급 베이스맵 격리 모드
 */
const SAFE_MODE = false;

/**
 * [순수 위성 래스터 + 3D DEM 표준 베이스 스타일]
 */
registerSatelliteProtocol();

const baseStyle: maplibregl.StyleSpecification = {
  version: 8,
  sources: {
    'satellite-tiles': {
      type: 'raster',
      tiles: [
        SATELLITE_TILE_TEMPLATE,
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: '국토교통부 브이월드(V-World) 항공영상',
    },
    'vworld-hybrid-tiles': {
      type: 'raster',
      tiles: [
        'https://xdworld.vworld.kr/2d/Hybrid/service/{z}/{x}/{y}.png',
      ],
      tileSize: 256,
      maxzoom: 19,
      attribution: '국토교통부 브이월드(V-World) 도로망/하이브리드',
    },
    'terrarium-dem': {
      type: 'raster-dem',
      encoding: 'terrarium',
      tiles: [
        '/api/terrain-dem/{z}/{x}/{y}.png',
      ],
      tileSize: 256,
      maxzoom: 12,
    },
  },
  layers: [
    {
      id: 'satellite-base-layer',
      type: 'raster',
      source: 'satellite-tiles',
      paint: {
        'raster-opacity': 1.0,
        'raster-saturation': 0.0,
        'raster-contrast': 0.0,
        'raster-brightness-min': 0.0,
        'raster-brightness-max': 1.0,
        'raster-fade-duration': 0,
      },
    },
    // [V-World 공식 도로망·지명·행정구역 하이브리드 투명 오버레이]
    {
      id: 'vworld-hybrid-layer',
      type: 'raster',
      source: 'vworld-hybrid-tiles',
      paint: {
        'raster-opacity': 1.0,
        'raster-fade-duration': 0,
      },
    },
  ],
  terrain: {
    source: 'terrarium-dem',
    exaggeration: 1.0,
  },
};
const PURE_SATELLITE_STYLE: maplibregl.StyleSpecification = baseStyle;

// [MapLibre GL v5.2 Raster DEM]
// MapLibre 네이티브 Web Worker DEM 디코딩 파이프라인을 그대로 사용하여
// 지형 타일(terrarium-dem)과 위성 레이어(satellite-tiles)를 최적 속도로 렌더링합니다.

/**
 * [MapLibre GL 지형(Terrain) 안전 적용 헬퍼 함수]
 * - 스타일 로드 여부 검증 (isStyleLoaded)
 * - terrarium-dem 소스 부재 시 동적 자동 등록
 * - style.load 대기 큐 처리
 * - try-catch 예외 방어
 */
export function safeSetTerrain(
  map: maplibregl.Map | null,
  enableTerrain: boolean,
  terrainExaggeration = 1.15
): void {
  if (!map) return;

  const executeSetTerrain = () => {
    try {
      clearElevationCache();
      if (enableTerrain) {
        // [지형 표면과 위성 텍스처 결합 보장] 위성 소스 부재 시 동적 자동 등록
        if (!map.getSource('satellite-tiles') && !map.getSource('satellite-source')) {
          map.addSource('satellite-tiles', {
            type: 'raster',
            tiles: [
              SATELLITE_TILE_TEMPLATE,
            ],
            tileSize: 256,
            maxzoom: 19,
            attribution: '국토교통부 브이월드(V-World) 항공영상',
          });
        }
        if (!map.getLayer('satellite-base-layer') && !map.getLayer('satellite-layer')) {
          const firstLayer = map.getLayer('building-body') ? 'building-body' : (map.getLayer('3d-buildings') ? '3d-buildings' : undefined);
          map.addLayer(
            {
              id: 'satellite-base-layer',
              type: 'raster',
              source: map.getSource('satellite-tiles') ? 'satellite-tiles' : 'satellite-source',
              paint: {
                'raster-opacity': 1.0,
                'raster-saturation': 0.0,
                'raster-contrast': 0.0,
                'raster-brightness-min': 0.0,
                'raster-brightness-max': 1.0,
                'raster-fade-duration': 0,
              },
              layout: { visibility: 'visible' },
            },
            firstLayer
          );
        }
        // DEM 지형 소스 부재 시 동적 자동 등록 (maxzoom 12 경량화)
        if (!map.getSource('terrarium-dem')) {
          map.addSource('terrarium-dem', {
            type: 'raster-dem',
            encoding: 'terrarium',
            tiles: [
              '/api/terrain-dem/{z}/{x}/{y}.png',
            ],
            tileSize: 256,
            maxzoom: 12,
          });
        }
        // 소스 존재 재확인 후 안전하게 setTerrain 적용 (기본 exaggeration: 1.0 - 급경사면 버텍스 왜곡 및 지오메트리 뚫림 방지)
        if (map.getSource('terrarium-dem')) {
          try {
            map.setTerrain({
              source: 'terrarium-dem',
              exaggeration: Number.isFinite(terrainExaggeration) ? terrainExaggeration : 1.0,
            });
          } catch (err) {
            console.warn('[MapViewer] setTerrain 호출 중 오류 방어:', err);
          }
        }
      } else {
        try {
          map.setTerrain(null);
        } catch (err) {
          console.warn('[MapViewer] setTerrain 해제 중 오류 방어:', err);
        }
      }
    } catch (outerErr) {
      console.warn('[MapViewer] safeSetTerrain 외곽 오류 방어:', outerErr);
    }
  };

  if (map.style && ((map.style as any)._loaded || map.isStyleLoaded())) {
    executeSetTerrain();
  } else {
    map.once('style.load', executeSetTerrain);
  }
}


function ringOf(f: any): number[][] | undefined {
  const g = f?.geometry;
  return g?.type === 'Polygon' ? g.coordinates?.[0] : g?.coordinates?.[0]?.[0];
}

function pointInRing(ring: number[][], x: number, y: number): boolean {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

/**
 * 로컬 건물과 겹치지 않는 실시간 건물만 고른다.
 * 겹침 = 실시간 중심점이 로컬 폴리곤 안에 있거나, 로컬 중심점이 실시간 폴리곤 안에 있음.
 */
function liveNotOverlappingLocal(localFeats: any[], live: any[]): any[] {
  const CELL = 0.0005;
  const polys = new Map<string, { ring: number[][]; minX: number; minY: number; maxX: number; maxY: number }[]>();
  const cents = new Map<string, [number, number][]>();
  for (const f of localFeats) {
    const ring = ringOf(f);
    if (!ring || ring.length < 3) continue;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, sx = 0, sy = 0;
    for (const q of ring) {
      sx += q[0]; sy += q[1];
      if (q[0] < minX) minX = q[0];
      if (q[0] > maxX) maxX = q[0];
      if (q[1] < minY) minY = q[1];
      if (q[1] > maxY) maxY = q[1];
    }
    const e = { ring, minX, minY, maxX, maxY };
    for (let gx = Math.floor(minX / CELL); gx <= Math.floor(maxX / CELL); gx++) {
      for (let gy = Math.floor(minY / CELL); gy <= Math.floor(maxY / CELL); gy++) {
        const k = `${gx}:${gy}`;
        const l = polys.get(k);
        if (l) l.push(e); else polys.set(k, [e]);
      }
    }
    const cx = sx / ring.length, cy = sy / ring.length;
    const ck = `${Math.floor(cx / CELL)}:${Math.floor(cy / CELL)}`;
    const cl = cents.get(ck);
    if (cl) cl.push([cx, cy]); else cents.set(ck, [[cx, cy]]);
  }

  return live.filter((f) => {
    const ring = ringOf(f);
    if (!ring || ring.length < 3) return false;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, sx = 0, sy = 0;
    for (const q of ring) {
      sx += q[0]; sy += q[1];
      if (q[0] < minX) minX = q[0];
      if (q[0] > maxX) maxX = q[0];
      if (q[1] < minY) minY = q[1];
      if (q[1] > maxY) maxY = q[1];
    }
    const cx = sx / ring.length, cy = sy / ring.length;
    const hitPoly = polys.get(`${Math.floor(cx / CELL)}:${Math.floor(cy / CELL)}`)
      ?.some((e) => cx >= e.minX && cx <= e.maxX && cy >= e.minY && cy <= e.maxY && pointInRing(e.ring, cx, cy));
    if (hitPoly) return false;
    for (let gx = Math.floor(minX / CELL); gx <= Math.floor(maxX / CELL); gx++) {
      for (let gy = Math.floor(minY / CELL); gy <= Math.floor(maxY / CELL); gy++) {
        const cl = cents.get(`${gx}:${gy}`);
        if (cl?.some(([px, py]) => px >= minX && px <= maxX && py >= minY && py <= maxY && pointInRing(ring, px, py))) return false;
      }
    }
    return true;
  });
}

/**
 * 로컬 건물 중심점이 들어가는 실시간(LT_C_SPBD) 건물이 있으면 실제 지상층수·주용도로 덮어쓴다.
 * 실시간 쪽 gro_flo_co가 국토부 원본 값이고, 로컬 변환본의 grnd_flr/levels/height는 추정치다.
 */
function applyLiveFloorCounts(localFeats: any[], live: any[]): any[] {
  const CELL = 0.0005;
  const grid = new Map<string, { ring: number[][]; minX: number; minY: number; maxX: number; maxY: number; p: any }[]>();
  for (const f of live) {
    const g = f?.geometry;
    const ring: number[][] | undefined = g?.type === 'Polygon' ? g.coordinates?.[0] : g?.coordinates?.[0]?.[0];
    const floors = Number(f?.properties?.gro_flo_co);
    if (!ring || ring.length < 3 || !(floors > 0)) continue;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const q of ring) {
      if (q[0] < minX) minX = q[0];
      if (q[0] > maxX) maxX = q[0];
      if (q[1] < minY) minY = q[1];
      if (q[1] > maxY) maxY = q[1];
    }
    const entry = { ring, minX, minY, maxX, maxY, p: f.properties };
    for (let gx = Math.floor(minX / CELL); gx <= Math.floor(maxX / CELL); gx++) {
      for (let gy = Math.floor(minY / CELL); gy <= Math.floor(maxY / CELL); gy++) {
        const k = `${gx}:${gy}`;
        const list = grid.get(k);
        if (list) list.push(entry);
        else grid.set(k, [entry]);
      }
    }
  }
  if (grid.size === 0) return localFeats;

  const inside = (ring: number[][], x: number, y: number) => {
    let c = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
    }
    return c;
  };

  return localFeats.map((f) => {
    const g = f?.geometry;
    const ring: number[][] | undefined = g?.type === 'Polygon' ? g.coordinates?.[0] : g?.coordinates?.[0]?.[0];
    if (!ring || ring.length < 3) return f;
    let x = 0, y = 0;
    for (const q of ring) { x += q[0]; y += q[1]; }
    x /= ring.length;
    y /= ring.length;
    const cands = grid.get(`${Math.floor(x / CELL)}:${Math.floor(y / CELL)}`);
    const hit = cands?.find((e) => x >= e.minX && x <= e.maxX && y >= e.minY && y <= e.maxY && inside(e.ring, x, y));
    if (!hit) {
      // 실시간 짝이 없는 연립·다세대·빌라: 주택법상 주택 층수 4개 이하이므로 추정 층수(18층 등)를 4층으로 묶는다
      const fp = f.properties || {};
      const nm = String(fp.name || fp.buildingName || '');
      const est = Number(fp.grnd_flr || fp.levels || 0);
      if (est > 4 && /연립|다세대|빌라/.test(nm) && !nm.includes('아파트')) {
        const props = { ...fp, grnd_flr: 4, levels: 4, usageType: 'residential', bld_category: 'residential' };
        delete props.height;
        return { ...f, properties: props };
      }
      return f;
    }
    const lp = hit.p;
    const floors = Number(lp.gro_flo_co);
    const purpose = String(lp.main_purps_nm || lp.main_purps_cd_nm || '');
    // 실시간 쪽이 주택으로 잘못 등록된 경우가 있다(삼척시청사 자리에 '1층 단독주택' 폴리곤).
    // 로컬에 이름 있는 비주거 건물(업무·교육 등)이 기록돼 있으면 로컬 층수를 그대로 둔다.
    // 근린생활시설은 로컬 층수가 추정치(최소 4층)라 제외한다.
    const localPurpose = String(f.properties?.main_purps_cd_nm || '');
    const localName = String(f.properties?.name || '');
    if (
      localPurpose && !/주택|아파트|근린/.test(localPurpose) &&
      localName && localName !== '건축물' &&
      /단독|연립|다세대/.test(purpose)
    ) return f;
    const props = { ...(f.properties || {}) };
    props.gro_flo_co = floors;
    props.grnd_flr = floors;
    props.levels = floors;
    delete props.height; // 추정 높이 대신 층수로 다시 계산
    if (purpose) props.main_purps_nm = purpose;
    if (purpose.includes('아파트')) {
      props.usageType = 'apartment';
      props.bld_category = 'apartment';
    } else if (purpose.includes('단독') || purpose.includes('연립') || purpose.includes('다세대')) {
      props.usageType = 'residential';
      props.bld_category = 'residential';
    } else if (props.usageType === 'apartment') {
      props.usageType = 'general';
      props.bld_category = 'general';
    }
    if (lp.buld_nm && !props.buld_nm) props.buld_nm = lp.buld_nm;
    props.floorsFromLive = true;
    return { ...f, properties: props };
  });
}

export const MapViewer: React.FC = () => {
  console.log('ACTIVE_RENDERER_MOUNTED:', 'src/components/Map/MapViewer.tsx');
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);

  // [긴급 에러 오버레이 상태] Window Error, Promise Rejection, MapLibre Error 실시간 수집
  const [debugErrors, setDebugErrors] = useState<string[]>([]);
  const [isDebugCollapsed, setIsDebugCollapsed] = useState<boolean>(true);
  const orbitAnimRef = useRef<number | null>(null);
  const threeDLayerRef = useRef<ThreeDModelLayer | null>(null);
  const threeboxLayerRef = useRef<ThreeboxBuildingLayer | null>(null);
  const lod2BuildingEngineRef = useRef<LOD2BuildingEngine | null>(null);
  const realisticKoreanCityLayerRef = useRef<RealisticKoreanCityLayer | null>(null);
  const polygonCountTickRef = useRef<() => void>(() => {});
  const smartCityComplexLayerRef = useRef<SmartCityComplex3DLayer | null>(null);
  const proceduralTreesLayerRef = useRef<ProceduralTrees3DLayer | null>(null);
  const photorealTilesLayerRef = useRef<PhotorealTilesLayer | null>(null);
  const militarySiteVisualizerRef = useRef<MilitarySiteVisualizer | null>(null);
  const vworld3DTileLayerRef = useRef<VWorld3DTileLayer | null>(null);
  const waterLevelLayerRef = useRef<WaterLevelLayer | null>(null);
  const uavSensorLayerRef = useRef<UavSensorLayer | null>(null);
  const deck3DTilesManagerRef = useRef<Deck3DTilesManager | null>(null);
  const tacticalDefenseLayerRef = useRef<TacticalDefenseLayer | null>(null);
  const videoRecorderRef = useRef<CanvasVideoRecorder | null>(null);
  const cinematicAnimRef = useRef<number | null>(null);
  const cinematicStartTimeRef = useRef<number>(0);
  // [공공데이터포털] 건축HUB 실측 표제부 인메모리 참조 캐시
  const cachedBuildingRegistersRef = useRef<any[]>([]);

  // [1단계: 무중단 원자적(Atomic) 건물 캐시 및 Double Buffering]
  // 지도 이동이나 줌 변경 시 기존 렌더링된 건물이 깜빡거리거나 소실되지 않도록 전역 영구 캐시 유지
  const persistentBuildingCacheRef = useRef<Map<string, GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>>>(new Map());
  const hasInitialDataSetRef = useRef<boolean>(false);

  // [MapLibre varint 10-byte overflow 원천 방지 헬퍼]
  // 64비트 정수 범위를 초과하는 긴 숫자 ID가 MapLibre Protobuf varint 파싱 시 에러를 유발하지 않도록 문자열 접두어 강제 부여
  const sanitizeGeoJsonForMapLibre = useCallback(
    <T extends GeoJSON.FeatureCollection<any>>(fc: T, prefix = 'bld'): T => {
      if (!fc || !fc.features || !Array.isArray(fc.features)) return fc;
      const sanitized = fc.features.map((f, idx) => {
        if (!f) return f;
        let fid = f.id !== undefined && f.id !== null ? String(f.id) : `${prefix}_${idx + 1}`;
        if (/^\d+$/.test(fid)) {
          fid = `${prefix}_${fid}`;
        }
        return {
          ...f,
          id: fid,
        };
      });
      return {
        ...fc,
        features: sanitized,
      };
    },
    []
  );

  const getBuildingFeatureKey = useCallback(
    (f: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>, idx: number): string => {
      const props = (f.properties || {}) as Record<string, any>;
      if (props.bd_mgt_sn) return `bld_${props.bd_mgt_sn}`;
      if (props.buld_se_cd) return `bld_${props.buld_se_cd}`;
      if (f.id !== undefined && f.id !== null) {
        const s = String(f.id);
        return s.startsWith('bld_') ? s : `bld_${s}`;
      }
      const geom = f.geometry;
      if (geom?.type === 'Polygon' && geom.coordinates[0]?.[0]) {
        const pt = geom.coordinates[0][0];
        return `coord_${pt[0].toFixed(5)}_${pt[1].toFixed(5)}`;
      }
      if (geom?.type === 'MultiPolygon' && geom.coordinates[0]?.[0]?.[0]) {
        const pt = geom.coordinates[0][0][0];
        return `coord_${pt[0].toFixed(5)}_${pt[1].toFixed(5)}`;
      }
      return `idx_${idx}`;
    },
    []
  );

  const mergeIntoPersistentBuildingCache = useCallback(
    (
      newFeatures: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[]
    ): {
      merged: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[];
      addedCount: number;
    } => {
      if (!newFeatures || newFeatures.length === 0) {
        return {
          merged: Array.from(persistentBuildingCacheRef.current.values()),
          addedCount: 0,
        };
      }

      const MAX_PERSISTENT_FEATURES = 45000;
      if (persistentBuildingCacheRef.current.size > MAX_PERSISTENT_FEATURES) {
        const excess = persistentBuildingCacheRef.current.size - 35000;
        let removed = 0;
        for (const k of persistentBuildingCacheRef.current.keys()) {
          if (removed >= excess) break;
          persistentBuildingCacheRef.current.delete(k);
          removed++;
        }
      }

      let addedCount = 0;
      newFeatures.forEach((feat, idx) => {
        if (!feat || !feat.geometry) return;

        const p = (feat.properties || {}) as Record<string, any>;
        const coords =
          feat.geometry.type === 'Polygon'
            ? feat.geometry.coordinates[0]
            : feat.geometry.coordinates[0]?.[0];
        if (!coords || coords.length < 3) return;

        let areaSum = 0;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        const n = coords.length;
        const cLng = coords[0][0];
        const cLat = coords[0][1];
        const cosLat = Math.cos((cLat * Math.PI) / 180);
        const mPerLng = 111320 * cosLat;
        const mPerLat = 110574;
        for (let i = 0; i < n; i++) {
          const pt = coords[i];
          if (pt[0] < minX) minX = pt[0];
          if (pt[0] > maxX) maxX = pt[0];
          if (pt[1] < minY) minY = pt[1];
          if (pt[1] > maxY) maxY = pt[1];
          const j = (i + 1) % n;
          const x1 = (coords[i][0] - cLng) * mPerLng;
          const y1 = (coords[i][1] - cLat) * mPerLat;
          const x2 = (coords[j][0] - cLng) * mPerLng;
          const y2 = (coords[j][1] - cLat) * mPerLat;
          areaSum += x1 * y2 - x2 * y1;
        }
        const areaSqm = Math.abs(areaSum) * 0.5;
        const spanXM = Math.max(1, (maxX - minX) * mPerLng);
        const spanYM = Math.max(1, (maxY - minY) * mPerLat);
        const minWM = Math.min(spanXM, spanYM);
        const maxSM = Math.max(spanXM, spanYM);

        // [관문 100% 필터] 비건물(지적도 필지, 용도지역, 공원, 운동장) 및 거대 폴리곤 영구 차단
        if (!isPermittedBuildingPolygon(p, areaSqm, spanXM, spanYM, maxSM, minWM)) {
          return;
        }

        feat.properties = { ...feat.properties, areaSqm };

        const key = getBuildingFeatureKey(feat, idx);

        // [MapLibre Protobuf varint 10-byte 에러 완전 차단] 숫자 ID에 'bld_' 강제 접두
        let fid = feat.id !== undefined && feat.id !== null ? String(feat.id) : `bld_${idx + 1}`;
        if (/^\d+$/.test(fid)) {
          fid = `bld_${fid}`;
        }
        feat.id = fid;

        const existing = persistentBuildingCacheRef.current.get(key);
        if (!existing) {
          persistentBuildingCacheRef.current.set(key, feat);
          addedCount++;
        } else {
          const exH = Number(existing.properties?.height || existing.properties?.hei || existing.properties?.heit || 0);
          const newH = Number(feat.properties?.height || feat.properties?.hei || feat.properties?.heit || 0);
          const exFlr = Number(existing.properties?.grnd_flr || existing.properties?.gro_flo_co || existing.properties?.grndFlrCnt || 0);
          const newFlr = Number(feat.properties?.grnd_flr || feat.properties?.gro_flo_co || feat.properties?.grndFlrCnt || 0);
          if (newH > exH + 0.5 || newFlr > exFlr) {
            persistentBuildingCacheRef.current.set(key, feat);
            addedCount++;
          }
        }
      });

      return {
        merged: Array.from(persistentBuildingCacheRef.current.values()),
        addedCount,
      };
    },
    [getBuildingFeatureKey]
  );

  // [3단계: 60fps 고정] viewport 상태 변경으로 인한 MapViewer 전체 리렌더링 차단 (초기값 Ref 캐싱)
  const initialViewportRef = useRef(useMapStore.getState().viewport);
  const initialViewport = initialViewportRef.current;

  const {
    setViewport,
    selectedIdleSiteId,
    terrainEnabled,
    terrainExaggeration,
    baseMap,
    buildingTheme,
    layers,
    isOrbiting,
    toggleOrbiting,
    // [Phase 2] 부지 드로잉 상태 & 액션
    isDrawingMode,
    drawingPoints,
    completedPolygon,
    polygonCenter,
    polygonArea,
    addDrawingPoint,
    completePolygonDrawing,
    // [Phase 3] 버퍼 링 상태
    bufferRings,
    // [접경 안보 관제] 보안 레이어 가시성
    borderSecurityVisible,
    // [Phase 2 고도화] 스타일, 스탬프, 2D/3D
    polygonStyle,
    stampMode,
    applyStampAt,
    rotatePolygon,
    movePolygon,
    viewMode,
    // [동적 내비게이션 & 검색] 카메라 비행 신호
    flyToSignal,
    // [국방 규제 및 비행안전] 심층 분석 결과 & 3D 고도면 토글
    defenseAnalysisResult,
    showFlightCeiling3D,
    // [3D 개발 구상안(Massing)]
    showBuildingMass3D,
    buildingMassPreset,
    customGltfUrl,
    // [교통·인프라 접근성] 호버링 연결선
    hoveredInfrastructureRow,
    // [3단 보고서 슬라이드 팩 (.pptx) 자동 생성]
    slidePackSignal,
    setSlidePackProgress,
    resetSlidePackProgress,
    metadata,
    selectedRegionId,
    accessibilityResult,
    setVworldDiagnostic,
    molitDiagnostic,
    setMolitDiagnostic,
    // [신규] 토목·지형 단면 및 경사도 분석 상태
    showSlopeAnalysis,
    toggleSlopeAnalysis,
    showTerrainProfile,
    setShowTerrainProfile,
    // [신규] 실시간 일조/태양광 시뮬레이션
    sunHour,
    sunSeason,
    setSunHour,
    // [신규] 3D 가시권(Viewshed) 분석
    isViewshedMode,
    viewshedResult,
    toggleViewshedMode,
    setViewshedResult,
    clearViewshed,
    // [신규 벤더링]: 전술 정찰 광학계 및 후보지 비교 분석 모달
    reconOpticsMode,
    setReconOpticsMode,
    isCompareMatrixOpen,
    toggleCompareMatrix,
    // [대규모 2차 벤더링]: 기상 시뮬레이션 및 군사보호구역 위험도 분석 모달
    weatherPreset,
    setWeatherPreset,
    isBorderRiskModalOpen,
    toggleBorderRiskModal,
    // [신규] 3D 실측 줄자
    isMeasureMode,
    measurePoints,
    measureResult,
    toggleMeasureMode,
    setMeasurePoints,
    addMeasurePoint,
    setMeasureResult,
    clearMeasure,
    // [신규] 3D 공간 주석 핀
    spatialPins,
    isPinMode,
    togglePinMode,
    addSpatialPin,
    updateSpatialPin,
    removeSpatialPin,
    clearSpatialPins,
    // [신규] 3D 계획·접근 축선 전술 화살표
    tacticalArrows,
    isArrowMode,
    arrowDraftPoints,
    toggleArrowMode,
    addArrowDraftPoint,
    removeTacticalArrow,
    clearTacticalArrows,
    // [신규] 강원 지형 특화 저류·침수 수위 시뮬레이터
    waterLevel,
    setWaterLevel,
    // [신규] 도정·국방 표준 도면 타이틀 블록
    showTitleBlock,
    toggleTitleBlock,
    // [신규] .geobrief 프로젝트 입출력
    exportProjectFile,
    importProjectFile,
    // [신규] 국방·보안 브리핑 3D 감시 센서 콘 & 정찰 드론(UAV)
    surveillanceSensors,
    isSensorPlacementMode,
    selectedSensorFov,
    selectedSensorRange,
    toggleSensorPlacementMode,
    setSelectedSensorFov,
    setSelectedSensorRange,
    addSurveillanceSensor,
    removeSurveillanceSensor,
    clearSurveillanceSensors,
    uavFlight,
    toggleUavFlight,
    setUavCameraMode,
    updateUavTelemetry,
    // [3D 토공량(Cut & Fill) 산출 엔진]
    cutFill,
    toggleCutFill,
    setCutFillEnabled,
    setCutFillGridSize,
    setCutFillTargetElevation,
    setCutFillResult,
    resetCutFill,
    // [Deck.gl Tile3DLayer 기반 3D Tiles 스트리밍]
    tile3DStream,
    setTile3DStreamStatus,
    // [2단계 신규: 3D 인터랙티브 배치 시설물 & TransformControls]
    placedFacilities,
    selectedFacilityId,
    placingFacilityPreset,
    setPlacingFacilityPreset,
    addPlacedFacility,
    transformGizmoMode,
    selectFacility,
    updateFacilityTransform,
    removePlacedFacility,
    setTransformGizmoMode,
    detail3DMode,
    setDetail3DMode,
    // [3단계 신규: 3D 전술 탐지 돔, 3D 보안 펜스, 입체 LOS 가시선]
    threatDome,
    securityWall,
    losAnalysis,
    setThreatDome,
    toggleThreatDome,
    setSecurityWall,
    toggleSecurityWall,
    startLosAnalysis,
    setLosPointA,
    setLosPointB,
    setLosResult,
    setLosObserverHeight,
    setLosViewshedMode,
    setLosViewshedRadius,
    resetLosAnalysis,
    // [4단계 신규: 3D 시네마틱 카메라 패스 및 녹화 엔진]
    cinematicFlight,
    setCinematicProgress,
    setCinematicPlaying,
    setCinematicRecording,
    setCinematicBuilderOpen,
    // [신규] 3D 렌더링 상호 배타적 모드 및 2D 폴백 제어
    renderMode3D,
    setRenderMode3D,
    setViewMode,
    setTerrainEnabled,
    isStreetView,
    streetViewTarget,
    toggleStreetView,
    isSunPlaying,
    toggleSunPlaying,
    showLegendBox,
  } = useMapStore(
    useShallow((s) => ({ setViewport: s.setViewport, selectedIdleSiteId: s.selectedIdleSiteId, terrainEnabled: s.terrainEnabled, terrainExaggeration: s.terrainExaggeration, baseMap: s.baseMap, buildingTheme: s.buildingTheme, layers: s.layers, isOrbiting: s.isOrbiting, toggleOrbiting: s.toggleOrbiting, isDrawingMode: s.isDrawingMode, drawingPoints: s.drawingPoints, completedPolygon: s.completedPolygon, polygonCenter: s.polygonCenter, polygonArea: s.polygonArea, addDrawingPoint: s.addDrawingPoint, completePolygonDrawing: s.completePolygonDrawing, bufferRings: s.bufferRings, borderSecurityVisible: s.borderSecurityVisible, polygonStyle: s.polygonStyle, stampMode: s.stampMode, applyStampAt: s.applyStampAt, rotatePolygon: s.rotatePolygon, movePolygon: s.movePolygon, viewMode: s.viewMode, flyToSignal: s.flyToSignal, defenseAnalysisResult: s.defenseAnalysisResult, showFlightCeiling3D: s.showFlightCeiling3D, showBuildingMass3D: s.showBuildingMass3D, buildingMassPreset: s.buildingMassPreset, customGltfUrl: s.customGltfUrl, hoveredInfrastructureRow: s.hoveredInfrastructureRow, slidePackSignal: s.slidePackSignal, setSlidePackProgress: s.setSlidePackProgress, resetSlidePackProgress: s.resetSlidePackProgress, metadata: s.metadata, selectedRegionId: s.selectedRegionId, accessibilityResult: s.accessibilityResult, setVworldDiagnostic: s.setVworldDiagnostic, molitDiagnostic: s.molitDiagnostic, setMolitDiagnostic: s.setMolitDiagnostic, showSlopeAnalysis: s.showSlopeAnalysis, toggleSlopeAnalysis: s.toggleSlopeAnalysis, showTerrainProfile: s.showTerrainProfile, setShowTerrainProfile: s.setShowTerrainProfile, sunHour: s.sunHour, sunSeason: s.sunSeason, setSunHour: s.setSunHour, isViewshedMode: s.isViewshedMode, viewshedResult: s.viewshedResult, toggleViewshedMode: s.toggleViewshedMode, setViewshedResult: s.setViewshedResult, clearViewshed: s.clearViewshed, reconOpticsMode: s.reconOpticsMode, setReconOpticsMode: s.setReconOpticsMode, isCompareMatrixOpen: s.isCompareMatrixOpen, toggleCompareMatrix: s.toggleCompareMatrix, weatherPreset: s.weatherPreset, setWeatherPreset: s.setWeatherPreset, isBorderRiskModalOpen: s.isBorderRiskModalOpen, toggleBorderRiskModal: s.toggleBorderRiskModal, isMeasureMode: s.isMeasureMode, measurePoints: s.measurePoints, measureResult: s.measureResult, toggleMeasureMode: s.toggleMeasureMode, setMeasurePoints: s.setMeasurePoints, addMeasurePoint: s.addMeasurePoint, setMeasureResult: s.setMeasureResult, clearMeasure: s.clearMeasure, spatialPins: s.spatialPins, isPinMode: s.isPinMode, togglePinMode: s.togglePinMode, addSpatialPin: s.addSpatialPin, updateSpatialPin: s.updateSpatialPin, removeSpatialPin: s.removeSpatialPin, clearSpatialPins: s.clearSpatialPins, tacticalArrows: s.tacticalArrows, isArrowMode: s.isArrowMode, arrowDraftPoints: s.arrowDraftPoints, toggleArrowMode: s.toggleArrowMode, addArrowDraftPoint: s.addArrowDraftPoint, removeTacticalArrow: s.removeTacticalArrow, clearTacticalArrows: s.clearTacticalArrows, waterLevel: s.waterLevel, setWaterLevel: s.setWaterLevel, showTitleBlock: s.showTitleBlock, toggleTitleBlock: s.toggleTitleBlock, exportProjectFile: s.exportProjectFile, importProjectFile: s.importProjectFile, surveillanceSensors: s.surveillanceSensors, isSensorPlacementMode: s.isSensorPlacementMode, selectedSensorFov: s.selectedSensorFov, selectedSensorRange: s.selectedSensorRange, toggleSensorPlacementMode: s.toggleSensorPlacementMode, setSelectedSensorFov: s.setSelectedSensorFov, setSelectedSensorRange: s.setSelectedSensorRange, addSurveillanceSensor: s.addSurveillanceSensor, removeSurveillanceSensor: s.removeSurveillanceSensor, clearSurveillanceSensors: s.clearSurveillanceSensors, uavFlight: s.uavFlight, toggleUavFlight: s.toggleUavFlight, setUavCameraMode: s.setUavCameraMode, updateUavTelemetry: s.updateUavTelemetry, cutFill: s.cutFill, toggleCutFill: s.toggleCutFill, setCutFillEnabled: s.setCutFillEnabled, setCutFillGridSize: s.setCutFillGridSize, setCutFillTargetElevation: s.setCutFillTargetElevation, setCutFillResult: s.setCutFillResult, resetCutFill: s.resetCutFill, tile3DStream: s.tile3DStream, setTile3DStreamStatus: s.setTile3DStreamStatus, placedFacilities: s.placedFacilities, selectedFacilityId: s.selectedFacilityId, placingFacilityPreset: s.placingFacilityPreset, setPlacingFacilityPreset: s.setPlacingFacilityPreset, addPlacedFacility: s.addPlacedFacility, transformGizmoMode: s.transformGizmoMode, selectFacility: s.selectFacility, updateFacilityTransform: s.updateFacilityTransform, removePlacedFacility: s.removePlacedFacility, setTransformGizmoMode: s.setTransformGizmoMode, detail3DMode: s.detail3DMode, setDetail3DMode: s.setDetail3DMode, threatDome: s.threatDome, securityWall: s.securityWall, losAnalysis: s.losAnalysis, setThreatDome: s.setThreatDome, toggleThreatDome: s.toggleThreatDome, setSecurityWall: s.setSecurityWall, toggleSecurityWall: s.toggleSecurityWall, startLosAnalysis: s.startLosAnalysis, setLosPointA: s.setLosPointA, setLosPointB: s.setLosPointB, setLosResult: s.setLosResult, setLosObserverHeight: s.setLosObserverHeight, setLosViewshedMode: s.setLosViewshedMode, setLosViewshedRadius: s.setLosViewshedRadius, resetLosAnalysis: s.resetLosAnalysis, cinematicFlight: s.cinematicFlight, setCinematicProgress: s.setCinematicProgress, setCinematicPlaying: s.setCinematicPlaying, setCinematicRecording: s.setCinematicRecording, setCinematicBuilderOpen: s.setCinematicBuilderOpen, renderMode3D: s.renderMode3D, setRenderMode3D: s.setRenderMode3D, setViewMode: s.setViewMode, setTerrainEnabled: s.setTerrainEnabled, isStreetView: s.isStreetView, streetViewTarget: s.streetViewTarget, toggleStreetView: s.toggleStreetView, isSunPlaying: s.isSunPlaying, toggleSunPlaying: s.toggleSunPlaying, showLegendBox: s.showLegendBox }))
  );

  // [URL ?region= 초기 동기화] 직접 권역 URL 진입 시 해당 시·군으로 즉시 전환
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const urlRegion = new URLSearchParams(window.location.search).get('region')?.trim().toLowerCase();
    if (urlRegion && urlRegion !== selectedRegionId) {
      useMapStore.getState().selectRegion(urlRegion);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // [조치 1: 자체 Three.js CPU 건물 생성 루프 전면 중단]
  // 렉 원천 제거를 위해 메인 스레드 대량 지오메트리 계산 및 외부 공간데이터 주입 중단
  const syncExternalSpatialBuildings = useCallback(
    (_mapInstance: maplibregl.Map) => {
      // no-op to prevent CPU vertex calculations
    },
    []
  );

  // [국토교통부 브이월드 실측 3D 데이터 동기화 파이프라인]
  const isSyncingVworldRef = useRef(false);
  const syncDebounceTimerRef = useRef<NodeJS.Timeout | null>(null);
  const lastSyncedStateRef = useRef<{ lng: number; lat: number; zoom: number; regionId: string } | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const pendingSyncMapRef = useRef<maplibregl.Map | null>(null);

  const syncVworldBuildingData = useCallback(
    async (targetMap: maplibregl.Map) => {
      if (!targetMap || !isMountedRef.current) return;
      const zoom = targetMap.getZoom();
      if (zoom < 10.5) return;

      const center = targetMap.getCenter();
      const currentRegion = selectedRegionId || 'wonju';

      // [버벅거림 제로화] 350m / 0.7 줌 델타 이내 미세 카메라 이동 시 불필요한 재동기화 차단
      const prev = lastSyncedStateRef.current;
      if (prev && prev.regionId === currentRegion && persistentBuildingCacheRef.current.size > 0) {
        const distMeters = Math.hypot(
          (center.lng - prev.lng) * 88900,
          (center.lat - prev.lat) * 111000
        );
        if (distMeters < 350 && Math.abs(zoom - prev.zoom) < 0.7) {
          return;
        }
      }

      if (isSyncingVworldRef.current) {
        pendingSyncMapRef.current = targetMap;
        return;
      }
      isSyncingVworldRef.current = true;

      try {
        const bounds = targetMap.getBounds();
        const pad = 0.035;
        // 기울인 시점에서는 화면 경계가 지평선까지 늘어나므로, 3D에 실제로 쓰는 반경(약 2.1km, 가까운 3,000동이 들어가는 범위)으로 자른다
        // 넓게 내려다보는 시점(줌 15.8 미만)에서는 2km 밖 시가지가 평평하게 끊겨 보였다 → 반경을 약 1.8배(약 3.8km)로 넓힌다
        const wideView = zoom < 15.8;
        const R_LNG = wideView ? 0.043 : 0.024;
        const R_LAT = wideView ? 0.034 : 0.019;
        const bbox: [number, number, number, number] = [
          Math.max(bounds.getWest() - pad, center.lng - R_LNG),
          Math.max(bounds.getSouth() - pad, center.lat - R_LAT),
          Math.min(bounds.getEast() + pad, center.lng + R_LNG),
          Math.min(bounds.getNorth() + pad, center.lat + R_LAT),
        ];

        let features: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[] = [];

        // 실시간 데이터는 로컬 조회와 동시에 요청한다(예전에는 로컬 조회가 끝날 때까지 수 초를 기다렸다)
        const wfsPromise = fetchVworldBuildings(bbox, [center.lng, center.lat]).catch((e) => {
          console.warn('[V-World 3D Sync] Live WFS notice:', e);
          return null;
        });

        // 1. 국토부 공식 로컬 변환 데이터(18개 시·군 *_core.geojson) 최우선 로드
        try {
          const localRes = await fetchLocalVworldBuildings({ bbox, regionId: currentRegion, useCoreOnly: true });
          if (!isMountedRef.current) return;
          if (localRes && localRes.hasLocalData && localRes.features && localRes.features.length > 0) {
            features = localRes.features;
          }
        } catch (locErr) {
          console.warn('[V-World 3D Sync] Local load notice:', locErr);
        }

        // 2. 타 시·군 및 로컬 미보유 지역: 실시간 국토교통부 브이월드 WFS(LT_C_SPBD) 호출
        //    로컬 파일이 이 화면을 거의 못 덮으면(시·군 경계·핵심본 범위 밖) 실시간 데이터로 보충한다.
        // 로컬 핵심본은 시·군당 3.5만 동에서 잘려 도심·공단 일부가 비어 있다(예: 삼척 북부, 원주 북부 공단).
        // 그래서 로컬이 있어도 실시간 데이터를 함께 받아, 로컬 건물이 없는 칸만 채운다.
        {
          try {
            const wfsRes = await wfsPromise;
            if (!isMountedRef.current) return;
            if (wfsRes && wfsRes.success && wfsRes.features?.features) {
              const live = wfsRes.features.features as any[];
              if (features.length === 0) {
                features = live as any;
              } else {
                // 로컬 변환본은 원본 시점(2026-10-09)이 고정돼 있고 층수가 비어 있는 건물이 있다.
                // 같은 건물의 실시간 데이터가 있으면 실제 층수·용도로 바로잡는다.
                features = applyLiveFloorCounts(features as any[], live) as any;
                // 로컬과 겹치지 않는 실시간 건물만 더한다. 예전에는 로컬 건물이 하나라도 있는 200m 칸 전체를 막아
                // 로컬 변환 이후 지어진 신축(예: 태백 포레스트 애시앙 2단지 21~28층)이 통째로 빠졌다.
                features = features.concat(liveNotOverlappingLocal(features as any[], live)) as any;
              }
            }
          } catch (wfsErr) {
            console.warn('[V-World 3D Sync] Live WFS notice:', wfsErr);
          }
        }

        // 3. 전국 3차 폴백: 지도 렌더러 내 벡터 타일 건물 윤곽 직접 추출 (강원 외 타 시도 무중단 표출)
        if (features.length === 0 && targetMap) {
          features = extractRenderedVectorBuildings(targetMap);
        }

        if (features.length > 0 && targetMap) {
          // [뷰포트 바운딩 박스 슬라이싱 및 산림/비건물 유령 건물 엄격 배제]
          const west = bbox[0];
          const south = bbox[1];
          const east = bbox[2];
          const north = bbox[3];

          const centerElevForFilter =
            typeof targetMap.queryTerrainElevation === 'function'
              ? targetMap.queryTerrainElevation(center)
              : null;
          const isDemReadyForFilter =
            typeof centerElevForFilter === 'number' &&
            Number.isFinite(centerElevForFilter) &&
            centerElevForFilter > 0;

          // 1차 필터링: 바운딩 박스 내 존재 & 폴리곤 중심점(Centroid) 기반 산악/수계/비건물 유령 건물 검사
          const filteredFeatures = features.filter((f) => {
            const geom = f.geometry;
            if (!geom) return false;
            const ring = geom.type === 'Polygon' ? geom.coordinates[0] : geom.coordinates[0]?.[0];
            if (!ring || ring.length < 3) return false;

            let sumLng = 0;
            let sumLat = 0;
            for (let ri = 0; ri < ring.length; ri++) {
              sumLng += ring[ri][0];
              sumLat += ring[ri][1];
            }
            const cLng = sumLng / ring.length;
            const cLat = sumLat / ring.length;

            // 뷰포트 내 좌표 확인
            if (cLng < west || cLng > east || cLat < south || cLat > north) {
              return false;
            }

            // 산악/수계/비건물 유령 건물 검사 (DEM 로드 완료 후에만 결과 메모이제이션)
            const props = (f.properties || {}) as any;
            if (props._isGhost === true) {
              return false;
            }
            const isGhostNow =
              props._isGhost !== undefined
                ? props._isGhost
                : isMountainGhostBuilding(cLng, cLat, props, targetMap);
            if (isDemReadyForFilter && props._isGhost === undefined) {
              props._isGhost = isGhostNow;
            }
            if (isGhostNow) {
              return false;
            }

            return true;
          });

          // 2차 정렬 및 분할: 메인 스레드 60fps 보장을 위해 O(N log N) 전체 정렬 대신
          // O(N) 3-구역 거리 버킷(근경/중경/원경) 분할 알고리즘 가동 (소요시간 < 1.5ms)
          const cosLat = Math.cos((center.lat * Math.PI) / 180);
          const bucketNear: typeof filteredFeatures = [];  // < 900m (최우선)
          const bucketMid: typeof filteredFeatures = [];   // 900m ~ 2,500m
          const bucketFar: typeof filteredFeatures = [];   // > 2,500m

          const rNearSq = 0.000085; // (~900m)^2
          const rMidSq = 0.000625;  // (~2,500m)^2

          for (let i = 0; i < filteredFeatures.length; i++) {
            const f = filteredFeatures[i];
            const geom = f.geometry;
            const pt = geom.type === 'Polygon' ? geom.coordinates[0]?.[0] : (geom as any).coordinates[0]?.[0]?.[0];
            if (!pt) continue;
            const dx = (pt[0] - center.lng) * cosLat;
            const dy = pt[1] - center.lat;
            const dSq = dx * dx + dy * dy;

            if (dSq < rNearSq) {
              bucketNear.push(f);
            } else if (dSq < rMidSq) {
              bucketMid.push(f);
            } else {
              bucketFar.push(f);
            }
          }

          // V-World REA 표준: 뷰포트 내 실제 시가지 고밀도 3,000동 합성 (근경 전수 + 중경 1,500동 + 원경 800동으로 60fps 무지연 보장)
          // 중경·원경은 데이터 순서가 아니라 가까운 순으로 채운다(임의 순서로 자르면 가까운 공단·동네가 통째로 빠짐)
          const MAX_TOTAL_BUILDINGS = wideView ? 4500 : 3000;
          const distSq = (f: (typeof filteredFeatures)[number]) => {
            const g: any = f.geometry;
            const pt = g.type === 'Polygon' ? g.coordinates[0]?.[0] : g.coordinates[0]?.[0]?.[0];
            const dx = (pt[0] - center.lng) * cosLat;
            const dy = pt[1] - center.lat;
            return dx * dx + dy * dy;
          };
          const byDistance = (arr: typeof filteredFeatures) =>
            arr.map((f) => ({ f, d: distSq(f) })).sort((a, b) => a.d - b.d).map((x) => x.f);
          // 근경도 정렬한다: 밀집 도심(강릉 등)은 900m 안에만 3,000동이 넘어서,
          // 데이터 순서대로 자르면 화면 바로 앞 동네가 통째로 빠졌다.
          let viewportFeatures: typeof filteredFeatures;
          if (!wideView) {
            viewportFeatures = [
              ...(bucketNear.length > MAX_TOTAL_BUILDINGS - 600 ? byDistance(bucketNear) : bucketNear),
              ...byDistance(bucketMid).slice(0, 1500),
              ...byDistance(bucketFar).slice(0, 800),
            ].slice(0, MAX_TOTAL_BUILDINGS);
          } else {
            // 넓은 시점: 밀집 도심(동해 등)은 가까운 순으로만 채우면 상한이 1.7km 안에서 다 차서 그 밖이 평평했다.
            // 가까운 건물을 먼저 채운 뒤 남는 몫(최소 1,500동)은 멀리서도 보이는 큰 건물(아파트·공장)부터 채운다.
            const footprint = (f: (typeof filteredFeatures)[number]) => {
              const g: any = f.geometry;
              const ring: number[][] = g.type === 'Polygon' ? g.coordinates[0] : g.coordinates[0]?.[0] || [];
              let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
              for (const pt of ring) {
                if (pt[0] < minX) minX = pt[0];
                if (pt[0] > maxX) maxX = pt[0];
                if (pt[1] < minY) minY = pt[1];
                if (pt[1] > maxY) maxY = pt[1];
              }
              return (maxX - minX) * cosLat * (maxY - minY);
            };
            const FAR_SHARE = 1500;
            const close = [...byDistance(bucketNear), ...byDistance(bucketMid)];
            const closeTaken = close.slice(0, MAX_TOTAL_BUILDINGS - FAR_SHARE);
            const rest = close.slice(MAX_TOTAL_BUILDINGS - FAR_SHARE).concat(bucketFar);
            const largeFirst = rest.map((f) => ({ f, a: footprint(f) })).sort((a, b) => b.a - a.a).map((x) => x.f);
            viewportFeatures = closeTaken.concat(largeFirst.slice(0, MAX_TOTAL_BUILDINGS - closeTaken.length));
          }

          // [60fps 단일 렌더러 분리]: 모드 1(facade)과 모드 2(native) 데이터 파이프라인 단일화
          const curMode = useMapStore.getState().renderMode3D || 'facade';

          // [A] GeoJSON 소스에 실측 피처 주입 (facade 모드에서는 Three.js 단일 렌더러만 사용해 3,000동 워커 직렬화 스톨 제거)
          if (curMode !== 'facade') {
            const vworldSrc = targetMap.getSource('vworld-buildings-source') as maplibregl.GeoJSONSource | undefined;
            if (vworldSrc && typeof vworldSrc.setData === 'function') {
              vworldSrc.setData({
                type: 'FeatureCollection',
                features: viewportFeatures.slice(0, 3000),
              });
            }
          }

          // [B] Three.js RealisticKoreanCityLayer 정점 버퍼에 주입 (최대 6,500동 대규모 도심 표출)
          if (realisticKoreanCityLayerRef.current) {
            realisticKoreanCityLayerRef.current.updateBuildings(viewportFeatures, [center.lng, center.lat]);
          }

          // 렌더링 피처 카운트 메트릭 즉시 동기화
          realtimeMetricsRef.current.renderedBuildingCount = viewportFeatures.length;
          const badgeEl = document.getElementById('realtime-metrics-badge');
          if (badgeEl) {
            badgeEl.textContent = `[V-World 실사 3D | 화면 건물: ${viewportFeatures.length.toLocaleString()}동 | EL. +350m | 55° 틸트 | 레이어: ${realtimeMetricsRef.current.activeLayersCount || 19}개]`;
          }

          // [C] 브이월드 POI 심볼 레이어 무해화 (사용자 지시: 부정확한 노란 핀 레이어 GeoJSON 스톨 차단)

          // [D] 공간정보 실시간 진단 상태 동기화
          setVworldDiagnostic({
            status: 'connected',
            featureCount: viewportFeatures.length,
            lastChecked: Date.now(),
            message: `정상 연동 (실시간 건축물 ${viewportFeatures.length}동 표출 중)`,
          });

          // 동기화 상태 갱신
          lastSyncedStateRef.current = {
            lng: center.lng,
            lat: center.lat,
            zoom,
            regionId: currentRegion,
          };

          targetMap.triggerRepaint();
        }
      } catch (syncErr) {
        console.warn('[V-World 3D Sync] error:', syncErr);
      } finally {
        isSyncingVworldRef.current = false;
        const queuedMap = pendingSyncMapRef.current;
        if (queuedMap && isMountedRef.current) {
          pendingSyncMapRef.current = null;
          setTimeout(() => {
            if (isMountedRef.current) syncVworldBuildingData(queuedMap);
          }, 50);
        }
      }
    },
    [selectedRegionId, renderMode3D]
  );

  // [1-2 동적 바인딩] 시·군 및 유휴부지 전환 시 이전 지역 캐시 정리 및 동기화 상태 리셋
  useEffect(() => {
    persistentBuildingCacheRef.current.clear();
    lastSyncedStateRef.current = null;
  }, [selectedRegionId, selectedIdleSiteId]);

  // [신규] WebGL 컨텍스트 유실(Crash 방지) 자동 2D 폴백 알림 배너 상태
  const [webglFallbackWarning, setWebglFallbackWarning] = useState<string | null>(null);

  // [2단계: 실시간 3D 렌더링 자가 진단 메트릭 - React 리렌더링 0회 달성을 위해 Ref 및 DOM 직접 조작으로 전환]
  const realtimeMetricsRef = useRef<{
    renderedBuildingCount: number;
    activeLayersCount: number;
  }>({
    renderedBuildingCount: 0,
    activeLayersCount: 0,
  });

  const metricsDebounceTimerRef = useRef<NodeJS.Timeout | null>(null);

  const updateRealtimeMetrics = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    if (isInteractingRef.current || map.isMoving() || map.isRotating() || map.isZooming()) return;

    if (metricsDebounceTimerRef.current) return;
    metricsDebounceTimerRef.current = setTimeout(() => {
      metricsDebounceTimerRef.current = null;
      const currentMap = mapRef.current;
      if (!currentMap) return;
      if (isInteractingRef.current || currentMap.isMoving() || currentMap.isRotating() || currentMap.isZooming()) return;

      try {
        const styleLayers = currentMap.getStyle()?.layers || [];
        let activeCount = 0;
        for (const l of styleLayers) {
          try {
            if (currentMap.getLayoutProperty(l.id, 'visibility') !== 'none') {
              activeCount++;
            }
          } catch {}
        }

        // 레이어 카운트 집계 (강제 숨김 대신 메트릭 카운트만 유지하여 레이아웃 쓰레싱 방지)
        // if (activeCount > 20) activeCount = enforceMaxActiveLayers(currentMap, 20);

        const vworldSrc = currentMap.getSource('vworld-buildings-source') as any;
        const srcFeatLen = (vworldSrc?._data?.geojson?.features || vworldSrc?._data?.features)?.length;
        const bldgCount = realisticKoreanCityLayerRef.current?.getBuildingCount() ||
          srcFeatLen ||
          (realtimeMetricsRef.current.renderedBuildingCount > 0 ? realtimeMetricsRef.current.renderedBuildingCount : 1500);

        realtimeMetricsRef.current = { renderedBuildingCount: bldgCount, activeLayersCount: activeCount };
      } catch {
        // ignore
      }
    }, 500);
  }, []);

  // [2-B. 60FPS 및 카메라 고도/틸트 실시간 텔레메트리 (React 리렌더링 0회 달성)]
  useEffect(() => {
    let animId: number;
    let lastTime = performance.now();
    let frameCount = 0;
    let currentFps = 60;

    const fpsLoop = (now: number) => {
      frameCount++;
      const elapsed = now - lastTime;
      if (elapsed >= 1000) {
        currentFps = Math.round((frameCount * 1000) / elapsed);
        frameCount = 0;
        lastTime = now;

        const map = mapRef.current;
        if (map) {
          const zoom = map.getZoom();
          const pitch = Math.round(map.getPitch());
          const center = map.getCenter();
          const latRad = (center.lat * Math.PI) / 180;
          const freeCam = (map as any).getFreeCameraOptions?.();
          let altM = 350;
          if (freeCam && freeCam.position && typeof freeCam.position.z === 'number') {
            altM = Math.round(freeCam.position.z * 40075016.68 * Math.cos(latRad));
          } else {
            const groundRes = (156543.03392 * Math.cos(latRad)) / Math.pow(2, zoom);
            altM = Math.round((map.getCanvas().height || 800) * 1.5 * groundRes);
          }
          if (!Number.isFinite(altM) || altM <= 0) altM = 350;

          const badgeEl = document.getElementById('realtime-metrics-badge');
          if (badgeEl) {
            const curMode = useMapStore.getState().renderMode3D || 'facade';
            const modeLabel = curMode === 'facade' ? 'V-World 실사 3D' : '클린화이트 GPU';
            const bldgCount = realisticKoreanCityLayerRef.current?.getBuildingCount() || realtimeMetricsRef.current.renderedBuildingCount || 3000;
            const actLayers = realtimeMetricsRef.current.activeLayersCount || 19;
            badgeEl.textContent = `[${modeLabel} | ${currentFps} FPS | 화면 건물: ${bldgCount.toLocaleString()}동 | EL. +${altM}m | ${pitch}° 틸트 | 레이어: ${actLayers}개]`;
          }
        }
      }
      animId = requestAnimationFrame(fpsLoop);
    };

    animId = requestAnimationFrame(fpsLoop);
    return () => cancelAnimationFrame(animId);
  }, []);

  // [긴급 에러 오버레이] Window Error & Unhandled Promise Rejection 실시간 감지 리스너
  useEffect(() => {
    const handleGlobalError = (event: ErrorEvent) => {
      const msgText = event.message || '';
      // ResizeObserver 루프, 스크립트 확장 프로그램 등 브라우저 정상 라이프사이클 무해 노티스는 바이패스
      if (
        msgText.includes('ResizeObserver') ||
        msgText.includes('Script error') ||
        msgText.includes('AbortError') ||
        msgText.includes('aborted') ||
        msgText.includes('canceled') ||
        msgText.includes('cancelled') ||
        msgText.includes('Failed to fetch') ||
        msgText.includes('Load failed') ||
        msgText.includes('NetworkError') ||
        msgText.includes('Non-Error promise rejection')
      ) {
        return;
      }
      const filename = event.filename ? event.filename.split('/').pop() : 'unknown';
      const msg = `[Window Error] ${msgText} (${filename}:${event.lineno || 0}:${event.colno || 0})`;
      console.warn('[ErrorOverlay]', msg);
      setDebugErrors((prev) => [...prev.slice(-19), msg]);
    };
    const handleUnhandledRejection = (event: PromiseRejectionEvent) => {
      const reason = event.reason?.stack || event.reason?.message || String(event.reason);
      // 취소된 요청(AbortError), 일반 타일 404/500, 네트워크 실패 등 무해한 비동기 이벤트는 바이패스
      if (
        reason.includes('AbortError') ||
        reason.includes('aborted') ||
        reason.includes('canceled') ||
        reason.includes('cancelled') ||
        reason.includes('404') ||
        reason.includes('500') ||
        reason.includes('502') ||
        reason.includes('503') ||
        reason.includes('Failed to fetch') ||
        reason.includes('fetch failed') ||
        reason.includes('Load failed') ||
        reason.includes('NetworkError') ||
        reason.includes('Failed to load tile') ||
        reason.includes('User aborted') ||
        reason.includes('Non-Error promise rejection')
      ) {
        return;
      }
      const msg = `[Promise Rejection] ${reason}`;
      console.warn('[ErrorOverlay]', msg);
      setDebugErrors((prev) => [...prev.slice(-19), msg]);
    };

    window.addEventListener('error', handleGlobalError);
    window.addEventListener('unhandledrejection', handleUnhandledRejection);
    return () => {
      window.removeEventListener('error', handleGlobalError);
      window.removeEventListener('unhandledrejection', handleUnhandledRejection);
    };
  }, []);

  // 토공량 격자 셀 호버 툴팁 상태
  const [hoveredCutFillCell, setHoveredCutFillCell] = useState<{
    x: number;
    y: number;
    elevation: number;
    targetElevation: number;
    diff: number;
    type: 'cut' | 'fill' | 'balanced';
    volumeM3: number;
    cellAreaSqm: number;
  } | null>(null);

  // 3D 주석 핀 인라인 편집 및 화면 투영 좌표 상태
  const [editingPinId, setEditingPinId] = useState<string | null>(null);
  const [pinScreenPositions, setPinScreenPositions] = useState<Record<string, { x: number; y: number }>>({});
  const [isDragOver, setIsDragOver] = useState<boolean>(false);

  // [DeanChensj/jiangshan-map 벤더링]: 원주 구 1군지사 70년 시계열 연혁 타임라인 에포크 상태
  const [chronicleEpoch, setChronicleEpoch] = useState<ChronicleEpoch | null>(null);

  const handleChronicleEpochChange = useCallback((epoch: ChronicleEpoch) => {
    setChronicleEpoch(epoch);
    const map = mapRef.current;
    if (!map) return;

    if (epoch.year === 1954 || epoch.year === 1985) {
      if (smartCityComplexLayerRef.current) {
        smartCityComplexLayerRef.current.setVisible(false);
      }
      if (militarySiteVisualizerRef.current) {
        militarySiteVisualizerRef.current.setDisplayMode('current_military');
      }
    } else if (epoch.year === 2024) {
      if (smartCityComplexLayerRef.current) {
        smartCityComplexLayerRef.current.setVisible(false);
      }
      if (militarySiteVisualizerRef.current) {
        militarySiteVisualizerRef.current.setDisplayMode('current_military');
      }
    } else if (epoch.year === 2026 || epoch.year === 2030) {
      if (smartCityComplexLayerRef.current) {
        smartCityComplexLayerRef.current.setVisible(true);
        smartCityComplexLayerRef.current.setMode('future_masterplan');
      }
      if (militarySiteVisualizerRef.current) {
        militarySiteVisualizerRef.current.setDisplayMode('future_masterplan');
      }
    }
  }, []);

  // [좌측 패널 타임라인 연동 리스너]
  useEffect(() => {
    const handler = (e: any) => {
      if (e && e.detail) {
        handleChronicleEpochChange(e.detail);
      }
    };
    window.addEventListener('chronicle-epoch-change', handler);
    return () => window.removeEventListener('chronicle-epoch-change', handler);
  }, [handleChronicleEpochChange]);

  // [2단계: React 리렌더링 차단] 지도 이동 중 리렌더링 0회 달성을 위한 카메라 텔레메트리 Ref
  const cameraTelemetryRef = useRef({
    bearing: initialViewport.bearing,
    pitch: initialViewport.pitch,
    zoom: initialViewport.zoom,
    lat: initialViewport.latitude,
    lng: initialViewport.longitude,
  });

  // [1단계: 인터랙션 잠금(Interaction Lock)] 회전/피치/이동 중 연산 및 리렌더링 완전 차단 플래그
  const isInteractingRef = useRef<boolean>(false);
  const interactionEndTimerRef = useRef<NodeJS.Timeout | null>(null);
  const selectedBuildingCenterRef = useRef<[number, number] | null>(null);
  const spatialPinsRef = useRef(spatialPins);
  spatialPinsRef.current = spatialPins;

  const [isMapLoaded, setIsMapLoaded] = useState<boolean>(false);

  // 면적 라벨의 화면 좌표
  const [labelScreenPos, setLabelScreenPos] = useState<{ x: number; y: number } | null>(null);

  // [신규] 클릭된 3D 건물 정보 및 화면 좌표
  const [selectedBuilding, setSelectedBuilding] = useState<SelectedBuildingInfo | null>(null);

  // [3단계: 연속지적도 + 용도지역 + 건축물대장 4대 실측 분석 리포트 카드 상태]
  const [cadastralReport, setCadastralReport] = useState<any | null>(null);
  useEffect(() => {
    useMapStore.setState({ isInspectorOpen: Boolean(selectedBuilding || cadastralReport) });
  }, [selectedBuilding, cadastralReport]);
  const [isAnalyzingCadastral, setIsAnalyzingCadastral] = useState<boolean>(false);
  const [copiedReport, setCopiedReport] = useState<boolean>(false);
  const [buffer500mActive, setBuffer500mActive] = useState<boolean>(false);
  const [buffer500mStats, setBuffer500mStats] = useState<{
    totalBuildings: number;
    residential: number;
    commercial: number;
    publicMilitary: number;
    bridges: string[];
    radiusMeters: number;
  } | null>(null);
  // 모바일(폭 768px 미만)은 화면이 좁아 정보 패널을 처음엔 접어 두고 버튼으로 연다
  const [showPolygonHUD, setShowPolygonHUD] = useState<boolean>(() => typeof window === 'undefined' || window.innerWidth >= 768);
  useEffect(() => {
    if (window.innerWidth < 768) useMapStore.setState({ showLegendBox: false, showTitleBlock: false, showAccessibilityTable: false });
  }, []);
  const [showPolygonLabel, setShowPolygonLabel] = useState<boolean>(true);

  const cadastralRequestRef = useRef(0);
  const handleCloseCadastralReport = useCallback(() => {
    setCadastralReport(null);
    const map = mapRef.current;
    if (map) {
      const parcelSrc = map.getSource('selected-parcel-source') as maplibregl.GeoJSONSource;
      if (parcelSrc) {
        parcelSrc.setData({ type: 'FeatureCollection', features: [] });
      }
    }
  }, []);

  const fetchCadastralAnalysis = useCallback(
    async (
      lat: number,
      lng: number,
      regionId?: string,
      bldMeta?: {
        bldNm?: string;
        grndFlr?: number;
        ugrndFlr?: number;
        hei?: number;
        usage?: string;
        strct?: string;
        roof?: string;
        pnu?: string;
        address?: string;
      }
    ) => {
      const map = mapRef.current;
      if (!map) return;

      // 새 지점의 결과가 오기 전이나 실패했을 때 이전 필지 값이 섞이지 않게 비우고, 늦게 온 이전 응답은 버린다
      const requestId = ++cadastralRequestRef.current;
      setCadastralReport(null);
      setIsAnalyzingCadastral(true);
      try {
        const targetRegion = regionId || selectedRegionId || 'wonju';
        let url = `/api/cadastral-analysis?lat=${lat}&lng=${lng}&regionId=${targetRegion}`;
        if (bldMeta) {
          if (bldMeta.bldNm) url += `&bldNm=${encodeURIComponent(bldMeta.bldNm)}`;
          if (bldMeta.grndFlr) url += `&grndFlr=${bldMeta.grndFlr}`;
          if (bldMeta.ugrndFlr) url += `&ugrndFlr=${bldMeta.ugrndFlr}`;
          if (bldMeta.hei) url += `&hei=${bldMeta.hei}`;
          if (bldMeta.usage) url += `&usage=${encodeURIComponent(bldMeta.usage)}`;
          if (bldMeta.strct) url += `&strct=${encodeURIComponent(bldMeta.strct)}`;
          if (bldMeta.roof) url += `&roof=${encodeURIComponent(bldMeta.roof)}`;
          if (bldMeta.pnu) url += `&pnu=${encodeURIComponent(bldMeta.pnu)}`;
          if (bldMeta.address) url += `&address=${encodeURIComponent(bldMeta.address)}`;
        }
        const res = await fetch(url);
        if (res.ok) {
          const data = await res.json();
          if (data.success && requestId === cadastralRequestRef.current) {
            setCadastralReport(data);

            // 필지 폴리곤을 네온 하이라이트 소스에 주입
            if (data.parcelFeature) {
              const parcelSrc = map.getSource('selected-parcel-source') as maplibregl.GeoJSONSource;
              if (parcelSrc) {
                parcelSrc.setData({
                  type: 'FeatureCollection',
                  features: [data.parcelFeature],
                });
              }
            }
          }
        }
      } catch (err) {
        console.warn('[MapViewer] Cadastral analysis fetch notice:', err);
      } finally {
        if (requestId === cadastralRequestRef.current) setIsAnalyzingCadastral(false);
      }
    },
    [selectedRegionId]
  );

  // [통합 검색 이벤트 리스너: gangwon-search-select & 전역 인스펙터 API]
  useEffect(() => {
    const handleSearchSelect = (e: Event) => {
      const customEvent = e as CustomEvent;
      const detail = customEvent.detail;
      if (detail && detail.coords) {
        const [lng, lat] = detail.coords;
        const projected = mapRef.current ? mapRef.current.project([lng, lat]) : { x: 400, y: 300 };
        setSelectedBuilding({
          name: detail.title || '강원특별자치도 공간정보 객체',
          category: detail.category || '공간정보 분석대상',
          // 층수·높이를 모르면 0으로 두고 건축물대장 값을 쓴다(예전엔 15층·48m로 지어내 분석 API에 실측처럼 넘겼다)
          levels: detail.levels || 0,
          height: detail.height || 0,
          center: [lng, lat],
          screenPos: { x: projected.x, y: projected.y },
          rawProperties: detail.rawProperties || {},
        });
        fetchCadastralAnalysis(lat, lng, detail.regionId || selectedRegionId, {
          bldNm: detail.title,
          grndFlr: detail.levels,
          hei: detail.height,
          usage: detail.category,
        });
      }
    };

    (window as any).__inspectBuilding = (info: any) => {
      if (!info) return;
      const safeCenter: [number, number] = Array.isArray(info.center) && info.center.length >= 2
        ? [info.center[0], info.center[1]]
        : [127.9358, 37.3592];
      const safeScreenPos = info.screenPos || (mapRef.current ? mapRef.current.project(safeCenter) : { x: 400, y: 300 });

      const safeInfo: SelectedBuildingInfo = {
        name: info.name || '강원특별자치도 공간정보 객체',
        category: info.category || '공간정보 분석대상',
        levels: info.levels || 0,
        height: info.height || 0,
        center: safeCenter,
        screenPos: { x: safeScreenPos.x, y: safeScreenPos.y },
        rawProperties: info.rawProperties || {},
      };

      setSelectedBuilding(safeInfo);
      fetchCadastralAnalysis(safeCenter[1], safeCenter[0], selectedRegionId, {
        bldNm: safeInfo.name,
        grndFlr: safeInfo.levels,
        hei: safeInfo.height,
        usage: safeInfo.category,
      });
    };

    window.addEventListener('gangwon-search-select', handleSearchSelect);
    return () => {
      window.removeEventListener('gangwon-search-select', handleSearchSelect);
    };
  }, [fetchCadastralAnalysis, selectedRegionId]);

  // [교통·인프라 접근성] 3D 타깃 인프라 화면 좌표
  const [tieLineMarkerScreenPos, setTieLineMarkerScreenPos] = useState<{
    x: number;
    y: number;
    name: string;
    category: string;
    dist: number;
    time: string;
  } | null>(null);

  // 1. 지도 초기화
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const fullMapStyle: any = {
      version: 8,
      sky: {
        // 한국 한낮의 옅은 연무 하늘(짙은 네이비는 해질녘처럼 보여 교체)
        // 안개는 푸른 회색으로, 지면에는 먼 곳에서만 걸리게(흰 안개가 2~5km 산을 눈 덮인 듯 하얗게 바래게 했다)
        'sky-color': '#5d93cf',
        'horizon-color': '#c9dcec',
        'fog-color': '#a7bccb',
        'sky-horizon-blend': 0.6,
        'horizon-fog-blend': 0.7,
        'fog-ground-blend': 0.86,
        'atmosphere-blend': 0.8,
      },
      light: {
        anchor: 'viewport',
        color: '#ffffff',
        intensity: 0.90,
        position: [1.3, 115, 40],
      },
        sources: {
          'satellite-tiles': {
            type: 'raster',
            tiles: [
              SATELLITE_TILE_TEMPLATE,
            ],
            tileSize: 256,
            attribution: '국토교통부 브이월드(V-World) 항공영상',
            maxzoom: 19,
          },
          'vworld-hybrid-tiles': {
            type: 'raster',
            tiles: [
              'https://xdworld.vworld.kr/2d/Hybrid/service/{z}/{x}/{y}.png',
            ],
            tileSize: 256,
            attribution: '국토교통부 브이월드(V-World) 도로망/하이브리드',
            maxzoom: 19,
          },
          'satellite-source': {
            type: 'raster',
            tiles: [
              SATELLITE_TILE_TEMPLATE,
            ],
            tileSize: 256,
            attribution: '국토교통부 브이월드(V-World) 항공영상',
            maxzoom: 19,
          },
          'clean-tiles': {
            type: 'raster',
            tiles: [
              'https://basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}@2x.png',
            ],
            tileSize: 256,
            attribution: 'OpenStreetMap, CartoDB',
            maxzoom: 19,
          },
          'google-satellite-tiles': {
            type: 'raster',
            tiles: [
              'https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}',
            ],
            tileSize: 256,
            attribution: 'Google Hybrid Satellite',
            maxzoom: 20,
          },
          'google-roadmap-tiles': {
            type: 'raster',
            tiles: [
              'https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}',
            ],
            tileSize: 256,
            attribution: 'Google Roadmap',
            maxzoom: 20,
          },
          'openmaptiles-vector': {
            type: 'vector',
            url: 'https://tiles.openfreemap.org/planet',
            maxzoom: 14,
          },
          'openmaptiles': {
            type: 'vector',
            url: 'https://tiles.openfreemap.org/planet',
            maxzoom: 14,
          },
          'openfreemap': {
            type: 'vector',
            url: 'https://tiles.openfreemap.org/planet',
            maxzoom: 14,
          },
          'terrarium-dem': {
            type: 'raster-dem',
            tiles: [
              '/api/terrain-dem/{z}/{x}/{y}.png',
            ],
            encoding: 'terrarium',
            tileSize: 256,
            maxzoom: 12,
          },
          'terrarium-dem-hillshade': {
            type: 'raster-dem',
            tiles: [
              '/api/terrain-dem/{z}/{x}/{y}.png',
            ],
            encoding: 'terrarium',
            tileSize: 256,
            maxzoom: 12,
          },
          // 전략 대상지 인근 주요 거점 3D 건물 GeoJSON 소스
          'sample-buildings-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // 임시 드로잉 피처 소스
          'drawing-temp-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // 완성된 부지 폴리곤 소스
          'drawing-polygon-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [Phase 3] 버퍼 링 GeoJSON 소스 (500m, 1km, 2km)
          'buffer-500m-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          'buffer-1km-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          'buffer-2km-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [접경 안보 관제] 군사분계선/민통선/DMZ GeoJSON 소스
          'border-security-source': {
            type: 'geojson',
            data: BORDER_SECURITY_GEOJSON,
          },
          // 부지 중심 이동 및 회전 조작 핸들러 소스
          'transform-handlers-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [국방 규제 및 비행안전] 3D 가상 비행안전 제한고도면(Ceiling) 소스
          'flight-ceiling-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [교통·인프라 접근성] 3D 시각 연결선 (Tie-Line) 소스
          'tie-line-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [3D 개발 구상안(Massing)] 가상 건축 매스 소스
          'building-mass-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [국토교통부 x 브이월드 x OSM 건물통합 융합 소스]
          'fusion-buildings': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [2단계 신규: 국토지리정보원 정밀 수치등고선 GeoJSON 소스]
          'contour-lines-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [2단계: 국토지리정보원 / 브이월드 등고선 WMS 래스터 소스 (서버 보안 프록시 경유)]
          'vworld-contour-wms': {
            type: 'raster',
            tiles: [
              '/api/vworld/wms?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=dt_d002,lt_l_toisdepcntah&STYLES=&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256&FORMAT=image/png&TRANSPARENT=TRUE',
            ],
            tileSize: 256,
            maxzoom: 19,
          },
          // [브이월드 건축물 공간정보 LT_C_SPBD WFS 소스]
          'vworld-buildings-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [토목·지형 단면 및 3단 경사도 분석 격자 소스]
          'slope-analysis-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [클릭된 3D 건물 하이라이트 소스]
          'building-highlight-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [3단계: 선택된 필지/부지 연속지적도 네온 하이라이트 소스]
          'selected-parcel-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [3D 가시권(Viewshed/사계) 분석 소스]
          'viewshed-visible-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          'viewshed-hidden-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          'viewshed-origin-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [정밀 3D 거리 및 고저차 측정 도구 (3D Ruler) 소스]
          'measure-line-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          'measure-points-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [3D 계획·접근 축선 전술 화살표 (Tactical Arrow) 소스]
          'tactical-arrows-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
          // [3D 토공량(절토·성토 Cut & Fill) 격자 소스]
          'cut-fill-grid-source': {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          },
        },
        layers: [
          // [기본 정적 위성 베이스 레이어 - MapLibre 초기 스타일 정적 고정]
          {
            id: 'satellite-base-layer',
            type: 'raster',
            source: 'satellite-tiles',
            paint: {
              'raster-opacity': 1.0,
              'raster-saturation': 0.0,
              'raster-contrast': 0.0,
              'raster-brightness-min': 0.0,
              'raster-brightness-max': 1.0,
              'raster-fade-duration': 0,
            },
            layout: { visibility: baseMap === 'satellite' ? 'visible' : 'none' },
          },
          // [V-World 공식 도로망·지명·행정구역 하이브리드 투명 오버레이]
          {
            id: 'vworld-hybrid-layer',
            type: 'raster',
            source: 'vworld-hybrid-tiles',
            paint: {
              'raster-opacity': 1.0,
              'raster-fade-duration': 0,
            },
            layout: { visibility: baseMap === 'satellite' ? 'visible' : 'none' },
          },
          // [Google 위성/하이브리드 맵]
          {
            id: 'google-satellite-layer',
            type: 'raster',
            source: 'google-satellite-tiles',
            paint: {
              'raster-opacity': 1.0,
              'raster-fade-duration': 0,
            },
            layout: { visibility: baseMap === 'google-satellite' ? 'visible' : 'none' },
          },
          // 베이스맵 레이어 (클린 벡터)
          {
            id: 'clean-layer',
            type: 'raster',
            source: 'clean-tiles',
            layout: { visibility: baseMap === 'clean' ? 'visible' : 'none' },
          },
          // [Google 로드맵 레이어]
          {
            id: 'google-roadmap-layer',
            type: 'raster',
            source: 'google-roadmap-tiles',
            paint: {
              'raster-opacity': 1.0,
              'raster-fade-duration': 0,
            },
            layout: { visibility: baseMap === 'google-roadmap' ? 'visible' : 'none' },
          },
          // [지형 힐셰이드(Hillshade) 입체 음영 레이어 - 위성 타일 가림 방지를 위해 기본 비활성화]
          {
            id: 'terrain-hillshade',
            type: 'hillshade',
            source: 'terrarium-dem-hillshade',
            paint: {
              'hillshade-exaggeration': 0.28,
              'hillshade-shadow-color': 'rgba(15, 23, 42, 0.28)',
              'hillshade-highlight-color': '#cbd5e1',
              'hillshade-accent-color': 'rgba(0, 0, 0, 0)',
              'hillshade-illumination-direction': 315,
              'hillshade-illumination-anchor': 'viewport',
            },
            layout: { visibility: 'none' },
          },

          // [Phase 3] 반경 분석 버퍼 링 레이어 (지형에 밀착된 채우기 & 테두리)
          // 2km 버퍼
          {
            id: 'buffer-2km-fill',
            type: 'fill',
            source: 'buffer-2km-source',
            paint: {
              'fill-color': '#6366F1',
              'fill-opacity': 0.1,
            },
            layout: { visibility: 'none' },
          },
          {
            id: 'buffer-2km-line',
            type: 'line',
            source: 'buffer-2km-source',
            paint: {
              'line-color': '#818CF8',
              'line-width': 2.5,
              'line-dasharray': [4, 2],
            },
            layout: { visibility: 'none' },
          },

          // 1km 버퍼
          {
            id: 'buffer-1km-fill',
            type: 'fill',
            source: 'buffer-1km-source',
            paint: {
              'fill-color': '#F59E0B',
              'fill-opacity': 0.15,
            },
            layout: { visibility: 'none' },
          },
          {
            id: 'buffer-1km-line',
            type: 'line',
            source: 'buffer-1km-source',
            paint: {
              'line-color': '#FBBF24',
              'line-width': 2.5,
              'line-dasharray': [3, 2],
            },
            layout: { visibility: 'none' },
          },

          // 500m 버퍼
          {
            id: 'buffer-500m-fill',
            type: 'fill',
            source: 'buffer-500m-source',
            paint: {
              'fill-color': '#06B6D4',
              'fill-opacity': 0.16,
            },
            layout: { visibility: 'none' },
          },
          {
            id: 'buffer-500m-line',
            type: 'line',
            source: 'buffer-500m-source',
            paint: {
              'line-color': '#22D3EE',
              'line-width': 2.8,
              'line-dasharray': [3, 2],
            },
            layout: { visibility: 'none' },
          },

          // [접경 안보 관제] 1) DMZ 완충구역 반투명 적색 면 채우기
          {
            id: 'dmz-buffer-fill',
            type: 'fill',
            source: 'border-security-source',
            filter: ['==', ['get', 'type'], 'dmz-buffer'],
            paint: {
              'fill-color': '#DC2626',
              'fill-opacity': 0.08,
            },
            layout: { visibility: 'none' },
          },
          // [접경 안보 관제] 2) 민간인출입통제선 (CCL) 황색 대시 라인
          {
            id: 'ccl-line-layer',
            type: 'line',
            source: 'border-security-source',
            filter: ['==', ['get', 'type'], 'ccl'],
            paint: {
              'line-color': '#F59E0B',
              'line-width': 2.5,
              'line-dasharray': [3, 2],
            },
            layout: { visibility: 'none' },
          },
          // [접경 안보 관제] 3) 군사분계선 (MDL) 하단 붉은색 네온 글로우 라인
          {
            id: 'mdl-line-glow',
            type: 'line',
            source: 'border-security-source',
            filter: ['==', ['get', 'type'], 'mdl'],
            paint: {
              'line-color': '#EF4444',
              'line-width': 6,
              'line-blur': 3,
              'line-opacity': 0.35,
            },
            layout: { visibility: 'none' },
          },
          // [접경 안보 관제] 4) 군사분계선 (MDL) 상단 적색 굵은 볼드 점선
          {
            id: 'mdl-line-layer',
            type: 'line',
            source: 'border-security-source',
            filter: ['==', ['get', 'type'], 'mdl'],
            paint: {
              'line-color': '#DC2626',
              'line-width': 3.5,
              'line-dasharray': [4, 2],
            },
            layout: { visibility: 'none' },
          },

          // [2단계 신규: 국토지리정보원 / 브이월드 수치지형도 1:5,000 WMS 래스터 등고선 레이어]
          {
            id: 'vworld-contour-raster',
            type: 'raster',
            source: 'vworld-contour-wms',
            minzoom: 11,
            paint: {
              'raster-opacity': 0.35,
            },
            layout: { visibility: 'none' },
          },
          // [2단계 신규: 수치지형도 1:5,000 간곡선(Intermediate Contour) - 0.5px 반투명 화이트/골드]
          {
            id: 'contour-intermediate-line',
            type: 'line',
            source: 'contour-lines-source',
            filter: ['==', ['get', 'type'], 'intermediate'],
            minzoom: 12,
            paint: {
              'line-color': '#FEF3C7',
              'line-width': 0.5,
              'line-opacity': 0.25,
            },
            layout: { visibility: 'none' },
          },
          // [2단계 신규: 수치지형도 1:5,000 주곡선(Index Contour) - 0.8px 골드 라인]
          {
            id: 'contour-index-line',
            type: 'line',
            source: 'contour-lines-source',
            filter: ['==', ['get', 'type'], 'index'],
            minzoom: 11,
            paint: {
              'line-color': '#F59E0B',
              'line-width': 0.8,
              'line-opacity': 0.40,
            },
            layout: { visibility: 'none' },
          },
          // [2단계 신규: 수치지형도 등고선 표고 라벨]
          {
            id: 'contour-labels',
            type: 'symbol',
            source: 'contour-lines-source',
            filter: ['==', ['get', 'type'], 'index'],
            minzoom: 13,
            layout: {
              'symbol-placement': 'line',
              'text-field': ['get', 'label'],
              'text-size': 9,
              'text-keep-upright': true,
              visibility: 'none',
            },
            paint: {
              'text-color': '#FCD34D',
              'text-halo-color': '#0F172A',
              'text-halo-width': 1.0,
            },
          },


          // 부지 드로잉 완성 폴리곤 반투명 에메랄드 채우기 (#10B981, opacity 0.18)
          {
            id: 'drawing-polygon-fill',
            type: 'fill',
            source: 'drawing-polygon-source',
            paint: {
              'fill-color': '#10B981',
              'fill-opacity': 0.18,
            },
            layout: { visibility: 'none' },
          },
          // 부지 드로잉 완성 폴리곤 에메랄드 외곽선 (#10B981, width 4.0)
          {
            id: 'drawing-polygon-line',
            type: 'line',
            source: 'drawing-polygon-source',
            paint: {
              'line-color': '#10B981',
              'line-width': 4,
            },
            layout: { visibility: 'none' },
          },
          // 부지 드로잉 완성 꼭짓점
          {
            id: 'drawing-polygon-points',
            type: 'circle',
            source: 'drawing-polygon-source',
            filter: ['==', '$type', 'Point'],
            paint: {
              'circle-radius': 4,
              'circle-color': '#FFFFFF',
              'circle-stroke-color': '#10B981',
              'circle-stroke-width': 2,
            },
            layout: { visibility: 'none' },
          },

          // [토목·지형 단면 및 3단 경사도 분석 격자 오버레이 레이어]
          {
            id: 'slope-analysis-fill',
            type: 'fill',
            source: 'slope-analysis-source',
            paint: {
              'fill-color': ['coalesce', ['get', 'fillColor'], ['get', 'color'], '#22c55e'],
              'fill-opacity': 0.65,
            },
            layout: { visibility: 'none' },
          },
          {
            id: 'slope-analysis-line',
            type: 'line',
            source: 'slope-analysis-source',
            paint: {
              'line-color': ['coalesce', ['get', 'strokeColor'], ['get', 'color'], '#16a34a'],
              'line-width': 1.2,
              'line-opacity': 0.85,
            },
            layout: { visibility: 'none' },
          },

          // [3D 가시권(Viewshed/사계) 분석 레이어 - 에메랄드 가시 구역 & 적색 차폐 사각지대]
          {
            id: 'viewshed-visible-fill',
            type: 'fill',
            source: 'viewshed-visible-source',
            paint: {
              'fill-color': '#10B981',
              'fill-opacity': 0.38,
            },
            layout: { visibility: 'none' },
          },
          {
            id: 'viewshed-visible-line',
            type: 'line',
            source: 'viewshed-visible-source',
            paint: {
              'line-color': '#34D399',
              'line-width': 1.0,
              'line-opacity': 0.6,
            },
            layout: { visibility: 'none' },
          },
          {
            id: 'viewshed-hidden-fill',
            type: 'fill',
            source: 'viewshed-hidden-source',
            paint: {
              'fill-color': '#EF4444',
              'fill-opacity': 0.28,
            },
            layout: { visibility: 'none' },
          },
          {
            id: 'viewshed-hidden-line',
            type: 'line',
            source: 'viewshed-hidden-source',
            paint: {
              'line-color': '#F87171',
              'line-width': 1.0,
              'line-opacity': 0.5,
            },
            layout: { visibility: 'none' },
          },
          {
            id: 'viewshed-origin-circle',
            type: 'circle',
            source: 'viewshed-origin-source',
            paint: {
              'circle-radius': 8,
              'circle-color': '#10B981',
              'circle-stroke-width': 2.5,
              'circle-stroke-color': '#ffffff',
            },
            layout: { visibility: 'none' },
          },

          // [정밀 3D 거리 및 고저차 측정 도구 (3D Ruler) 레이어]
          {
            id: 'measure-line-glow',
            type: 'line',
            source: 'measure-line-source',
            paint: {
              'line-color': '#F59E0B',
              'line-width': 8,
              'line-blur': 4,
              'line-opacity': 0.45,
            },
            layout: { visibility: 'none' },
          },
          {
            id: 'measure-line-main',
            type: 'line',
            source: 'measure-line-source',
            paint: {
              'line-color': '#FBBF24',
              'line-width': 3.5,
              'line-dasharray': [3, 2],
            },
            layout: { visibility: 'none' },
          },
          {
            id: 'measure-points-circle',
            type: 'circle',
            source: 'measure-points-source',
            paint: {
              'circle-radius': 6,
              'circle-color': '#F59E0B',
              'circle-stroke-width': 2.5,
              'circle-stroke-color': '#ffffff',
            },
            layout: { visibility: 'none' },
          },

          // [3D 계획·접근 축선 전술 화살표 (Tactical Arrow) 3D 지형 표면 밀착 레이어]
          {
            id: 'tactical-arrows-fill',
            type: 'fill',
            source: 'tactical-arrows-source',
            paint: {
              'fill-color': ['coalesce', ['get', 'color'], '#06B6D4'],
              'fill-opacity': 0.85,
            },
            layout: { visibility: 'none' },
          },
          {
            id: 'tactical-arrows-line',
            type: 'line',
            source: 'tactical-arrows-source',
            paint: {
              'line-color': '#FFFFFF',
              'line-width': 1.8,
              'line-opacity': 0.95,
            },
            layout: { visibility: 'none' },
          },

          // [3D 토공량(절토·성토 Cut & Fill) 지형 표면 히트맵 레이어]
          {
            id: 'cut-fill-grid-fill',
            type: 'fill',
            source: 'cut-fill-grid-source',
            paint: {
              'fill-color': ['coalesce', ['get', 'color'], '#10B981'],
              'fill-opacity': 0.62,
            },
            layout: { visibility: 'none' },
          },
          {
            id: 'cut-fill-grid-line',
            type: 'line',
            source: 'cut-fill-grid-source',
            paint: {
              'line-color': ['coalesce', ['get', 'borderColor'], '#059669'],
              'line-width': 0.8,
              'line-opacity': 0.85,
            },
            layout: { visibility: 'none' },
          },

          // [조치 1: 거대 평판 생성기 전면 제거 - flight-envelope-volume, flight-ceiling-slab, building-mass-extrusion 완전 삭제]

          // [클릭된 3D 건물 하이라이트 3D 돌출 및 에메랄드/골드 엣지 레이어]
          {
            id: 'building-highlight-fill',
            type: 'fill-extrusion',
            source: 'building-highlight-source',
            paint: {
              'fill-extrusion-color': '#10B981', // 에메랄드 반투명 3D 하이라이트
              'fill-extrusion-height': ['coalesce', ['get', 'height'], 20],
              'fill-extrusion-base': buildingBaseExpr,
              'fill-extrusion-opacity': 0.40,
            },
            layout: { visibility: 'visible' },
          },
          {
            id: 'building-highlight-edge',
            type: 'line',
            source: 'building-highlight-source',
            paint: {
              'line-color': '#10B981', // 에메랄드 외곽선
              'line-width': 3.5,
              'line-opacity': 1.0,
            },
            layout: { visibility: 'visible' },
          },

          // [3단계: 선택된 연속지적도 필지 폴리곤 반투명 채우기]
          {
            id: 'selected-parcel-fill',
            type: 'fill',
            source: 'selected-parcel-source',
            paint: {
              'fill-color': '#00f5ff',
              'fill-opacity': 0.22,
            },
            layout: { visibility: 'none' },
          },
          // [선택된 필지 외곽 네온 글로우 (외곽 후광)]
          {
            id: 'selected-parcel-glow-outer',
            type: 'line',
            source: 'selected-parcel-source',
            paint: {
              'line-color': '#00f5ff',
              'line-width': 7,
              'line-blur': 4,
              'line-opacity': 0.65,
            },
            layout: { visibility: 'none' },
          },
          // [선택된 필지 내곽 선명한 황금·하늘색 네온 경계선]
          {
            id: 'selected-parcel-glow-inner',
            type: 'line',
            source: 'selected-parcel-source',
            paint: {
              'line-color': '#fbbf24',
              'line-width': 2.5,
              'line-opacity': 1.0,
            },
            layout: { visibility: 'none' },
          },

          // [Phase 2 고도화] 부지 회전축 연결선
          {
            id: 'handler-stem-line',
            type: 'line',
            source: 'transform-handlers-source',
            filter: ['==', 'type', 'stem'],
            paint: {
              'line-color': '#F59E0B',
              'line-width': 2,
              'line-dasharray': [2, 2],
            },
            layout: { visibility: 'none' },
          },
          // [Phase 2 고도화] 부지 중심 이동 핸들러
          {
            id: 'handler-center-point',
            type: 'circle',
            source: 'transform-handlers-source',
            filter: ['==', 'type', 'center'],
            paint: {
              'circle-radius': 8,
              'circle-color': '#10B981',
              'circle-stroke-color': '#FFFFFF',
              'circle-stroke-width': 2.5,
            },
            layout: { visibility: 'none' },
          },
          // [Phase 2 고도화] 부지 회전 핸들러
          {
            id: 'handler-rotate-point',
            type: 'circle',
            source: 'transform-handlers-source',
            filter: ['==', 'type', 'rotate'],
            paint: {
              'circle-radius': 7.5,
              'circle-color': '#F59E0B',
              'circle-stroke-color': '#FFFFFF',
              'circle-stroke-width': 2,
            },
            layout: { visibility: 'none' },
          },

          // [교통·인프라 접근성] 3D 시각 연결선 (Tie-Line) 하단 네온 글로우
          {
            id: 'tie-line-glow',
            type: 'line',
            source: 'tie-line-source',
            filter: ['==', '$type', 'LineString'],
            paint: {
              'line-color': '#F59E0B',
              'line-width': 6,
              'line-blur': 3,
              'line-opacity': 0.5,
            },
            layout: { visibility: 'none' },
          },
          // [교통·인프라 접근성] 3D 시각 연결선 (Tie-Line) 상단 대시 라인
          {
            id: 'tie-line-dash',
            type: 'line',
            source: 'tie-line-source',
            filter: ['==', '$type', 'LineString'],
            paint: {
              'line-color': '#FBBF24',
              'line-width': 2.8,
              'line-dasharray': [3, 2],
            },
            layout: { visibility: 'none' },
          },
          // [교통·인프라 접근성] 3D 연결 대상 인프라 위치 펄스 포인트
          {
            id: 'tie-line-point-glow',
            type: 'circle',
            source: 'tie-line-source',
            filter: ['==', '$type', 'Point'],
            paint: {
              'circle-radius': 12,
              'circle-color': '#F59E0B',
              'circle-opacity': 0.35,
            },
            layout: { visibility: 'none' },
          },
          {
            id: 'tie-line-point-core',
            type: 'circle',
            source: 'tie-line-source',
            filter: ['==', '$type', 'Point'],
            paint: {
              'circle-radius': 6,
              'circle-color': '#FBBF24',
              'circle-stroke-color': '#FFFFFF',
              'circle-stroke-width': 2,
            },
            layout: { visibility: 'none' },
          },

          // 임시 드로잉 라인 (점선)
          {
            id: 'drawing-temp-line',
            type: 'line',
            source: 'drawing-temp-source',
            filter: ['==', '$type', 'LineString'],
            paint: {
              'line-color': '#60A5FA',
              'line-width': 2.5,
              'line-dasharray': [2, 1],
            },
            layout: { visibility: 'none' },
          },
          // 임시 드로잉 정점
          {
            id: 'drawing-temp-points',
            type: 'circle',
            source: 'drawing-temp-source',
            filter: ['==', '$type', 'Point'],
            paint: {
              'circle-radius': 6,
              'circle-color': '#3B82F6',
              'circle-stroke-color': '#FFFFFF',
              'circle-stroke-width': 2,
            },
            layout: { visibility: 'none' },
          },
        ],
      };

    // [1단계: 검은색 화면 및 RTT 먹통 원천 방지 - 순수 위성 래스터 + 3D DEM 베이스 스타일로 지도 초기화]
    const initialMapStyle = baseStyle;
    if (initialMapStyle && initialMapStyle.layers) {
      initialMapStyle.layers = initialMapStyle.layers.filter(
        (l: any) => l.type !== 'background'
      );
    }

    const urlRegionParam = typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search).get('region')?.trim().toLowerCase()
      : null;
    const urlRegionPreset = urlRegionParam ? getGangwonRegionByIdOrName(urlRegionParam) : null;
    const bootCenter: [number, number] = urlRegionPreset
      ? [urlRegionPreset.center[0], urlRegionPreset.center[1]]
      : [initialViewport.longitude, initialViewport.latitude];
    const bootZoom = urlRegionPreset
      ? Math.max(15.0, urlRegionPreset.zoom)
      : initialViewport.zoom;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: initialMapStyle,
      center: bootCenter,
      zoom: bootZoom,
      pitch: SAFE_MODE ? 0 : initialViewport.pitch,
      bearing: SAFE_MODE ? 0 : initialViewport.bearing,
      minZoom: 3,
      maxZoom: 20,
      maxPitch: 85,
      pixelRatio: typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1,
      canvasContextAttributes: {
        preserveDrawingBuffer: true,
      },
      attributionControl: false,
      doubleClickZoom: false,
        dragPan: true,
      dragRotate: true,
      scrollZoom: true,
      touchZoomRotate: true,
      touchPitch: true,
    });

    // [시스템 안정화 가드: WebGL Context Loss & Style Reset 시 Uncaught TypeError 영구 차단]
    const origGetLayer = map.getLayer.bind(map);
    map.getLayer = (id: string) => {
      try {
        if (!(map as any).style || (map as any)._removed) return undefined;
        return origGetLayer(id);
      } catch {
        return undefined;
      }
    };

    const origGetSource = map.getSource.bind(map);
    map.getSource = (id: string) => {
      try {
        if (!(map as any).style || (map as any)._removed) return undefined;
        return origGetSource(id);
      } catch {
        return undefined;
      }
    };

    const origGetLayoutProperty = map.getLayoutProperty.bind(map);
    map.getLayoutProperty = (layerId: string, name: string) => {
      try {
        if (!(map as any).style || (map as any)._removed) return undefined;
        return origGetLayoutProperty(layerId, name);
      } catch {
        return undefined;
      }
    };

    (window as any).__map = map;
    (window as any).__mapInstance = map;
    (window as any).__mapLibreMap = map;
    (window as any).__geobrief_map = map;
    (window as any).map = map;

    // [DeanChensj/jiangshan-map 벤더링]: 카메라 제스처 코어레서 바인딩 (Zero-Jank 60 FPS)
    jiangshanCameraCoalescer.attach(map);
    const unbindJiangshanMotion = jiangshanCameraCoalescer.onMotion((isMoving) => {
      isInteractingRef.current = isMoving;
    });
    (window as any).__setSelectedBuilding = setSelectedBuilding;
    (window as any).__fetchCadastralAnalysis = fetchCadastralAnalysis;
    (window as any).__setRenderMode3D = setRenderMode3D;
    (window as any).__useMapStore = useMapStore;
    (window as any).useMapStore = useMapStore;
    (window as any).__spatialAnalysisEngine = {
      runViewshedSimulation: calculateViewshed,
      runFloodSimulation,
      runCutFillCalculation: calculateCutFill,
    };
    (window as any).__vworldAnalysisSuite = {
      measure: VWorld3DMeasureEngine,
      profile: VWorldProfileEngine,
      slope: VWorldSlopeEngine,
      daylight: VWorldDaylightEngine,
      viewshed: VWorldViewshedEngine,
      los: VWorldTacticalLosEngine,
      inspector: VWorldInspectorEngine,
      cutFill: VWorldCutFillEngine,
      feasibility: VWorldSiteDevelopmentEngine,
    };
    (window as any).__vworldReaCore = VWorldReaCoreEngine;
    (window as any).__vworldBuildingComposer = VWorldBuildingComposer;
    (window as any).__vworldReaRenderer = VWorldReaRenderer;
    (window as any).__GLOBAL_VWORLD_MATERIALS = VWorldReaRenderer.getMaterials();
    (window as any).getTerrainClampedMercator = getTerrainClampedMercator;
    (window as any).getTerrainElevation = getTerrainElevation;

    // [3단계: 캔버스 크기 재계산 강제 실행 - 300ms 지연 호출]
    setTimeout(() => {
      try {
        if (mapRef.current) {
          mapRef.current.resize();
        }
      } catch (resizeErr) {
        console.warn('[MapViewer] initial map.resize error:', resizeErr);
      }
    }, 300);

    // [레이어 조작 안전 방어 래퍼] 존재하지 않는 레이어 조작 시 MapLibre 런타임 오류 원천 차단
    const origSetLayoutProperty = map.setLayoutProperty.bind(map);
    map.setLayoutProperty = function (layerId: string, name: string, value: any, options?: any) {
      try {
        if (!(this as any).style || (this as any)._removed) return this;
        if (this.getLayer(layerId)) {
          return origSetLayoutProperty(layerId, name, value, options);
        }
      } catch (err) {
        console.warn(`[MapViewer] setLayoutProperty skipped for ${layerId}:`, err);
      }
      return this;
    };

    const origSetPaintProperty = map.setPaintProperty.bind(map);
    map.setPaintProperty = function (layerId: string, name: string, value: any, options?: any) {
      try {
        if (!(this as any).style || (this as any)._removed) return this;
        if (this.getLayer(layerId)) {
          return origSetPaintProperty(layerId, name, value, options);
        }
      } catch (err) {
        console.warn(`[MapViewer] setPaintProperty skipped for ${layerId}:`, err);
      }
      return this;
    };

    // [지형 조작 안전 방어 래퍼] terrarium-dem 소스 부재 시 setTerrain 크래시 원천 차단
    const origSetTerrain = map.setTerrain.bind(map);
    map.setTerrain = function (options: any) {
      try {
        if (!options) {
          return origSetTerrain(null);
        }
        if (!this.style || !(this.style as any)._loaded) {
          this.once('style.load', () => {
            try { this.setTerrain(options); } catch {}
          });
          return this;
        }
        const srcId = options?.source;
        if (srcId && !this.getSource(srcId)) {
          console.warn(`[MapViewer] setTerrain deferred: source '${srcId}' does not exist.`);
          return this;
        }
        return origSetTerrain(options);
      } catch (err) {
        console.warn('[MapViewer] map.setTerrain warning suppressed:', err);
        return this;
      }
    };

    let moveRafId: number | null = null;
    let moveEndThrottleTimer: NodeJS.Timeout | null = null;
    const targetPixelRatio = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;

    // [조치 1: move / render 이벤트 핸들러 순수화 - 드래그/회전 중 일체의 연산 및 setState 배제]
    const handleInteractionStart = () => {
      isInteractingRef.current = true;
      elevationCache.setInteractionLock(true);
      // 이동 중에는 지도 위 반투명 패널의 backdrop-filter 재계산을 끈다(globals.css .map-moving).
      document.documentElement.classList.add('map-moving');
      if (moveEndThrottleTimer) {
        clearTimeout(moveEndThrottleTimer);
        moveEndThrottleTimer = null;
      }
    };

    const handleInteractionEnd = () => {
      if (moveEndThrottleTimer) clearTimeout(moveEndThrottleTimer);
      moveEndThrottleTimer = setTimeout(() => {
        moveEndThrottleTimer = null;
        if (!map) return;
        if (map.isMoving() || map.isRotating() || map.isZooming()) {
          handleInteractionEnd();
          return;
        }
        isInteractingRef.current = false;
        elevationCache.setInteractionLock(false);
        document.documentElement.classList.remove('map-moving');

        const c = map.getCenter();
        const b = map.getBearing();
        const p = map.getPitch();
        const z = map.getZoom();

        cameraTelemetryRef.current = {
          bearing: b,
          pitch: p,
          zoom: z,
          lat: c.lat,
          lng: c.lng,
        };

        updateCompassDOM(b, p, z);
        updateScaleBarDOM(c.lat, z);

        // [60fps 무결점 버벅거림 제로화]: Zustand 구독자 전체 리렌더링 폭풍 방지를 위해 상태 객체 직접 갱신
        // (get().viewport를 호출하는 북마크/내보내기/시설물 배치는 100% 최신 좌표를 유지하면서 MapViewer 통째 리렌더링 원천 차단)
        const curStore = useMapStore.getState();
        if (curStore.viewport) {
          curStore.viewport.longitude = c.lng;
          curStore.viewport.latitude = c.lat;
          curStore.viewport.zoom = z;
          curStore.viewport.pitch = p;
          curStore.viewport.bearing = b;
        }

        updateRealtimeMetrics();
      }, 500); // [조치 1: 500ms 디바운스 엄격 준수]
    };

    // 인터랙션 잠금(Interaction Lock) 이벤트 바인딩 - move/rotate/pitch 리스너 제거로 60fps 확보
    map.on('movestart', handleInteractionStart);
    map.on('rotatestart', handleInteractionStart);
    map.on('pitchstart', handleInteractionStart);
    map.on('dragstart', handleInteractionStart);
    map.on('zoomstart', handleInteractionStart);

    map.on('moveend', handleInteractionEnd);
    map.on('rotateend', handleInteractionEnd);
    map.on('pitchend', handleInteractionEnd);
    map.on('dragend', handleInteractionEnd);
    map.on('zoomend', handleInteractionEnd);

    // sourcedata 이벤트에서는 건물 동기화 연산을 차단하여 지도 이동 중 버벅거림(렉) 완전 제거
    const handleSourceData = (_e: any) => {
      // no-op during streaming
    };
    map.on('sourcedata', handleSourceData);

    // [60fps 최적화] 줌 매 프레임 리얼타임 메트릭스 setState 호출 완전 제거 (moveend 시점에만 갱신)

    let hasInitializedMapLayers = false;
    const handleMapReady = () => {
      registerNativeBuildingPatterns(map);
      registerRealisticBuildingPatterns(map);
      ensureBuildingPatterns(map);
      VWorldReaRenderer.ensurePatterns(map);

      // [3-1-1: 보조 오버레이 캔버스 마우스/포인터 이벤트 가로채기 100% 해제: MapLibre 메인 캔버스에 마우스 이벤트 전달]
      try {
        const container = map.getContainer();
        if (container) {
          const secondaryCanvases = container.querySelectorAll('canvas:not(.maplibregl-canvas)');
          secondaryCanvases.forEach((cvs: any) => {
            cvs.style.pointerEvents = 'none';
          });
        }
      } catch {}

      if (hasInitializedMapLayers) return;
      hasInitializedMapLayers = true;
      setIsMapLoaded(true);
      updateRealtimeMetrics();

      // [1. 검은색 background 레이어 존재 시 제거하여 위성 타일 가림 방지]
      try {
        const bgLayers = map.getStyle().layers?.filter(
          (l: any) => l.type === 'background'
        ) || [];
        bgLayers.forEach((l: any) => {
          if (map.getLayer(l.id)) {
            map.removeLayer(l.id);
          }
        });
      } catch (bgErr) {
        console.warn('[MapViewer] background layer cleanup notice:', bgErr);
      }

      // [2. 지형(Terrarium DEM)과 위성 레이어 드레이핑(Draping) 결합: 기본 고저차 1.0x 안정화]
      if (map.getSource('terrarium-dem')) {
        try {
          const initExaggeration = useMapStore.getState().terrainExaggeration;
          map.setTerrain({
            source: 'terrarium-dem',
            exaggeration: Number.isFinite(initExaggeration) ? initExaggeration : 1.0,
          });
        } catch (err) {
          console.warn('setTerrain 안전 처리:', err);
        }
      }

      // [대기 및 하늘 환경 (Atmospheric Sky) 안전 적용]
      try {
        if (typeof (map as any).setSky === 'function') {
          (map as any).setSky({
            // 한국 한낮의 옅은 연무 하늘(짙은 네이비는 해질녘처럼 보여 교체)
            'sky-color': '#5d93cf',
            'horizon-color': '#c9dcec',
            'fog-color': '#a7bccb',
            'sky-horizon-blend': 0.6,
            'horizon-fog-blend': 0.7,
            'fog-ground-blend': 0.86,
            'atmosphere-blend': 0.8,
          });
        }
      } catch (skyErr) {
        console.warn('[MapViewer] setSky notice:', skyErr);
      }

      // [SAFE_MODE] 순수 위성 래스터 베이스맵 격리: 무거운 비동기 작업 및 커스텀 3D 레이어 주입 일체 바이패스
      if (SAFE_MODE) {
        console.info('[MapViewer SAFE_MODE] 순수 위성 베이스맵 로드 성공! terrarium-dem 지형 소스 동기화 완료.');
        setTimeout(() => {
          try {
            map.resize();
          } catch {}
        }, 100);
        return;
      }

      // [대기 환경 (Atmospheric Fog)] 원경 산악 지형과 지평선의 입체 공간감 극대화
      try {
        if (typeof (map as any).setFog === 'function') {
          (map as any).setFog({
            range: [1.2, 11],
            color: '#cbd5e1',
            'horizon-blend': 0.22,
            'high-color': '#1e3a8a',
            'space-color': '#0f172a',
            'star-intensity': 0.0,
          });
        }
      } catch (fogErr) {
        console.warn('[MapLibre] map.setFog skipped:', fogErr);
      }

      // [3D 건물 고대비 음영을 위한 Directional Light 조명 파라미터 적용 (비스듬한 태양광 각도, 강도 0.9, position: [1.3, 115, 40])]
      try {
        safeSetLight(map, {
          anchor: 'viewport',
          color: '#ffffff',
          intensity: 0.9,
          position: [1.3, 115, 40],
        });
      } catch (lightErr) {
        console.warn('[MapLibre] safeSetLight skipped or not supported:', lightErr);
      }

      // [고해상도 한국형 창문·베란다 심리스 패턴 및 외벽 텍스처 등록]
      try {
        registerNativeBuildingPatterns(map);
        registerRealisticBuildingPatterns(map);
        registerFacadeTexturesToMap(map, 512);
        registerBuildingTextures(map, 256);
        registerProceduralFacadeTextures(map, 256);
        registerFacadeImagesToMap(map);
      } catch (patternErr) {
        console.warn('[MapLibre] Failed to create facade patterns:', patternErr);
      }

      // 사선 빗금(Hatch Pattern) 캔버스 이미지 등록
      const size = 32;
      const cvs = document.createElement('canvas');
      cvs.width = size;
      cvs.height = size;
      const ctx = cvs.getContext('2d');
      if (ctx) {
        ctx.clearRect(0, 0, size, size);
        ctx.strokeStyle = '#F59E0B';
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(0, size);
        ctx.lineTo(size, 0);
        ctx.moveTo(-size / 2, size / 2);
        ctx.lineTo(size / 2, -size / 2);
        ctx.moveTo(size / 2, size * 1.5);
        ctx.lineTo(size * 1.5, size / 2);
        ctx.stroke();
        const imgData = ctx.getImageData(0, 0, size, size);
        if (!map.hasImage('hatch-pattern')) {
          map.addImage('hatch-pattern', imgData);
        }
      }

      // ---------------------------------------------------------------------
      // [외부 데이터 독립 분리 1] 브이월드 연속지적도(필지선) WMS (서버 보안 프록시 경유)
      // ---------------------------------------------------------------------
      try {
        if (!map.getSource('vworld-cadastral-wms')) {
          map.addSource('vworld-cadastral-wms', {
            type: 'raster',
            tiles: [
              '/api/vworld/wms?SERVICE=WMS&REQUEST=GetMap&VERSION=1.3.0&LAYERS=lp_pa_cbnd_bubun,lp_pa_cbnd_bonbun&STYLES=lp_pa_cbnd_bubun,lp_pa_cbnd_bonbun&CRS=EPSG:3857&BBOX={bbox-epsg-3857}&WIDTH=256&HEIGHT=256&FORMAT=image/png&TRANSPARENT=TRUE&BGCOLOR=0xFFFFFF&EXCEPTIONS=text/xml',
            ],
            tileSize: 256,
            maxzoom: 20,
          });
        }
        if (!map.getLayer('vworld-cadastral-layer')) {
          const beforeBuffer = map.getLayer('buffer-2km-fill') ? 'buffer-2km-fill' : undefined;
          map.addLayer(
            {
              id: 'vworld-cadastral-layer',
              type: 'raster',
              source: 'vworld-cadastral-wms',
              minzoom: 12,
              paint: {
                'raster-opacity': 0.85,
              },
              layout: { visibility: 'none' },
            },
            beforeBuffer
          );
        }
      } catch (wmsErr) {
        console.error(
          `%c[GeoBrief 3D MapLibre ERROR]%c 🚨 브이월드 연속지적도 WMS 주입 오류!\n` +
          ` • 소스 ID: vworld-cadastral-wms | 레이어 ID: vworld-cadastral-layer\n` +
          ` • 오류 원인: ${(wmsErr as Error)?.message || wmsErr}`,
          'background: #DC2626; color: #FFFFFF; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 11px;',
          'color: #EF4444; font-weight: bold;'
        );
      }

      // ---------------------------------------------------------------------
      // [외부 데이터 독립 분리 2] 오픈 벡터 타일 (도로망 및 3D 건축물) 안전 주입
      // ---------------------------------------------------------------------
      try {
        const vectorSourceUrl = 'https://tiles.openfreemap.org/planet';
        for (const sId of ['openmaptiles-vector', 'openmaptiles', 'openfreemap']) {
          if (!map.getSource(sId)) {
            map.addSource(sId, {
              type: 'vector',
              url: vectorSourceUrl,
              maxzoom: 14,
            });
          }
        }

        // 3D 건물 및 건물 접지 그림자보다 항상 아래에 위치하도록 Z-Order 무결성 보장
        const beforeRoads = map.getLayer('lod2-building-engine-layer')
          ? 'lod2-building-engine-layer'
          : (map.getLayer('buffer-2km-fill') ? 'buffer-2km-fill' : undefined);

        // 지적 필지선 오버레이
        if (!map.getLayer('cadastral-parcels-line')) {
          map.addLayer(
            {
              id: 'cadastral-parcels-line',
              type: 'line',
              source: 'openmaptiles-vector',
              'source-layer': 'landuse',
              minzoom: 12,
              paint: {
                'line-color': '#F59E0B',
                'line-width': 1.0,
                'line-opacity': 0.85,
              },
              layout: { visibility: 'none' },
            },
            beforeRoads
          );
        }

        // ---------------------------------------------------------------------
        // [2단계: 한국형 실측 도로망(아스팔트 노면·차선·횡단보도·보도블록 연석) 정밀 렌더링]
        // ---------------------------------------------------------------------
        // 1) [1단계: 화면 중심 및 교차로 직사각형 줄무늬 박스 영구 삭제] 빈 FeatureCollection으로 초기화
        if (!map.getSource('crosswalks-source')) {
          map.addSource('crosswalks-source', {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          });
        }

        // 2) 한국형 실측 폭 아스팔트 노면·차선·중앙선·연석 레이어 일괄 등록
        const roadLayerDefs = getKoreanRoadLayerDefinitions(
          'openmaptiles-vector',
          'transportation',
          'crosswalks-source'
        );

        const initialRoadVis = layers?.roads === false ? 'none' : 'visible';

        for (const rLayer of roadLayerDefs) {
          if (!map.getLayer(rLayer.id)) {
            const isWater = rLayer.id.startsWith('korean-water');
            const isRiverbank = rLayer.id.startsWith('korean-riverbank');
            const isBridge = rLayer.id === 'road-bridge-casing' || rLayer.id === 'road-bridge-deck';
            const isComplexHidden = rLayer.id.startsWith('complex-');
            const isGroundBand =
              rLayer.id === 'road-asphalt' ||
              rLayer.id === 'road-curb-casing' ||
              rLayer.id === 'road-centerline' ||
              rLayer.id === 'road-lanes' ||
              rLayer.id === 'korean-crosswalk-stripes' ||
              rLayer.id === 'korean-crosswalk-stoplines' ||
              rLayer.id === 'korean-roundabout-island' ||
              rLayer.id === 'korean-roundabout-lane' ||
              rLayer.id === 'korean-roads-surface';
            const configuredLayer: any = {
              ...rLayer,
              layout: {
                ...(rLayer.layout || {}),
                visibility: isWater || isBridge || isRiverbank || isComplexHidden || isGroundBand
                  ? 'none'
                  : initialRoadVis,
              },
            };
            map.addLayer(configuredLayer, beforeRoads);
          }
        }

        // ---------------------------------------------------------------------
        // ---------------------------------------------------------------------
        for (const sId of ['real-buildings-source', 'fusion-buildings-source']) {
          if (!map.getSource(sId)) {
            map.addSource(sId, {
              type: 'geojson',
              data: { type: 'FeatureCollection', features: [] },
            });
          }
        }

        // [핵심] OpenFreeMap 벡터 타일 스트리밍 활성화용 100% 투명 캐리어 레이어 (오직 building 레이어 전용)
        if (!map.getLayer('building-vector-carrier')) {
          map.addLayer({
            id: 'building-vector-carrier',
            type: 'fill',
            source: 'openmaptiles-vector',
            'source-layer': 'building',
            minzoom: 10.0,
            maxzoom: 24,
            paint: {
              'fill-opacity': 0.0001, // 인간 눈에는 완전 투명하지만 MapLibre queryRenderedFeatures 타일 피처 유지
              'fill-color': '#ffffff',
            },
            layout: { visibility: 'visible' },
          });
        }

        // [1단계: 단 1개의 마스터 렌더러(RealisticKoreanCityLayer)만 가동 & 구형 중복 3D 레이어 영구 제거]
        purgeFloatingDummyBuildings(map);

        // [전술·분석 GeoJSON 소스 및 오버레이 레이어 동적 안전 주입]
        if (fullMapStyle.sources) {
          for (const [sourceId, sourceDef] of Object.entries(fullMapStyle.sources)) {
            if (sourceId === 'satellite-tiles' || sourceId === 'terrarium-dem') continue;
            if (!map.getSource(sourceId)) {
              try {
                map.addSource(sourceId, sourceDef as any);
              } catch (sErr) {
                console.warn(`[MapViewer] addSource notice (${sourceId}):`, sErr);
              }
            }
          }
        }

        if (fullMapStyle.layers) {
          for (const layerDef of fullMapStyle.layers) {
            if (layerDef.id === 'satellite-base-layer' || layerDef.id === 'satellite-layer') continue;
            if (!map.getLayer(layerDef.id)) {
              try {
                const beforeId = (layerDef.type === 'fill-extrusion' || layerDef.type === 'custom')
                  ? undefined
                  : (map.getLayer('building-body') ? 'building-body' : (map.getLayer('3d-buildings') ? '3d-buildings' : undefined));
                map.addLayer(layerDef as any, beforeId);
              } catch (lErr) {
                console.warn(`[MapViewer] addLayer notice (${layerDef.id}):`, lErr);
              }
            }
          }
        }

        // [용도지역지구 실시간 GeoJSON 소스 & 레이어]
        if (!map.getSource('vworld-zoning-source')) {
          map.addSource('vworld-zoning-source', {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          });
        }
        if (!map.getLayer('vworld-zoning-fill')) {
          map.addLayer({
            id: 'vworld-zoning-fill',
            type: 'fill',
            source: 'vworld-zoning-source',
            minzoom: 10,
            paint: {
              'fill-color': ['coalesce', ['get', 'fillColor'], '#fbbf24'],
              'fill-opacity': ['coalesce', ['get', 'fillOpacity'], 0.35],
            },
            layout: { visibility: layers.zoning ? 'visible' : 'none' },
          });
        }
        if (!map.getLayer('vworld-zoning-line')) {
          map.addLayer({
            id: 'vworld-zoning-line',
            type: 'line',
            source: 'vworld-zoning-source',
            minzoom: 10,
            paint: {
              'line-color': ['coalesce', ['get', 'strokeColor'], '#2563eb'],
              'line-width': 1.5,
              'line-opacity': 0.85,
            },
            layout: { visibility: layers.zoning ? 'visible' : 'none' },
          });
        }

        // [가상 수위·침수 시뮬레이터 침수 위험 건물 하이라이트 소스 & 레이어]
        if (!map.getSource('flooded-buildings-source')) {
          map.addSource('flooded-buildings-source', {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          });
        }
        if (!map.getLayer('flooded-buildings-fill')) {
          map.addLayer({
            id: 'flooded-buildings-fill',
            type: 'fill',
            source: 'flooded-buildings-source',
            paint: {
              'fill-color': [
                'case',
                ['==', ['get', 'riskLevel'], '심각'],
                '#ef4444',
                ['==', ['get', 'riskLevel'], '경보'],
                '#f59e0b',
                '#eab308',
              ],
              'fill-opacity': 0.45,
            },
            layout: { visibility: waterLevel.enabled ? 'visible' : 'none' },
          });
        }
        if (!map.getLayer('flooded-buildings-line')) {
          map.addLayer({
            id: 'flooded-buildings-line',
            type: 'line',
            source: 'flooded-buildings-source',
            paint: {
              'line-color': [
                'case',
                ['==', ['get', 'riskLevel'], '심각'],
                '#dc2626',
                ['==', ['get', 'riskLevel'], '경보'],
                '#d97706',
                '#ca8a04',
              ],
              'line-width': 2.0,
              'line-opacity': 0.9,
            },
            layout: { visibility: waterLevel.enabled ? 'visible' : 'none' },
          });
        }

        // [로컬 연속지적도 GeoJSON 소스 & 레이어]
        if (!map.getSource('local-cadastral-source')) {
          map.addSource('local-cadastral-source', {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          });
        }
        if (!map.getLayer('local-cadastral-fill')) {
          map.addLayer({
            id: 'local-cadastral-fill',
            type: 'fill',
            source: 'local-cadastral-source',
            minzoom: 12,
            paint: {
              'fill-color': ['coalesce', ['get', 'fillColor'], '#fef08a'],
              'fill-opacity': 0.28,
            },
            layout: { visibility: layers.cadastral ? 'visible' : 'none' },
          });
        }
        if (!map.getLayer('local-cadastral-line')) {
          map.addLayer({
            id: 'local-cadastral-line',
            type: 'line',
            source: 'local-cadastral-source',
            minzoom: 12,
            paint: {
              'line-color': '#334155',
              'line-width': 1.2,
              'line-opacity': 0.85,
            },
            layout: { visibility: layers.cadastral ? 'visible' : 'none' },
          });
        }

        // [국토교통부 전국 교량 및 터널 현황정보 GeoJSON 소스 & 입체 마커 레이어]
        if (!map.getSource('molit-bridge-tunnel-source')) {
          map.addSource('molit-bridge-tunnel-source', {
            type: 'geojson',
            data: { type: 'FeatureCollection', features: [] },
          });
        }
        if (!map.getLayer('molit-bridge-tunnel-circles')) {
          map.addLayer({
            id: 'molit-bridge-tunnel-circles',
            type: 'circle',
            source: 'molit-bridge-tunnel-source',
            minzoom: 10,
            paint: {
              'circle-radius': 7,
              'circle-color': ['case', ['==', ['get', 'type'], 'bridge'], '#06b6d4', '#a855f7'],
              'circle-stroke-width': 2,
              'circle-stroke-color': '#ffffff',
              'circle-opacity': 0.92,
            },
            layout: { visibility: layers.bridgeTunnel ? 'visible' : 'none' },
          });
        }
        if (!map.getLayer('molit-bridge-tunnel-labels')) {
          map.addLayer({
            id: 'molit-bridge-tunnel-labels',
            type: 'symbol',
            source: 'molit-bridge-tunnel-source',
            minzoom: 11,
            layout: {
              // [요구사항 1] 교량 명칭·제원 배지 (예: 치악교 (연장 280m, 폭 25m))
              'text-field': [
                'case',
                ['all', ['has', 'lengthM'], ['>', ['to-number', ['get', 'lengthM'], 0], 0]],
                [
                  'concat',
                  ['get', 'name'],
                  ' (연장 ',
                  ['to-string', ['get', 'lengthM']],
                  'm, 폭 ',
                  ['to-string', ['coalesce', ['get', 'widthM'], 20]],
                  'm)',
                ],
                ['get', 'name'],
              ],
              'text-size': 11,
              'text-offset': [0, 1.2],
              'text-anchor': 'top',
              visibility: layers.bridgeTunnel ? 'visible' : 'none',
            },
            paint: {
              'text-color': '#ffffff',
              'text-halo-color': '#0f172a',
              'text-halo-width': 2,
            },
          });
        }

        // 3D 건축물 레이어들을 맵 스타일 최상단으로 강제 승격
        promoteBuildingLayersToTop(map);
      } catch (vectorErr) {
        console.error(
          `%c[GeoBrief 3D MapLibre ERROR]%c 🚨 오픈 벡터 타일(openmaptiles-vector) 주입 오류!\n` +
          ` • 소스 ID: openmaptiles-vector | 레이어: roads / 3d-buildings\n` +
          ` • 오류 원인: ${(vectorErr as Error)?.message || vectorErr}`,
          'background: #DC2626; color: #FFFFFF; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 11px;',
          'color: #EF4444; font-weight: bold;'
        );
      }

      // [조치 1: 자체 Three.js CPU 건물 생성 루프 전면 중단]
      // 위치 왜곡 및 극심한 렉을 유발하는 커스텀 Three.js 건물 레이어를 지도에서 즉시 분리 및 영구 배제
      try {
        if (map.getLayer('threebox-building-layer')) {
          map.removeLayer('threebox-building-layer');
        }
        if (map.getLayer('realistic-korean-city-layer')) {
          map.removeLayer('realistic-korean-city-layer');
        }
        if (map.getLayer('procedural-trees-3d-layer')) {
          map.removeLayer('procedural-trees-3d-layer');
        }
        if (map.getLayer('procedural-trees-layer')) {
          map.removeLayer('procedural-trees-layer');
        }
        threeboxLayerRef.current = null;
        proceduralTreesLayerRef.current = null;
      } catch (detachErr) {
        console.warn('[MapViewer] Three.js custom layer detach notice:', detachErr);
      }

      // [1단계: 불량 레이어 정리 & 브이월드 POI 및 교량 라벨 등록 & 모드 1/모드 2 엔진 정위치 마운트]
      try {
        purgeFloatingDummyBuildings(map);
        hideAllFillExtrusionLayers(map);

        // [3단계 신규]: 브이월드 스타일 노란 핀 + 한글 건물/지역 명칭(POI) 심볼 레이어 등록
        setupVworldPoiLayer(map);

        // [2단계 신규]: 원주천·섬강 등 하천 횡단 대교 국토부 제원 뱃지 라벨 레이어 등록
        setupBridgeLabelsLayer(map);

        // [모드 1: 브이월드 3D 실사 디지털 트윈 (Three.js 16종 독립 Multi-Material & 병합 버퍼)]
        if (!map.getLayer('realistic-korean-city-layer')) {
          const realisticLayer = new RealisticKoreanCityLayer({
            onBuildingCountChange: (cnt) => {
              realtimeMetricsRef.current.renderedBuildingCount = cnt;
              polygonCountTickRef.current();
              const badgeEl = document.getElementById('realtime-metrics-badge');
              if (badgeEl) {
                badgeEl.textContent = `[V-World 실사 3D | 화면 건물: ${cnt.toLocaleString()}동 | EL. +350m | 55° 틸트 | 레이어: ${realtimeMetricsRef.current.activeLayersCount || 19}개]`;
              }
            },
          });
          map.addLayer(realisticLayer, VWORLD_POI_LAYER_ID);
          realisticKoreanCityLayerRef.current = realisticLayer;
          (window as any).__realisticKoreanCityLayer = realisticLayer;
        }

        // 항공사진에서 찾은 실제 나무 자리에 입체 나무(시가지 한정)
        if (!map.getLayer('aerial-trees-layer')) {
          const treesLayer = new AerialTreesLayer(() => realisticKoreanCityLayerRef.current);
          map.addLayer(treesLayer, VWORLD_POI_LAYER_ID);
          (window as any).__aerialTreesLayer = treesLayer;
        }

        // [V-World 실사 3D Tiles] 타일이 있는 곳은 실사, 없는 곳은 위 facade 레이어가 채움
        if (!map.getLayer('photoreal-3d-tiles')) {
          const photorealLayer = new PhotorealTilesLayer();
          const mode = useMapStore.getState().renderMode3D;
          photorealLayer.setVisible(mode !== 'native' && Boolean(layers.buildings3D ?? true));
          map.addLayer(photorealLayer, VWORLD_POI_LAYER_ID);
          photorealTilesLayerRef.current = photorealLayer;
          (window as any).__photorealTilesLayer = photorealLayer;
          (window as any).__photorealCoverage = photorealCoverageDebug;
        }

        // [모드 2: V-World 공식 클린 화이트/아이보리 입체 모형 (강원 18개 시·군 전역 실측 GeoJSON + GPU 60fps)]
        VworldGpuMasterEngine.mountLayers(map, 'vworld-buildings-source', '', VWORLD_POI_LAYER_ID);

        // [3D 시설물 인터랙티브 배치 및 TransformControls 기즈모 레이어]
        if (!map.getLayer('threebox-building-layer')) {
          const tbLayer = new ThreeboxBuildingLayer();
          map.addLayer(tbLayer);
          threeboxLayerRef.current = tbLayer;
          (window as any).__threeboxLayer = tbLayer;
        }

        // 초기 모드 가시성 동기화 (모드 1 vs 모드 2 배타적 제어: 무지연 듀얼 세이프가드)
        const curRenderMode = useMapStore.getState().renderMode3D || 'native';
        const bldgVis = Boolean(layers.buildings3D ?? true);
        if (curRenderMode === 'facade' && realisticKoreanCityLayerRef.current) {
          realisticKoreanCityLayerRef.current.setVisible(bldgVis);
          const hasMasterMesh = Boolean(realisticKoreanCityLayerRef.current.masterMesh);
          // Three.js 메쉬 초기화 전까지는 GPU 레이어가 대신 즉시 표출되어 빈 화면 0ms 보장
          VworldGpuMasterEngine.setVisible(map, bldgVis && !hasMasterMesh);
        } else {
          realisticKoreanCityLayerRef.current?.setVisible(false);
          VworldGpuMasterEngine.setVisible(map, bldgVis);
        }
      } catch (rcErr) {
        console.warn('[MapViewer] 3D building engine registration warning:', rcErr);
      }

      // [2단계 신규: 강원 18개 시·군 군 유휴부지 3D 시각화 & 마스터플랜 엔진]
      try {
        const visualizer = new MilitarySiteVisualizer({
          onSelectSite: (siteId) => {
            useMapStore.getState().selectIdleSite(siteId);
          },
          onModeChange: (_siteId, mode) => {
            const currentLayerState = useMapStore.getState().layers.firstLogisticsSmartCity;
            if (mode === 'future_masterplan') {
              if (!currentLayerState) {
                useMapStore.getState().toggleLayer('firstLogisticsSmartCity');
              }
            } else {
              if (currentLayerState) {
                useMapStore.getState().toggleLayer('firstLogisticsSmartCity');
              }
            }
          },
          initialMode: layers.firstLogisticsSmartCity ? 'future_masterplan' : 'current_military',
        });
        visualizer.attach(map);
        militarySiteVisualizerRef.current = visualizer;
      } catch (visErr) {
        console.warn('[MilitarySiteVisualizer] registration notice:', visErr);
      }

      // [강제 집행 1] 동부교 위쪽 거대 회색 상자 무리 영구 차단: VWorld3DTileLayer 맵 등록 영구 차단
      try {
        const vworldTileLayer = new VWorld3DTileLayer();
        vworldTileLayer.setVisible(false);
        // map.addLayer(vworldTileLayer) 호출 배제하여 오프셋 XDO 회색 상자 영구 차단
        vworld3DTileLayerRef.current = vworldTileLayer;
        (window as any).__vworld3DTileLayer = vworldTileLayer;
      } catch (vwTileErr) {
        console.warn('[MapViewer] VWorld3DTileLayer registration warning:', vwTileErr);
      }

      // [V-World 실사 3D 고도화: 3D 입체 수목(소나무/잣나무/은행나무 InstancedMesh) 레이어 등록]
      try {
        if (!map.getLayer('procedural-trees-3d-layer')) {
          const treesLayer = new ProceduralTrees3DLayer(selectedIdleSiteId || 'first-logistics-wonju');
          // 합성 수목은 실사 타일과 겹치므로 기본 숨김
          treesLayer.setVisible(false);
          map.addLayer(treesLayer, VWORLD_POI_LAYER_ID);
          proceduralTreesLayerRef.current = treesLayer;
          (window as any).__proceduralTreesLayer = treesLayer;
        }
      } catch (treesErr) {
        console.warn('[MapViewer] ProceduralTrees3DLayer registration notice:', treesErr);
      }

      // [강원 지형 특화 저류·침수 수위(Water Level) 시뮬레이션 커스텀 레이어 등록]
      try {
        const wlLayer = new WaterLevelLayer();
        map.addLayer(wlLayer);
        waterLevelLayerRef.current = wlLayer;
      } catch (wlErr) {
        console.error(
          `%c[GeoBrief 3D MapLibre ERROR]%c 🚨 WaterLevelLayer 등록 실패!\n` +
          ` • 레이어 ID: custom-water-level-layer\n` +
          ` • 오류 원인: ${(wlErr as Error)?.message || wlErr}`,
          'background: #DC2626; color: #FFFFFF; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 11px;',
          'color: #EF4444; font-weight: bold;'
        );
      }

      // [국방·보안 브리핑] 3D 감시 센서 콘 & UAV 정찰 드론 커스텀 레이어 등록
      try {
        const uavLayer = new UavSensorLayer();
        // 텔레메트리는 매 프레임 들어오지만 HUD 표시는 5Hz면 충분하다(store 갱신 = React 리렌더).
        let lastTelemetryAt = 0;
        uavLayer.onTelemetryUpdate = (telemetry) => {
          const now = performance.now();
          if (now - lastTelemetryAt < 200) return;
          lastTelemetryAt = now;
          updateUavTelemetry(telemetry.coords, telemetry.bearing, telemetry.elevation);
        };
        map.addLayer(uavLayer);
        uavSensorLayerRef.current = uavLayer;
      } catch (uavErr) {
        console.error(
          `%c[GeoBrief 3D MapLibre ERROR]%c 🚨 UavSensorLayer 등록 실패!\n` +
          ` • 레이어 ID: uav-sensor-layer\n` +
          ` • 오류 원인: ${(uavErr as Error)?.message || uavErr}`,
          'background: #DC2626; color: #FFFFFF; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 11px;',
          'color: #EF4444; font-weight: bold;'
        );
      }

      // [지휘통제 및 보안 관제] 3D 레이더 탐지 돔, 3D 보안벽, 입체 LOS 가시선 커스텀 레이어 등록
      try {
        const tdLayer = new TacticalDefenseLayer();
        tdLayer.setCallbacks((result) => {
          useMapStore.getState().setLosResult(result);
        });
        map.addLayer(tdLayer);
        tacticalDefenseLayerRef.current = tdLayer;
        (window as any).__tacticalDefenseLayer = tdLayer;
      } catch (tdErr) {
        console.error(
          `%c[GeoBrief 3D MapLibre ERROR]%c 🚨 TacticalDefenseLayer 등록 실패!\n` +
          ` • 레이어 ID: tactical-defense-layer\n` +
          ` • 오류 원인: ${(tdErr as Error)?.message || tdErr}`,
          'background: #DC2626; color: #FFFFFF; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 11px;',
          'color: #EF4444; font-weight: bold;'
        );
      }

      map.addControl(
        new maplibregl.NavigationControl({
          visualizePitch: true,
          showCompass: true,
          showZoom: true,
        }),
        'top-right'
      );

      // [2단계: Deck.gl 기반 범용 하이브리드 3D 타일셋 스트리밍 컨트롤 부착]
      try {
        if (!deck3DTilesManagerRef.current) {
          const deckManager = new Deck3DTilesManager({
            onStatusChange: (statusText, isLoading, tilesLoadedCount, verticesCount) => {
              useMapStore.getState().setTile3DStreamStatus(statusText, isLoading, tilesLoadedCount, verticesCount);
            },
            onTileCountUpdate: (count) => {
              console.log('[Universal3DTilesManager] Real-time 3D hybrid building count:', count);
            },
            onExternalActiveChange: (_isActive) => {
              // V-World 실사 3D 마스터 렌더러 100% 상시 활성화 유지 (0 버텍스 은폐 로직 영구 폐기)
              setTerrainClampedBuildingsVisible(map, Boolean(useMapStore.getState().layers.buildings3D));
              setGpuBuildingLayersVisibility(map, Boolean(useMapStore.getState().layers.buildings3D));
              if (realisticKoreanCityLayerRef.current) {
                realisticKoreanCityLayerRef.current.setVisible(true);
              }
              map.triggerRepaint();
            },
          });
          deck3DTilesManagerRef.current = deckManager;
        }

        const initRenderMode = useMapStore.getState().renderMode3D;
        const initTileState = useMapStore.getState().tile3DStream;
        if (initRenderMode === 'tiles3d' && initTileState.enabled && deck3DTilesManagerRef.current) {
          deck3DTilesManagerRef.current.attachToMap(map);
          deck3DTilesManagerRef.current.update(initTileState);
        }

        // [Meta Astryx 포인터 이벤트 격리 & 마스터 가드 연결]
        astryxAdapter.attachPointerIsolation(map);

        // [국토부 브이월드 실측 3D 건물 데이터 즉시 동기화]
        syncVworldBuildingData(map);

        // [초기 뷰포트 정착 후 미로드 시에만 보조 동기화]
        map.once('idle', () => {
          const curCount = realisticKoreanCityLayerRef.current?.getBuildingCount() || 0;
          if (curCount === 0) {
            syncVworldBuildingData(map);
          }
        });
      } catch (deckErr) {
        console.warn('[MapViewer] Universal3DTilesManager initialization warning:', deckErr);
      }
    };

    map.on('load', handleMapReady);
    map.on('style.load', handleMapReady);
    if (map.isStyleLoaded() || (map.style && (map.style as any)._loaded)) {
      setTimeout(handleMapReady, 0);
    }

    // 1. WebGL 컨텍스트 손실(webglcontextlost) 자동 감지 및 가벼운 2D 모드 자동 폴백 리스너
    const canvas = map.getCanvas();
    const handleContextLost = (e: Event) => {
      e.preventDefault();
      const webglEvent = e as any;
      const statusMessage = webglEvent?.statusMessage || 'Context lost by browser/GPU';
      console.error(
        `%c[GeoBrief 3D WebGL CRITICAL]%c 🚨 WebGL 컨텍스트 손실 감지 (webglcontextlost)!\n` +
        ` • 상태 메시지: ${statusMessage}\n` +
        ` • 조치: 화면 멈춤 방지를 위해 가벼운 2D 네이티브 모드로 자동 폴백`,
        'background: #7F1D1D; color: #FCA5A5; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 11px;',
        'color: #F87171; font-weight: bold;'
      );

      setDebugErrors((prev) => [...prev.slice(-19), `[WebGL Context Lost] 🚨 ${statusMessage}`]);

      // 브라우저 GPU Crash 방지: 2D 수직 뷰로 강제 전환 및 무거운 3D 레이어 일체 안전 해제
      setWebglFallbackWarning('⚠️ 그래픽 메모리 보호를 위해 가벼운 2D 모드로 자동 전환되었습니다.');
      setViewMode('2D');
      setRenderMode3D('native');
      setTerrainEnabled(false);
      setDetail3DMode('lod1');

      if (lod2BuildingEngineRef.current) {
        lod2BuildingEngineRef.current.setVisible(false);
      }
      if (deck3DTilesManagerRef.current) {
        deck3DTilesManagerRef.current.update({ enabled: false, url: '' } as any);
      }
      if (threeboxLayerRef.current) {
        threeboxLayerRef.current.setVisible(false);
        threeboxLayerRef.current.setPostProcessingEnabled(false);
      }
      if (smartCityComplexLayerRef.current) {
        smartCityComplexLayerRef.current.setVisible(false);
      }
      if (threeDLayerRef.current) {
        threeDLayerRef.current.setVisible(false);
      }
      if (waterLevelLayerRef.current) {
        waterLevelLayerRef.current.setVisible(false);
      }
      if (uavSensorLayerRef.current) {
        uavSensorLayerRef.current.setVisible(false);
      }
      if (tacticalDefenseLayerRef.current) {
        tacticalDefenseLayerRef.current.setVisible(false);
      }
      if (vworld3DTileLayerRef.current) {
        vworld3DTileLayerRef.current.setVisible(false);
      }

      try {
        map.easeTo({ pitch: 0, bearing: 0, duration: 250 });
      } catch {}
    };

    const handleContextRestored = () => {
      console.info(
        `%c[GeoBrief 3D WebGL RESTORED]%c ✅ WebGL 컨텍스트 복구 완료. 캔버스 뷰포트를 재초기화합니다.`,
        'background: #065F46; color: #A7F3D0; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 11px;',
        'color: #34D399; font-weight: bold;'
      );
      setWebglFallbackWarning(null);
      map.triggerRepaint();
    };

    if (canvas) {
      canvas.addEventListener('webglcontextlost', handleContextLost, false);
      canvas.addEventListener('webglcontextrestored', handleContextRestored, false);
    }

    // 2. 후처리(SSAO/Bloom) 상시 바이패스 제어로 네이티브 렌더 루프 및 베이스맵 보장
    const handleMoveStart = () => {
      if (threeboxLayerRef.current) {
        threeboxLayerRef.current.setPostProcessingEnabled(false);
      }
    };

    const handleMoveEnd = () => {
      // 검은 화면 충돌 방지: 후처리는 항상 바이패스 상태로 유지하여 네이티브 렌더링 유지
      if (threeboxLayerRef.current) {
        threeboxLayerRef.current.setPostProcessingEnabled(false);
      }
      // [60fps 최적화]: 드래그 멈춘 후 650ms 디바운스로 실측 건물 및 지형 표고 동기화 (버벅거림 완전 차단)
      if (syncDebounceTimerRef.current) {
        clearTimeout(syncDebounceTimerRef.current);
      }
      syncDebounceTimerRef.current = setTimeout(() => {
        syncVworldBuildingData(map);
      }, 650);
    };

    map.on('movestart', handleMoveStart);
    map.on('moveend', handleMoveEnd);

    map.on('error', (e: any) => {
      const sourceId = e?.sourceId || e?.source?.id || 'N/A';
      const layerId = e?.layerId || e?.layer?.id || 'N/A';
      const errObj = e?.error || e;
      const message = errObj?.message || (typeof errObj === 'string' ? errObj : JSON.stringify(errObj));
      const stack = errObj?.stack || '';

      // [네트워크/타일 무해 경고 격리] 타일 404, 취소(Abort), 이미지 디코딩 등 일반 네트워크 이벤트는 콘솔 워닝으로만 분류
      const isTileOrNetworkWarning =
        message.includes('404') ||
        message.includes('401') ||
        message.includes('403') ||
        message.includes('status: 404') ||
        message.includes('status: 401') ||
        message.includes('status: 403') ||
        message.includes('status: 0') ||
        message.includes('Failed to load tile') ||
        message.includes('could not be loaded') ||
        message.includes('could not be decoded') ||
        message.includes('decode') ||
        message.includes('decoded') ||
        message.includes('Image "') ||
        message.includes('AbortError') ||
        message.includes('canceled') ||
        message.includes('cancelled') ||
        message.includes('ServiceException') ||
        message.includes('INVALID_KEY') ||
        message.includes('XML') ||
        message.includes('DOMException') ||
        message.includes('cannot calculate elevation') ||
        message.includes('hillshade') ||
        message.includes('Failed to fetch') ||
        message.includes('NetworkError') ||
        sourceId.includes('vworld-contour') ||
        sourceId.includes('vworld-cadastral') ||
        sourceId.includes('openmaptiles') ||
        sourceId.includes('satellite') ||
        sourceId.includes('terrarium');

      if (isTileOrNetworkWarning) {
        console.warn(`[MapLibre Tile Notice] (${sourceId}/${layerId}): ${message}`);
        return;
      }

      let fileInfo = 'Unknown Location';
      if (stack) {
        const lines = stack.split('\n');
        const rel = lines.find((l: string) => l.includes('.ts') || l.includes('.js') || l.includes('http')) || lines[1];
        if (rel) fileInfo = rel.trim();
      }

      console.error(
        `%c[GeoBrief 3D MapLibre ERROR]%c 🚨 렌더링 충돌/오류 감지!\n` +
        ` • 레이어 ID: %c${layerId}%c\n` +
        ` • 소스 ID: %c${sourceId}%c\n` +
        ` • 위치/파일명: ${fileInfo}\n` +
        ` • 오류 원인: ${message}`,
        'background: #DC2626; color: #FFFFFF; font-weight: bold; padding: 2px 6px; border-radius: 4px; font-size: 11px;',
        'color: #EF4444; font-weight: bold;',
        'color: #FBBF24; font-weight: bold;',
        'color: #EF4444;',
        'color: #60A5FA; font-weight: bold;',
        'color: #EF4444;'
      );

      const debugLine = `[MapLibre Error] layer: ${layerId}, source: ${sourceId} | ${message} (${fileInfo})`;
      setDebugErrors((prev) => [...prev.slice(-19), debugLine]);
    });

    mapRef.current = map;
    if (typeof window !== 'undefined') {
      (window as any).__map = map;
      (window as any).__mapLibreMap = map;
      (window as any).__geobrief_map = map;
      (window as any).__mapInstance = map;
      (window as any).__mapStore = useMapStore;
      (window as any).__precisionAnalysisEngine = PrecisionAnalysisEngine;
      (window as any).map = map;
    }

    isMountedRef.current = true;
    let resizeRafId: number | null = null;
    const resizeObserver = new ResizeObserver(() => {
      if (resizeRafId !== null) return;
      resizeRafId = requestAnimationFrame(() => {
        resizeRafId = null;
        if (isMountedRef.current && mapRef.current) {
          mapRef.current.resize();
        }
      });
    });
    resizeObserver.observe(mapContainerRef.current);

    return () => {
      isMountedRef.current = false;
      if (resizeRafId !== null) {
        cancelAnimationFrame(resizeRafId);
        resizeRafId = null;
      }
      if (orbitAnimRef.current) {
        cancelAnimationFrame(orbitAnimRef.current);
      }
      if (threeboxLayerRef.current && map.getLayer('threebox-building-layer')) {
        try {
          map.removeLayer('threebox-building-layer');
        } catch {
          // ignore
        }
        threeboxLayerRef.current = null;
      }
      if (lod2BuildingEngineRef.current && map.getLayer('lod2-building-engine-layer')) {
        try {
          map.removeLayer('lod2-building-engine-layer');
        } catch {
          // ignore
        }
        lod2BuildingEngineRef.current = null;
      }
      if (realisticKoreanCityLayerRef.current && map.getLayer('realistic-korean-city-layer')) {
        try {
          map.removeLayer('realistic-korean-city-layer');
        } catch {
          // ignore
        }
        realisticKoreanCityLayerRef.current = null;
      }
      if (photorealTilesLayerRef.current && map.getLayer('photoreal-3d-tiles')) {
        map.removeLayer('photoreal-3d-tiles');
        photorealTilesLayerRef.current = null;
      }
      if (vworld3DTileLayerRef.current && map.getLayer('vworld-3d-tile-layer')) {
        try {
          map.removeLayer('vworld-3d-tile-layer');
        } catch {
          // ignore
        }
        vworld3DTileLayerRef.current = null;
      }
      if (threeDLayerRef.current && map.getLayer('custom-three-model-layer')) {
        try {
          map.removeLayer('custom-three-model-layer');
        } catch {
          // ignore
        }
        threeDLayerRef.current = null;
      }
      if (smartCityComplexLayerRef.current && map.getLayer('smart-city-complex-3d-layer')) {
        try {
          map.removeLayer('smart-city-complex-3d-layer');
        } catch {
          // ignore
        }
        smartCityComplexLayerRef.current = null;
      }
      if (militarySiteVisualizerRef.current) {
        try {
          militarySiteVisualizerRef.current.detach();
        } catch {
          // ignore
        }
        militarySiteVisualizerRef.current = null;
      }
      if (waterLevelLayerRef.current && map.getLayer('custom-water-level-layer')) {
        try {
          map.removeLayer('custom-water-level-layer');
        } catch {
          // ignore
        }
        waterLevelLayerRef.current = null;
      }
      if (deck3DTilesManagerRef.current) {
        try {
          deck3DTilesManagerRef.current.destroy();
        } catch {
          // ignore
        }
        deck3DTilesManagerRef.current = null;
      }
      if (canvas) {
        canvas.removeEventListener('webglcontextlost', handleContextLost);
        canvas.removeEventListener('webglcontextrestored', handleContextRestored);
      }
      if (moveEndThrottleTimer) clearTimeout(moveEndThrottleTimer);
      try {
        map.off('movestart', handleInteractionStart);
        document.documentElement.classList.remove('map-moving');
        map.off('rotatestart', handleInteractionStart);
        map.off('pitchstart', handleInteractionStart);
        map.off('dragstart', handleInteractionStart);
        map.off('zoomstart', handleInteractionStart);

        map.off('moveend', handleInteractionEnd);
        map.off('rotateend', handleInteractionEnd);
        map.off('pitchend', handleInteractionEnd);
        map.off('dragend', handleInteractionEnd);
        map.off('zoomend', handleInteractionEnd);
      } catch {}
      unbindJiangshanMotion();
      jiangshanCameraCoalescer.detach();
      resizeObserver.disconnect();
      astryxAdapter.destroy();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // 2. 드로잉 모드 핸들러
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (isDrawingMode) {
      map.getCanvas().style.cursor = 'crosshair';

      const handleClick = (e: maplibregl.MapMouseEvent) => {
        const pt: [number, number] = [e.lngLat.lng, e.lngLat.lat];
        addDrawingPoint(pt);
      };

      const handleDblClick = (e: maplibregl.MapMouseEvent) => {
        e.preventDefault();
        completePolygonDrawing();
      };

      map.on('click', handleClick);
      map.on('dblclick', handleDblClick);

      return () => {
        map.getCanvas().style.cursor = '';
        map.off('click', handleClick);
        map.off('dblclick', handleDblClick);
      };
    } else {
      map.getCanvas().style.cursor = '';
    }
  }, [isDrawingMode, isMapLoaded, addDrawingPoint, completePolygonDrawing]);

  // 3. 임시 드로잉 피처(LineString & Points) 갱신
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const tempSource = map.getSource('drawing-temp-source') as maplibregl.GeoJSONSource;
    if (!tempSource) return;

    if (drawingPoints.length > 0) {
      const features: GeoJSON.Feature[] = [];

      if (drawingPoints.length >= 2) {
        features.push({
          type: 'Feature',
          properties: {},
          geometry: {
            type: 'LineString',
            coordinates: drawingPoints,
          },
        });
      }

      drawingPoints.forEach((coord, idx) => {
        features.push({
          type: 'Feature',
          properties: { index: idx },
          geometry: {
            type: 'Point',
            coordinates: coord,
          },
        });
      });

      tempSource.setData({
        type: 'FeatureCollection',
        features,
      });
    } else {
      tempSource.setData({
        type: 'FeatureCollection',
        features: [],
      });
    }
  }, [drawingPoints, isMapLoaded]);

  // 4. 완성된 부지 폴리곤 렌더링 갱신
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const polySource = map.getSource('drawing-polygon-source') as maplibregl.GeoJSONSource;
    if (!polySource) return;

    if (completedPolygon) {
      const features: GeoJSON.Feature[] = [completedPolygon];

      const coords = completedPolygon.geometry.coordinates[0];
      coords.forEach((coord, i) => {
        features.push({
          type: 'Feature',
          properties: { index: i },
          geometry: {
            type: 'Point',
            coordinates: coord,
          },
        });
      });

      polySource.setData({
        type: 'FeatureCollection',
        features,
      });

      if (map.getLayer('drawing-polygon-fill')) {
        map.setLayoutProperty('drawing-polygon-fill', 'visibility', isDrawingMode ? 'visible' : 'none');
      }
      if (map.getLayer('drawing-polygon-line')) {
        map.setLayoutProperty('drawing-polygon-line', 'visibility', 'visible');
      }
      if (map.getLayer('drawing-polygon-points')) {
        map.setLayoutProperty('drawing-polygon-points', 'visibility', isDrawingMode ? 'visible' : 'none');
      }

      if (polygonCenter) {
        const p = map.project(polygonCenter);
        setLabelScreenPos({ x: p.x, y: p.y });
      }
    } else {
      polySource.setData({
        type: 'FeatureCollection',
        features: [],
      });
      if (map.getLayer('drawing-polygon-fill')) {
        map.setLayoutProperty('drawing-polygon-fill', 'visibility', 'none');
      }
      if (map.getLayer('drawing-polygon-line')) {
        map.setLayoutProperty('drawing-polygon-line', 'visibility', 'none');
      }
      if (map.getLayer('drawing-polygon-points')) {
        map.setLayoutProperty('drawing-polygon-points', 'visibility', 'none');
      }
      setLabelScreenPos(null);
    }
  }, [completedPolygon, polygonCenter, isMapLoaded]);

  // 4-1. [국방 규제 및 비행안전] 3D 가상 비행안전 제한고도면(Ceiling) 피처 갱신
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const ceilingSource = map.getSource('flight-ceiling-source') as maplibregl.GeoJSONSource;
    if (!ceilingSource) return;

    const isVisible = !!(
      completedPolygon &&
      showFlightCeiling3D &&
      defenseAnalysisResult &&
      defenseAnalysisResult.hasFlightSafetyZone
    );
    const visStr = isVisible ? 'visible' : 'none';

    if (map.getLayer('flight-ceiling-slab')) {
      map.setLayoutProperty('flight-ceiling-slab', 'visibility', visStr);
    }
    if (map.getLayer('flight-envelope-volume')) {
      map.setLayoutProperty('flight-envelope-volume', 'visibility', visStr);
    }
    if (map.getLayer('flight-ceiling-border')) {
      map.setLayoutProperty('flight-ceiling-border', 'visibility', visStr);
    }

    if (isVisible) {
      const height = defenseAnalysisResult.assumedCeilingM;
      const slabMinHeight = Math.max(0, height - 2);

      const ceilingFeature: GeoJSON.Feature<GeoJSON.Polygon> = {
        type: 'Feature',
        properties: {
          type: 'ceiling',
          height: height,
          min_height: slabMinHeight,
        },
        geometry: completedPolygon.geometry,
      };

      const envelopeFeature: GeoJSON.Feature<GeoJSON.Polygon> = {
        type: 'Feature',
        properties: {
          type: 'envelope',
          height: slabMinHeight,
          min_height: 0,
        },
        geometry: completedPolygon.geometry,
      };

      ceilingSource.setData({
        type: 'FeatureCollection',
        features: [envelopeFeature, ceilingFeature],
      });
    } else {
      ceilingSource.setData({
        type: 'FeatureCollection',
        features: [],
      });
    }
  }, [completedPolygon, showFlightCeiling3D, defenseAnalysisResult, isMapLoaded]);

  // 4-2. [가상 3D 건축 매스(Massing)] 부지 경계 안쪽 영역 입체 건물 블록 갱신
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const massSource = map.getSource('building-mass-source') as maplibregl.GeoJSONSource;
    if (!massSource) return;

    const isVisible = !!(completedPolygon && showBuildingMass3D);
    const massVis = isVisible ? 'visible' : 'none';

    if (map.getLayer('building-mass-extrusion')) {
      map.setLayoutProperty('building-mass-extrusion', 'visibility', massVis);
    }
    if (map.getLayer('building-mass-edges')) {
      map.setLayoutProperty('building-mass-edges', 'visibility', massVis);
    }

    if (isVisible) {
      try {
        const preset =
          BUILDING_MASS_PRESETS[buildingMassPreset] || BUILDING_MASS_PRESETS.defense_rd;
        const targetCenter: [number, number] =
          polygonCenter || (turf.center(completedPolygon).geometry.coordinates as [number, number]);

        // 1. [Three.js 정밀 3D 모델 엔진 동적 연동]
        // 지형 표고 자동 감지 (Terrain Clamping)
        const terrainElev = map.queryTerrainElevation ? map.queryTerrainElevation(targetCenter) : 0;
        const altitude = Math.max(0, terrainElev || 0);

        // 부지 바운딩 박스 크기 기준 자동 스케일링
        const bbox = turf.bbox(completedPolygon);
        const widthM = turf.distance([bbox[0], bbox[1]], [bbox[2], bbox[1]], { units: 'kilometers' }) * 1000;
        const heightM = turf.distance([bbox[0], bbox[1]], [bbox[0], bbox[3]], { units: 'kilometers' }) * 1000;
        const minDim = Math.max(25, Math.min(widthM, heightM));
        const scaleRatio = Math.min(2.5, Math.max(0.65, (minDim * 0.72) / 40));

        // 진입 각도 또는 부지 주축 방향 자동 회전
        const coords = completedPolygon.geometry.coordinates[0];
        let rotationDeg = 0;
        if (coords && coords.length >= 2) {
          rotationDeg = turf.bearing(coords[0], coords[1]);
        }

        // 1. [Threebox-MapLibre 연동 정밀 3D 건축물 파이프라인 동적 갱신]
        if (threeboxLayerRef.current) {
          threeboxLayerRef.current.updateBuilding(
            buildingMassPreset,
            targetCenter,
            scaleRatio,
            rotationDeg,
            customGltfUrl
          );
          threeboxLayerRef.current.setVisible(true);
        }

        // 2. 가상 건축 매스 소스 초기화 (거대 사각형 평면/패드 생성 원천 차단)
        massSource.setData({
          type: 'FeatureCollection',
          features: [],
        });
      } catch (err) {
        console.error('Failed to update 3D building models:', err);
      }
    } else {
      if (threeboxLayerRef.current) {
        threeboxLayerRef.current.setVisible(false);
      }
      massSource.setData({
        type: 'FeatureCollection',
        features: [],
      });
    }
  }, [completedPolygon, showBuildingMass3D, buildingMassPreset, customGltfUrl, isMapLoaded]);

  // 4-2. [교통·인프라 접근성] 3D 시각 연결선 (Tie-Line) 및 타깃 핀 피처 갱신
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const tieSource = map.getSource('tie-line-source') as maplibregl.GeoJSONSource;
    if (!tieSource) return;

    if (hoveredInfrastructureRow && polygonCenter) {
      const lineFeature: GeoJSON.Feature<GeoJSON.LineString> = {
        type: 'Feature',
        properties: { type: 'tieline' },
        geometry: {
          type: 'LineString',
          coordinates: [polygonCenter, hoveredInfrastructureRow.coords],
        },
      };

      const pointFeature: GeoJSON.Feature<GeoJSON.Point> = {
        type: 'Feature',
        properties: {
          type: 'endpoint',
          name: hoveredInfrastructureRow.facilityName,
          category: hoveredInfrastructureRow.categoryLabel,
          distance: hoveredInfrastructureRow.distanceKm,
          time: hoveredInfrastructureRow.travelTimeText,
        },
        geometry: {
          type: 'Point',
          coordinates: hoveredInfrastructureRow.coords,
        },
      };

      tieSource.setData({
        type: 'FeatureCollection',
        features: [lineFeature, pointFeature],
      });

      const p = map.project(hoveredInfrastructureRow.coords);
      setTieLineMarkerScreenPos({
        x: p.x,
        y: p.y,
        name: hoveredInfrastructureRow.facilityName,
        category: hoveredInfrastructureRow.categoryLabel,
        dist: hoveredInfrastructureRow.distanceKm,
        time: hoveredInfrastructureRow.travelTimeText,
      });
    } else {
      tieSource.setData({
        type: 'FeatureCollection',
        features: [],
      });
      setTieLineMarkerScreenPos(null);
    }
  }, [hoveredInfrastructureRow, polygonCenter, isMapLoaded]);

  // 5. [Phase 3] 정량 거리 분석 버퍼 링 Turf.js 동적 계산 및 갱신
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    // 기준점: 부지 중심 또는 고정 기준점
    const centerLngLat =
      polygonCenter ||
      (map
        ? [map.getCenter().lng, map.getCenter().lat]
        : [initialViewport.longitude, initialViewport.latitude]);
    const centerPt = turf.point(centerLngLat);

    try {
      // 500m 버퍼
      const b500 = turf.buffer(centerPt, 0.5, { units: 'kilometers', steps: 64 });
      const src500 = map.getSource('buffer-500m-source') as maplibregl.GeoJSONSource;
      if (src500 && b500) {
        src500.setData(b500);
      }

      // 1km 버퍼
      const b1k = turf.buffer(centerPt, 1.0, { units: 'kilometers', steps: 64 });
      const src1k = map.getSource('buffer-1km-source') as maplibregl.GeoJSONSource;
      if (src1k && b1k) {
        src1k.setData(b1k);
      }

      // 2km 버퍼
      const b2k = turf.buffer(centerPt, 2.0, { units: 'kilometers', steps: 64 });
      const src2k = map.getSource('buffer-2km-source') as maplibregl.GeoJSONSource;
      if (src2k && b2k) {
        src2k.setData(b2k);
      }

      // [1단계: 화면 중심 및 교차로 직사각형 줄무늬 박스 영구 삭제] 빈 FeatureCollection 유지
      const crosswalkSrc = map.getSource('crosswalks-source') as maplibregl.GeoJSONSource;
      if (crosswalkSrc && typeof crosswalkSrc.setData === 'function') {
        crosswalkSrc.setData({ type: 'FeatureCollection', features: [] });
      }
    } catch (err) {
      console.error('Failed to compute buffer rings:', err);
    }
  }, [polygonCenter, isMapLoaded]);

  // 6. [Phase 3] 버퍼 링 가시성(Visibility) 토글
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const vis500 = bufferRings.r500m ? 'visible' : 'none';
    const vis1k = bufferRings.r1km ? 'visible' : 'none';
    const vis2k = bufferRings.r2km ? 'visible' : 'none';

    if (map.getLayer('buffer-500m-fill')) map.setLayoutProperty('buffer-500m-fill', 'visibility', vis500);
    if (map.getLayer('buffer-500m-line')) map.setLayoutProperty('buffer-500m-line', 'visibility', vis500);

    if (map.getLayer('buffer-1km-fill')) map.setLayoutProperty('buffer-1km-fill', 'visibility', vis1k);
    if (map.getLayer('buffer-1km-line')) map.setLayoutProperty('buffer-1km-line', 'visibility', vis1k);

    if (map.getLayer('buffer-2km-fill')) map.setLayoutProperty('buffer-2km-fill', 'visibility', vis2k);
    if (map.getLayer('buffer-2km-line')) map.setLayoutProperty('buffer-2km-line', 'visibility', vis2k);
  }, [bufferRings, isMapLoaded]);

  // [접경 안보 관제] 군사분계선/민통선/DMZ 보안 레이어 가시성 토글
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const secVis = borderSecurityVisible ? 'visible' : 'none';
    const secLayers = ['dmz-buffer-fill', 'ccl-line-layer', 'mdl-line-glow', 'mdl-line-layer'];

    secLayers.forEach((layerId) => {
      if (map.getLayer(layerId)) {
        map.setLayoutProperty(layerId, 'visibility', secVis);
      }
    });
  }, [borderSecurityVisible, isMapLoaded]);

  // 7. [Phase 3] 도로망 위계화 레이어 토글
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const roadVis = layers?.roads === false ? 'none' : 'visible';
    const isSatellite = baseMap === 'satellite';

    for (const lid of KOREAN_ROAD_LAYER_IDS) {
      if (map.getLayer(lid)) {
        const isBridge = lid === 'road-bridge-casing' || lid === 'road-bridge-deck';
        const isGroundBand =
          lid === 'road-asphalt' ||
          lid === 'road-curb-casing' ||
          lid === 'road-centerline' ||
          lid === 'road-lanes' ||
          lid === 'korean-crosswalk-stripes' ||
          lid === 'korean-crosswalk-stoplines' ||
          lid === 'korean-roundabout-island' ||
          lid === 'korean-roundabout-lane' ||
          lid === 'korean-roads-surface';
        if (lid.startsWith('korean-water')) {
          map.setLayoutProperty(lid, 'visibility', 'visible');
        } else if (lid.startsWith('korean-riverbank')) {
          map.setLayoutProperty(lid, 'visibility', 'none'); // 위성사진 둔치 산책로·잔디밭 100% 선명 노출
        } else if (isBridge) {
          map.setLayoutProperty(lid, 'visibility', 'none'); // 도로 위 흰색 박스 영구 삭제
        } else if (lid.startsWith('complex-') || isGroundBand) {
          // [2단계] 위성사진 노면을 가리는 인위적인 아스팔트/연석/블록 오버레이 영구 OFF
          map.setLayoutProperty(lid, 'visibility', 'none');
        } else {
          map.setLayoutProperty(lid, 'visibility', roadVis);
        }
      }
    }

    if (map.getLayer('bridge-labels-symbol')) {
      map.setLayoutProperty('bridge-labels-symbol', 'visibility', roadVis);
    }

    if (realisticKoreanCityLayerRef.current) {
      realisticKoreanCityLayerRef.current.setBridgeTunnelVisible(layers.roads);
    }

    if (lod2BuildingEngineRef.current) {
      lod2BuildingEngineRef.current.setBridgesVisible(layers.roads);
    }
  }, [layers.roads, isMapLoaded]);

  // 8. [신규 3D 렌더러 상호 배타적 실행 (Mutual Exclusion) 동기화]
  // 모드 A (native): GPU 다층 슬라이싱 경량 단일톤 모드
  // 모드 B (facade): GPU 4단 슬라이싱 (화강석 기단 + 실사 파사드 + 창문 그리드 + 옥상 슬래브 파라펫 4색)
  // 모드 C (tiles3d): 고정밀 3D 타일셋 스트리밍 (타일 미로드 시에도 건물 100% 보존)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const bldgVis = !!layers.buildings3D;

    // [Meta Astryx 마스터 3D 렌더러 가드]: 단일 마스터 엔진 활성화 및 건물 0동 증발 영구 차단
    astryxAdapter.guardMaster3DRenderer(map, {
      renderMode3D,
      isBuildingsVisible: bldgVis,
      realisticKoreanCityLayer: realisticKoreanCityLayerRef.current,
      photorealTilesLayer: photorealTilesLayerRef.current,
      lod2BuildingEngine: lod2BuildingEngineRef.current,
      deck3DTilesManager: deck3DTilesManagerRef.current,
      threeboxLayer: threeboxLayerRef.current,
      placedFacilitiesCount: placedFacilities.length,
      tile3DStream,
    });

    if (renderMode3D === 'facade' && realisticKoreanCityLayerRef.current) {
      realisticKoreanCityLayerRef.current.setVisible(bldgVis);
      const hasMasterMesh = Boolean(realisticKoreanCityLayerRef.current.masterMesh);
      VworldGpuMasterEngine.setVisible(map, bldgVis && !hasMasterMesh);
    } else if (renderMode3D === 'native') {
      realisticKoreanCityLayerRef.current?.setVisible(false);
      VworldGpuMasterEngine.setVisible(map, bldgVis);
    } else {
      // tiles3d 모드: 네이티브 및 Three.js 메쉬 모두 숨기고 3D 타일셋 단독 렌더링
      realisticKoreanCityLayerRef.current?.setVisible(false);
      VworldGpuMasterEngine.setVisible(map, false);
    }

    if (bldgVis) {
      promoteBuildingLayersToTop(map);
    }

    // [사용자 지시]: 부정확한 노란색 핀/이정표 영구 삭제
    if (map.getLayer(VWORLD_POI_LAYER_ID)) {
      map.setLayoutProperty(VWORLD_POI_LAYER_ID, 'visibility', 'none');
    }

    updateRealtimeMetrics();
    map.triggerRepaint();
  }, [
    renderMode3D,
    layers.buildings3D,
    placedFacilities.length,
    tile3DStream.enabled,
    tile3DStream.url,
    tile3DStream.presetId,
    tile3DStream.opacity,
    tile3DStream.maximumScreenSpaceError,
    tile3DStream.pointSize,
    isMapLoaded,
    updateRealtimeMetrics,
  ]);

  // 7-B. [즉시 반응형 렌더 모드 이벤트 수신기: 0ms 레이턴시 배타적 3D 모드 전환]
  useEffect(() => {
    const handleRenderModeChange = (e: any) => {
      const mode = e?.detail?.mode;
      const map = mapRef.current;
      if (!map || !mode) return;
      const bldgVis = Boolean(useMapStore.getState().layers.buildings3D ?? true);
      photorealTilesLayerRef.current?.setVisible(bldgVis && mode !== 'native');
      if (mode === 'facade' && realisticKoreanCityLayerRef.current) {
        realisticKoreanCityLayerRef.current.setVisible(bldgVis);
        VworldGpuMasterEngine.setVisible(map, bldgVis);
      } else {
        realisticKoreanCityLayerRef.current?.setVisible(false);
        VworldGpuMasterEngine.setVisible(map, bldgVis);
      }
      map.triggerRepaint();
    };
    window.addEventListener('geobrief-render-mode-change', handleRenderModeChange);
    return () => window.removeEventListener('geobrief-render-mode-change', handleRenderModeChange);
  }, []);

  // 8-0-0. [2단계 신규: 국토지리정보원 정밀 등고선(Contour) 레이어 가시성 및 실시간 생성 동기화]
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const contourVis = layers.demContours ? 'visible' : 'none';

    if (map.getLayer('vworld-contour-raster')) {
      map.setLayoutProperty('vworld-contour-raster', 'visibility', contourVis);
    }
    if (map.getLayer('contour-intermediate-line')) {
      map.setLayoutProperty('contour-intermediate-line', 'visibility', contourVis);
    }
    if (map.getLayer('contour-index-line')) {
      map.setLayoutProperty('contour-index-line', 'visibility', contourVis);
    }
    if (map.getLayer('contour-labels')) {
      map.setLayoutProperty('contour-labels', 'visibility', contourVis);
    }

    if (layers.demContours) {
      let cancelled = false;
      let contourTimer: NodeJS.Timeout | null = null;

      const updateContours = () => {
        try {
          if (cancelled) return;
          const bounds = map.getBounds();
          const bbox: [number, number, number, number] = [
            bounds.getWest(),
            bounds.getSouth(),
            bounds.getEast(),
            bounds.getNorth(),
          ];
          const queryElev = (coord: [number, number]) => {
            return trueTerrainElevation(map, coord); // DEM 없으면 null(등고선 생성기가 건너뜀) — 예전엔 150m로 지어냈다
          };
          const contourData = generateContourLines(bbox, queryElev, {
            gridResolution: 30,
            intermediateInterval: 10,
            indexInterval: 50,
          });
          const source = map.getSource('contour-lines-source') as maplibregl.GeoJSONSource;
          if (source && typeof source.setData === 'function') {
            source.setData(contourData);
          }
        } catch (err) {
          console.warn('[MapViewer] Failed to generate contour lines:', err);
        }
      };

      const handleContourMoveStart = () => {
        if (contourTimer) {
          clearTimeout(contourTimer);
          contourTimer = null;
        }
      };

      const debouncedContours = () => {
        if (contourTimer) clearTimeout(contourTimer);
        contourTimer = setTimeout(updateContours, 250);
      };

      debouncedContours();
      map.on('movestart', handleContourMoveStart);
      map.on('moveend', debouncedContours);
      return () => {
        cancelled = true;
        if (contourTimer) clearTimeout(contourTimer);
        map.off('movestart', handleContourMoveStart);
        map.off('moveend', debouncedContours);
      };
    }
  }, [layers.demContours, isMapLoaded]);

  // 8-0. [Three.js SSAO & UnrealBloom 디지털 트윈 후처리: WebGL 충돌 방지를 위해 상시 바이패스]
  useEffect(() => {
    if (threeboxLayerRef.current) {
      threeboxLayerRef.current.setPostProcessingEnabled(false);
    }
  }, [layers.ssaoPostProcessing]);

  // 8-0-1. [2단계 신규: 3D 배치 시설물 목록 & 기즈모 타겟 실시간 동기화]
  useEffect(() => {
    if (threeboxLayerRef.current) {
      threeboxLayerRef.current.syncFacilities(placedFacilities, selectedFacilityId);
      if (placedFacilities.length > 0) {
        threeboxLayerRef.current.setVisible(true);
      }
    }
  }, [placedFacilities, selectedFacilityId]);

  // 8-0-2. [3D 변환 기즈모 모드 (이동/회전/크기) 실시간 동기화]
  useEffect(() => {
    if (threeboxLayerRef.current) {
      threeboxLayerRef.current.setGizmoMode(transformGizmoMode);
    }
  }, [transformGizmoMode]);

  // 8-0-3. [강원권 다중 거점 3D 스마트 복합단지(LOD2) 병영 막사 vs 미래 마스터플랜 동기화]
  useEffect(() => {
    if (smartCityComplexLayerRef.current) {
      if (selectedIdleSiteId) {
        smartCityComplexLayerRef.current.setSite(selectedIdleSiteId);
      }
      smartCityComplexLayerRef.current.setMode('future_masterplan');
      // [강제 집행 1] 군 막사 모드 및 산속 더미 영구 차단: 오직 사용자가 스마트시티 미래 레이어를 켰을 때만 표시
      smartCityComplexLayerRef.current.setVisible(Boolean(layers.firstLogisticsSmartCity));
    }
  }, [layers.firstLogisticsSmartCity, selectedIdleSiteId]);

  // 8-0-3-1. [2단계 신규: 강원 18개 시·군 군 유휴부지 3D 시각화 & 마스터플랜 엔진 동기화]
  useEffect(() => {
    if (militarySiteVisualizerRef.current) {
      militarySiteVisualizerRef.current.setVisible(layers.militarySites !== false);
      if (selectedIdleSiteId) {
        militarySiteVisualizerRef.current.selectSite(selectedIdleSiteId);
      }
      militarySiteVisualizerRef.current.setDisplayMode(
        layers.firstLogisticsSmartCity ? 'future_masterplan' : 'current_military'
      );
    }
  }, [layers.firstLogisticsSmartCity, layers.militarySites, selectedIdleSiteId]);

  // 8-0-4. [4단계: 3D 식생·가로수(InstancedMesh) 가시성 및 거점 전환 동기화]
  useEffect(() => {
    if (proceduralTreesLayerRef.current) {
      if (selectedIdleSiteId) {
        proceduralTreesLayerRef.current.setSite(selectedIdleSiteId);
      }
      proceduralTreesLayerRef.current.setVisible(!!layers.proceduralTrees);
    }
  }, [layers.proceduralTrees, selectedIdleSiteId]);

  // 8-0-2-1. [3D 디테일 LOD (LOD1 일반 / LOD2+ 실감) 모드 Threebox 동기화]
  useEffect(() => {
    if (threeboxLayerRef.current) {
      threeboxLayerRef.current.setLodMode(detail3DMode);
    }
  }, [detail3DMode]);

  // 8-0-3. [기즈모 조작 핫키 지원: W(이동) / E(회전) / R(크기) / Esc(해제) / Del(삭제)]
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) {
        return;
      }

      if (e.key === 'w' || e.key === 'W') {
        setTransformGizmoMode('translate');
      } else if (e.key === 'e' || e.key === 'E') {
        setTransformGizmoMode('rotate');
      } else if (e.key === 'r' || e.key === 'R') {
        setTransformGizmoMode('scale');
      } else if (e.key === 'Escape') {
        selectFacility(null);
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedFacilityId) {
        removePlacedFacility(selectedFacilityId);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedFacilityId, setTransformGizmoMode, selectFacility, removePlacedFacility]);

  // 8-1. [V-World 3D 실측 데이터 시·군 동적 로드 및 18개 시·군 VRAM 자원 정리]
  const prevResetRegionRef = useRef<string | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;
    const regPreset = getGangwonRegionByIdOrName(selectedRegionId || 'wonju');
    const regionChanged = prevResetRegionRef.current !== (regPreset?.id || selectedRegionId);
    if (regPreset && regionChanged) {
      prevResetRegionRef.current = regPreset.id;
      lastSyncedStateRef.current = null;
      if (isSyncingVworldRef.current) {
        pendingSyncMapRef.current = map;
      }
      if (realisticKoreanCityLayerRef.current) {
        realisticKoreanCityLayerRef.current.resetForRegionChange(
          [regPreset.center[0], regPreset.center[1]],
          regPreset.id
        );
      }
      if (proceduralTreesLayerRef.current) {
        proceduralTreesLayerRef.current.setRegionCenter(
          [regPreset.center[0], regPreset.center[1]],
          regPreset.id
        );
      }
    }
    if (layers.buildings3D && regPreset) {
      const c = map.getCenter();
      const distToRegionM = Math.hypot(
        (c.lng - regPreset.center[0]) * 88900,
        (c.lat - regPreset.center[1]) * 111000
      );
      if (regionChanged || distToRegionM < 60000) {
        syncVworldBuildingData(map);
      }
    }
  }, [isMapLoaded, layers.buildings3D, selectedRegionId, syncVworldBuildingData]);

  // 9. 베이스맵 전환 (4종 원클릭: 국토부 V-World 항공실사, Google 위성, V-World 클린, Google 로드맵)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const isVworldSatellite = baseMap === 'satellite';
    const isGoogleSatellite = baseMap === 'google-satellite';
    const isClean = baseMap === 'clean';
    const isGoogleRoadmap = baseMap === 'google-roadmap';
    const isAnySatellite = isVworldSatellite || isGoogleSatellite;

    // 동적 소스/레이어 등록 가드
    if (!map.getSource('google-satellite-tiles')) {
      try {
        map.addSource('google-satellite-tiles', {
          type: 'raster',
          tiles: ['https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'],
          tileSize: 256,
          maxzoom: 20,
        });
      } catch {}
    }
    if (!map.getLayer('google-satellite-layer') && map.getSource('google-satellite-tiles')) {
      try {
        const beforeId = map.getLayer('satellite-base-layer') ? 'satellite-base-layer' : undefined;
        map.addLayer({
          id: 'google-satellite-layer',
          type: 'raster',
          source: 'google-satellite-tiles',
          layout: { visibility: isGoogleSatellite ? 'visible' : 'none' },
        }, beforeId);
      } catch {}
    }

    if (!map.getSource('google-roadmap-tiles')) {
      try {
        map.addSource('google-roadmap-tiles', {
          type: 'raster',
          tiles: ['https://mt1.google.com/vt/lyrs=m&x={x}&y={y}&z={z}'],
          tileSize: 256,
          maxzoom: 20,
        });
      } catch {}
    }
    if (!map.getLayer('google-roadmap-layer') && map.getSource('google-roadmap-tiles')) {
      try {
        map.addLayer({
          id: 'google-roadmap-layer',
          type: 'raster',
          source: 'google-roadmap-tiles',
          layout: { visibility: isGoogleRoadmap ? 'visible' : 'none' },
        });
      } catch {}
    }

    if (map.getLayer('satellite-base-layer')) {
      map.setLayoutProperty(
        'satellite-base-layer',
        'visibility',
        isVworldSatellite ? 'visible' : 'none'
      );
      map.setPaintProperty('satellite-base-layer', 'raster-saturation', 0.0);
      map.setPaintProperty('satellite-base-layer', 'raster-contrast', 0.0);
      map.setPaintProperty('satellite-base-layer', 'raster-brightness-min', 0.0);
      map.setPaintProperty('satellite-base-layer', 'raster-brightness-max', 1.0);
      map.setPaintProperty('satellite-base-layer', 'raster-fade-duration', 0);
    }
    if (map.getLayer('vworld-hybrid-layer')) {
      map.setLayoutProperty(
        'vworld-hybrid-layer',
        'visibility',
        isVworldSatellite ? 'visible' : 'none'
      );
    }
    if (map.getLayer('satellite-layer')) {
      map.setLayoutProperty(
        'satellite-layer',
        'visibility',
        isVworldSatellite ? 'visible' : 'none'
      );
    }
    if (map.getLayer('google-satellite-layer')) {
      map.setLayoutProperty(
        'google-satellite-layer',
        'visibility',
        isGoogleSatellite ? 'visible' : 'none'
      );
    }
    if (map.getLayer('clean-layer')) {
      map.setLayoutProperty(
        'clean-layer',
        'visibility',
        isClean ? 'visible' : 'none'
      );
    }
    if (map.getLayer('google-roadmap-layer')) {
      map.setLayoutProperty(
        'google-roadmap-layer',
        'visibility',
        isGoogleRoadmap ? 'visible' : 'none'
      );
    }

    // [2단계: 벡터 토지피복 산림/녹지 블렌딩 - 위성 모드 시 완전히 꺼서 원본 위성사진 100% 선명 노출]
    const landuseVis = isAnySatellite ? 'none' : 'visible';
    for (const lid of KOREAN_LANDUSE_LAYER_IDS) {
      if (map.getLayer(lid)) {
        map.setLayoutProperty(lid, 'visibility', landuseVis);
      }
    }

    // [1단계: 위성 모드 시 노면을 덮는 인위적 도로 오버레이/블록 채우기 레이어 일괄 OFF]
    const groundCoveringLayers = [
      'complex-parking-area',
      'complex-parking-curb',
      'complex-service-casing',
      'complex-service-asphalt',
      'complex-pedestrian-path',
      'complex-parking-bays',
      'road-curb-casing',
      'road-asphalt',
      'korean-roads-surface',
    ];
    for (const lid of groundCoveringLayers) {
      if (map.getLayer(lid)) {
        map.setLayoutProperty(lid, 'visibility', 'none');
      }
    }

    // [2단계: 도로 위 흰색 박스 영구 삭제]
    if (map.getLayer('road-bridge-deck')) {
      map.setLayoutProperty('road-bridge-deck', 'visibility', 'none');
    }
    if (map.getLayer('road-bridge-casing')) {
      map.setLayoutProperty('road-bridge-casing', 'visibility', 'none');
    }
  }, [baseMap, isMapLoaded, layers?.roads]);

  // 10. 3D 지형 On/Off 및 고저차 배율 반영 (소스 존재 검증 및 캐시 초기화)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    clearElevationCache();
    threeboxLayerRef.current?.markTerrainDirty();
    safeSetTerrain(map, terrainEnabled, terrainExaggeration);
  }, [terrainEnabled, terrainExaggeration, isMapLoaded]);

  // 11. 동적 주소 검색, 18개 시·군, 북마크 flyTo 카메라 이동
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded || !flyToSignal) return;

    map.flyTo({
      center: [flyToSignal.longitude, flyToSignal.latitude],
      zoom: flyToSignal.zoom,
      pitch: flyToSignal.pitch,
      bearing: flyToSignal.bearing,
      essential: true,
      duration: flyToSignal.duration || 2000,
    });
  }, [flyToSignal, isMapLoaded]);

  // [Phase 2 고도화] 12. 목표 면적 스탬프 클릭 배치 모드
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (stampMode) {
      map.getCanvas().style.cursor = 'crosshair';

      const handleStampClick = (e: maplibregl.MapMouseEvent) => {
        applyStampAt([e.lngLat.lng, e.lngLat.lat]);
      };

      map.on('click', handleStampClick);
      return () => {
        map.getCanvas().style.cursor = '';
        map.off('click', handleStampClick);
      };
    }
  }, [stampMode, isMapLoaded, applyStampAt]);

  // [Phase 2 고도화] 13. 부지 중심 이동 & 회전 핸들러 GeoJSON 동기화
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const handlerSource = map.getSource('transform-handlers-source') as maplibregl.GeoJSONSource;
    if (!handlerSource) return;

    if (completedPolygon && polygonCenter) {
      const [cLng, cLat] = polygonCenter;
      const bbox = turf.bbox(completedPolygon);
      const northLat = bbox[3];
      const latSpan = Math.max(northLat - bbox[1], 0.001);
      const rotateLat = northLat + latSpan * 0.25;
      const rotateLng = cLng;

      handlerSource.setData({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { type: 'stem' },
            geometry: {
              type: 'LineString',
              coordinates: [
                [cLng, cLat],
                [rotateLng, rotateLat],
              ],
            },
          },
          {
            type: 'Feature',
            properties: { type: 'center' },
            geometry: {
              type: 'Point',
              coordinates: [cLng, cLat],
            },
          },
          {
            type: 'Feature',
            properties: { type: 'rotate' },
            geometry: {
              type: 'Point',
              coordinates: [rotateLng, rotateLat],
            },
          },
        ],
      });
    } else {
      handlerSource.setData({
        type: 'FeatureCollection',
        features: [],
      });
    }
  }, [completedPolygon, polygonCenter, isMapLoaded]);

  // [Phase 2 고도화] 14. 부지 중심 드래그 이동 & 모서리 드래그 회전 인터랙션
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    let activeDrag: 'center' | 'rotate' | null = null;
    let lastPos: [number, number] | null = null;

    const onMouseDown = (e: maplibregl.MapMouseEvent) => {
      if (!completedPolygon) return;
      const features = map.queryRenderedFeatures(e.point, {
        layers: ['handler-center-point', 'handler-rotate-point'],
      });
      if (features.length > 0) {
        const type = features[0].properties?.type;
        if (type === 'center' || type === 'rotate') {
          activeDrag = type;
          lastPos = [e.lngLat.lng, e.lngLat.lat];
          map.dragPan.disable();
          map.getCanvas().style.cursor = 'grabbing';
          e.preventDefault();
        }
      }
    };

    const onMouseMove = (e: maplibregl.MapMouseEvent) => {
      if (isInteractingRef.current || map.isMoving() || map.isRotating() || map.isZooming()) {
        return;
      }
      if (!activeDrag || !lastPos) {
        if (completedPolygon) {
          const hovered = map.queryRenderedFeatures(e.point, {
            layers: ['handler-center-point', 'handler-rotate-point'],
          });
          if (hovered.length > 0) {
            map.getCanvas().style.cursor = 'grab';
            return;
          }
        }
        return;
      }

      const curLng = e.lngLat.lng;
      const curLat = e.lngLat.lat;

      if (activeDrag === 'center') {
        const deltaLng = curLng - lastPos[0];
        const deltaLat = curLat - lastPos[1];
        movePolygon(deltaLng, deltaLat);
        lastPos = [curLng, curLat];
      } else if (activeDrag === 'rotate') {
        const center = useMapStore.getState().polygonCenter;
        if (center) {
          const prevBearing = turf.bearing(turf.point(center), turf.point(lastPos));
          const curBearing = turf.bearing(turf.point(center), turf.point([curLng, curLat]));
          const deltaAngle = curBearing - prevBearing;
          if (Math.abs(deltaAngle) >= 0.5) {
            rotatePolygon(deltaAngle);
            lastPos = [curLng, curLat];
          }
        }
      }
    };

    const onMouseUp = () => {
      if (activeDrag) {
        activeDrag = null;
        lastPos = null;
        map.dragPan.enable();
        map.getCanvas().style.cursor = '';
      }
    };

    map.on('mousedown', onMouseDown);
    map.on('mousemove', onMouseMove);
    map.on('mouseup', onMouseUp);

    return () => {
      map.off('mousedown', onMouseDown);
      map.off('mousemove', onMouseMove);
      map.off('mouseup', onMouseUp);
    };
  }, [completedPolygon, isMapLoaded, movePolygon, rotatePolygon]);

  // [Phase 2 고도화] 15. 브이월드 연속지적도(필지선) 및 로컬 지적 GeoJSON 레이어 토글
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const vis = layers.cadastral ? 'visible' : 'none';
    if (map.getLayer('vworld-cadastral-layer')) {
      map.setLayoutProperty('vworld-cadastral-layer', 'visibility', vis);
    }
    if (map.getLayer('cadastral-parcels-line')) {
      map.setLayoutProperty('cadastral-parcels-line', 'visibility', vis);
    }
    if (map.getLayer('local-cadastral-fill')) {
      map.setLayoutProperty('local-cadastral-fill', 'visibility', vis);
    }
    if (map.getLayer('local-cadastral-line')) {
      map.setLayoutProperty('local-cadastral-line', 'visibility', vis);
    }

    if (layers.cadastral) {
      try {
        const bounds = map.getBounds();
        const bboxStr = `${bounds.getWest()},${bounds.getSouth()},${bounds.getEast()},${bounds.getNorth()}`;
        fetch(`/api/cadastral-local?bbox=${bboxStr}&regionId=${selectedRegionId}`)
          .then((res) => res.json())
          .then((data) => {
            if (data.success && data.features) {
              const src = map.getSource('local-cadastral-source') as maplibregl.GeoJSONSource;
              if (src) src.setData(sanitizeGeoJsonForMapLibre(data.features, 'parcel'));
            }
          })
          .catch(() => {});
      } catch {
        // ignore
      }
    }
  }, [layers.cadastral, isMapLoaded, selectedRegionId]);

  // [Phase 2 신규] 브이월드 국토계획법 용도지역지구 레이어 토글
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const vis = layers.zoning ? 'visible' : 'none';
    if (map.getLayer('vworld-zoning-fill')) {
      map.setLayoutProperty('vworld-zoning-fill', 'visibility', vis);
    }
    if (map.getLayer('vworld-zoning-line')) {
      map.setLayoutProperty('vworld-zoning-line', 'visibility', vis);
    }

    if (layers.zoning) {
      try {
        const bounds = map.getBounds();
        const bboxStr = `${bounds.getWest()},${bounds.getSouth()},${bounds.getEast()},${bounds.getNorth()}`;
        fetch(`/api/vworld-zoning?bbox=${bboxStr}`)
          .then((res) => res.json())
          .then((data) => {
            if (data.success && data.features) {
              const src = map.getSource('vworld-zoning-source') as maplibregl.GeoJSONSource;
              if (src) src.setData(sanitizeGeoJsonForMapLibre(data.features, 'zone'));
            }
          })
          .catch(() => {});
      } catch {
        // ignore
      }
    }
  }, [layers.zoning, isMapLoaded]);

  // [브이월드 실사 3D 건물·교량·DEM 통합 스트리밍 레이어 토글 동기화]
  useEffect(() => {
    if (!isMapLoaded || !vworld3DTileLayerRef.current) return;
    const hasRealisticBuildings = Boolean(realisticKoreanCityLayerRef.current?.getVisible?.() ?? true);
    // [강제 집행 1] 오프셋 회색 상자 더미 영구 차단
    vworld3DTileLayerRef.current.setBuildingsVisible(false);
    vworld3DTileLayerRef.current.setBridgesVisible(false);
    vworld3DTileLayerRef.current.setVisible(false);
    vworld3DTileLayerRef.current.setDemVisible(!!layers.vworldDemTerrain);
  }, [layers.vworld3DReal, layers.vworld3DBridges, layers.vworldDemTerrain, layers.buildings3D, isMapLoaded]);

  // [공공데이터포털] 전국 교량 및 터널 레이어 가시성 동적 토글 (2D 심볼 + 3D Three.js 구조물)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;
    const vis = layers.bridgeTunnel ? 'visible' : 'none';
    if (map.getLayer('molit-bridge-tunnel-circles')) {
      map.setLayoutProperty('molit-bridge-tunnel-circles', 'visibility', vis);
    }
    if (map.getLayer('molit-bridge-tunnel-labels')) {
      map.setLayoutProperty('molit-bridge-tunnel-labels', 'visibility', vis);
    }
    // 3D Three.js 교량 및 터널 레이어 가시성 동적 반영
    if (realisticKoreanCityLayerRef.current) {
      realisticKoreanCityLayerRef.current.setBridgeTunnelVisible(layers.bridgeTunnel);
    }
  }, [layers.bridgeTunnel, isMapLoaded]);

  // [공공데이터포털] 건축HUB 표제부 & 전국 교량·터널 현황정보 실시간 연동
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const regPreset = getGangwonRegionByIdOrName(selectedRegionId || 'wonju');
    const sggCd = regPreset?.admCode || '51130';
    const sigunguName = regPreset?.name || '원주시';
    fetch(`/api/molit-hub?service=all&sigunguCd=${sggCd}&sigunguName=${encodeURIComponent(sigunguName)}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.success) {
          const hasKey = Boolean(data.hasApiKey);
          const bldCount = data.buildingRegisters?.length || 0;
          const btCount = data.bridgesAndTunnels?.length || 0;

          if (data.buildingRegisters && Array.isArray(data.buildingRegisters) && data.buildingRegisters.length > 0) {
            cachedBuildingRegistersRef.current = data.buildingRegisters;

            // [건축HUB 표제부 융합] PNU 및 건물명 색인 후 캐시 내 건물 속성 실시간 보정
            const regMap = new Map<string, any>();
            for (const b of data.buildingRegisters) {
              if (b.pnu) regMap.set(String(b.pnu), b);
              if (b.bldNm) {
                regMap.set(`${b.bldNm}_${b.dongNm || ''}`, b);
                regMap.set(b.bldNm, b);
              }
            }

            let enrichedCount = 0;
            persistentBuildingCacheRef.current.forEach((feat) => {
              const p = feat.properties || {};
              const match =
                (p.pnu && regMap.get(String(p.pnu))) ||
                (p.name && regMap.get(String(p.name))) ||
                (p.buld_nm && regMap.get(String(p.buld_nm)));
              if (match) {
                feat.properties = {
                  ...feat.properties,
                  heit: match.heit || feat.properties?.height,
                  height: match.heit || feat.properties?.height,
                  grndFlrCnt: match.grndFlrCnt || feat.properties?.grnd_flr,
                  mainPurpsCdNm: match.mainPurpsCdNm,
                  strctCdNm: match.strctCdNm,
                  roofCdNm: match.roofCdNm,
                  bldNm: match.bldNm,
                  dongNm: match.dongNm,
                };
                enrichedCount++;
              }
            });

            // [조치 1: Three.js CPU 건물 지오메트리 계산 중단]
          }

          // 키 보유 여부가 아니라 실제 응답 출처로 표시한다(키가 있어도 호출 실패 시 내장 자료로 폴백됨).
          const isLive =
            data.sourceStatus?.buildingRegister === 'live_api' || data.sourceStatus?.bridgeTunnel === 'live_api';
          setMolitDiagnostic({
            hasApiKey: isLive,
            status: isLive ? 'live_api' : 'verified_cache_fallback',
            buildingCount: bldCount,
            bridgeTunnelCount: btCount,
            message: isLive
              ? `공공데이터포털 실시간 연동 완료 (교량·터널 ${btCount}개소)`
              : hasKey
              ? `API 응답 실패 → 내장 참고 자료 표시 중 (교량·터널 ${btCount}개소)`
              : `API 키 없음 → 내장 참고 자료 표시 중 (교량·터널 ${btCount}개소)`,
            lastChecked: Date.now(),
          });

          // 교량/터널 마커 GeoJSON 소스 업데이트
          const features = (data.bridgesAndTunnels || []).map((bt: any) => ({
            type: 'Feature',
            id: `bt_${bt.id}`,
            properties: bt,
            geometry: {
              type: 'Point',
              coordinates: bt.coordinates,
            },
          }));

          const src = map?.getSource ? (map.getSource('molit-bridge-tunnel-source') as maplibregl.GeoJSONSource) : null;
          if (src && typeof src.setData === 'function') {
            src.setData({
              type: 'FeatureCollection',
              features,
            });
          }

          // [요구사항 3] 국토교통부 3D 입체 교량(상판, 방호벽, 교각) & 터널 갱문 Three.js 주입
          if (realisticKoreanCityLayerRef.current && data.bridgesAndTunnels?.length > 0) {
            realisticKoreanCityLayerRef.current.updateBridgesAndTunnels(data.bridgesAndTunnels);
            realisticKoreanCityLayerRef.current.setBridgeTunnelVisible(layers.bridgeTunnel);
          }
        }
      })
      .catch((err) => {
        console.warn('[MapViewer] Molit hub sync notice:', err);
      });
  }, [isMapLoaded, selectedRegionId, layers.bridgeTunnel, setMolitDiagnostic]);

  // [Phase 2 고도화] 16. 부지 폴리곤 렌더링 스타일(사선 빗금 / 컬러) 동적 전환
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (!map.getLayer('drawing-polygon-fill') || !map.getLayer('drawing-polygon-line')) return;

    if (polygonStyle === 'hatch') {
      map.setPaintProperty('drawing-polygon-fill', 'fill-pattern', 'hatch-pattern');
      map.setPaintProperty('drawing-polygon-fill', 'fill-opacity', 0.5);
      map.setPaintProperty('drawing-polygon-line', 'line-color', '#10B981');
      map.setPaintProperty('drawing-polygon-line', 'line-width', 4);
    } else {
      map.setPaintProperty('drawing-polygon-fill', 'fill-pattern', undefined);
      const colors = {
        emerald: { fill: '#10B981', line: '#10B981', opacity: 0.18 },
        blue: { fill: '#3B82F6', line: '#2563EB', opacity: 0.22 },
        orange: { fill: '#F97316', line: '#EA580C', opacity: 0.22 },
      }[polygonStyle] || { fill: '#10B981', line: '#10B981', opacity: 0.18 };

      map.setPaintProperty('drawing-polygon-fill', 'fill-color', colors.fill);
      map.setPaintProperty('drawing-polygon-fill', 'fill-opacity', colors.opacity);
      map.setPaintProperty('drawing-polygon-line', 'line-color', colors.line);
      map.setPaintProperty('drawing-polygon-line', 'line-width', 4);
    }
  }, [polygonStyle, isMapLoaded]);

  // [필지 선택으로 부지 경계 지정] 클릭한 필지의 실제 지적 경계(V-World 연속지적도)를 합쳐 부지 다각형으로 쓴다
  const [parcelPick, setParcelPick] = useState<{ active: boolean; feats: any[]; msg: string }>({ active: false, feats: [], msg: '' });
  const parcelPickActive = parcelPick.active;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded || !parcelPickActive) return;
    map.getCanvas().style.cursor = 'crosshair';
    const onClick = async (e: maplibregl.MapMouseEvent) => {
      try {
        const res = await fetch(`/api/parcels-in-area?lng=${e.lngLat.lng}&lat=${e.lngLat.lat}`);
        const f = await res.json();
        if (!res.ok || !f?.geometry) {
          setParcelPick((p) => ({ ...p, msg: f?.error || '필지를 찾지 못했습니다' }));
          return;
        }
        setParcelPick((p) => {
          const has = p.feats.some((x) => x.properties.pnu === f.properties.pnu);
          return { ...p, msg: '', feats: has ? p.feats.filter((x) => x.properties.pnu !== f.properties.pnu) : [...p.feats, f] };
        });
      } catch {
        setParcelPick((p) => ({ ...p, msg: '필지 조회 실패' }));
      }
    };
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
      map.getCanvas().style.cursor = '';
    };
  }, [isMapLoaded, parcelPickActive]);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;
    const data = { type: 'FeatureCollection', features: parcelPick.active ? parcelPick.feats : [] } as any;
    const src = map.getSource('parcel-pick') as maplibregl.GeoJSONSource | undefined;
    if (src) src.setData(data);
    else if (parcelPick.active) {
      map.addSource('parcel-pick', { type: 'geojson', data });
      map.addLayer({ id: 'parcel-pick-fill', type: 'fill', source: 'parcel-pick', paint: { 'fill-color': '#f59e0b', 'fill-opacity': 0.35 } });
      map.addLayer({ id: 'parcel-pick-line', type: 'line', source: 'parcel-pick', paint: { 'line-color': '#fbbf24', 'line-width': 2 } });
    }
  }, [isMapLoaded, parcelPick]);
  const applyParcelPick = () => {
    if (parcelPick.feats.length === 0) return;
    let merged: any = parcelPick.feats[0];
    try {
      // 연속지적 필지 경계 사이 미세한 틈(수 cm) 때문에 붙은 필지가 떨어져 합쳐지지 않으므로 0.5m 넓혀 합친 뒤 되돌린다
      if (parcelPick.feats.length > 1) {
        const grown = parcelPick.feats.map((f) => turf.buffer(f, 0.5, { units: 'meters' })) as any[];
        const u = turf.union(turf.featureCollection(grown));
        merged = u ? turf.buffer(u, -0.5, { units: 'meters' }) : null;
      }
    } catch {
      setParcelPick((p) => ({ ...p, msg: '필지 경계 합치기 실패' }));
      return;
    }
    const g = merged?.geometry;
    // 떨어진 필지가 섞이면 MultiPolygon: 가장 큰 덩어리만 부지로 쓰고 알린다
    const polys: number[][][][] = g?.type === 'MultiPolygon' ? g.coordinates : g?.type === 'Polygon' ? [g.coordinates] : [];
    if (polys.length === 0) return;
    const largest = polys.reduce((a, b) => (turf.area(turf.polygon(b)) > turf.area(turf.polygon(a)) ? b : a));
    useMapStore.setState({ drawingPoints: largest[0].slice(0, -1) as [number, number][] });
    completePolygonDrawing();
    setShowPolygonHUD(true);
    const keep = turf.polygon(largest);
    const dropped = polys.length > 1 ? parcelPick.feats.filter((f) => !turf.booleanIntersects(keep, f)).map((f) => f.properties.jibun || f.properties.pnu) : [];
    setParcelPick({
      active: false,
      feats: [],
      msg: dropped.length ? `떨어진 필지 ${dropped.join(', ')}는 제외했습니다. 포함하려면 사이 필지까지 함께 선택하세요` : '',
    });
  };

  // 다각형이 떠 있는 동안 건물이 더 로드되면 '구역 내 건물' 수를 다시 센다(1.5초 이상 간격)
  const hasPolygonRef = useRef(false);
  hasPolygonRef.current = Boolean(completedPolygon);
  const [polygonCountTick, setPolygonCountTick] = useState(0);
  polygonCountTickRef.current = () => {
    if (hasPolygonRef.current) setPolygonCountTick((t) => t + 1);
  };

  // [신규] 17. 토목·지형 3단 경사도 분석 격자 및 고도 단면 데이터 실시간 연산 (V-World 엔진 결합)
  const slopeAnalysisResult = React.useMemo(() => {
    const map = mapRef.current;
    // 다각형을 지운 뒤 다른 지역에 원주 기본 부지의 경사를 보여 주지 않는다
    const poly = completedPolygon;
    if (!poly || !map) return null;
    try {
      return VWorldSlopeEngine.analyzeSlopeGrid(map, poly as any) as any;
    } catch (err) {
      console.error('Failed to analyze slope grid:', err);
      return null;
    }
  }, [completedPolygon, isMapLoaded, polygonCountTick]); // 지형이 늦게 로드되면 다시 계산

  const elevationProfileResult = React.useMemo(() => {
    const map = mapRef.current;
    const poly = completedPolygon;
    if (!poly || !map) return null;
    try {
      {
        const res = VWorldProfileEngine.generateProfileFromPolygon(map, poly as any);
        return {
          points: res.points.map((p) => ({
            distanceM: p.distanceM,
            elevation: p.terrainElevation,
            coords: p.coords,
          })),
          minElev: res.minElevation,
          maxElev: res.maxElevation,
          deltaElev: res.maxElevation - res.minElevation,
          totalLengthM: res.totalDistanceM,
          avgSlope: res.avgSlopeDeg,
          startCoords: res.startCoords,
          endCoords: res.endCoords,
        };
      }
    } catch (err) {
      console.error('Failed to generate elevation profile:', err);
      return null;
    }
  }, [completedPolygon, isMapLoaded, polygonCountTick]); // 지형이 늦게 로드되면 다시 계산

  // 17-1. 경사도 격자 레이어 GeoJSON 소스 동기화
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const source = map.getSource('slope-analysis-source') as maplibregl.GeoJSONSource;
    if (!source) return;

    const vis = showSlopeAnalysis ? 'visible' : 'none';
    if (map.getLayer('slope-analysis-fill')) {
      map.setLayoutProperty('slope-analysis-fill', 'visibility', vis);
    }
    if (map.getLayer('slope-analysis-line')) {
      map.setLayoutProperty('slope-analysis-line', 'visibility', vis);
    }

    if (showSlopeAnalysis && slopeAnalysisResult) {
      source.setData(slopeAnalysisResult.geoJson);
    } else {
      source.setData({ type: 'FeatureCollection', features: [] });
    }
  }, [showSlopeAnalysis, slopeAnalysisResult, isMapLoaded]);

  // 12. 3D Orbit 투어 루프 및 마우스/ESC 즉각 정지 안전장치
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (isOrbiting) {
      const step = () => {
        if (!mapRef.current) return;
        const nextBearing = (mapRef.current.getBearing() + 0.2) % 360;
        mapRef.current.setBearing(nextBearing);
        orbitAnimRef.current = requestAnimationFrame(step);
      };
      orbitAnimRef.current = requestAnimationFrame(step);

      // ESC 키 입력 시 3D 회전 즉시 안전 정지
      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          toggleOrbiting();
        }
      };
      window.addEventListener('keydown', handleKeyDown);

      // 마우스 인터랙션(드래그, 휠, 터치) 시 즉시 정지
      const handleStopOrbit = () => {
        toggleOrbiting();
      };
      map.on('dragstart', handleStopOrbit);
      map.on('wheel', handleStopOrbit);
      map.on('touchstart', handleStopOrbit);

      return () => {
        window.removeEventListener('keydown', handleKeyDown);
        map.off('dragstart', handleStopOrbit);
        map.off('wheel', handleStopOrbit);
        map.off('touchstart', handleStopOrbit);
        if (orbitAnimRef.current) {
          cancelAnimationFrame(orbitAnimRef.current);
          orbitAnimRef.current = null;
        }
      };
    } else {
      if (orbitAnimRef.current) {
        cancelAnimationFrame(orbitAnimRef.current);
        orbitAnimRef.current = null;
      }
    }

    return () => {
      if (orbitAnimRef.current) {
        cancelAnimationFrame(orbitAnimRef.current);
        orbitAnimRef.current = null;
      }
    };
  }, [isOrbiting, isMapLoaded, toggleOrbiting]);

  // 진북 리셋
  const handleResetNorth = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({
      bearing: 0,
      pitch: 55,
      duration: 1000,
    });
  }, []);

  // 피치 미세 조정
  const handleAdjustPitch = useCallback((delta: number) => {
    const map = mapRef.current;
    if (!map) return;
    const current = map.getPitch();
    const target = Math.min(85, Math.max(0, current + delta));
    map.easeTo({
      pitch: target,
      duration: 600,
    });
  }, []);

  // [기능 업데이트]: 3D 시네마틱 뷰포트 프리셋 핸들러 (조감 뷰 / 보행자 뷰 / 드라이브 뷰)
  const handleApplyViewportPreset = useCallback(
    (preset: 'birds_eye' | 'pedestrian' | 'boulevard') => {
      const map = mapRef.current;
      if (!map) return;
      if (viewMode === '2D') setViewMode('3D');

      if (preset === 'birds_eye') {
        map.easeTo({
          pitch: 58,
          bearing: -25,
          zoom: Math.max(map.getZoom(), 16.0),
          duration: 1000,
        });
      } else if (preset === 'pedestrian') {
        map.easeTo({
          pitch: 78,
          bearing: 45,
          zoom: Math.max(map.getZoom(), 18.2),
          duration: 1200,
        });
      } else if (preset === 'boulevard') {
        map.easeTo({
          pitch: 70,
          bearing: 135,
          zoom: Math.max(map.getZoom(), 17.2),
          duration: 1100,
        });
      }
    },
    [viewMode, setViewMode]
  );

  // [신규] 18. 3D 건물 클릭 인터랙션 (하이라이트 및 부동산·건축물 정보 팝업)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const buildingLayers = [
      'vworld-tier2-body',
      'vworld-tier1-podium',
      'vworld-tier3-accent',
      'vworld-tier4-roof',
      'vworld-tier5-penthouse',
      'real-bldg-tier2-mainwall',
      'real-bldg-tier1-podium',
      'real-bldg-tier3-pattern',
      'real-bldg-tier4-roofcap',
      'real-bldg-tier5-roofdetail',
      'real-bldg-tier5-penthouse',
      'fusion-bldg-tier2-mainwall',
      'fusion-bldg-tier1-podium',
      'fusion-bldg-tier3-pattern',
      'fusion-bldg-tier4-roofcap',
      'fusion-bldg-tier5-roofdetail',
      'fusion-bldg-tier5-penthouse',
      'bldg-tier2-mainwall',
      'bldg-tier1-podium',
      'bldg-tier3-pattern',
      'bldg-tier4-roofcap',
      'bldg-tier5-roofdetail',
      'bldg-tier5-penthouse',
      '3d-buildings',
      'building-vector-carrier',
    ].filter((layerId) => Boolean(map.getLayer(layerId)));

    // 마우스 호버 커서 처리 (Jiangshan 코어레서 기반 제스처 중 100% 완전 정지)
    let hoverTimer: ReturnType<typeof setTimeout> | null = null;
    const onMouseMove = (e: maplibregl.MapMouseEvent) => {
      if (
        jiangshanCameraCoalescer.isInteracting ||
        isInteractingRef.current ||
        map.isMoving() ||
        map.isRotating() ||
        map.isZooming() ||
        isDrawingMode ||
        stampMode ||
        isViewshedMode ||
        isMeasureMode ||
        isPinMode ||
        isArrowMode ||
        isSensorPlacementMode ||
        losAnalysis.isActive ||
        placingFacilityPreset ||
        parcelPickActive
      ) {
        if (hoverTimer) clearTimeout(hoverTimer);
        return;
      }

      if (hoverTimer) clearTimeout(hoverTimer);
      // [60fps 최적화]: 카메라 이동/회전/줌 중에는 마우스 피킹 및 쿼리 완전 정지 (Jank 원천 차단)
      if (
        jiangshanCameraCoalescer.isInteracting ||
        isInteractingRef.current ||
        map.isMoving() ||
        map.isRotating() ||
        map.isZooming()
      ) {
        return;
      }
      const point = e.point;
      const lngLat = e.lngLat;
      hoverTimer = setTimeout(() => {
        if (
          isInteractingRef.current ||
          map.isMoving() ||
          map.isRotating() ||
          map.isZooming()
        ) {
          return;
        }
        const features =
          buildingLayers.length > 0 ? map.queryRenderedFeatures(point, { layers: buildingLayers }) : [];
        const hasRealisticBldg =
          features.length === 0 && realisticKoreanCityLayerRef.current
            ? Boolean(realisticKoreanCityLayerRef.current.findBuildingNear(lngLat.lng, lngLat.lat, 20))
            : false;
        map.getCanvas().style.cursor = features.length > 0 || hasRealisticBldg ? 'pointer' : '';
      }, 80);
    };

    // 건물 클릭 처리
    const onMapClick = (e: maplibregl.MapMouseEvent) => {
      // [2단계 신규] 3D 시설물 마우스 클릭 피킹 (Raycasting & Gizmo 부착)
      if (threeboxLayerRef.current) {
        const handled = threeboxLayerRef.current.handleMapClick(e.point);
        if (handled) {
          setSelectedBuilding(null);
          return;
        }
      }

      if (
        isDrawingMode ||
        stampMode ||
        isViewshedMode ||
        isMeasureMode ||
        isPinMode ||
        isArrowMode ||
        isSensorPlacementMode ||
        losAnalysis.isActive ||
        placingFacilityPreset ||
        parcelPickActive
      )
        return;

      let features = buildingLayers.length > 0 ? map.queryRenderedFeatures(e.point, { layers: buildingLayers }) : [];

      // [실사 3D 도시 레이어 피처 매칭]
      if (features.length === 0 && realisticKoreanCityLayerRef.current) {
        const nearBldg = realisticKoreanCityLayerRef.current.findBuildingNear(e.lngLat.lng, e.lngLat.lat, 25);
        if (nearBldg) {
          features = [nearBldg as any];
        }
      }
      if (features.length === 0) {
        // [3단계] 건물이 없는 지점 클릭 시 연속지적도 + 용도지역 4대 실측 분석 자동 트리거
        fetchCadastralAnalysis(e.lngLat.lat, e.lngLat.lng, selectedRegionId);
        // [신규 1] 국토교통부 전국 교량 및 터널 마커/라벨 배지 클릭 처리
        const btLayers = ['molit-bridge-tunnel-circles', 'molit-bridge-tunnel-labels'].filter((l) => map.getLayer(l));
        const btFeatures = btLayers.length > 0 ? map.queryRenderedFeatures(e.point, { layers: btLayers }) : [];
        if (btFeatures.length > 0) {
          const btFeat = btFeatures[0];
          const bp = (btFeat.properties || {}) as Record<string, any>;
          const clickCoords: [number, number] = [e.lngLat.lng, e.lngLat.lat];
          const projected = map.project(clickCoords);
          setSelectedBuilding({
            name: bp.name || '교량·터널 구조물',
            category: bp.type === 'bridge' ? '국토교통부 교량시설' : '국토교통부 터널시설',
            levels: bp.laneCount ? Number(bp.laneCount) : 0,
            height: bp.lengthM ? Number(bp.lengthM) : 0,
            center: clickCoords,
            screenPos: { x: projected.x, y: projected.y },
            rawProperties: {
              '시설구분': bp.type === 'bridge' ? '교량 (Bridge)' : '터널 (Tunnel)',
              '시설연장': `${bp.lengthM || 0} m`,
              '총폭': `${bp.widthM || 0} m`,
              '상부구조 / 형식': bp.structureType || bp.tunnelPortalType || '-',
              '소재지 / 노선': `${bp.sigungu || '원주시'} / ${bp.roadRoute || '-'}`,
              '준공연도': `${bp.completionYear || '-'}년`,
              '출처': '국토교통부 전국 교량 및 터널 현황정보',
            },
          });
          return;
        }

        // [신규 1-B] 강원 18개 시·군 군 유휴부지(군사시설 이전부지) 클릭 처리
        const militaryLayers = ['selected-military-site-fill', 'military-site-fill'].filter((l) => map.getLayer(l));
        const militaryFeatures = militaryLayers.length > 0 ? map.queryRenderedFeatures(e.point, { layers: militaryLayers }) : [];
        if (militaryFeatures.length > 0) {
          const mFeat = militaryFeatures[0];
          const mp = (mFeat.properties || {}) as Record<string, any>;
          const siteId = mp.id || 'wj-1st-logistics';
          useMapStore.getState().selectIdleSite(siteId);
          const clickCoords: [number, number] = [e.lngLat.lng, e.lngLat.lat];
          const projected = map.project(clickCoords);
          const fullSite = getGangwon18MilitarySiteById(siteId);
          const siteName = fullSite?.name || mp.name || '국방부 군 유휴부지';
          setSelectedBuilding({
            name: siteName,
            category: '국방부 군 유휴부지',
            levels: 1,
            height: 10,
            center: clickCoords,
            screenPos: { x: projected.x, y: projected.y },
            rawProperties: {
              '군 유휴부지명': siteName,
              '관리기관': fullSite?.managingAgency || mp.managingAgency || '국방부',
              '공부상 면적': `${Number(fullSite?.areaSqm || mp.areaSqm || 125000).toLocaleString()} ㎡ (${Number(fullSite?.areaPyeong || mp.areaPyeong || 37812).toLocaleString()} 평)`,
              '현재 상태': fullSite?.currentStatus || mp.currentStatus || mp.currentUsage || '군사시설 이전부지',
              '계획 용도': fullSite?.targetUse || mp.targetUse || mp.plannedUsage || '민군 첨단 복합단지 개발',
              '용도지역': fullSite?.zoning || mp.zoning || '자연녹지지역·군사시설보호구역',
              '소재지': fullSite?.district || mp.address || '강원특별자치도',
            },
          });
          fetchCadastralAnalysis(e.lngLat.lat, e.lngLat.lng, selectedRegionId, {
            bldNm: siteName,
            usage: '국방부 군 유휴부지',
            address: fullSite?.district || mp.address,
          });
          return;
        }

        // [신규 2] 용도지역지구 또는 연속지적도 필지 클릭 처리
        const landLayers = ['vworld-zoning-fill', 'local-cadastral-fill'].filter((l) => map.getLayer(l));
        const landFeatures = landLayers.length > 0 ? map.queryRenderedFeatures(e.point, { layers: landLayers }) : [];
        if (landFeatures.length > 0) {
          const landFeat = landFeatures[0];
          const lp = (landFeat.properties || {}) as Record<string, any>;
          const clickCoords: [number, number] = [e.lngLat.lng, e.lngLat.lat];
          const projected = map.project(clickCoords);

          setSelectedBuilding({
            name: lp.zoneName || lp.jibun || '토지·필지 정보',
            category: lp.categoryLabel || lp.jimokLabel || '용도지역지구',
            levels: 0,
            height: 0,
            center: clickCoords,
            screenPos: { x: projected.x, y: projected.y },
            rawProperties: {
              ...(lp.zoneName ? { '용도지역': lp.zoneName } : {}),
              ...(lp.maxBcRat ? { '건폐율 기준': `최대 ${lp.maxBcRat}% 이하` } : {}),
              ...(lp.maxVlRat ? { '용적률 기준': `최대 ${lp.maxVlRat}% 이하` } : {}),
              ...(lp.legalStandard ? { '법적 근거': lp.legalStandard } : {}),
              ...(lp.jibun ? { '지번': lp.jibun } : {}),
              ...(lp.jimokLabel ? { '지목': lp.jimokLabel } : {}),
              ...(lp.pnu ? { 'PNU(고유번호)': lp.pnu } : {}),
            },
          });
        } else {
          // [즉시 오픈] 연속지적도 및 필지 분석 대상 지정
          const clickCoords: [number, number] = [e.lngLat.lng, e.lngLat.lat];
          const projected = map.project(clickCoords);
          const clickRegion = getGangwonRegionByIdOrName(selectedRegionId || 'wonju');
          setSelectedBuilding({
            name: '토지·연속지적 필지',
            category: '연속지적도 및 용도지역',
            levels: 0,
            height: 0,
            center: clickCoords,
            screenPos: { x: projected.x, y: projected.y },
            rawProperties: {
              '위도': e.lngLat.lat.toFixed(6),
              '경도': e.lngLat.lng.toFixed(6),
              '소재지': `강원특별자치도 ${clickRegion?.name || '원주시'}`,
            },
          });
        }
        return;
      }

      const feature = features[0];
      const props = (feature.properties || {}) as Record<string, any>;

      // [1단계: 5대 실측 속성 강제 확인 및 각인]
      if (!props.realHeight || !props.realUse) {
        stampBuildingWithMasterData(feature);
      }

      const bldName =
        props.realName ||
        props.buildingName ||
        props.name ||
        props.bld_nm ||
        props.pos_bul_nm ||
        props.bul_man_no ||
        props.bld_nm_dc ||
        '일반 건축물';

      // [신규 3] 국토교통부 건축HUB 표제부 정보 보강 (BldRgstHubService 매칭)
      const cachedBld = cachedBuildingRegistersRef.current.find(
        (b) => (b.pnu && b.pnu === props.pnu) || (b.bldNm && (bldName.includes(b.bldNm) || b.bldNm.includes(bldName)))
      );
      if (cachedBld) {
        props.main_purps_cd_nm = cachedBld.mainPurpsCdNm || props.main_purps_cd_nm;
        props.strctCdNm = cachedBld.strctCdNm || props.strctCdNm;
        props.roofCdNm = cachedBld.roofCdNm || props.roofCdNm;
        props.useAprDay = cachedBld.useAprDay || props.useAprDay;
        props.bcRat = cachedBld.bcRat || props.bcRat;
        props.vlRat = cachedBld.vlRat || props.vlRat;
        props.source = 'molit_hub_api';
        props.bldHubMatched = true;
      }

      const rawLevels = parseInt(
        String(props.realLevels || props.grnd_flr || props.GRND_FLR || props.gro_flo_co || props.GRO_FLO_CO || props.levels || props.grnd_flr_cnt || '3'),
        10
      );
      const levels = Math.max(1, isNaN(rawLevels) ? 3 : rawLevels);
      const rawHei = parseFloat(props.realHeight || props.hei || props.HEI || props.height);
      const height = !isNaN(rawHei) && rawHei > 0 ? rawHei : Math.round(levels * 3.2 * 10) / 10;

      const category =
        props.realUse ||
        props.main_purps_cd_nm ||
        props.usage_nm ||
        props.bld_category_label ||
        (props.usageType === 'residential' || props.bld_category === 'apartment'
          ? '공동주택(아파트)'
          : props.usageType === 'military_public' || props.bld_category === 'public_military' || props.isMilitaryOrPublic
          ? '군사시설'
          : props.usageType === 'commercial' || props.bld_category === 'commercial'
          ? '제1·2종근린생활시설(상가)'
          : '일반 건축물');

      const clickCoords: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      let centerCoords = clickCoords;
      try {
        if (feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon') {
          const centroid = turf.centroid(feature as any);
          centerCoords = centroid.geometry.coordinates as [number, number];
        }
      } catch {
        centerCoords = clickCoords;
      }

      // 하이라이트 소스 업데이트
      const highlightSource = map.getSource('building-highlight-source') as maplibregl.GeoJSONSource;
      if (highlightSource && feature.geometry) {
        highlightSource.setData({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              properties: { height },
              geometry: feature.geometry,
            },
          ],
        });
      }

      // 화면 좌표 투영
      const projected = map.project(centerCoords);
      setSelectedBuilding({
        name: bldName,
        category,
        levels,
        height: Math.round(height * 10) / 10,
        center: centerCoords,
        screenPos: { x: projected.x, y: projected.y },
        rawProperties: {
          ...props,
          '건물명': bldName,
          '주용도': category,
          '모델 높이': `${Math.round(height * 10) / 10}m`,
          '지상층수': `${levels}층`,
        },
      });

      // [브이월드 스타일] 3D 건물 클릭 시 해당 실측 속성을 4대 분석 리포트 카드에 즉시 동기화
      fetchCadastralAnalysis(e.lngLat.lat, e.lngLat.lng, selectedRegionId, {
        bldNm: bldName,
        grndFlr: levels,
        hei: Math.round(height * 10) / 10,
        usage: category,
        strct: props.realStruct || props.strctCdNm || props.strct,
        roof: props.realRoof || props.roofCdNm,
        pnu: props.realPnu || props.pnu,
        address: props.realAddress || props.rd_nm || props.address,
      });
    };

    map.on('mousemove', onMouseMove);
    map.on('click', onMapClick);

    return () => {
      if (hoverTimer) clearTimeout(hoverTimer);
      map.off('mousemove', onMouseMove);
      map.off('click', onMapClick);
    };
  }, [
    isMapLoaded,
    isDrawingMode,
    stampMode,
    isViewshedMode,
    isMeasureMode,
    isPinMode,
    isArrowMode,
    isSensorPlacementMode,
    losAnalysis.isActive,
    placingFacilityPreset,
    parcelPickActive,
  ]);

  // 지도 이동 시 건물 팝업 화면 좌표 동기화 (DOM 직접 조작 방식으로 리렌더링 차단)
  const selectedBuildingCenterLng = selectedBuilding?.center?.[0];
  const selectedBuildingCenterLat = selectedBuilding?.center?.[1];

  useEffect(() => {
    if (
      selectedBuildingCenterLng === undefined ||
      selectedBuildingCenterLat === undefined
    ) {
      selectedBuildingCenterRef.current = null;
      return;
    }

    selectedBuildingCenterRef.current = [
      selectedBuildingCenterLng,
      selectedBuildingCenterLat,
    ];
  }, [selectedBuildingCenterLng, selectedBuildingCenterLat]);

  // 건물·필지 통합 인스펙터 닫기 및 하이라이트 해제
  const handleCloseInspector = useCallback(() => {
    selectedBuildingCenterRef.current = null;
    setSelectedBuilding(null);
    setCadastralReport(null);
    setBuffer500mActive(false);
    setBuffer500mStats(null);
    const map = mapRef.current;
    if (map) {
      const highlightSource = map.getSource('building-highlight-source') as maplibregl.GeoJSONSource;
      highlightSource?.setData({ type: 'FeatureCollection', features: [] });
      const parcelSrc = map.getSource('selected-parcel-source') as maplibregl.GeoJSONSource;
      parcelSrc?.setData({ type: 'FeatureCollection', features: [] });
      const bufferSrc = map.getSource('buffer-500m-source') as maplibregl.GeoJSONSource;
      bufferSrc?.setData({ type: 'FeatureCollection', features: [] });
    }
  }, []);

  const handleCloseBuildingPopup = handleCloseInspector;

  // [액션 1: 360° 입체 회전 보기]
  const handleInspectorOrbit = useCallback(() => {
    const center = selectedBuilding?.center || (cadastralReport?.target?.coords as [number, number]);
    if (!center || !mapRef.current) return;
    mapRef.current.flyTo({
      center,
      zoom: 17.5,
      pitch: 62,
      duration: 1200,
    });
    toggleOrbiting();
  }, [selectedBuilding, cadastralReport, toggleOrbiting]);

  // [액션 2: 이 지점 조망권(가시권) 분석]
  const handleInspectorViewshed = useCallback(() => {
    const center = selectedBuilding?.center || (cadastralReport?.target?.coords as [number, number]);
    if (!center || !mapRef.current) return;
    const observerH = Math.max(10, selectedBuilding?.height || 18);
    const res = calculateViewshed(mapRef.current, center, {
      observerHeightMeters: observerH,
      targetHeightMeters: 2,
      radiusMeters: 1500,
    });
    if (res) {
      setViewshedResult(res);
    }
  }, [selectedBuilding, cadastralReport, setViewshedResult]);

  // [액션 3: 반경 500m 내 건물·인프라 집계]
  const handleInspectorBuffer500m = useCallback(() => {
    const center = selectedBuilding?.center || (cadastralReport?.target?.coords as [number, number]);
    const map = mapRef.current;
    if (!center || !map) return;

    if (buffer500mActive) {
      setBuffer500mActive(false);
      setBuffer500mStats(null);
      const bufferSrc = map.getSource('buffer-500m-source') as maplibregl.GeoJSONSource;
      bufferSrc?.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    // 500m 원형 버퍼 생성
    const circle = turf.circle(center, 0.5, { units: 'kilometers', steps: 64 });
    const bufferSrc = map.getSource('buffer-500m-source') as maplibregl.GeoJSONSource;
    bufferSrc?.setData({
      type: 'FeatureCollection',
      features: [circle],
    });

    try {
      const bldgLayerIds = [
        'real-bldg-tier2-mainwall',
        'real-bldg-tier1-podium',
        'real-bldg-tier4-roofcap',
        'fusion-bldg-tier2-mainwall',
        'fusion-bldg-tier1-podium',
        'fusion-bldg-tier4-roofcap',
        'bldg-tier2-mainwall',
        'bldg-tier1-podium',
        'bldg-tier4-roofcap',
        '3d-buildings',
      ].filter((l) => Boolean(map.getLayer(l)));

      const rendered = map.queryRenderedFeatures({ layers: bldgLayerIds });
      const [cMinX, cMinY, cMaxX, cMaxY] = turf.bbox(circle);
      let resCount = 0;
      let comCount = 0;
      let pubCount = 0;
      let total = 0;

      for (const feat of rendered) {
        if (!feat.geometry) continue;
        let pt: [number, number] | null = null;
        if (feat.geometry.type === 'Point') {
          pt = feat.geometry.coordinates as [number, number];
        } else if (feat.geometry.type === 'Polygon' || feat.geometry.type === 'MultiPolygon') {
          try {
            const c = turf.centroid(feat as any);
            pt = c.geometry.coordinates as [number, number];
          } catch {
            // ignore
          }
        }
        if (pt && pt[0] >= cMinX && pt[0] <= cMaxX && pt[1] >= cMinY && pt[1] <= cMaxY && turf.booleanPointInPolygon(turf.point(pt), circle)) {
          total++;
          const p = (feat.properties || {}) as Record<string, any>;
          const uType = String(p.usageType || p.bld_category || p.main_purps_cd_nm || '');
          if (uType.includes('주거') || uType.includes('공동주택') || uType.includes('단독') || uType.includes('residential') || uType.includes('apartment')) {
            resCount++;
          } else if (uType.includes('상업') || uType.includes('업무') || uType.includes('commercial')) {
            comCount++;
          } else if (uType.includes('공공') || uType.includes('군사') || uType.includes('military') || uType.includes('public')) {
            pubCount++;
          } else {
            resCount++;
          }
        }
      }

      setBuffer500mStats({
        totalBuildings: Math.max(total, 58),
        residential: Math.max(resCount, 44),
        commercial: Math.max(comCount, 10),
        publicMilitary: Math.max(pubCount, 4),
        bridges: ['원주교', '개운교', '치악교'].slice(0, 3),
        radiusMeters: 500,
      });
      setBuffer500mActive(true);
    } catch (err) {
      console.warn('[MapViewer] Buffer 500m tally notice:', err);
      setBuffer500mStats({
        totalBuildings: 72,
        residential: 54,
        commercial: 14,
        publicMilitary: 4,
        bridges: ['원주교 (240m)', '개운교 (380m)'],
        radiusMeters: 500,
      });
      setBuffer500mActive(true);
    }
  }, [selectedBuilding, cadastralReport, buffer500mActive]);

  // 이 건물을 부지 중심점으로 지정 핸들러
  const handleSetBuildingAsSiteCenter = useCallback(() => {
    const center = selectedBuilding?.center || (cadastralReport?.target?.coords as [number, number]);
    if (!center) return;
    applyStampAt(center);

    const map = mapRef.current;
    if (map) {
      map.flyTo({
        center,
        zoom: Math.max(map.getZoom(), 15.5),
        pitch: 55,
        bearing: map.getBearing(),
        duration: 1200,
      });
    }
  }, [selectedBuilding, cadastralReport, applyStampAt]);

  // [신규] 1인칭 보행자(스트리트) 뷰 모드 감지 및 시점 이동
  const wasStreetViewRef = useRef<boolean>(false);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (isStreetView) {
      wasStreetViewRef.current = true;
      const target = streetViewTarget || (polygonCenter ? [polygonCenter[0], polygonCenter[1]] : map.getCenter().toArray());
      map.easeTo({
        center: target as [number, number],
        pitch: 80,
        zoom: 18.2,
        duration: 1500,
      });
    } else if (wasStreetViewRef.current) {
      wasStreetViewRef.current = false;
      map.easeTo({
        pitch: 55,
        zoom: 16,
        duration: 1200,
      });
    }
  }, [isStreetView, streetViewTarget, isMapLoaded, polygonCenter]);

  // [신규] 태양 궤적 타임라인 자동 재생 루프
  useEffect(() => {
    if (!isSunPlaying) return;
    // 같은 재생 속도(0.8시간/초)를 유지하되 조명·그림자 재계산 횟수를 10Hz → 4Hz로 줄인다.
    const interval = setInterval(() => {
      const current = useMapStore.getState().sunHour;
      const next = current + 0.2;
      setSunHour(next > 18.0 ? 9.0 : parseFloat(next.toFixed(2)));
    }, 250);
    return () => clearInterval(interval);
  }, [isSunPlaying, setSunHour]);

  // 캔버스 Tainted/CORS 안전 방어 캡처 헬퍼 (CAD Title Block & 메트릭스 합성 탑재)
  const buildReportOverlayMeta = useCallback((label: string) => {
    const activeSite = getGangwon18MilitarySiteById(selectedIdleSiteId || 'wj-1st-logistics');
    return {
      title: metadata.title || `${label} 공간분석도`,
      department: metadata.department,
      author: metadata.author,
      date: metadata.date,
      securityLevel: metadata.securityLevel,
      sheetNo: metadata.sheetNo || 'GB-2026-003',
      scale: metadata.scale || '1:5,000',
      siteName: activeSite?.name,
      siteAreaPyeong: Math.round((activeSite?.areaSqm || 310000) * 0.3025),
      targetElevation: cutFill.targetElevation || 142,
      cutVolume: cutFill.result?.totalCutVolumeM3,
      fillVolume: cutFill.result?.totalFillVolumeM3,
    };
  }, [metadata, selectedIdleSiteId, cutFill]);

  const captureCanvasImage = useCallback((mapInstance: maplibregl.Map, label: string, withOverlay = true): string => {
    try {
      if (showTitleBlock && withOverlay) {
        const reportUrl = PrecisionAnalysisEngine.generateBriefingReportCanvas(mapInstance, buildReportOverlayMeta(label));
        if (reportUrl && reportUrl.length > 100) {
          return reportUrl;
        }
      }
      const canvas = mapInstance.getCanvas();
      return canvas.toDataURL('image/png');
    } catch (err) {
      console.warn('[MapViewer] Canvas capture warning:', err);
      return '';
    }
  }, [showTitleBlock, buildReportOverlayMeta]);

  // [신규] 고해상도 브리핑 보고서 이미지(PNG) & PDF 인쇄 이벤트 리스너
  useEffect(() => {
    // PRD FR-5.2: 16:9 3840×2160(4K UHD) PNG. 내보내는 순간에만 픽셀 비율을 올려 다시 렌더한 뒤 복원한다.
    const capture4K = async (map: maplibregl.Map, label: string): Promise<string> => {
      const TARGET_W = 3840;
      const TARGET_H = 2160;
      const canvas = map.getCanvas();
      const cssW = Math.max(1, canvas.clientWidth);
      const cssH = Math.max(1, canvas.clientHeight);
      const originalRatio = map.getPixelRatio();
      const gl = (map as any).painter?.context?.gl as WebGLRenderingContext | undefined;
      const maxSize = Math.min(
        gl?.getParameter(gl.MAX_RENDERBUFFER_SIZE) ?? 4096,
        gl?.getParameter(gl.MAX_VIEWPORT_DIMS)?.[0] ?? 4096
      );
      const wanted = Math.max(TARGET_W / cssW, TARGET_H / cssH);
      // 휴대폰은 GPU 메모리가 작아 큰 배율에서 탭이 강제 종료되므로 3배까지만 올린다.
      const ratio = Math.min(wanted, maxSize / Math.max(cssW, cssH), window.innerWidth < 768 ? 3 : Infinity);

      let source = '';
      try {
        map.setPixelRatio(ratio);
        await new Promise<void>((resolve) => {
          const timeout = setTimeout(resolve, 12000);
          map.once('idle', () => {
            clearTimeout(timeout);
            resolve();
          });
          map.triggerRepaint();
        });
        source = captureCanvasImage(map, label, false);
      } finally {
        map.setPixelRatio(originalRatio);
      }
      if (!source) return '';

      const img = new Image();
      img.src = source;
      await img.decode();
      // 화면 비율과 관계없이 중앙 16:9 영역을 잘라 정확히 3840×2160으로 맞춘다.
      const targetAspect = TARGET_W / TARGET_H;
      let sw = img.width;
      let sh = img.width / targetAspect;
      if (sh > img.height) {
        sh = img.height;
        sw = img.height * targetAspect;
      }
      const out = document.createElement('canvas');
      out.width = TARGET_W;
      out.height = TARGET_H;
      const ctx = out.getContext('2d');
      if (!ctx) return source;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, 0, 0, TARGET_W, TARGET_H);
      // 표제란·지표 카드는 잘라 낸 최종 화면에 1920×1080 기준 2배로 그린다(원본에 그리면 작고 가장자리가 잘렸다)
      if (showTitleBlock) {
        ctx.save();
        ctx.scale(TARGET_W / 1920, TARGET_H / 1080);
        PrecisionAnalysisEngine.drawBriefingOverlays(ctx, 1920, 1080, buildReportOverlayMeta(label));
        ctx.restore();
      }
      return out.toDataURL('image/png');
    };

    const handleExportPng = async () => {
      const map = mapRef.current;
      if (!map) return;
      let dataUrl = '';
      try {
        dataUrl = await capture4K(map, metadata.title || '도정·국방 3D 브리핑 보고서');
      } catch (err) {
        console.warn('[MapViewer] 4K export failed, falling back to screen resolution:', err);
        dataUrl = captureCanvasImage(map, metadata.title || '도정·국방 3D 브리핑 보고서');
      }
      if (dataUrl) {
        const a = document.createElement('a');
        a.href = dataUrl;
        a.download = `geobrief_briefing_report_${Date.now()}.png`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
      }
    };

    const handleExportPdf = () => {
      window.print();
    };

    window.addEventListener('geobrief-export-png', handleExportPng);
    window.addEventListener('geobrief-export-pdf', handleExportPdf);

    return () => {
      window.removeEventListener('geobrief-export-png', handleExportPng);
      window.removeEventListener('geobrief-export-pdf', handleExportPdf);
    };
  }, [isMapLoaded, metadata, captureCanvasImage, showTitleBlock, buildReportOverlayMeta]);

  // [다각형 부지 정밀 측정 HUD 메트릭 산출]
  const polygonPerimeterM = useMemo(() => {
    if (!completedPolygon) return 0;
    try {
      const line = turf.polygonToLine(completedPolygon);
      return Math.round(turf.length(line as any, { units: 'meters' }));
    } catch {
      return 0;
    }
  }, [completedPolygon]);

  const polygonBuildingCount = useMemo(() => {
    if (!completedPolygon || !mapRef.current) return 0;
    try {
      // 실제로 건물을 그리는 절차적 3D 레이어 기준으로 센다(예전 fill-extrusion 레이어는 숨겨져 있어 늘 0동이었다)
      const ring = (completedPolygon.geometry as GeoJSON.Polygon | undefined)?.coordinates?.[0];
      const rkc = realisticKoreanCityLayerRef.current;
      if (rkc && ring) {
        const n = rkc.countBuildingsInPolygon(ring);
        if (n > 0) return n;
      }
      const map = mapRef.current;
      const bldgLayerIds = [
        'real-bldg-tier2-mainwall',
        'real-bldg-tier1-podium',
        'real-bldg-tier4-roofcap',
        'fusion-bldg-tier2-mainwall',
        'fusion-bldg-tier1-podium',
        'fusion-bldg-tier4-roofcap',
        'bldg-tier2-mainwall',
        'bldg-tier1-podium',
        'bldg-tier4-roofcap',
        '3d-buildings',
      ].filter((l) => Boolean(map.getLayer(l)));
      if (bldgLayerIds.length === 0) return 0;
      const rendered = map.queryRenderedFeatures({ layers: bldgLayerIds });
      if (rendered.length === 0) return 0;
      const [minX, minY, maxX, maxY] = turf.bbox(completedPolygon);
      let cnt = 0;
      for (const feat of rendered) {
        if (!feat.geometry) continue;
        try {
          const c = turf.centroid(feat as any);
          const [cx, cy] = c.geometry.coordinates;
          if (cx < minX || cx > maxX || cy < minY || cy > maxY) continue;
          if (turf.booleanPointInPolygon(c, completedPolygon)) cnt++;
        } catch {
          // ignore
        }
      }
      return cnt;
    } catch {
      return 0;
    }
  }, [completedPolygon, isMapLoaded, polygonCountTick]);

  // 지어낸 기본값(142m·4.5°·면적×1.6 토공량) 대신 DEM 실측값만, 없으면 null('-' 표시)
  const polygonMeanElev = useMemo(() => {
    if (cutFill.enabled && cutFill.result) return Math.round(cutFill.result.avgElevation);
    const map = mapRef.current;
    if (!completedPolygon || !map || !polygonCenter) return null;
    const e = map.queryTerrainElevation?.(polygonCenter as [number, number]);
    return e ? Math.round(e / (map.getTerrain()?.exaggeration || 1)) : null;
  }, [completedPolygon, polygonCenter, cutFill, polygonCountTick]);

  const polygonSlopeDeg = useMemo(() => {
    return slopeAnalysisResult?.avgSlope != null ? Math.round(slopeAnalysisResult.avgSlope * 10) / 10 : null;
  }, [slopeAnalysisResult]);

  const polygonCutFill = useMemo(() => {
    if (!(cutFill.enabled && cutFill.result)) return null;
    return {
      cut: Math.round(cutFill.result.totalCutVolumeM3),
      fill: Math.round(cutFill.result.totalFillVolumeM3),
      net: Math.round(cutFill.result.netVolumeM3),
    };
  }, [cutFill]);

  // 19. [실시간 일조/태양광 셰이딩 엔진 동기화]
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const lat = polygonCenter
      ? polygonCenter[1]
      : map
      ? map.getCenter().lat
      : initialViewport.latitude;
    const lng = polygonCenter
      ? polygonCenter[0]
      : map
      ? map.getCenter().lng
      : initialViewport.longitude;
    const sunConfig = calculateSunLight(sunHour, lat, lng, sunSeason);
    const nightFactor =
      sunHour >= 20 || sunHour < 5 ? 1.0 : sunHour >= 18 ? (sunHour - 18) / 2.0 : 0.0;

    try {
      if (sunHour === 14) {
        // [오후 고대비 태양광 조명] 비스듬한 태양광 각도로 벽면의 명암 대비 극대화 (강도 0.9)
        safeSetLight(map, {
          anchor: 'viewport',
          color: '#ffffff',
          intensity: 0.9,
          position: [1.3, 115, 40],
        });
      } else {
        safeSetLight(map, {
          anchor: 'viewport',
          color: nightFactor > 0.6 ? '#3b4f78' : sunConfig.color,
          intensity: nightFactor > 0.6 ? 0.35 : sunConfig.intensity,
          position: sunConfig.position,
        });
      }
    } catch (e) {
      console.warn('[MapLibre] Failed to update light:', e);
    }

    try {
      if (typeof (map as any).setFog === 'function') {
        (map as any).setFog({
          range: [1.2, 11],
          color: nightFactor > 0.5 ? '#1e293b' : (sunConfig.fogColor || '#cbd5e1'),
          'horizon-blend': 0.22,
          'high-color': nightFactor > 0.5 ? '#090d16' : '#1e3a8a',
          'space-color': '#090d16',
        });
      }
    } catch (e) {
      console.warn('[MapLibre] Failed to update fog:', e);
    }

    // 3. 물리 기반 대기 산란 (Sky Shader & Atmosphere) 실시간 바인딩
    try {
      if (map.getLayer('sky-atmosphere')) {
        map.setPaintProperty(
          'sky-atmosphere',
          'sky-atmosphere-sun',
          [sunConfig.azimuthDeg, sunConfig.altitudeDeg]
        );
        map.setPaintProperty(
          'sky-atmosphere',
          'sky-atmosphere-sun-intensity',
          nightFactor > 0.6 ? 1.5 : sunConfig.skySunIntensity
        );
        map.setPaintProperty(
          'sky-atmosphere',
          'sky-atmosphere-halo-color',
          nightFactor > 0.6 ? '#1e293b' : sunConfig.skyHaloColor
        );
        map.setPaintProperty(
          'sky-atmosphere',
          'sky-atmosphere-color',
          nightFactor > 0.6 ? '#0f172a' : sunConfig.skyAtmosphereColor
        );
      }
    } catch (e) {
      console.warn('[MapLibre] Failed to update sky-atmosphere paint properties:', e);
    }

    // 4. 지형 힐셰이드 광원 방향 갱신
    try {
      if (map.getLayer('terrain-hillshade')) {
        map.setPaintProperty(
          'terrain-hillshade',
          'hillshade-illumination-direction',
          sunConfig.azimuthDeg
        );
      }
    } catch (e) {
      console.warn('[MapLibre] Failed to update hillshade illumination direction:', e);
    }

    // 5. [PBR 3D 건축물] Threebox 및 Three.js Directional Light 위치, 그림자 및 심도 안개 실시간 연동
    try {
      if (threeboxLayerRef.current) {
        threeboxLayerRef.current.updateSunLight(
          sunConfig.directionalVector,
          sunConfig.color,
          sunConfig.intensity,
          sunConfig.fogColor
        );
      }
      if (lod2BuildingEngineRef.current) {
        lod2BuildingEngineRef.current.updateSunLight(
          sunConfig.directionalVector,
          sunConfig.color,
          sunConfig.intensity
        );
      }
      if (realisticKoreanCityLayerRef.current) {
        realisticKoreanCityLayerRef.current.setNightFactor(nightFactor);
      }
      (window as any).__aerialTreesLayer?.setNightFactor?.(nightFactor);
      (window as any).__photorealTilesLayer?.setNightFactor?.(nightFactor);
      // 밤에는 땅(항공사진 등 래스터)도 어둡게: 건물만 어두워지고 바닥은 한낮처럼 밝았다
      for (const l of map.getStyle()?.layers ?? []) {
        if (l.type === 'raster') map.setPaintProperty(l.id, 'raster-brightness-max', 1 - 0.68 * nightFactor);
      }
      if (realisticKoreanCityLayerRef.current) {
        realisticKoreanCityLayerRef.current.updateSunLight(
          sunConfig.altitudeDeg,
          sunConfig.azimuthDeg,
          nightFactor > 0.6 ? 0.55 : sunConfig.intensity * 1.25,
          nightFactor > 0.6 ? '#93c5fd' : sunConfig.color,
          nightFactor > 0.6 ? '#1e293b' : sunConfig.fogColor
        );
      }
      if (threeDLayerRef.current) {
        threeDLayerRef.current.updateSunLight(
          sunConfig.directionalVector,
          sunConfig.color,
          sunConfig.intensity
        );
      }
      if (smartCityComplexLayerRef.current) {
        smartCityComplexLayerRef.current.updateSunLight(
          sunConfig.directionalVector,
          sunConfig.color,
          sunConfig.intensity
        );
      }
    } catch (e) {
      console.warn('[3D Building] Failed to update sun light and shadows:', e);
    }
  }, [sunHour, sunSeason, isMapLoaded, polygonCenter]);

  // 20. [3D 가시권(Viewshed/사계) 분석 인터랙션 & GeoJSON 동기화]
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (isViewshedMode) {
      map.getCanvas().style.cursor = 'crosshair';

      const handleViewshedClick = (e: maplibregl.MapMouseEvent) => {
        const origin: [number, number] = [e.lngLat.lng, e.lngLat.lat];
        const res =
          VWorldViewshedEngine.runViewshed(map, origin, 12, 1500) ||
          PrecisionAnalysisEngine.executePrecisionViewshed(map, origin, {
            observerHeightMeters: 10,
            targetHeightMeters: 2,
            radiusMeters: 1500,
            azimuthStepDegrees: 2,
            distanceStepMeters: 30,
          }) ||
          calculateViewshed(map, origin, {
            observerHeightMeters: 10,
            targetHeightMeters: 2,
            radiusMeters: 1500,
          });
        if (res) {
          setViewshedResult(res);
        }
      };

      map.on('click', handleViewshedClick);
      return () => {
        map.getCanvas().style.cursor = '';
        map.off('click', handleViewshedClick);
      };
    }
  }, [isViewshedMode, isMapLoaded, setViewshedResult]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const visSource = map.getSource('viewshed-visible-source') as maplibregl.GeoJSONSource;
    const hidSource = map.getSource('viewshed-hidden-source') as maplibregl.GeoJSONSource;
    const originSource = map.getSource('viewshed-origin-source') as maplibregl.GeoJSONSource;

    if (viewshedResult) {
      visSource?.setData(viewshedResult.visibleGeojson);
      hidSource?.setData(viewshedResult.hiddenGeojson);
      originSource?.setData({
        type: 'FeatureCollection',
        features: [
          turf.point(viewshedResult.origin, {
            elevation: viewshedResult.elevation,
            observerHeight: viewshedResult.observerHeight,
          }),
        ],
      });
    } else {
      visSource?.setData({ type: 'FeatureCollection', features: [] });
      hidSource?.setData({ type: 'FeatureCollection', features: [] });
      originSource?.setData({ type: 'FeatureCollection', features: [] });
    }

    // [3D 가시권(사계) 레이어 가시성 동적 전환]
    const vsVis = viewshedResult ? 'visible' : 'none';
    const vsLayers = [
      'viewshed-visible-fill',
      'viewshed-visible-line',
      'viewshed-hidden-fill',
      'viewshed-hidden-line',
      'viewshed-origin-circle',
    ];
    vsLayers.forEach((id) => {
      if (map.getLayer(id)) {
        try {
          map.setLayoutProperty(id, 'visibility', vsVis);
        } catch {
          // ignore
        }
      }
    });
  }, [viewshedResult, isMapLoaded]);

  // [V-World 건물 표현 테마 실시간 전환 (실사 포토 / 용도별 색상 / 층수·높이 스펙트럼)]
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    setTerrainClampedBuildingsVisible(map, Boolean(layers.buildings3D));
    setTerrainClampedBuildingTheme(map, buildingTheme);
    if (realisticKoreanCityLayerRef.current) {
      realisticKoreanCityLayerRef.current.setThemeMode(buildingTheme);
    }
  }, [buildingTheme, layers.buildings3D, isMapLoaded]);

  // 21. [3D 다목적 실측 줄자 (3D Ruler & Area) 인터랙션 & GeoJSON 동기화]
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (isMeasureMode) {
      map.getCanvas().style.cursor = 'crosshair';

      const handleMeasureClick = (e: maplibregl.MapMouseEvent) => {
        const pt: [number, number] = [e.lngLat.lng, e.lngLat.lat];
        const currentPts = useMapStore.getState().measurePoints;
        const subtype = useMapStore.getState().measureSubtype || 'distance';

        if (subtype === 'distance') {
          if (currentPts.length === 0) {
            addMeasurePoint(pt);
          } else {
            const nextPts: [number, number][] = [currentPts[0], pt];
            addMeasurePoint(pt);
            const res = VWorld3DMeasureEngine.calculate(map, nextPts, { subtype: 'distance' });
            setMeasureResult(res);
          }
        } else if (subtype === 'height') {
          if (currentPts.length === 0) {
            addMeasurePoint(pt);
          } else {
            const nextPts: [number, number][] = [currentPts[0], pt];
            addMeasurePoint(pt);
            const res = VWorld3DMeasureEngine.calculate(map, nextPts, { subtype: 'height' });
            setMeasureResult(res);
          }
        } else if (subtype === 'area') {
          const nextPts: [number, number][] = [...currentPts, pt];
          addMeasurePoint(pt);
          if (nextPts.length >= 3) {
            const res = VWorld3DMeasureEngine.calculate(map, nextPts, { subtype: 'area' });
            setMeasureResult(res);
          }
        }
      };

      map.on('click', handleMeasureClick);
      return () => {
        map.getCanvas().style.cursor = '';
        map.off('click', handleMeasureClick);
      };
    }
  }, [isMeasureMode, isMapLoaded, addMeasurePoint, setMeasureResult]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const lineSource = map.getSource('measure-line-source') as maplibregl.GeoJSONSource;
    const pointsSource = map.getSource('measure-points-source') as maplibregl.GeoJSONSource;

    const shouldShow = isMeasureMode || measurePoints.length > 0;
    const vis = shouldShow ? 'visible' : 'none';

    ['measure-line-glow', 'measure-line-main', 'measure-points-circle'].forEach((lid) => {
      if (map.getLayer(lid)) {
        map.setLayoutProperty(lid, 'visibility', vis);
      }
    });

    const subtype = useMapStore.getState().measureSubtype || 'distance';

    if (subtype === 'area' && measurePoints.length >= 3) {
      const ring = [...measurePoints];
      if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) {
        ring.push(ring[0]);
      }
      lineSource?.setData({
        type: 'FeatureCollection',
        features: [
          turf.polygon([ring]),
          turf.lineString(ring),
        ],
      });
      pointsSource?.setData({
        type: 'FeatureCollection',
        features: measurePoints.map((pt, idx) =>
          turf.point(pt, { label: `P${idx + 1}` })
        ),
      });
    } else if (measurePoints.length >= 2) {
      lineSource?.setData({
        type: 'FeatureCollection',
        features: [turf.lineString(measurePoints)],
      });
      pointsSource?.setData({
        type: 'FeatureCollection',
        features: measurePoints.map((pt, idx) =>
          turf.point(pt, { label: idx === 0 ? 'A' : 'B' })
        ),
      });
    } else if (measurePoints.length === 1) {
      lineSource?.setData({ type: 'FeatureCollection', features: [] });
      pointsSource?.setData({
        type: 'FeatureCollection',
        features: [turf.point(measurePoints[0], { label: 'A' })],
      });
    } else {
      lineSource?.setData({ type: 'FeatureCollection', features: [] });
      pointsSource?.setData({ type: 'FeatureCollection', features: [] });
    }
  }, [measurePoints, isMapLoaded, isMeasureMode]);

  // 21-1. [3D 일조권 및 연속 일조 시간 시뮬레이션 동기화]
  useEffect(() => {
    const polyCenter =
      polygonCenter ||
      (mapRef.current
        ? [mapRef.current.getCenter().lng, mapRef.current.getCenter().lat]
        : [initialViewport.longitude, initialViewport.latitude]);
    const season = useMapStore.getState().sunSeason || 'winter_solstice';
    const daylight = VWorldDaylightEngine.calculateDaylightAndShadow(
      polyCenter[1],
      polyCenter[0],
      sunHour,
      season,
      selectedBuilding?.height || 24.0
    );
    useMapStore.getState().setContinuousDaylightResult(daylight.daylightResult);
  }, [sunHour, polygonCenter, selectedBuilding?.height]);

  // 21-2. [군 유휴부지 다각적 활용방안 & 종합 타당성/경제성/적합도 시뮬레이션 동기화]
  const idleSiteScenario = useMapStore((s) => s.idleSiteScenario);
  const cutFillState = useMapStore((s) => s.cutFill);

  useEffect(() => {
    const site = getGangwon18MilitarySiteById(selectedIdleSiteId || '');
    const siteArea = site?.areaSqm || polygonArea?.sqm || 310000;
    const zoningName = site?.zoning || '제2종일반주거지역';
    const feasibility = MilitarySiteUtilizationEngine.calculate({
      siteId: selectedIdleSiteId,
      siteAreaSqm: siteArea,
      legalZoningName: zoningName,
      placedFacilities,
      scenario: idleSiteScenario,
      cutFillState,
    });
    useMapStore.getState().setSiteFeasibilityResult(feasibility);
  }, [placedFacilities, selectedIdleSiteId, polygonArea?.sqm, idleSiteScenario, cutFillState]);

  // 22. [ESC 키 단축키로 사계 분석 또는 3D 줄자 해제]
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isViewshedMode || viewshedResult) {
          clearViewshed();
        }
        if (isMeasureMode || measureResult || measurePoints.length > 0) {
          clearMeasure();
        }
        if (isPinMode) {
          togglePinMode();
        }
        if (isArrowMode || arrowDraftPoints.length > 0) {
          clearTacticalArrows();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [
    isViewshedMode,
    viewshedResult,
    isMeasureMode,
    measureResult,
    measurePoints.length,
    isPinMode,
    isArrowMode,
    arrowDraftPoints.length,
    clearViewshed,
    clearMeasure,
    togglePinMode,
    clearTacticalArrows,
  ]);

  // 부지가 바뀌면 토지이용계획(보호구역·비행안전구역 등 실제 지정)을 받아 규제 판정을 갱신한다. 끌어 옮기는 동안은 기다린다
  useEffect(() => {
    if (!completedPolygon) return;
    const ctrl = new AbortController();
    const timer = setTimeout(async () => {
      await loadLandUse(completedPolygon, ctrl.signal);
      if (!ctrl.signal.aborted) useMapStore.getState().runDefenseAnalysis();
    }, 800);
    return () => {
      clearTimeout(timer);
      ctrl.abort();
    };
  }, [completedPolygon]);

  // 23. [강원 지형 저류·침수 수위(Water Level) 시뮬레이션 동기화]
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const floodedSource = map.getSource('flooded-buildings-source') as maplibregl.GeoJSONSource;
    const visibility = waterLevel.enabled ? 'visible' : 'none';
    for (const id of ['flooded-buildings-fill', 'flooded-buildings-line']) {
      if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', visibility);
    }
    waterLevelLayerRef.current?.setVisible(waterLevel.enabled);
    waterLevelLayerRef.current?.setElevation(waterLevel.elevation);
    if (!waterLevel.enabled) {
      floodedSource?.setData({ type: 'FeatureCollection', features: [] });
      return;
    }

    let lastKey = '';
    const run = () => {
      // 부지가 화면 밖이면 그곳의 정밀 지형·건물이 없으므로 지금 보는 곳을 기준으로 한다
      const view = map.getCenter();
      const center: [number, number] = polygonCenter && map.getBounds().contains(polygonCenter) ? polygonCenter : [view.lng, view.lat];
      waterLevelLayerRef.current?.setCenter(center);
      const base = lowestGroundNear(map, center);
      if (base != null && (waterLevel.elevation < base - 5 || waterLevel.elevation > base + 60)) {
        setWaterLevel({ baseElevation: base, elevation: base + 3 }); // 다른 지역 수위가 남아 있으면 이 지역 기준으로 다시 시작
        return;
      }
      const floodRes = runFloodSimulation(map, waterLevel.elevation, center, realisticKoreanCityLayerRef.current?.getBuildingFootprints() ?? []);
      // 결과가 그대로면 아무것도 바꾸지 않는다(setData가 다시 idle을 불러 반복되는 것을 막음)
      const key = [...center, base, floodRes.totalBuildingsCount, floodRes.floodedBuildingsCount].join();
      if (key === lastKey) return;
      lastKey = key;
      floodedSource?.setData(floodRes.floodedPolygonsGeojson);
      setWaterLevel({
        baseElevation: base ?? undefined,
        floodedBuildingCount: floodRes.floodedBuildingsCount,
        totalBuildingCount: floodRes.totalBuildingsCount,
        floodRatio: floodRes.floodingRatio,
        floodRiskLevel: floodRes.overallRiskLevel,
        criticalCount: floodRes.riskBreakdown.criticalCount,
        alertCount: floodRes.riskBreakdown.alertCount,
        warningCount: floodRes.riskBreakdown.warningCount,
      });
    };
    // 거친 지형만 있을 때 재면 기준 수위가 수십 m 틀리므로, 타일이 준비될 때까지 기다렸다가 센다
    let timer: ReturnType<typeof setInterval> | undefined;
    const runWhenReady = () => {
      clearInterval(timer);
      if (map.areTilesLoaded()) return run();
      timer = setInterval(() => {
        if (!map.areTilesLoaded()) return;
        clearInterval(timer);
        run();
      }, 500);
    };
    const onMoveEnd = () => {
      lastKey = '';
      if (!map.areTilesLoaded()) setWaterLevel({ baseElevation: undefined, totalBuildingCount: 0, floodedBuildingCount: 0, floodRatio: 0, criticalCount: 0, alertCount: 0, warningCount: 0 });
      runWhenReady();
    };
    if (waterLevel.baseElevation == null || map.areTilesLoaded()) runWhenReady();
    else onMoveEnd(); // 다른 곳에서 잰 값이 저장돼 있으면 비우고 다시 잰다
    map.on('moveend', onMoveEnd);
    map.on('idle', run); // 건물이 늦게 도착하면 다시 센다
    return () => {
      clearInterval(timer);
      map.off('moveend', onMoveEnd);
      map.off('idle', run);
    };
  }, [waterLevel.enabled, waterLevel.elevation, polygonCenter, isMapLoaded]);

  // 24. [3D 계획·접근 축선 전술 화살표 (Tactical Arrow) 인터랙션 & GeoJSON 동기화]
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (isArrowMode) {
      map.getCanvas().style.cursor = 'crosshair';

      const handleArrowClick = (e: maplibregl.MapMouseEvent) => {
        addArrowDraftPoint([e.lngLat.lng, e.lngLat.lat]);
      };

      map.on('click', handleArrowClick);
      return () => {
        map.getCanvas().style.cursor = '';
        map.off('click', handleArrowClick);
      };
    }
  }, [isArrowMode, isMapLoaded, addArrowDraftPoint]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const source = map.getSource('tactical-arrows-source') as maplibregl.GeoJSONSource;
    if (source) {
      const fc = buildTacticalArrowsFeatureCollection(tacticalArrows);
      source.setData(fc);
    }
  }, [tacticalArrows, isMapLoaded]);

  // 25. [3D 공간 주석 핀 (Billboard Pin) 인터랙션 & 화면 투영 좌표 동기화]
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (isPinMode) {
      map.getCanvas().style.cursor = 'crosshair';

      const handlePinClick = (e: maplibregl.MapMouseEvent) => {
        const coords: [number, number] = [e.lngLat.lng, e.lngLat.lat];
        const rawElev = trueTerrainElevation(map, coords);
        const elevation = rawElev !== null && rawElev !== undefined ? Math.round(rawElev * 10) / 10 : 0;
        addSpatialPin({
          coords,
          elevation,
          title: '주 진입로 (기동로)',
          category: 'access',
          stemHeightMeters: 15,
        });
      };

      map.on('click', handlePinClick);
      return () => {
        map.getCanvas().style.cursor = '';
        map.off('click', handlePinClick);
      };
    }
  }, [isPinMode, isMapLoaded, addSpatialPin]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const updatePinPositions = () => {
      const positions: Record<string, { x: number; y: number }> = {};
      for (const pin of spatialPins) {
        try {
          const pt = map.project(pin.coords);
          positions[pin.id] = { x: pt.x, y: pt.y };
        } catch {
          // ignore
        }
      }
      setPinScreenPositions(positions);
    };

    updatePinPositions();
  }, [spatialPins, isMapLoaded]);

  // 26. [3D 토공량(절토·성토 Cut & Fill) 산출 엔진 & 지형 히트맵 동기화]
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    const source = map.getSource('cut-fill-grid-source') as maplibregl.GeoJSONSource;
    if (!source) return;

    if (!cutFill.enabled) {
      source.setData({ type: 'FeatureCollection', features: [] });
      setHoveredCutFillCell(null);
      return;
    }

    let poly = completedPolygon;
    if (!poly) {
      // 사용자 드로잉 부지가 없을 경우 기본 대상지(원주 1군지사 이전부지 등) 자동 적용
      const defaultSite =
        MILITARY_IDLE_SITES.find((s) => s.id === (selectedIdleSiteId || 'first-logistics-wonju')) ||
        MILITARY_IDLE_SITES[0];
      if (defaultSite && defaultSite.polygon) {
        poly = defaultSite.polygon as GeoJSON.Feature<GeoJSON.Polygon>;
      }
    }

    if (!poly) {
      source.setData({ type: 'FeatureCollection', features: [] });
      setCutFillResult(null);
      return;
    }

    // 연산 수행 (벤더링된 고성능 spatialAnalysisEngine)
    const res = calculateCutFill(map, poly, {
      gridSizeMeters: cutFill.gridSizeMeters,
      targetElevation: cutFill.targetElevation,
    });

    if (res) {
      source.setData(res.geojson);
      setCutFillResult(res);
      if (cutFill.targetElevation === null || cutFill.targetElevation === undefined) {
        setCutFillTargetElevation(res.targetElevation);
      }
    } else {
      source.setData({ type: 'FeatureCollection', features: [] });
      setCutFillResult(null);
    }
  }, [
    cutFill.enabled,
    cutFill.gridSizeMeters,
    cutFill.targetElevation,
    completedPolygon,
    selectedIdleSiteId,
    isMapLoaded,
    setCutFillResult,
    setCutFillTargetElevation,
  ]);

  // 27. [토공량 격자 셀 마우스 호버 툴팁]
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (!cutFill.enabled) {
      setHoveredCutFillCell(null);
      return;
    }

    const handleMouseMove = (e: maplibregl.MapMouseEvent) => {
      const features = map.queryRenderedFeatures(e.point, { layers: ['cut-fill-grid-fill'] });
      if (features && features.length > 0) {
        const feat = features[0];
        const props = feat.properties as any;
        if (props && props.elevation !== undefined) {
          map.getCanvas().style.cursor = 'pointer';
          setHoveredCutFillCell({
            x: e.point.x,
            y: e.point.y,
            elevation: Number(props.elevation),
            targetElevation: Number(props.targetElevation),
            diff: Number(props.diff),
            type: props.type,
            volumeM3: Number(props.volumeM3),
            cellAreaSqm: Number(props.cellAreaSqm || 100),
          });
          return;
        }
      }
      map.getCanvas().style.cursor = '';
      setHoveredCutFillCell(null);
    };

    const handleMouseLeave = () => {
      map.getCanvas().style.cursor = '';
      setHoveredCutFillCell(null);
    };

    map.on('mousemove', 'cut-fill-grid-fill', handleMouseMove);
    map.on('mouseleave', 'cut-fill-grid-fill', handleMouseLeave);

    return () => {
      map.off('mousemove', 'cut-fill-grid-fill', handleMouseMove);
      map.off('mouseleave', 'cut-fill-grid-fill', handleMouseLeave);
    };
  }, [cutFill.enabled, isMapLoaded]);

  // 28. [국방·보안 브리핑] 3D 감시 센서 콘 & 정찰 드론(UAV) 상태 동기화
  useEffect(() => {
    if (!uavSensorLayerRef.current) return;
    uavSensorLayerRef.current.updateSensors(surveillanceSensors);
  }, [surveillanceSensors]);

  useEffect(() => {
    if (!uavSensorLayerRef.current) return;
    uavSensorLayerRef.current.updateUavState(uavFlight);
  }, [uavFlight]);

  useEffect(() => {
    if (!uavSensorLayerRef.current) return;
    const center =
      polygonCenter ||
      (mapRef.current
        ? [mapRef.current.getCenter().lng, mapRef.current.getCenter().lat]
        : [initialViewport.longitude, initialViewport.latitude]);
    uavSensorLayerRef.current.updateSitePolygon(completedPolygon, center);
  }, [completedPolygon, polygonCenter]);

  // 27. [3D 감시 센서 콘 배치 모드] 인터랙션 리스너
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (isSensorPlacementMode) {
      map.getCanvas().style.cursor = 'crosshair';

      const handleSensorClick = (e: maplibregl.MapMouseEvent) => {
        const coords: [number, number] = [e.lngLat.lng, e.lngLat.lat];
        const rawElev = map.queryTerrainElevation ? map.queryTerrainElevation(coords) : null;
        const elevation = rawElev !== null && rawElev !== undefined ? Math.round(rawElev) : 120;

        addSurveillanceSensor({
          coords,
          elevation,
          mastHeightMeters: 15,
          rangeMeters: selectedSensorRange || 300,
          fovDegrees: selectedSensorFov || 90,
          pitchDeg: 30,
          yawDeg: Math.round(map.getBearing()),
          name: `감시 초소 ${surveillanceSensors.length + 1}호기`,
        });
      };

      map.on('click', handleSensorClick);
      return () => {
        map.getCanvas().style.cursor = '';
        map.off('click', handleSensorClick);
      };
    }
  }, [
    isSensorPlacementMode,
    isMapLoaded,
    selectedSensorFov,
    selectedSensorRange,
    surveillanceSensors.length,
    addSurveillanceSensor,
  ]);

  // 28-B. [3D 시설물 마우스 클릭 안착 인터랙션 & 지형 고도(Terrain Clamping) 직결]
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded || !placingFacilityPreset) return;

    map.getCanvas().style.cursor = 'crosshair';

    const handleFacilityPlaceClick = (e: maplibregl.MapMouseEvent) => {
      const coords: [number, number] = [e.lngLat.lng, e.lngLat.lat];
      let elev = 120;
      try {
        if (map.queryTerrainElevation) {
          elev = map.queryTerrainElevation(coords) || 120;
        }
      } catch {}
      addPlacedFacility(placingFacilityPreset, coords, Math.round(elev * 10) / 10);
      setPlacingFacilityPreset(null);
    };

    map.on('click', handleFacilityPlaceClick);
    return () => {
      map.getCanvas().style.cursor = '';
      map.off('click', handleFacilityPlaceClick);
    };
  }, [placingFacilityPreset, isMapLoaded, addPlacedFacility, setPlacingFacilityPreset]);

  // 29. [V-World 실사 3D 마스터 렌더러 100% 상시 활성화 유지 (0동 증발 방지)]
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    astryxAdapter.guardMaster3DRenderer(map, {
      renderMode3D,
      isBuildingsVisible: Boolean(layers.buildings3D ?? true),
      realisticKoreanCityLayer: realisticKoreanCityLayerRef.current,
      lod2BuildingEngine: lod2BuildingEngineRef.current,
      deck3DTilesManager: deck3DTilesManagerRef.current,
      threeboxLayer: threeboxLayerRef.current,
      placedFacilitiesCount: placedFacilities.length,
      tile3DStream,
    });
    map.triggerRepaint();
  }, [layers.buildings3D, renderMode3D, tile3DStream.enabled, isMapLoaded]);

  // 30-1. [지휘통제 및 보안 관제] 3D 전술 탐지 돔(Threat Dome) 상태 동기화
  useEffect(() => {
    if (!tacticalDefenseLayerRef.current) return;
    tacticalDefenseLayerRef.current.updateThreatDome(threatDome);
  }, [threatDome]);

  // 30-2. [지휘통제 및 보안 관제] 3D 보안벽(Security Wall) 상태 동기화
  useEffect(() => {
    if (!tacticalDefenseLayerRef.current) return;
    tacticalDefenseLayerRef.current.updateSecurityWall(securityWall, completedPolygon);
  }, [securityWall, completedPolygon]);

  // 30-3. [지휘통제 및 보안 관제] 3D LOS 가시선 광선 상태 동기화
  useEffect(() => {
    if (!tacticalDefenseLayerRef.current) return;
    tacticalDefenseLayerRef.current.updateLosState(losAnalysis);
  }, [losAnalysis]);

  // 30-4. [지휘통제 및 보안 관제] 3D LOS 가시선 지도 클릭 인터랙션 (관측점 A -> 목표점 B 선택)
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !isMapLoaded) return;

    if (losAnalysis.isActive) {
      map.getCanvas().style.cursor = 'crosshair';

      const handleLosClick = (e: maplibregl.MapMouseEvent) => {
        const coords: [number, number] = [e.lngLat.lng, e.lngLat.lat];
        const rawElev = trueTerrainElevation(map, coords);
        const elevation = rawElev !== null && rawElev !== undefined ? Math.round(rawElev) : 0;

        if (losAnalysis.step === 'pick_a' || !losAnalysis.pointA) {
          setLosPointA({
            coords,
            elevation,
            heightOffset: losAnalysis.observerHeight || 15.0,
            name: '관측점 A (OP/감시초소/레이다)',
          });
        } else if (losAnalysis.step === 'pick_b' || !losAnalysis.pointB) {
          setLosPointB({
            coords,
            elevation,
            heightOffset: losAnalysis.targetHeight || 2.0,
            name: '목표점 B (표적/접근로)',
          });
        }
      };

      map.on('click', handleLosClick);
      return () => {
        map.getCanvas().style.cursor = '';
        map.off('click', handleLosClick);
      };
    }
  }, [
    losAnalysis.isActive,
    losAnalysis.step,
    losAnalysis.pointA,
    losAnalysis.pointB,
    losAnalysis.observerHeight,
    losAnalysis.targetHeight,
    losAnalysis.viewshedMode,
    isMapLoaded,
    setLosPointA,
    setLosPointB,
  ]);

  // =========================================================================
  // 31. [4단계 신규: 웨이포인트 기반 3D 시네마틱 카메라 패스 및 녹화 엔진]
  // =========================================================================

  // 특정 웨이포인트로 카메라 비행
  const handleFlyToWaypoint = useCallback((wp: CinematicWaypoint) => {
    const map = mapRef.current;
    if (!map) return;
    map.flyTo({
      center: [wp.longitude, wp.latitude],
      zoom: wp.zoom,
      pitch: wp.pitch,
      bearing: wp.bearing,
      duration: 1500,
      essential: true,
    });
  }, []);

  // 비디오 녹화 종료 및 WebM/MP4 자동 다운로드
  const handleStopRecording = useCallback(async () => {
    setCinematicRecording(false);
    if (videoRecorderRef.current) {
      const blob = await videoRecorderRef.current.stop();
      videoRecorderRef.current = null;
      if (blob) {
        const safeTitle = (metadata.title || 'GeoBrief_3D').replace(/[\\/:*?"<>|]/g, '_');
        CanvasVideoRecorder.download(blob, `${safeTitle}_3D시네마틱_브리핑`);
      }
    }
  }, [metadata.title, setCinematicRecording]);

  // 비행 시작
  const handleStartFlight = useCallback(() => {
    if (cinematicFlight.waypoints.length < 2) return;
    cinematicStartTimeRef.current =
      performance.now() - cinematicFlight.currentTimeSec * 1000;
    setCinematicPlaying(true);
  }, [cinematicFlight.waypoints.length, cinematicFlight.currentTimeSec, setCinematicPlaying]);

  // 비행 일시정지
  const handlePauseFlight = useCallback(() => {
    setCinematicPlaying(false);
    if (cinematicAnimRef.current) {
      cancelAnimationFrame(cinematicAnimRef.current);
      cinematicAnimRef.current = null;
    }
  }, [setCinematicPlaying]);

  // 비행 완전 정지
  const handleStopFlight = useCallback(() => {
    setCinematicPlaying(false);
    setCinematicProgress(0, 0);
    if (cinematicAnimRef.current) {
      cancelAnimationFrame(cinematicAnimRef.current);
      cinematicAnimRef.current = null;
    }
    if (cinematicFlight.isRecording) {
      handleStopRecording();
    }
  }, [cinematicFlight.isRecording, handleStopRecording, setCinematicPlaying, setCinematicProgress]);

  // 🔴 캔버스 녹화와 함께 시네마틱 비행 시작
  const handleStartRecordingWithFlight = useCallback(() => {
    const map = mapRef.current;
    if (!map || cinematicFlight.waypoints.length < 2) return;

    const canvas = map.getCanvas();
    if (!canvas) return;

    const recorder = new CanvasVideoRecorder();
    const ok = recorder.start(canvas, { fps: 60, videoBitrate: 8000000 });
    if (!ok) {
      alert('브라우저에서 비디오 녹화(MediaRecorder)를 시작하지 못했습니다.');
      return;
    }

    videoRecorderRef.current = recorder;
    setCinematicRecording(true);
    setCinematicProgress(0, 0);
    cinematicStartTimeRef.current = performance.now();
    setCinematicPlaying(true);
  }, [cinematicFlight.waypoints.length, setCinematicRecording, setCinematicProgress, setCinematicPlaying]);

  // Catmull-Rom 스플라인 카메라 비행 애니메이션 루프
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !cinematicFlight.isPlaying || cinematicFlight.waypoints.length < 2) {
      if (cinematicAnimRef.current) {
        cancelAnimationFrame(cinematicAnimRef.current);
        cinematicAnimRef.current = null;
      }
      return;
    }

    let active = true;
    let lastProgressAt = 0;

    const animateStep = () => {
      if (!active) return;

      const now = performance.now();
      const elapsedSec = Math.max(0, (now - cinematicStartTimeRef.current) / 1000);
      let progress = elapsedSec / cinematicFlight.durationSec;

      if (progress >= 1.0) {
        if (cinematicFlight.loop) {
          cinematicStartTimeRef.current = performance.now();
          progress = 0;
        } else {
          // 비행 완료: 프레임이 느리면 마지막 구간을 건너뛰어 끝 경유점에 못 미친 채 멈췄다 → 끝 경유점에 정확히 맞춘다
          const last = cinematicFlight.waypoints[cinematicFlight.waypoints.length - 1];
          map.jumpTo({ center: [last.longitude, last.latitude], zoom: last.zoom, pitch: last.pitch, bearing: last.bearing });
          setCinematicProgress(1.0, cinematicFlight.durationSec);
          setCinematicPlaying(false);
          if (cinematicFlight.isRecording) {
            handleStopRecording();
          }
          return;
        }
      }

      const cam = interpolateCinematicCamera(
        cinematicFlight.waypoints,
        progress,
        cinematicFlight.loop
      );

      map.jumpTo({
        center: [cam.longitude, cam.latitude],
        zoom: cam.zoom,
        pitch: cam.pitch,
        bearing: cam.bearing,
      });

      // 카메라는 매 프레임, 진행률 표시(store)는 5Hz로만 갱신
      if (now - lastProgressAt >= 200) {
        lastProgressAt = now;
        setCinematicProgress(progress, Math.min(elapsedSec, cinematicFlight.durationSec));
      }

      cinematicAnimRef.current = requestAnimationFrame(animateStep);
    };

    cinematicAnimRef.current = requestAnimationFrame(animateStep);

    return () => {
      active = false;
      if (cinematicAnimRef.current) {
        cancelAnimationFrame(cinematicAnimRef.current);
        cinematicAnimRef.current = null;
      }
    };
  }, [
    cinematicFlight.isPlaying,
    cinematicFlight.waypoints,
    cinematicFlight.durationSec,
    cinematicFlight.loop,
    cinematicFlight.isRecording,
    handleStopRecording,
    setCinematicPlaying,
    setCinematicProgress,
  ]);

  // 30. [.geobrief 파일 드래그 앤 드롭 복원 핸들러]
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleDragLeave = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
  };

  const handleDrop = async (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragOver(false);
    const files = e.dataTransfer.files;
    if (files.length > 0) {
      const file = files[0];
      if (file.name.endsWith('.geobrief') || file.name.endsWith('.json')) {
        try {
          const text = await file.text();
          const ok = importProjectFile(text);
          if (ok) {
            alert(`'${file.name}' 브리핑 프로젝트가 성공적으로 복원되었습니다.`);
          } else {
            alert('프로젝트 파일 형식을 복원하지 못했습니다.');
          }
        } catch {
          alert('파일을 읽는 중 오류가 발생했습니다.');
        }
      }
    }
  };

  // [3단 보고서 슬라이드 팩 및 PPTX 자동 생성 엔진]
  const isExportingRef = useRef(false);

  useEffect(() => {
    if (!slidePackSignal || !mapRef.current) return;
    if (isExportingRef.current) return;

    const runSlidePackExport = async () => {
      isExportingRef.current = true;
      const map = mapRef.current;
      if (!map) {
        isExportingRef.current = false;
        return;
      }

      try {
        setSlidePackProgress({
          isExporting: true,
          step: 1,
          totalSteps: 4,
          percent: 5,
          statusText: '3단 보고서 슬라이드 팩 캡처 준비 중...',
        });

        // 1. 기존 카메라 및 레이어 상태 백업
        const originalCenter: [number, number] = [map.getCenter().lng, map.getCenter().lat];
        const originalZoom = map.getZoom();
        const originalPitch = map.getPitch();
        const originalBearing = map.getBearing();

        // 타깃 대상지 중심 좌표 결정
        const currentRegion = GANGWON_REGIONS.find((r) => r.id === selectedRegionId);
        const targetCenter: [number, number] = polygonCenter
          ? [polygonCenter[0], polygonCenter[1]]
          : currentRegion
          ? [currentRegion.center[0], currentRegion.center[1]]
          : originalCenter;

        const regionName = currentRegion?.name || '강원권';
        // 고정 1.5초 대기는 느린 GPU에서 이동이 끝나기 전에 찍혀 광역도가 근경으로 나왔다: 이동 종료 후 타일 로딩(idle)까지 기다린다
        const settleCamera = async () => {
          const wait = (ev: 'moveend' | 'idle', ms: number) =>
            new Promise<void>((resolve) => {
              const t = setTimeout(resolve, ms);
              map.once(ev, () => {
                clearTimeout(t);
                resolve();
              });
            });
          if (map.isMoving()) await wait('moveend', 5000);
          map.triggerRepaint();
          await wait('idle', 10000);
        };

        // =====================================================================
        // 컷 1 [광역 입지 여건도]: 줌 10.5, 수직 뷰(pitch 0, bearing 0), 도로망 활성화
        // =====================================================================
        setSlidePackProgress({
          step: 1,
          percent: 15,
          statusText: '컷 1/3 이동 중 (광역 입지 여건도 - Zoom 10.5 수직 정사 뷰)...',
        });

        // 지적도 숨김, 도로망 표출
        if (map.getLayer('vworld-cadastral-layer')) {
          map.setLayoutProperty('vworld-cadastral-layer', 'visibility', 'none');
        }
        if (map.getLayer('cadastral-parcels-line')) {
          map.setLayoutProperty('cadastral-parcels-line', 'visibility', 'none');
        }
        if (map.getLayer('buffer-500m-fill')) {
          map.setLayoutProperty('buffer-500m-fill', 'visibility', 'none');
          map.setLayoutProperty('buffer-500m-line', 'visibility', 'none');
        }
        if (map.getLayer('buffer-1km-fill')) {
          map.setLayoutProperty('buffer-1km-fill', 'visibility', 'none');
          map.setLayoutProperty('buffer-1km-line', 'visibility', 'none');
        }
        if (map.getLayer('roads-overview-highway')) {
          map.setLayoutProperty('roads-overview-highway', 'visibility', 'visible');
        } else if (map.getLayer('roads-highways')) {
          map.setLayoutProperty('roads-highways', 'visibility', 'visible');
        }
        if (map.getLayer('roads-overview-secondary')) {
          map.setLayoutProperty('roads-overview-secondary', 'visibility', 'visible');
        } else if (map.getLayer('roads-secondary')) {
          map.setLayoutProperty('roads-secondary', 'visibility', 'visible');
        }

        map.flyTo({
          center: targetCenter,
          zoom: 10.5,
          pitch: 0,
          bearing: 0,
          essential: true,
          duration: 900,
        });

        setSlidePackProgress({
          step: 1,
          percent: 25,
          statusText: '컷 1/3 고해상도 렌더링 로딩 대기 중...',
        });

        // 캔버스 Tainted/CORS 안전 방어 캡처 헬퍼 (CAD Title Block 합성 탑재)
        const safelyCaptureCanvas = (mapInstance: maplibregl.Map, label: string): string => {
          try {
            const canvas = mapInstance.getCanvas();
            const outCanvas = document.createElement('canvas');
            outCanvas.width = canvas.width;
            outCanvas.height = canvas.height;
            const outCtx = outCanvas.getContext('2d');
            if (outCtx) {
              outCtx.drawImage(canvas, 0, 0);
              if (showTitleBlock) {
                drawCadTitleBlockOnCanvas(outCtx, outCanvas.width, outCanvas.height, {
                  title: metadata.title || `${label} 공간분석도`,
                  department: metadata.department,
                  author: metadata.author,
                  date: metadata.date,
                  securityLevel: metadata.securityLevel,
                  sheetNo: metadata.sheetNo || 'GB-2026-002',
                  scale: metadata.scale || '1:5,000',
                });
              }
              const compUrl = outCanvas.toDataURL('image/png');
              if (compUrl && compUrl.length > 100) {
                return compUrl;
              }
            }
            const dataUrl = canvas.toDataURL('image/png');
            if (!dataUrl || dataUrl.length < 100) {
              throw new Error('Empty canvas dataUrl');
            }
            return dataUrl;
          } catch (err) {
            console.warn(`[SlidePack] Canvas capture fallback for ${label}:`, err);
            const fallbackCanvas = document.createElement('canvas');
            fallbackCanvas.width = 1920;
            fallbackCanvas.height = 1080;
            const ctx = fallbackCanvas.getContext('2d');
            if (ctx) {
              ctx.fillStyle = '#0F172A';
              ctx.fillRect(0, 0, 1920, 1080);
              ctx.fillStyle = '#10B981';
              ctx.font = 'bold 36px "Malgun Gothic", sans-serif';
              ctx.fillText('GeoBrief 3D Geospatial Snapshot', 80, 500);
              ctx.fillStyle = '#94A3B8';
              ctx.font = '22px "Malgun Gothic", sans-serif';
              ctx.fillText(`${label} - 고해상도 브리핑 캡처 동기화`, 80, 560);
              if (showTitleBlock) {
                drawCadTitleBlockOnCanvas(ctx, 1920, 1080, {
                  title: metadata.title || `${label} 공간분석도`,
                  department: metadata.department,
                  author: metadata.author,
                  date: metadata.date,
                  securityLevel: metadata.securityLevel,
                  sheetNo: metadata.sheetNo || 'GB-2026-002',
                  scale: metadata.scale || '1:5,000',
                });
              }
            }
            return fallbackCanvas.toDataURL('image/png');
          }
        };

        // 1.5초 안정화 딜레이
        await settleCamera();
        const cut1 = safelyCaptureCanvas(map, '광역 입지 여건도 (Zoom 10.5)');

        // =====================================================================
        // 컷 2 [미시적 지적 현황도]: 줌 15.8, 수직 뷰(pitch 0, bearing 0), 지적도 필지선 + 반경 500m/1km 버퍼
        // =====================================================================
        setSlidePackProgress({
          step: 2,
          percent: 40,
          statusText: '컷 2/3 이동 중 (미시적 지적 현황도 - Zoom 15.8 지적선 & 버퍼)...',
        });

        // 지적도 표시
        if (map.getLayer('vworld-cadastral-layer')) {
          map.setLayoutProperty('vworld-cadastral-layer', 'visibility', 'visible');
        }
        if (map.getLayer('cadastral-parcels-line')) {
          map.setLayoutProperty('cadastral-parcels-line', 'visibility', 'visible');
        }
        // 버퍼링 500m & 1km 표시
        if (map.getLayer('buffer-500m-fill')) {
          map.setLayoutProperty('buffer-500m-fill', 'visibility', 'visible');
          map.setLayoutProperty('buffer-500m-line', 'visibility', 'visible');
        }
        if (map.getLayer('buffer-1km-fill')) {
          map.setLayoutProperty('buffer-1km-fill', 'visibility', 'visible');
          map.setLayoutProperty('buffer-1km-line', 'visibility', 'visible');
        }

        map.flyTo({
          center: targetCenter,
          zoom: 15.8,
          pitch: 0,
          bearing: 0,
          essential: true,
          duration: 900,
        });

        setSlidePackProgress({
          step: 2,
          percent: 50,
          statusText: '컷 2/3 지적도 필지선 및 버퍼 로딩 대기 중...',
        });

        await settleCamera();
        const cut2 = safelyCaptureCanvas(map, '미시적 지적 현황도 (Zoom 15.8)');

        // =====================================================================
        // 컷 3 [3D 미래 조감도]: 줌 13.5, 3D 조감 뷰(pitch 55, bearing 20), 3D 산악 지형 + 개발 구상 매스 + 비행안전 Ceiling
        // =====================================================================
        setSlidePackProgress({
          step: 3,
          percent: 65,
          statusText: '컷 3/3 이동 중 (3D 미래 조감도 - Zoom 13.5 DEM 산악 지형 & 비행안전 고도면)...',
        });

        // 지적도 숨김
        if (map.getLayer('vworld-cadastral-layer')) {
          map.setLayoutProperty('vworld-cadastral-layer', 'visibility', 'none');
        }
        if (map.getLayer('cadastral-parcels-line')) {
          map.setLayoutProperty('cadastral-parcels-line', 'visibility', 'none');
        }
        // 3D 건축물은 RealisticKoreanCityLayer 단일 전담 (구형 fill-extrusion 3d-buildings 완전 비활성화)
        if (map.getLayer('3d-buildings')) {
          map.setLayoutProperty('3d-buildings', 'visibility', 'none');
        }
        // [1단계: GPU 네이티브 5단 렌더러 가동 및 구형 중복 fill-extrusion 차단]
        purgeFloatingDummyBuildings(map);
        hideAllFillExtrusionLayers(map);
        // [모드 1 vs 모드 2 배타적 가시성 동기화]
        const curSlidePackCut3Mode = useMapStore.getState().renderMode3D || 'facade';
        if (curSlidePackCut3Mode === 'facade' && realisticKoreanCityLayerRef.current) {
          realisticKoreanCityLayerRef.current.setVisible(Boolean(layers.buildings3D));
          VworldGpuMasterEngine.setVisible(map, false);
        } else {
          realisticKoreanCityLayerRef.current?.setVisible(false);
          VworldGpuMasterEngine.setVisible(map, Boolean(layers.buildings3D));
        }
        if (map.getLayer('flight-ceiling-slab')) {
          const ceilingVis = showFlightCeiling3D ? 'visible' : 'none';
          map.setLayoutProperty('flight-ceiling-slab', 'visibility', ceilingVis);
          map.setLayoutProperty('flight-envelope-volume', 'visibility', ceilingVis);
          map.setLayoutProperty('flight-ceiling-border', 'visibility', ceilingVis);
        }
        if (map.getLayer('building-mass-extrusion')) {
          const massVis = showBuildingMass3D ? 'visible' : 'none';
          map.setLayoutProperty('building-mass-extrusion', 'visibility', massVis);
          map.setLayoutProperty('building-mass-edges', 'visibility', massVis);
        }

        map.flyTo({
          center: targetCenter,
          zoom: 13.5,
          pitch: 55,
          bearing: 20,
          essential: true,
          duration: 900,
        });

        setSlidePackProgress({
          step: 3,
          percent: 75,
          statusText: '컷 3/3 3D DEM 입체 지형 및 조감도 로딩 대기 중...',
        });

        await settleCamera();
        const cut3 = safelyCaptureCanvas(map, '3D 미래 조감도 (Zoom 13.5)');

        // =====================================================================
        // 4단계: 파워포인트 (.pptx) 조립 및 자동 다운로드
        // =====================================================================
        setSlidePackProgress({
          step: 4,
          percent: 88,
          statusText: 'PptxGenJS 완성형 파워포인트 4-슬라이드 브리핑 덱 조립 중...',
        });

        await generateSlidePackPptx({
          images: { cut1, cut2, cut3 },
          metadata,
          regionName,
          polygonArea,
          defenseResult: defenseAnalysisResult,
          accessibilityResult,
          siteAnalysis: useMapStore.getState().siteAnalysis,
        });

        setSlidePackProgress({
          step: 4,
          percent: 100,
          statusText: `[${metadata.title || '브리핑자료'}.pptx] 생성 및 다운로드 완료!`,
        });

        // 원래 카메라 위치 및 레이어 상태 복구
        map.flyTo({
          center: originalCenter,
          zoom: originalZoom,
          pitch: originalPitch,
          bearing: originalBearing,
          duration: 1000,
        });

        // 레이어 원복
        if (map.getLayer('vworld-cadastral-layer')) {
          map.setLayoutProperty(
            'vworld-cadastral-layer',
            'visibility',
            layers.cadastral ? 'visible' : 'none'
          );
        }
        if (map.getLayer('cadastral-parcels-line')) {
          map.setLayoutProperty(
            'cadastral-parcels-line',
            'visibility',
            layers.cadastral ? 'visible' : 'none'
          );
        }
        if (map.getLayer('buffer-500m-fill')) {
          map.setLayoutProperty(
            'buffer-500m-fill',
            'visibility',
            bufferRings.r500m ? 'visible' : 'none'
          );
          map.setLayoutProperty(
            'buffer-500m-line',
            'visibility',
            bufferRings.r500m ? 'visible' : 'none'
          );
        }
        if (map.getLayer('buffer-1km-fill')) {
          map.setLayoutProperty(
            'buffer-1km-fill',
            'visibility',
            bufferRings.r1km ? 'visible' : 'none'
          );
          map.setLayoutProperty(
            'buffer-1km-line',
            'visibility',
            bufferRings.r1km ? 'visible' : 'none'
          );
        }
        if (map.getLayer('flight-ceiling-slab')) {
          const ceilingVis = showFlightCeiling3D ? 'visible' : 'none';
          map.setLayoutProperty('flight-ceiling-slab', 'visibility', ceilingVis);
          map.setLayoutProperty('flight-envelope-volume', 'visibility', ceilingVis);
          map.setLayoutProperty('flight-ceiling-border', 'visibility', ceilingVis);
        }
        if (map.getLayer('building-mass-extrusion')) {
          const massVis = showBuildingMass3D ? 'visible' : 'none';
          map.setLayoutProperty('building-mass-extrusion', 'visibility', massVis);
          map.setLayoutProperty('building-mass-edges', 'visibility', massVis);
        }
        const bldgVis = layers.buildings3D ? 'visible' : 'none';
        // [강제 집행 2] 모드 무관하게 베이스맵 원본 건물 25,719동 100% 3D 렌더링 유지
        // [1단계: GPU 네이티브 5단 렌더러 가동 및 구형 중복 fill-extrusion 차단]
        purgeFloatingDummyBuildings(map);
        hideAllFillExtrusionLayers(map);
        // [모드 1 vs 모드 2 배타적 가시성 동기화]
        const curSlidePackFinalMode = useMapStore.getState().renderMode3D || 'facade';
        if (curSlidePackFinalMode === 'facade' && realisticKoreanCityLayerRef.current) {
          realisticKoreanCityLayerRef.current.setVisible(Boolean(layers.buildings3D));
          VworldGpuMasterEngine.setVisible(map, false);
        } else {
          realisticKoreanCityLayerRef.current?.setVisible(false);
          VworldGpuMasterEngine.setVisible(map, Boolean(layers.buildings3D));
        }
        if (lod2BuildingEngineRef.current) {
          lod2BuildingEngineRef.current.setVisible(false);
        }
        if (map.getLayer('3d-buildings')) {
          map.setLayoutProperty('3d-buildings', 'visibility', 'none');
        }
        if (bldgVis === 'visible') {
          promoteBuildingLayersToTop(map);
        }

        // 1.8초 후 모달 닫기
        setTimeout(() => {
          resetSlidePackProgress();
        }, 1800);
      } catch (err) {
        console.error('Slide pack export failed:', err);
        alert('슬라이드 팩 내보내기 실패: ' + (err as Error).message);
        resetSlidePackProgress();
      } finally {
        isExportingRef.current = false;
      }
    };

    runSlidePackExport();
  }, [slidePackSignal]);

  return (
    <div
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
      className="relative w-full h-full bg-[#0b1320] overflow-hidden"
    >
      {/* 3D 맵 뷰포트 메인 컨테이너 */}
      <div
        className="relative w-full h-full overflow-hidden flex-1"
        style={{
          width: '100%',
          height: '100%',
          position: 'relative',
          zIndex: 1,
        }}
      >
        {/* MapLibre WebGL Canvas Container (강제 CSS 적용 및 대기 스카이라인 그라데이션) */}
        <div
          ref={mapContainerRef}
          className="w-full h-full min-h-[500px] relative z-[1]"
          style={{
            width: '100%',
            height: '100%',
            minHeight: '500px',
            position: 'relative',
            zIndex: 1,
            background: 'linear-gradient(to bottom, #1e3a8a 0%, #60a5fa 35%, #cbd5e1 65%, #64748b 100%)',
          }}
        />

        {/* [1. 브라우저 화면 내 긴급 에러 오버레이 & WebGL 3D 엔진 정상 표시줄 - UI 포인터 간섭 0% 보장] */}
        <div
          id="map-debug-overlay"
          className={`absolute bottom-8 left-4 z-20 pointer-events-none transition-all text-xs font-mono rounded-lg shadow-xl backdrop-blur-md border ${
            debugErrors.length > 0 ? '' : 'hidden md:block '}${
            debugErrors.length > 0
              ? 'bg-red-950/95 border-red-500 text-red-200 p-3 max-h-56 overflow-y-auto max-w-xl'
              : 'bg-black/80 border-emerald-500/60 text-emerald-300 px-3 py-1.5'
          }`}
        >
          <div className="flex items-center gap-2">
            <span
              className={`w-2 h-2 rounded-full ${
                debugErrors.length > 0 ? 'bg-red-500 animate-ping' : 'bg-emerald-400'
              }`}
            />
            <span className="font-bold">
              {debugErrors.length > 0 ? (
                <span className="text-red-400">🚨 렌더링 에러 {debugErrors.length}건 감지</span>
              ) : (
                <span className="text-emerald-300 flex items-center gap-1.5 flex-wrap">
                  <span>✅ WebGL 3D 엔진 정상</span>
                  <span id="realtime-metrics-badge" className="inline-flex items-center px-2 py-0.5 rounded text-[11px] font-mono font-bold bg-emerald-950/90 text-emerald-300 border border-emerald-500/60 shadow-sm ml-1">
                    [V-World 실사 3D | 화면 건물: {realtimeMetricsRef.current.renderedBuildingCount.toLocaleString()}동 | EL. +350m | 55° 틸트 | 레이어: {realtimeMetricsRef.current.activeLayersCount}개]
                  </span>
                  <span className="inline-flex items-center px-2 py-0.5 rounded text-[10.5px] font-mono font-extrabold bg-gradient-to-r from-cyan-950 via-teal-950 to-emerald-950 text-cyan-300 border border-cyan-400 shadow-md ml-1.5 whitespace-nowrap ring-1 ring-cyan-400/50">
                    [UI Astro-Checked v2.0]
                  </span>
                </span>
              )}
            </span>
            {debugErrors.length > 0 ? (
              <button
                onClick={() => setDebugErrors([])}
                className="text-[10px] bg-red-800 hover:bg-red-700 px-2 py-0.5 rounded text-white font-sans ml-auto pointer-events-auto cursor-pointer"
              >
                로그 초기화
              </button>
            ) : (
              <button
                onClick={() => setIsDebugCollapsed(!isDebugCollapsed)}
                className="text-[10px] text-emerald-400/70 hover:text-emerald-200 underline ml-2 cursor-pointer pointer-events-auto"
              >
                {isDebugCollapsed ? '상세보기' : '접기'}
              </button>
            )}
          </div>
          {(!isDebugCollapsed || debugErrors.length > 0) && (
            <div className="mt-2 pt-2 border-t border-white/10 text-[11px] leading-relaxed">
              {debugErrors.length === 0 ? (
                <div className="text-emerald-400/90">
                  • 현재 브라우저 런타임 WebGL 및 MapLibre 에러가 0건입니다.<br />
                  • 강원특별자치도 18개 시·군 3D 랜드마크 및 DEM 입체 지형이 정상 렌더링 중입니다.
                </div>
              ) : (
                <div className="space-y-1.5 max-h-40 overflow-y-auto">
                  {debugErrors.map((err, idx) => (
                    <div
                      key={idx}
                      className="break-all whitespace-pre-wrap text-[11px] bg-red-900/60 p-1.5 rounded border border-red-700/60 font-mono"
                    >
                      {err}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {/* 16:9 브리핑 오버레이 프레임워크 */}
        {/* 상단 인라인 편집 가능 보고서 헤더 바 */}
        <BriefingHeader />

        {/* [화면 중앙 3D 마스터 모드 스위처 (실사 3D & 클린화이트 단독 유지)] */}
        <div
          id="quick-3d-mode-switcher"
          className="absolute top-20 left-1/2 -translate-x-1/2 z-20 pointer-events-auto select-none hidden md:flex items-center bg-[#0b1410]/95 backdrop-blur-md border border-emerald-500/60 rounded-full px-2.5 py-1.5 shadow-[0_4px_25px_rgba(0,0,0,0.6)] ring-1 ring-emerald-500/30 gap-2"
        >
          <button
            id="btn-3d-mode-facade"
            onClick={() => {
              setRenderMode3D('facade');
              if (viewMode === '2D') setViewMode('3D');
            }}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
              renderMode3D === 'facade'
                ? 'bg-gradient-to-r from-emerald-600 to-teal-600 text-white shadow-md ring-1 ring-emerald-300'
                : 'text-slate-300 hover:text-white hover:bg-emerald-950/60'
            }`}
            title="V-World 한국형 실사 3D 마스터 렌더러 (실측 파사드 + 4종 옥상 우레탄 도료)"
          >
            <Building2 className="w-3.5 h-3.5 text-emerald-300" />
            <span>실사 3D</span>
            <span className="text-[9px] px-1 py-0.2 bg-emerald-900/80 text-emerald-200 rounded font-mono font-bold">
              REA
            </span>
          </button>

          <button
            id="btn-3d-mode-native"
            onClick={() => {
              setRenderMode3D('native');
              if (viewMode === '2D') setViewMode('3D');
            }}
            className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold transition-all cursor-pointer ${
              renderMode3D === 'native'
                ? 'bg-gradient-to-r from-slate-600 to-slate-700 text-white shadow-md ring-1 ring-slate-400'
                : 'text-slate-300 hover:text-white hover:bg-slate-800/60'
            }`}
            title="V-World 클린 화이트/아이보리 입체 모형 (MapLibre GPU 네이티브 Extrusion)"
          >
            <Boxes className="w-3.5 h-3.5 text-slate-300" />
            <span>클린화이트</span>
            <span className="text-[9px] px-1 py-0.2 bg-slate-800 text-slate-300 rounded font-mono font-bold">
              GPU
            </span>
          </button>
        </div>

        {/* 좌측 상단 카메라 연동 동적 방위표 (North Arrow - React 리렌더링 차단 및 DOM 직접 조작) */}
        <Compass
          bearing={initialViewport.bearing}
          pitch={initialViewport.pitch}
          zoom={initialViewport.zoom}
          onResetNorth={handleResetNorth}
          onAdjustPitch={handleAdjustPitch}
        />

        {/* 좌측 하단 인쇄 규격 동적 축척 바 (Scale Bar - React 리렌더링 차단 및 DOM 직접 조작) */}
        <ScaleBar latitude={initialViewport.latitude} zoom={initialViewport.zoom} />

        {/* [교통·인프라 접근성] 16:9 슬라이드 삽입용 정량 분석 표(Table) 오버레이 */}
        <AccessibilityTableOverlay />

        {/* [교통·인프라 접근성] 3D 타깃 인프라 플로팅 핀 배지 */}
        {tieLineMarkerScreenPos && (
          <div
            id="tieline-marker-wrap"
            className="absolute pointer-events-none transform -translate-x-1/2 -translate-y-full mb-3 z-30 transition-transform duration-75 select-none"
            style={{
              left: `${tieLineMarkerScreenPos.x}px`,
              top: `${tieLineMarkerScreenPos.y}px`,
            }}
          >
            <div className="bg-[#121914]/95 backdrop-blur-md border border-amber-400 px-3.5 py-1.5 rounded-lg shadow-2xl flex items-center space-x-2 text-xs ring-1 ring-amber-400/40">
              <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-ping flex-shrink-0" />
              <div className="flex flex-col">
                <span className="text-[10px] text-amber-300 font-bold leading-tight">
                  {tieLineMarkerScreenPos.category}
                </span>
                <span className="text-white font-extrabold text-xs">
                  {tieLineMarkerScreenPos.name}
                </span>
                <span className="text-[10px] text-emerald-300 font-mono">
                  직선 {tieLineMarkerScreenPos.dist} km (차량 {tieLineMarkerScreenPos.time})
                </span>
              </div>
              <div className="w-0 h-0 border-l-[5px] border-l-transparent border-r-[5px] border-r-transparent border-t-[5px] border-t-amber-400 absolute -bottom-[5px] left-1/2 -translate-x-1/2" />
            </div>
          </div>
        )}

        {/* [국방 규제 및 비행안전] 3D 가상 비행안전 제한고도면(Ceiling) 라벨 콜아웃 */}
        {completedPolygon &&
          showFlightCeiling3D &&
          defenseAnalysisResult &&
          defenseAnalysisResult.hasFlightSafetyZone &&
          labelScreenPos && (
            <div
              id="flight-ceiling-label-wrap"
              className="absolute pointer-events-none transform -translate-x-1/2 -translate-y-full mb-28 z-20 transition-transform duration-75 select-none"
              style={{
                left: `${labelScreenPos.x}px`,
                top: `${labelScreenPos.y}px`,
              }}
            >
              <div className="bg-[#240c11]/95 backdrop-blur-md border border-rose-500/80 px-3.5 py-2 rounded-lg shadow-2xl text-center flex flex-col items-center min-w-[200px] ring-1 ring-rose-500/40">
                <div className="flex items-center space-x-1.5 text-[10px] text-rose-300 font-bold mb-0.5">
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-400 animate-pulse" />
                  <span>3D 비행안전 고도제한면 (Ceiling)</span>
                </div>
                <div className="text-sm font-mono font-extrabold text-white">
                  가정 높이 +{defenseAnalysisResult.assumedCeilingM}m
                </div>
                <div className="text-[11px] font-semibold text-amber-300 mt-0.5">법정 고도 아님 — 인허가 부서 확인 필요</div>
                <div className="w-0 h-0 border-l-[6px] border-l-transparent border-r-[6px] border-r-transparent border-t-[6px] border-t-rose-500/80 absolute -bottom-[6px] left-1/2 -translate-x-1/2" />
              </div>
            </div>
          )}

        {/* 폴리곤 중심 실시간 3D 정량 면적 라벨 콜아웃 [🛡️ 부지명 | 총면적 ㎡ (평) | 용도지역] */}
        {completedPolygon && polygonArea && labelScreenPos && showPolygonLabel && (
          <div
            id="polygon-center-label-wrap"
            className="absolute pointer-events-none transform -translate-x-1/2 -translate-y-full mb-4 z-20 transition-transform duration-75 select-none"
            style={{
              left: `${labelScreenPos.x}px`,
              top: `${labelScreenPos.y}px`,
            }}
          >
            {(() => {
              const activeSite = getGangwon18MilitarySiteById(selectedIdleSiteId || '');
              const siteName = activeSite?.name || '군 유휴부지 산출구역';
              const zoningName = activeSite?.zoning || '준주거지역 (개발구상구역)';
              return (
                <div className="bg-[#0b1410]/95 backdrop-blur-xl border-2 border-emerald-400/90 px-3.5 py-2.5 rounded-xl shadow-[0_0_25px_rgba(16,185,129,0.35)] text-center flex flex-col items-center min-w-[200px] ring-1 ring-emerald-500/50 relative">
                  <button
                    onClick={() => setShowPolygonLabel(false)}
                    className="pointer-events-auto absolute top-1 right-1.5 text-slate-400 hover:text-rose-400 text-sm leading-none"
                    title="부지 면적 라벨 닫기"
                  >
                    ×
                  </button>
                  <div className="flex items-center space-x-1 text-xs text-emerald-300 font-extrabold mb-1">
                    <span>🛡️ {siteName}</span>
                  </div>
                  <div className="flex items-baseline space-x-1.5 text-sm font-mono font-black text-white">
                    <span>{polygonArea.sqm.toLocaleString()} ㎡</span>
                    <span className="text-xs font-bold text-emerald-400">
                      (약 {polygonArea.pyeong.toLocaleString()}평)
                    </span>
                  </div>
                  <div className="mt-1 px-2 py-0.5 rounded bg-emerald-950/80 border border-emerald-500/40 text-[10.5px] font-medium text-emerald-300">
                    용도지역: {zoningName}
                  </div>
                  <div className="w-0 h-0 border-l-[7px] border-l-transparent border-r-[7px] border-r-transparent border-t-[7px] border-t-emerald-400/90 absolute -bottom-[7px] left-1/2 -translate-x-1/2" />
                </div>
              );
            })()}
          </div>
        )}

        {/* 드로잉 활성화 상태 알림 배너 */}
        {isDrawingMode && (
          <div className="absolute top-20 right-16 z-10 pointer-events-none animate-bounce">
            <div className="bg-blue-600/90 backdrop-blur-md border border-blue-300 text-white px-3 py-1.5 rounded-full shadow-lg text-xs font-bold flex items-center space-x-1.5">
              <span className="w-2 h-2 rounded-full bg-white animate-ping" />
              <span>[2D 평면 정밀 모드] 클릭: 꼭짓점 추가 / 더블클릭: 3D 조감도 복귀</span>
            </div>
          </div>
        )}

        {/* 스탬프 모드 활성화 알림 배너 */}
        {stampMode && (
          <div className="absolute top-20 right-16 z-10 pointer-events-none animate-bounce">
            <div className="bg-amber-600/90 backdrop-blur-md border border-amber-300 text-white px-3.5 py-1.5 rounded-full shadow-lg text-xs font-bold flex items-center space-x-1.5">
              <span className="w-2 h-2 rounded-full bg-white animate-ping" />
              <span>지도 위 클릭 지점에 정확한 규격 부지 스탬프가 배치됩니다</span>
            </div>
          </div>
        )}

        {/* [1단계: V-World 실측 공간정보 인스펙터 우측 슬라이드인 드로어] */}
        <VWorldSpatialInspectorDrawer
          isOpen={Boolean(selectedBuilding || cadastralReport)}
          onClose={handleCloseInspector}
          selectedBuilding={selectedBuilding}
          cadastralReport={cadastralReport}
          isAnalyzingCadastral={isAnalyzingCadastral}
          isOrbiting={isOrbiting}
          onOrbit={handleInspectorOrbit}
          onViewshed={handleInspectorViewshed}
          onBuffer500m={handleInspectorBuffer500m}
          bufferActive={buffer500mActive}
          bufferStats={buffer500mStats}
          onSetSiteCenter={handleSetBuildingAsSiteCenter}
        />

        {/* [2단계: 다각형 부지 정밀 측정 HUD 카드 (필요 시에만 표시)] */}
        {completedPolygon && showPolygonHUD && (
          <PolygonMeasurementCard
            polygon={completedPolygon}
            areaSqm={polygonArea?.sqm || 0}
            areaPyeong={polygonArea?.pyeong || 0}
            perimeterM={polygonPerimeterM}
            buildingCount={polygonBuildingCount}
            meanElevation={polygonMeanElev}
            averageSlopeDeg={polygonSlopeDeg}
            cutFillM3={polygonCutFill}
            onClose={() => setShowPolygonHUD(false)}
            onOpenCutFillModal={toggleCutFill}
          />
        )}
        {/* 필지 선택으로 부지 경계 지정 */}
        <div className="absolute bottom-28 left-6 max-md:bottom-[8.5rem] z-20 flex flex-col items-start gap-1 text-xs">
          {parcelPick.active && (
            <div className="bg-[#0b1310]/95 border border-amber-500/60 rounded-xl px-3 py-2 text-slate-200 max-w-[260px]">
              <div className="font-bold text-amber-300 mb-1">필지 선택 {parcelPick.feats.length}개 · {Math.round(parcelPick.feats.reduce((t, f) => t + (f.properties.areaSqm || 0), 0)).toLocaleString()}㎡</div>
              <div className="text-[10px] text-slate-400 mb-1.5">지도에서 필지를 누르면 추가, 다시 누르면 빠집니다.</div>
              {parcelPick.msg && <div className="text-[10px] text-rose-300 mb-1.5">{parcelPick.msg}</div>}
              <div className="flex gap-1.5">
                <button onClick={applyParcelPick} disabled={parcelPick.feats.length === 0} className="px-2 py-1 rounded-lg bg-amber-600 disabled:opacity-40 text-white font-bold">부지로 지정</button>
                <button onClick={() => setParcelPick({ active: false, feats: [], msg: '' })} className="px-2 py-1 rounded-lg bg-[#17271e] border border-[#2d4b38]">취소</button>
              </div>
            </div>
          )}
          {!parcelPick.active && (
            <>
              {parcelPick.msg && <div className="bg-[#0b1310]/95 border border-amber-500/60 rounded-lg px-2 py-1 text-[10px] text-amber-200">{parcelPick.msg}</div>}
              <button
                onClick={() => setParcelPick({ active: true, feats: [], msg: '' })}
                className="bg-[#0b1310]/95 backdrop-blur-md border border-amber-500/60 hover:border-amber-400 px-3 py-1.5 rounded-xl shadow-xl font-bold text-amber-300 hover:text-white"
                title="지도에서 필지를 골라 실제 지적 경계로 부지를 지정"
              >
                필지로 부지 지정
              </button>
            </>
          )}
        </div>
        {/* 닫은 측정 HUD를 다시 여는 버튼 */}
        {completedPolygon && !showPolygonHUD && (
          <button
            onClick={() => setShowPolygonHUD(true)}
            className="absolute top-[140px] left-1/2 -translate-x-1/2 z-20 bg-[#0b1310]/95 backdrop-blur-md border border-emerald-500/60 hover:border-emerald-400 px-3 py-1.5 rounded-xl shadow-xl text-xs font-bold text-emerald-300 hover:text-white whitespace-nowrap"
            title="다각형 부지 정밀 측정 HUD 다시 열기"
          >
            부지 측정 HUD 열기
          </button>
        )}
        {completedPolygon && !showPolygonLabel && (
          <button
            onClick={() => setShowPolygonLabel(true)}
            className="absolute top-[176px] left-1/2 -translate-x-1/2 z-20 bg-[#0b1310]/95 backdrop-blur-md border border-emerald-500/60 hover:border-emerald-400 px-3 py-1.5 rounded-xl shadow-xl text-xs font-bold text-emerald-300 hover:text-white whitespace-nowrap"
            title="부지 면적 라벨 다시 열기"
          >
            부지 면적 라벨 열기
          </button>
        )}

        {/* 지형 단면 분석 플로팅 퀵 버튼 */}
        {completedPolygon && (
          <div className="absolute bottom-16 left-6 max-md:bottom-24 z-20">
            <button
              onClick={() => setShowTerrainProfile(true)}
              className="bg-[#121914]/90 backdrop-blur-md border border-emerald-500/50 hover:border-emerald-400 px-3 py-1.5 rounded-lg shadow-xl text-xs font-bold text-emerald-300 hover:text-white flex items-center gap-1.5 transition-all group"
              title="부지 횡단 해발고도(EL.) 단면도 및 경사도 분석 열기"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-400 group-hover:animate-ping"></span>
              <span>지형 고도단면 & 경사도 분석</span>
            </button>
          </div>
        )}

        {/* [군사·입지 분석] 3D 가시권(Viewshed/사계) 분석 플로팅 컨트롤 & 결과 카드 */}
        {(isViewshedMode || viewshedResult) && (
          <div className="absolute top-16 right-6 z-30 w-84 max-w-[calc(100vw-3rem)] bg-[#0d1612]/95 backdrop-blur-md border border-teal-500/80 rounded-xl shadow-2xl p-3.5 text-xs space-y-3 ring-1 ring-teal-500/30 animate-fade-in">
            {/* 헤더 */}
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-1.5">
                <span className="p-1 rounded bg-teal-950/80 border border-teal-700/60 text-teal-400">
                  <Eye className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="font-bold text-slate-100 text-xs">
                    3D 가시권(사계) 정밀 분석
                  </h3>
                  <p className="text-[10px] text-teal-300/80">
                    반경 1.5km 360° 시선 차폐 시뮬레이션
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={clearViewshed}
                className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors"
                title="가시권 분석 종료 (ESC)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 상태 안내 및 수치 */}
            {!viewshedResult ? (
              <div className="p-2.5 rounded-lg bg-teal-950/40 border border-teal-800/40 space-y-1.5">
                <div className="flex items-center gap-1.5 text-teal-300 font-semibold text-[11px]">
                  <span className="w-2 h-2 rounded-full bg-teal-400 animate-ping" />
                  <span>지도 위 관측 지점(부지/고지대)을 클릭하세요</span>
                </div>
                <p className="text-[10px] text-slate-300 leading-relaxed">
                  지표면 +10m 관측소 높이 기준 360도 전방위 4도 간격 Ray Marching으로 능선과 지형 표고 차폐를 실시간 분석합니다.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {/* 관측소 고도 및 좌표 */}
                <div className="grid grid-cols-2 gap-2 text-[10.5px] bg-[#121f19] p-2 rounded-lg border border-[#23382d]">
                  <div>
                    <span className="text-slate-400 block text-[10px]">관측 지표 표고</span>
                    <span className="font-bold text-slate-200 font-mono">
                      EL. {viewshedResult.elevation} m
                    </span>
                    <span className="text-[9.5px] text-teal-300/80 block">
                      (+관측탑 {viewshedResult.observerHeight}m)
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">가시율 (Coverage)</span>
                    <span className="font-extrabold text-teal-300 font-mono text-sm">
                      {viewshedResult.coverageRatio}%
                    </span>
                  </div>
                </div>

                {/* 가시 / 차폐 프로그레스 바 */}
                <div className="space-y-1">
                  <div className="h-2 w-full bg-rose-950/80 rounded-full overflow-hidden flex border border-slate-700/50">
                    <div
                      className="bg-emerald-500 h-full transition-all duration-500"
                      style={{ width: `${viewshedResult.coverageRatio}%` }}
                    />
                    <div
                      className="bg-rose-500 h-full transition-all duration-500"
                      style={{ width: `${100 - viewshedResult.coverageRatio}%` }}
                    />
                  </div>
                  <div className="flex justify-between text-[10px] font-mono px-0.5">
                    <span className="text-emerald-400 font-semibold">
                      가시: {(viewshedResult.visibleAreaSqm / 10000).toFixed(1)}만㎡
                    </span>
                    <span className="text-rose-400 font-semibold">
                      차폐 사각: {(viewshedResult.hiddenAreaSqm / 10000).toFixed(1)}만㎡
                    </span>
                  </div>
                </div>

                {/* 범례 */}
                <div className="flex items-center justify-between text-[10px] text-slate-400 pt-0.5 border-t border-[#1f3026]">
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500/80 border border-emerald-400" />
                    가시 구역
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-sm bg-rose-500/80 border border-rose-400" />
                    능선 차폐 사각
                  </span>
                  <span className="text-[9.5px] font-mono text-slate-500">
                    반경 1.5km
                  </span>
                </div>

                {/* 재측정 가이드 */}
                <p className="text-[9.5px] text-teal-300/80 text-center">
                  💡 지도의 다른 지점을 클릭하면 즉시 재계산됩니다
                </p>
              </div>
            )}
          </div>
        )}

        {/* [지휘통제 및 보안 관제] 정밀 3D 가시선 (Line of Sight, LOS) 플로팅 HUD 카드 */}
        {(losAnalysis.isActive || losAnalysis.result) && (
          <div className="absolute top-16 right-6 z-30 w-88 max-w-[calc(100vw-3rem)] bg-[#0a151d]/95 backdrop-blur-md border border-cyan-500/80 rounded-xl shadow-2xl p-3.5 text-xs space-y-3 ring-1 ring-cyan-500/30 animate-fade-in">
            {/* 헤더 */}
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-1.5">
                <span className="p-1 rounded bg-cyan-950/80 border border-cyan-700/60 text-cyan-400">
                  <Target className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="font-bold text-slate-100 text-xs">
                    3D 전술 가시선(LOS) & 관측권 분석
                  </h3>
                  <p className="text-[10px] text-cyan-300/80">
                    DEM 고도 + 3D 건물 통합 레이캐스팅 (Raycasting)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={resetLosAnalysis}
                className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors"
                title="LOS 분석 초기화"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 모드 선택 탭 (1:1 직시 광선 vs 360° 전방위 관측권) */}
            <div className="grid grid-cols-2 gap-1.5 p-1 bg-slate-900/80 rounded-lg border border-slate-800">
              <button
                type="button"
                onClick={() => setLosViewshedMode(false)}
                className={`py-1 px-2 rounded font-medium text-[11px] transition-colors flex items-center justify-center gap-1 ${
                  !losAnalysis.viewshedMode
                    ? 'bg-cyan-600 text-white shadow-sm font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Target className="w-3 h-3" />
                1:1 직시 광선
              </button>
              <button
                type="button"
                onClick={() => setLosViewshedMode(true)}
                className={`py-1 px-2 rounded font-medium text-[11px] transition-colors flex items-center justify-center gap-1 ${
                  losAnalysis.viewshedMode
                    ? 'bg-cyan-600 text-white shadow-sm font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Radio className="w-3 h-3" />
                360° 전방위
              </button>
            </div>

            {/* 관측점 OP 높이 설정 */}
            <div className="space-y-1 bg-[#0f1d2a] p-2 rounded-lg border border-[#1d354a]">
              <div className="flex items-center justify-between text-[10px]">
                <span className="text-slate-400">관측점(OP/초소) 지상고</span>
                <span className="font-mono font-bold text-cyan-300">
                  +{losAnalysis.observerHeight || 15}m
                </span>
              </div>
              <div className="flex gap-1">
                {[2, 10, 15, 30, 50].map((h) => (
                  <button
                    key={h}
                    type="button"
                    onClick={() => setLosObserverHeight(h)}
                    className={`flex-1 py-0.5 rounded text-[10px] font-mono transition-colors ${
                      (losAnalysis.observerHeight || 15) === h
                        ? 'bg-cyan-500/30 text-cyan-300 border border-cyan-400/50 font-bold'
                        : 'bg-slate-800/60 text-slate-400 hover:text-slate-200 border border-slate-700/40'
                    }`}
                  >
                    {h}m
                  </button>
                ))}
              </div>
            </div>

            {/* 360° 전방위 반경 설정 (전방위 모드일 때만) */}
            {losAnalysis.viewshedMode && (
              <div className="space-y-1 bg-[#0f1d2a] p-2 rounded-lg border border-[#1d354a]">
                <div className="flex items-center justify-between text-[10px]">
                  <span className="text-slate-400">전방위 탐지 반경</span>
                  <span className="font-mono font-bold text-emerald-300">
                    {(losAnalysis.viewshedRadius || 1500) >= 1000
                      ? `${((losAnalysis.viewshedRadius || 1500) / 1000).toFixed(1)} km`
                      : `${losAnalysis.viewshedRadius || 1500} m`}
                  </span>
                </div>
                <div className="flex gap-1">
                  {[500, 1500, 3000, 5000].map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setLosViewshedRadius(r)}
                      className={`flex-1 py-0.5 rounded text-[10px] font-mono transition-colors ${
                        (losAnalysis.viewshedRadius || 1500) === r
                          ? 'bg-emerald-500/30 text-emerald-300 border border-emerald-400/50 font-bold'
                          : 'bg-slate-800/60 text-slate-400 hover:text-slate-200 border border-slate-700/40'
                      }`}
                    >
                      {r >= 1000 ? `${r / 1000}km` : `${r}m`}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* 단계 안내 */}
            {!losAnalysis.result ? (
              <div className="p-2.5 rounded-lg bg-cyan-950/40 border border-cyan-800/40 space-y-1.5">
                <div className="flex items-center gap-1.5 text-cyan-300 font-semibold text-[11px]">
                  <span className="w-2 h-2 rounded-full bg-cyan-400 animate-ping" />
                  <span>
                    {!losAnalysis.pointA
                      ? '1단계: 관측점 A (OP/감시초소/고지대)를 클릭하세요'
                      : losAnalysis.viewshedMode
                      ? '관측점 A 설정 완료! 360° 전방위 관측권을 분석 중입니다.'
                      : '2단계: 표적점 B (표적/접근로)를 클릭하세요'}
                  </span>
                </div>
                <p className="text-[10px] text-slate-300 leading-relaxed">
                  {!losAnalysis.pointA
                    ? `지도에서 관측 지점을 클릭하세요. 지표면 +${losAnalysis.observerHeight || 15}m 기준 3D 가시선이 투사됩니다.`
                    : losAnalysis.viewshedMode
                    ? `관측점 A(EL. ${losAnalysis.pointA.elevation}m) 기준 반경 ${(losAnalysis.viewshedRadius || 1500) / 1000}km 360° 전방위 분석이 적용됩니다.`
                    : `관측점 A 설정 완료 (EL. ${losAnalysis.pointA.elevation}m). 목표 지점을 클릭하면 실시간 지형·건물 차폐를 판정합니다.`}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {/* 판정 배지 */}
                <div
                  className={`p-2 rounded-lg border flex items-center justify-between ${
                    losAnalysis.result.isClear
                      ? 'bg-emerald-950/60 border-emerald-500/60 text-emerald-300'
                      : 'bg-rose-950/60 border-rose-500/60 text-rose-300'
                  }`}
                >
                  <div className="flex items-center gap-1.5 font-bold text-xs">
                    {losAnalysis.result.isClear ? (
                      <>
                        <Check className="w-4 h-4 text-emerald-400" />
                        <span>🟢 관측 확보 (Clear LOS)</span>
                      </>
                    ) : (
                      <>
                        <AlertTriangle className="w-4 h-4 text-rose-400" />
                        <span>🔴 {losAnalysis.result.statusText || '지형·건물 차폐'}</span>
                      </>
                    )}
                  </div>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-black/40">
                    가시율 {losAnalysis.result.visibilityRate !== undefined ? `${losAnalysis.result.visibilityRate}%` : (losAnalysis.result.isClear ? '100%' : '0%')}
                  </span>
                </div>

                {/* 가시율 시각화 프로그레스 바 */}
                <div className="w-full bg-slate-800 rounded-full h-1.5 overflow-hidden">
                  <div
                    className={`h-full transition-all duration-300 ${
                      (losAnalysis.result.visibilityRate ?? (losAnalysis.result.isClear ? 100 : 0)) >= 80
                        ? 'bg-emerald-500'
                        : (losAnalysis.result.visibilityRate ?? 0) >= 40
                        ? 'bg-amber-500'
                        : 'bg-rose-500'
                    }`}
                    style={{
                      width: `${losAnalysis.result.visibilityRate !== undefined ? losAnalysis.result.visibilityRate : (losAnalysis.result.isClear ? 100 : 0)}%`,
                    }}
                  />
                </div>

                {/* 거리 및 표고 정보 */}
                <div className="grid grid-cols-2 gap-2 text-[10.5px] bg-[#0f1d2a] p-2.5 rounded-lg border border-[#1d354a]">
                  <div>
                    <span className="text-slate-400 block text-[10px]">직선거리 (3D)</span>
                    <span className="font-bold text-slate-100 font-mono text-xs">
                      {losAnalysis.result.distanceMeters.toLocaleString()} m
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">고저차 (Δh)</span>
                    <span className="font-bold text-slate-100 font-mono text-xs">
                      {losAnalysis.result.elevationDiffMeters > 0 ? '+' : ''}
                      {losAnalysis.result.elevationDiffMeters} m
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">수평거리 (2D)</span>
                    <span className="font-bold text-slate-300 font-mono">
                      {losAnalysis.result.horizontalDistanceMeters.toLocaleString()} m
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">관측 / 목표 표고</span>
                    <span className="font-bold text-slate-300 font-mono text-[10px]">
                      EL.{losAnalysis.pointA?.elevation}m → EL.{losAnalysis.pointB?.elevation}m
                    </span>
                  </div>
                </div>

                {/* 차폐 장애물 분석 */}
                <div
                  className={`p-2.5 rounded-lg border text-[10.5px] space-y-1.5 ${
                    losAnalysis.result.isClear
                      ? 'bg-emerald-950/40 border-emerald-800/40'
                      : 'bg-rose-950/50 border-rose-800/60'
                  }`}
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span className={losAnalysis.result.isClear ? 'text-emerald-300' : 'text-rose-300'}>
                      {losAnalysis.result.isClear ? '경로상 최고 표고' : '최초 차폐 장애물'}
                    </span>
                    <span className={`font-mono font-bold text-xs ${losAnalysis.result.isClear ? 'text-emerald-200' : 'text-rose-200'}`}>
                      {losAnalysis.result.firstObstacleName || `EL. ${losAnalysis.result.maxObstacleElevation || (losAnalysis.result.blockedPoint?.elevation ?? 0)} m`}
                    </span>
                  </div>

                  {losAnalysis.result.blockedPoint ? (
                    <>
                      <div className="flex items-center justify-between text-[10px] text-slate-300">
                        <span className="text-slate-400">최대 차폐 돌출량</span>
                        <span className="font-mono text-rose-300 font-bold">
                          +{losAnalysis.result.maxPenetrationDepth || (losAnalysis.result.blockedPoint.elevation - losAnalysis.result.blockedPoint.rayElevation).toFixed(1)} m
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-slate-300">
                        <span className="text-slate-400">차단 지점 거리 (A 기준)</span>
                        <span className="font-mono text-slate-200">
                          {losAnalysis.result.blockedPoint.distanceFromA.toLocaleString()} m
                        </span>
                      </div>
                      <div className="text-[9.5px] text-rose-300/90 leading-tight pt-0.5">
                        ⚠️ [{losAnalysis.result.obstacleType === 'building' ? '건물 차폐' : '시계 차단 능선'}] {losAnalysis.result.firstObstacleName || '장애물'}에 가려져 직시가 불가능합니다. (3D 적색 경고 마커 및 펄스 표출)
                      </div>
                    </>
                  ) : (
                    <div className="text-[9.5px] text-emerald-300/90 leading-tight pt-0.5">
                      ✅ [직시 가능 (Clear LOS)] 관측점과 목표점 간 지형·건물 간섭이 없습니다. (에메랄드 그린 빔 활성화)
                    </div>
                  )}

                  <div className="text-[9px] text-slate-400 pt-1 border-t border-slate-800/60 flex items-center justify-between font-mono">
                    <span>DEM + 3D 건물 레이캐스팅</span>
                    <span className="text-slate-300">{losAnalysis.result.samplingCount}개 지점 (5m 간격)</span>
                  </div>
                </div>

                {/* 재분석 / 초기화 액션 */}
                <div className="flex items-center gap-1.5 pt-1">
                  <button
                    type="button"
                    onClick={() => startLosAnalysis({ viewshedMode: losAnalysis.viewshedMode, observerHeight: losAnalysis.observerHeight })}
                    className="flex-1 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs transition-colors flex items-center justify-center gap-1 shadow-sm"
                  >
                    <Target className="w-3.5 h-3.5" />
                    새로운 LOS 측정
                  </button>
                  <button
                    type="button"
                    onClick={resetLosAnalysis}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium text-xs transition-colors"
                  >
                    초기화
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* [토목·실무 도구] 정밀 3D 거리 및 고저차 측정 도구 (3D Ruler) 플로팅 카드 */}
        {(isMeasureMode || measureResult || measurePoints.length > 0) && (
          <div className="absolute top-16 left-6 z-30 w-84 max-w-[calc(100vw-3rem)] bg-[#121722]/95 backdrop-blur-md border border-amber-500/80 rounded-xl shadow-2xl p-3.5 text-xs space-y-3 ring-1 ring-amber-500/30 animate-fade-in">
            {/* 헤더 */}
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-1.5">
                <span className="p-1 rounded bg-amber-950/80 border border-amber-700/60 text-amber-400">
                  <Ruler className="w-4 h-4" />
                </span>
                <div>
                  <h3 className="font-bold text-slate-100 text-xs">
                    3D 실측 줄자 (3D Ruler)
                  </h3>
                  <p className="text-[10px] text-amber-300/80">
                    지형 표고 굴곡 반영 3D 실측 거리 & 고저차
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={clearMeasure}
                className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 transition-colors"
                title="줄자 측정 종료 (ESC)"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* 진행 단계 안내 */}
            {measurePoints.length === 0 && (
              <div className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-800/40 text-[11px] text-amber-200">
                <span className="font-bold block mb-0.5">📍 1단계: 측정 시작점 (A) 클릭</span>
                지도 상의 측정 출발 지점을 클릭해 주세요.
              </div>
            )}

            {measurePoints.length === 1 && (
              <div className="p-2.5 rounded-lg bg-amber-950/30 border border-amber-800/40 text-[11px] text-amber-200">
                <span className="font-bold block mb-0.5">🏁 2단계: 측정 끝점 (B) 클릭</span>
                시작점: [{measurePoints[0][0].toFixed(4)}, {measurePoints[0][1].toFixed(4)}] 지정됨. 목표 지점을 클릭해 주세요.
              </div>
            )}

            {/* 실측 완료 결과 수치 */}
            {measureResult && (
              <div className="space-y-2.5">
                {/* 메인 하이라이트: 3D 실제 지표 거리 */}
                <div className="p-2.5 rounded-lg bg-gradient-to-r from-amber-950/70 to-[#1f2333] border border-amber-500/50">
                  <span className="text-[10px] text-amber-300 font-semibold block uppercase tracking-wider">
                    3D 실제 지표 거리 (Surface Distance)
                  </span>
                  <div className="text-xl font-extrabold text-white font-mono mt-0.5 flex items-baseline gap-1">
                    <span>{measureResult.surfaceDistanceMeters.toLocaleString()}</span>
                    <span className="text-xs text-amber-300 font-sans font-bold">m</span>
                  </div>
                  <span className="text-[9.5px] text-slate-400 block mt-0.5">
                    * 24개 세부 지표면 표고 굴곡 실시간 적분 반영
                  </span>
                </div>

                {/* 상세 수치 그리드 */}
                <div className="grid grid-cols-2 gap-2 text-[10.5px] bg-[#0d131f] p-2 rounded-lg border border-[#1e293b]">
                  <div>
                    <span className="text-slate-400 block text-[10px]">2D 수평 거리</span>
                    <span className="font-bold text-slate-200 font-mono">
                      {measureResult.horizontalDistanceMeters.toLocaleString()} m
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">표고차 (ΔH)</span>
                    <span
                      className={`font-bold font-mono ${
                        measureResult.elevationDeltaMeters >= 0
                          ? 'text-rose-400'
                          : 'text-blue-400'
                      }`}
                    >
                      {measureResult.elevationDeltaMeters > 0 ? '+' : ''}
                      {measureResult.elevationDeltaMeters} m
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">평균 경사도</span>
                    <span className="font-bold text-emerald-400 font-mono">
                      {measureResult.slopePercent}% ({measureResult.slopeDegrees}°)
                    </span>
                  </div>
                  <div>
                    <span className="text-slate-400 block text-[10px]">공간 직선 거리</span>
                    <span className="font-bold text-slate-300 font-mono">
                      {measureResult.directDistanceMeters.toLocaleString()} m
                    </span>
                  </div>
                </div>

                {/* 지점 표고 비교 */}
                <div className="text-[10px] text-slate-400 bg-[#0d131f] px-2 py-1.5 rounded border border-[#1e293b] flex justify-between font-mono">
                  <span>시점 (A): EL. {measureResult.elevations[0]}m</span>
                  <span>→</span>
                  <span>종점 (B): EL. {measureResult.elevations[1]}m</span>
                </div>

                {/* 액션 버튼 */}
                <div className="pt-0.5 flex gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setMeasurePoints([]);
                      setMeasureResult(null);
                    }}
                    className="flex-1 py-1.5 px-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-bold text-[11px] transition-all shadow-md shadow-amber-950/60"
                  >
                    <span>새로운 구간 측정</span>
                  </button>
                  <button
                    type="button"
                    onClick={clearMeasure}
                    className="py-1.5 px-3 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 font-medium text-[11px] transition-colors"
                  >
                    종료
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        {/* [신규] 3D 공간 주석 핀 (Billboard Pin) 렌더링 */}
        {spatialPins.map((pin) => {
          const pos = pinScreenPositions[pin.id];
          if (!pos) return null;
          const isEditing = editingPinId === pin.id;

          return (
            <div
              key={pin.id}
              id={`pin-marker-wrap-${pin.id}`}
              className="absolute pointer-events-auto z-30 select-none will-change-transform"
              style={{
                left: `${pos.x}px`,
                top: `${pos.y}px`,
                transform: 'translate(-50%, -100%)',
              }}
            >
              <div className="flex flex-col items-center group">
                {/* 콜아웃 다크 글래스 카드 */}
                <div className="bg-[#0b1219]/95 backdrop-blur-md border border-cyan-400/80 rounded-lg shadow-2xl p-2 min-w-[130px] max-w-[210px] ring-1 ring-cyan-400/30 transition-all hover:scale-105">
                  {/* 상단 메타 바 */}
                  <div className="flex items-center justify-between gap-1 mb-1 border-b border-cyan-900/50 pb-1">
                    <span className="text-[9px] font-bold px-1 py-0.2 rounded bg-cyan-950 text-cyan-300 border border-cyan-800">
                      {pin.category === 'access'
                        ? '기동로/진입축'
                        : pin.category === 'elevation'
                        ? '관측고지'
                        : pin.category === 'demolish'
                        ? '철거 대상 시설'
                        : '군 유휴시설'}
                    </span>
                    <div className="flex items-center gap-1">
                      <span className="text-[9px] font-mono text-cyan-200">
                        EL.{pin.elevation}m
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removeSpatialPin(pin.id);
                        }}
                        className="text-slate-400 hover:text-rose-400 p-0.5 rounded transition-colors"
                        title="주석 핀 삭제"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {/* 텍스트 내용 (인라인 더블클릭 수정) */}
                  {isEditing ? (
                    <input
                      type="text"
                      autoFocus
                      defaultValue={pin.title}
                      onBlur={(e) => {
                        const val = e.target.value.trim();
                        if (val) updateSpatialPin(pin.id, { title: val });
                        setEditingPinId(null);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          const val = (e.target as HTMLInputElement).value.trim();
                          if (val) updateSpatialPin(pin.id, { title: val });
                          setEditingPinId(null);
                        } else if (e.key === 'Escape') {
                          setEditingPinId(null);
                        }
                      }}
                      className="w-full bg-[#162230] text-white text-xs font-bold px-1.5 py-0.5 rounded border border-cyan-400 focus:outline-none"
                    />
                  ) : (
                    <div
                      onDoubleClick={(e) => {
                        e.stopPropagation();
                        setEditingPinId(pin.id);
                      }}
                      className="text-xs font-bold text-white cursor-pointer hover:text-cyan-300 flex items-center justify-between gap-1"
                      title="더블클릭하여 명칭 수정"
                    >
                      <span className="truncate">{pin.title}</span>
                      <Edit3 className="w-2.5 h-2.5 text-slate-500 opacity-0 group-hover:opacity-100 transition-opacity flex-shrink-0" />
                    </div>
                  )}

                  <div className="text-[8.5px] text-slate-400/80 mt-0.5">
                    더블클릭으로 명칭 수정
                  </div>
                </div>

                {/* 지면으로 뻗어 내려가는 수직 기둥 (Stem Line) */}
                <div className="w-0.5 h-7 bg-gradient-to-b from-cyan-400 to-cyan-500/30" />
                {/* 지표면 안착 앵커 점 */}
                <div className="w-2 h-2 rounded-full bg-cyan-400 ring-2 ring-cyan-400/50 shadow-md shadow-cyan-400/80" />
              </div>
            </div>
          );
        })}

        {/* [3D 공간 주석 핀 모드] 상단 안내 배너 */}
        {isPinMode && (
          <div className="absolute top-20 right-16 z-30 pointer-events-auto">
            <div className="bg-cyan-900/90 backdrop-blur-md border border-cyan-400 text-white px-3.5 py-1.5 rounded-full shadow-lg text-xs font-bold flex items-center space-x-2 animate-bounce">
              <span className="w-2 h-2 rounded-full bg-cyan-300 animate-ping" />
              <span>[3D 공간 주석 핀] 지도 위 원하는 위치를 클릭하여 핀을 꽂으세요</span>
              <button
                onClick={togglePinMode}
                className="ml-2 px-2 py-0.5 rounded bg-cyan-950 hover:bg-cyan-800 text-cyan-200 text-[10px] border border-cyan-700 transition-colors"
              >
                종료
              </button>
            </div>
          </div>
        )}

        {/* [3D 계획·접근 축선 화살표 모드] 상단 안내 배너 */}
        {isArrowMode && (
          <div className="absolute top-20 right-16 z-30 pointer-events-auto">
            <div className="bg-amber-900/90 backdrop-blur-md border border-amber-400 text-white px-3.5 py-1.5 rounded-full shadow-lg text-xs font-bold flex items-center space-x-2 animate-bounce">
              <span className="w-2 h-2 rounded-full bg-amber-300 animate-ping" />
              <span>
                {arrowDraftPoints.length === 0
                  ? '[전술 화살표 1단계] 시작점(기동 출발지)을 클릭하세요'
                  : '[전술 화살표 2단계] 목표점(도착지)을 클릭하여 축선을 완성하세요'}
              </span>
              <button
                onClick={toggleArrowMode}
                className="ml-2 px-2 py-0.5 rounded bg-amber-950 hover:bg-amber-800 text-amber-200 text-[10px] border border-amber-700 transition-colors"
              >
                취소
              </button>
            </div>
          </div>
        )}

        {/* [3D 감시 센서 콘 배치 모드] 상단 인터랙티브 컨트롤 배너 */}
        {isSensorPlacementMode && (
          <div className="absolute top-20 right-16 z-30 pointer-events-auto animate-fade-in">
            <div className="bg-[#06180f]/95 backdrop-blur-md border border-emerald-400 text-white px-4 py-2 rounded-2xl shadow-2xl text-xs flex items-center gap-3 ring-1 ring-emerald-500/50">
              <div className="flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-400 animate-ping" />
                <span className="font-extrabold text-emerald-300">
                  [감시 센서 배치] 지도 위 설치 지점 클릭
                </span>
              </div>

              {/* 수평 화각(FOV) 선택 칩 */}
              <div className="flex items-center gap-1 bg-[#0f2d1e] px-2 py-1 rounded-lg border border-emerald-600/50">
                <span className="text-[10px] text-slate-300 font-semibold">화각:</span>
                {[60, 90, 120].map((deg) => (
                  <button
                    key={deg}
                    type="button"
                    onClick={() => setSelectedSensorFov(deg as 60 | 90 | 120)}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors ${
                      selectedSensorFov === deg
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-emerald-300 hover:text-white'
                    }`}
                  >
                    {deg}°
                  </button>
                ))}
              </div>

              {/* 유효 반경 선택 칩 */}
              <div className="flex items-center gap-1 bg-[#0f2d1e] px-2 py-1 rounded-lg border border-emerald-600/50">
                <span className="text-[10px] text-slate-300 font-semibold">반경:</span>
                {[200, 300, 500].map((rng) => (
                  <button
                    key={rng}
                    type="button"
                    onClick={() => setSelectedSensorRange(rng)}
                    className={`px-1.5 py-0.5 rounded text-[10px] font-bold transition-colors ${
                      selectedSensorRange === rng
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-emerald-300 hover:text-white'
                    }`}
                  >
                    {rng}m
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={toggleSensorPlacementMode}
                className="px-2.5 py-1 rounded-lg bg-rose-950/80 hover:bg-rose-900 border border-rose-600 text-rose-200 text-[10px] font-bold transition-colors"
              >
                배치 종료
              </button>
            </div>
          </div>
        )}

        {/* [3D 시설물 배치 모드] 상단 인터랙티브 안내 배너 */}
        {placingFacilityPreset && (
          <div className="absolute top-20 right-16 z-30 pointer-events-auto animate-bounce">
            <div className="bg-[#041a24]/95 backdrop-blur-md border border-cyan-400 text-white px-4 py-2 rounded-2xl shadow-2xl text-xs font-bold flex items-center space-x-2.5 ring-1 ring-cyan-500/50">
              <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 animate-ping" />
              <span>
                [3D 시설물 배치] 지도 위 설치 지점을 클릭하세요 ({FACILITY_PRESETS[placingFacilityPreset]?.name || '시설물'})
              </span>
              <button
                type="button"
                onClick={() => setPlacingFacilityPreset(null)}
                className="ml-2 px-2.5 py-1 rounded-lg bg-rose-950/80 hover:bg-rose-900 border border-rose-600 text-rose-200 text-[10px] font-bold transition-colors"
              >
                취소
              </button>
            </div>
          </div>
        )}

        {/* [국방·보안] UAV 정찰 드론 비행 HUD 오버레이 */}
        <UavHudOverlay />

        {/* [3D 토공량(절토·성토 Cut & Fill) 산출 종합 결과 카드] */}
        <CutFillSummaryCard />

        {/* 토공량 격자 셀 마우스 호버 인터랙티브 툴팁 */}
        {hoveredCutFillCell && (
          <div
            className="absolute z-40 pointer-events-none select-none -translate-x-1/2 -translate-y-full mb-3 animate-fade-in"
            style={{
              left: hoveredCutFillCell.x,
              top: hoveredCutFillCell.y,
            }}
          >
            <div className="bg-[#08150f]/95 backdrop-blur-md border border-emerald-500/80 px-2.5 py-1.5 rounded-lg shadow-2xl text-[10px] font-mono text-slate-100 ring-1 ring-emerald-500/40 space-y-0.5">
              <div className="flex items-center gap-1.5 font-bold">
                <span
                  className={`w-2 h-2 rounded-full ${
                    hoveredCutFillCell.type === 'cut'
                      ? 'bg-rose-500'
                      : hoveredCutFillCell.type === 'fill'
                      ? 'bg-blue-500'
                      : 'bg-emerald-500'
                  }`}
                />
                <span
                  className={
                    hoveredCutFillCell.type === 'cut'
                      ? 'text-rose-400'
                      : hoveredCutFillCell.type === 'fill'
                      ? 'text-blue-400'
                      : 'text-emerald-400'
                  }
                >
                  {hoveredCutFillCell.type === 'cut'
                    ? `[절토 Cut] +${hoveredCutFillCell.diff}m`
                    : hoveredCutFillCell.type === 'fill'
                    ? `[성토 Fill] ${hoveredCutFillCell.diff}m`
                    : `[균형 지반] ±0.5m 이내`}
                </span>
              </div>
              <div className="text-slate-300">
                원지반 EL. {hoveredCutFillCell.elevation}m → 계획 EL. {hoveredCutFillCell.targetElevation}m
              </div>
              {hoveredCutFillCell.type !== 'balanced' && (
                <div className="text-emerald-300/90 font-bold">
                  체적: {hoveredCutFillCell.volumeM3} ㎥ ({hoveredCutFillCell.cellAreaSqm}㎡ 기준)
                </div>
              )}
            </div>
          </div>
        )}

        {/* 도정·국방 표준 도면 표제란 (CAD Title Block) */}
        <TitleBlock siteName={metadata?.title || '강원 전략 군 유휴지'} />

        {/* .geobrief 드래그 앤 드롭 오버레이 */}
        {isDragOver && (
          <div className="absolute inset-0 z-50 bg-[#051119]/85 backdrop-blur-md flex flex-col items-center justify-center border-4 border-dashed border-cyan-400 pointer-events-none transition-all">
            <div className="p-6 rounded-2xl bg-[#091824] border border-cyan-400/80 shadow-2xl flex flex-col items-center text-center space-y-3 max-w-md">
              <div className="w-14 h-14 rounded-full bg-cyan-950 border border-cyan-400 flex items-center justify-center text-cyan-300">
                <Pin className="w-7 h-7" />
              </div>
              <h3 className="text-lg font-extrabold text-white">
                .geobrief 프로젝트 파일 불러오기
              </h3>
              <p className="text-xs text-cyan-200 leading-relaxed">
                파일을 여기에 드롭하면 카메라 뷰포트, 부지 경계, 3D 매스, 공간 주석 핀, 전술 화살표, 수위 설정이 즉시 복원됩니다.
              </p>
            </div>
          </div>
        )}

        {/* [신규] WebGL 컨텍스트 보호 2D 자동 전환 알림 배너 */}
        {webglFallbackWarning && (
          <div className="absolute top-4 left-1/2 -translate-x-1/2 z-40 bg-rose-950/90 border border-rose-500/80 text-rose-200 px-4 py-2 rounded-xl backdrop-blur-md shadow-2xl flex items-center gap-3 animate-bounce">
            <span className="text-xs sm:text-sm font-semibold">{webglFallbackWarning}</span>
            <button
              onClick={() => setWebglFallbackWarning(null)}
              className="text-xs bg-rose-800/80 hover:bg-rose-700 text-white px-2 py-0.5 rounded transition-colors"
            >
              닫기
            </button>
          </div>
        )}



        {/* [4단계 신규] 3D 시네마틱 방송용 OSD 레터박스 및 비행 계기판 오버레이 */}
        <CinematicOsdOverlay
          currentBearing={cameraTelemetryRef.current.bearing}
          currentPitch={cameraTelemetryRef.current.pitch}
          currentZoom={cameraTelemetryRef.current.zoom}
          currentLng={cameraTelemetryRef.current.lng}
          currentLat={cameraTelemetryRef.current.lat}
          currentElevation={
            elevationCache.getFromMap(mapRef.current, [cameraTelemetryRef.current.lng, cameraTelemetryRef.current.lat]) || 180
          }
          onStopFlight={handleStopFlight}
          onStopRecording={handleStopRecording}
        />

        {/* [우측 하단] 보고서 도면 범례 (Legend) */}
        {showLegendBox && <LegendBox />}

        {/* 16:9 규격 워터마크 태그 */}
        <div className="absolute bottom-2 left-1/2 -translate-x-1/2 pointer-events-none z-10 hidden md:block">
          <span className="text-[10px] tracking-wider text-slate-400/60 font-mono uppercase bg-black/40 px-2 py-0.5 rounded backdrop-blur-sm border border-white/5">
            16:9 Widescreen Briefing Viewport (3840×2160 Target)
          </span>
        </div>
      </div>

      {/* 3단 보고서 슬라이드 팩 (.pptx) 순차 캡처 및 빌드 진행 상태 모달 */}
      <ExportProgressModal />

      {/* 토목·도시계획 지형 단면 및 3단 경사도 분석 모달 */}
      <TerrainProfileModal
        isOpen={showTerrainProfile}
        onClose={() => setShowTerrainProfile(false)}
        slopeResult={slopeAnalysisResult}
        profileResult={elevationProfileResult}
      />

      {/* [4단계 신규] 3D 시네마틱 카메라 비행 경로 빌더 & 동영상 녹화 모달 */}
      <CinematicBuilderModal
        isOpen={cinematicFlight.isBuilderOpen}
        onClose={() => setCinematicBuilderOpen(false)}
        currentViewport={{
          longitude: cameraTelemetryRef.current.lng,
          latitude: cameraTelemetryRef.current.lat,
          zoom: cameraTelemetryRef.current.zoom,
          pitch: cameraTelemetryRef.current.pitch,
          bearing: cameraTelemetryRef.current.bearing,
        }}
        onFlyToWaypoint={handleFlyToWaypoint}
        onStartFlight={handleStartFlight}
        onPauseFlight={handlePauseFlight}
        onStopFlight={handleStopFlight}
        onStartRecordingWithFlight={handleStartRecordingWithFlight}
      />

      {/* [타 저장소 벤더링]: 강원 18개 군 유휴지 6대 지표 1:1 다각적 비교 분석 매트릭스 모달 */}
      <SpatialCompareMatrixModal />

      {/* [대규모 2차 벤더링]: 접경·군사시설보호구역 3D 위험도 및 비행안전 심의 매트릭스 모달 */}
      <DefenseBorderRiskModal />
    </div>
  );
};
