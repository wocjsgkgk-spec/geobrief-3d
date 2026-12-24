/** 시야를 가리는 건물: 실제 외곽선과 높이(가시선·가시권 분석 공용) */
export interface BuildingObstacle {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
  rings: number[][][]; // 도형별 바깥 고리
  height: number;
  name: string;
}

/** 높이는 기록된 값, 없으면 층수 × 3.3m. 둘 다 없는 건물은 지어내지 않고 뺀다. */
export function toObstacles(buildings: Iterable<GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>>): BuildingObstacle[] {
  const out: BuildingObstacle[] = [];
  for (const b of buildings) {
    const p = (b.properties || {}) as Record<string, any>;
    const height = Number(p.realHeight) || Number(p.height) || Number(p.levels) * 3.3 || 0;
    if (height <= 2.5 || !b.geometry) continue;
    const rings = b.geometry.type === 'Polygon' ? [b.geometry.coordinates[0]] : b.geometry.coordinates.map((c) => c[0]);
    let minLng = Infinity, minLat = Infinity, maxLng = -Infinity, maxLat = -Infinity;
    for (const ring of rings)
      for (const [x, y] of ring ?? []) {
        if (x < minLng) minLng = x;
        if (x > maxLng) maxLng = x;
        if (y < minLat) minLat = y;
        if (y > maxLat) maxLat = y;
      }
    if (minLng <= maxLng) out.push({ minLng, minLat, maxLng, maxLat, rings, height, name: String(p.name || p.buld_nm || p.building || '건물') });
  }
  return out;
}

export function obstacleContains(o: BuildingObstacle, lng: number, lat: number): boolean {
  if (lng < o.minLng || lng > o.maxLng || lat < o.minLat || lat > o.maxLat) return false;
  return o.rings.some((r) => {
    let inside = false;
    for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
      if (r[i][1] > lat !== r[j][1] > lat && lng < ((r[j][0] - r[i][0]) * (lat - r[i][1])) / (r[j][1] - r[i][1]) + r[i][0]) inside = !inside;
    }
    return inside;
  });
}

/** 그 지점을 덮는 건물 중 가장 높은 것 */
export function tallestAt(obstacles: BuildingObstacle[], lng: number, lat: number): BuildingObstacle | undefined {
  let best: BuildingObstacle | undefined;
  for (const o of obstacles) if ((!best || o.height > best.height) && obstacleContains(o, lng, lat)) best = o;
  return best;
}
