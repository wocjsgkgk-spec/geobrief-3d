/** 토지 실거래 비교 사례 선별·통계(순수 함수). 지목·용도지역이 다른 땅을 섞지 않는다. */
export interface LandTrade {
  ymd: string;
  umdNm: string; // '단계동' 또는 '지정면 가곡리'
  jimok: string;
  landUse: string;
  areaSqm: number;
  amountManwon: number;
  pricePerSqm: number;
  share: boolean; // 지분 거래
}

export interface ComparableTrades {
  /** near: 같은 동·리 또는 읍·면, sigungu: 시·군 전체(위치 차이가 커 배율 계산에는 쓰지 않는다) */
  level: 'near' | 'sigungu';
  scope: string;
  count: number;
  q1: number;
  median: number;
  q3: number;
  trades: LandTrade[];
}

const MIN_COUNT = 5;

export function quantile(xs: number[], q: number): number {
  const s = [...xs].sort((a, b) => a - b);
  const p = (s.length - 1) * q, i = Math.floor(p);
  return Math.round(s[i] + ((s[i + 1] ?? s[i]) - s[i]) * (p - i));
}

export function pickComparables(trades: LandTrade[], umd: string, jimok: string, landUse: string): ComparableTrades | null {
  if (!jimok || !landUse) return null;
  // 지분 거래는 면적·금액이 필지 단가를 대표하지 않아 뺀다
  const same = trades.filter((t) => !t.share && t.jimok === jimok && t.landUse === landUse);
  const town = umd.split(' ')[0];
  const steps: [ComparableTrades['level'], string, LandTrade[]][] = [
    ...(umd ? [['near', umd, same.filter((t) => t.umdNm === umd)] as [ComparableTrades['level'], string, LandTrade[]]] : []),
    ...(town && town !== umd ? [['near', town, same.filter((t) => t.umdNm.split(' ')[0] === town)] as [ComparableTrades['level'], string, LandTrade[]]] : []),
    ['sigungu', '시·군 전체', same],
  ];
  const hit = steps.find(([, , ts]) => ts.length >= MIN_COUNT);
  if (!hit) return null;
  const [level, scope, ts] = hit;
  const p = ts.map((t) => t.pricePerSqm);
  return {
    level, scope, count: ts.length, q1: quantile(p, 0.25), median: quantile(p, 0.5), q3: quantile(p, 0.75),
    trades: [...ts].sort((a, b) => b.ymd.localeCompare(a.ymd)).slice(0, 10),
  };
}

export interface AptTrade {
  umdNm: string;
  buildYear: number;
  pricePerSqm: number; // 전용면적 ㎡당 원
}

export interface SalePriceEstimate {
  scope: string;
  count: number;
  /** 공급면적 평당 만원(중앙값). 연면적에 곱하는 분양가라 전용면적 단가를 전용률로 바꾼 값 */
  manwonPerPyeong: number;
}

const NEW_APT_YEARS = 10;
/** 공급면적 중 전용면적 비율 가정(전용 84㎡ ≒ 공급 112㎡) */
export const EXCLUSIVE_RATIO = 0.75;

/** 새로 지어 팔 값의 근거라 준공 10년 이내 거래만 쓴다. 5건 미만이면 추정하지 않는다 */
export function pickSalePrice(trades: AptTrade[], umd: string, thisYear: number): SalePriceEstimate | null {
  const fresh = trades.filter((t) => t.buildYear >= thisYear - NEW_APT_YEARS);
  const town = umd.split(' ')[0];
  const near = town ? fresh.filter((t) => t.umdNm.split(' ')[0] === town) : [];
  const [scope, ts] = near.length >= MIN_COUNT ? [town, near] : ['시·군 전체', fresh];
  if (ts.length < MIN_COUNT) return null;
  const perSqm = quantile(ts.map((t) => t.pricePerSqm), 0.5);
  return { scope, count: ts.length, manwonPerPyeong: Math.round((perSqm * EXCLUSIVE_RATIO) / 0.3025 / 10000) };
}
