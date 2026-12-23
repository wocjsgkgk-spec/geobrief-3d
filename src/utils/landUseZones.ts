/** 토지이용계획(토지이음과 같은 원천, V-World NED getLandUseAttr)에 등록된 지역·지구를 개발 영향별로 분류한다. */
import type { Stance } from './siteOpinions';

export interface LandUseInfo {
  /** 지정명과, 조회한 필지 중 그 지정에 들어가는 필지 수·면적 비율(%) */
  zones: { name: string; parcels: number; pct: number }[];
  checked: number; // 조회에 성공한 필지 수
  asOf: string | null; // 자료 갱신일
  shares?: { name: string; pct: number }[] | null; // 부지와 실제로 겹친 용도지역 면적 비율(큰 순)
}

export interface ZoneFinding {
  name: string;
  parcels: number;
  pct: number;
  stance: Stance;
  note: string;
}

const RULES: [RegExp, Stance, string][] = [
  [/^통제보호구역/, 'negative', '군사기지법 제9조: 건축물 신축·증축 원칙적 금지'],
  [/^제한보호구역/, 'caution', '군사기지법 제13조: 건축·형질변경 허가 전 군 협의(시·군 인허가 부서 경유)'],
  [/^비행안전/, 'caution', '군사기지법 제10조: 구역별 고도 제한'],
  [/^(진입표면|수평표면|원추표면|전이표면)/, 'caution', '공항시설법 제34조: 장애물 제한표면 고도 제한'],
  [/소음대책/, 'caution', '군소음보상법: 소음대책지역 시설 설치 제한'],
  [/^개발제한구역/, 'negative', '개발제한구역법 제12조: 원칙적 개발 금지'],
  [/^상수원보호구역/, 'negative', '수도법 제7조: 건축·형질변경 허가 제한'],
  [/(국립|도립|군립)공원|공원자연/, 'negative', '자연공원법: 공원구역 행위 제한'],
  [/^(보전산지|공익용산지|임업용산지)/, 'caution', '산지관리법 제12조: 보전산지 행위 제한'],
  [/^산림보호구역/, 'caution', '산림보호법: 벌채·형질변경 제한'],
  [/^농업(진흥|보호)구역/, 'caution', '농지법 제32조: 농업 외 이용 제한'],
  [/역사문화환경|문화유산|문화재/, 'caution', '문화유산법: 현상변경 허가 검토'],
  [/^하천구역|^소하천구역|홍수관리구역/, 'caution', '하천법·소하천정비법: 점용·공작물 설치 허가'],
  [/^자연재해위험|^급경사지|산사태/, 'caution', '재해 위험 지정: 정비 전 건축 제한 가능'],
  [/^수변구역|배출시설설치제한|폐기물매립시설/, 'caution', '물환경 규제: 오염 배출시설 입지 제한'],
  [/^철도보호지구/, 'caution', '철도안전법 제45조: 굴착·건축 신고'],
  [/^접도구역/, 'caution', '도로법 제40조: 도로변 건축 제한'],
  [/^(절대|상대)보호구역/, 'caution', '교육환경법 제9조: 학교 주변 유해시설 금지(주거·업무는 무관)'],
  [/^토지거래계약/, 'caution', '토지거래허가구역: 거래 전 허가 필요'],
  [/^(경제자유구역|연구개발특구|재정비촉진지구|지역개발사업구역|개발촉진지구|폐광지역진흥지구|기업도시|동계올림픽특별구역|일반산업단지)/, 'positive', '개발 지원 특례를 검토할 수 있는 지정'],
];
const ORDER: Record<Stance, number> = { negative: 0, caution: 1, positive: 2, unknown: 3 };

/** 개발에 영향을 주는 지정만 골라 제약이 큰 순으로 돌려준다. */
export function classifyLandUse(info: LandUseInfo | null | undefined): ZoneFinding[] {
  return (info?.zones ?? [])
    .flatMap((z) => {
      const rule = RULES.find(([re]) => re.test(z.name));
      return rule ? [{ ...z, stance: rule[1], note: rule[2] }] : [];
    })
    .sort((a, b) => ORDER[a.stance] - ORDER[b.stance] || b.pct - a.pct);
}

export const isMilitaryZone = (name: string) => /^(통제보호구역|제한보호구역)/.test(name);
export const isFlightZone = (name: string) => /^(비행안전|진입표면|수평표면|원추표면|전이표면)/.test(name);

export interface ZoningLimit { name: string; bcr: number; far: number }

/** 국토계획법 시행령 제84·85조의 건폐율·용적률 상한(%). 시·군 조례는 이보다 낮을 수 있다 */
const ZONING_LIMITS: Record<string, [number, number]> = {
  제1종전용주거지역: [50, 100], 제2종전용주거지역: [50, 150], 제1종일반주거지역: [60, 200], 제2종일반주거지역: [60, 250], 제3종일반주거지역: [50, 300], 준주거지역: [70, 500],
  중심상업지역: [90, 1500], 일반상업지역: [80, 1300], 근린상업지역: [70, 900], 유통상업지역: [80, 1100],
  전용공업지역: [70, 300], 일반공업지역: [70, 350], 준공업지역: [70, 400],
  보전녹지지역: [20, 80], 생산녹지지역: [20, 100], 자연녹지지역: [20, 100],
  보전관리지역: [20, 80], 생산관리지역: [20, 80], 계획관리지역: [40, 100], 농림지역: [20, 80], 자연환경보전지역: [20, 80],
};

/** 부지에서 가장 넓은 용도지역과 그 법정 상한. 필지 비율은 여러 용도지역에 걸친 필지를 겹쳐 세므로 겹친 면적(shares)을 먼저 쓴다 */
export function dominantZoning(info: LandUseInfo | null | undefined): ZoningLimit | null {
  const top = (info?.shares ?? info?.zones ?? []).filter((z) => ZONING_LIMITS[z.name]).sort((a, b) => b.pct - a.pct)[0];
  return top ? { name: top.name, bcr: ZONING_LIMITS[top.name][0], far: ZONING_LIMITS[top.name][1] } : null;
}
