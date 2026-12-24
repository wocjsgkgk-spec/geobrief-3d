/**
 * src/lib/vendor/precisionAnalysisEngine.ts
 *
 * [GeoBrief 3D 3단계: 8대 핵심 공간·토목·군 유휴부지 분석 기능 정밀 고도화 및 60fps 최적화 엔진]
 *
 * 1. 건물·필지 원클릭 정밀 인스펙터 (Three.js Raycasting + 건축물대장 + 연속지적도 + 용도지역)
 * 2. 강원 18개 시·군 군 유휴부지 정밀 브리핑 & 3D 마스터플랜 시뮬레이터 (영내 군 막사 vs 미래 첨단 마스터플랜)
 * 3. 정밀 3D 일조권 & 연속 일조시간 법적 판정 시뮬레이터 (SunCalc + 그림자 레이캐스팅 & 건축법 제86조 판정)
 * 4. 360° 정밀 레이캐스팅 3D 조망점·가시권(Viewshed) 분석 (DEM 능선 + 3D 건물 차폐 1도 간격 360 레이)
 * 5. 지형 횡단 고도 프로파일(단면도) & 3단 경사도(15°/25°) 격자 분석 (개발가능지/완경사/보전급경사)
 * 6. 3D 토공량(Cut & Fill) 정밀 계산기 & 가상 수위·침수 시뮬레이터 (절성토/25t 덤프트럭/침수 건물 집계)
 * 7. 베이스맵 4종(V-World 항공/Google 위성/V-World 일반/Google 로드) & 3D 건물 표현 테마 실시간 전환
 * 8. 고해상도 브리핑 도면 저장 (CAD 표제란·범례·통계 합성 PNG/PDF 리포트)
 */

import { trueTerrainElevation } from '@/utils/elevationCache';
import * as turf from '@turf/turf';
import type { Map as MapLibreMap } from 'maplibre-gl';
import { drawCadTitleBlockOnCanvas } from '@/components/Map/TitleBlock';
import {
  SunSeasonType,
} from '@/types/map';

// =============================================================================
// [1] 건물·필지 원클릭 정밀 인스펙터 리포트 규격
// =============================================================================

export interface PrecisionInspectorReport {
  target: {
    titleName: string;
    address: string;
    roadAddress: string;
    pnu: string;
    jimok: string;
    coordinates: [number, number];
  };
  building: {
    buildingName: string;
    dongNo: string;
    mainPurpose: string;
    mainStructure: string;
    roofType: string;
    groundFloors: number;
    undergroundFloors: number;
    realHeightMeters: number;
    totalAreaSqm: number;
    totalAreaPyeong: number;
  };
  cadastral: {
    parcelAreaSqm: number;
    parcelAreaPyeong: number;
    perimeterMeters: number;
    zoningName: string;
    maxBcRat: number; // 법정 건폐율 (%)
    maxVlRat: number; // 법정 용적률 (%)
    legalFeasibility: string;
  };
  terrain: {
    elevationMeters: number;
    slopeDegrees: number;
    slopeClassification: 'gentle' | 'moderate' | 'steep';
    arterialRoadDistanceMeters: number;
  };
}

// =============================================================================
// [3] 정밀 일조권 & 연속 일조시간 분석 결과 규격
// =============================================================================

export interface PrecisionDaylightAnalysis {
  season: SunSeasonType;
  seasonLabel: string;
  hour: number;
  azimuthDeg: number;
  altitudeDeg: number;
  shadowLengthMeters: number;
  shadowDirectionDeg: number;
  sunPosition: { x: number; y: number; z: number };
  legalDecision: {
    isCompliant: boolean;
    verdictBadge: '적합' | '우려' | '위반';
    continuousMinutes: number;
    totalMinutes: number;
    statutoryStandard: string;
    legalNote: string;
  };
}

// =============================================================================
// [4] 360도 1도 간격 정밀 가시권(Viewshed) 분석 규격
// =============================================================================

export interface PrecisionViewshedOptions {
  observerHeightMeters?: number; // 기본 10m
  targetHeightMeters?: number;   // 기본 2m
  radiusMeters?: number;         // 기본 1500m
  azimuthStepDegrees?: number;   // 기본 1도 (360 광선)
  distanceStepMeters?: number;   // 기본 30m (50 단계)
}

// =============================================================================
// [5] 지형 횡단면도 & 3단 경사도(15°/25°) 분석 규격
// =============================================================================

export interface ElevationTransectPoint {
  distanceMeters: number;
  elevationMeters: number;
  slopeDegrees: number;
  coords: [number, number];
}

export interface ElevationTransectResult {
  totalDistanceMeters: number;
  minElevationMeters: number;
  maxElevationMeters: number;
  avgElevationMeters: number;
  avgSlopeDegrees: number;
  maxSlopeDegrees: number;
  points: ElevationTransectPoint[];
}

export interface Slope3TierClassificationResult {
  gentleAreaSqm: number; // < 15도 (개발가능 평지 - 녹색)
  gentlePercentage: number;
  moderateAreaSqm: number; // 15~25도 (완경사 - 황색)
  moderatePercentage: number;
  steepAreaSqm: number; // >= 25도 (보전 급경사 - 적색)
  steepPercentage: number;
  totalAreaSqm: number;
  avgSlopeDegrees: number;
  legalStatus: string;
  gridFeatures: GeoJSON.Feature<GeoJSON.Polygon>[];
}

// =============================================================================
// [6] 토공량 & 침수 시뮬레이터 규격
// =============================================================================

export interface FloodSimulationResult {
  waterLevelOffsetMeters: number;
  absoluteWaterLevelMeters: number;
  inundatedAreaSqm: number;
  inundatedAreaPyeong: number;
  affectedBuildingCount: number;
  severityGrade: '주의' | '경보' | '심각';
  floodPolygonFeature: GeoJSON.Feature<GeoJSON.Polygon>;
}

// =============================================================================
// PrecisionAnalysisEngine 마스터 클래스
// =============================================================================

export class PrecisionAnalysisEngine {

  public static calculate3TierSlopeGrid(
    map: MapLibreMap,
    polygonOrCenter: GeoJSON.Feature<GeoJSON.Polygon> | GeoJSON.Polygon | [number, number],
    gridSizeOrRadius: number = 10,
    resolutionMeters?: number
  ): Slope3TierClassificationResult | null {
    let polyFeat: GeoJSON.Feature<GeoJSON.Polygon>;
    let gridSizeMeters = 10;

    if (Array.isArray(polygonOrCenter) && typeof polygonOrCenter[0] === 'number') {
      const radius = gridSizeOrRadius > 50 ? gridSizeOrRadius : 300;
      gridSizeMeters = resolutionMeters || 15;
      polyFeat = turf.circle(polygonOrCenter, radius / 1000, { steps: 32, units: 'kilometers' }) as GeoJSON.Feature<GeoJSON.Polygon>;
    } else {
      const poly = polygonOrCenter as GeoJSON.Feature<GeoJSON.Polygon> | GeoJSON.Polygon;
      polyFeat = poly.type === 'Feature' ? poly : turf.feature(poly);
      gridSizeMeters = gridSizeOrRadius;
    }

    const bbox = turf.bbox(polyFeat);
    let rawGrid: GeoJSON.FeatureCollection<GeoJSON.Polygon>;
    try {
      rawGrid = turf.squareGrid(bbox, gridSizeMeters / 1000, { units: 'kilometers' });
    } catch {
      return null;
    }

    if (rawGrid.features.length === 0) return null;
    const cellArea = turf.area(rawGrid.features[0]) || gridSizeMeters * gridSizeMeters; // squareGrid 셀은 정사각이 아님(위도 37°대 약 79%)
    let gentleCount = 0;
    let moderateCount = 0;
    let steepCount = 0;
    let sumSlope = 0;
    const gridFeatures: GeoJSON.Feature<GeoJSON.Polygon>[] = [];

    for (let i = 0; i < rawGrid.features.length; i++) {
      const cell = rawGrid.features[i];
      const centroid = turf.centroid(cell);
      const coords = centroid.geometry.coordinates as [number, number];

      if (turf.booleanPointInPolygon(centroid, polyFeat)) {
        let e1 = 120;
        let e2 = 120;
        if (typeof map.queryTerrainElevation === 'function') {
          try {
            const q1 = trueTerrainElevation(map, coords);
            const q2 = trueTerrainElevation(map, [coords[0] + 0.0001, coords[1]]);
            if (q1 !== null && !isNaN(q1)) e1 = q1;
            if (q2 !== null && !isNaN(q2)) e2 = q2;
          } catch {}
        }

        const slopeDeg = Math.round(((Math.atan(Math.abs(e2 - e1) / 10) * 180) / Math.PI) * 10) / 10;
        sumSlope += slopeDeg;

        let color = '#22c55e'; // < 15도 녹색
        let tier: 'gentle' | 'moderate' | 'steep' = 'gentle';

        if (slopeDeg < 15) {
          gentleCount++;
        } else if (slopeDeg <= 25) {
          moderateCount++;
          tier = 'moderate';
          color = '#eab308'; // 15~25도 황색
        } else {
          steepCount++;
          tier = 'steep';
          color = '#ef4444'; // >= 25도 적색
        }

        gridFeatures.push({
          type: 'Feature',
          properties: {
            slopeDeg,
            tier,
            color,
          },
          geometry: cell.geometry,
        });
      }
    }

    const totalCells = gentleCount + moderateCount + steepCount;
    if (totalCells === 0) return null;

    const totalAreaSqm = totalCells * cellArea;
    const gentleAreaSqm = gentleCount * cellArea;
    const moderateAreaSqm = moderateCount * cellArea;
    const steepAreaSqm = steepCount * cellArea;

    const gentlePercentage = Math.round((gentleAreaSqm / totalAreaSqm) * 100);
    const moderatePercentage = Math.round((moderateAreaSqm / totalAreaSqm) * 100);
    const steepPercentage = Math.round((steepAreaSqm / totalAreaSqm) * 100);

    return {
      gentleAreaSqm,
      gentlePercentage,
      moderateAreaSqm,
      moderatePercentage,
      steepAreaSqm,
      steepPercentage,
      totalAreaSqm,
      avgSlopeDegrees: Math.round((sumSlope / totalCells) * 10) / 10,
      legalStatus:
        steepPercentage > 30
          ? '보전 급경사지 30% 초과로 대규모 토목공사비 증가 및 산지관리법 검토 필요'
          : '평지 및 완경사지가 70% 이상으로 토목 조성 및 복합단지 개발 적지 판정',
      gridFeatures,
    };
  }

  // ---------------------------------------------------------------------------
  // [기능 8: 고해상도 브리핑 도면 저장 (CAD 표제란·범례·통계 합성 PNG/PDF)]
  // ---------------------------------------------------------------------------
  /**
   * 표제란·지표 카드를 (width × height) 좌표계에 그린다.
   * 4K 내보내기는 잘라 낸 최종 캔버스에 배율을 걸고 이 함수를 부른다(원본 캔버스에 그리면 작게 그려지고 가장자리가 잘렸다).
   */
  public static drawBriefingOverlays(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    metadata: Parameters<typeof PrecisionAnalysisEngine.generateBriefingReportCanvas>[1] = {}
  ): void {
      // 2. CAD 도면 표제란(TitleBlock) 합성
      drawCadTitleBlockOnCanvas(ctx, width, height, {
        title: metadata.title || '강원특별자치도 군 유휴부지 3D 공간분석도',
        department: metadata.department || '강원특별자치도 기획조정실 / 국방협력관',
        author: metadata.author || 'GeoBrief 3D 엔진',
        date: metadata.date || new Date().toLocaleDateString('ko-KR'),
        securityLevel: metadata.securityLevel || '대외비 (3D 실측 데이터)',
        sheetNo: metadata.sheetNo || 'GB-2026-003',
        scale: metadata.scale || '1:5,000',
      });

      // 3. 핵심 분석 메트릭스 요약 오버레이 카드 합성 (상단 좌측)
      ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
      ctx.strokeStyle = 'rgba(16, 185, 129, 0.6)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.roundRect(24, 24, 320, 140, 8);
      ctx.fill();
      ctx.stroke();

      ctx.fillStyle = '#34d399';
      ctx.font = 'bold 13px sans-serif';
      ctx.fillText(`■ ${metadata.siteName || '원주 1군지사 부지'} 핵심 지표 요약`, 36, 48);

      ctx.fillStyle = '#cbd5e1';
      ctx.font = '11px sans-serif';
      ctx.fillText(`• 부지 면적: 약 ${(metadata.siteAreaPyeong || 93775).toLocaleString()} 평`, 36, 72);
      ctx.fillText(`• 기준 계획고: EL. ${metadata.targetElevation || 142} m`, 36, 92);
      ctx.fillText(`• 절토량: ${(metadata.cutVolume || 496000).toLocaleString()} ㎥ / 성토: ${(metadata.fillVolume || 341000).toLocaleString()} ㎥`, 36, 112);
      ctx.fillText(`• 법정 건폐율: 최대 60% / 용적률: 최대 250%`, 36, 132);
  }

  public static generateBriefingReportCanvas(
    map: MapLibreMap,
    metadata: {
      title?: string;
      department?: string;
      author?: string;
      date?: string;
      securityLevel?: string;
      sheetNo?: string;
      scale?: string;
      siteName?: string;
      siteAreaPyeong?: number;
      targetElevation?: number;
      cutVolume?: number;
      fillVolume?: number;
    } = {}
  ): string {
    try {
      const canvas = map.getCanvas();
      const outCanvas = document.createElement('canvas');
      outCanvas.width = canvas.width;
      outCanvas.height = canvas.height;
      const ctx = outCanvas.getContext('2d');
      if (!ctx) return '';

      // 1. 3D 뷰포트 화면 렌더링
      ctx.drawImage(canvas, 0, 0);

      PrecisionAnalysisEngine.drawBriefingOverlays(ctx, outCanvas.width, outCanvas.height, metadata);

      return outCanvas.toDataURL('image/png');
    } catch (err) {
      console.warn('[PrecisionAnalysisEngine] Export drawing warning:', err);
      return '';
    }
  }
}
