/**
 * 유휴지·필지 다관점 판단 — 관점마다 근거 수치와 출처를 붙인 규칙 기반 참고 의견을 낸다.
 * 데이터가 없는 관점은 '판단 불가'로 두고 값을 지어내지 않는다. 감정평가·관계기관 협의를 대신하지 않는다.
 */
export type Stance = 'positive' | 'caution' | 'negative' | 'unknown';

export interface SiteOpinion {
  perspective: string;
  stance: Stance;
  headline: string;
  evidence: string[];
  source: string;
}

export interface SiteOpinionInput {
  officialPricePerSqm: number | null;
  officialPriceRealtime: boolean;
  priceHistory: { year: number; pricePerSqm: number; status?: string }[];
  trade: { status: string; medianPerSqm: number | null; count: number; scope: string; period?: { from: string; to: string } } | null;
  assumedRealizationMultiplier: number;
  bcRatio: number | null;
  compensationTotalText: string | null;
  zoneName: string | null;
  maxVlRat: number | null;
  slopeDeg: number | null;
  elevationM: number | null;
  nearestIcKm: number | null;
  nearestIcName: string | null;
  nearestRailKm: number | null;
  nearestRailName: string | null;
  isMilitarySite: boolean;
}

const won = (n: number) => `${Math.round(n).toLocaleString()}원/㎡`;

export function buildSiteOpinions(i: SiteOpinionInput): { opinions: SiteOpinion[]; summary: string } {
  const ops: SiteOpinion[] = [];

  // 1. 시세 — 실거래 중앙값과 공시지가 비교
  if (i.trade && i.trade.status !== 'not_registered' && i.trade.medianPerSqm && i.officialPricePerSqm) {
    const ratio = i.trade.medianPerSqm / i.officialPricePerSqm;
    const gap = Math.abs(ratio - i.assumedRealizationMultiplier) / i.assumedRealizationMultiplier;
    ops.push({
      perspective: '시세',
      stance: gap > 0.3 ? 'caution' : 'positive',
      headline: gap > 0.3
        ? `실거래 시세가 공시지가의 ${ratio.toFixed(2)}배로, 보상 추정에 쓴 배율(${i.assumedRealizationMultiplier}배)과 ${Math.round(gap * 100)}% 차이 — 배율 재검토 필요`
        : `실거래 시세가 공시지가의 ${ratio.toFixed(2)}배로, 보상 추정 배율(${i.assumedRealizationMultiplier}배)과 부합`,
      evidence: [
        `실거래 ㎡당 중앙값 ${won(i.trade.medianPerSqm)} (${i.trade.scope}, ${i.trade.count}건${i.trade.period ? `, ${i.trade.period.from}~${i.trade.period.to}` : ''})`,
        `개별공시지가 ${won(i.officialPricePerSqm)}`,
        '지목·면적·도로조건이 다른 거래가 섞인 중앙값이라 개별 필지 시세와 다를 수 있음',
      ],
      source: '국토교통부 토지 매매 신고자료 · V-World 개별공시지가',
    });
  } else {
    ops.push({
      perspective: '시세',
      stance: 'unknown',
      headline: i.trade?.status === 'not_registered'
        ? '실거래가 미연결 — data.go.kr "국토교통부_토지 매매 신고 자료" 활용신청 후 판단 가능'
        : !i.trade ? '실거래가 조회 중'
        : i.trade.status === 'error' ? '실거래가 조회 실패 — 잠시 후 다시 확인'
        : i.trade.count === 0 ? '최근 실거래가 없어 시세 판단 불가' : '실거래·공시지가가 없어 시세 판단 불가',
      evidence: [`현재 보상 추정은 공시지가 × 가정 배율 ${i.assumedRealizationMultiplier}배로 계산됨(실거래 미반영)`],
      source: '국토교통부 토지 매매 신고자료',
    });
  }

  // 2. 보상·사업성
  if (i.bcRatio != null && i.officialPricePerSqm) {
    ops.push({
      perspective: '보상·사업성',
      stance: i.bcRatio >= 1.2 ? 'positive' : i.bcRatio >= 1.0 ? 'caution' : 'negative',
      headline: i.bcRatio >= 1.2 ? `B/C ${i.bcRatio} — 사업성 양호` : i.bcRatio >= 1.0 ? `B/C ${i.bcRatio} — 손익분기 근접, 조건부` : `B/C ${i.bcRatio} — 현 가정으로는 사업성 부족`,
      evidence: [
        ...(i.compensationTotalText ? [`추정 보상금 ${i.compensationTotalText} (토지보상법 제70조 기준 추정)`] : []),
        i.officialPriceRealtime ? '공시지가는 V-World 실시간값' : '공시지가 조회 실패 — 추정 단가 사용',
        '분양가·공사비 등 가정값에 민감하므로 감정평가·타당성조사로 확인 필요',
      ],
      source: '보상 엔진(추정) · V-World 개별공시지가',
    });
  } else {
    ops.push({ perspective: '보상·사업성', stance: 'unknown', headline: '공시지가가 없어 보상·사업성 판단 불가', evidence: [], source: '-' });
  }

  // 3. 용도·규제
  if (i.zoneName) {
    const z = i.zoneName;
    const stance: Stance = /상업|준주거|일반주거|공업/.test(z) ? 'positive' : /녹지|관리|농림|자연환경/.test(z) ? 'caution' : 'caution';
    ops.push({
      perspective: '용도·규제',
      stance,
      headline: stance === 'positive' ? `${z} — 현 용도로 개발 가능` : `${z} — 개발 규모를 키우려면 도시관리계획 변경(용도 상향) 협의 필요`,
      evidence: [i.maxVlRat ? `법정 용적률 상한 ${i.maxVlRat}%` : '용적률 상한 미확인'],
      source: 'V-World 용도지역(LT_C_UQ111)',
    });
  } else {
    ops.push({ perspective: '용도·규제', stance: 'unknown', headline: '용도지역 조회 실패 — 판단 불가', evidence: [], source: '-' });
  }

  // 4. 지형
  if (i.slopeDeg != null) {
    const s = i.slopeDeg;
    ops.push({
      perspective: '지형',
      stance: s < 10 ? 'positive' : s <= 15 ? 'caution' : 'negative',
      headline: s < 10 ? `평균 경사 ${s}° — 토공 부담 적음` : s <= 15 ? `평균 경사 ${s}° — 절·성토 필요` : `평균 경사 ${s}° — 산지관리법 15° 기준 초과 가능, 전용 제한 검토`,
      evidence: [i.elevationM != null ? `표고 ${i.elevationM}m` : '표고 미확인', 'DEM 약 30m 격자 기준이라 필지 내부 미세 지형은 현장 측량으로 확인'],
      source: 'Terrarium DEM',
    });
  } else {
    ops.push({ perspective: '지형', stance: 'unknown', headline: '경사 미확인 — DEM 조회 실패', evidence: [], source: '-' });
  }

  // 5. 교통 접근성
  if (i.nearestIcKm != null) {
    const k = i.nearestIcKm;
    ops.push({
      perspective: '교통 접근성',
      stance: k <= 5 ? 'positive' : k <= 15 ? 'caution' : 'negative',
      headline: k <= 5 ? `고속도로 IC 근접 (${i.nearestIcName} ${k}km)` : k <= 15 ? `고속도로 IC 중거리 (${i.nearestIcName} ${k}km)` : `고속도로 IC 원거리 (${i.nearestIcName} ${k}km) — 물류·산업용 불리`,
      evidence: [
        i.nearestRailKm != null ? `가장 가까운 철도역 ${i.nearestRailName} ${i.nearestRailKm}km` : '철도역 거리 미확인',
        '직선거리 기준(실제 도로 거리는 더 김)',
      ],
      source: 'OpenStreetMap 좌표(2026-12-22 확인)',
    });
  }

  // 6. 법적 확인사항 — 데이터로 판정하지 않고 확인 절차를 안내
  ops.push({
    perspective: '법적 확인사항',
    stance: 'caution',
    headline: i.isMilitarySite
      ? '군 이전부지 — 기부대양여 협의와 군사시설보호구역 해제 여부 확인 필요'
      : '군사시설보호구역·개발제한 등 행위제한은 데이터로 판정하지 않음',
    evidence: ['토지이음(eum.go.kr) 토지이용계획확인서로 지역·지구 지정 여부 확인'],
    source: '안내',
  });

  // 7. 공시지가 추세
  const h = i.priceHistory.filter((r) => r.pricePerSqm > 0).sort((a, b) => a.year - b.year);
  if (h.length >= 2 && h.every((r) => r.status !== '추정')) {
    const first = h[0], last = h[h.length - 1];
    const cagr = (Math.pow(last.pricePerSqm / first.pricePerSqm, 1 / (last.year - first.year)) - 1) * 100;
    ops.push({
      perspective: '가격 추세',
      stance: cagr >= 1 ? 'positive' : cagr >= -1 ? 'caution' : 'negative',
      headline: `공시지가 연평균 ${cagr >= 0 ? '+' : ''}${cagr.toFixed(1)}% (${first.year}→${last.year})`,
      evidence: h.map((r) => `${r.year}년 ${won(r.pricePerSqm)}`),
      source: 'V-World 개별공시지가 연도별 이력',
    });
  } else {
    ops.push({ perspective: '가격 추세', stance: 'unknown', headline: '확정 공시지가 이력이 부족해 추세 판단 불가', evidence: [], source: '-' });
  }

  const known = ops.filter((o) => o.stance !== 'unknown' && o.perspective !== '법적 확인사항');
  const pos = known.filter((o) => o.stance === 'positive').length;
  const neg = known.filter((o) => o.stance === 'negative').length;
  const unknownCount = ops.filter((o) => o.stance === 'unknown').length;
  const summary =
    unknownCount >= known.length
      ? '판단 근거 데이터가 부족합니다'
      : neg >= 2
      ? `부정 요인 ${neg}개 — 현 조건에서는 추진 재검토 권고`
      : neg === 1
      ? `긍정 ${pos} · 부정 1 — 부정 요인 해소 조건부 검토`
      : pos >= Math.ceil(known.length / 2)
      ? `긍정 ${pos}/${known.length} — 추진 검토 가능(법적 확인 선행)`
      : `주의 요인 다수 — 보완 조사 후 판단`;
  return { opinions: ops, summary: unknownCount ? `${summary} · 판단 불가 ${unknownCount}개 관점` : summary };
}
