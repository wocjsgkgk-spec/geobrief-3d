/**
 * 다각형 안 필지를 V-World 연속지적도(LP_PA_CBND_BUBUN)에서 받아
 * 필지별 실제 개별공시지가(jiga, 원/㎡) × 다각형과 겹친 면적으로 합산한다. (서버 전용)
 */
import * as turf from '@turf/turf';
import { assertSafeUpstreamUrl } from '@/utils/securityValidator';
import { getVworldDomain } from '@/utils/vworldDomain';

export interface ParcelInArea {
  pnu: string;
  addr: string;
  jimok: string;
  jiga: number; // 원/㎡ (0 = 공시지가 없음)
  overlapSqm: number;
}

export interface ParcelAreaSummary {
  parcelCount: number;
  overlapSqm: number; // 필지와 겹친 면적 합(도로·하천 필지 포함)
  pricedSqm: number; // 공시지가가 있는 필지 면적
  landValueWon: number; // Σ jiga × 겹친 면적
  avgPricePerSqm: number; // 면적가중 평균(공시지가 있는 필지만)
  jimokSqm: Record<string, number>;
  truncated: boolean; // 페이지 상한으로 일부만 받음
  parcels: ParcelInArea[];
}

const MAX_PAGES = 5; // 1,000필지 × 5 = 5,000필지(약 2~4㎢)까지

export function getVworldKey(): string {
  const key = process.env.VWORLD_API_KEY || process.env.NEXT_PUBLIC_VWORLD_API_KEY || '';
  return key.trim().replace(/^["']|["']$/g, '');
}

export async function summarizeParcelsInPolygon(
  polygon: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
  timeoutMs = 8000
): Promise<ParcelAreaSummary | null> {
  const key = getVworldKey();
  if (!key) return null;
  const [w, s, e, n] = turf.bbox(polygon);
  const deadline = Date.now() + timeoutMs;
  const feats: any[] = [];
  let truncated = false;
  for (let page = 1; page <= MAX_PAGES; page++) {
    const left = deadline - Date.now();
    if (left <= 0) {
      truncated = true;
      break;
    }
    const url = assertSafeUpstreamUrl(
      `https://api.vworld.kr/req/data?service=data&request=GetFeature&data=LP_PA_CBND_BUBUN&key=${encodeURIComponent(
        key
      )}&domain=${encodeURIComponent(getVworldDomain())}&geomFilter=BOX(${w},${s},${e},${n})&crs=EPSG:4326&size=1000&page=${page}&geometry=true&attribute=true`
    );
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(left) });
    if (!res.ok) return null;
    const j = await res.json();
    const list = j?.response?.result?.featureCollection?.features || [];
    feats.push(...list);
    const totalPages = Number(j?.response?.page?.total) || 1;
    if (page >= totalPages) break;
    if (page === MAX_PAGES) truncated = true;
  }
  if (feats.length === 0) return null;

  const parcels: ParcelInArea[] = [];
  const jimokSqm: Record<string, number> = {};
  let overlapSqm = 0, pricedSqm = 0, landValueWon = 0;
  for (const f of feats) {
    let overlap = 0;
    try {
      const inter = turf.intersect(turf.featureCollection([polygon as any, f]));
      overlap = inter ? turf.area(inter) : 0;
    } catch {
      continue; // 자기교차 등 잘못된 필지 도형은 건너뜀
    }
    if (overlap < 1) continue;
    const p = f.properties || {};
    const jiga = Number(p.jiga) || 0;
    // 지번 끝 글자가 지목(대·전·답·임·도…): "44-2잡" → "잡"
    const jimok = String(p.jibun || '').trim().replace(/^[산\s\d-]+/, '') || '-';
    parcels.push({ pnu: String(p.pnu || ''), addr: String(p.addr || ''), jimok, jiga, overlapSqm: Math.round(overlap) });
    overlapSqm += overlap;
    jimokSqm[jimok] = (jimokSqm[jimok] || 0) + overlap;
    if (jiga > 0) {
      pricedSqm += overlap;
      landValueWon += jiga * overlap;
    }
  }
  if (parcels.length === 0) return null;
  for (const k of Object.keys(jimokSqm)) jimokSqm[k] = Math.round(jimokSqm[k]);
  return {
    parcelCount: parcels.length,
    overlapSqm: Math.round(overlapSqm),
    pricedSqm: Math.round(pricedSqm),
    landValueWon: Math.round(landValueWon),
    avgPricePerSqm: pricedSqm > 0 ? Math.round(landValueWon / pricedSqm) : 0,
    jimokSqm,
    truncated,
    parcels: parcels.sort((a, b) => b.overlapSqm - a.overlapSqm),
  };
}
