/**
 * app/api/land-valuation/route.ts
 *
 * [GeoBrief 3D 3단계: V-World 개별공시지가·연속지적도·용도지역 실시간 연동 및 강원 18개 시·군 하이브리드 토지가격 API]
 *
 * 1. 실시간 V-World 국가중점데이터 / Open API 연동:
 *    - 연속지적도(LP_PA_CBND_BUBUN) 지번, 지목, 면적(㎡, 평)
 *    - 개별공시지가(getIndvdLandPriceAttr / WFS): 최신 개별공시지가(원/㎡, 평당가)
 *    - 최근 3개년 공시지가 실측 변동 추이 (2024년, 2025년, 2026년 상승률 %)
 *    - 용도지역지구(LT_C_UQ111) 및 군사시설 보호구역 규제 상태
 *
 * 2. 강원특별자치도 18개 시·군 전역 하이브리드 폴백 벤치마크 테이블 (0ms 무중단 회복탄력성 보장):
 *    - 춘천, 원주, 강릉, 동해, 태백, 속초, 삼척, 홍천, 횡성, 영월, 평창, 정선, 철원, 화천, 양구, 인제, 고성, 양양
 *    - 도심상업, 일반주거, 자연녹지, 계획관리, 군사보호구역, 임야 등 지목·용도별 정밀 표준 지가표 내장
 */

import { NextRequest, NextResponse } from 'next/server';
import fs from 'fs';
import path from 'path';
import * as turf from '@turf/turf';
import { findGangwonRegionByCoords, getGangwonRegionByIdOrName } from '@/constants/gangwon18Regions';
import { GANGWON_18_MILITARY_SITES } from '@/constants/gangwon18MilitarySites';
import { PUBLIC_JIMOK, dominantJimok, fetchPriceIndex, fetchZoneName, fetchZoneShares, jimokFromJibun } from '@/utils/server/vworldLand';
import { assertSafeUpstreamUrl } from '@/utils/securityValidator';
import { getVworldDomain } from '@/utils/vworldDomain';
import { summarizeParcelsInPolygon } from '@/utils/parcelsInPolygon';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function getVworldKey(): string {
  const key = process.env.VWORLD_API_KEY || process.env.NEXT_PUBLIC_VWORLD_API_KEY || '';
  return key.trim().replace(/^["']|["']$/g, '');
}

/**
 * 강원 18개 시·군 용도지역별 2026년 기준 ㎡당 표준공시지가 벤치마크 (원/㎡)
 */
interface GangwonLandBenchmark {
  regionName: string;
  subregion: string;
  commercialAvg: number;     // 일반상업지역 기준 (원/㎡)
  residentialAvg: number;    // 제2종일반주거지역 기준 (원/㎡)
  industrialAvg: number;     // 공업지역 기준 (원/㎡)
  greenNaturalAvg: number;   // 자연녹지지역 기준 (원/㎡)
  plannedControlAvg: number; // 계획관리지역 기준 (원/㎡)
  militaryOrForestAvg: number; // 군사보호구역·임야 기준 (원/㎡)
  yearlyChangeRates: {
    y2024: number; // 2024년 변동률 (%)
    y2025: number; // 2025년 변동률 (%)
    y2026: number; // 2026년 변동률 (%)
  };
}

const GANGWON_18_LAND_BENCHMARKS: Record<string, GangwonLandBenchmark> = {
  wonju: {
    regionName: '원주시',
    subregion: '중부·영서 내륙권',
    commercialAvg: 3450000,
    residentialAvg: 1420000,
    industrialAvg: 880000,
    greenNaturalAvg: 460000,
    plannedControlAvg: 310000,
    militaryOrForestAvg: 125000,
    yearlyChangeRates: { y2024: 0.8, y2025: 1.9, y2026: 2.7 },
  },
  chuncheon: {
    regionName: '춘천시',
    subregion: '중부·영서 내륙권',
    commercialAvg: 3250000,
    residentialAvg: 1350000,
    industrialAvg: 790000,
    greenNaturalAvg: 420000,
    plannedControlAvg: 290000,
    militaryOrForestAvg: 110000,
    yearlyChangeRates: { y2024: 0.6, y2025: 1.8, y2026: 2.5 },
  },
  gangneung: {
    regionName: '강릉시',
    subregion: '동해안권',
    commercialAvg: 2950000,
    residentialAvg: 1220000,
    industrialAvg: 710000,
    greenNaturalAvg: 390000,
    plannedControlAvg: 270000,
    militaryOrForestAvg: 98000,
    yearlyChangeRates: { y2024: 0.9, y2025: 2.1, y2026: 3.1 },
  },
  sokcho: {
    regionName: '속초시',
    subregion: '동해안권',
    commercialAvg: 3100000,
    residentialAvg: 1280000,
    industrialAvg: 680000,
    greenNaturalAvg: 410000,
    plannedControlAvg: 280000,
    militaryOrForestAvg: 105000,
    yearlyChangeRates: { y2024: 1.1, y2025: 2.4, y2026: 3.4 },
  },
  donghae: {
    regionName: '동해시',
    subregion: '동해안권',
    commercialAvg: 1980000,
    residentialAvg: 850000,
    industrialAvg: 580000,
    greenNaturalAvg: 280000,
    plannedControlAvg: 190000,
    militaryOrForestAvg: 72000,
    yearlyChangeRates: { y2024: 0.4, y2025: 1.2, y2026: 1.8 },
  },
  samcheok: {
    regionName: '삼척시',
    subregion: '동해안권',
    commercialAvg: 1750000,
    residentialAvg: 760000,
    industrialAvg: 520000,
    greenNaturalAvg: 240000,
    plannedControlAvg: 170000,
    militaryOrForestAvg: 64000,
    yearlyChangeRates: { y2024: 0.3, y2025: 1.1, y2026: 1.7 },
  },
  taebaek: {
    regionName: '태백시',
    subregion: '남부 고원권',
    commercialAvg: 1450000,
    residentialAvg: 620000,
    industrialAvg: 410000,
    greenNaturalAvg: 190000,
    plannedControlAvg: 140000,
    militaryOrForestAvg: 51000,
    yearlyChangeRates: { y2024: -0.2, y2025: 0.8, y2026: 1.3 },
  },
  hongcheon: {
    regionName: '홍천군',
    subregion: '중부·영서 내륙권',
    commercialAvg: 1850000,
    residentialAvg: 780000,
    industrialAvg: 490000,
    greenNaturalAvg: 260000,
    plannedControlAvg: 180000,
    militaryOrForestAvg: 68000,
    yearlyChangeRates: { y2024: 0.5, y2025: 1.4, y2026: 2.0 },
  },
  hoengseong: {
    regionName: '횡성군',
    subregion: '중부·영서 내륙권',
    commercialAvg: 1720000,
    residentialAvg: 720000,
    industrialAvg: 460000,
    greenNaturalAvg: 240000,
    plannedControlAvg: 170000,
    militaryOrForestAvg: 63000,
    yearlyChangeRates: { y2024: 0.4, y2025: 1.3, y2026: 1.9 },
  },
  yeongwol: {
    regionName: '영월군',
    subregion: '남부 고원권',
    commercialAvg: 1380000,
    residentialAvg: 590000,
    industrialAvg: 380000,
    greenNaturalAvg: 180000,
    plannedControlAvg: 130000,
    militaryOrForestAvg: 48000,
    yearlyChangeRates: { y2024: 0.2, y2025: 0.9, y2026: 1.4 },
  },
  pyeongchang: {
    regionName: '평창군',
    subregion: '남부 고원권',
    commercialAvg: 1650000,
    residentialAvg: 690000,
    industrialAvg: 420000,
    greenNaturalAvg: 230000,
    plannedControlAvg: 160000,
    militaryOrForestAvg: 58000,
    yearlyChangeRates: { y2024: 0.5, y2025: 1.5, y2026: 2.2 },
  },
  jeongseon: {
    regionName: '정선군',
    subregion: '남부 고원권',
    commercialAvg: 1420000,
    residentialAvg: 610000,
    industrialAvg: 390000,
    greenNaturalAvg: 190000,
    plannedControlAvg: 135000,
    militaryOrForestAvg: 49000,
    yearlyChangeRates: { y2024: 0.1, y2025: 0.8, y2026: 1.3 },
  },
  cheorwon: {
    regionName: '철원군',
    subregion: '북부 접경권',
    commercialAvg: 1350000,
    residentialAvg: 560000,
    industrialAvg: 360000,
    greenNaturalAvg: 175000,
    plannedControlAvg: 125000,
    militaryOrForestAvg: 45000,
    yearlyChangeRates: { y2024: 0.1, y2025: 0.7, y2026: 1.2 },
  },
  hwacheon: {
    regionName: '화천군',
    subregion: '북부 접경권',
    commercialAvg: 1250000,
    residentialAvg: 510000,
    industrialAvg: 330000,
    greenNaturalAvg: 160000,
    plannedControlAvg: 115000,
    militaryOrForestAvg: 41000,
    yearlyChangeRates: { y2024: 0.0, y2025: 0.6, y2026: 1.1 },
  },
  yanggu: {
    regionName: '양구군',
    subregion: '북부 접경권',
    commercialAvg: 1180000,
    residentialAvg: 480000,
    industrialAvg: 310000,
    greenNaturalAvg: 150000,
    plannedControlAvg: 108000,
    militaryOrForestAvg: 38000,
    yearlyChangeRates: { y2024: 0.0, y2025: 0.5, y2026: 1.0 },
  },
  inje: {
    regionName: '인제군',
    subregion: '북부 접경권',
    commercialAvg: 1280000,
    residentialAvg: 530000,
    industrialAvg: 340000,
    greenNaturalAvg: 165000,
    plannedControlAvg: 120000,
    militaryOrForestAvg: 42000,
    yearlyChangeRates: { y2024: 0.2, y2025: 0.8, y2026: 1.4 },
  },
  goseong: {
    regionName: '고성군',
    subregion: '북부 접경권',
    commercialAvg: 1450000,
    residentialAvg: 620000,
    industrialAvg: 390000,
    greenNaturalAvg: 210000,
    plannedControlAvg: 145000,
    militaryOrForestAvg: 52000,
    yearlyChangeRates: { y2024: 0.4, y2025: 1.3, y2026: 2.1 },
  },
  yangyang: {
    regionName: '양양군',
    subregion: '동해안권',
    commercialAvg: 2200000,
    residentialAvg: 940000,
    industrialAvg: 560000,
    greenNaturalAvg: 320000,
    plannedControlAvg: 220000,
    militaryOrForestAvg: 78000,
    yearlyChangeRates: { y2024: 1.2, y2025: 2.6, y2026: 3.8 },
  },
};

/**
 * 용도지역 및 지목에 따른 최적 기준 단가 계산
 */
function resolveBenchmarkPrice(
  benchmark: GangwonLandBenchmark,
  zoningName: string,
  jimok: string
): number {
  const z = zoningName || '';
  const j = jimok || '대';

  if (j === '임' || j === '임야' || z.includes('보전') || z.includes('자연환경')) {
    return benchmark.militaryOrForestAvg;
  }
  if (z.includes('상업')) {
    return benchmark.commercialAvg;
  }
  if (z.includes('공업')) {
    return benchmark.industrialAvg;
  }
  if (z.includes('주거')) {
    return benchmark.residentialAvg;
  }
  if (z.includes('녹지')) {
    return benchmark.greenNaturalAvg;
  }
  if (z.includes('관리')) {
    return benchmark.plannedControlAvg;
  }
  if (j === '전' || j === '답' || j === '과') {
    return Math.round(benchmark.plannedControlAvg * 0.75);
  }
  if (j === '잡' || j === '잡종지') {
    return Math.round(benchmark.greenNaturalAvg * 0.9);
  }
  return benchmark.residentialAvg;
}

/**
 * 금액(원)을 한국어 억/만원 단위 텍스트로 변환
 */
function formatKoreanWon(won: number): string {
  if (!won || won <= 0) return '0원';
  const eok = Math.floor(won / 100000000);
  const man = Math.round((won % 100000000) / 10000);
  if (eok > 0 && man > 0) {
    return `${eok.toLocaleString()}억 ${man.toLocaleString()}만원`;
  }
  if (eok > 0) {
    return `${eok.toLocaleString()}억원`;
  }
  return `${man.toLocaleString()}만원`;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const latParam = searchParams.get('lat');
  const lngParam = searchParams.get('lng');
  const pnuParam = searchParams.get('pnu');
  const regionParam = searchParams.get('regionId') || 'wonju';
  const areaParam = searchParams.get('areaSqm');
  const addressParam = searchParams.get('address') || '';
  const bldNmParam = searchParams.get('bldNm') || '';
  const usageParam = searchParams.get('usage') || '';
  const siteIdParam = searchParams.get('siteId') || '';

  const lat = latParam ? parseFloat(latParam) : 37.3592;
  const lng = lngParam ? parseFloat(lngParam) : 127.9351;

  if (isNaN(lat) || isNaN(lng)) {
    return NextResponse.json(
      { success: false, message: '유효한 위경도 좌표(lat, lng)가 필요합니다.' },
      { status: 400 }
    );
  }

  const region = findGangwonRegionByCoords(lng, lat) || getGangwonRegionByIdOrName(regionParam);
  const regionId = region?.id || 'wonju';
  const regionName = region?.name || '원주시';
  const benchmark = GANGWON_18_LAND_BENCHMARKS[regionId] || GANGWON_18_LAND_BENCHMARKS.wonju;

  // 1. 군 유휴부지 매칭 검사
  let matchedMilitarySite = siteIdParam
    ? GANGWON_18_MILITARY_SITES.find((s) => s.id === siteIdParam)
    : null;

  if (!matchedMilitarySite) {
    const pt = turf.point([lng, lat]);
    for (const site of GANGWON_18_MILITARY_SITES) {
      const siteCenter = site.center || (site as any).coords;
      if (siteCenter) {
        const distKm = turf.distance(pt, turf.point(siteCenter), { units: 'kilometers' });
        if (distKm <= 0.6) {
          matchedMilitarySite = site;
          break;
        }
      }
    }
  }

  // 2. 면적 및 기본 지적 파라미터 결정
  let areaSqm = areaParam ? parseFloat(areaParam) : 0;
  if (!areaSqm || isNaN(areaSqm)) {
    areaSqm = matchedMilitarySite ? matchedMilitarySite.areaSqm : 1250.0;
  }
  const areaPyeong = Math.round(areaSqm * 0.3025 * 10) / 10;

  // 필지번호·주소를 지어내지 않는다: 예전 기본값(…11000100420000, '중앙로 42-1')은 실제 다른 필지라 그 공시지가가 조회될 수 있었다
  let pnu = pnuParam || (matchedMilitarySite as any)?.pnu || '';
  let address = addressParam || (matchedMilitarySite as any)?.address || (matchedMilitarySite ? matchedMilitarySite.district : `강원특별자치도 ${regionName} (필지 조회 실패)`);
  let jibun = '-';
  let jimok = matchedMilitarySite ? '국유지(군용지)' : '대';
  let zoningName = matchedMilitarySite ? matchedMilitarySite.zoning : '제2종일반주거지역';
  let maxBcRat = 60;
  let zoningFetched = Boolean(matchedMilitarySite);
  let maxVlRat = 250;

  // 3. 브이월드 연속지적도(LP_PA_CBND_BUBUN) 및 용도지역(LT_C_UQ111) 실시간 질의
  // 군 유휴부지 분석이면 부지 중심 필지의 공시지가·용도지역을 쓴다(예전엔 클릭한 주변 건물 필지 가격으로 부지 전체 보상가를 냈다)
  const siteCenter = (matchedMilitarySite?.center || (matchedMilitarySite as any)?.coords) as [number, number] | undefined;
  const [qLng, qLat] = siteCenter || [lng, lat];
  const vKey = getVworldKey();
  let vworldPriceFetched = false;
  let rawPricePerSqm = 0;
  let priceSource = 'gangwon_18_standard_benchmark';
  let priceYear = 2026;
  const realHistory = new Map<number, number>();

  // 군부지면 부지 안 모든 필지의 실제 공시지가를 함께 조회(중심 필지 하나는 묘지·도로 등 무관한 필지인 경우가 많다)
  const siteParcelTask = matchedMilitarySite?.polygon && vKey
    ? summarizeParcelsInPolygon(matchedMilitarySite.polygon).catch(() => null)
    : Promise.resolve(null);
  // 부지는 중심점 하나가 아니라 전체 면적에서 가장 넓은 용도지역으로 판단한다
  const zoneSharesTask = matchedMilitarySite?.polygon && vKey ? fetchZoneShares(matchedMilitarySite.polygon, vKey) : Promise.resolve(null);
  if (vKey) {
    // 용도지역·연속지적은 서로 독립: 동시에 조회해 V-World가 느릴 때 대기 시간이 합쳐지지 않게
    await Promise.all([
      fetchZoneName(qLng, qLat, vKey).then((name) => {
        if (name) {
          zoningName = name;
          zoningFetched = true;
        }
      }),
      (async () => {
      // 연속지적도 질의 (지목 및 PNU)
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 2800);
        const cbndUrl = assertSafeUpstreamUrl(
          `https://api.vworld.kr/req/data?service=data&request=GetFeature&data=LP_PA_CBND_BUBUN&key=${encodeURIComponent(
            vKey
          )}&domain=${encodeURIComponent(getVworldDomain())}&geomFilter=POINT(${qLng}%20${qLat})&crs=EPSG:4326&size=1&geometry=true&attribute=true`
        );
        const cbndRes = await fetch(cbndUrl, { signal: controller.signal, cache: 'no-store' });
        clearTimeout(timeoutId);
        if (cbndRes.ok) {
          const cbndData = await cbndRes.json();
          const feat = cbndData?.response?.result?.featureCollection?.features?.[0];
          if (feat?.properties) {
            pnu = String(feat.properties.pnu || feat.properties.PNU || pnu);
            // 군부지는 중심 필지가 아니라 부지 전체 지목을 아래에서 정한다
            if (!matchedMilitarySite) jimok = String(feat.properties.jimok || feat.properties.JIMOK || jimokFromJibun(feat.properties.jibun) || jimok);
            const rawBon = feat.properties.bonbun || '';
            const rawBu = feat.properties.bubun || '';
            if (rawBon) jibun = rawBu ? `${rawBon}-${rawBu}번지` : `${rawBon}번지`;
            // 연속지적도에 그 필지의 최신 개별공시지가(jiga, 원/㎡)와 공시연도가 함께 들어 있다
            if (feat.properties.addr && !addressParam) address = String(feat.properties.addr);
            const jiga = Number(feat.properties.jiga);
            if (jiga > 0) {
              rawPricePerSqm = jiga;
              priceYear = Number(feat.properties.gosi_year) || priceYear;
              vworldPriceFetched = true;
              priceSource = 'vworld_cbnd_jiga';
            }
            if (feat.geometry) {
              try {
                const polyArea = Math.round(turf.area(feat) * 10) / 10;
                if (polyArea > 10 && !areaParam && !matchedMilitarySite) { // 부지 분석은 부지 전체 면적 유지
                  areaSqm = polyArea;
                }
              } catch {
                // ignore
              }
            }
          }
        }
      } catch {
        // ignore
      }
      })(),
    ]);

    // 연도별 개별공시지가(NED getIndvdLandPriceAttr): 변동 추이를 실제 공시값으로
    if (/^\d{19}$/.test(pnu)) {
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 2800);
        const nedUrl = assertSafeUpstreamUrl(
          `https://api.vworld.kr/ned/data/getIndvdLandPriceAttr?key=${encodeURIComponent(vKey)}&domain=${encodeURIComponent(
            getVworldDomain()
          )}&pnu=${pnu}&format=json&numOfRows=100&pageNo=1`
        );
        const nedRes = await fetch(nedUrl, { signal: controller.signal, cache: 'no-store' });
        clearTimeout(timeoutId);
        if (nedRes.ok) {
          const fields: any[] = (await nedRes.json())?.indvdLandPrices?.field || [];
          for (const f of fields) {
            const y = Number(f.stdrYear), v = Number(f.pblntfPclnd);
            if (y > 0 && v > 0) realHistory.set(y, v); // 같은 연도 정정분은 뒤의 값(최신 갱신)이 남는다
          }
        }
      } catch {
        // ignore
      }
    }
  }

  // 연속지적도 값보다 새 연도 공시가 있으면(매년 4월 말 공시 후 지적도 갱신이 늦다) 그 값을 현재 공시지가로
  if (realHistory.size > 0) {
    const latest = Math.max(...realHistory.keys());
    // 연속지적 조회가 실패해도 연도별 공시(NED) 값이 있으면 그 실제 값을 쓴다
    if (!vworldPriceFetched || latest > priceYear) {
      vworldPriceFetched = true;
      if (priceSource !== 'vworld_cbnd_jiga') priceSource = 'vworld_ned_indvd_land_price';
      priceYear = latest;
      rawPricePerSqm = realHistory.get(latest)!;
    }
  }

  const zoneShares = await zoneSharesTask;
  if (zoneShares) {
    zoningName = zoneShares[0].name;
    zoningFetched = true;
  }

  const siteParcels = await siteParcelTask;
  if (siteParcels && siteParcels.avgPricePerSqm > 0) {
    rawPricePerSqm = siteParcels.avgPricePerSqm;
    vworldPriceFetched = true;
    priceSource = 'vworld_cbnd_site_area_weighted';
    realHistory.clear(); // 중심 필지 한 곳의 연도별 이력은 부지 평균과 맞지 않으므로 쓰지 않는다
    // 대신 부지에서 넓은 필지 8곳의 실제 공시 이력 변동률을 부지 평균 단가에 적용한다
    const sample = siteParcels.parcels.filter((p) => p.jiga > 0 && !PUBLIC_JIMOK.has(p.jimok) && /^\d{19}$/.test(p.pnu)).slice(0, 8);
    const index = await fetchPriceIndex(sample, vKey);
    if (index) {
      priceYear = Math.max(...index.keys());
      for (const [y, ratio] of index) realHistory.set(y, Math.round(rawPricePerSqm * ratio));
    }
  }

  // 실제 용도지역의 법정 상한(국토계획법 시행령 제84·85조): 예전엔 지역과 무관하게 60/250%로 고정이었다
  const LEGAL_LIMITS: [string, number, number][] = [
    ['제1종전용주거', 50, 100], ['제2종전용주거', 50, 150], ['제1종일반주거', 60, 200], ['제2종일반주거', 60, 250],
    ['제3종일반주거', 50, 300], ['준주거', 70, 500], ['중심상업', 90, 1500], ['일반상업', 80, 1300], ['근린상업', 70, 900],
    ['유통상업', 80, 1100], ['전용공업', 70, 300], ['일반공업', 70, 350], ['준공업', 70, 400], ['보전녹지', 20, 80],
    ['생산녹지', 20, 100], ['자연녹지', 20, 100], ['보전관리', 20, 80], ['생산관리', 20, 80], ['계획관리', 40, 100],
    ['농림', 20, 80], ['자연환경보전', 20, 80],
    // 국토계획법 제79조: 세부 용도가 정해지지 않은 도시지역은 보전녹지지역 기준을 따른다
    ['도시지역미지정', 20, 80], ['용도미지정', 20, 80],
  ];
  const limit = LEGAL_LIMITS.find(([k]) => zoningName.replace(/\s/g, '').includes(k));
  if (limit) [, maxBcRat, maxVlRat] = limit;

  // 4. 공시지가 산출 (API 실패 시 하이브리드 강원 18 벤치마크 기반 무중단 산출)
  if (!vworldPriceFetched || rawPricePerSqm <= 0) {
    const baseBenchmark = resolveBenchmarkPrice(benchmark, zoningName, jimok);
    rawPricePerSqm = baseBenchmark;
    priceSource = 'gangwon18_spatial_benchmark_matrix';
  }

  const pricePerSqm = rawPricePerSqm;
  const pricePerPyeong = Math.round((pricePerSqm / 0.3025) / 10000) * 10000;
  const totalOfficialPrice = Math.round(pricePerSqm * areaSqm);
  const totalOfficialPriceText = formatKoreanWon(totalOfficialPrice);

  // 5. 공시지가 변동 추이: 실제 연도별 공시값이 있으면 최근 3개년, 없으면 벤치마크 변동률로 추정
  const toRow = (year: number, price: number, prev: number | undefined, status: string) => ({
    year,
    pricePerSqm: price,
    pricePerPyeong: Math.round((price / 0.3025) / 10000) * 10000,
    changeRatePct: prev ? Math.round(((price - prev) / prev) * 1000) / 10 : 0,
    status,
  });
  let history: ReturnType<typeof toRow>[];
  if (vworldPriceFetched && realHistory.size > 0) {
    if (!realHistory.has(priceYear)) realHistory.set(priceYear, pricePerSqm);
    const years = [...realHistory.keys()].sort((a, b) => a - b);
    history = years.slice(-3).map((y) => toRow(y, realHistory.get(y)!, realHistory.get(y - 1), y === years[years.length - 1] ? '최신공시' : '확정공시'));
  } else {
    const rates = benchmark.yearlyChangeRates;
    const price2025 = Math.round(pricePerSqm / (1 + rates.y2026 / 100));
    const price2024 = Math.round(price2025 / (1 + rates.y2025 / 100));
    history = [
      { ...toRow(2024, price2024, undefined, '추정'), changeRatePct: rates.y2024 },
      { ...toRow(2025, price2025, undefined, '추정'), changeRatePct: rates.y2025 },
      { ...toRow(2026, pricePerSqm, undefined, '추정'), changeRatePct: rates.y2026 },
    ];
  }

  // 6. 군사시설 보호구역 및 규제 판정
  const isMilitaryZone =
    Boolean(matchedMilitarySite) ||
    jimok.includes('군') ||
    jimok.includes('국') ||
    region?.subregion === '북부 접경권 (국방개혁 해체·이전 핵심지)';

  const militaryZoneType = matchedMilitarySite
    ? '군사기지 및 군사시설 이전부지 (기부대양여 대상)'
    : isMilitaryZone
    ? '군사시설보호구역 해당 가능성 있음 (접경권·지목 기준 추정) — 토지이음 토지이용계획확인서로 확인 필요'
    : '군사시설보호구역 여부 미확인 — 토지이음 토지이용계획확인서로 확인 필요';

  // 7. 가격 등급 판정
  let priceLevel = '일반 시가지 토지';
  if (pricePerSqm >= 3000000) {
    priceLevel = '초고가 도심 핵심 상업지';
  } else if (pricePerSqm >= 1800000) {
    priceLevel = '도심 역세권·주요 간선 상업주거지';
  } else if (pricePerSqm >= 800000) {
    priceLevel = '일반 도시지역 주거·택지지구';
  } else if (pricePerSqm >= 300000) {
    priceLevel = '도시 근교 개발가용지·자연녹지';
  } else {
    priceLevel = '산림·농경지·군사보호구역 저밀도 토지';
  }

  return NextResponse.json({
    success: true,
    target: {
      coords: [lng, lat],
      regionId,
      regionName,
      subregion: region?.subregion || benchmark.subregion,
      address,
      pnu,
      jibun,
      jimok,
      areaSqm,
      areaPyeong,
      buildingName: bldNmParam || matchedMilitarySite?.name || '공간정보 분석 필지',
      mainUsage: usageParam || (zoningName.includes('상업') ? '상업업무시설' : '주거 및 근린생활시설'),
    },
    landPrice: {
      standardYear: priceYear,
      pricePerSqm,
      pricePerPyeong,
      totalOfficialPrice,
      totalOfficialPriceText,
      priceLevel,
      history,
    },
    zoning: {
      fetched: zoningFetched,
      shares: zoneShares,
      zoneName: zoningFetched ? zoningName : `${zoningName} (V-World 조회 실패 — 기본값, 확인 필요)`,
      maxBcRat,
      maxVlRat,
      militaryRestricted: isMilitaryZone,
      militaryZoneType,
      regulationSummary: `건폐율 최대 ${maxBcRat}% 이하, 용적률 최대 ${maxVlRat}% 이하 준수`,
    },
    militarySiteInfo: matchedMilitarySite
      ? {
          id: matchedMilitarySite.id,
          name: matchedMilitarySite.name,
          category: (matchedMilitarySite as any).category || 'military_site',
          areaSqm: matchedMilitarySite.areaSqm,
          currentStatus: matchedMilitarySite.currentStatus,
          masterplanConcept: matchedMilitarySite.themeTitle || matchedMilitarySite.devVision || '',
        }
      : null,
    // 부지(근사 경계) 안 필지 실데이터 집계: 필지 수·지목별 면적·Σ공시지가×면적
    siteParcelSummary: siteParcels
      ? {
          parcelCount: siteParcels.parcelCount,
          overlapSqm: siteParcels.overlapSqm,
          avgPricePerSqm: siteParcels.avgPricePerSqm,
          landValueWon: siteParcels.landValueWon,
          jimokSqm: siteParcels.jimokSqm,
          dominantJimok: dominantJimok(siteParcels.jimokSqm),
          truncated: siteParcels.truncated,
        }
      : null,
    sourceMeta: {
      priceSource,
      isRealtimeVworld: vworldPriceFetched,
      timestamp: Date.now(),
    },
  });
}
