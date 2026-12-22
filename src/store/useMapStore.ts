import { create } from 'zustand';
import { persist, createJSONStorage, type StateStorage } from 'zustand/middleware';

/**
 * persist가 set()마다 동기 직렬화·localStorage 쓰기를 하던 것을 묶어서 처리한다.
 * 마지막 값만 유휴 시점에 저장하고, 탭을 떠날 때(pagehide) 즉시 기록한다.
 */
function createDebouncedStorage(target: Storage, delayMs = 600): StateStorage {
  const pending = new Map<string, string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    pending.forEach((value, key) => {
      try {
        target.setItem(key, value);
      } catch (e) {
        console.warn('[useMapStore] persist write failed:', e);
      }
    });
    pending.clear();
  };
  window.addEventListener('pagehide', flush);
  return {
    getItem: (key) => (pending.has(key) ? pending.get(key)! : target.getItem(key)),
    setItem: (key, value) => {
      pending.set(key, value);
      if (timer) clearTimeout(timer);
      timer = setTimeout(flush, delayMs);
    },
    removeItem: (key) => {
      pending.delete(key);
      target.removeItem(key);
    },
  };
}
import * as turf from '@turf/turf';
import {
  BaseMapType,
  BuildingThemeType,
  Bookmark,
  BriefingMetadata,
  PolygonArea,
  ViewportState,
  ViewMode,
  PolygonStyle,
  StampShape,
  DefenseAnalysisResult,
  AccessibilityAnalysisResult,
  AccessibilityRowData,
  BuildingMassPresetId,
  VworldDiagnosticState,
  ViewshedResult,
  Measure3DResult,
  Measure3DSubtype,
  SunSeasonType,
  ContinuousDaylightResult,
  SiteFeasibilityResult,
  IdleSiteScenarioType,
  SpatialPin,
  TacticalArrow,
  WaterLevelState,
  GeoBriefProjectFile,
  SurveillanceSensor,
  UavFlightState,
  CutFillResult,
  CutFillState,
  Tile3DStreamState,
  Tile3DPresetId,
  FacilityPresetId,
  FACILITY_PRESETS,
  PlacedFacility3D,
  TransformGizmoMode,
  ThreatDomeState,
  SecurityWallState,
  LosPoint,
  LosAnalysisResult,
  LosAnalysisState,
  CinematicWaypoint,
  CinematicFlightState,
  Detail3DMode,
  RenderMode3D,
  SidebarTab,
  Master3DConfig,
} from '@/types/map';

// [신규 벤더링]: 전술 정찰 광학계/열화상(FLIR)/야간투시(NVG)/CRT 렌즈 모드 타입
export type ReconOpticsMode = 'optical' | 'nvg' | 'flir' | 'crt';

// [대규모 2차 벤더링]: 기상 시뮬레이션 프리셋 타입
export type WeatherPresetType = 'clear' | 'overcast' | 'rain' | 'fog' | 'snow';
import { analyzeDefenseRegulations } from '@/utils/defenseAnalysis';
import { analyzeAccessibility } from '@/utils/infrastructureAnalysis';
import { GANGWON_REGIONS, RegionPreset } from '@/constants/gangwonRegions';
import { BORDER_DISTRICT_IDS } from '@/constants/borderSecurityZones';
import { MILITARY_IDLE_SITES, MilitaryIdleSite } from '@/constants/militaryIdleSites';
import { GANGWON_MILITARY_SITES, getGangwonMilitarySiteById } from '@/constants/gangwonMilitarySites';
import {
  GANGWON_18_MILITARY_SITES,
  getGangwon18MilitarySiteById,
  getMilitarySitesByRegionId,
} from '@/constants/gangwon18MilitarySites';
import { generateStrategicFacilities, STRATEGIC_SITES_3D } from '@/constants/strategicSites3D';
import { generateSpiralPreset, generateApproachPreset } from '@/utils/cinematicPathInterpolator';
import { MilitarySiteUtilizationEngine } from '@/lib/vendor/militarySiteUtilizationEngine';
import type { CloudProject } from '@/lib/supabase';
import type { SiteAnalysisSummary } from '@/utils/siteOpinions';

export const SAMPLE_3D_TILES_PRESETS: Record<
  Tile3DPresetId,
  { name: string; url: string; type: 'b3dm' | 'pnts' | 'custom'; description: string }
> = {
  vworld_3d_buildings: {
    name: '브이월드 실사 3D (OGC 타일셋)',
    url: '/api/vworld/3dtiles/tileset.json',
    type: 'b3dm',
    description: '국토교통부 브이월드 디지털 트윈 실사 항공사진 텍스처 3D 건물 메쉬 (OGC 3D Tiles 1.0)',
  },
  google_3d: {
    name: 'Google Photorealistic 3D Tiles',
    url: 'https://tile.googleapis.com/v1/3dtiles/root.json',
    type: 'b3dm',
    description: '구글 전 세계 및 한국 도심 3D 실사 항공 메쉬 (Google Map Tiles API)',
  },
  cesium_osm: {
    name: 'Cesium Ion OSM Buildings (b3dm)',
    url: 'https://assets.ion.cesium.com/96188/tileset.json',
    type: 'b3dm',
    description: 'Cesium Ion 글로벌 OSM 3D 건축물 메쉬 (Asset ID: 96188)',
  },
  sample_city: {
    name: 'Cesium 도시 건축물 (b3dm)',
    url: 'https://raw.githubusercontent.com/CesiumGS/cesium/main/Apps/SampleData/Cesium3DTiles/Tilesets/Tileset/tileset.json',
    type: 'b3dm',
    description: '오픈 3D 건물 모델 타일셋 (텍스처 및 정밀 메쉬 포함)',
  },
  sample_pointcloud: {
    name: '라이다 포인트 클라우드 (LiDAR pnts)',
    url: 'https://raw.githubusercontent.com/CesiumGS/cesium/main/Apps/SampleData/Cesium3DTiles/PointCloud/PointCloudRGB/tileset.json',
    type: 'pnts',
    description: '항공 라이다 RGB 3D 정밀 점군 데이터셋',
  },
  custom: {
    name: '사용자 지정 URL',
    url: '',
    type: 'custom',
    description: '직접 입력한 3D Tiles (tileset.json) 스트리밍 엔드포인트',
  },
};

export interface BufferRingsState {
  r500m: boolean;
  r1km: boolean;
  r2km: boolean;
}

export interface SlidePackProgress {
  isExporting: boolean;
  step: number;
  totalSteps: number;
  percent: number;
  statusText: string;
}

const DEFAULT_SLIDE_PACK_PROGRESS: SlidePackProgress = {
  isExporting: false,
  step: 0,
  totalSteps: 4,
  percent: 0,
  statusText: '',
};

export interface MolitDiagnosticState {
  hasApiKey: boolean;
  status: 'live_api' | 'verified_cache_fallback' | 'connecting';
  buildingCount: number;
  bridgeTunnelCount: number;
  message: string;
  lastChecked: number | null;
}

const DEFAULT_MOLIT_DIAGNOSTIC: MolitDiagnosticState = {
  hasApiKey: false,
  status: 'connecting',
  buildingCount: 0,
  bridgeTunnelCount: 0,
  message: '공공데이터포털(건축HUB & 교량·터널) 상태 확인 중...',
  lastChecked: null,
};

const DEFAULT_VWORLD_DIAGNOSTIC: VworldDiagnosticState = {
  status: 'unconfigured',
  message: 'API 키 미등록 (오픈 무료 벡터 건물로 자동 대체 중)',
  lastChecked: null,
  featureCount: 0,
};

const DEFAULT_METADATA: BriefingMetadata = {
  title: '원주 1군지사 이전부지 공간분석도',
  subtitle: '원주시·강원 거점 지형고저 및 입지 인프라 브리핑',
  department: '강원특별자치도 기획조정실',
  author: '공간정책분석관',
  date: '', // 비우면 표제란이 오늘 날짜를 쓴다(예전엔 2026. 10. 13 고정)
  securityLevel: '일반 (대외비 해제)',
  sheetNo: 'GB-2026-002',
  scale: '1:5,000',
};

export interface FlyToSignal extends ViewportState {
  timestamp: number;
  duration?: number;
}

export function createStampPolygon(
  center: [number, number],
  areaSqm: number,
  shape: StampShape,
  rotation = 0
): GeoJSON.Feature<GeoJSON.Polygon> {
  let poly: GeoJSON.Feature<GeoJSON.Polygon>;
  if (shape === 'circle') {
    const rMeters = Math.sqrt(areaSqm / Math.PI);
    poly = turf.circle(center, rMeters / 1000, { steps: 64, units: 'kilometers' });
  } else if (shape === 'rectangle') {
    // 2:1 직사각형 (가로 = 2 * 세로, 면적 = 2 * h^2)
    const hMeters = Math.sqrt(areaSqm / 2);
    const wMeters = hMeters * 2;
    const halfWKm = wMeters / 2 / 1000;
    const halfHKm = hMeters / 2 / 1000;
    const pt = turf.point(center);
    const north = turf.destination(pt, halfHKm, 0, { units: 'kilometers' }).geometry.coordinates[1];
    const south = turf.destination(pt, halfHKm, 180, { units: 'kilometers' }).geometry.coordinates[1];
    const east = turf.destination(pt, halfWKm, 90, { units: 'kilometers' }).geometry.coordinates[0];
    const west = turf.destination(pt, halfWKm, 270, { units: 'kilometers' }).geometry.coordinates[0];
    poly = turf.polygon([
      [
        [west, north],
        [east, north],
        [east, south],
        [west, south],
        [west, north],
      ],
    ]);
  } else {
    // 정사각형
    const sideMeters = Math.sqrt(areaSqm);
    const halfSideKm = sideMeters / 2 / 1000;
    const pt = turf.point(center);
    const north = turf.destination(pt, halfSideKm, 0, { units: 'kilometers' }).geometry.coordinates[1];
    const south = turf.destination(pt, halfSideKm, 180, { units: 'kilometers' }).geometry.coordinates[1];
    const east = turf.destination(pt, halfSideKm, 90, { units: 'kilometers' }).geometry.coordinates[0];
    const west = turf.destination(pt, halfSideKm, 270, { units: 'kilometers' }).geometry.coordinates[0];
    poly = turf.polygon([
      [
        [west, north],
        [east, north],
        [east, south],
        [west, south],
        [west, north],
      ],
    ]);
  }

  if (rotation !== 0) {
    poly = turf.transformRotate(poly, rotation, { pivot: center });
  }

  return poly;
}

export const WONJU_DEFAULT_CENTER: [number, number] = GANGWON_MILITARY_SITES[0].center;
export const WONJU_DEFAULT_POLYGON = GANGWON_MILITARY_SITES[0].polygon;
export const WONJU_DEFAULT_AREA: PolygonArea = { sqm: 310000, pyeong: 93775 };

export const INITIAL_CINEMATIC_FLIGHT: CinematicFlightState = {
  waypoints: [],
  durationSec: 30,
  isPlaying: false,
  isRecording: false,
  progress: 0,
  currentTimeSec: 0,
  loop: false,
  showOsd: true,
  isBuilderOpen: false,
};

interface MapStoreState {
  // 뷰포트 상태
  viewport: ViewportState;
  setViewport: (viewport: Partial<ViewportState>) => void;

  // 동적 카메라 비행 신호
  flyToSignal: FlyToSignal | null;
  flyToLocation: (target: ViewportState, duration?: number) => void;

  // 지형 및 베이스맵
  terrainEnabled: boolean;
  terrainExaggeration: number;
  baseMap: BaseMapType;
  buildingTheme: BuildingThemeType; // V-World 건물 표현 테마: 실사 포토 / 용도별 색상 / 층수·높이 스펙트럼
  setTerrainEnabled: (enabled: boolean) => void;
  setTerrainExaggeration: (val: number) => void;
  setBaseMap: (type: BaseMapType) => void;
  setBuildingTheme: (theme: BuildingThemeType) => void;

  // 2D 평면 / 3D 입체 뷰 모드
  viewMode: ViewMode;
  setViewMode: (mode: ViewMode) => void;
  toggleViewMode: () => void;

  // 레이어 토글 상태
  layers: {
    buildings3D: boolean;
    militarySites: boolean; // 강원 18개 시·군 군 유휴부지 경계 및 3D 배지
    roads: boolean;
    demContours: boolean;
    cadastral: boolean; // 브이월드 연속지적도(필지선)
    zoning: boolean; // 브이월드 국토계획법 용도지역지구 (주거·상업·공업·녹지)
    bridgeTunnel: boolean; // [공공데이터포털] 국토부 전국 교량 및 터널 현황정보 3D 마커
    ssaoPostProcessing: boolean; // 디지털 트윈 SSAO & Bloom 후처리
    firstLogisticsSmartCity: boolean; // [2단계 신규: 1군지사 미래 개발 구상안(3D 입체)]
    proceduralTrees: boolean; // [4단계: 3D 식생·가로수 표시 (InstancedMesh)]
    vworld3DReal: boolean; // [브이월드 실사 3D 건물 (XDO 스트리밍)]
    vworld3DBridges: boolean; // [브이월드 실사 3D 교량 (facility_bridge 스트리밍)]
    vworldDemTerrain: boolean; // [브이월드 3D DEM 지형 표고 격자 스트리밍]
  };
  toggleLayer: (key: keyof MapStoreState['layers']) => void;

  // 반경 분석 버퍼 링 토글 (500m, 1km, 2km)
  bufferRings: BufferRingsState;
  toggleBufferRing: (ring: keyof BufferRingsState) => void;

  // 브리핑 메타데이터
  metadata: BriefingMetadata;
  updateMetadata: (data: Partial<BriefingMetadata>) => void;

  // [GANGWON_REGIONS 연동] 18개 시·군 선택
  selectedRegionId: string;
  selectRegion: (regionId: string) => void;

  // 군사분계선(MDL) / 민통선(CCL) / DMZ 보안 레이어 상태
  borderSecurityVisible: boolean;
  setBorderSecurityVisible: (val: boolean) => void;
  toggleBorderSecurity: () => void;
  isBorderDistrict: boolean;

  // [신규] 사용자 정의 관심 부지(북마크)
  bookmarks: Bookmark[];
  addBookmark: (name: string) => void;
  removeBookmark: (id: string) => void;
  flyToBookmark: (bookmark: Bookmark) => void;

  // 3D 자동 회전(Orbit 투어) 모드
  isOrbiting: boolean;
  toggleOrbiting: () => void;

  // 1인칭 보행자(스트리트) 뷰 모드
  isStreetView: boolean;
  streetViewTarget: [number, number] | null;
  toggleStreetView: (coords?: [number, number]) => void;

  // 태양 궤적 타임라인 자동 재생 모드
  isSunPlaying: boolean;
  toggleSunPlaying: () => void;

  // 부지 드로잉 및 Turf.js 정량 면적 상태
  isDrawingMode: boolean;
  drawingPoints: [number, number][];
  completedPolygon: GeoJSON.Feature<GeoJSON.Polygon> | null;
  polygonCenter: [number, number] | null;
  polygonArea: PolygonArea | null;

  toggleDrawingMode: () => void;
  addDrawingPoint: (point: [number, number]) => void;
  completePolygonDrawing: () => void;
  resetPolygonDrawing: () => void;

  // 부지 폴리곤 렌더링 스타일
  polygonStyle: PolygonStyle;
  setPolygonStyle: (style: PolygonStyle) => void;

  // 목표 면적(평/㎡) 기반 정형 템플릿(스탬프) 생성기
  stampMode: boolean;
  stampAreaPyeong: number;
  stampShape: StampShape;
  setStampMode: (active: boolean) => void;
  setStampAreaPyeong: (pyeong: number) => void;
  setStampShape: (shape: StampShape) => void;
  applyStampAt: (centerLngLat: [number, number]) => void;

  // 폴리곤 회전/이동 및 직접 지정
  rotatePolygon: (deltaDegrees: number) => void;
  movePolygon: (deltaLng: number, deltaLat: number) => void;
  setPolygonDirectly: (feature: GeoJSON.Feature<GeoJSON.Polygon>) => void;
  setPolygonFromCoords: (coords: [number, number][]) => void;

  // 국방 규제 및 비행안전 심층 분석
  defenseAnalysisResult: DefenseAnalysisResult | null;
  showFlightCeiling3D: boolean;
  setShowFlightCeiling3D: (show: boolean) => void;
  toggleFlightCeiling3D: () => void;
  runDefenseAnalysis: () => void;

  // 교통·인프라 접근성 정량 분석
  accessibilityResult: AccessibilityAnalysisResult | null;
  showAccessibilityTable: boolean;
  hoveredInfrastructureRow: AccessibilityRowData | null;
  setShowAccessibilityTable: (show: boolean) => void;
  toggleAccessibilityTable: () => void;
  setHoveredInfrastructureRow: (row: AccessibilityRowData | null) => void;
  updateAccessibilityRow: (rowId: string, customNote: string) => void;
  // 3단 보고서 슬라이드 팩 및 PPTX 내보내기
  /** 인스펙터가 마지막으로 분석한 땅의 의견(PPT 5번 슬라이드용, 저장하지 않음) */
  siteAnalysis: SiteAnalysisSummary | null;
  slidePackSignal: number | null;
  slidePackProgress: SlidePackProgress;
  triggerSlidePackExport: () => void;
  setSlidePackProgress: (progress: Partial<SlidePackProgress>) => void;
  resetSlidePackProgress: () => void;
  // 가상 3D 건축 매스(Massing) 구상안
  showBuildingMass3D: boolean;
  buildingMassPreset: BuildingMassPresetId;
  customGltfUrl: string | null;
  setShowBuildingMass3D: (show: boolean) => void;
  toggleBuildingMass3D: () => void;
  setBuildingMassPreset: (preset: BuildingMassPresetId) => void;
  setCustomGltfUrl: (url: string | null) => void;

  // V-World API 연결 상태 실시간 진단
  vworldDiagnostic: VworldDiagnosticState;
  setVworldDiagnostic: (data: Partial<VworldDiagnosticState>) => void;

  // [신규] 국토교통부 공공데이터포털(건축HUB & 전국 교량·터널) 실시간 진단 상태
  molitDiagnostic: MolitDiagnosticState;
  setMolitDiagnostic: (data: Partial<MolitDiagnosticState>) => void;

  // 전략 군 유휴지 실증 프리셋 (8개소+)
  selectedIdleSiteId: string | null;
  selectIdleSite: (siteId: string) => void;

  // 토목·지형 단면 및 3단 경사도 분석 도구
  showSlopeAnalysis: boolean;
  toggleSlopeAnalysis: () => void;
  showTerrainProfile: boolean;
  setShowTerrainProfile: (val: boolean) => void;
  toggleTerrainProfile: () => void;

  // 대형 스크린 브리핑 전용 프레젠테이션(전체화면) 모드
  isPresentationMode: boolean;
  togglePresentationMode: () => void;
  setIsPresentationMode: (val: boolean) => void;

  // [신규] 좌측 컨트롤 패널 접기/펼치기 상태
  isSidebarCollapsed: boolean;
  toggleSidebarCollapse: () => void;
  setIsSidebarCollapsed: (val: boolean) => void;

  // 모바일 반응형 제어 패널 서랍 토글
  isMobilePanelOpen: boolean;
  isInspectorOpen: boolean; // 건물·필지 정보창이 열려 있는지(모바일 플로팅 버튼이 가리지 않게)
  toggleMobilePanel: () => void;
  setIsMobilePanelOpen: (val: boolean) => void;

  // 실시간 일조/태양광 셰이딩 엔진 (09:00 ~ 18:00)
  sunHour: number;
  setSunHour: (hour: number) => void;

  // 군사·입지 핵심 분석 도구: 3D 가시권(Viewshed/사계) 간이 분석기
  isViewshedMode: boolean;
  viewshedResult: ViewshedResult | null;
  toggleViewshedMode: () => void;
  setViewshedResult: (result: ViewshedResult | null) => void;
  clearViewshed: () => void;

  // 다목적 3D 측정기 (직선거리 · 높이 · 다각형 면적)
  isMeasureMode: boolean;
  measureSubtype: Measure3DSubtype;
  measurePoints: [number, number][];
  measureResult: Measure3DResult | null;
  toggleMeasureMode: () => void;
  setMeasureMode: (mode: boolean | Measure3DSubtype | null) => void;
  setMeasureSubtype: (subtype: Measure3DSubtype) => void;
  setMeasurePoints: (points: [number, number][]) => void;
  addMeasurePoint: (point: [number, number]) => void;
  setMeasureResult: (result: Measure3DResult | null) => void;
  clearMeasure: () => void;

  // [3D 일조권 및 연속 일조 시간 시뮬레이션]
  sunSeason: SunSeasonType;
  setSunSeason: (season: SunSeasonType) => void;
  continuousDaylightResult: ContinuousDaylightResult | null;
  setContinuousDaylightResult: (result: ContinuousDaylightResult | null) => void;

  // [군 유휴부지 사업성 및 용적률/건폐율 시뮬레이션]
  siteFeasibilityResult: SiteFeasibilityResult | null;
  setSiteFeasibilityResult: (result: SiteFeasibilityResult | null) => void;
  idleSiteScenario: IdleSiteScenarioType;
  setIdleSiteScenario: (scenario: IdleSiteScenarioType) => void;

  // [3D 공간 주석 핀 (Billboard Pin)]
  spatialPins: SpatialPin[];
  isPinMode: boolean;
  togglePinMode: () => void;
  addSpatialPin: (pin: Omit<SpatialPin, 'id'>) => void;
  updateSpatialPin: (id: string, updates: Partial<SpatialPin>) => void;
  removeSpatialPin: (id: string) => void;
  clearSpatialPins: () => void;

  // [3D 계획·접근 축선 전술 화살표 (Tactical Arrow)]
  tacticalArrows: TacticalArrow[];
  isArrowMode: boolean;
  arrowDraftPoints: [number, number][];
  toggleArrowMode: () => void;
  addArrowDraftPoint: (point: [number, number]) => void;
  completeArrow: (label?: string, color?: string) => void;
  removeTacticalArrow: (id: string) => void;
  clearTacticalArrows: () => void;

  // [강원 지형 특화 저류·침수 수위 시뮬레이터]
  waterLevel: WaterLevelState;
  setWaterLevel: (val: number | Partial<WaterLevelState>) => void;
  toggleWaterLevel: () => void;

  // [도정·국방 표준 도면 타이틀 블록]
  showTitleBlock: boolean;
  toggleTitleBlock: () => void;

  // [국방·보안 브리핑] 3D 감시 센서 콘 (Sensor FOV Frustum)
  surveillanceSensors: SurveillanceSensor[];
  isSensorPlacementMode: boolean;
  selectedSensorFov: 60 | 90 | 120;
  selectedSensorRange: number;
  toggleSensorPlacementMode: () => void;
  setSelectedSensorFov: (fov: 60 | 90 | 120) => void;
  setSelectedSensorRange: (range: number) => void;
  addSurveillanceSensor: (sensor: Omit<SurveillanceSensor, 'id'>) => void;
  updateSurveillanceSensor: (id: string, updates: Partial<SurveillanceSensor>) => void;
  removeSurveillanceSensor: (id: string) => void;
  clearSurveillanceSensors: () => void;

  // [국방·보안 브리핑] 정찰 드론(UAV) 3D 경로 비행 시뮬레이터
  uavFlight: UavFlightState;
  toggleUavFlight: () => void;
  setUavCameraMode: (mode: 'orbit' | 'fpv') => void;
  setUavFlightSpeed: (speedKmh: number) => void;
  setUavFlightAltitude: (altitudeMeters: number) => void;
  updateUavTelemetry: (lngLat: [number, number], bearing: number, elevation: number) => void;

  // [3D 토공량(절토·성토 Cut & Fill) 산출 엔진]
  cutFill: CutFillState;
  toggleCutFill: () => void;
  setCutFillEnabled: (enabled: boolean) => void;
  setCutFillGridSize: (gridSizeMeters: 5 | 10) => void;
  setCutFillTargetElevation: (targetElevation: number) => void;
  setCutFillResult: (result: CutFillResult | null) => void;
  setCutFillCalculating: (isCalculating: boolean) => void;
  resetCutFill: () => void;

  // [Deck.gl Tile3DLayer 기반 3D Tiles 스트리밍]
  tile3DStream: Tile3DStreamState;
  toggleTile3DStream: () => void;
  setTile3DStreamEnabled: (enabled: boolean) => void;
  setTile3DStreamUrl: (url: string) => void;
  setTile3DStreamPreset: (presetId: Tile3DPresetId, customUrl?: string) => void;
  setTile3DStreamOpacity: (opacity: number) => void;
  setTile3DStreamSse: (maximumScreenSpaceError: number) => void;
  setTile3DStreamPointSize: (pointSize: number) => void;
  setTile3DStreamStatus: (statusText?: string, isLoading?: boolean, tilesLoadedCount?: number, verticesLoadedCount?: number) => void;

  // [2단계 신규: 3D 인터랙티브 배치 시설물 & TransformControls 관리]
  placedFacilities: PlacedFacility3D[];
  selectedFacilityId: string | null;
  transformGizmoMode: TransformGizmoMode;
  placingFacilityPreset: FacilityPresetId | null;
  setPlacingFacilityPreset: (preset: FacilityPresetId | null) => void;

  addPlacedFacility: (presetId: FacilityPresetId, coords?: [number, number], elevation?: number) => string;
  setPlacedFacilities: (facilities: PlacedFacility3D[]) => void;
  autoDeployMasterplan: () => void;
  removePlacedFacility: (id: string) => void;
  clearAllPlacedFacilities: () => void;
  clearPlacedFacilities: () => void;
  selectFacility: (id: string | null) => void;
  updateFacilityTransform: (
    id: string,
    updates: Partial<Pick<PlacedFacility3D, 'coords' | 'elevation' | 'rotationY' | 'scale' | 'heightMeters' | 'name'>>
  ) => void;
  setTransformGizmoMode: (mode: TransformGizmoMode) => void;

  // [3D 디테일 LOD 모드: 일반(LOD1) / 실감(LOD2+) 토글 스위치]
  detail3DMode: Detail3DMode;
  setDetail3DMode: (mode: Detail3DMode) => void;
  toggleDetail3DMode: () => void;

  // [신규] 3D 건축물 상호 배타적 렌더러 모드 (Mutual Exclusion)
  renderMode3D: RenderMode3D;
  setRenderMode3D: (mode: RenderMode3D) => void;

  // [1단계: 단일 통합 3D 마스터 컨트롤 설정]
  master3DConfig: Master3DConfig;
  setMaster3DConfig: (updates: Partial<Master3DConfig>) => void;

  // [신규] 좌측 분석 패널 3단 탭
  activeSidebarTab: SidebarTab;
  setActiveSidebarTab: (tab: SidebarTab) => void;

  // 우측 하단 접이식 도면 범례(LegendBox) 표시 여부
  showLegendBox: boolean;
  setShowLegendBox: (val: boolean) => void;
  toggleLegendBox: () => void;

  // [신규] 3D 타일셋 커스텀 URL 직접 입력 및 테스트 모달 상태
  isCustom3DTilesModalOpen: boolean;
  setCustom3DTilesModalOpen: (open: boolean) => void;

  // [신규 벤더링]: 전술 정찰 광학계/열화상(FLIR)/야간투시(NVG)/CRT 렌즈 모드
  reconOpticsMode: ReconOpticsMode;
  setReconOpticsMode: (mode: ReconOpticsMode) => void;

  // [신규 벤더링]: 강원 군 유휴지 후보지 다각적 비교 분석 매트릭스 모달
  isCompareMatrixOpen: boolean;
  setCompareMatrixOpen: (open: boolean) => void;
  toggleCompareMatrix: () => void;

  // [대규모 2차 벤더링]: 기상 시뮬레이션 프리셋 (맑음, 운무, 강우, 안개, 강설)
  weatherPreset: WeatherPresetType;
  setWeatherPreset: (preset: WeatherPresetType) => void;

  // [대규모 2차 벤더링]: 접경·군사시설보호구역 위험도 & 비행안전 분석 매트릭스 모달
  isBorderRiskModalOpen: boolean;
  setBorderRiskModalOpen: (open: boolean) => void;
  toggleBorderRiskModal: () => void;

  // [3단계 신규: 3D 전술 탐지 돔, 보안 펜스, 입체 가시선(LOS)]
  threatDome: ThreatDomeState;
  securityWall: SecurityWallState;
  losAnalysis: LosAnalysisState;

  setThreatDome: (updates: Partial<ThreatDomeState>) => void;
  toggleThreatDome: () => void;
  setSecurityWall: (updates: Partial<SecurityWallState>) => void;
  toggleSecurityWall: () => void;
  startLosAnalysis: (options?: { viewshedMode?: boolean; observerHeight?: number }) => void;
  setLosPointA: (point: LosPoint) => void;
  setLosPointB: (point: LosPoint) => void;
  setLosResult: (result: LosAnalysisResult | null) => void;
  setLosObserverHeight: (height: number) => void;
  setLosViewshedMode: (enabled: boolean) => void;
  setLosViewshedRadius: (radius: number) => void;
  setLosViewshedResult: (result: any) => void;
  resetLosAnalysis: () => void;

  // [4단계 신규: 웨이포인트 3D 시네마틱 카메라 패스 및 녹화 엔진]
  cinematicFlight: CinematicFlightState;
  setCinematicWaypoints: (waypoints: CinematicWaypoint[]) => void;
  addCinematicWaypoint: (wp: CinematicWaypoint) => void;
  removeCinematicWaypoint: (id: string) => void;
  updateCinematicWaypoint: (id: string, updates: Partial<CinematicWaypoint>) => void;
  setCinematicDuration: (durationSec: number) => void;
  setCinematicPlaying: (isPlaying: boolean) => void;
  setCinematicRecording: (isRecording: boolean) => void;
  setCinematicProgress: (progress: number, currentTimeSec: number) => void;
  toggleCinematicLoop: () => void;
  toggleCinematicOsd: () => void;
  setCinematicBuilderOpen: (isOpen: boolean) => void;
  loadCinematicPreset: (preset: 'spiral' | 'approach', center?: [number, number]) => void;
  resetCinematicFlight: () => void;

  // [브이월드 실사 3D 타일 스트리밍 통계]
  vworldTileStats: {
    loadedTiles: number;
    loadedBridges: number;
    loadedDemTiles: number;
    totalVertices: number;
    totalTriangles: number;
    currentLevel: number;
  };
  setVworldTileStats: (stats: {
    loadedTiles: number;
    loadedBridges: number;
    loadedDemTiles: number;
    totalVertices: number;
    totalTriangles: number;
    currentLevel: number;
  }) => void;

  // [.geobrief 브리핑 프로젝트 파일 입출력]
  exportProjectFile: () => string;
  importProjectFile: (fileContent: string) => boolean;

  // 프로젝트 전체 초기화 및 저장본 불러오기
  resetProject: () => void;
  loadSavedProject: (project: CloudProject) => void;
}

export const useMapStore = create<MapStoreState>()(
  persist(
    (set, get) => ({
      viewport: {
        longitude: WONJU_DEFAULT_CENTER[0],
        latitude: WONJU_DEFAULT_CENTER[1],
        zoom: 15.6,
        pitch: 55,
        bearing: 20,
      },
      setViewport: (newVp) =>
        set((state) => ({
          viewport: { ...state.viewport, ...newVp },
        })),

      flyToSignal: null,
      flyToLocation: (target, duration = 1800) => {
        set({
          viewport: { ...target },
          flyToSignal: { ...target, timestamp: Date.now(), duration },
        });
      },

      terrainEnabled: true,
      terrainExaggeration: 1.0,
      baseMap: 'satellite',
      buildingTheme: 'photorealistic',
      setTerrainEnabled: (terrainEnabled) => set({ terrainEnabled }),
      setTerrainExaggeration: (terrainExaggeration) => set({ terrainExaggeration }),
      setBaseMap: (baseMap) => {
        let normalized = baseMap as string;
        if (normalized === 'vworld_satellite') normalized = 'satellite';
        else if (normalized === 'vworld_base') normalized = 'clean';
        else if (normalized === 'streets') normalized = 'google-roadmap';
        set({ baseMap: normalized as BaseMapType });
      },
      setBuildingTheme: (buildingTheme) =>
        set((s) => ({
          buildingTheme,
          master3DConfig: {
            ...s.master3DConfig,
            vworldTheme: buildingTheme,
          },
        })),

      viewMode: '3D',
      setViewMode: (mode) => {
        const vp = get().viewport;
        const targetPitch = mode === '2D' ? 0 : 55;
        const targetBearing = mode === '2D' ? 0 : 20;
        set({ viewMode: mode });
        get().flyToLocation({ ...vp, pitch: targetPitch, bearing: targetBearing }, 1000);
      },
      toggleViewMode: () => {
        const nextMode: ViewMode = get().viewMode === '2D' ? '3D' : '2D';
        get().setViewMode(nextMode);
      },

      layers: {
        buildings3D: true,
        militarySites: true, // 강원 18개 시·군 군 유휴부지 경계선 및 면적 배지
        roads: true,
        demContours: false,
        cadastral: false, // 브이월드 연속지적도(필지선)
        zoning: false, // 브이월드 국토계획법 용도지역지구
        bridgeTunnel: true, // [공공데이터포털] 국토부 전국 교량 및 터널 현황정보 3D 마커 기본 ON
        ssaoPostProcessing: false, // 디지털 트윈 SSAO & Bloom 후처리 (WebGL 검은 화면 방지를 위해 기본 바이패스)
        firstLogisticsSmartCity: false, // [1단계: 가상 더미 박스 비활성화]
        proceduralTrees: false, // [V-World 실사 3D]: 3D 식생·가로수(소나무/은행나무 InstancedMesh) 활성화
        vworld3DReal: true, // [브이월드 실사 3D 건물 (XDO 스트리밍) 기본 ON]
        vworld3DBridges: true, // [브이월드 실사 3D 교량 기본 ON]
        vworldDemTerrain: false, // [브이월드 DEM 지형 격자 기본 OFF]
      },
      vworldTileStats: {
        loadedTiles: 0,
        loadedBridges: 0,
        loadedDemTiles: 0,
        totalVertices: 0,
        totalTriangles: 0,
        currentLevel: 15,
      },
      setVworldTileStats: (stats) => set({ vworldTileStats: stats }),
      toggleLayer: (key) =>
        set((state) => {
          const nextVal = !state.layers[key];
          return {
            layers: { ...state.layers, [key]: nextVal },
            ...(key === 'buildings3D'
              ? {
                  master3DConfig: {
                    ...state.master3DConfig,
                    enabled: nextVal,
                  },
                }
              : {}),
          };
        }),

      bufferRings: {
        r500m: false,
        r1km: false,
        r2km: false,
      },
      toggleBufferRing: (ring) =>
        set((state) => ({
          bufferRings: {
            ...state.bufferRings,
            [ring]: !state.bufferRings[ring],
          },
        })),

      metadata: DEFAULT_METADATA,
      updateMetadata: (data) =>
        set((state) => ({
          metadata: { ...state.metadata, ...data },
        })),

      // GANGWON_REGIONS 연동 시·군 선택 (기본: 원주시)
      selectedRegionId: 'wonju',
      isBorderDistrict: false,
      borderSecurityVisible: false,
      setBorderSecurityVisible: (val: boolean) => set({ borderSecurityVisible: val }),
      toggleBorderSecurity: () => set((state) => ({ borderSecurityVisible: !state.borderSecurityVisible })),

      selectRegion: (regionId) => {
        const found = GANGWON_REGIONS.find((r) => r.id === regionId);
        if (found) {
          const isBorder = (BORDER_DISTRICT_IDS as readonly string[]).includes(regionId);

          // 해당 시·군의 대표 군 유휴부지 검색 및 100% 동기화
          const regionSites = getMilitarySitesByRegionId(regionId);
          const repSite = regionSites.length > 0 ? regionSites[0] : null;

          // 접경 5개 군 선택 시: 정북(bearing: 0~10도, pitch: 55도) 전방 조망 카메라 세팅
          let pitch = found.pitch;
          let bearing = found.bearing;
          if (isBorder) {
            pitch = 55;
            bearing = found.bearing >= 0 && found.bearing <= 10 ? found.bearing : 5;
          }

          // [강원 18개 시·군 도심 3D 중심 정렬]
          // 행정구역 선택 시 외곽 군 유휴지가 아닌 실제 시·군 도심(found.center)으로 이동해 V-World 실사 스카이라인 표출
          // (군 유휴부지로 직접 이동 시에는 selectIdleSite 사용)
          const targetVp: ViewportState = {
            longitude: found.center[0],
            latitude: found.center[1],
            zoom: Math.max(15.0, found.zoom),
            pitch,
            bearing,
          };

          const poly = repSite?.polygon || null;
          const center = repSite?.center || found.center;
          const sqm = repSite?.areaSqm || 0;
          const pyeong = repSite?.areaPyeong || 0;
          const defResult = poly ? analyzeDefenseRegulations(poly, center) : get().defenseAnalysisResult;
          const accessResult = analyzeAccessibility(center, get().accessibilityResult?.rows);

          set({
            selectedRegionId: regionId,
            selectedIdleSiteId: repSite ? repSite.id : null,
            isBorderDistrict: isBorder,
            borderSecurityVisible: isBorder, // 접경지역 선택 시 즉시 visible, 비접경지는 none
            completedPolygon: poly,
            polygonCenter: center,
            polygonArea: poly ? { sqm, pyeong } : get().polygonArea,
            defenseAnalysisResult: defResult,
            accessibilityResult: accessResult,
            viewport: targetVp,
            flyToSignal: {
              ...targetVp,
              timestamp: Date.now(),
              duration: 1800, // 요구사항: duration 1800ms
            },
            metadata: {
              ...get().metadata,
              title: repSite ? `${repSite.name} 공간 분석 보고서` : `${found.name} 공간 분석 보고서`,
              subtitle: repSite
                ? `${found.name} (${found.subregion}) | ${repSite.themeTitle || repSite.devVision}`
                : `${found.name} (${found.subregion}) 일원 공간 분석 및 지형 브리핑`,
            },
          });
        }
      },

      // 북마크 (관심 부지)
      bookmarks: [
        {
          id: 'sample-1',
          name: '양구 해안분지(펀치볼) 전술거점',
          createdAt: '2026.10.07',
          viewport: {
            longitude: 127.9897,
            latitude: 38.1054,
            zoom: 12.6,
            pitch: 52,
            bearing: 15,
          },
        },
        {
          id: 'sample-2',
          name: '춘천 캠프페이지 반환부지',
          createdAt: '2026.10.07',
          viewport: {
            longitude: 127.7342,
            latitude: 37.8853,
            zoom: 12.8,
            pitch: 52,
            bearing: 15,
          },
        },
      ],
      addBookmark: (name) => {
        const vp = get().viewport;
        const newBm: Bookmark = {
          id: 'bm-' + Date.now(),
          name: name.trim() || `관심 부지 (${new Date().toLocaleDateString('ko-KR')})`,
          createdAt: new Date().toLocaleDateString('ko-KR'),
          viewport: { ...vp },
        };
        set({ bookmarks: [newBm, ...get().bookmarks] });
      },
      removeBookmark: (id) => {
        set({ bookmarks: get().bookmarks.filter((b) => b.id !== id) });
      },
      flyToBookmark: (bookmark) => {
        const targetVp = { ...bookmark.viewport };
        set({
          viewport: targetVp,
          flyToSignal: { ...targetVp, timestamp: Date.now(), duration: 1800 },
          metadata: {
            ...get().metadata,
            subtitle: `${bookmark.name} 관측 시점 복원`,
          },
        });
      },

      isOrbiting: false,
      toggleOrbiting: () => set((state) => ({ isOrbiting: !state.isOrbiting })),

      isStreetView: false,
      streetViewTarget: null,
      toggleStreetView: (coords) =>
        set((state) => ({
          isStreetView: !state.isStreetView,
          streetViewTarget: coords || (state.isStreetView ? null : state.polygonCenter),
        })),

      isSunPlaying: false,
      toggleSunPlaying: () => set((state) => ({ isSunPlaying: !state.isSunPlaying })),

      isDrawingMode: false,
      drawingPoints: [],
      completedPolygon: WONJU_DEFAULT_POLYGON,
      polygonCenter: WONJU_DEFAULT_CENTER,
      polygonArea: WONJU_DEFAULT_AREA,
      defenseAnalysisResult: analyzeDefenseRegulations(WONJU_DEFAULT_POLYGON, WONJU_DEFAULT_CENTER),
      showFlightCeiling3D: false,
      showBuildingMass3D: false,
      buildingMassPreset: 'defense_rd',
      customGltfUrl: null,
      setShowFlightCeiling3D: (showFlightCeiling3D) => set({ showFlightCeiling3D }),
      toggleFlightCeiling3D: () =>
        set((state) => ({ showFlightCeiling3D: !state.showFlightCeiling3D })),
      runDefenseAnalysis: () => {
        const poly = get().completedPolygon;
        const center = get().polygonCenter;
        if (poly && center) {
          const result = analyzeDefenseRegulations(poly, center);
          set({ defenseAnalysisResult: result });
        }
      },

      // 교통·인프라 접근성 정량 분석
      accessibilityResult: analyzeAccessibility(WONJU_DEFAULT_CENTER),
      showAccessibilityTable: true,
      hoveredInfrastructureRow: null,
      setShowAccessibilityTable: (showAccessibilityTable) => set({ showAccessibilityTable }),
      toggleAccessibilityTable: () =>
        set((state) => ({ showAccessibilityTable: !state.showAccessibilityTable })),
      setHoveredInfrastructureRow: (row) => set({ hoveredInfrastructureRow: row }),
      updateAccessibilityRow: (rowId, customNote) => {
        const cur = get().accessibilityResult;
        if (!cur) return;
        const updatedRows = cur.rows.map((r) =>
          r.id === rowId ? { ...r, customNote } : r
        );
        set({
          accessibilityResult: {
            ...cur,
            rows: updatedRows,
          },
        });
      },
      runAccessibilityAnalysis: () => {
        const center = get().polygonCenter;
        if (center) {
          const res = analyzeAccessibility(center, get().accessibilityResult?.rows);
          set({ accessibilityResult: res });
        }
      },

      toggleDrawingMode: () => {
        const nextMode = !get().isDrawingMode;
        const vp = get().viewport;
        if (nextMode) {
          // [2D 수직 정사 뷰 전환] pitch 0, bearing 0으로 1초간 전환하여 오차 없이 정밀 편집
          set({
            isDrawingMode: true,
            viewMode: '2D',
            stampMode: false,
            drawingPoints: [],
            completedPolygon: null,
            polygonCenter: null,
            polygonArea: null,
            defenseAnalysisResult: null,
            accessibilityResult: null,
            hoveredInfrastructureRow: null,
          });
          get().flyToLocation({ ...vp, pitch: 0, bearing: 0 }, 1000);
        } else {
          // 드로잉 종료 시 3D 조감도 복귀
          set({
            isDrawingMode: false,
            viewMode: '3D',
          });
          get().flyToLocation({ ...vp, pitch: 55, bearing: 20 }, 1200);
        }
      },

      addDrawingPoint: (point) => {
        const current = get().drawingPoints;
        set({ drawingPoints: [...current, point] });
      },

      completePolygonDrawing: () => {
        const points = get().drawingPoints;
        if (points.length < 3) return;

        const closedRing = [...points];
        if (
          closedRing[0][0] !== closedRing[closedRing.length - 1][0] ||
          closedRing[0][1] !== closedRing[closedRing.length - 1][1]
        ) {
          closedRing.push(closedRing[0]);
        }

        try {
          const polygonFeature = turf.polygon([closedRing]);
          const sqm = Math.round(turf.area(polygonFeature));
          const pyeong = Math.round(sqm / 3.305785);
          const centerPt = turf.centroid(polygonFeature);
          const [centerLng, centerLat] = centerPt.geometry.coordinates;
          const vp = get().viewport;
          const defResult = analyzeDefenseRegulations(polygonFeature, [centerLng, centerLat]);
          const accessResult = analyzeAccessibility([centerLng, centerLat], get().accessibilityResult?.rows);

          set({
            isDrawingMode: false,
            viewMode: '3D',
            drawingPoints: [],
            completedPolygon: polygonFeature,
            polygonCenter: [centerLng, centerLat],
            polygonArea: { sqm, pyeong },
            defenseAnalysisResult: defResult,
            accessibilityResult: accessResult,
          });

          // [3D 조감도 자동 복귀] 드로잉 완료 후 pitch 55, bearing 20 복귀
          get().flyToLocation({ ...vp, pitch: 55, bearing: 20 }, 1200);
        } catch (e) {
          console.error('Failed to calculate polygon area:', e);
        }
      },

      resetPolygonDrawing: () => {
        const vp = get().viewport;
        set({
          isDrawingMode: false,
          stampMode: false,
          drawingPoints: [],
          completedPolygon: null,
          polygonCenter: null,
          polygonArea: null,
          defenseAnalysisResult: null,
          accessibilityResult: null,
          hoveredInfrastructureRow: null,
          viewMode: '3D',
        });
        get().flyToLocation({ ...vp, pitch: 55, bearing: 20 }, 1000);
      },

      // 부지 폴리곤 렌더링 스타일
      polygonStyle: 'emerald',
      setPolygonStyle: (polygonStyle) => set({ polygonStyle }),

      // 목표 면적(평/㎡) 기반 정형 템플릿(스탬프) 생성기
      stampMode: false,
      stampAreaPyeong: 3000,
      stampShape: 'square',
      setStampMode: (stampMode) => {
        const vp = get().viewport;
        set({ stampMode, isDrawingMode: false });
        if (stampMode) {
          // 정밀 스탬프 배치를 위해 2D 수직 뷰로 전환
          set({ viewMode: '2D' });
          get().flyToLocation({ ...vp, pitch: 0, bearing: 0 }, 800);
        }
      },
      setStampAreaPyeong: (stampAreaPyeong) => set({ stampAreaPyeong }),
      setStampShape: (stampShape) => set({ stampShape }),

      applyStampAt: (centerLngLat: [number, number]) => {
        const pyeong = get().stampAreaPyeong;
        const sqm = Math.round(pyeong * 3.305785);
        const shape = get().stampShape;
        const poly = createStampPolygon(centerLngLat, sqm, shape);

        const centerPt = turf.centroid(poly);
        const [cLng, cLat] = centerPt.geometry.coordinates;
        const vp = get().viewport;
        const defResult = analyzeDefenseRegulations(poly, [cLng, cLat]);
        const accessResult = analyzeAccessibility([cLng, cLat], get().accessibilityResult?.rows);

        set({
          stampMode: false,
          isDrawingMode: false,
          completedPolygon: poly,
          polygonCenter: [cLng, cLat],
          polygonArea: { sqm, pyeong },
          defenseAnalysisResult: defResult,
          accessibilityResult: accessResult,
          viewMode: '3D',
        });

        // 3D 조감도로 비행 복귀
        get().flyToLocation({ ...vp, pitch: 55, bearing: 20 }, 1200);
      },

      // 폴리곤 회전
      rotatePolygon: (deltaDegrees: number) => {
        const poly = get().completedPolygon;
        const center = get().polygonCenter;
        if (!poly || !center) return;
        try {
          const rotated = turf.transformRotate(poly, deltaDegrees, { pivot: center });
          const defResult = analyzeDefenseRegulations(rotated, center);
          set({ completedPolygon: rotated, defenseAnalysisResult: defResult });
        } catch (e) {
          console.error('Failed to rotate polygon:', e);
        }
      },

      // 폴리곤 이동
      movePolygon: (deltaLng: number, deltaLat: number) => {
        const poly = get().completedPolygon;
        const center = get().polygonCenter;
        if (!poly || !center) return;
        try {
          const newCenter: [number, number] = [center[0] + deltaLng, center[1] + deltaLat];
          const coords = poly.geometry.coordinates[0].map(([lng, lat]) => [
            lng + deltaLng,
            lat + deltaLat,
          ]);
          const updated = turf.polygon([coords]);
          const defResult = analyzeDefenseRegulations(updated, newCenter);
          const accessResult = analyzeAccessibility(newCenter, get().accessibilityResult?.rows);
          set({
            completedPolygon: updated,
            polygonCenter: newCenter,
            defenseAnalysisResult: defResult,
            accessibilityResult: accessResult,
          });
        } catch (e) {
          console.error('Failed to move polygon:', e);
        }
      },

      // 폴리곤 직접 지정
      setPolygonDirectly: (feature: GeoJSON.Feature<GeoJSON.Polygon>) => {
        try {
          const sqm = Math.round(turf.area(feature));
          const pyeong = Math.round(sqm / 3.305785);
          const centerPt = turf.centroid(feature);
          const [cLng, cLat] = centerPt.geometry.coordinates;
          const vp = get().viewport;
          const defResult = analyzeDefenseRegulations(feature, [cLng, cLat]);
          const accessResult = analyzeAccessibility([cLng, cLat], get().accessibilityResult?.rows);

          set({
            isDrawingMode: false,
            stampMode: false,
            completedPolygon: feature,
            polygonCenter: [cLng, cLat],
            polygonArea: { sqm, pyeong },
            defenseAnalysisResult: defResult,
            accessibilityResult: accessResult,
            viewMode: '3D',
          });

          get().flyToLocation(
            {
              ...vp,
              longitude: cLng,
              latitude: cLat,
              zoom: Math.max(vp.zoom, 14.5),
              pitch: 55,
              bearing: 20,
            },
            1200
          );
        } catch (e) {
          console.error('Failed to set polygon directly:', e);
        }
      },

      // 좌표열 텍스트로부터 폴리곤 생성
      setPolygonFromCoords: (coords: [number, number][]) => {
        if (coords.length < 3) return;
        const closed = [...coords];
        if (
          closed[0][0] !== closed[closed.length - 1][0] ||
          closed[0][1] !== closed[closed.length - 1][1]
        ) {
          closed.push(closed[0]);
        }
        const poly = turf.polygon([closed]);
        get().setPolygonDirectly(poly);
      },

      // 3단 보고서 슬라이드 팩 및 PPTX 내보내기
      slidePackSignal: null,
      slidePackProgress: DEFAULT_SLIDE_PACK_PROGRESS,
      siteAnalysis: null,
      triggerSlidePackExport: () => set({ slidePackSignal: Date.now() }),
      setSlidePackProgress: (progress) =>
        set((state) => ({
          slidePackProgress: { ...state.slidePackProgress, ...progress },
        })),
      resetSlidePackProgress: () => set({ slidePackProgress: DEFAULT_SLIDE_PACK_PROGRESS }),
      // 가상 3D 건축 매스(Massing) 구상안 메서드
      setShowBuildingMass3D: (showBuildingMass3D) => set({ showBuildingMass3D }),
      toggleBuildingMass3D: () =>
        set((state) => ({ showBuildingMass3D: !state.showBuildingMass3D })),
      setBuildingMassPreset: (buildingMassPreset) => set({ buildingMassPreset }),
      setCustomGltfUrl: (customGltfUrl) => set({ customGltfUrl }),

      // V-World API 연결 상태 실시간 진단
      vworldDiagnostic: DEFAULT_VWORLD_DIAGNOSTIC,
      setVworldDiagnostic: (data) =>
        set((state) => ({
          vworldDiagnostic: { ...state.vworldDiagnostic, ...data },
        })),

      // [신규] 국토교통부 공공데이터포털(건축HUB & 전국 교량·터널) 실시간 진단 상태
      molitDiagnostic: DEFAULT_MOLIT_DIAGNOSTIC,
      setMolitDiagnostic: (data) =>
        set((state) => ({
          molitDiagnostic: { ...state.molitDiagnostic, ...data },
        })),

      // 전략 군 유휴지 실증 프리셋 (강원 18개 시·군 전역 거점 통합)
      selectedIdleSiteId: 'wj-1st-logistics',
      selectIdleSite: (siteId: string) => {
        const gangwon18 = getGangwon18MilitarySiteById(siteId);
        const gangwonSite = gangwon18 || getGangwonMilitarySiteById(siteId);
        const legacySite = MILITARY_IDLE_SITES.find((s) => s.id === siteId);
        const found = gangwonSite || legacySite;
        if (!found) return;

        const canonicalId = gangwonSite ? gangwonSite.id : siteId;
        const isBorder = (BORDER_DISTRICT_IDS as readonly string[]).includes(found.regionId);
        const center = found.center;
        const poly = found.polygon;
        const sqm = found.areaSqm;
        const pyeong = found.areaPyeong;
        const defResult = analyzeDefenseRegulations(poly, center);
        const accessResult = analyzeAccessibility(center, get().accessibilityResult?.rows);

        // 3D 항공 뷰 (pitch: 55°, bearing: 20°)
        const targetVp: ViewportState = {
          longitude: center[0],
          latitude: center[1],
          zoom: found.recommendedCamera?.zoom || 15.6,
          pitch: 55,
          bearing: 20,
        };

        const strategicFacilities = generateStrategicFacilities(canonicalId, 100);

        set((state) => ({
          selectedIdleSiteId: canonicalId,
          selectedRegionId: found.regionId,
          isBorderDistrict: isBorder,
          borderSecurityVisible: isBorder,
          isDrawingMode: false,
          stampMode: false,
          completedPolygon: poly,
          polygonCenter: center,
          polygonArea: { sqm, pyeong },
          defenseAnalysisResult: defResult,
          accessibilityResult: accessResult,
          viewMode: '3D',
          layers: {
            ...state.layers,
          },
          placedFacilities: state.placedFacilities,
          selectedFacilityId: state.selectedFacilityId,
          metadata: {
            ...state.metadata,
            title: `${found.name} 공간 분석 보고서`,
            subtitle: `${found.district} | ${'themeTitle' in found ? (found as any).themeTitle : found.devVision}`,
          },
          viewport: targetVp,
          flyToSignal: {
            ...targetVp,
            timestamp: Date.now(),
            duration: 1800,
          },
        }));
      },

      // 토목·지형 단면 및 3단 경사도 분석 도구
      showSlopeAnalysis: false,
      toggleSlopeAnalysis: () => set((state) => ({ showSlopeAnalysis: !state.showSlopeAnalysis })),
      showTerrainProfile: false,
      setShowTerrainProfile: (showTerrainProfile) => set({ showTerrainProfile }),
      toggleTerrainProfile: () => set((state) => ({ showTerrainProfile: !state.showTerrainProfile })),

      // 대형 스크린 브리핑 전용 프레젠테이션(전체화면) 모드
      isPresentationMode: false,
      togglePresentationMode: () => set((state) => ({ isPresentationMode: !state.isPresentationMode })),
      setIsPresentationMode: (isPresentationMode) => set({ isPresentationMode }),

      // [신규] 좌측 컨트롤 패널 접기/펼치기
      isSidebarCollapsed: false,
      toggleSidebarCollapse: () => set((state) => ({ isSidebarCollapsed: !state.isSidebarCollapsed })),
      setIsSidebarCollapsed: (isSidebarCollapsed) => set({ isSidebarCollapsed }),

      // 모바일 반응형 제어 패널 서랍 토글
      isMobilePanelOpen: false,
      isInspectorOpen: false,
      toggleMobilePanel: () => set((state) => ({ isMobilePanelOpen: !state.isMobilePanelOpen })),
      setIsMobilePanelOpen: (isMobilePanelOpen) => set({ isMobilePanelOpen }),

      // 실시간 일조/태양광 셰이딩 (09:00 ~ 18:00)
      sunHour: 14,
      setSunHour: (sunHour) => set({ sunHour }),

      // 3D 가시권(Viewshed/사계) 간이 분석기
      isViewshedMode: false,
      viewshedResult: null,
      toggleViewshedMode: () =>
        set((state) => ({
          isViewshedMode: !state.isViewshedMode,
          isMeasureMode: false,
          isDrawingMode: false,
          stampMode: false,
        })),
      setViewshedResult: (viewshedResult) => set({ viewshedResult }),
      clearViewshed: () => set({ viewshedResult: null, isViewshedMode: false }),

      // 다목적 3D 측정기 (직선거리 · 높이 · 다각형 면적)
      isMeasureMode: false,
      measureSubtype: 'distance',
      measurePoints: [],
      measureResult: null,
      toggleMeasureMode: () =>
        set((state) => ({
          isMeasureMode: !state.isMeasureMode,
          isViewshedMode: false,
          isDrawingMode: false,
          stampMode: false,
          isPinMode: false,
          isArrowMode: false,
          measurePoints: [],
          measureResult: null,
        })),
      setMeasureMode: (mode) => {
        if (typeof mode === 'boolean') {
          set({
            isMeasureMode: mode,
            measurePoints: [],
            measureResult: null,
            ...(mode
              ? {
                  isViewshedMode: false,
                  isDrawingMode: false,
                  stampMode: false,
                  isPinMode: false,
                  isArrowMode: false,
                }
              : {}),
          });
        } else if (typeof mode === 'string') {
          set({
            isMeasureMode: true,
            measureSubtype: mode as Measure3DSubtype,
            measurePoints: [],
            measureResult: null,
            isViewshedMode: false,
            isDrawingMode: false,
            stampMode: false,
            isPinMode: false,
            isArrowMode: false,
          });
        } else if (mode === null) {
          set({ isMeasureMode: false, measurePoints: [], measureResult: null });
        }
      },
      setMeasureSubtype: (measureSubtype) =>
        set({ measureSubtype, measurePoints: [], measureResult: null }),
      setMeasurePoints: (measurePoints) => set({ measurePoints }),
      addMeasurePoint: (point) => {
        const subtype = get().measureSubtype;
        const current = get().measurePoints;
        if (subtype === 'distance' && current.length >= 2) {
          set({ measurePoints: [point], measureResult: null });
        } else if (subtype === 'height' && current.length >= 2) {
          set({ measurePoints: [point], measureResult: null });
        } else {
          set({ measurePoints: [...current, point] });
        }
      },
      setMeasureResult: (measureResult) => set({ measureResult }),
      clearMeasure: () => set({ measurePoints: [], measureResult: null, isMeasureMode: false }),

      // [3D 일조권 및 연속 일조 시간 시뮬레이션]
      sunSeason: 'winter_solstice',
      setSunSeason: (sunSeason) => set({ sunSeason }),
      continuousDaylightResult: null,
      setContinuousDaylightResult: (continuousDaylightResult) => set({ continuousDaylightResult }),

      // [군 유휴부지 사업성 및 용적률/건폐율 시뮬레이션]
      siteFeasibilityResult: null,
      setSiteFeasibilityResult: (siteFeasibilityResult) => set({ siteFeasibilityResult }),
      idleSiteScenario: 'defense_valley',
      setIdleSiteScenario: (idleSiteScenario) => set({ idleSiteScenario }),

      // [3D 공간 주석 핀 (Billboard Pin)]
      spatialPins: [],
      isPinMode: false,
      togglePinMode: () =>
        set((state) => ({
          isPinMode: !state.isPinMode,
          isArrowMode: false,
          isDrawingMode: false,
          stampMode: false,
          isViewshedMode: false,
          isMeasureMode: false,
        })),
      addSpatialPin: (pin) => {
        const newPin: SpatialPin = {
          ...pin,
          id: 'pin-' + Date.now(),
        };
        set({ spatialPins: [...get().spatialPins, newPin] });
      },
      updateSpatialPin: (id, updates) => {
        set({
          spatialPins: get().spatialPins.map((p) =>
            p.id === id ? { ...p, ...updates } : p
          ),
        });
      },
      removeSpatialPin: (id) => {
        set({ spatialPins: get().spatialPins.filter((p) => p.id !== id) });
      },
      clearSpatialPins: () => set({ spatialPins: [] }),

      // [3D 계획·접근 축선 전술 화살표 (Tactical Arrow)]
      tacticalArrows: [],
      isArrowMode: false,
      arrowDraftPoints: [],
      toggleArrowMode: () =>
        set((state) => ({
          isArrowMode: !state.isArrowMode,
          isPinMode: false,
          isDrawingMode: false,
          stampMode: false,
          isViewshedMode: false,
          isMeasureMode: false,
          arrowDraftPoints: [],
        })),
      addArrowDraftPoint: (point) => {
        const current = get().arrowDraftPoints;
        if (current.length === 0) {
          set({ arrowDraftPoints: [point] });
        } else {
          const start = current[0];
          const newArrow: TacticalArrow = {
            id: 'arrow-' + Date.now(),
            points: [start, point],
            label: '계획 접근축선',
            color: '#06B6D4',
            widthMeters: 8,
            headWidthMeters: 16,
          };
          set({
            tacticalArrows: [...get().tacticalArrows, newArrow],
            arrowDraftPoints: [],
          });
        }
      },
      completeArrow: (label = '계획 접근축선', color = '#06B6D4') => {
        const pts = get().arrowDraftPoints;
        if (pts.length >= 2) {
          const newArrow: TacticalArrow = {
            id: 'arrow-' + Date.now(),
            points: pts,
            label,
            color,
            widthMeters: 8,
            headWidthMeters: 16,
          };
          set({
            tacticalArrows: [...get().tacticalArrows, newArrow],
            arrowDraftPoints: [],
          });
        }
      },
      removeTacticalArrow: (id) => {
        set({ tacticalArrows: get().tacticalArrows.filter((a) => a.id !== id) });
      },
      clearTacticalArrows: () => set({ tacticalArrows: [], arrowDraftPoints: [] }),

      // [강원 지형 특화 저류·침수 수위 시뮬레이터]
      waterLevel: {
        enabled: false,
        elevation: 100,
      },
      setWaterLevel: (val) =>
        set((state) => ({
          waterLevel:
            typeof val === 'number'
              ? { ...state.waterLevel, elevation: val }
              : { ...state.waterLevel, ...val },
        })),
      toggleWaterLevel: () =>
        set((state) => ({
          waterLevel: { ...state.waterLevel, enabled: !state.waterLevel.enabled },
        })),

      // [도정·국방 표준 도면 타이틀 블록]
      showTitleBlock: false,
      toggleTitleBlock: () => set((state) => ({ showTitleBlock: !state.showTitleBlock })),

      // [국방·보안 브리핑] 3D 감시 센서 콘 (Sensor FOV Frustum)
      surveillanceSensors: [],
      isSensorPlacementMode: false,
      selectedSensorFov: 90,
      selectedSensorRange: 300,
      toggleSensorPlacementMode: () =>
        set((state) => ({ isSensorPlacementMode: !state.isSensorPlacementMode })),
      setSelectedSensorFov: (fov) => set({ selectedSensorFov: fov }),
      setSelectedSensorRange: (range) => set({ selectedSensorRange: range }),
      addSurveillanceSensor: (sensor) => {
        const id = `sensor-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        set((state) => ({
          surveillanceSensors: [...state.surveillanceSensors, { ...sensor, id }],
          isSensorPlacementMode: false,
        }));
      },
      updateSurveillanceSensor: (id, updates) =>
        set((state) => ({
          surveillanceSensors: state.surveillanceSensors.map((s) =>
            s.id === id ? { ...s, ...updates } : s
          ),
        })),
      removeSurveillanceSensor: (id) =>
        set((state) => ({
          surveillanceSensors: state.surveillanceSensors.filter((s) => s.id !== id),
        })),
      clearSurveillanceSensors: () => set({ surveillanceSensors: [] }),

      // [국방·보안 브리핑] 정찰 드론(UAV) 3D 경로 비행 시뮬레이터
      uavFlight: {
        isActive: false,
        cameraMode: 'orbit',
        speedKmh: 40,
        altitudeMeters: 80,
      },
      toggleUavFlight: () =>
        set((state) => ({
          uavFlight: {
            ...state.uavFlight,
            isActive: !state.uavFlight.isActive,
            cameraMode: state.uavFlight.isActive ? 'orbit' : state.uavFlight.cameraMode,
          },
        })),
      setUavCameraMode: (cameraMode) =>
        set((state) => ({
          uavFlight: { ...state.uavFlight, cameraMode },
        })),
      setUavFlightSpeed: (speedKmh) =>
        set((state) => ({
          uavFlight: { ...state.uavFlight, speedKmh },
        })),
      setUavFlightAltitude: (altitudeMeters) =>
        set((state) => ({
          uavFlight: { ...state.uavFlight, altitudeMeters },
        })),
      updateUavTelemetry: (currentLngLat, currentBearing, currentElevation) =>
        set((state) => ({
          uavFlight: {
            ...state.uavFlight,
            currentLngLat,
            currentBearing,
            currentElevation,
          },
        })),

      // [3D 토공량(절토·성토 Cut & Fill) 산출 엔진]
      cutFill: {
        enabled: false,
        gridSizeMeters: 10,
        targetElevation: null,
        result: null,
        isCalculating: false,
      },
      toggleCutFill: () =>
        set((state) => ({
          cutFill: {
            ...state.cutFill,
            enabled: !state.cutFill.enabled,
          },
        })),
      setCutFillEnabled: (enabled) =>
        set((state) => ({
          cutFill: {
            ...state.cutFill,
            enabled,
          },
        })),
      setCutFillGridSize: (gridSizeMeters) =>
        set((state) => ({
          cutFill: {
            ...state.cutFill,
            gridSizeMeters,
          },
        })),
      setCutFillTargetElevation: (targetElevation) =>
        set((state) => ({
          cutFill: {
            ...state.cutFill,
            targetElevation,
          },
        })),
      setCutFillResult: (result) =>
        set((state) => ({
          cutFill: {
            ...state.cutFill,
            result,
            isCalculating: false,
          },
        })),
      setCutFillCalculating: (isCalculating) =>
        set((state) => ({
          cutFill: {
            ...state.cutFill,
            isCalculating,
          },
        })),
      resetCutFill: () =>
        set((state) => ({
          cutFill: {
            enabled: false,
            gridSizeMeters: 10,
            targetElevation: null,
            result: null,
            isCalculating: false,
          },
        })),

      // [Deck.gl Tile3DLayer 기반 3D Tiles 스트리밍]
      tile3DStream: {
        enabled: false,
        url: SAMPLE_3D_TILES_PRESETS.vworld_3d_buildings.url,
        presetId: 'vworld_3d_buildings',
        opacity: 1.0,
        maximumScreenSpaceError: 16,
        maximumMemoryUsage: 256,
        pointSize: 2.0,
        isLoading: false,
        statusText: '🟢 고정밀 3D 타일셋 스트리밍 가동 중 (전 지역 활성화)',
        tilesLoadedCount: 0,
      },
      toggleTile3DStream: () =>
        set((state) => {
          const nextEnabled = !state.tile3DStream.enabled;
          const nextMode: RenderMode3D = nextEnabled ? 'tiles3d' : 'facade';
          return {
            tile3DStream: {
              ...state.tile3DStream,
              enabled: nextEnabled,
              statusText: nextEnabled
                ? '🟢 고정밀 3D 타일셋 스트리밍 가동 중 (실측 디지털 트윈)'
                : '⚪ 3D 타일셋 일시 정지 (LOD2 실사 메쉬 가동 중)',
            },
            renderMode3D: nextMode,
            detail3DMode: 'lod2',
            layers: {
              ...state.layers,
              buildings3D: true,
            },
            master3DConfig: {
              ...state.master3DConfig,
              enabled: true,
              mode: nextMode,
              lodLevel: 'lod2',
              tilesetStreaming: nextEnabled,
            },
          };
        }),
      setTile3DStreamEnabled: (enabled) =>
        set((state) => {
          const nextMode: RenderMode3D = enabled ? 'tiles3d' : 'facade';
          return {
            tile3DStream: {
              ...state.tile3DStream,
              enabled,
              statusText: enabled
                ? '🟢 고정밀 3D 타일셋 스트리밍 가동 중 (실측 디지털 트윈)'
                : '⚪ 3D 타일셋 일시 정지 (LOD2 실사 메쉬 가동 중)',
            },
            renderMode3D: nextMode,
            detail3DMode: 'lod2',
            layers: {
              ...state.layers,
              buildings3D: true,
            },
            master3DConfig: {
              ...state.master3DConfig,
              enabled: true,
              mode: nextMode,
              lodLevel: 'lod2',
              tilesetStreaming: enabled,
            },
          };
        }),
      setTile3DStreamUrl: (url) =>
        set((state) => ({
          tile3DStream: {
            ...state.tile3DStream,
            url,
            presetId: 'custom',
            enabled: true,
            statusText: `🟢 사용자 지정 3D Tiles 연결됨 (${url.slice(0, 32)}...)`,
          },
          renderMode3D: 'facade',
          detail3DMode: 'lod2',
        })),
      setTile3DStreamPreset: (presetId, customUrl) =>
        set((state) => {
          const preset = SAMPLE_3D_TILES_PRESETS[presetId];
          const statusMap: Record<Tile3DPresetId, string> = {
            vworld_3d_buildings: '🟢 브이월드 실사 3D 마스터 렌더러 가동',
            google_3d: '🟢 Google Photorealistic 3D Tiles 연동 가동',
            cesium_osm: '🟢 Cesium Ion OSM Buildings 3D 메쉬 연동 가동',
            sample_city: '🟢 도시 모델 (b3dm) 클린 화이트 매스 렌더링 가동',
            sample_pointcloud: '🟢 고밀도 LiDAR 공간 점군 (pnts) 가동',
            custom: '🟢 사용자 지정 OGC 3D Tiles 스트리밍 가동',
          };
          const resolvedUrl = customUrl || (presetId === 'custom' ? state.tile3DStream.url : (preset?.url || state.tile3DStream.url));
          return {
            tile3DStream: {
              ...state.tile3DStream,
              presetId,
              url: resolvedUrl,
              enabled: true,
              statusText: statusMap[presetId] || '🟢 3D 타일셋 스트리밍 가동',
            },
            renderMode3D: 'facade',
            detail3DMode: 'lod2',
          };
        }),
      setTile3DStreamOpacity: (opacity) =>
        set((state) => ({
          tile3DStream: {
            ...state.tile3DStream,
            opacity: Math.max(0.0, Math.min(1.0, opacity)),
          },
        })),
      setTile3DStreamSse: (maximumScreenSpaceError) =>
        set((state) => ({
          tile3DStream: {
            ...state.tile3DStream,
            maximumScreenSpaceError,
          },
        })),
      setTile3DStreamPointSize: (pointSize) =>
        set((state) => ({
          tile3DStream: {
            ...state.tile3DStream,
            pointSize: Math.max(1.0, Math.min(10.0, pointSize)),
          },
        })),
      setTile3DStreamStatus: (statusText, isLoading, tilesLoadedCount, verticesLoadedCount) =>
        set((state) => {
          const prev = state.tile3DStream;
          const nextStatus = statusText !== undefined ? statusText : prev.statusText;
          const nextLoading = isLoading !== undefined ? isLoading : prev.isLoading;
          const nextCount = tilesLoadedCount !== undefined ? tilesLoadedCount : prev.tilesLoadedCount;
          const nextVerts = verticesLoadedCount !== undefined ? verticesLoadedCount : prev.verticesLoadedCount;
          if (
            nextStatus === prev.statusText &&
            nextLoading === prev.isLoading &&
            nextCount === prev.tilesLoadedCount &&
            nextVerts === prev.verticesLoadedCount
          ) {
            return state;
          }
          return {
            tile3DStream: {
              ...prev,
              statusText: nextStatus,
              isLoading: nextLoading,
              tilesLoadedCount: nextCount,
              verticesLoadedCount: nextVerts,
            },
          };
        }),

      // [2단계: 3D 인터랙티브 배치 시설물 & TransformControls 관리 - 초기 0개, [+ 배치] 시에만 생성]
      placedFacilities: [],
      selectedFacilityId: null,
      transformGizmoMode: 'translate',
      placingFacilityPreset: null,
      setPlacingFacilityPreset: (preset) => set({ placingFacilityPreset: preset }),

      // [3D 디테일 LOD 모드: V-World 공식 실사 디지털 트윈(LOD2 실사 파사드 16종 + 옥상 디테일) 기본 활성화]
      detail3DMode: 'lod2',
      setDetail3DMode: (mode) =>
        set((s) => {
          const nextMode: RenderMode3D = mode === 'lod2' ? 'facade' : 'native';
          return {
            detail3DMode: mode,
            renderMode3D: nextMode,
            layers: {
              ...s.layers,
              buildings3D: true,
            },
            master3DConfig: {
              ...s.master3DConfig,
              enabled: true,
              mode: nextMode,
              lodLevel: mode,
            },
          };
        }),
      toggleDetail3DMode: () =>
        set((s) => {
          const next: Detail3DMode = s.detail3DMode === 'lod2' ? 'lod1' : 'lod2';
          const nextMode: RenderMode3D = next === 'lod2' ? 'facade' : 'native';
          return {
            detail3DMode: next,
            renderMode3D: nextMode,
            layers: {
              ...s.layers,
              buildings3D: true,
            },
            master3DConfig: {
              ...s.master3DConfig,
              enabled: true,
              mode: nextMode,
              lodLevel: next,
            },
          };
        }),

      // [1단계: 단일 통합 3D 마스터 컨트롤 설정]
      master3DConfig: {
        enabled: true,
        mode: 'native',
        lodLevel: 'lod1',
        tilesetStreaming: false,
        vworldTheme: 'photorealistic',
        xdoStreaming: false,
      },
      setMaster3DConfig: (updates) =>
        set((state) => {
          const merged: Master3DConfig = {
            ...state.master3DConfig,
            ...updates,
          };
          return {
            master3DConfig: merged,
            renderMode3D: merged.mode,
            detail3DMode: merged.lodLevel,
            layers: {
              ...state.layers,
              buildings3D: merged.enabled,
            },
            tile3DStream: {
              ...state.tile3DStream,
              enabled: merged.tilesetStreaming,
              statusText: merged.tilesetStreaming
                ? '🟢 고정밀 3D 타일셋 스트리밍 가동 중 (실측 디지털 트윈)'
                : '⚪ 3D 타일셋 일시 정지 (LOD2 실사 메쉬 가동 중)',
            },
            buildingTheme: merged.vworldTheme,
          };
        }),

      // [통합 단일화] V-World 한국형 실사 3D 마스터 렌더러 (강원 18개 시·군 전역 실사 파사드 60fps 무결점 기본 활성화)
      renderMode3D: 'facade',
      setRenderMode3D: (mode) =>
        set((s) => {
          const isTiles = mode === 'tiles3d';
          const isNative = mode === 'native';
          const nextLod: Detail3DMode = isNative ? 'lod1' : 'lod2';
          return {
            renderMode3D: mode,
            detail3DMode: nextLod,
            layers: {
              ...s.layers,
              buildings3D: true, // 절대 0동 소실 방지!
            },
            tile3DStream: {
              ...s.tile3DStream,
              enabled: isTiles,
              statusText: isTiles
                ? '🟢 고정밀 3D 타일셋 스트리밍 가동 중 (실측 디지털 트윈)'
                : '⚪ 3D 타일셋 일시 정지 (V-World 실사 메쉬 가동 중)',
            },
            master3DConfig: {
              ...s.master3DConfig,
              enabled: true,
              mode,
              lodLevel: nextLod,
              tilesetStreaming: isTiles,
            },
          };
        }),

      // [신규] 좌측 분석 패널 3단 탭
      activeSidebarTab: 'terrain_infra',
      setActiveSidebarTab: (tab) => set({ activeSidebarTab: tab }),

      // 우측 하단 접이식 도면 범례(LegendBox)
      showLegendBox: true,
      setShowLegendBox: (val) => set({ showLegendBox: val }),
      toggleLegendBox: () => set((s) => ({ showLegendBox: !s.showLegendBox })),

      // [신규] 3D 타일셋 커스텀 URL 직접 입력 및 테스트 모달 상태
      isCustom3DTilesModalOpen: false,
      setCustom3DTilesModalOpen: (open) => set({ isCustom3DTilesModalOpen: open }),

      // [신규 벤더링]: 전술 정찰 광학계/열화상(FLIR)/야간투시(NVG)/CRT 렌즈 모드 상태
      reconOpticsMode: 'optical',
      setReconOpticsMode: (mode) => set({ reconOpticsMode: mode }),

      // [신규 벤더링]: 강원 군 유휴지 후보지 다각적 비교 분석 매트릭스 모달
      isCompareMatrixOpen: false,
      setCompareMatrixOpen: (open) => set({ isCompareMatrixOpen: open }),
      toggleCompareMatrix: () => set((s) => ({ isCompareMatrixOpen: !s.isCompareMatrixOpen })),

      // [대규모 2차 벤더링]: 기상 시뮬레이션 프리셋
      weatherPreset: 'clear',
      setWeatherPreset: (preset) => set({ weatherPreset: preset }),

      // [대규모 2차 벤더링]: 접경·군사시설보호구역 위험도 & 비행안전 분석 매트릭스 모달
      isBorderRiskModalOpen: false,
      setBorderRiskModalOpen: (open) => set({ isBorderRiskModalOpen: open }),
      toggleBorderRiskModal: () => set((s) => ({ isBorderRiskModalOpen: !s.isBorderRiskModalOpen })),

      addPlacedFacility: (presetId, customCoords, customElevation) => {
        const state = get();
        const preset = FACILITY_PRESETS[presetId];
        const existing = Array.isArray(state.placedFacilities) ? state.placedFacilities : [];
        const count = existing.filter((f) => f.presetId === presetId).length + 1;
        const name = `${preset?.name || presetId} #${count}`;
        const coords: [number, number] =
          customCoords || state.polygonCenter || [state.viewport.longitude, state.viewport.latitude];
        const elevation = customElevation !== undefined ? customElevation : 100;
        const newFacility: PlacedFacility3D = {
          id: `facility-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          presetId,
          name,
          coords,
          elevation,
          rotationY: 0,
          scale: 1,
          heightMeters: preset?.defaultHeight || 20,
          createdAt: Date.now(),
        };

        set((s) => ({
          placedFacilities: [...(Array.isArray(s.placedFacilities) ? s.placedFacilities : []), newFacility],
          selectedFacilityId: newFacility.id,
        }));
        return newFacility.id;
      },

      removePlacedFacility: (id) =>
        set((s) => ({
          placedFacilities: s.placedFacilities.filter((f) => f.id !== id),
          selectedFacilityId: s.selectedFacilityId === id ? null : s.selectedFacilityId,
        })),

      clearAllPlacedFacilities: () =>
        set({
          placedFacilities: [],
          selectedFacilityId: null,
        }),

      setPlacedFacilities: (facilities) =>
        set({
          placedFacilities: facilities,
          selectedFacilityId: facilities.length > 0 ? facilities[0].id : null,
        }),

      autoDeployMasterplan: () => {
        const state = get();
        const facilities = MilitarySiteUtilizationEngine.generateMasterplanFacilities(
          state.selectedIdleSiteId,
          state.idleSiteScenario
        );
        set({
          placedFacilities: facilities,
          selectedFacilityId: facilities.length > 0 ? facilities[0].id : null,
        });
      },

      clearPlacedFacilities: () =>
        set({
          placedFacilities: [],
          selectedFacilityId: null,
        }),

      selectFacility: (id) =>
        set({
          selectedFacilityId: id,
        }),

      updateFacilityTransform: (id, updates) =>
        set((s) => ({
          placedFacilities: s.placedFacilities.map((f) =>
            f.id === id ? { ...f, ...updates } : f
          ),
        })),

      setTransformGizmoMode: (mode) =>
        set({
          transformGizmoMode: mode,
        }),

      // [3단계 신규: 3D 전술 탐지 돔, 보안 펜스, 입체 가시선(LOS)]
      threatDome: {
        enabled: false,
        coords: WONJU_DEFAULT_CENTER,
        elevation: 100,
        radiusMeters: 3000,
        color: '#06B6D4',
        name: '국방 조기경보·방공 레이더 탐지 돔',
      },
      securityWall: {
        enabled: false,
        heightMeters: 6,
        color: '#F59E0B',
        pulseSpeed: 0.3,
      },
      losAnalysis: {
        isActive: false,
        step: 'idle',
        pointA: null,
        pointB: null,
        result: null,
        observerHeight: 15,
        targetHeight: 2,
        viewshedMode: false,
        viewshedRadius: 1500,
        viewshedResult: null,
      },

      setThreatDome: (updates) =>
        set((s) => ({
          threatDome: { ...s.threatDome, ...updates },
        })),

      toggleThreatDome: () =>
        set((s) => ({
          threatDome: { ...s.threatDome, enabled: !s.threatDome.enabled },
        })),

      setSecurityWall: (updates) =>
        set((s) => ({
          securityWall: { ...s.securityWall, ...updates },
        })),

      toggleSecurityWall: () =>
        set((s) => ({
          securityWall: { ...s.securityWall, enabled: !s.securityWall.enabled },
        })),

      startLosAnalysis: (options) =>
        set((s) => ({
          losAnalysis: {
            isActive: true,
            step: 'pick_a',
            pointA: null,
            pointB: null,
            result: null,
            observerHeight: options?.observerHeight ?? s.losAnalysis.observerHeight ?? 15,
            targetHeight: 2,
            viewshedMode: options?.viewshedMode ?? s.losAnalysis.viewshedMode ?? false,
            viewshedRadius: s.losAnalysis.viewshedRadius ?? 1500,
            viewshedResult: null,
          },
        })),

      setLosPointA: (point) =>
        set((s) => ({
          losAnalysis: {
            ...s.losAnalysis,
            step: s.losAnalysis.viewshedMode ? 'analyzed' : 'pick_b',
            pointA: { ...point, heightOffset: s.losAnalysis.observerHeight ?? point.heightOffset ?? 15 },
          },
        })),

      setLosPointB: (point) =>
        set((s) => ({
          losAnalysis: {
            ...s.losAnalysis,
            step: 'analyzed',
            pointB: { ...point, heightOffset: s.losAnalysis.targetHeight ?? point.heightOffset ?? 2 },
          },
        })),

      setLosResult: (result) =>
        set((s) => ({
          losAnalysis: {
            ...s.losAnalysis,
            result,
          },
        })),

      setLosObserverHeight: (height) =>
        set((s) => ({
          losAnalysis: {
            ...s.losAnalysis,
            observerHeight: height,
            pointA: s.losAnalysis.pointA
              ? { ...s.losAnalysis.pointA, heightOffset: height }
              : null,
          },
        })),

      setLosViewshedMode: (enabled) =>
        set((s) => ({
          losAnalysis: {
            ...s.losAnalysis,
            viewshedMode: enabled,
          },
        })),

      setLosViewshedRadius: (radius) =>
        set((s) => ({
          losAnalysis: {
            ...s.losAnalysis,
            viewshedRadius: radius,
          },
        })),

      setLosViewshedResult: (result) =>
        set((s) => ({
          losAnalysis: {
            ...s.losAnalysis,
            viewshedResult: result,
          },
        })),

      resetLosAnalysis: () =>
        set({
          losAnalysis: {
            isActive: false,
            step: 'idle',
            pointA: null,
            pointB: null,
            result: null,
            observerHeight: 15,
            targetHeight: 2,
            viewshedMode: false,
            viewshedRadius: 1500,
            viewshedResult: null,
          },
        }),

      // [4단계 신규: 웨이포인트 3D 시네마틱 카메라 패스 및 녹화 엔진]
      cinematicFlight: INITIAL_CINEMATIC_FLIGHT,

      setCinematicWaypoints: (waypoints) =>
        set((s) => ({
          cinematicFlight: { ...s.cinematicFlight, waypoints },
        })),

      addCinematicWaypoint: (wp) =>
        set((s) => ({
          cinematicFlight: {
            ...s.cinematicFlight,
            waypoints: [...s.cinematicFlight.waypoints, wp],
          },
        })),

      removeCinematicWaypoint: (id) =>
        set((s) => ({
          cinematicFlight: {
            ...s.cinematicFlight,
            waypoints: s.cinematicFlight.waypoints.filter((w) => w.id !== id),
          },
        })),

      updateCinematicWaypoint: (id, updates) =>
        set((s) => ({
          cinematicFlight: {
            ...s.cinematicFlight,
            waypoints: s.cinematicFlight.waypoints.map((w) =>
              w.id === id ? { ...w, ...updates } : w
            ),
          },
        })),

      setCinematicDuration: (durationSec) =>
        set((s) => ({
          cinematicFlight: { ...s.cinematicFlight, durationSec },
        })),

      setCinematicPlaying: (isPlaying) =>
        set((s) => ({
          cinematicFlight: { ...s.cinematicFlight, isPlaying },
        })),

      setCinematicRecording: (isRecording) =>
        set((s) => ({
          cinematicFlight: { ...s.cinematicFlight, isRecording },
        })),

      setCinematicProgress: (progress, currentTimeSec) =>
        set((s) => ({
          cinematicFlight: { ...s.cinematicFlight, progress, currentTimeSec },
        })),

      toggleCinematicLoop: () =>
        set((s) => ({
          cinematicFlight: { ...s.cinematicFlight, loop: !s.cinematicFlight.loop },
        })),

      toggleCinematicOsd: () =>
        set((s) => ({
          cinematicFlight: { ...s.cinematicFlight, showOsd: !s.cinematicFlight.showOsd },
        })),

      setCinematicBuilderOpen: (isBuilderOpen) =>
        set((s) => ({
          cinematicFlight: { ...s.cinematicFlight, isBuilderOpen },
        })),

      loadCinematicPreset: (preset, customCenter) => {
        const center =
          customCenter ||
          get().polygonCenter ||
          [get().viewport.longitude, get().viewport.latitude];
        const waypoints =
          preset === 'spiral'
            ? generateSpiralPreset(center)
            : generateApproachPreset(center);
        set((s) => ({
          cinematicFlight: {
            ...s.cinematicFlight,
            waypoints,
            progress: 0,
            currentTimeSec: 0,
            isPlaying: false,
          },
        }));
      },

      resetCinematicFlight: () =>
        set({ cinematicFlight: INITIAL_CINEMATIC_FLIGHT }),

      // [.geobrief 브리핑 프로젝트 파일 입출력]
      exportProjectFile: () => {
        const state = get();
        const projectData: GeoBriefProjectFile = {
          version: '1.0',
          format: 'geobrief',
          exportedAt: new Date().toISOString(),
          metadata: state.metadata,
          viewport: state.viewport,
          completedPolygon: state.completedPolygon,
          polygonCenter: state.polygonCenter,
          polygonArea: state.polygonArea,
          selectedRegionId: state.selectedRegionId,
          selectedIdleSiteId: state.selectedIdleSiteId,
          buildingMassPreset: state.buildingMassPreset,
          showBuildingMass3D: state.showBuildingMass3D,
          spatialPins: state.spatialPins,
          tacticalArrows: state.tacticalArrows,
          waterLevel: state.waterLevel,
          sunHour: state.sunHour,
          sensors: state.surveillanceSensors,
          uavFlight: state.uavFlight,
          cutFill: {
            enabled: state.cutFill.enabled,
            gridSizeMeters: state.cutFill.gridSizeMeters,
            targetElevation: state.cutFill.targetElevation,
          },
          tile3DStream: {
            enabled: state.tile3DStream.enabled,
            url: state.tile3DStream.url,
            presetId: state.tile3DStream.presetId,
            opacity: state.tile3DStream.opacity,
            maximumScreenSpaceError: state.tile3DStream.maximumScreenSpaceError,
            pointSize: state.tile3DStream.pointSize,
          },
          placedFacilities: state.placedFacilities,
          threatDome: state.threatDome,
          securityWall: state.securityWall,
          losAnalysis: {
            pointA: state.losAnalysis.pointA,
            pointB: state.losAnalysis.pointB,
            result: state.losAnalysis.result,
          },
          cinematicFlight: {
            waypoints: state.cinematicFlight.waypoints,
            durationSec: state.cinematicFlight.durationSec,
            loop: state.cinematicFlight.loop,
            showOsd: state.cinematicFlight.showOsd,
          },
          detail3DMode: state.detail3DMode,
          renderMode3D: state.renderMode3D,
          activeSidebarTab: state.activeSidebarTab,
        };
        const jsonStr = JSON.stringify(projectData, null, 2);
        try {
          const blob = new Blob([jsonStr], { type: 'application/json' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          const safeTitle = (state.metadata.title || 'GeoBrief_3D_Project').replace(
            /[\\/:*?"<>|]/g,
            '_'
          );
          a.href = url;
          a.download = `${safeTitle}.geobrief`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        } catch (e) {
          console.error('[Store] Failed to export .geobrief project:', e);
        }
        return jsonStr;
      },

      importProjectFile: (fileContent: string) => {
        try {
          const data = JSON.parse(fileContent) as GeoBriefProjectFile;
          if (data.format !== 'geobrief' && !data.completedPolygon && !data.viewport) {
            throw new Error('유효한 .geobrief 프로젝트 파일이 아닙니다.');
          }
          const targetVp = data.viewport || get().viewport;
          set({
            metadata: data.metadata || get().metadata,
            completedPolygon: data.completedPolygon || null,
            polygonCenter: data.polygonCenter || null,
            polygonArea: data.polygonArea || null,
            selectedRegionId: data.selectedRegionId || get().selectedRegionId,
            selectedIdleSiteId: data.selectedIdleSiteId || null,
            buildingMassPreset: data.buildingMassPreset || get().buildingMassPreset,
            showBuildingMass3D: data.showBuildingMass3D ?? get().showBuildingMass3D,
            spatialPins: data.spatialPins || [],
            tacticalArrows: data.tacticalArrows || [],
            waterLevel: data.waterLevel || { enabled: false, elevation: 100 },
            sunHour: data.sunHour ?? 14,
            detail3DMode: data.detail3DMode || get().detail3DMode,
            renderMode3D: data.renderMode3D || get().renderMode3D,
            activeSidebarTab: data.activeSidebarTab || get().activeSidebarTab,
            surveillanceSensors: data.sensors || [],
            uavFlight: data.uavFlight || {
              isActive: false,
              cameraMode: 'orbit',
              speedKmh: 40,
              altitudeMeters: 80,
            },
            cutFill: data.cutFill
              ? {
                  enabled: data.cutFill.enabled,
                  gridSizeMeters: data.cutFill.gridSizeMeters,
                  targetElevation: data.cutFill.targetElevation,
                  result: null,
                  isCalculating: false,
                }
              : get().cutFill,
            tile3DStream: data.tile3DStream
              ? {
                  enabled: data.tile3DStream.enabled,
                  url: data.tile3DStream.url,
                  presetId: data.tile3DStream.presetId,
                  opacity: data.tile3DStream.opacity,
                  maximumScreenSpaceError: data.tile3DStream.maximumScreenSpaceError,
                  pointSize: data.tile3DStream.pointSize,
                  isLoading: false,
                  statusText: '🟢 고정밀 3D 타일셋 스트리밍 가동 중 (전 지역 활성화)',
                  tilesLoadedCount: 0,
                }
              : get().tile3DStream,
            viewport: targetVp,
            placedFacilities: data.placedFacilities || [],
            selectedFacilityId: null,
            threatDome: data.threatDome || get().threatDome,
            securityWall: data.securityWall || get().securityWall,
            losAnalysis: data.losAnalysis
              ? {
                  isActive: false,
                  step: data.losAnalysis.result ? 'analyzed' : 'idle',
                  pointA: data.losAnalysis.pointA,
                  pointB: data.losAnalysis.pointB,
                  result: data.losAnalysis.result,
                }
              : get().losAnalysis,
            cinematicFlight: data.cinematicFlight
              ? {
                  ...INITIAL_CINEMATIC_FLIGHT,
                  waypoints: data.cinematicFlight.waypoints || [],
                  durationSec: data.cinematicFlight.durationSec || 30,
                  loop: !!data.cinematicFlight.loop,
                  showOsd: data.cinematicFlight.showOsd ?? true,
                }
              : get().cinematicFlight,
            defenseAnalysisResult:
              data.completedPolygon && data.polygonCenter
                ? analyzeDefenseRegulations(data.completedPolygon, data.polygonCenter)
                : null,
            accessibilityResult: data.polygonCenter
              ? analyzeAccessibility(data.polygonCenter)
              : null,
          });
          get().flyToLocation(targetVp, 1500);
          return true;
        } catch (err) {
          console.error('[Store] Failed to import .geobrief project:', err);
          return false;
        }
      },

      resetProject: () => {
        const defaultRegion = GANGWON_REGIONS.find((r) => r.id === 'wonju') || GANGWON_REGIONS[0];
        set({
          isDrawingMode: false,
          drawingPoints: [],
          completedPolygon: WONJU_DEFAULT_POLYGON,
          polygonCenter: WONJU_DEFAULT_CENTER,
          polygonArea: WONJU_DEFAULT_AREA,
          defenseAnalysisResult: analyzeDefenseRegulations(WONJU_DEFAULT_POLYGON, WONJU_DEFAULT_CENTER),
          showFlightCeiling3D: false,
          showBuildingMass3D: false,
          buildingMassPreset: 'defense_rd',
          customGltfUrl: null,
          accessibilityResult: analyzeAccessibility(WONJU_DEFAULT_CENTER),
          hoveredInfrastructureRow: null,
          showAccessibilityTable: true,
          slidePackSignal: null,
          slidePackProgress: DEFAULT_SLIDE_PACK_PROGRESS,
          metadata: DEFAULT_METADATA,
          viewMode: '3D',
          polygonStyle: 'emerald',
          stampMode: false,
          stampAreaPyeong: 5000,
          stampShape: 'square',
          bufferRings: {
            r500m: true,
            r1km: true,
            r2km: false,
          },
          baseMap: 'satellite',
          terrainEnabled: true,
          terrainExaggeration: 1.0,
          selectedRegionId: defaultRegion.id,
          selectedIdleSiteId: 'wj-1st-logistics', // 위 기본 도형과 같은 부지
          showSlopeAnalysis: false,
          showTerrainProfile: false,
          isPresentationMode: false,
          isBorderDistrict: false,
          borderSecurityVisible: false,
          sunHour: 14,
          isViewshedMode: false,
          viewshedResult: null,
          isMeasureMode: false,
          measurePoints: [],
          measureResult: null,
          spatialPins: [],
          isPinMode: false,
          tacticalArrows: [],
          isArrowMode: false,
          arrowDraftPoints: [],
          waterLevel: { enabled: false, elevation: 100 },
          showTitleBlock: false,
          surveillanceSensors: [],
          isSensorPlacementMode: false,
          uavFlight: {
            isActive: false,
            cameraMode: 'orbit',
            speedKmh: 40,
            altitudeMeters: 80,
          },
          cutFill: {
            enabled: false,
            gridSizeMeters: 10,
            targetElevation: null,
            result: null,
            isCalculating: false,
          },
          tile3DStream: {
            enabled: false,
            url: SAMPLE_3D_TILES_PRESETS.sample_city.url,
            presetId: 'sample_city',
            opacity: 1.0,
            maximumScreenSpaceError: 16,
            pointSize: 2.0,
            isLoading: false,
            statusText: '🟢 고정밀 3D 타일셋 스트리밍 가동 중 (전 지역 활성화)',
            tilesLoadedCount: 0,
          },
          placedFacilities: [],
          selectedFacilityId: null,
          threatDome: {
            enabled: false,
            coords: WONJU_DEFAULT_CENTER,
            elevation: 100,
            radiusMeters: 3000,
            color: '#06B6D4',
            name: '국방 조기경보·방공 레이더 탐지 돔',
          },
          securityWall: {
            enabled: false,
            heightMeters: 6,
            color: '#F59E0B',
            pulseSpeed: 0.3,
          },
          losAnalysis: {
            isActive: false,
            step: 'idle',
            pointA: null,
            pointB: null,
            result: null,
          },
          cinematicFlight: INITIAL_CINEMATIC_FLIGHT,
          viewport: {
            longitude: defaultRegion.center[0],
            latitude: defaultRegion.center[1],
            zoom: defaultRegion.zoom,
            pitch: 55,
            bearing: 20,
          },
          flyToSignal: {
            longitude: defaultRegion.center[0],
            latitude: defaultRegion.center[1],
            zoom: defaultRegion.zoom,
            pitch: 55,
            bearing: 20,
            timestamp: Date.now(),
            duration: 1800,
          },
        });
      },

      loadSavedProject: (proj) => {
        const meta = proj.report_meta || {};
        const siteGeojson = proj.site_geojson;
        const regionId = proj.region || meta.selectedRegionId || 'wonju';

        let completedPoly = siteGeojson || get().completedPolygon;
        let polyCenter = meta.polygonCenter || get().polygonCenter;
        let polyArea = meta.polygonArea || get().polygonArea;

        // 폴리곤 중심/면적 보정
        if (completedPoly && completedPoly.geometry && (!polyCenter || !polyArea)) {
          try {
            const centroid = turf.centroid(completedPoly);
            polyCenter = [centroid.geometry.coordinates[0], centroid.geometry.coordinates[1]];
            const areaM2 = turf.area(completedPoly);
            polyArea = {
              sqm: Math.round(areaM2),
              pyeong: Math.round(areaM2 / 3.305785),
            };
          } catch (e) {
            console.warn('[Store] Recalculating polygon failed:', e);
          }
        }

        const defenseRes =
          polyCenter && completedPoly
            ? analyzeDefenseRegulations(completedPoly, polyCenter)
            : get().defenseAnalysisResult;
        const accessRes = polyCenter
          ? analyzeAccessibility(polyCenter)
          : get().accessibilityResult;

        set({
          metadata: {
            ...get().metadata,
            ...(meta.metadata || {}),
            title: proj.title || meta.metadata?.title || get().metadata.title,
          },
          completedPolygon: completedPoly,
          polygonCenter: polyCenter,
          polygonArea: polyArea,
          selectedRegionId: regionId,
          selectedIdleSiteId: meta.selectedIdleSiteId || null,
          bookmarks: meta.bookmarks || get().bookmarks,
          defenseAnalysisResult: defenseRes,
          accessibilityResult: accessRes,
          buildingMassPreset: meta.buildingMassPreset || get().buildingMassPreset,
          showBuildingMass3D: meta.showBuildingMass3D ?? get().showBuildingMass3D,
          showFlightCeiling3D: meta.showFlightCeiling3D ?? get().showFlightCeiling3D,
          viewport: meta.viewport || (polyCenter ? {
            longitude: polyCenter[0],
            latitude: polyCenter[1],
            zoom: 14.5,
            pitch: 55,
            bearing: 20,
          } : get().viewport),
          flyToSignal: polyCenter ? {
            longitude: polyCenter[0],
            latitude: polyCenter[1],
            zoom: 14.8,
            pitch: 55,
            bearing: 20,
            timestamp: Date.now(),
            duration: 1500,
          } : null,
        });
      },
    }),
    {
      name: 'geobrief-3d-storage',
      storage: createJSONStorage(() => {
        if (typeof window !== 'undefined') {
          try {
            return createDebouncedStorage(window.localStorage);
          } catch {
            return sessionStorage;
          }
        }
        return {
          getItem: () => null,
          setItem: () => {},
          removeItem: () => {},
        };
      }),
      onRehydrateStorage: () => (state) => {
        try {
          if (state) {
            if (!state.layers) {
              state.layers = {
                buildings3D: true,
                militarySites: true,
                roads: true,
                demContours: false,
                cadastral: false,
                zoning: false,
                bridgeTunnel: true,
                ssaoPostProcessing: false,
                firstLogisticsSmartCity: false,
                proceduralTrees: false,
                vworld3DReal: true,
                vworld3DBridges: true,
                vworldDemTerrain: false,
              };
            } else {
              state.layers.roads = true;
              if (state.layers.militarySites === undefined) {
                state.layers.militarySites = true;
              }
            }
          }
          // 예전 고정 기본값으로 저장된 날짜는 비워 오늘 날짜가 나오게
          if (state?.metadata?.date === '2026. 10. 13') state.metadata = { ...state.metadata, date: '' };
          // 예전 기본 중심(부지 도형보다 1.7km 남쪽)이 저장돼 있으면 등록 좌표로 옮긴다
          if (state?.polygonCenter?.[0] === 127.934 && state.polygonCenter[1] === 37.344) {
            state.polygonCenter = WONJU_DEFAULT_CENTER;
            const { longitude, latitude } = state.viewport;
            if (Math.abs(longitude - 127.934) < 1e-4 && Math.abs(latitude - 37.344) < 1e-4) {
              state.viewport = { ...state.viewport, longitude: WONJU_DEFAULT_CENTER[0], latitude: WONJU_DEFAULT_CENTER[1] };
            }
          }
          if (state && state.completedPolygon && state.polygonCenter) {
            state.defenseAnalysisResult = analyzeDefenseRegulations(
              state.completedPolygon,
              state.polygonCenter
            );
            state.accessibilityResult = analyzeAccessibility(state.polygonCenter);
          }
        } catch (rehydrateErr) {
          console.warn('[useMapStore] onRehydrateStorage safe bypass:', rehydrateErr);
        }
      },
      partialize: (state) => ({
        metadata: state.metadata,
        completedPolygon: state.completedPolygon,
        polygonCenter: state.polygonCenter,
        polygonArea: state.polygonArea,
        polygonStyle: state.polygonStyle,
        showFlightCeiling3D: state.showFlightCeiling3D,
        showBuildingMass3D: state.showBuildingMass3D,
        buildingMassPreset: state.buildingMassPreset,
        showAccessibilityTable: state.showAccessibilityTable,
        bufferRings: state.bufferRings,
        // Google 베이스맵은 그 접속에서 직접 고를 때만 쓴다: 저장하지 않아 다음 접속은 V-World로 시작
        baseMap: state.baseMap.startsWith('google') ? 'satellite' : state.baseMap,
        terrainEnabled: state.terrainEnabled,
        terrainExaggeration: state.terrainExaggeration,
        selectedRegionId: state.selectedRegionId,
        selectedIdleSiteId: state.selectedIdleSiteId,
        isBorderDistrict: state.isBorderDistrict,
        borderSecurityVisible: state.borderSecurityVisible,
        bookmarks: state.bookmarks,
        viewport: state.viewport,
        sunHour: state.sunHour,
        spatialPins: state.spatialPins,
        tacticalArrows: state.tacticalArrows,
        waterLevel: state.waterLevel,
        showTitleBlock: state.showTitleBlock,
        surveillanceSensors: state.surveillanceSensors,
        cutFill: {
          enabled: state.cutFill.enabled,
          gridSizeMeters: state.cutFill.gridSizeMeters,
          targetElevation: state.cutFill.targetElevation,
        },
        tile3DStream: {
          enabled: state.tile3DStream.enabled,
          url: state.tile3DStream.url,
          presetId: state.tile3DStream.presetId,
          opacity: state.tile3DStream.opacity,
          maximumScreenSpaceError: state.tile3DStream.maximumScreenSpaceError,
          pointSize: state.tile3DStream.pointSize,
        },
        cinematicFlight: {
          waypoints: state.cinematicFlight.waypoints,
          durationSec: state.cinematicFlight.durationSec,
          loop: state.cinematicFlight.loop,
          showOsd: state.cinematicFlight.showOsd,
        },
      }),
    }
  )
);

if (typeof window !== 'undefined') {
  (window as any).__useMapStore = useMapStore;
}
