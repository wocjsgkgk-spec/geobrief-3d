/**
 * src/lib/vendor/militarySiteUtilizationEngine.ts
 *
 * 유휴부지 활용방안 비교: 계획안 3종(국방벤처 / 공공주거 / 스마트물류)의 규모를
 * 토지이용계획에서 읽은 현행 용도지역의 법정 건폐율·용적률 한도와 견준다.
 * 점수·B/C·일자리처럼 근거 자료가 없는 값은 만들지 않는다. 토공비는 토공량을 계산했을 때만 낸다.
 */

import { CutFillState, PlacedFacility3D, FACILITY_PRESETS } from '@/types/map';
import { getGangwon18MilitarySiteById, Gangwon18MilitarySite } from '@/constants/gangwon18MilitarySites';
import type { ZoningLimit } from '@/utils/landUseZones';

export type RedevelopmentScenarioType = 'defense_valley' | 'smart_town' | 'eco_logistics';

export interface RedevelopmentScenario {
  id: RedevelopmentScenarioType;
  name: string;
  tag: string;
  description: string;
  targetUse: string;
  plannedBcr: number; // 계획 건폐율 (%)
  plannedFar: number; // 계획 용적률 (%)
  keyFacilities: string[];
}

export interface EnhancedSiteFeasibilityResult {
  siteAreaSqm: number;
  siteAreaPyeong: number;
  totalFootprintSqm: number;
  totalGrossFloorAreaSqm: number;
  achievedBcr: number;
  legalMaxBcr: number | null;
  achievedFar: number;
  legalMaxFar: number | null;
  compliance: 'PASS' | 'EXCEEDED' | 'UNKNOWN';
  summary: string;

  // 군 유휴지 다각적 활용방안 신규 고도화 필드
  selectedScenario: RedevelopmentScenarioType;
  scenarios: Record<RedevelopmentScenarioType, RedevelopmentScenario>;
  activeScenarioData: RedevelopmentScenario;
  earthworkCostKrw: number | null; // 토공량(Cut & Fill) 연동 부지정지 개략 공사비 (억원)
  briefingStatement: string; // 지자체/도정 보고서 요약문
  solarPotential?: {
    rooftopSolarAreaSqm: number;
    annualGenerationMwh: number;
    carbonReductionTons: number;
    annualRevenueKrw: number;
  };
}

export class MilitarySiteUtilizationEngine {
  /**
   * 군 유휴부지 종합 활용방안 및 사업 타당성 분석
   */
  public static calculate(params: {
    siteId?: string | null;
    siteAreaSqm: number;
    zoning?: ZoningLimit | null;
    placedFacilities?: PlacedFacility3D[];
    scenario?: RedevelopmentScenarioType;
    cutFillState?: CutFillState | null;
  }): EnhancedSiteFeasibilityResult {
    const site = params.siteId ? getGangwon18MilitarySiteById(params.siteId) : undefined;
    const safeArea = Math.max(1000, site?.areaSqm || params.siteAreaSqm || 310000);
    const siteAreaPyeong = Math.round((safeArea / 3.305785) * 10) / 10;
    const currentScenario: RedevelopmentScenarioType = params.scenario || 'defense_valley';
    // 1. 법정 상한: 토지이용계획에서 조회한 용도지역 기준. 조회 전이면 null
    const legalMaxBcr = params.zoning?.bcr ?? null;
    const legalMaxFar = params.zoning?.far ?? null;

    // 2. 3대 활용 시나리오 상세 데이터 생성
    const scenarios: Record<RedevelopmentScenarioType, RedevelopmentScenario> = {
      defense_valley: {
        id: 'defense_valley',
        name: '첨단 국방·드론·AI 벤처 밸리',
        tag: '방위산업 & R&D 혁신',
        description: '국방AI 연구원, 드론 실증비행장, 방산벤처 육성관, 지식산업타워가 융합된 첨단 안보 클러스터',
        targetUse: '준공업·준주거 복합용지 (국방R&D·벤처센터)',
        plannedBcr: 55,
        plannedFar: 350,
        keyFacilities: [
          '국방AI 융합연구센터',
          'UAV 도심항공교통 실증비행장',
          '방위산업 스타트업 지식산업타워',
          '청년 연구인력 기숙복합단지',
        ],
      },
      smart_town: {
        id: 'smart_town',
        name: '복합 공공·주거 스마트타운',
        tag: '정주환경 & 공공인프라',
        description: '청년·신혼부부 공공지원주택, 복합행정타운, 국공립 문화체육센터, 도심 수변생태공원 연계 복합단지',
        targetUse: '제2·3종일반주거지역 (공공주택·문화복지)',
        plannedBcr: 45,
        plannedFar: 240,
        keyFacilities: [
          '공공지원 친환경 스마트아파트',
          '영서권 복합행정복지타운',
          '국공립 어린이집 및 문화체육센터',
          '중앙 수변생태공원 및 보행전용 숲길',
        ],
      },
      eco_logistics: {
        id: 'eco_logistics',
        name: '친환경 에너지 & 스마트 물류 허브',
        tag: 'RE100 & 광역물류',
        description: '스마트 풀필먼트 물류기지, RE100 수소연료전지 및 루프탑 태양광 파크, 강원 영서권 물류 거점',
        targetUse: '일반물류·자연녹지 복합 (스마트물류·신재생에너지)',
        plannedBcr: 65,
        plannedFar: 180,
        keyFacilities: [
          'AI 스마트 풀필먼트 물류센터',
          '수소 모빌리티 충전소 및 연료전지 발전소',
          '옥상 태양광 대규모 발전 어레이',
          '콜드체인 및 특수물류 전용창고',
        ],
      },
    };

    const activeScenarioData = scenarios[currentScenario];

    // 3. 배치된 시설물 기반 건축면적 및 연면적 집계
    let totalFootprintSqm = 0;
    let totalGrossFloorAreaSqm = 0;
    const facilities = params.placedFacilities || [];

    for (const f of facilities) {
      const preset = FACILITY_PRESETS[f.presetId];
      const scale = f.scale || 1.0;
      const width = (preset?.defaultWidth || 20) * scale;
      const depth = (preset?.defaultDepth || 20) * scale;
      const height = f.heightMeters || preset?.defaultHeight || 12;

      const footprint = width * depth;
      const floors = Math.max(1, Math.round(height / 3.5));
      const gfa = footprint * floors;

      totalFootprintSqm += footprint;
      totalGrossFloorAreaSqm += gfa;
    }

    // 배치한 시설물이 없으면 고른 시나리오의 계획 비율을 그대로 쓴다
    if (facilities.length === 0) {
      totalFootprintSqm = safeArea * (activeScenarioData.plannedBcr / 100);
      totalGrossFloorAreaSqm = safeArea * (activeScenarioData.plannedFar / 100);
    }

    totalFootprintSqm = Math.round(totalFootprintSqm);
    totalGrossFloorAreaSqm = Math.round(totalGrossFloorAreaSqm);

    const achievedBcr = Math.round((totalFootprintSqm / safeArea) * 1000) / 10;
    const achievedFar = Math.round((totalGrossFloorAreaSqm / safeArea) * 1000) / 10;

    const compliance =
      legalMaxBcr == null || legalMaxFar == null ? 'UNKNOWN' : achievedBcr <= legalMaxBcr && achievedFar <= legalMaxFar ? 'PASS' : 'EXCEEDED';
    const basis = facilities.length ? `배치한 시설 ${facilities.length}개` : '시나리오 계획안';
    const summary =
      compliance === 'UNKNOWN'
        ? '용도지역을 조회하지 못해 법정 한도와 비교할 수 없습니다.'
        : compliance === 'PASS'
        ? `${basis}은 ${params.zoning!.name}의 법정 한도 안입니다. 시·군 조례 한도는 더 낮을 수 있습니다.`
        : `${basis}은 ${params.zoning!.name}의 법정 한도를 넘습니다. 추진하려면 용도지역 변경이 필요합니다.`;

    // 토공비: 토공량을 실제로 계산했을 때만 낸다. ㎥당 22,000원(굴착·운반·성토·다짐)은 가정 단가
    const cf = params.cutFillState?.result;
    const earthworkCostKrw = cf ? Math.round((((cf.totalCutVolumeM3 || 0) + (cf.totalFillVolumeM3 || 0)) * 22000) / 10000000) / 10 : null;

    const siteName = site?.name || '지정한 부지';
    const briefingStatement =
      `[${siteName} 활용방안 검토]\n` +
      `• 부지 면적: ${safeArea.toLocaleString()}㎡ (약 ${siteAreaPyeong.toLocaleString()}평) | 용도지역: ${params.zoning?.name ?? '미확인'}\n` +
      `• 검토 모델: ${activeScenarioData.name} — ${activeScenarioData.description}\n` +
      `• 건폐율 ${achievedBcr}% / 용적률 ${achievedFar}% (${basis} 기준${params.zoning ? `, 법정 상한 ${legalMaxBcr}% / ${legalMaxFar}%` : ''})\n` +
      `• 검토 결과: ${summary}` +
      (earthworkCostKrw != null ? `\n• 부지정지 토공비: 약 ${earthworkCostKrw}억원 (㎥당 22,000원 가정)` : '');

    // 옥상 태양광 가정: 건축면적의 55%에 설치, 연 일사량 1,350kWh/㎡, 효율 18%, 배출계수 0.466, 165원/kWh
    // 3D 옥상 일조권 & 신재생에너지 발전 잠재량 산출
    const plannedFootprint = safeArea * (activeScenarioData.plannedBcr / 100);
    const rooftopSolarAreaSqm = Math.round(plannedFootprint * 0.55);
    const annualGenerationMwh = Math.round((rooftopSolarAreaSqm * 1350 * 0.18) / 1000);
    const carbonReductionTons = Math.round(annualGenerationMwh * 0.466);
    const annualRevenueKrw = Math.round(((annualGenerationMwh * 165000) / 100000000) * 10) / 10;

    const solarPotential = {
      rooftopSolarAreaSqm,
      annualGenerationMwh,
      carbonReductionTons,
      annualRevenueKrw,
    };

    return {
      siteAreaSqm: safeArea,
      siteAreaPyeong,
      totalFootprintSqm,
      totalGrossFloorAreaSqm,
      achievedBcr,
      legalMaxBcr,
      achievedFar,
      legalMaxFar,
      compliance,
      summary,

      selectedScenario: currentScenario,
      scenarios,
      activeScenarioData,
      earthworkCostKrw,
      briefingStatement,
      solarPotential,
    };
  }

  /**
   * [군 유휴부지 복합 3D 마스터플랜 원클릭 자동 배치 생성기]
   * 시나리오에 맞는 핵심 3D 시설물(R&D 타워, 스마트 아파트, 물류 데포, 헬리패드 등)을
   * 부지 경계 내부에 최적의 축선과 이격거리로 자동 배치
   */
  public static generateMasterplanFacilities(
    siteId?: string | null,
    scenario: RedevelopmentScenarioType = 'defense_valley'
  ): PlacedFacility3D[] {
    const site = getGangwon18MilitarySiteById(siteId || 'wj-1st-logistics');
    const center = site?.center || [127.9258, 37.3422];
    const now = Date.now();

    const result: PlacedFacility3D[] = [];

    if (scenario === 'defense_valley') {
      // 1. 중앙 첨단 국방 R&D 타워 (본관)
      result.push({
        id: `mp-def-tower1-${now}`,
        presetId: 'defense_rd_tower',
        name: '첨단 국방 AI·드론 R&D 타워 (본관)',
        coords: [center[0] - 0.0008, center[1] + 0.0006],
        elevation: 142.0,
        rotationY: 15,
        scale: 1.2,
        heightMeters: 38.4,
        createdAt: now,
      });

      // 2. 민군 융합 벤처 보육타워 (별관)
      result.push({
        id: `mp-def-tower2-${now}`,
        presetId: 'defense_rd_tower',
        name: '민군 융합 방위산업 창업보육관',
        coords: [center[0] + 0.0010, center[1] + 0.0006],
        elevation: 142.0,
        rotationY: 345,
        scale: 1.1,
        heightMeters: 35.2,
        createdAt: now,
      });

      // 3. 국방 무인기/UAV 실증 비상 헬리패드
      result.push({
        id: `mp-def-helipad-${now}`,
        presetId: 'helipad_base',
        name: 'UAV·드론 실증 시험 이착륙장 (H)',
        coords: [center[0] - 0.0014, center[1] - 0.0007],
        elevation: 142.0,
        rotationY: 0,
        scale: 1.3,
        heightMeters: 1.5,
        createdAt: now,
      });

      // 4. 전략 국방 군수 보급 테스트 데포
      result.push({
        id: `mp-def-depot-${now}`,
        presetId: 'logistics_depot',
        name: '첨단 군수 물자 스마트 시험창고',
        coords: [center[0] + 0.0012, center[1] - 0.0007],
        elevation: 142.0,
        rotationY: 105,
        scale: 1.0,
        heightMeters: 13.0,
        createdAt: now,
      });

      // 5. 360도 레이더 관측 감시탑
      result.push({
        id: `mp-def-tower-${now}`,
        presetId: 'watch_tower',
        name: '외곽 대드론 레이더 감시타워',
        coords: [center[0] + 0.0018, center[1] + 0.0012],
        elevation: 142.0,
        rotationY: 45,
        scale: 1.0,
        heightMeters: 15.0,
        createdAt: now,
      });

      // 6. 민군 융합 종합 행정 지원센터
      result.push({
        id: `mp-def-hq-${now}`,
        presetId: 'barracks_hq',
        name: '국방벤처 종합 행정 지원센터',
        coords: [center[0], center[1] - 0.0010],
        elevation: 142.0,
        rotationY: 0,
        scale: 1.1,
        heightMeters: 10.5,
        createdAt: now,
      });
    } else if (scenario === 'smart_town') {
      // 1. 공공지원 스마트아파트 주동 101동
      result.push({
        id: `mp-st-apt1-${now}`,
        presetId: 'defense_rd_tower',
        name: '스마트타운 101동 (청년·신혼 주거)',
        coords: [center[0] - 0.0012, center[1] + 0.0008],
        elevation: 142.0,
        rotationY: 10,
        scale: 1.3,
        heightMeters: 48.0,
        createdAt: now,
      });

      // 2. 스마트아파트 주동 102동
      result.push({
        id: `mp-st-apt2-${now}`,
        presetId: 'defense_rd_tower',
        name: '스마트타운 102동 (공공임대 주동)',
        coords: [center[0] + 0.0010, center[1] + 0.0008],
        elevation: 142.0,
        rotationY: 350,
        scale: 1.3,
        heightMeters: 48.0,
        createdAt: now,
      });

      // 3. 복합 행정복지타운 & 도서관
      result.push({
        id: `mp-st-hq-${now}`,
        presetId: 'barracks_hq',
        name: '영서권 복합 문화체육 커뮤니티센터',
        coords: [center[0], center[1] - 0.0006],
        elevation: 142.0,
        rotationY: 0,
        scale: 1.2,
        heightMeters: 12.0,
        createdAt: now,
      });

      // 4. 주민 비상 헬리패드
      result.push({
        id: `mp-st-helipad-${now}`,
        presetId: 'helipad_base',
        name: '응급의료 닥터헬기 전용 헬리패드',
        coords: [center[0] - 0.0015, center[1] - 0.0009],
        elevation: 142.0,
        rotationY: 0,
        scale: 1.2,
        heightMeters: 1.2,
        createdAt: now,
      });
    } else {
      // eco_logistics
      // 1. 메인 AI 스마트 풀필먼트 물류센터
      result.push({
        id: `mp-eco-depot1-${now}`,
        presetId: 'logistics_depot',
        name: '친환경 스마트 풀필먼트 물류센터 1관',
        coords: [center[0] - 0.0010, center[1] + 0.0005],
        elevation: 142.0,
        rotationY: 0,
        scale: 1.4,
        heightMeters: 18.0,
        createdAt: now,
      });

      // 2. 콜드체인 특수물류 전용창고
      result.push({
        id: `mp-eco-depot2-${now}`,
        presetId: 'logistics_depot',
        name: '영서권 의약·신선식품 콜드체인 물류센터',
        coords: [center[0] + 0.0012, center[1] + 0.0005],
        elevation: 142.0,
        rotationY: 180,
        scale: 1.3,
        heightMeters: 16.0,
        createdAt: now,
      });

      // 3. 관제 및 운영 통합본부 타워
      result.push({
        id: `mp-eco-tower-${now}`,
        presetId: 'defense_rd_tower',
        name: '스마트 물류 관제 & 에너지 허브 타워',
        coords: [center[0], center[1] - 0.0007],
        elevation: 142.0,
        rotationY: 0,
        scale: 1.0,
        heightMeters: 28.0,
        createdAt: now,
      });

      // 4. 항공 화물 드론 배송 헬리패드
      result.push({
        id: `mp-eco-helipad-${now}`,
        presetId: 'helipad_base',
        name: '화물 드론 라스트마일 허브 헬리패드',
        coords: [center[0] - 0.0016, center[1] - 0.0008],
        elevation: 142.0,
        rotationY: 0,
        scale: 1.2,
        heightMeters: 1.2,
        createdAt: now,
      });
    }

    return result;
  }
}
