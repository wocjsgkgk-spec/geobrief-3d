/**
 * 화면에 로드된 지형(DEM)으로 등고선을 만든다. 국토지리정보원 수치지형도 원본이 아니라 지형 자료 기반 계산값이다.
 * 10m 간격, 50m마다 굵은 선. 표고가 없는 곳은 그리지 않는다.
 */
import { traceIsolines } from '@/lib/vendor/mengto-skills/isolines';

const INTERVAL_M = 10;
const INDEX_M = 50;

export function generateContourLines(
  bbox: [number, number, number, number],
  queryElevation: (coords: [number, number]) => number | null,
  resolution = 72
): GeoJSON.FeatureCollection<GeoJSON.LineString> {
  const [minLng, minLat, maxLng, maxLat] = bbox;
  const axis = (min: number, max: number) =>
    Array.from({ length: resolution }, (_, i) => min + ((max - min) * i) / (resolution - 1));
  const lngs = axis(minLng, maxLng);
  const lats = axis(minLat, maxLat);
  const grid = lats.map((lat) => lngs.map((lng) => queryElevation([lng, lat])));

  return {
    type: 'FeatureCollection',
    features: traceIsolines(lngs, lats, grid, INTERVAL_M).map(({ level, line }) => ({
      type: 'Feature',
      properties: { type: level % INDEX_M === 0 ? 'index' : 'intermediate', label: `${level}m` },
      geometry: { type: 'LineString', coordinates: line },
    })),
  };
}
