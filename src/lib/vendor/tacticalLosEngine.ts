/**
 * 두 지점 사이 가시선(LOS) 분석: 표고(DEM) + 실제 건물 외곽선.
 * 360° 가시권은 spatialAnalysisEngine의 runViewshedSimulation이 맡는다.
 */
import type { LosAnalysisResult, LosPoint } from '@/types/map';
import { obstacleContains, tallestAt, type BuildingObstacle } from '../../utils/buildingObstacles.ts';

const STEP_M = 5;
const MAX_SAMPLES = 4000;
/** 지구 곡률이 가리는 높이 = d1·d2 / (2 × 유효 반지름). 빛의 굴절을 감안해 반지름을 7/6배로 본다 */
const EFFECTIVE_EARTH_DIAMETER_M = 2 * 6371000 * (7 / 6);

export function losDistanceM(a: [number, number], b: [number, number]): number {
  const cosLat = Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180);
  return Math.hypot((b[0] - a[0]) * 111320 * cosLat, (b[1] - a[1]) * 111000);
}

/**
 * 건물을 찍으면 그 건물 옥상을 기준으로 본다(바닥 기준이면 자기 건물에 막힌다).
 * 두 끝점이 선 건물 자체는 장애물로 세지 않는다.
 */
export function analyzeLos(
  a: LosPoint,
  b: LosPoint,
  elevationAt: (lngLat: [number, number]) => number,
  obstacles: BuildingObstacle[]
): LosAnalysisResult {
  const base = (p: LosPoint) => elevationAt(p.coords) + (tallestAt(obstacles, ...p.coords)?.height ?? 0);
  const pointA = { ...a, elevation: Math.round(base(a)) };
  const pointB = { ...b, elevation: Math.round(base(b)) };
  const startAlt = base(a) + a.heightOffset;
  const endAlt = base(b) + b.heightOffset;
  const horizDist = losDistanceM(a.coords, b.coords);
  const directDist = Math.hypot(horizDist, endAlt - startAlt);

  const [x0, y0] = a.coords;
  const [x1, y1] = b.coords;
  const onPath = obstacles.filter(
    (o) =>
      o.maxLng >= Math.min(x0, x1) && o.minLng <= Math.max(x0, x1) && o.maxLat >= Math.min(y0, y1) && o.minLat <= Math.max(y0, y1) &&
      !obstacleContains(o, x0, y0) && !obstacleContains(o, x1, y1)
  );

  const samples = Math.max(20, Math.min(MAX_SAMPLES, Math.ceil(horizDist / STEP_M)));
  let maxTop = -Infinity;
  let maxPenetration = 0;
  let first: { t: number; coords: [number, number]; top: number; ray: number; building?: BuildingObstacle } | null = null;

  for (let i = 1; i < samples; i++) {
    const t = i / samples;
    const coords: [number, number] = [x0 + t * (x1 - x0), y0 + t * (y1 - y0)];
    const building = tallestAt(onPath, ...coords);
    const top = elevationAt(coords) + (building?.height ?? 0);
    const ray = startAlt + t * (endAlt - startAlt) - (horizDist * t * horizDist * (1 - t)) / EFFECTIVE_EARTH_DIAMETER_M;
    maxTop = Math.max(maxTop, top);
    const pen = top - ray;
    if (pen <= 0.5) continue;
    if (!first) first = { t, coords, top, ray, building };
    maxPenetration = Math.max(maxPenetration, pen);
  }

  const round1 = (v: number) => Math.round(v * 10) / 10;
  return {
    pointA,
    pointB,
    isClear: !first,
    distanceMeters: Math.round(directDist),
    horizontalDistanceMeters: Math.round(horizDist),
    elevationDiffMeters: Math.round(endAlt - startAlt),
    maxObstacleElevation: Math.round(maxTop),
    maxPenetrationDepth: round1(maxPenetration),
    samplingIntervalMeters: round1(horizDist / samples),
    samplingCount: samples,
    buildingCount: onPath.length,
    calculatedAt: Date.now(),
    blockedPoint: first
      ? {
          coords: first.coords,
          elevation: Math.round(first.top),
          rayElevation: Math.round(first.ray),
          distanceFromA: Math.round(horizDist * first.t),
          t: first.t,
          maxObstacleElevation: Math.round(maxTop),
          maxPenetration: round1(maxPenetration),
        }
      : undefined,
    visibilityRate: first ? Math.min(99, Math.round(first.t * 100)) : 100,
    statusText: !first ? '관측 확보' : first.building ? '건물 차폐' : '지형 차폐',
    firstObstacleName: first
      ? first.building
        ? `${first.building.name} (${Math.round(first.building.height)}m)`
        : `지형 (EL. ${Math.round(first.top)}m)`
      : undefined,
    firstObstacleHeight: first?.building ? Math.round(first.building.height) : undefined,
    obstacleType: first ? (first.building ? 'building' : 'terrain') : undefined,
  };
}
