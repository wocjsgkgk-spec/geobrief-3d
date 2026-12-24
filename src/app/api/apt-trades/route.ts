import { NextRequest, NextResponse } from 'next/server';
import { pickSalePrice, type AptTrade } from '@/utils/landTradeStats';
import { fetchRtmsMonths, getRtmsKey } from '@/utils/server/rtms';

/**
 * GET /api/apt-trades?lawdCd=51130&umdNm=무실동
 * 국토교통부 아파트 매매 실거래(RTMSDataSvcAptTrade) 최근 12개월에서 신축 거래로 분양가 추정치를 낸다.
 */
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const lawdCd = (searchParams.get('lawdCd') || '').trim();
  if (!/^(51|42)\d{3}$/.test(lawdCd)) {
    return NextResponse.json({ success: false, message: 'lawdCd는 강원 시·군 5자리 코드여야 합니다.' }, { status: 400 });
  }
  if (!getRtmsKey()) return NextResponse.json({ success: false, status: 'no_key' });
  const { status, trades, period } = await fetchRtmsMonths<AptTrade>('RTMSDataSvcAptTrade', lawdCd, 12, (tag) => {
    const area = Number(tag('excluUseAr'));
    const amount = Number(tag('dealAmount').replace(/,/g, ''));
    if (!(area > 0 && amount > 0)) return null;
    return { umdNm: tag('umdNm'), buildYear: Number(tag('buildYear')) || 0, pricePerSqm: (amount * 10000) / area };
  });
  if (status === 'not_registered' || status === 'error') return NextResponse.json({ success: false, status }, { status: status === 'error' ? 502 : 200 });
  return NextResponse.json({
    success: true,
    status,
    source: '국토교통부 아파트 매매 실거래가 (data.go.kr)',
    period,
    totalCount: trades.length,
    salePrice: pickSalePrice(trades, (searchParams.get('umdNm') || '').trim(), new Date().getFullYear()),
  });
}
