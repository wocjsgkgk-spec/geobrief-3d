// 국토교통부 전국 교량·터널 현황(btiData)에서 강원만 추려 저장한다: node scripts/ingest-bridges.mjs
import fs from 'node:fs';
const env = fs.readFileSync('.env.local', 'utf8');
let key = (env.match(/^DATA_GO_KR_API_KEY=(.*)$/m)?.[1] || '').trim().replace(/^"|"$/g, '');
if (/%[0-9A-F]{2}/i.test(key)) key = decodeURIComponent(key);

const ROWS = 5000;
async function page(op, n) {
  for (let t = 0; ; t++) {
    const xml = await fetch(`https://apis.data.go.kr/1613000/btiData/${op}?serviceKey=${encodeURIComponent(key)}&numOfRows=${ROWS}&pageNo=${n}`, { signal: AbortSignal.timeout(30000) }).then((r) => r.text()).catch(() => '');
    const total = Number(xml.match(/<totalCount>(\d+)/)?.[1]);
    if (total) return { total, items: xml.split('<item>').slice(1) };
    if (t === 2) throw new Error(`${op} ${n}쪽 조회 실패`);
    await new Promise((r) => setTimeout(r, 2000));
  }
}
const out = [];
for (const [op, type] of [['getBrdgList', 'bridge'], ['getTunlList', 'tunnel']]) {
  const first = await page(op, 1);
  const items = [...first.items];
  const rest = Array.from({ length: Math.ceil(first.total / ROWS) - 1 }, (_, i) => i + 2);
  for (let i = 0; i < rest.length; i += 3) for (const p of await Promise.all(rest.slice(i, i + 3).map((n) => page(op, n)))) items.push(...p.items);
  if (items.length < first.total) throw new Error(`${op}: ${items.length}/${first.total}건만 받음`);
  let noCoord = 0;
  for (const it of items) {
    const tag = (n) => it.match(new RegExp(`<${n}>([^<]*)</${n}>`))?.[1]?.trim() || '';
    if (!tag('sidoNm').startsWith('강원')) continue;
    const [lat, lng] = [Number(tag('sLatitude')), Number(tag('sLongitude'))];
    if (!(lat > 36.9 && lat < 38.7 && lng > 127 && lng < 129.5)) { noCoord++; continue; }
    out.push({
      type, name: tag('facilName'), sigungu: tag('sggNm'), roadRoute: tag('roadNm'), lengthM: Number(tag('length')) || null, widthM: Number(tag('totWidth')) || null,
      structureType: tag('superstNm') || null, completionYear: Number(tag('openYear')) || null, grade: tag('grade') || null, checkDate: tag('checkDate') || null,
      coordinates: [+lng.toFixed(6), +lat.toFixed(6)],
    });
  }
  console.log(type, `전국 ${items.length}`, `강원 ${out.filter((o) => o.type === type).length}`, `좌표 오류 제외 ${noCoord}`);
}
fs.writeFileSync('src/constants/gangwonBridgesTunnels.json', `{"asOf":"${new Date().toISOString().slice(0, 10)}","items":[\n${out.map((o) => JSON.stringify(o)).join(',\n')}\n]}\n`);
