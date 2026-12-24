import { NextRequest, NextResponse } from 'next/server';
import { pickComparables, type LandTrade } from '@/utils/landTradeStats';
import { fetchRtmsMonths, getRtmsKey } from '@/utils/server/rtms';

/**
 * GET /api/land-trades?lawdCd=51130&umdNm=지정면 가곡리&jimok=대&landUse=계획관리지역&months=24
 * 국토교통부 토지 매매 신고자료(RTMSDataSvcLandTrade) — 최근 N개월 실거래를 모아 같은 지목·용도지역의 비교 사례 통계를 낸다.
 * data.go.kr에서 이 서비스 활용신청이 안 된 키면 status 'not_registered'로 알린다(가짜 시세를 만들지 않음).
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const lawdCd = (searchParams.get('lawdCd') || '').trim();
  const umdNm = (searchParams.get('umdNm') || '').trim();
  const jimok = (searchParams.get('jimok') || '').trim();
  const landUse = (searchParams.get('landUse') || '').trim();
  const months = Math.min(Math.max(Number(searchParams.get('months')) || 12, 1), 24);
  if (!/^(51|42)\d{3}$/.test(lawdCd)) {
    return NextResponse.json({ success: false, message: 'lawdCd는 강원 시·군 5자리 코드여야 합니다.' }, { status: 400 });
  }
  if (!getRtmsKey()) {
    return NextResponse.json({ success: false, status: 'no_key', message: 'DATA_GO_KR_API_KEY가 없습니다.' });
  }

  const { status, trades, period } = await fetchRtmsMonths<LandTrade>('RTMSDataSvcLandTrade', lawdCd, months, (tag) => {
    const area = Number(tag('dealArea').replace(/,/g, ''));
    const amount = Number(tag('dealAmount').replace(/,/g, ''));
    if (!(area > 0 && amount > 0)) return null;
    return {
      ymd: `${tag('dealYear')}-${tag('dealMonth').padStart(2, '0')}-${tag('dealDay').padStart(2, '0')}`,
      umdNm: tag('umdNm'),
      jimok: tag('jimok'),
      landUse: tag('landUse'),
      areaSqm: area,
      amountManwon: amount,
      pricePerSqm: Math.round((amount * 10000) / area),
      share: tag('shareDealingType') === '지분',
    };
  });

  if (status === 'not_registered') {
    return NextResponse.json({
      success: false,
      status: 'not_registered',
      message: '실거래가 미연결 — data.go.kr에서 "국토교통부_토지 매매 신고 자료" 활용신청이 필요합니다.',
    });
  }

  if (status === 'error') {
    return NextResponse.json({ success: false, status: 'error', message: '실거래가 조회에 실패했습니다. 잠시 후 다시 시도해 주세요.' }, { status: 502 });
  }

  return NextResponse.json({
    success: true,
    status,
    source: '국토교통부 토지 매매 신고자료 (data.go.kr)',
    period,
    totalCount: trades.length,
    comparable: pickComparables(trades, umdNm, jimok, landUse),
  });
}
