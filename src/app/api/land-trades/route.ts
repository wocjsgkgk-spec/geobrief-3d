import { NextRequest, NextResponse } from 'next/server';
import { pickComparables, type LandTrade } from '@/utils/landTradeStats';

/**
 * GET /api/land-trades?lawdCd=51130&umdNm=지정면 가곡리&jimok=대&landUse=계획관리지역&months=24
 * 국토교통부 토지 매매 신고자료(RTMSDataSvcLandTrade) — 최근 N개월 실거래를 모아 같은 지목·용도지역의 비교 사례 통계를 낸다.
 * data.go.kr에서 이 서비스 활용신청이 안 된 키면 status 'not_registered'로 알린다(가짜 시세를 만들지 않음).
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const ENDPOINT = 'https://apis.data.go.kr/1613000/RTMSDataSvcLandTrade/getRTMSDataSvcLandTrade';

function getKey(): string {
  let k = (process.env.DATA_GO_KR_LAND_TRADE_KEY || process.env.DATA_GO_KR_API_KEY || '').trim().replace(/^"|"$/g, '');
  if (/%[0-9A-F]{2}/i.test(k)) {
    try { k = decodeURIComponent(k); } catch { /* 그대로 사용 */ }
  }
  return k;
}

const tag = (xml: string, name: string) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]?.trim() ?? '';

// 달별 거래는 시·군 단위로 같으므로 서버 인스턴스 안에서 재사용한다
// shortcut: 인스턴스 메모리 캐시, 호출량이 늘면 Vercel Runtime Cache로 교체
const monthCache = new Map<string, { at: number; trades: LandTrade[] }>();
const CACHE_MS = 6 * 3600_000;

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const lawdCd = (searchParams.get('lawdCd') || '').trim();
  const umdNm = (searchParams.get('umdNm') || '').trim();
  const jimok = (searchParams.get('jimok') || '').trim();
  const landUse = (searchParams.get('landUse') || '').trim();
  const months = Math.min(Math.max(Number(searchParams.get('months')) || 12, 1), 24);
  if (!/^\d{5}$/.test(lawdCd)) {
    return NextResponse.json({ success: false, message: 'lawdCd는 5자리 시·군·구 코드여야 합니다.' }, { status: 400 });
  }
  const key = getKey();
  if (!key) {
    return NextResponse.json({ success: false, status: 'no_key', message: 'DATA_GO_KR_API_KEY가 없습니다.' });
  }

  // 신고 지연(계약 후 30일)을 감안해 지난달부터 거슬러 올라간다
  const now = new Date();
  const ymds = Array.from({ length: months }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 1 - i, 1);
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
  });

  let notRegistered = false;
  let failedMonths = 0;
  const trades: LandTrade[] = [];
  const fetchMonth = async (ymd: string) => {
    const cached = monthCache.get(`${lawdCd}-${ymd}`);
    if (cached && Date.now() - cached.at < CACHE_MS) { trades.push(...cached.trades); return; }
    try {
      const url = `${ENDPOINT}?serviceKey=${encodeURIComponent(key)}&LAWD_CD=${lawdCd}&DEAL_YMD=${ymd}&pageNo=1&numOfRows=1000`;
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      const xml = await res.text();
      if (/SERVICE_KEY_IS_NOT_REGISTERED|SERVICE ACCESS DENIED/i.test(xml)) { notRegistered = true; return; }
      if (!res.ok || !/<items\s*\/?>/.test(xml)) { failedMonths++; return; }
      const month: LandTrade[] = [];
      for (const item of xml.split('<item>').slice(1)) {
        if (tag(item, 'cdealType')) continue; // 해제된 거래 제외
        const area = Number(tag(item, 'dealArea').replace(/,/g, ''));
        const amount = Number(tag(item, 'dealAmount').replace(/,/g, ''));
        if (!(area > 0 && amount > 0)) continue;
        month.push({
          ymd: `${tag(item, 'dealYear')}-${tag(item, 'dealMonth').padStart(2, '0')}-${tag(item, 'dealDay').padStart(2, '0')}`,
          umdNm: tag(item, 'umdNm'),
          jimok: tag(item, 'jimok'),
          landUse: tag(item, 'landUse'),
          areaSqm: area,
          amountManwon: amount,
          pricePerSqm: Math.round((amount * 10000) / area),
          share: tag(item, 'shareDealingType') === '지분',
        });
      }
      if (monthCache.size > 600) monthCache.clear();
      monthCache.set(`${lawdCd}-${ymd}`, { at: Date.now(), trades: month });
      trades.push(...month);
    } catch {
      failedMonths++;
    }
  };
  // data.go.kr 초당 요청 제한(429) 때문에 3개월씩 나눠 받는다. 첫 달이 두 번 실패하거나 미등록 키면 멈춘다
  await fetchMonth(ymds[0]);
  if (failedMonths) {
    failedMonths = 0;
    await new Promise((r) => setTimeout(r, 1100));
    await fetchMonth(ymds[0]);
  }
  const probeFailed = failedMonths > 0;
  for (let i = 1; i < ymds.length && !notRegistered && !probeFailed; i += 3) {
    await Promise.all(ymds.slice(i, i + 3).map(fetchMonth));
  }

  if (notRegistered && !trades.length) {
    return NextResponse.json({
      success: false,
      status: 'not_registered',
      message: '실거래가 미연결 — data.go.kr에서 "국토교통부_토지 매매 신고 자료" 활용신청이 필요합니다.',
    });
  }

  if (probeFailed) {
    return NextResponse.json({ success: false, status: 'error', message: '실거래가 조회에 실패했습니다. 잠시 후 다시 시도해 주세요.' }, { status: 502 });
  }

  return NextResponse.json({
    success: true,
    status: failedMonths ? 'partial' : 'connected',
    source: '국토교통부 토지 매매 신고자료 (data.go.kr)',
    period: { from: ymds[ymds.length - 1], to: ymds[0], months, failedMonths },
    totalCount: trades.length,
    comparable: pickComparables(trades, umdNm, jimok, landUse),
  });
}
