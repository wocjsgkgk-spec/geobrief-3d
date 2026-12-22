import { NextRequest, NextResponse } from 'next/server';

/**
 * GET /api/land-trades?lawdCd=51130&umdNm=무실동&months=12
 * 국토교통부 토지 매매 신고자료(RTMSDataSvcLandTrade) — 최근 N개월 실거래를 모아 ㎡당 가격 통계를 낸다.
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

export interface LandTrade {
  ymd: string;
  umdNm: string;
  jimok: string;
  landUse: string;
  areaSqm: number;
  amountManwon: number;
  pricePerSqm: number;
}

function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return Math.round(s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2);
}

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const lawdCd = (searchParams.get('lawdCd') || '').trim();
  const umdNm = (searchParams.get('umdNm') || '').trim();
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
    try {
      const url = `${ENDPOINT}?serviceKey=${encodeURIComponent(key)}&LAWD_CD=${lawdCd}&DEAL_YMD=${ymd}&pageNo=1&numOfRows=1000`;
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      const xml = await res.text();
      if (/SERVICE_KEY_IS_NOT_REGISTERED|SERVICE ACCESS DENIED/i.test(xml)) { notRegistered = true; return; }
      if (!res.ok || !/<items>/.test(xml)) { failedMonths++; return; }
      for (const item of xml.split('<item>').slice(1)) {
        if (tag(item, 'cdealType')) continue; // 해제된 거래 제외
        const area = Number(tag(item, 'dealArea').replace(/,/g, ''));
        const amount = Number(tag(item, 'dealAmount').replace(/,/g, ''));
        if (!(area > 0 && amount > 0)) continue;
        trades.push({
          ymd: `${tag(item, 'dealYear')}-${tag(item, 'dealMonth').padStart(2, '0')}-${tag(item, 'dealDay').padStart(2, '0')}`,
          umdNm: tag(item, 'umdNm'),
          jimok: tag(item, 'jimok'),
          landUse: tag(item, 'landUse'),
          areaSqm: area,
          amountManwon: amount,
          pricePerSqm: Math.round((amount * 10000) / area),
        });
      }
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

  // 같은 읍·면·동 거래가 없으면 시·군 전체로 넓힌다(scope에 표시)
  const sameUmd = umdNm ? trades.filter((t) => t.umdNm === umdNm) : [];
  const local = sameUmd.length ? sameUmd : trades;
  const byJimok: Record<string, { count: number; medianPerSqm: number | null }> = {};
  for (const j of [...new Set(local.map((t) => t.jimok))]) {
    const xs = local.filter((t) => t.jimok === j).map((t) => t.pricePerSqm);
    byJimok[j] = { count: xs.length, medianPerSqm: median(xs) };
  }

  return NextResponse.json({
    success: true,
    status: failedMonths ? 'partial' : 'connected',
    source: '국토교통부 토지 매매 신고자료 (data.go.kr)',
    period: { from: ymds[ymds.length - 1], to: ymds[0], months, failedMonths },
    scope: sameUmd.length ? umdNm : '시·군 전체',
    stats: {
      count: local.length,
      medianPerSqm: median(local.map((t) => t.pricePerSqm)),
      sigunguCount: trades.length,
      sigunguMedianPerSqm: median(trades.map((t) => t.pricePerSqm)),
      byJimok,
    },
    recent: [...local].sort((a, b) => b.ymd.localeCompare(a.ymd)).slice(0, 20),
  });
}
