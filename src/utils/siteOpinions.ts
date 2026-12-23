/**
 * 유휴지·필지 다관점 판단 — 관점마다 근거 수치와 출처를 붙인 규칙 기반 참고 의견을 낸다.
 * 데이터가 없는 관점은 '판단 불가'로 두고 값을 지어내지 않는다. 감정평가·관계기관 협의를 대신하지 않는다.
 */
import type { ComparableTrades } from './landTradeStats';
import type { Surrounding } from './siteSurroundings';
import { classifyLandUse, type LandUseInfo, type ZoneFinding } from './landUseZones.ts';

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
  priceHistory: { year: number; pricePerSqm: number; status?: string }[];
  trade: { status: string; comparable: ComparableTrades | null; period?: { from: string; to: string } } | null;
  jimok: string | null;
  areaSqm: number | null;
  assumedRealizationMultiplier: number;
  /** 현행 용도지역 상한과 목표 용적률 중 낮은 쪽으로 계산한 B/C */
  bcRatio: number | null;
  /** 토지비를 공시지가 배율 대신 실거래 중앙값으로 넣은 B/C */
  bcMarketLand: number | null;
  /** 분양가가 어디서 나온 값인지 */
  salePriceNote: string;
  /** 분양가를 바꿔 본 B/C(현행 용적률) */
  bcLow: number | null;
  bcHigh: number | null;
  /** 목표 용적률(용도 상향 전제) B/C */
  bcUpzoned: number | null;
  compensationTotalText: string | null;
  zoneName: string | null;
  /** 부지 안 용도지역별 면적 비율(%). 필지 하나면 null */
  zoneShares: { name: string; pct: number }[] | null;
  maxVlRat: number | null;
  slopeDeg: number | null;
  elevationM: number | null;
  nearestIcKm: number | null;
  nearestIcName: string | null;
  nearestRailKm: number | null;
  nearestRailName: string | null;
  isMilitarySite: boolean;
  surroundings: Surrounding[] | null;
  surroundingsAsOf: string | null;
  compensationWon: number | null;
  landUse: LandUseInfo | null;
}

/** 활용 방안·이해관계자별 의견: 유리한 점과 불리한 점을 함께 적는다 */
export interface SiteView {
  title: string;
  stance: Stance;
  pros: string[];
  cons: string[];
}

/** 인근 실거래 중앙값 ÷ 공시지가. 부지 평균 공시지가(군부지)나 시·군 전체 거래로는 계산하지 않는다. */
export function tradeRatio(i: Pick<SiteOpinionInput, 'trade' | 'officialPricePerSqm' | 'isMilitarySite'>): number | null {
  const c = i.trade?.comparable;
  return c?.level === 'near' && i.officialPricePerSqm && !i.isMilitarySite ? c.median / i.officialPricePerSqm : null;
}

/** 아파트를 지을 수 없는 용도지역(국토계획법 시행령 별표): 분양 수입을 가정한 B/C가 성립하지 않는다 */
const noApartment = (z: string) => /제1종전용주거|제1종일반주거|녹지|관리|농림|자연환경|미지정|전용공업|일반공업|유통상업/.test(z);

const won = (n: number) => `${Math.round(n).toLocaleString()}원/㎡`;

export function buildSiteOpinions(i: SiteOpinionInput): { opinions: SiteOpinion[]; summary: string; uses: SiteView[]; stakeholders: SiteView[] } {
  const ops: SiteOpinion[] = [];

  // 1. 시세 — 같은 지목·용도지역의 실거래와 공시지가 비교
  const c = i.trade?.comparable;
  if (c) {
    const range = `㎡당 ${c.q1.toLocaleString()}~${c.q3.toLocaleString()}원, 중앙값 ${won(c.median)} (${c.scope} ${i.jimok}·${i.zoneName} ${c.count}건)`;
    const ratio = tradeRatio(i);
    const gap = ratio ? Math.abs(ratio - i.assumedRealizationMultiplier) / i.assumedRealizationMultiplier : null;
    ops.push({
      perspective: '시세',
      stance: gap != null && gap <= 0.3 ? 'positive' : 'caution',
      headline: ratio == null
        ? `비교 거래 중앙값 ${won(c.median)} — 이 땅의 시세로 바로 쓰기는 어려움`
        : gap! > 0.3
        ? `인근 실거래가 공시지가의 ${ratio.toFixed(2)}배 — 시세 추정에 쓴 배율(${i.assumedRealizationMultiplier}배)과 차이가 큼`
        : `인근 실거래가 공시지가의 ${ratio.toFixed(2)}배 — 시세 추정 배율(${i.assumedRealizationMultiplier}배)과 비슷`,
      evidence: [
        range,
        ...(i.officialPricePerSqm ? [`개별공시지가 ${won(i.officialPricePerSqm)}`] : []),
        ...(c.level === 'sigungu' ? ['인근 거래가 5건 미만이라 시·군 전체로 넓힘 — 위치 차이가 커서 배율은 계산하지 않음'] : []),
        '지분 거래·해제 거래 제외. 도로 조건·모양 차이는 반영되지 않음',
      ],
      source: `국토교통부 토지 매매 신고자료${i.trade?.period ? ` ${i.trade.period.from}~${i.trade.period.to}` : ''}`,
    });
  } else {
    ops.push({
      perspective: '시세',
      stance: 'unknown',
      headline: !i.trade ? '실거래가 조회 중'
        : i.trade.status === 'not_registered' ? '실거래가 미연결 — data.go.kr 활용신청 확인 필요'
        : i.trade.status === 'error' ? '실거래가 조회 실패 — 잠시 후 다시 확인'
        : !i.zoneName || !i.jimok ? '용도지역·지목을 몰라 비교할 거래를 고를 수 없음'
        : `같은 조건(${i.jimok}·${i.zoneName})의 최근 거래가 5건 미만이라 판단 불가`,
      evidence: [`시세 추정은 공시지가 × 가정 배율 ${i.assumedRealizationMultiplier}배로 계산됨(실거래 미반영)`],
      source: '국토교통부 토지 매매 신고자료',
    });
  }

  // 가장 넓은 용도가 60%도 안 되면 그 용도 하나로 부지 전체를 긍정하지 않는다
  const mixed = (i.zoneShares?.[0]?.pct ?? 100) < 60;

  // 2. 보상·사업성
  if (i.bcRatio != null && i.officialPricePerSqm) {
    const blocked = i.zoneName ? noApartment(i.zoneName) : false;
    ops.push({
      perspective: '보상·사업성',
      stance: !i.zoneName ? 'unknown' : blocked ? 'caution' : (i.bcLow ?? i.bcRatio) >= 1 && !mixed ? 'positive' : Math.max(i.bcRatio, i.bcHigh ?? 0) >= 1 ? 'caution' : 'negative',
      headline: !i.zoneName ? '용도지역을 몰라 사업성 판단 불가'
        : blocked ? `${i.zoneName}에는 아파트를 지을 수 없음 — 분양 사업은 용도지역 변경이 전제`
        : (i.bcLow ?? i.bcRatio) >= 1 ? `B/C ${i.bcRatio} — 분양가가 15% 낮아도 1 이상`
        : i.bcRatio >= 1 ? `B/C ${i.bcRatio} — 분양가가 15% 낮으면 ${i.bcLow}로 손실`
        : (i.bcHigh ?? 0) >= 1 ? `B/C ${i.bcRatio} — 분양가가 10% 높아야 ${i.bcHigh}로 손익분기를 넘음`
        : `B/C ${i.bcRatio} — 분양가가 10% 높아도 1 미만`,
      evidence: [
        ...(i.compensationTotalText ? [`추정 보상금 ${i.compensationTotalText} (토지보상법 제70조 기준 추정)`] : []),
        ...(i.zoneName && !blocked && i.bcLow != null ? [`분양가 -15% / 기준 / +10%: B/C ${i.bcLow} / ${i.bcRatio} / ${i.bcHigh}`] : []),
        ...(i.bcMarketLand != null && !blocked ? [`토지비를 비교 실거래 중앙값으로 바꾸면 B/C ${i.bcMarketLand}`] : []),
        ...(i.bcUpzoned != null && (blocked || i.bcUpzoned !== i.bcRatio) ? [`용도 상향이 된다고 가정하면 B/C ${i.bcUpzoned} (기부채납·협의 기간 미반영)`] : []),
        ...(mixed && i.zoneName ? [`부지 전체를 ${i.zoneName}으로 보고 계산한 값 — 다른 용도가 섞여 실제와 다를 수 있음`] : []),
        `${i.salePriceNote} — 감정평가·타당성조사로 확인 필요`,
      ],
      source: '보상 엔진(추정) · V-World 개별공시지가',
    });
  } else {
    ops.push({ perspective: '보상·사업성', stance: 'unknown', headline: '실제 공시지가가 없어 보상·사업성 판단 불가', evidence: [], source: '-' });
  }

  // 3. 용도·규제
  if (i.zoneName) {
    const z = i.zoneName;
    const stance: Stance = mixed ? 'caution' : /상업|주거|공업/.test(z) ? 'positive' : /보전|농림|생산/.test(z) ? 'negative' : 'caution';
    ops.push({
      perspective: '용도·규제',
      stance,
      headline: /미지정/.test(z) ? '세부 용도지역 미지정 — 정해지기 전에는 보전녹지지역 기준 적용(국토계획법 제79조)' : mixed ? `용도가 섞인 부지 (${i.zoneShares!.slice(0, 2).map((s) => `${s.name} ${s.pct}%`).join(', ')}) — 구역별로 나눠 검토 필요` : stance === 'positive' ? `${z} — 현 용도로 개발 가능` : stance === 'negative' ? `${z} — 보전·농림 목적이라 개발이 크게 제한됨` : `${z} — 개발 규모를 키우려면 도시관리계획 변경(용도 상향) 협의 필요`,
      evidence: [...(i.zoneShares && i.zoneShares.length > 1 ? [`부지 구성: ${i.zoneShares.map((s) => `${s.name} ${s.pct}%`).join(', ')} — 가장 넓은 용도로 판단`] : []), i.maxVlRat ? `법정 용적률 상한 ${i.maxVlRat}%` : '용적률 상한 미확인'],
      source: 'V-World 용도지역',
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

  // 생활 환경
  const near = (k: Surrounding['kind']) => i.surroundings?.find((s) => s.kind === k);
  const daily = (['school', 'hospital', 'market', 'bus'] as const).map(near).filter((s): s is Surrounding => !!s);
  if (daily.length) {
    const close = daily.filter((s) => s.km <= (s.kind === 'bus' ? 3 : 1.5)).length;
    ops.push({
      perspective: '주변 환경',
      stance: close >= 3 ? 'positive' : close >= 1 ? 'caution' : 'negative',
      headline: close >= 3 ? '학교·병원·마트 등 생활시설이 가까움' : close >= 1 ? '생활시설이 일부만 가까움' : '생활시설이 멀어 정주 여건이 약함',
      evidence: [
        ...i.surroundings!.map((s) => `${s.label}: ${s.name} ${s.km}km${s.within1km > 1 ? ` (1km 안 ${s.within1km}곳)` : ''}`),
        '직선거리. OSM에 등록된 시설만 포함되어 빠진 곳이 있을 수 있음',
      ],
      source: `OpenStreetMap${i.surroundingsAsOf ? ` (${i.surroundingsAsOf})` : ''}`,
    });
  } else {
    ops.push({ perspective: '주변 환경', stance: 'unknown', headline: '주변 시설 자료를 불러오지 못함', evidence: [], source: 'OpenStreetMap' });
  }

  // 6. 법적 확인사항 — 토지이용계획에 등록된 지역·지구로 판정하고, 못 받으면 확인 절차만 안내
  const findings = classifyLandUse(i.landUse);
  const blockers = findings.filter((f) => f.stance === 'negative' && f.pct >= 50);
  const limits = findings.filter((f) => f.stance !== 'positive');
  const where = (f: ZoneFinding) => (i.landUse!.checked > 1 ? ` (필지 ${f.parcels}/${i.landUse!.checked}곳)` : '');
  ops.push({
    perspective: '법적 확인사항',
    stance: !i.landUse ? 'unknown' : blockers.length ? 'negative' : limits.length || i.isMilitarySite ? 'caution' : 'positive',
    headline: !i.landUse
      ? '지역·지구 지정을 조회하지 못함 — 토지이용계획확인서 확인 필요'
      : blockers.length
      ? `${blockers.map((f) => f.name).join('·')} — 해제 전에는 개발이 어려움`
      : limits.length
      ? `행위제한 지정 ${limits.length}건: ${limits.slice(0, 3).map((f) => f.name).join(', ')}${limits.length > 3 ? ' 등' : ''}`
      : i.isMilitarySite
      ? '주요 행위제한 지정 없음 — 기부대양여 협의 필요'
      : '주요 행위제한 지정 없음',
    evidence: [
      ...findings.map((f) => `${f.name}${where(f)} — ${f.note}`),
      ...(i.isMilitarySite && i.landUse ? ['군 이전부지: 국방·군사시설 사업에 관한 법률 제12조 기부대양여 협의 대상'] : []),
      '최종 확인은 토지이음(eum.go.kr) 토지이용계획확인서로',
    ],
    source: i.landUse ? `V-World 토지이용계획(${i.landUse.asOf ?? '갱신일 미상'} 갱신)${i.isMilitarySite ? ' · 근사 경계 안 넓은 필지 최대 12곳' : ''}` : '안내',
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
      source: i.isMilitarySite ? 'V-World 개별공시지가 이력(부지 내 넓은 필지 최대 8곳의 변동률)' : 'V-World 개별공시지가 연도별 이력',
    });
  } else {
    ops.push({ perspective: '가격 추세', stance: 'unknown', headline: '확정 공시지가 이력이 부족해 추세 판단 불가', evidence: [], source: '-' });
  }

  const known = ops.filter((o) => o.stance !== 'unknown' && o.perspective !== '법적 확인사항');
  const pos = known.filter((o) => o.stance === 'positive').length;
  const neg = known.filter((o) => o.stance === 'negative').length;
  const unknownCount = ops.filter((o) => o.stance === 'unknown').length;
  const summary =
    blockers.length
      ? `${blockers[0].name} 지정 — 해제 전에는 추진 곤란`
      : unknownCount >= known.length
      ? '판단 근거 데이터가 부족합니다'
      : neg >= 2
      ? `부정 요인 ${neg}개 — 현 조건에서는 추진 재검토 권고`
      : neg === 1
      ? `긍정 ${pos} · 부정 1 — 부정 요인 해소 조건부 검토`
      : pos >= Math.ceil(known.length / 2)
      ? `긍정 ${pos}/${known.length} — 추진 검토 가능(법적 확인 선행)`
      : `주의 요인 다수 — 보완 조사 후 판단`;
  return {
    opinions: ops,
    summary: unknownCount ? `${summary} · 판단 불가 ${unknownCount}개 관점` : summary,
    uses: buildUses(i),
    stakeholders: buildStakeholders(i),
  };
}

function view(title: string, facts: [boolean | null, string, string][], blocker?: string): SiteView {
  const pros = facts.filter(([ok]) => ok === true).map(([, yes]) => yes);
  const cons = [...(blocker ? [blocker] : []), ...facts.filter(([ok]) => ok === false).map(([, , no]) => no)];
  const known = pros.length + cons.length;
  const stance: Stance = known < 2 ? 'unknown' : blocker ? (pros.length > cons.length ? 'caution' : 'negative') : cons.length === 0 ? 'positive' : pros.length > cons.length ? 'positive' : pros.length ? 'caution' : 'negative';
  return { title, stance, pros, cons };
}

/** 활용 방안별 의견. 모르는 조건(null)은 근거에 넣지 않는다. */
function buildUses(i: SiteOpinionInput): SiteView[] {
  const z = i.zoneName ?? '';
  const km = (k: Surrounding['kind']) => i.surroundings?.find((s) => s.kind === k)?.km ?? null;
  const within = (v: number | null, max: number) => (v == null ? null : v <= max);
  const flat = i.slopeDeg == null ? null : i.slopeDeg < 10;
  const big = i.areaSqm == null ? null : i.areaSqm >= 10000;
  const slope: [boolean | null, string, string] = [flat, `경사 ${i.slopeDeg}°로 완만`, `경사 ${i.slopeDeg}° — 절·성토 부담`];
  const need = (ok: RegExp, what: string) => (z && !ok.test(z) ? `${z}에서는 ${what} 용도지역 변경 필요` : undefined);
  const preserve = /보전|농림|자연환경/.test(z);
  return [
    view('주거(공동주택)', [
      [within(km('school'), 1.5), `학교 ${km('school')}km`, `학교가 ${km('school')}km로 멂`],
      [within(km('market'), 1.5), `마트·시장 ${km('market')}km`, `마트·시장이 ${km('market')}km로 멂`],
      [within(km('hospital'), 3), `병원 ${km('hospital')}km`, `병원이 ${km('hospital')}km로 멂`],
      slope,
    ], z && noApartment(z) ? `${z}에서는 아파트를 지으려면 용도지역 변경 필요` : undefined),
    view('상업·업무', [
      [within(km('bus'), 2), `버스터미널 ${km('bus')}km`, `버스터미널이 ${km('bus')}km로 멂`],
      [within(km('office'), 2), `행정기관 ${km('office')}km`, `행정기관이 ${km('office')}km로 멂`],
      [within(km('market'), 1), `기존 상권(마트·시장) ${km('market')}km`, '주변에 형성된 상권이 약함'],
    ], need(/상업|준주거/, '대규모 상업시설에')),
    view('산업·물류', [
      [within(i.nearestIcKm, 7), `${i.nearestIcName} ${i.nearestIcKm}km`, `가장 가까운 IC가 ${i.nearestIcKm}km로 멂`],
      [big, `면적 ${i.areaSqm?.toLocaleString()}㎡로 1만㎡ 이상`, `면적 ${i.areaSqm?.toLocaleString()}㎡로 단지 조성에 작음`],
      slope,
      [km('school') == null ? null : km('school')! > 0.5, '학교와 500m 이상 떨어짐', `학교가 ${km('school')}km로 가까워 소음·대형차 민원 우려`],
    ], need(/공업|계획관리/, '공장·물류단지에')),
    view('공공·의료·교육', [
      [i.isMilitarySite ? true : null, '국·공유지 활용 협의 대상', ''],
      [km('hospital') == null ? null : km('hospital')! > 3, `가장 가까운 병원이 ${km('hospital')}km — 의료시설 보완 수요`, `병원이 ${km('hospital')}km에 이미 있음`],
      [km('library') == null ? null : km('library')! > 2, `도서관이 ${km('library')}km — 생활 SOC 보완 수요`, `도서관이 ${km('library')}km에 이미 있음`],
      slope,
    ], preserve ? `${z}이라 허용 시설이 제한됨` : undefined),
    view('공원·보전', [
      [z ? preserve || /녹지/.test(z) : null, `${z}의 지정 취지와 맞음`, `${z}이라 보전하면 개발 기회를 포기하게 됨`],
      [flat == null ? null : !flat, `경사 ${i.slopeDeg}°로 개발보다 보전이 유리`, `경사 ${i.slopeDeg}°로 개발 여건이 좋음`],
      [km('park') == null ? null : km('park')! > 1, `가장 가까운 공원이 ${km('park')}km — 녹지 수요`, `공원이 ${km('park')}km에 이미 있음`],
    ]),
  ];
}

/** 이해관계자별 관점 */
function buildStakeholders(i: SiteOpinionInput): SiteView[] {
  const comp = i.compensationWon && i.areaSqm ? i.compensationWon / i.areaSqm : null;
  const c = i.trade?.comparable?.level === 'near' && !i.isMilitarySite ? i.trade.comparable : null;
  const park = i.surroundings?.find((s) => s.kind === 'park');
  return [
    view(i.isMilitarySite ? '토지 관리청(국방부)' : '토지 소유자', [
      [comp && c ? comp >= c.median : null, `추정 보상 단가 ${comp ? won(comp) : ''}가 인근 거래 중앙값 이상`, `추정 보상 단가 ${comp ? won(comp) : ''}가 인근 거래 중앙값 ${c ? won(c.median) : ''}보다 낮아 협의가 어려울 수 있음`],
      [i.isMilitarySite ? true : null, '기부대양여로 대체시설 확보 가능', ''],
      [i.isMilitarySite ? false : null, '', '대체시설 이전이 끝나야 처분 가능'],
      [i.zoneName ? !/보전|농림|생산/.test(i.zoneName) : null, '직접 활용·매각 선택지가 있음', `${i.zoneName}이라 직접 개발 선택지가 좁음`],
    ]),
    view('사업 시행자', [
      [i.bcRatio == null || !i.zoneName ? null : !noApartment(i.zoneName) && i.bcRatio >= 1, `현행 용도 기준 B/C ${i.bcRatio}`, i.zoneName && noApartment(i.zoneName) ? '용도지역 변경 전에는 분양 수입을 낼 수 없음' : `현행 용도 기준 B/C ${i.bcRatio}로 부족`],
      [i.bcLow == null || !i.zoneName || noApartment(i.zoneName) ? null : i.bcLow >= 1, '분양가 15% 하락도 견딤', `분양가가 15% 내리면 B/C ${i.bcLow}`],
      [i.slopeDeg == null ? null : i.slopeDeg < 10, '토공 부담 적음', '토공비 증가 위험'],
    ]),
    view('지자체·주민', [
      [park ? park.km > 1 : null, '공원·생활시설을 함께 넣으면 지역 수요에 맞음', '공원이 이미 가까워 일자리·주거 등 다른 수요 확인 필요'],
      [i.zoneName ? !/녹지|관리|농림|자연환경/.test(i.zoneName) : null, '기존 시가지 안이라 기반시설 부담이 적음', '도로·상하수도 등 기반시설을 새로 깔아야 할 수 있음'],
    ]),
  ];
}

export type SiteAnalysisSummary = { target: string } & ReturnType<typeof buildSiteOpinions>;
