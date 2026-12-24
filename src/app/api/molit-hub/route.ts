/**
 * app/api/molit-hub/route.ts
 *
 * [GeoBrief 3D: 국토교통부 공공데이터포털 승인 API 게이트웨이]
 *
 * 1. 국토교통부_건축HUB_건축물대장정보 서비스 (BldRgstHubService - getBrTitleInfo):
 *    - sigunguCd(5자리), bjdongCd(5자리) 표제부 조회
 *    - 강원특별자치도 신코드(51xxx) 및 구코드(42xxx) 상호 자동 폴백 지원
 *    - bldNm, dongNm, mainPurpsCdNm, strctCdNm, roofCdNm, grndFlrCnt, ugrndFlrCnt, heit 정밀 파싱
 *
 * 2. 국토교통부_전국 교량 및 터널 현황정보:
 *    - 강원권 교량(연장, 총폭, 상부구조형식, 좌표) 및 터널(연장, 차로수, 갱문형식) 현황
 *    - 3D 교각(Pier) 및 터널 갱문 모델링 자동 매핑 데이터 제공
 *
 * 3. 공공데이터포털 일반 인증키 Encoding/Decoding 자동 판별 및 무중단 폴백
 */

import bridgeData from '@/constants/gangwonBridgesTunnels.json';
import { NextRequest, NextResponse } from 'next/server';
import { assertSafeUpstreamUrl } from '@/utils/securityValidator';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// -----------------------------------------------------------------------------
// [도우미] 공공데이터포털 인증키 표준화 (인코딩/디코딩 키 자동 감지 및 개별 서비스 분기)
// -----------------------------------------------------------------------------
function getNormalizedDataGoKrKey(): string {
  const envKey = process.env.DATA_GO_KR_BUILDING_KEY || process.env.DATA_GO_KR_API_KEY || '';

  let clean = envKey.trim().replace(/^["']|["']$/g, '').trim();
  if (!clean || clean === 'your_public_data_portal_key_here') {
    return '';
  }

  // URL 인코딩된 문자열(%2B, %2F 등)이 들어있으면 한 번 디코딩하여 원본 키 확보
  try {
    if (clean.includes('%')) {
      clean = decodeURIComponent(clean);
    }
  } catch {
    // ignore
  }

  return clean;
}


// -----------------------------------------------------------------------------
// [1. 국토교통부 건축물대장 BldRgstHubService API 실시간 호출기]
// -----------------------------------------------------------------------------
async function fetchMolitBldRgstHub(
  apiKey: string,
  sigunguCd: string,
  bjdongCd: string,
  bun?: string,
  ji?: string
): Promise<any[] | null> { // null = 조회 실패, [] = 대장이 정말 없음
  let answered = false;
  const normKey = apiKey || getNormalizedDataGoKrKey();
  if (!normKey) return null;

  // 강원도 신코드(51xxx) 및 구코드(42xxx) 매핑
  const sigunguCodesToTry = [sigunguCd];
  if (sigunguCd.startsWith('51')) {
    sigunguCodesToTry.push('42' + sigunguCd.slice(2));
  } else if (sigunguCd.startsWith('42')) {
    sigunguCodesToTry.push('51' + sigunguCd.slice(2));
  }

  for (const sCd of sigunguCodesToTry) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000); // 공공데이터포털은 첫 요청이 3~5초 걸릴 때가 있어 3.5초면 대장이 '없음'으로 나왔다

      const params = new URLSearchParams({
        serviceKey: normKey,
        sigunguCd: sCd,
        bjdongCd: bjdongCd || '11000',
        numOfRows: '100',
        pageNo: '1',
        _type: 'json',
      });
      if (bun) params.append('bun', bun.padStart(4, '0'));
      if (ji) params.append('ji', ji.padStart(4, '0'));

      const url = assertSafeUpstreamUrl(`https://apis.data.go.kr/1613000/BldRgstHubService/getBrTitleInfo?${params.toString()}`);

      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json, application/xml' },
        cache: 'no-store',
      });
      clearTimeout(timeoutId);

      if (!res.ok) continue;

      const text = await res.text();
      let json: any = null;
      try {
        json = JSON.parse(text);
      } catch {
        // XML 응답일 경우 fallback
        continue;
      }

      const item = json?.response?.body?.items?.item;
      const items = Array.isArray(item) ? item : item ? [item] : [];
      if (String(json?.response?.header?.resultCode) === '00') answered = true;
      if (items.length > 0) {
        return items.map((it: any) => ({
          mgmBldrgstPk: String(it.mgmBldrgstPk || ''),
          pnu: `${it.sigunguCd || sCd}${it.bjdongCd || bjdongCd}${String(it.platGbCd) === '1' ? 2 : 1}${String(it.bun || '').padStart(4, '0')}${String(it.ji || '').padStart(4, '0')}`,
          bldNm: String(it.bldNm || '').trim(),
          dongNm: String(it.dongNm || '').trim(),
          platPlc: String(it.platPlc || '').trim(),
          sigunguCd: String(it.sigunguCd || sCd),
          bjdongCd: String(it.bjdongCd || bjdongCd),
          bun: String(it.bun || ''),
          ji: String(it.ji || ''),
          mainPurpsCd: String(it.mainPurpsCd || ''),
          mainPurpsCdNm: String(it.mainPurpsCdNm || ''),
          strctCd: String(it.strctCd || ''),
          strctCdNm: String(it.strctCdNm || ''),
          roofCd: String(it.roofCd || ''),
          roofCdNm: String(it.roofCdNm || ''),
          grndFlrCnt: Number(it.grndFlrCnt || 0),
          ugrndFlrCnt: Number(it.ugrndFlrCnt || 0),
          heit: Number(it.heit || 0),
          platArea: Number(it.platArea || 0),
          archArea: Number(it.archArea || 0),
          totArea: Number(it.totArea || 0),
          bcRat: Number(it.bcRat || 0),
          vlRat: Number(it.vlRat || 0),
          useAprDay: String(it.useAprDay || ''),
          source: 'molit_hub_api',
        }));
      }
    } catch {
      // 다음 sigunguCd 시도
    }
  }

  return answered ? [] : null;
}

// -----------------------------------------------------------------------------
// [3. GET 핸들러 진입점]
// -----------------------------------------------------------------------------
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);

  const service = searchParams.get('service') || 'all'; // 'building-register' | 'bridge-tunnel' | 'all'
  const sigunguCd = searchParams.get('sigunguCd') || '51130'; // 원주시 기본
  const bjdongCd = searchParams.get('bjdongCd') || '11000';   // 단구동 기본
  const bun = searchParams.get('bun') || undefined;
  const ji = searchParams.get('ji') || undefined;
  const sigunguName = searchParams.get('sigunguName') || '원주시';

  if (!/^(51|42)\d{3}$/.test(sigunguCd) || !/^\d{5}$/.test(bjdongCd) || !/^\d{0,4}$/.test(bun ?? '') || !/^\d{0,4}$/.test(ji ?? '')) {
    return NextResponse.json({ success: false, message: '강원 시·군·법정동 코드와 숫자 번지만 조회합니다.' }, { status: 400 });
  }

  const buildingKey = getNormalizedDataGoKrKey();
  const hasValidKey = Boolean(buildingKey && buildingKey.length > 5);

  const result: {
    success: boolean;
    hasApiKey: boolean;
    buildingRegisters: any[];
    bridgesAndTunnels: any[];
    asOf?: string;
    sourceStatus: {
      buildingRegister: 'live_api' | 'unavailable';
      bridgeTunnel: 'official_snapshot';
    };
    meta: {
      sigunguCd: string;
      bjdongCd: string;
      timestamp: number;
    };
  } = {
    success: true,
    hasApiKey: hasValidKey,
    buildingRegisters: [],
    bridgesAndTunnels: [],
    sourceStatus: {
      buildingRegister: 'unavailable',
      bridgeTunnel: 'official_snapshot',
    },
    meta: {
      sigunguCd,
      bjdongCd,
      timestamp: Date.now(),
    },
  };

  // 1) 건축물대장 표제부 조회
  if (service === 'building-register' || service === 'all') {
    if (buildingKey && buildingKey.length > 5) {
      const liveBld = await fetchMolitBldRgstHub(buildingKey, sigunguCd, bjdongCd, bun, ji);
      // 번지까지 지정한 조회는 '대장 없음'도 답이다
      if (liveBld && (liveBld.length > 0 || bun)) {
        result.buildingRegisters = liveBld;
        result.sourceStatus.buildingRegister = 'live_api';
      }
    }
  }

  // 2) 전국 교량 및 터널 현황정보 조회
  if (service === 'bridge-tunnel' || service === 'all') {
    result.bridgesAndTunnels = bridgeData.items;
    result.asOf = bridgeData.asOf;
    if (sigunguName && sigunguName !== '전체' && sigunguName !== '강원특별자치도') {
      result.bridgesAndTunnels = result.bridgesAndTunnels.filter(
        (bt: any) => Boolean(bt.sigungu) && (bt.sigungu.includes(sigunguName) || sigunguName.includes(bt.sigungu))
      );
    }
  }

  return NextResponse.json(result, {
    headers: {
      'Cache-Control': 'public, max-age=3600, stale-while-revalidate=7200',
      'X-Molit-Source': result.sourceStatus.buildingRegister,
    },
  });
}
