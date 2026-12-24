// 다관점 판단 규칙 자체 검증: node scripts/verify-site-opinions.mjs (Node 22.18+ 타입 제거 실행)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import typescript from 'typescript';
import { buildSiteOpinions } from '../src/utils/siteOpinions.ts';
import { dominantZoning, isMilitaryZone } from '../src/utils/landUseZones.ts';
import { LandCompensationEngine, developableArea } from '../src/lib/vendor/landCompensationEngine.ts';
import { traceIsolines } from '../src/lib/vendor/mengto-skills/isolines.ts';
import { buildViewLink, parseViewLink } from '../src/utils/viewLink.ts';
import { analyzeLos } from '../src/lib/vendor/tacticalLosEngine.ts';
import { toObstacles } from '../src/utils/buildingObstacles.ts';
import { pickComparables, pickSalePrice } from '../src/utils/landTradeStats.ts';

// 시점 공유 주소: 왕복하면 같은 시점, 잘못된 값이면 첫 화면으로
const linked = { center: [128.396, 37.368], zoom: 18.5, pitch: 70, bearing: -40 };
assert.deepEqual(parseViewLink(new URL(buildViewLink('https://a.test/?region=wonju', linked)).search), linked);
for (const bad of ['', '?view=', '?view=128,37,18,60', '?view=128,37,,60,0', '?view=0,0,18,60,0', '?view=a,b,c,d,e']) assert.equal(parseViewLink(bad), null);

// 사업성 가정값을 바꾸면 보상금·B/C가 실제로 움직이고, 손익분기 분양가에서 B/C가 1이 된다
const land = { basePricePerSqm: 500000, areaSqm: 12000, buildingAreaSqm: 0 };
const fin = (o) => LandCompensationEngine.calculate({ ...land, ...o }).financialSummary;
assert(fin({ compensationMultiplier: 2 }).totalCompensationCost > fin({}).totalCompensationCost);
assert(fin({ siteDevManwonPerPyeong: 400 }).bcRatio < fin({}).bcRatio);
assert(fin({ overheadRatio: 0.2 }).indirectCost > fin({}).indirectCost);
assert.equal(fin({ buildingUnitCostManwon: fin({}).breakEvenManwonPerPyeong }).bcRatio, 1);

// 가시선: 경로 위 건물만 막고, 옆 건물·자기 건물은 막지 않으며, 높이 모르는 건물은 지어내지 않는다
const box = (x, y, properties) => ({ type: 'Feature', properties, geometry: { type: 'Polygon', coordinates: [[[x - 1e-4, y - 1e-4], [x + 1e-4, y - 1e-4], [x + 1e-4, y + 1e-4], [x - 1e-4, y + 1e-4], [x - 1e-4, y - 1e-4]]] } });
const los = (buildings, ground = () => 100) =>
  analyzeLos({ coords: [128, 37.5], elevation: 0, heightOffset: 15 }, { coords: [128.01, 37.5], elevation: 0, heightOffset: 2 }, ground, toObstacles(buildings));
assert(los([]).isClear);
assert.equal(los([box(128.005, 37.5, { height: 30 })]).obstacleType, 'building');
assert(los([box(128.005, 37.5003, { height: 30 })]).isClear); // 약 22m 옆
assert(los([box(128.005, 37.5, {})]).isClear);
assert(los([box(128, 37.5, { height: 30 }), box(128.01, 37.5, { height: 30 })]).isClear);
assert.equal(los([box(128, 37.5, { height: 30 })]).pointA.elevation, 130);
assert.equal(los([], ([x]) => (Math.abs(x - 128.005) < 5e-4 ? 200 : 100)).obstacleType, 'terrain');

// 등고선: 원뿔이면 닫힌 원 하나로 이어지고, 표고가 없는 칸은 지어내지 않는다
const axis = Array.from({ length: 41 }, (_, i) => i - 20);
const cone = axis.map((y) => axis.map((x) => 100 - 3 * Math.hypot(x, y)));
const rings = traceIsolines(axis, axis, cone, 10).filter((r) => r.level === 70);
assert.equal(rings.length, 1);
assert.deepEqual(rings[0].line[0], rings[0].line.at(-1));
for (const [x, y] of rings[0].line) assert(Math.abs(Math.hypot(x, y) - 10) < 0.1);
assert.equal(traceIsolines(axis, axis, cone.map((r) => r.map(() => null)), 10).length, 0);

const base = {
  officialPricePerSqm: 836200, 
  priceHistory: [{ year: 2024, pricePerSqm: 828200, status: '확정공시' }, { year: 2026, pricePerSqm: 836200, status: '최신공시' }],
  trade: { status: 'connected', comparable: { level: 'near', scope: '무실동', count: 42, q1: 1100000, median: 1300000, q3: 1500000, trades: [] } },
  salePriceNote: '분양가 평당 1,000만원(시험)', jimok: '대', areaSqm: 12000, bcLow: 1.1, bcHigh: 1.4, bcUpzoned: 1.3, bcMarketLand: 1.05, compensationWon: 12000 * 1300000, surroundingsAsOf: '2026-12-22',
  surroundings: [['school', '학교', 0.5], ['hospital', '병원', 1], ['market', '마트·시장', 0.8], ['bus', '버스터미널', 2], ['park', '공원', 2]].map(([kind, label, km]) => ({ kind, label, name: 'ㄱ', km, within1km: 1 })),
  assumedRealizationMultiplier: 1.55, bcRatio: 1.3, compensationTotalText: '10억', zoneName: '제2종일반주거지역', zoneShares: null, maxVlRat: 250,
  slopeDeg: 4, elevationM: 120, nearestIcKm: 3, nearestIcName: '남원주 IC', nearestRailKm: 2, nearestRailName: '원주역', isMilitarySite: false,
  landUse: { zones: [{ name: '제2종일반주거지역', parcels: 1, pct: 100 }], checked: 1, asOf: '2026-12-07' },
};
const run = (o) => {
  const r = buildSiteOpinions({ ...base, ...o });
  assert(r.opinions.every((x) => !/NaN|undefined|null/.test(x.headline)));
  return { ...r, of: (p) => r.opinions.find((x) => x.perspective === p) };
};

assert.match(run({}).summary, /추진 검토 가능/);
const empty = run({ trade: null, officialPricePerSqm: null, bcRatio: null, zoneName: null, slopeDeg: null, surroundings: null, bcLow: null, bcHigh: null, bcUpzoned: null, compensationWon: null, elevationM: null, priceHistory: [] });
assert.match(empty.summary, /근거 데이터가 부족/); // 접근성 하나만으로 추진 가능이라 하지 않는다
assert.match(empty.of('시세').headline, /조회 중/);
const failed = { comparable: null };
assert.match(run({ trade: { ...failed, status: 'error' } }).of('시세').headline, /조회 실패/);
assert.match(run({ trade: { ...failed, status: 'not_registered' } }).of('시세').headline, /미연결/);
assert.match(run({ trade: { ...failed, status: 'connected' } }).of('시세').headline, /5건 미만/);
assert.match(run({ slopeDeg: 22, nearestIcKm: 25, bcLow: 0.7, bcRatio: 0.8, bcHigh: 0.9 }).summary, /재검토/);
// 녹지에서는 B/C가 높아도 사업성 긍정으로 말하지 않고, 아파트는 용도변경이 필요하다고 적는다
const green = run({ zoneName: '자연녹지지역', maxVlRat: 100 });
assert.equal(green.of('보상·사업성').stance, 'caution');
assert.match(green.uses.find((u) => u.title.startsWith('주거')).cons[0], /용도지역 변경/);
assert(!run({}).uses[0].cons.length && run({ zoneName: '농림지역' }).of('용도·규제').stance === 'negative');
// 시·군 전체 거래나 군부지 평균 공시지가로는 배율을 내지 않는다
const wide = { status: 'connected', comparable: { ...base.trade.comparable, level: 'sigungu' } };
for (const o of [{ trade: wide }, { isMilitarySite: true }]) assert.match(run(o).of('시세').headline, /바로 쓰기는 어려움/);
// 비교 사례: 지분·다른 지목은 빼고, 리 → 면 → 시·군 순으로 넓힌다
const t = (umdNm, pricePerSqm, x = {}) => ({ ymd: '2026-01-01', umdNm, jimok: '대', landUse: '계획관리지역', areaSqm: 1, amountManwon: 1, pricePerSqm, share: false, ...x });
const ts = [...[1, 2, 3, 4].map((p) => t('지정면 가곡리', p)), t('지정면 간현리', 5), t('지정면 가곡리', 900, { share: true }), t('지정면 가곡리', 900, { jimok: '임야' }), t('문막읍 문막리', 100)];
const pick = pickComparables(ts, '지정면 가곡리', '대', '계획관리지역');
assert.deepEqual([pick.scope, pick.count, pick.q1, pick.median, pick.q3], ['지정면', 5, 2, 3, 4]);
assert.equal(pickComparables(ts, '흥업면 매지리', '대', '계획관리지역').level, 'sigungu');
assert.equal(pickComparables(ts, '지정면 가곡리', '전', '계획관리지역'), null);
// 가장 넓은 용도가 60% 미만이면 개발 가능이라고 단정하지 않는다
const mix = run({ zoneShares: [{ name: '제2종일반주거지역', pct: 46 }, { name: '자연녹지지역', pct: 39 }] });
assert.deepEqual([mix.of('용도·규제').stance, mix.of('보상·사업성').stance], ['caution', 'caution']);
const undef = run({ zoneName: '도시지역미지정', maxVlRat: 80 });
assert.match(undef.of('용도·규제').headline, /보전녹지/);
assert.equal(undef.of('보상·사업성').stance, 'caution');
// 토지이용계획: 통제보호구역이 부지 대부분이면 추진 곤란, 일부 필지면 주의. '상대보호구역'(학교)을 군사 구역으로 오인하지 않는다
const zoned = (name, parcels, pct) => run({ landUse: { zones: [{ name, parcels, pct }], checked: 12, asOf: null } });
assert.equal(run({}).of('법적 확인사항').stance, 'positive');
assert.equal(run({ landUse: null }).of('법적 확인사항').stance, 'unknown');
assert.match(zoned('통제보호구역(민통선이북:10km)', 12, 100).summary, /추진 곤란/);
assert.equal(zoned('통제보호구역', 1, 5).of('법적 확인사항').stance, 'caution');
assert.equal(zoned('제한보호구역(전방지역:25km)', 12, 100).of('법적 확인사항').stance, 'caution');
assert(!isMilitaryZone('상대보호구역') && !isMilitaryZone('농업보호구역') && isMilitaryZone('제한보호구역'));
// 법정 한도는 가장 넓은 용도지역 기준. 용도지역이 아닌 지정(도로·보호구역)은 고르지 않는다
const lu = (...z) => ({ zones: z.map(([name, pct]) => ({ name, pct, parcels: 1 })), checked: 12, asOf: null });
assert.deepEqual(dominantZoning(lu(['도시지역', 100], ['일반상업지역', 19], ['자연녹지지역', 42])), { name: '자연녹지지역', bcr: 20, far: 100 });
assert.equal(dominantZoning(lu(['제한보호구역', 100])), null);
assert.equal(dominantZoning({ ...lu(['제2종일반주거지역', 47]), shares: [{ name: '자연녹지지역', pct: 42 }] }).name, '자연녹지지역');
// 분양가: 준공 10년 이내만, 같은 동이 5건 미만이면 시·군 전체, 그래도 부족하면 추정하지 않는다
const apt = (n, umdNm, buildYear, pricePerSqm) => Array.from({ length: n }, () => ({ umdNm, buildYear, pricePerSqm }));
const aptMix = [...apt(5, '무실동', 2020, 4033333), ...apt(9, '무실동', 1995, 1000000), ...apt(7, '문막읍 건등리', 2022, 2000000)];
assert.deepEqual(pickSalePrice(aptMix, '무실동', 2026), { scope: '무실동', count: 5, manwonPerPyeong: 1000 });
assert.equal(pickSalePrice(aptMix, '단계동', 2026).scope, '시·군 전체');
assert.equal(pickSalePrice(apt(9, '무실동', 1995, 1000000), '무실동', 2026), null);
// 법정 공원·녹지: 1만㎡ 미만은 없음, 인구가 적으면 최소 비율, 많으면 1인당 면적이 적용된다
assert.equal(developableArea(9000, 250), 9000);
assert.equal(Math.round(developableArea(300000, 50)), 273000);
assert.equal(Math.round(developableArea(310000, 250)), 239448);
assert.equal(run({ bcLow: 0.84, bcRatio: 0.99, bcHigh: 1.09 }).of('보상·사업성').stance, 'caution');
// 동짓날 일조: 평지는 기준 충족, 남쪽을 막는 높은 건물·산이 있으면 미달, 북쪽 건물은 영향 없음 (춘천 위도)
registerHooks({
  resolve: (id, ctx, next) => next(id.startsWith('.') && !/\.\w+$/.test(id) ? `${id}.ts` : id, ctx),
  // 벤더링한 straight-skeleton은 enum과 타입 import를 써서 Node의 타입 제거만으로는 못 읽는다
  load: (url, ctx, next) =>
    url.includes('/straight-skeleton/')
      ? { format: 'module', shortCircuit: true, source: typescript.transpileModule(readFileSync(new URL(url), 'utf8'), { compilerOptions: { target: 'ES2022', module: 'ESNext' } }).outputText }
      : next(url, ctx),
});
const { daylightAtWinterSolstice } = await import('../src/utils/daylightAnalysis.ts');
const here = [127.72, 37.884];
const wall = (dy, height) => ({ type: 'Feature', properties: { height }, geometry: { type: 'Polygon', coordinates: [[[127.717, 37.884 + dy], [127.723, 37.884 + dy], [127.723, 37.884 + dy + 0.0002], [127.717, 37.884 + dy + 0.0002], [127.717, 37.884 + dy]]] } });
const sun = (b, elev = () => 80) => daylightAtWinterSolstice(here, elev, b, 2026);
assert.equal(sun([]).continuousMinutes, 360);
assert.ok(sun([]).totalMinutes >= 460);
assert.equal(sun([wall(-0.0005, 60)]).meetsReference, false);
assert.equal(sun([wall(0.0005, 60)]).continuousMinutes, 360);
assert.equal(sun([], ([, lat]) => (lat < 37.874 ? 1200 : 80)).totalMinutes < 120, true);
// ㄱ자 지붕: 변마다 한 면, 면적 합이 평면과 같고 방향이 반대여도 같다. 네모난 평면은 기존 방식(null)
const { skeletonRoofFaces } = await import('../src/utils/skeletonRoof.ts');
const ell = [[0, 0], [12, 0], [12, 5], [5, 5], [5, 10], [0, 10]].map(([x, z]) => ({ x, z }));
for (const ring of [ell, [...ell].reverse()]) {
  const faces = skeletonRoofFaces(ring);
  assert.equal(faces.length, 6);
  assert.ok(Math.abs(Math.max(...faces.flatMap((f) => f.ring.map((p) => p.rise))) - 2.5) < 0.01);
}
assert.equal(skeletonRoofFaces([{ x: 0, z: 0 }, { x: 8, z: 0 }, { x: 8, z: 5 }, { x: 0, z: 5 }]), null);
console.log('판단 규칙 검증 통과');
