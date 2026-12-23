import * as turf from '@turf/turf';
import type { DefenseAnalysisResult } from '@/types/defense';
import { classifyLandUse, dominantZoning, isFlightZone, isMilitaryZone, type LandUseInfo } from '@/utils/landUseZones';
import { GANGWON_REGIONS } from '@/constants/gangwonRegions';

// 도형별 토지이용계획 조회 결과(null = 조회 실패). 같은 도형을 다시 분석해도 '조회 중'으로 돌아가지 않게 보관한다
const landUseByPolygon = new WeakMap<object, LandUseInfo | null>();

export async function loadLandUse(polygon: GeoJSON.Feature<GeoJSON.Polygon>, signal: AbortSignal): Promise<void> {
  if (landUseByPolygon.get(polygon)) return;
  let info: LandUseInfo | null = null;
  try {
    const res = await fetch('/api/parcels-in-area', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ polygon, landUse: true }),
      signal,
    });
    if (res.ok) info = (await res.json()).landUse ?? null;
  } catch (err) {
    if (signal.aborted) return;
    console.warn('[defenseAnalysis] 토지이용계획 조회 실패:', err);
  }
  landUseByPolygon.set(polygon, info);
}

export function analyzeDefenseRegulations(
  polygon: GeoJSON.Feature<GeoJSON.Polygon> | null,
  centerCoords: [number, number] | null
): DefenseAnalysisResult | null {
  if (!polygon && !centerCoords) return null;
  const center = centerCoords ?? (turf.centroid(polygon!).geometry.coordinates as [number, number]);
  const landUse = polygon ? landUseByPolygon.get(polygon) : null;
  const findings = classifyLandUse(landUse);
  const military = findings.filter((f) => isMilitaryZone(f.name));
  const flight = findings.filter((f) => isFlightZone(f.name));
  const controlled = military.filter((f) => f.stance === 'negative');
  const label = (fs: typeof findings) => fs.map((f) => `${f.name} (필지 ${f.parcels}/${landUse!.checked}곳)`).join(', ');

  const base = !landUse
    ? {
        classification: 'unknown' as const,
        zoneName: landUse === undefined ? '토지이용계획 조회 중' : '지정 여부 미확인',
        statute: '-',
        feasibilityText: landUse === undefined ? '조회 중' : '미확인',
        feasibilityDescription:
          landUse === undefined
            ? '부지 안 필지의 토지이용계획을 조회하고 있습니다.'
            : '토지이용계획을 조회하지 못했습니다(5㎢ 초과 부지 포함). 토지이음 토지이용계획확인서로 확인하세요.',
        badgeVariant: 'blue' as const,
      }
    : controlled.length
    ? {
        classification: 'controlled' as const,
        zoneName: label(military),
        statute: '「군사기지 및 군사시설 보호법」 제9조·제13조',
        feasibilityText: '원칙적 건축 제한',
        feasibilityDescription: '통제보호구역에 걸친 필지는 건축물 신축·증축이 원칙적으로 금지됩니다. 부지에서 빼거나 해제·완화가 먼저 필요합니다.',
        badgeVariant: 'rose' as const,
      }
    : military.length || flight.length
    ? {
        classification: military.length ? ('restricted' as const) : ('flight_safety' as const),
        zoneName: label([...military, ...flight]),
        statute: `「군사기지 및 군사시설 보호법」 ${[flight.length && '제10조', '제13조'].filter(Boolean).join('·')}`,
        feasibilityText: military.length ? '군 협의 필요' : '고도 제한 확인 필요',
        feasibilityDescription: military.length
          ? '건축·형질변경 허가 전에 시·군 인허가 부서를 거쳐 군 협의를 받아야 합니다.'
          : '비행안전구역은 구역별로 건축 높이가 제한됩니다. 허용 높이는 인허가 부서에서 확인하세요.',
        badgeVariant: 'amber' as const,
      }
    : {
        classification: 'general' as const,
        zoneName: '군사 관련 지정 없음',
        statute: '-',
        feasibilityText: '군 협의 대상 아님',
        feasibilityDescription: `조회한 필지 ${landUse.checked}곳에 군사시설보호구역·비행안전구역 지정이 없습니다.`,
        badgeVariant: 'emerald' as const,
      };

  const jurisdiction = military.length || flight.length ? '시·군 인허가 부서 경유 군 협의' : '시·군 인허가 부서'; // 부대 배치·관할은 표기하지 않는다
  const others = findings.filter((f) => !isMilitaryZone(f.name) && !isFlightZone(f.name) && f.stance !== 'positive');

  const region = GANGWON_REGIONS.reduce((a, b) => (turf.distance(center, b.center) < turf.distance(center, a.center) ? b : a));
  const areaSqm = polygon ? Math.round(turf.area(polygon)) : 0;
  const officialOpinionDraft = !landUse
    ? `${base.zoneName} — ${base.feasibilityDescription}`
    : `[토지이용규제 사전검토 초안]

1. 대상 부지
- 위치: 강원특별자치도 ${region.name} 일원 (위도 ${center[1].toFixed(5)}°N, 경도 ${center[0].toFixed(5)}°E)
- 규모: ${areaSqm.toLocaleString()} ㎡ (약 ${Math.round(areaSqm * 0.3025).toLocaleString()} 평)

2. 군사 관련 지정
- 지정 현황: ${base.zoneName}
- 검토 의견: ${base.feasibilityText} — ${base.feasibilityDescription}
- 근거 법령: ${base.statute}
- 협의 경로: ${jurisdiction}

3. 그 밖의 행위제한
${others.length ? others.map((f) => `- ${f.name} (필지 ${f.parcels}/${landUse.checked}곳): ${f.note}`).join('\n') : '- 주요 행위제한 지정 없음'}

※ 자료: V-World 토지이용계획(${landUse.asOf ?? '갱신일 미상'} 갱신), 부지 안 넓은 필지 ${landUse.checked}곳 기준.
※ 자동 작성한 사전검토용 초안입니다. 관계기관 의견이 아니며, 최종 확인은 토지이용계획확인서로 하세요.`;

  const check = (l: string, fs: typeof findings, hit: 'warn' | 'block') => ({
    label: l,
    value: !landUse ? '미확인' : fs.length ? `지정 (필지 ${Math.max(...fs.map((f) => f.parcels))}/${landUse.checked}곳)` : '지정 없음',
    status: !landUse ? ('warn' as const) : fs.length ? hit : ('pass' as const),
  });

  return {
    ...base,
    jurisdiction,
    hasFlightSafetyZone: flight.length > 0,
    assumedCeilingM: 45,
    officialOpinionDraft,
    findings,
    zoning: dominantZoning(landUse),
    keyCheckpoints: [
      check('통제보호구역', controlled, 'block'),
      check('제한보호구역', military.filter((f) => f.stance !== 'negative'), 'warn'),
      check('비행안전구역', flight, 'warn'),
      check('그 밖의 행위제한', others, 'warn'),
    ],
  };
}
