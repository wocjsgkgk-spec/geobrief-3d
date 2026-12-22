// 다관점 판단 규칙 자체 검증: node scripts/verify-site-opinions.mjs (Node 22.18+ 타입 제거 실행)
import assert from 'node:assert/strict';
import { buildSiteOpinions } from '../src/utils/siteOpinions.ts';

const base = {
  officialPricePerSqm: 836200, officialPriceRealtime: true,
  priceHistory: [{ year: 2024, pricePerSqm: 828200, status: '확정공시' }, { year: 2026, pricePerSqm: 836200, status: '최신공시' }],
  trade: { status: 'connected', medianPerSqm: 1300000, count: 42, scope: '무실동' },
  assumedRealizationMultiplier: 1.55, bcRatio: 1.3, compensationTotalText: '10억', zoneName: '제2종일반주거지역', maxVlRat: 250,
  slopeDeg: 4, elevationM: 120, nearestIcKm: 3, nearestIcName: '남원주 IC', nearestRailKm: 2, nearestRailName: '원주역', isMilitarySite: false,
};
const run = (o) => {
  const r = buildSiteOpinions({ ...base, ...o });
  assert(r.opinions.every((x) => !/NaN|undefined|null/.test(x.headline)));
  return { ...r, of: (p) => r.opinions.find((x) => x.perspective === p) };
};

assert.match(run({}).summary, /추진 검토 가능/);
const empty = run({ trade: null, officialPricePerSqm: null, bcRatio: null, zoneName: null, slopeDeg: null, elevationM: null, priceHistory: [] });
assert.match(empty.summary, /근거 데이터가 부족/); // 접근성 하나만으로 추진 가능이라 하지 않는다
assert.match(empty.of('시세').headline, /조회 중/);
const failed = { medianPerSqm: null, count: 0, scope: '' };
assert.match(run({ trade: { ...failed, status: 'error' } }).of('시세').headline, /조회 실패/);
assert.match(run({ trade: { ...failed, status: 'not_registered' } }).of('시세').headline, /미연결/);
assert.match(run({ trade: { ...failed, status: 'connected' } }).of('시세').headline, /실거래가 없어/);
assert.match(run({ slopeDeg: 22, nearestIcKm: 25, bcRatio: 0.8 }).summary, /재검토/);
console.log('판단 규칙 검증 통과');
