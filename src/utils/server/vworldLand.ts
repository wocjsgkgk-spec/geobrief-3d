import * as turf from '@turf/turf';
import { assertSafeUpstreamUrl } from '@/utils/securityValidator';
import { getVworldDomain } from '@/utils/vworldDomain';
import type { LandUseInfo } from '@/utils/landUseZones';

// 도시지역·관리·농림·자연환경보전지역이 서로 다른 레이어다. UQ111만 보면 농촌은 항상 '없음'이 된다
const ZONE_LAYERS = ['LT_C_UQ111', 'LT_C_UQ112', 'LT_C_UQ113', 'LT_C_UQ114'];

/** 좌표의 용도지역명. 조회 실패거나 지정이 없으면 null. */
export async function fetchZoneName(lng: number, lat: number, key: string): Promise<string | null> {
  const names = await Promise.all(
    ZONE_LAYERS.map(async (layer) => {
      try {
        const url = assertSafeUpstreamUrl(
          `https://api.vworld.kr/req/data?service=data&request=GetFeature&data=${layer}&key=${encodeURIComponent(key)}&domain=${encodeURIComponent(
            getVworldDomain()
          )}&geomFilter=POINT(${lng}%20${lat})&crs=EPSG:4326&size=1&geometry=false&attribute=true`
        );
        const res = await fetch(url, { signal: AbortSignal.timeout(3000), cache: 'no-store' });
        const name = (await res.json())?.response?.result?.featureCollection?.features?.[0]?.properties?.uname;
        return name ? String(name) : null;
      } catch {
        return null;
      }
    })
  );
  return names.find(Boolean) ?? null;
}

/** 다각형 안 용도지역별 면적 비율(%), 넓은 순. 하나라도 조회에 실패하면 비율이 틀어지므로 null. */
export async function fetchZoneShares(
  polygon: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
  key: string
): Promise<{ name: string; pct: number }[] | null> {
  const [w, s, e, n] = turf.bbox(polygon);
  try {
    const layers = await Promise.all(
      ZONE_LAYERS.map(async (layer) => {
        const url = assertSafeUpstreamUrl(
          `https://api.vworld.kr/req/data?service=data&request=GetFeature&data=${layer}&key=${encodeURIComponent(key)}&domain=${encodeURIComponent(
            getVworldDomain()
          )}&geomFilter=BOX(${w},${s},${e},${n})&crs=EPSG:4326&size=1000&geometry=true&attribute=true`
        );
        const res = await fetch(url, { signal: AbortSignal.timeout(6000), cache: 'no-store' });
        const r = (await res.json())?.response;
        if (r?.status !== 'OK' && r?.status !== 'NOT_FOUND') throw new Error(`${layer} ${r?.status}`);
        return (r.result?.featureCollection?.features ?? []) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[];
      })
    );
    const sqm = new Map<string, number>();
    for (const f of layers.flat()) {
      const inter = turf.intersect(turf.featureCollection([polygon, f]));
      const name = String(f.properties?.uname || '');
      if (inter && name) sqm.set(name, (sqm.get(name) ?? 0) + turf.area(inter));
    }
    const total = [...sqm.values()].reduce((a, b) => a + b, 0);
    if (!total) return null;
    return [...sqm]
      .sort((a, b) => b[1] - a[1])
      .map(([name, v]) => ({ name, pct: Math.round((v / total) * 100) }))
      .filter((z) => z.pct >= 1);
  } catch (err) {
    console.warn('[vworldLand] 용도지역 구성 조회 실패:', err);
    return null;
  }
}

/** 필지들의 연도별 개별공시지가를 면적가중해 최신 연도 대비 비율로 돌려준다. 모든 표본에 값이 있는 연도만 쓴다. */
export async function fetchPriceIndex(parcels: { pnu: string; overlapSqm: number }[], key: string): Promise<Map<number, number> | null> {
  const rows = await Promise.all(
    parcels.map(async (p) => {
      try {
        const url = assertSafeUpstreamUrl(
          `https://api.vworld.kr/ned/data/getIndvdLandPriceAttr?key=${encodeURIComponent(key)}&domain=${encodeURIComponent(getVworldDomain())}&pnu=${p.pnu}&format=json&numOfRows=100&pageNo=1`
        );
        const res = await fetch(url, { signal: AbortSignal.timeout(4000), cache: 'no-store' });
        const byYear = new Map<number, number>();
        for (const f of (await res.json())?.indvdLandPrices?.field ?? []) {
          const y = Number(f.stdrYear), v = Number(f.pblntfPclnd);
          if (y > 0 && v > 0) byYear.set(y, v);
        }
        return byYear.size ? { w: p.overlapSqm, byYear } : null;
      } catch {
        return null;
      }
    })
  );
  const ok = rows.filter((r): r is NonNullable<typeof r> => !!r);
  if (ok.length < 3) return null;
  const sum = new Map<number, number>();
  for (const y of ok[0].byYear.keys()) if (ok.every((r) => r.byYear.has(y))) sum.set(y, ok.reduce((a, r) => a + r.w * r.byYear.get(y)!, 0));
  if (sum.size < 2) return null;
  const last = sum.get(Math.max(...sum.keys()))!;
  return new Map([...sum].map(([y, v]) => [y, v / last]));
}

/** 필지들에 지정된 지역·지구(토지이용계획). '접함'은 그 필지에 적용되지 않으므로 뺀다. 한 필지도 못 받으면 null. */
export async function fetchLandUse(parcels: { pnu: string; overlapSqm: number }[], key: string): Promise<LandUseInfo | null> {
  const rows = await Promise.all(
    parcels.map(async (p) => {
      try {
        const url = assertSafeUpstreamUrl(
          `https://api.vworld.kr/ned/data/getLandUseAttr?key=${encodeURIComponent(key)}&domain=${encodeURIComponent(getVworldDomain())}&pnu=${p.pnu}&format=json&numOfRows=500&pageNo=1`
        );
        const res = await fetch(url, { signal: AbortSignal.timeout(5000), cache: 'no-store' });
        const fields: any[] = (await res.json())?.landUses?.field ?? [];
        if (!fields.length) return null; // 모든 필지에 용도지역 등이 있으므로 빈 응답은 조회 실패로 본다
        const names = new Set(fields.filter((f) => f.cnflcAtNm !== '접함').map((f) => String(f.prposAreaDstrcCodeNm)));
        return { sqm: p.overlapSqm, names, asOf: String(fields[0].lastUpdtDt || '') };
      } catch {
        return null;
      }
    })
  );
  const ok = rows.filter((r): r is NonNullable<typeof r> => !!r);
  if (!ok.length) return null;
  const total = ok.reduce((a, r) => a + r.sqm, 0) || 1;
  const zones = [...new Set(ok.flatMap((r) => [...r.names]))].map((name) => {
    const hit = ok.filter((r) => r.names.has(name));
    return { name, parcels: hit.length, pct: Math.round((hit.reduce((a, r) => a + r.sqm, 0) / total) * 100) };
  });
  return { zones, checked: ok.length, asOf: ok[0].asOf || null };
}

const JIMOK: Record<string, string> = {
  전: '전', 답: '답', 과: '과수원', 목: '목장용지', 임: '임야', 광: '광천지', 염: '염전', 대: '대', 장: '공장용지', 학: '학교용지',
  차: '주차장', 주: '주유소용지', 창: '창고용지', 도: '도로', 철: '철도용지', 제: '제방', 천: '하천', 구: '구거', 유: '유지', 양: '양어장',
  수: '수도용지', 공: '공원', 체: '체육용지', 원: '유원지', 종: '종교용지', 사: '사적지', 묘: '묘지', 잡: '잡종지',
};

/** 연속지적도 지번 끝 글자가 지목이다('산103임', '48-1전'). 없으면 null. */
export function jimokFromJibun(jibun: unknown): string | null {
  return JIMOK[String(jibun ?? '').trim().match(/\d\s*([가-힣])$/)?.[1] ?? ''] ?? null;
}

/** 도로·하천처럼 공공용이라 거래·보상 비교 대상이 되지 않는 지목(약칭) */
export const PUBLIC_JIMOK = new Set(['도', '천', '구', '제', '유', '철', '수']);

/** 부지 안 지목별 면적(약칭 키)에서 공공용지를 뺀 가장 넓은 지목 */
export function dominantJimok(jimokSqm: Record<string, number>): string | null {
  const top = Object.entries(jimokSqm).filter(([k]) => !PUBLIC_JIMOK.has(k)).sort((a, b) => b[1] - a[1])[0]?.[0];
  return top ? JIMOK[top] ?? null : null;
}
