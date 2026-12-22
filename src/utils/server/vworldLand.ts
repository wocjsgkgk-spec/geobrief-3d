import { assertSafeUpstreamUrl } from '@/utils/securityValidator';
import { getVworldDomain } from '@/utils/vworldDomain';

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

const JIMOK: Record<string, string> = {
  전: '전', 답: '답', 과: '과수원', 목: '목장용지', 임: '임야', 광: '광천지', 염: '염전', 대: '대', 장: '공장용지', 학: '학교용지',
  차: '주차장', 주: '주유소용지', 창: '창고용지', 도: '도로', 철: '철도용지', 제: '제방', 천: '하천', 구: '구거', 유: '유지', 양: '양어장',
  수: '수도용지', 공: '공원', 체: '체육용지', 원: '유원지', 종: '종교용지', 사: '사적지', 묘: '묘지', 잡: '잡종지',
};

/** 연속지적도 지번 끝 글자가 지목이다('산103임', '48-1전'). 없으면 null. */
export function jimokFromJibun(jibun: unknown): string | null {
  return JIMOK[String(jibun ?? '').trim().match(/\d\s*([가-힣])$/)?.[1] ?? ''] ?? null;
}

/** 부지 안 지목별 면적(약칭 키)에서 가장 넓은 지목 */
export function dominantJimok(jimokSqm: Record<string, number>): string | null {
  const top = Object.entries(jimokSqm).sort((a, b) => b[1] - a[1])[0]?.[0];
  return top ? JIMOK[top] ?? null : null;
}
