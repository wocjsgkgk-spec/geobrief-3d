import { calculateSunPosition } from '../lib/vendor/safeGeoAlgorithms';
import type { ContinuousDaylightResult } from '../types/map';

type Pt = [number, number];
type Building = GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;

/** 태양 광선을 따라 지형을 살피는 거리. 표고 조회기도 이 반경으로 준비한다. */
export const DAYLIGHT_TERRAIN_RADIUS_M = 8000;
const BUILDING_RADIUS_M = 300;
const EYE_M = 1.5;

const outerRing = (b: Building): Pt[] =>
  (b.geometry.type === 'Polygon' ? b.geometry.coordinates[0] : b.geometry.coordinates[0]?.[0]) as Pt[];

function inside([x, y]: Pt, ring: Pt[]): boolean {
  let hit = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
  }
  return hit;
}

/**
 * 동짓날 한 지점(지표 +1.5m)에 해가 드는 시간. 태양 광선을 따라 지형과 주변 건물이 가리는지 10분 간격으로 본다.
 * 지점을 품은 건물은 가림에서 뺀다. 나무와 구름은 반영하지 않는다.
 */
export function daylightAtWinterSolstice(
  at: Pt,
  elevationAt: (p: Pt) => number,
  buildings: Iterable<Building>,
  year = new Date().getFullYear()
): ContinuousDaylightResult {
  const mLat = 110900;
  const mLng = 111320 * Math.cos((at[1] * Math.PI) / 180);
  const eye = elevationAt(at) + EYE_M;
  const near: { ring: Pt[]; top: number }[] = [];
  for (const b of buildings) {
    const ring = outerRing(b);
    const h = Number(b.properties?.realHeight || b.properties?.height) || 0;
    if (!ring?.length || h <= 0) continue;
    if (Math.hypot((ring[0][0] - at[0]) * mLng, (ring[0][1] - at[1]) * mLat) > BUILDING_RADIUS_M) continue;
    if (inside(at, ring)) continue;
    near.push({ ring, top: elevationAt(ring[0]) + h });
  }

  const isLit = (minuteOfDay: number) => {
    const sun = calculateSunPosition(new Date(Date.UTC(year, 11, 22, 0, minuteOfDay - 540)), at[1], at[0]); // 한국 시각 → UTC
    if (sun.altitudeDeg <= 0) return false;
    const rise = Math.tan((sun.altitudeDeg * Math.PI) / 180);
    const az = (sun.azimuthDeg * Math.PI) / 180;
    const go = (d: number): Pt => [at[0] + (Math.sin(az) * d) / mLng, at[1] + (Math.cos(az) * d) / mLat];
    for (let d = 3; d <= BUILDING_RADIUS_M; d += 3) {
      const p = go(d);
      const ray = eye + d * rise;
      if (near.some((b) => b.top > ray && inside(p, b.ring))) return false;
    }
    for (let d = 60; d <= DAYLIGHT_TERRAIN_RADIUS_M; d += 30) if (elevationAt(go(d)) > eye + d * rise) return false;
    return true;
  };

  let run = 0, continuous = 0, total = 0;
  for (let m = 8 * 60; m < 16 * 60; m += 10) {
    const lit = isLit(m + 5);
    if (lit) total += 10;
    run = lit && m >= 9 * 60 && m < 15 * 60 ? run + 10 : 0;
    continuous = Math.max(continuous, run);
  }
  return { continuousMinutes: continuous, totalMinutes: total, meetsReference: continuous >= 120 || total >= 240, buildingCount: near.length };
}
