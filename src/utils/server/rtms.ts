/** 국토교통부 실거래가(data.go.kr RTMSDataSvc*) 월별 조회 공용 함수. 서비스마다 활용신청이 따로 필요하다. */
export function getRtmsKey(): string {
  let k = (process.env.DATA_GO_KR_LAND_TRADE_KEY || process.env.DATA_GO_KR_API_KEY || '').trim().replace(/^"|"$/g, '');
  if (/%[0-9A-F]{2}/i.test(k)) {
    try { k = decodeURIComponent(k); } catch { /* 그대로 사용 */ }
  }
  return k;
}

type Tag = (name: string) => string;

// 달별 거래는 시·군 단위로 같으므로 서버 인스턴스 안에서 재사용한다
// shortcut: 인스턴스 메모리 캐시, 호출량이 늘면 Vercel Runtime Cache로 교체
const monthCache = new Map<string, { at: number; trades: unknown[] }>();
const CACHE_MS = 6 * 3600_000;

export interface RtmsResult<T> {
  status: 'connected' | 'partial' | 'not_registered' | 'error';
  trades: T[];
  period: { from: string; to: string; months: number; failedMonths: number };
}

export async function fetchRtmsMonths<T>(service: string, lawdCd: string, months: number, parse: (tag: Tag) => T | null): Promise<RtmsResult<T>> {
  const key = getRtmsKey();
  // 신고 지연(계약 후 30일)을 감안해 지난달부터 거슬러 올라간다
  const now = new Date();
  const ymds = Array.from({ length: months }, (_, i) => {
    const d = new Date(now.getFullYear(), now.getMonth() - 1 - i, 1);
    return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}`;
  });

  let notRegistered = false;
  let failed: string[] = [];
  const trades: T[] = [];
  const fetchMonth = async (ymd: string) => {
    const cacheKey = `${service}-${lawdCd}-${ymd}`;
    const cached = monthCache.get(cacheKey);
    if (cached && Date.now() - cached.at < CACHE_MS) { trades.push(...(cached.trades as T[])); return; }
    try {
      const url = `https://apis.data.go.kr/1613000/${service}/get${service}?serviceKey=${encodeURIComponent(key)}&LAWD_CD=${lawdCd}&DEAL_YMD=${ymd}&pageNo=1&numOfRows=1000`;
      const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
      const xml = await res.text();
      if (/SERVICE_KEY_IS_NOT_REGISTERED|SERVICE ACCESS DENIED/i.test(xml)) { notRegistered = true; return; }
      if (!res.ok || !/<items\s*\/?>/.test(xml)) { failed.push(ymd); return; }
      const month: T[] = [];
      for (const item of xml.split('<item>').slice(1)) {
        const tag: Tag = (name) => item.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1]?.trim() ?? '';
        if (tag('cdealType')) continue; // 해제된 거래 제외
        const t = parse(tag);
        if (t) month.push(t);
      }
      if (monthCache.size > 600) monthCache.clear();
      monthCache.set(cacheKey, { at: Date.now(), trades: month });
      trades.push(...month);
    } catch {
      failed.push(ymd);
    }
  };
  // data.go.kr 초당 요청 제한(429) 때문에 3개월씩 나눠 받고, 실패한 달은 제한이 풀린 뒤 1.1초 간격으로 한 번만 다시 받는다
  const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const run = async (list: string[], gapMs = 0) => {
    for (let i = 0; i < list.length && !notRegistered; i += 3) {
      if (i && gapMs) await wait(gapMs);
      await Promise.all(list.slice(i, i + 3).map(fetchMonth));
    }
  };
  const retryFailed = async () => {
    if (!failed.length || notRegistered) return;
    const again = failed;
    failed = [];
    await wait(2500);
    await run(again, 1100);
  };
  // 첫 달이 두 번 실패하거나 미등록 키면 멈춘다
  await run(ymds.slice(0, 1));
  await retryFailed();
  const probeFailed = failed.length > 0;
  if (!probeFailed) {
    await run(ymds.slice(1));
    await retryFailed();
  }
  const failedMonths = failed.length;
  return {
    status: notRegistered && !trades.length ? 'not_registered' : probeFailed ? 'error' : failedMonths ? 'partial' : 'connected',
    trades,
    period: { from: ymds[ymds.length - 1], to: ymds[0], months, failedMonths },
  };
}
