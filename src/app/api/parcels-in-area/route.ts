import { NextRequest, NextResponse } from 'next/server';
import * as turf from '@turf/turf';
import { assertSafeUpstreamUrl } from '@/utils/securityValidator';
import { getVworldDomain } from '@/utils/vworldDomain';
import { fetchLandUse, fetchZoneShares } from '@/utils/server/vworldLand';
import { getVworldKey, summarizeParcelsInPolygon } from '@/utils/parcelsInPolygon';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const MAX_AREA_SQM = 5_000_000; // 5㎢: 그 이상은 필지 수천 개라 V-World 응답 상한을 넘는다

/** POST { polygon, landUse? }: 다각형 안 필지 수·지목 구성·실제 공시지가 합계. landUse면 넓은 필지 12곳의 지역·지구 지정만 */
export async function POST(req: NextRequest) {
  let polygon: any;
  let landUseOnly = false;
  try {
    const body = await req.json();
    polygon = body?.polygon;
    landUseOnly = body?.landUse === true;
  } catch {
    return NextResponse.json({ error: 'JSON 본문이 필요합니다' }, { status: 400 });
  }
  const type = polygon?.geometry?.type;
  if (type !== 'Polygon' && type !== 'MultiPolygon') {
    return NextResponse.json({ error: 'polygon(GeoJSON Feature<Polygon>)이 필요합니다' }, { status: 400 });
  }
  let area = 0;
  let extent = 0;
  try {
    if (turf.coordAll(polygon).length > 2000) {
      return NextResponse.json({ error: '꼭짓점은 2,000개까지만 받습니다' }, { status: 400 });
    }
    area = turf.area(polygon);
    extent = turf.area(turf.bboxPolygon(turf.bbox(polygon)));
  } catch {
    return NextResponse.json({ error: '잘못된 다각형입니다' }, { status: 400 });
  }
  // 멀리 떨어진 조각들은 면적이 작아도 조회 범위가 넓어진다
  if (!(area > 0) || area > MAX_AREA_SQM || extent > MAX_AREA_SQM * 10) {
    return NextResponse.json({ error: `면적 ${Math.round(area).toLocaleString()}㎡: 0~5㎢ 범위만 조회합니다` }, { status: 400 });
  }
  try {
    const summary = await summarizeParcelsInPolygon(polygon);
    if (!summary) return NextResponse.json({ error: '필지 조회 결과 없음(V-World 응답 실패 또는 키 없음)' }, { status: 502 });
    if (landUseOnly) {
      const key = getVworldKey();
      const [landUse, shares] = await Promise.all([
        fetchLandUse(summary.parcels.filter((p) => /^\d{19}$/.test(p.pnu)).slice(0, 12), key),
        fetchZoneShares(polygon, key),
      ]);
      return NextResponse.json({ landUse: landUse && { ...landUse, shares } });
    }
    return NextResponse.json({ ...summary, parcels: summary.parcels.slice(0, 200) });
  } catch {
    return NextResponse.json({ error: 'V-World 필지 조회 시간 초과' }, { status: 504 });
  }
}

/** GET ?lng&lat: 그 지점 필지 하나의 실제 경계(필지 선택으로 부지 경계 만들기용) */
export async function GET(req: NextRequest) {
  const lng = Number(req.nextUrl.searchParams.get('lng'));
  const lat = Number(req.nextUrl.searchParams.get('lat'));
  if (!(lng > 124 && lng < 132 && lat > 33 && lat < 39.5)) {
    return NextResponse.json({ error: 'lng/lat이 국내 범위가 아닙니다' }, { status: 400 });
  }
  const key = getVworldKey();
  if (!key) return NextResponse.json({ error: 'V-World 키 없음' }, { status: 503 });
  try {
    const url = assertSafeUpstreamUrl(
      `https://api.vworld.kr/req/data?service=data&request=GetFeature&data=LP_PA_CBND_BUBUN&key=${encodeURIComponent(
        key
      )}&domain=${encodeURIComponent(getVworldDomain())}&geomFilter=POINT(${lng}%20${lat})&crs=EPSG:4326&size=1&geometry=true&attribute=true`
    );
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(5000) });
    const f = res.ok ? (await res.json())?.response?.result?.featureCollection?.features?.[0] : null;
    if (!f) return NextResponse.json({ error: '이 지점에 필지가 없습니다' }, { status: 404 });
    const p = f.properties || {};
    return NextResponse.json({
      type: 'Feature',
      geometry: f.geometry,
      properties: { pnu: p.pnu, addr: p.addr, jibun: p.jibun, jiga: Number(p.jiga) || 0, areaSqm: Math.round(turf.area(f)) },
    });
  } catch {
    return NextResponse.json({ error: 'V-World 필지 조회 시간 초과' }, { status: 504 });
  }
}
