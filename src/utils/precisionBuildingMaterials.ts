/**
 * utils/precisionBuildingMaterials.ts
 *
 * [GeoBrief 3D 1단계: 16종 독립 건축 Material 배열 & 고해상도 CanvasTexture 엔진]
 *
 * 브이월드(V-World 3D) 실제 외관을 기반으로 16개의 독립된 MeshStandardMaterial 및
 * 4개의 전용 건축 구조물(측벽, 기단부, 간판, 포치) Material 배열을 생성합니다.
 *
 * 각 텍스처는 1베이(3.2m) × 1층고(3.0m) 규격의 고해상도 타일로 생성되며,
 * Three.js RepeatWrapping을 통해 건물 외벽 전체에 오차 없이 일대일 타일링됩니다.
 */

import * as THREE from 'three';
import { INDUSTRIAL_SLOT, hasSteelPanelWalls, industrialTint, isIndustrialBuilding } from '@/components/Map/industrialFacade';
import { matchVWorldPaletteOklab } from '@/lib/vendor/vworldOpenSourceSuite';

export interface BuildingStyleAssignment {
  category: 'apartment' | 'commercial' | 'public' | 'villa' | 'industrial';
  facadeSlot: number; // 0..15
  sideWallSlot: number; // 16
  podiumSlot: number; // 17
  signboardSlot: number; // 18
  porchSlot: number; // 19
  roofType: 'urethane' | 'concrete' | 'gabled' | 'zinc';
  wallColorRgb: [number, number, number];
  roofColorRgb: [number, number, number];
  parapetColorRgb: [number, number, number];
  penthouseColorRgb: [number, number, number];
}

import {
  VWorldReaRenderer,
} from '@/lib/vendor/vworldReaRenderer';

import {
  SEOUL_ROOFTOP_COLORS,
  assignSeoulRooftopStyle,
  getSeoulGradeRooftopMaterial,
  getSeoulGradeRooftopTexture,
} from '@/lib/vendor/seoulGradeRooftopEngine';
import { getSeoulGradeBuildingMaterials } from '@/lib/vendor/seoulGradeFacadeAtlas';
import {
  getGangwonSeoulGradeMaterials,
  classifyGangwonSeoulBuildingStyle,
} from '@/lib/vendor/gangwonSeoulGradeAtlas';

import {
  getScenarioBuildingMaterials,
  getScenarioRooftopPbrMaterial,
  GLOBAL_SCENARIO_MATERIALS,
  GLOBAL_VWORLD_MATERIALS,
  getVWorldBuildingMaterials,
} from '@/lib/vendor/scenarioTexturePipeline';
import {
  getVWorldRea16Materials,
  getVWorldReaAllMaterials,
  getVWorldReaRooftopMaterials,
  getVWorldReaParapetMaterial,
  getVWorldReaPenthouseMaterial,
  classifyVWorldReaBuildingStyle,
  buildVWorldMultiPartGeometry,
  composeVWorldBuildingMesh,
  GLOBAL_VWORLD_REA_MATERIALS,
  VWORLD_REA_ROOF_COLORS,
  VWORLD_REA_16_PALETTE,
} from '@/lib/vendor/vworldReaComposer';

export {
  SEOUL_ROOFTOP_COLORS,
  assignSeoulRooftopStyle,
  getSeoulGradeRooftopMaterial,
  getSeoulGradeRooftopTexture,
  getSeoulGradeBuildingMaterials,
  getGangwonSeoulGradeMaterials,
  classifyGangwonSeoulBuildingStyle,
  getScenarioBuildingMaterials,
  getScenarioRooftopPbrMaterial,
  GLOBAL_SCENARIO_MATERIALS,
  GLOBAL_VWORLD_MATERIALS,
  getVWorldBuildingMaterials,
  getVWorldRea16Materials,
  getVWorldReaAllMaterials,
  getVWorldReaRooftopMaterials,
  getVWorldReaParapetMaterial,
  getVWorldReaPenthouseMaterial,
  classifyVWorldReaBuildingStyle,
  buildVWorldMultiPartGeometry,
  composeVWorldBuildingMesh,
  GLOBAL_VWORLD_REA_MATERIALS,
  VWORLD_REA_ROOF_COLORS,
  VWORLD_REA_16_PALETTE,
};

// 옥상 4대 실측 컬러 및 서울 실사 옥상 디테일 컬러 정의
export const ROOF_COLORS = {
  urethaneGreen: SEOUL_ROOFTOP_COLORS.urethaneClassicMint, // #40916c (50% 우레탄 녹색)
  concreteSlab: SEOUL_ROOFTOP_COLORS.concreteSlabLight,    // #cbd5e1 (30% 콘크리트 슬래브)
  terracottaTile: SEOUL_ROOFTOP_COLORS.terracottaClayDeep, // #7c2d12 (15% 테라코타 기와)
  blueSlate: SEOUL_ROOFTOP_COLORS.cobaltBlueDeep,          // #1d4ed8 (5% 코발트 블루)
  zincBlue: SEOUL_ROOFTOP_COLORS.cobaltBlueVivid,          // #2563eb
  parapetGray: SEOUL_ROOFTOP_COLORS.parapetWhiteConcrete,  // #e2e8f0 밝은 콘크리트 난간
  penthouseCore: SEOUL_ROOFTOP_COLORS.penthouseCoreGray,   // #94a3b8 옥탑 코어
  // 옥상 디테일(태양광 패널, 물탱크, 옥상 정원, 박공벽) 컬러 (Mat 17 밝은 콘크리트 텍스처 승산 보정)
  solarCell: [0.18, 0.38, 0.72] as [number, number, number],
  solarFrame: [0.82, 0.86, 0.90] as [number, number, number],
  waterTankBlue: [0.16, 0.62, 0.96] as [number, number, number],
  waterTankSilver: [0.86, 0.90, 0.94] as [number, number, number],
  lawnGreen: [0.34, 0.74, 0.42] as [number, number, number],
  woodDeck: [0.76, 0.56, 0.38] as [number, number, number],
  gableWall: [0.95, 0.96, 0.98] as [number, number, number], // 밝은 콘크리트 박공벽
};

/**
 * 건물 속성 및 해시를 기반으로 16개 스타일 중 최적 스타일 배분 (VWorldReaRenderer 마스터 동기화)
 */
function apartmentComplexHash(featProps: Record<string, any>, centerLngLat: [number, number] | undefined, fallback: number): number {
  const name = String(featProps.buld_nm || featProps.bldNm || featProps.name || '')
    .replace(/\s*(제?\s*\d+\s*동|[가-하]동)\s*$/, '')
    .trim();
  let key = name.length >= 2 && !/^\d+$/.test(name) ? name : '';
  if (!key && centerLngLat) key = `${Math.floor(centerLngLat[0] / 0.0017)}_${Math.floor(centerLngLat[1] / 0.00135)}`;
  if (!key) return fallback;
  let h = 2166136261;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 16777619);
  return Math.abs(h);
}

export function classifyBuildingStyle(
  featProps: Record<string, any> = {},
  seed: number,
  areaSqm: number,
  height: number,
  centerLngLat?: [number, number]
): BuildingStyleAssignment {
  // 공장·창고는 골강판 패널 외벽(간판·발코니 없음)
  if (isIndustrialBuilding(featProps, areaSqm) || hasSteelPanelWalls(featProps)) {
    const tint = industrialTint(seed);
    return {
      category: 'industrial',
      facadeSlot: INDUSTRIAL_SLOT,
      sideWallSlot: INDUSTRIAL_SLOT,
      podiumSlot: INDUSTRIAL_SLOT,
      signboardSlot: INDUSTRIAL_SLOT,
      porchSlot: INDUSTRIAL_SLOT,
      roofType: 'concrete',
      wallColorRgb: tint,
      roofColorRgb: [1.0, 1.0, 1.0],
      parapetColorRgb: tint,
      penthouseColorRgb: tint,
    };
  }
  const reaStyle = VWorldReaRenderer.classifyBuildingStyle(featProps, seed, areaSqm, height, centerLngLat);
  const absSeed = Math.abs(seed);
  // [V-World 3D 텍스처×버텍스컬러 이중 암화 버그 제거]
  // Mat 16..21 텍스처가 이미 고유 색상(우레탄 그린/콘크리트/기와/블루강판)을 보유하고 있으므로
  // 정점 색상은 순백색 [1,1,1] 기반 미세 명도 차이만 부여하여 본래 색상이 100% 화사하게 발색되도록 보정
  const VWORLD_ROOF_PALETTE: ReadonlyArray<{ roofType: 'urethane' | 'concrete' | 'gabled' | 'zinc'; rgb: [number, number, number]; tint: [number, number, number] }> = [
    { roofType: 'urethane', rgb: [0.21, 0.41, 0.33], tint: [0.94, 1.0, 0.96] },
    { roofType: 'concrete', rgb: [0.62, 0.64, 0.67], tint: [0.98, 0.99, 1.0] },
    { roofType: 'gabled', rgb: [0.49, 0.25, 0.17], tint: [1.0, 0.94, 0.92] },
    { roofType: 'zinc', rgb: [0.18, 0.35, 0.55], tint: [0.93, 0.96, 1.0] },
  ];

  const rawRoofHex = String(featProps.roofColor || featProps.roofColour || '').trim();
  let roofColorRgb: [number, number, number] = [1.0, 1.0, 1.0];
  if (/^#[0-9a-fA-F]{6}$/.test(rawRoofHex)) {
    const r = parseInt(rawRoofHex.slice(1, 3), 16) / 255;
    const g = parseInt(rawRoofHex.slice(3, 5), 16) / 255;
    const b = parseInt(rawRoofHex.slice(5, 7), 16) / 255;
    roofColorRgb = matchVWorldPaletteOklab([r, g, b], VWORLD_ROOF_PALETTE).tint;
  }

  // 아파트 측벽 동 번호 배분: 101동(slot 4), 102동(slot 14), 201동(slot 15)
  const sideWallSlots = [4, 14, 15];
  const sideWallSlot = sideWallSlots[absSeed % 3];

  // 상가 1층 포디움 간판 슬롯: 7(편의점), 8(약국/베이커리), 9(카페)
  const commercialPodiumSlot = 7 + (absSeed % 3);

  // 상가 기준층: 5(화강석), 6(적벽돌) - 간판 없음!
  const commercialFacadeSlot = 5 + (absSeed % 2);

  // 공공기관: 10(블루), 11(에메랄드) 커튼월
  const publicFacadeSlot = 10 + (absSeed % 2);

  // 빌라: 12(적벽돌), 13(스타코)
  const villaFacadeSlot = 12 + (absSeed % 2);

  // 건물통합정보의 실제 구조(벽돌·조적·블록 / 철근콘크리트 / 목구조)로 외벽재를 고른다. 구조 미기재(약 44%)는 예전처럼 무작위.
  const strct = String(featProps.strct || '');
  const isMasonry = /벽돌|조적|블록/.test(strct);
  const isConcrete = /콘크리트/.test(strct);
  const isWood = /목구조|통나무/.test(strct);
  let facadeSlot = reaStyle.slot;
  let podiumSlot = 0;

  if (reaStyle.category === 'apartment') {
    // 한 단지는 같은 외벽을 쓴다: 동마다 무작위로 고르면 단지 안 동들이 제각각이었다.
    // 단지명(동 번호 제외) 또는 약 150m 격자로 단지를 묶어 외벽을 고른다(0..3 발코니 샤시).
    facadeSlot = apartmentComplexHash(featProps, centerLngLat, absSeed) % 4;
    podiumSlot = facadeSlot;
  } else if (reaStyle.category === 'commercial') {
    // 높이별 외벽재: 저층 상가는 스타코가 흔하고, 20m 이상 업무 빌딩은 유리 커튼월이 많다
    if (height >= 20) {
      facadeSlot = [5, 10, 11][absSeed % 3]; // 화강석 / 블루·에메랄드 커튼월
    } else if (height <= 10) {
      facadeSlot = isMasonry ? 6 : isConcrete ? [5, 13][absSeed % 2] : [5, 6, 13][absSeed % 3]; // 화강석 / 적벽돌 / 스타코
    } else {
      facadeSlot = commercialFacadeSlot; // 5..6 (오피스 창호)
    }
    podiumSlot = commercialPodiumSlot; // 7..9 (1층 간판 쇼윈도)
  } else if (reaStyle.category === 'public') {
    facadeSlot = publicFacadeSlot; // 10..11
    podiumSlot = 10;

  } else {
    facadeSlot = isMasonry ? 12 : isConcrete || isWood ? 13 : villaFacadeSlot; // 12 적벽돌, 13 스타코
    // 1층도 같은 외벽재로(예전엔 항상 적벽돌이라 1~2층 주택 대부분이 벽돌로 보였다)
    // 단, 건축물대장상 근린생활시설(1·2종, 03000·04000)은 데이터 분류가 '주거'로 붙어 있어도(삼척 시내 58%)
    // 실제로는 1층이 가게이므로 쇼윈도·간판 1층을 쓴다.
    const bdtyp = String(featProps.bdtyp_cd || '');
    const purps = `${featProps.main_purps_cd_nm || ''} ${featProps.main_purps_nm || ''}`;
    const isNeighborhoodShop = bdtyp === '03000' || bdtyp === '04000' || purps.includes('근린생활');
    // 근생이 아니면 1층은 현관문이 있는 같은 외벽(24 적벽돌 / 25 스타코)
    podiumSlot = isNeighborhoodShop ? commercialPodiumSlot : facadeSlot === 12 ? 24 : 25;
  }

  // 학교·관공서는 대부분 도장 벽(크림·흰색)이나 화강석이고 유리 커튼월·상가 창호는 드물다.
  // 데이터 분류가 상업(commercial)으로 잘못 붙은 교사동도 있어 분류와 무관하게 이름·용도로 판단한다(아파트 제외).
  const pubText = `${featProps.name || featProps.buld_nm || ''} ${featProps.main_purps_cd_nm || featProps.main_purps_nm || ''}`;
  if (reaStyle.category !== 'apartment' && /학교|교육연구|유치원|어린이집|노유자|주민센터|행정복지|파출소|지구대|우체국|도서관|청사/.test(pubText)) {
    facadeSlot = absSeed % 3 === 0 ? 5 : 13; // 화강석 1/3, 스타코 2/3
    podiumSlot = facadeSlot;
  }

  // [craft-anything 기반 건물별 고유 외벽 파스텔/스톤 틴트 팔레트]
  // 동일 슬롯 내에서도 건물마다 색온도와 명도가 자연스럽게 달라져 획일화된 박스군 해소
  const APT_TINTS: [number, number, number][] = [
    [1.00, 0.99, 0.97], // 크림 화이트
    [0.93, 0.95, 0.98], // 쿨 실버
    [0.98, 0.92, 0.85], // 웜 베이지
    [0.89, 0.94, 0.95], // 스카이 민트 그레이
    [0.96, 0.93, 0.89], // 라이트 샌드스톤
    [0.97, 0.90, 0.84], // 연살구(90년대 주공·저층 단지)
  ];
  const COM_TINTS: [number, number, number][] = [
    [1.00, 0.98, 0.95], // 아이보리 화강석
    [0.92, 0.94, 0.98], // 블루 스틸 그레이
    [0.98, 0.91, 0.86], // 웜 테라코타 틴트
    [0.90, 0.92, 0.90], // 모던 슬레이트
  ];
  const VILLA_TINTS: [number, number, number][] = [
    [1.00, 0.96, 0.92], // 웜 브릭
    [0.96, 0.95, 0.90], // 라임스톤 크림
    [0.94, 0.96, 0.98], // 화이트 스타코
    [0.99, 0.92, 0.86], // 살구빛 테라코타
    // 다세대·단독주택에 흔한 도장·석재 색(위 4종은 거의 흰색이라 동네 전체가 같은 색으로 보였다)
    [0.93, 0.87, 0.77], // 베이지 도장
    [0.84, 0.86, 0.86], // 회색 석재 타일
    [0.98, 0.87, 0.84], // 연분홍 도장
    [0.86, 0.91, 0.85], // 연녹회색 도장
  ];
  const PUB_TINTS: [number, number, number][] = [
    [0.96, 0.99, 1.00], // 클린 글래스 블루
    [0.94, 0.98, 0.96], // 에메랄드 글래스
    [0.98, 0.98, 0.99], // 실버 커튼월
  ];

  // 도장·스타코 벽(13)은 바탕이 밝은 중성색이라 여기서 실제 도장색 폭을 준다
  const STUCCO_TINTS: [number, number, number][] = [
    [1.00, 0.99, 0.96], // 흰색
    [0.96, 0.88, 0.74], // 크림
    [0.86, 0.72, 0.56], // 황토
    [0.76, 0.77, 0.78], // 회색
    [0.94, 0.77, 0.66], // 살구
    [0.80, 0.86, 0.80], // 연녹
    [0.88, 0.84, 0.78], // 베이지 회색
  ];

  const wallTintPool =
    facadeSlot === 13
      ? STUCCO_TINTS
      : reaStyle.category === 'apartment'
      ? APT_TINTS
      : reaStyle.category === 'commercial'
      ? COM_TINTS
      : reaStyle.category === 'public'
      ? PUB_TINTS
      : VILLA_TINTS;
  // 아파트 색조도 단지 단위로 고른다(외벽 슬롯과 다른 해시 비트를 써서 조합이 다양해지게)
  const tintSeed = reaStyle.category === 'apartment' ? Math.floor(apartmentComplexHash(featProps, centerLngLat, absSeed) / 4) : absSeed;
  const baseTint = wallTintPool[tintSeed % wallTintPool.length];
  // 사용승인 1990년 이전 건물은 외벽이 바래고 때가 타 조금 어둡고 누렇게, 2010년 이후는 깨끗하게
  const year = Number(featProps.useYear) || 0;
  const age = year > 0 && year < 1990 ? [0.88, 0.86, 0.82] : year >= 2010 ? [1.02, 1.02, 1.02] : [1, 1, 1];
  const wallColorRgb: [number, number, number] = [baseTint[0] * age[0], baseTint[1] * age[1], baseTint[2] * age[2]];

  return {
    category: reaStyle.category === 'apartment' ? 'apartment' : reaStyle.category === 'commercial' ? 'commercial' : reaStyle.category === 'public' ? 'public' : 'villa',
    facadeSlot,
    sideWallSlot: reaStyle.category === 'apartment' ? sideWallSlot : facadeSlot,
    podiumSlot,
    signboardSlot: commercialPodiumSlot,
    porchSlot: 0,
    // 아파트 옥상은 실제로 회색 콘크리트·녹색 우레탄 방수가 대부분이다. 파란 강판은 항공사진과 어긋나 콘크리트로 바꾼다.
    roofType: reaStyle.category === 'apartment' && reaStyle.roofType === 'zinc' ? 'concrete' : reaStyle.roofType,
    wallColorRgb,
    roofColorRgb,
    parapetColorRgb: [0.98, 0.99, 1.0],
    penthouseColorRgb: [0.96, 0.97, 0.99],
  };
}

// ---------------------------------------------------------------------------
// 16종 독립 고해상도 캔버스 텍스처 드로잉 엔진 (512×512)
// ---------------------------------------------------------------------------

function createOffscreenCanvas(width: number, height: number): HTMLCanvasElement {
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
  }
  return { width, height } as any;
}

/**
 * Slot 0: 크림 화이트 + 민트빛 발코니 유리창 + 브라운 기단
 */
function drawSlot0_AptCreamWhiteMint(ctx: CanvasRenderingContext2D, s: number): void {
  // 외벽 바탕 크림 화이트
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, s, s);

  // 상단 슬래브 음영선
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(0, 0, s, s * 0.08);

  // 좌우 벽체 마진 & 창문 영역 (중앙 70% 너비, 65% 높이)
  const wx = s * 0.15;
  const wy = s * 0.18;
  const ww = s * 0.70;
  const wh = s * 0.68;

  // 창틀 백색 하이샤시
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.strokeRect(wx - 4, wy - 4, ww + 8, wh + 8);

  // 민트빛 발코니 통유리창
  ctx.fillStyle = '#102a28';
  ctx.fillRect(wx, wy, ww, wh);

  // 상단 유리 반사 그라데이션
  const glassGrad = ctx.createLinearGradient(wx, wy, wx, wy + wh * 0.5);
  glassGrad.addColorStop(0, '#5eead4');
  glassGrad.addColorStop(1, '#0f766e');
  ctx.fillStyle = glassGrad;
  ctx.fillRect(wx, wy, ww, wh * 0.5);

  // 중앙 멀리언(Mullion) 프레임
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(wx + ww * 0.5 - 3, wy, 6, wh);

  // 하단 발코니 안전 난간 살 (철제 그릴)
  const railY = wy + wh * 0.55;
  const railH = wh * 0.45;
  ctx.fillStyle = 'rgba(241, 245, 249, 0.45)';
  ctx.fillRect(wx, railY, ww, railH);
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  const barCount = 6;
  for (let i = 1; i < barCount; i++) {
    const bx = wx + (ww / barCount) * i;
    ctx.beginPath();
    ctx.moveTo(bx, railY);
    ctx.lineTo(bx, wy + wh);
    ctx.stroke();
  }

  // 창문 하단 실외기 그릴 박스 (좌측 하단)
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(wx + 10, wy + wh - 22, ww * 0.35, 18);
  ctx.strokeStyle = '#64748b';
  ctx.lineWidth = 1.5;
  ctx.strokeRect(wx + 10, wy + wh - 22, ww * 0.35, 18);
}

/**
 * Slot 1: 소프트 베이지 + 다크차콜 창틀 + 테라코타 포인트
 */
function drawSlot1_AptSoftBeigeCharcoal(ctx: CanvasRenderingContext2D, s: number): void {
  // 소프트 베이지 바탕
  ctx.fillStyle = '#f5f5f4';
  ctx.fillRect(0, 0, s, s);

  // 우측 수직 테라코타 포인트 밴드
  ctx.fillStyle = '#9a3412';
  ctx.fillRect(s * 0.82, 0, s * 0.18, s);

  // 창문 영역
  const wx = s * 0.10;
  const wy = s * 0.16;
  const ww = s * 0.66;
  const wh = s * 0.70;

  // 다크차콜 알루미늄 창틀
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(wx - 5, wy - 5, ww + 10, wh + 10);

  // 틴티드 유리
  const gGrad = ctx.createLinearGradient(wx, wy, wx + ww, wy + wh);
  gGrad.addColorStop(0, '#38bdf8');
  gGrad.addColorStop(1, '#0f172a');
  ctx.fillStyle = gGrad;
  ctx.fillRect(wx, wy, ww, wh);

  // 3단 분할 수직 프레임
  ctx.fillStyle = '#334155';
  ctx.fillRect(wx + ww * 0.33, wy, 4, wh);
  ctx.fillRect(wx + ww * 0.66, wy, 4, wh);

  // 발코니 하부 그레이 패널
  ctx.fillStyle = '#e7e5e4';
  ctx.fillRect(wx, wy + wh * 0.55, ww, wh * 0.45);
  ctx.strokeStyle = '#a8a29e';
  ctx.lineWidth = 2;
  ctx.strokeRect(wx, wy + wh * 0.55, ww, wh * 0.45);
}

/**
 * Slot 2: 라이트 웜그레이 + 네이비 수직 라인
 */
function drawSlot2_AptWarmGrayNavy(ctx: CanvasRenderingContext2D, s: number): void {
  // 라이트 웜그레이 바탕
  ctx.fillStyle = '#e2e8f0';
  ctx.fillRect(0, 0, s, s);

  // 좌측 네이비 타워 라인
  ctx.fillStyle = '#1e3a8a';
  ctx.fillRect(0, 0, s * 0.14, s);

  // 통창 영역
  const wx = s * 0.22;
  const wy = s * 0.15;
  const ww = s * 0.68;
  const wh = s * 0.72;

  // 창틀
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);

  // 스카이블루 반사 유리
  const gGrad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
  gGrad.addColorStop(0, '#7dd3fc');
  gGrad.addColorStop(1, '#1e293b');
  ctx.fillStyle = gGrad;
  ctx.fillRect(wx, wy, ww, wh);

  // 가로 통창 분할선
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(wx, wy + wh * 0.4);
  ctx.lineTo(wx + ww, wy + wh * 0.4);
  ctx.stroke();

  // 안전 유리 난간
  ctx.fillStyle = 'rgba(125, 211, 252, 0.4)';
  ctx.fillRect(wx, wy + wh * 0.6, ww, wh * 0.4);
}

/**
 * Slot 3: 아이보리 판상형 + 복도식 격자창
 */
function drawSlot3_AptIvoryCorridor(ctx: CanvasRenderingContext2D, s: number): void {
  // 부드러운 아이보리
  ctx.fillStyle = '#fefce8';
  ctx.fillRect(0, 0, s, s);

  // 복도식 2분할 창문
  const w = s * 0.36;
  const h = s * 0.65;
  const y = s * 0.18;

  for (let k = 0; k < 2; k++) {
    const x = s * 0.10 + k * (w + s * 0.08);
    // 알루미늄 샤시 프레임
    ctx.fillStyle = '#94a3b8';
    ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
    // 유리
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x, y, w, h);
    // 십자 격자창
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(x + w * 0.5, y);
    ctx.lineTo(x + w * 0.5, y + h);
    ctx.moveTo(x, y + h * 0.5);
    ctx.lineTo(x + w, y + h * 0.5);
    ctx.stroke();
  }
}

/**
 * Slot 4: 주상복합 하이엔드 블루그레이 커튼월
 */
function drawSlot4_AptHighEndCurtainWall(ctx: CanvasRenderingContext2D, s: number): void {
  // 다크 블루그레이 바탕
  ctx.fillStyle = '#334155';
  ctx.fillRect(0, 0, s, s);

  // 전면 미러 글라스 커튼월
  const gGrad = ctx.createLinearGradient(0, 0, s, s);
  gGrad.addColorStop(0, '#38bdf8');
  gGrad.addColorStop(0.5, '#0284c7');
  gGrad.addColorStop(1, '#0f172a');
  ctx.fillStyle = gGrad;
  ctx.fillRect(s * 0.05, s * 0.05, s * 0.90, s * 0.90);

  // 메탈릭 수평/수직 멀리언 그리드
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 4;
  ctx.strokeRect(s * 0.05, s * 0.05, s * 0.90, s * 0.90);
  ctx.beginPath();
  ctx.moveTo(s * 0.5, s * 0.05);
  ctx.lineTo(s * 0.5, s * 0.95);
  ctx.moveTo(s * 0.05, s * 0.5);
  ctx.lineTo(s * 0.95, s * 0.5);
  ctx.stroke();
}

/**
 * Slot 5: 베이지 화강석 + 컬러 간판 패치 상가
 */
function drawSlot5_CommGraniteColorSign(ctx: CanvasRenderingContext2D, s: number): void {
  // 베이지 화강석 줄눈 패턴
  ctx.fillStyle = '#e7e5e4';
  ctx.fillRect(0, 0, s, s);

  ctx.strokeStyle = '#d6d3d1';
  ctx.lineWidth = 2;
  ctx.strokeRect(4, 4, s - 8, s - 8);

  // 상단 컬러 가로 간판 패치 (빨강/파랑 원색)
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(s * 0.08, s * 0.08, s * 0.84, s * 0.22);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(s * 0.15, s * 0.14, s * 0.25, s * 0.10);
  ctx.fillRect(s * 0.50, s * 0.14, s * 0.35, s * 0.10);

  // 하단 쇼윈도 통유리
  const wx = s * 0.10;
  const wy = s * 0.38;
  const ww = s * 0.80;
  const wh = s * 0.54;

  ctx.fillStyle = '#0f172a';
  ctx.fillRect(wx, wy, ww, wh);
  const gGrad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
  gGrad.addColorStop(0, '#38bdf8');
  gGrad.addColorStop(1, '#0284c7');
  ctx.fillStyle = gGrad;
  ctx.fillRect(wx + 3, wy + 3, ww - 6, wh - 6);
}

/**
 * Slot 6: 붉은 치장벽돌 상가주택
 */
function drawSlot6_CommRedBrickCommercial(ctx: CanvasRenderingContext2D, s: number): void {
  // 붉은 치장벽돌 바탕
  ctx.fillStyle = '#8c3b2b';
  ctx.fillRect(0, 0, s, s);

  // 벽돌 줄눈 텍스처
  ctx.strokeStyle = '#6c2b1e';
  ctx.lineWidth = 1.5;
  const rowH = s / 8;
  for (let y = rowH; y < s; y += rowH) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(s, y);
    ctx.stroke();
  }

  // 백색 창호와 짙은 유리
  const wx = s * 0.20;
  const wy = s * 0.22;
  const ww = s * 0.60;
  const wh = s * 0.62;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(wx, wy, ww, wh);

  // 창문 십자 프레임
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(wx + ww * 0.5 - 2, wy, 4, wh);
  ctx.fillRect(wx, wy + wh * 0.5 - 2, ww, 4);
}

/**
 * Slot 7: 다크 차콜 모던 메탈 빌딩
 */
function drawSlot7_CommDarkMetalOffice(ctx: CanvasRenderingContext2D, s: number): void {
  // 다크 차콜 메탈 바탕
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, s, s);

  // 수직 알루미늄 루버 핀
  ctx.fillStyle = '#0f172a';
  for (let x = s * 0.05; x < s; x += s * 0.12) {
    ctx.fillRect(x, 0, 4, s);
  }

  // 브론즈 리플렉션 띠창
  const wy = s * 0.25;
  const wh = s * 0.50;
  const bGrad = ctx.createLinearGradient(0, wy, 0, wy + wh);
  bGrad.addColorStop(0, '#ca8a04');
  bGrad.addColorStop(1, '#0f172a');
  ctx.fillStyle = bGrad;
  ctx.fillRect(s * 0.08, wy, s * 0.84, wh);
}

/**
 * Slot 8: 브라운 파벽돌 근린상가
 */
function drawSlot8_CommBrownBrick(ctx: CanvasRenderingContext2D, s: number): void {
  // 브라운 파벽돌 바탕
  ctx.fillStyle = '#78350f';
  ctx.fillRect(0, 0, s, s);

  // 상단 사비석 베이지 띠장
  ctx.fillStyle = '#dcd4c6';
  ctx.fillRect(0, s * 0.08, s, s * 0.12);

  // 2개의 세로 창문
  const w = s * 0.32;
  const h = s * 0.58;
  const y = s * 0.28;

  for (let k = 0; k < 2; k++) {
    const x = s * 0.12 + k * (w + s * 0.12);
    ctx.fillStyle = '#1c1917';
    ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(x + 2, y + 2, w - 4, h * 0.4);
  }
}

/**
 * Slot 9: 화이트/블루 메디컬·학원 빌딩
 */
function drawSlot9_CommWhiteBlueMedical(ctx: CanvasRenderingContext2D, s: number): void {
  // 화이트 세라믹 패널
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, s, s);

  // 코발트블루 액센트 밴드
  ctx.fillStyle = '#2563eb';
  ctx.fillRect(s * 0.06, s * 0.08, s * 0.88, s * 0.14);

  // 대형 클리닉 와이드 통창
  const wx = s * 0.08;
  const wy = s * 0.30;
  const ww = s * 0.84;
  const wh = s * 0.60;

  ctx.fillStyle = '#0284c7';
  ctx.fillRect(wx, wy, ww, wh);

  // 백색 격자 프레임
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.strokeRect(wx, wy, ww, wh);
  ctx.beginPath();
  ctx.moveTo(wx + ww * 0.33, wy);
  ctx.lineTo(wx + ww * 0.33, wy + wh);
  ctx.moveTo(wx + ww * 0.66, wy);
  ctx.lineTo(wx + ww * 0.66, wy + wh);
  ctx.stroke();
}

/**
 * Slot 10: 반곡동 혁신도시 스카이블루 유리 커튼월 + 화강석 포디움
 */
function drawSlot10_GovSkyBlueGlassPodium(ctx: CanvasRenderingContext2D, s: number): void {
  // 밝은 화강석 프레임
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(0, 0, s, s);

  // 혁신도시 스카이블루 커튼월 타워
  const wx = s * 0.06;
  const wy = s * 0.06;
  const ww = s * 0.88;
  const wh = s * 0.88;

  const skyGrad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
  skyGrad.addColorStop(0, '#7dd3fc');
  skyGrad.addColorStop(0.6, '#38bdf8');
  skyGrad.addColorStop(1, '#0369a1');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(wx, wy, ww, wh);

  // 알루미늄 커튼월 수직/수평 멀리언 그리드 (3×3)
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.5;
  for (let i = 1; i <= 3; i++) {
    const gx = wx + (ww / 4) * i;
    ctx.beginPath();
    ctx.moveTo(gx, wy);
    ctx.lineTo(gx, wy + wh);
    ctx.stroke();

    const gy = wy + (wh / 4) * i;
    ctx.beginPath();
    ctx.moveTo(wx, gy);
    ctx.lineTo(wx + ww, gy);
    ctx.stroke();
  }
}

/**
 * Slot 11: 에메랄드 그린 유리 오피스
 */
function drawSlot11_GovEmeraldGreenOffice(ctx: CanvasRenderingContext2D, s: number): void {
  // 다크 알루미늄 프레임
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, s, s);

  // 에메랄드 그린 열선반사유리
  const emGrad = ctx.createLinearGradient(0, 0, s, s);
  emGrad.addColorStop(0, '#5eead4');
  emGrad.addColorStop(0.5, '#14b8a6');
  emGrad.addColorStop(1, '#042f2e');
  ctx.fillStyle = emGrad;
  ctx.fillRect(s * 0.08, s * 0.08, s * 0.84, s * 0.84);

  // 수평 멀리언 밴드
  ctx.fillStyle = '#475569';
  ctx.fillRect(s * 0.08, s * 0.48, s * 0.84, 6);
}

/**
 * Slot 12: 살구색/오렌지 테라코타 & 적벽돌 학교 교사동
 */
function drawSlot12_GovSchoolTerracotta(ctx: CanvasRenderingContext2D, s: number): void {
  // 오렌지 테라코타 벽돌
  ctx.fillStyle = '#ea580c';
  ctx.fillRect(0, 0, s, s);

  // 상단 백색 처마 밴드
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(0, 0, s, s * 0.12);

  // 2개의 대형 교실 창문
  const w = s * 0.38;
  const h = s * 0.62;
  const y = s * 0.22;

  for (let k = 0; k < 2; k++) {
    const x = s * 0.08 + k * (w + s * 0.08);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(x - 3, y - 3, w + 6, h + 6);
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(x, y, w, h);
    ctx.fillStyle = '#60a5fa';
    ctx.fillRect(x + 2, y + 2, w - 4, h * 0.5);
    // 십자 창살
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);
  }
}

/**
 * Slot 13: 적벽돌 다세대 빌라
 */
function drawSlot13_ResiRedBrickVilla(ctx: CanvasRenderingContext2D, s: number): void {
  // 적벽돌
  ctx.fillStyle = '#991b1b';
  ctx.fillRect(0, 0, s, s);

  // 백색 하이샤시 단창
  const wx = s * 0.22;
  const wy = s * 0.20;
  const ww = s * 0.56;
  const wh = s * 0.64;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(wx - 5, wy - 5, ww + 10, wh + 10);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(wx, wy, ww, wh);

  // 창살 및 방범창
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(wx + ww * 0.5, wy);
  ctx.lineTo(wx + ww * 0.5, wy + wh);
  ctx.stroke();

  // 하단 화강석 창대석(Sill)
  ctx.fillStyle = '#d6d3d1';
  ctx.fillRect(wx - 8, wy + wh + 2, ww + 16, 8);
}

/**
 * Slot 14: 크림 스타코 필로티 원룸
 */
function drawSlot14_ResiCreamPilotiStudio(ctx: CanvasRenderingContext2D, s: number): void {
  // 크림 스타코 바탕
  ctx.fillStyle = '#fef3c7';
  ctx.fillRect(0, 0, s, s);

  // 세로 슬릿 창문 (원룸 스타일)
  const wx = s * 0.30;
  const wy = s * 0.15;
  const ww = s * 0.40;
  const wh = s * 0.72;

  // 차콜 알루미늄 샤시
  ctx.fillStyle = '#334155';
  ctx.fillRect(wx - 4, wy - 4, ww + 8, wh + 8);
  ctx.fillStyle = '#0284c7';
  ctx.fillRect(wx, wy, ww, wh);
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(wx, wy + wh * 0.5, ww, wh * 0.5);
}

/**
 * Slot 15: 샌드 베이지 표준 병영막사
 */
function drawSlot15_ResiSandBeigeBarracks(ctx: CanvasRenderingContext2D, s: number): void {
  // 샌드 베이지 바탕
  ctx.fillStyle = '#d4b996';
  ctx.fillRect(0, 0, s, s);

  // 녹색 국방 테두리 몰딩
  ctx.fillStyle = '#3f6212';
  ctx.fillRect(0, 0, s, s * 0.10);
  ctx.fillRect(0, s * 0.90, s, s * 0.10);

  // 격자 내무반 창문
  const wx = s * 0.20;
  const wy = s * 0.25;
  const ww = s * 0.60;
  const wh = s * 0.52;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(wx - 3, wy - 3, ww + 6, wh + 6);
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(wx, wy, ww, wh);
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(wx + ww * 0.5, wy);
  ctx.lineTo(wx + ww * 0.5, wy + wh);
  ctx.stroke();
}

/**
 * Slot 16: 아파트 측벽 (창문 없는 매끈한 콘크리트 + 단지 브랜드 수직 줄눈 + 한국형 동 번호)
 */
function drawSlot16_AptSideWall(ctx: CanvasRenderingContext2D, s: number): void {
  // 매끈한 크림 콘크리트 바탕
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 0, s, s);

  // 중앙 굵은 브랜드 컬러 라인 (다크 네이비 & 오렌지/골드 띠)
  ctx.fillStyle = '#1e3a8a';
  ctx.fillRect(s * 0.38, 0, s * 0.18, s);
  ctx.fillStyle = '#ea580c';
  ctx.fillRect(s * 0.56, 0, s * 0.04, s);

  // 미세한 콘크리트 패널 줄눈
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(0, s * 0.5);
  ctx.lineTo(s, s * 0.5);
  ctx.stroke();

  // [V-World 실사화] 한국형 아파트 측벽 대형 동 번호 (101동) 배지
  ctx.save();
  ctx.fillStyle = 'rgba(15, 23, 42, 0.88)';
  ctx.beginPath();
  const badgeW = s * 0.44;
  const badgeH = s * 0.16;
  const badgeX = s * 0.28;
  const badgeY = s * 0.18;
  if (ctx.roundRect) {
    ctx.roundRect(badgeX, badgeY, badgeW, badgeH, 10);
  } else {
    ctx.rect(badgeX, badgeY, badgeW, badgeH);
  }
  ctx.fill();
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 2.5;
  ctx.stroke();

  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 36px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('101동', s * 0.50, badgeY + badgeH * 0.5);
  ctx.restore();
}

/**
 * Slot 17: 상가 1층 기단부 (화강석 프레임 + 틴티드 쇼윈도 + 매장 입구)
 */
function drawSlot17_CommPodium(ctx: CanvasRenderingContext2D, s: number): void {
  // 짙은 그레이 화강석 기둥 프레임
  ctx.fillStyle = '#78716c';
  ctx.fillRect(0, 0, s, s);

  // 어두운 통유리 쇼윈도
  const wx = s * 0.08;
  const wy = s * 0.12;
  const ww = s * 0.84;
  const wh = s * 0.78;

  ctx.fillStyle = '#090d16';
  ctx.fillRect(wx, wy, ww, wh);

  // 내부 은은한 온백색 매장 조명 반사
  const gGrad = ctx.createLinearGradient(wx, wy, wx, wy + wh);
  gGrad.addColorStop(0, '#fef08a');
  gGrad.addColorStop(0.2, '#38bdf8');
  gGrad.addColorStop(0.6, '#0369a1');
  gGrad.addColorStop(1, '#090d16');
  ctx.fillStyle = gGrad;
  ctx.fillRect(wx + 4, wy + 4, ww - 8, wh - 8);

  // 스테인리스 스틸 자동문 프레임 & 유리 도어 핸들
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.strokeRect(wx + ww * 0.5 - 28, wy + 8, 56, wh - 8);
  ctx.fillStyle = '#38bdf8';
  ctx.fillRect(wx + ww * 0.5 - 2, wy + wh * 0.5 - 15, 4, 30);
}

/**
 * Slot 18: 한국형 가로 간판 박스 (원색 간판 그래픽 패치 - 편의점/카페/약국)
 */
function drawSlot18_Signboard(ctx: CanvasRenderingContext2D, s: number): void {
  // 프레임
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(0, 0, s, s);

  // 3개 분할 컬러풀 상가 간판
  // 1) 붉은색 식당/베이커리 간판
  ctx.fillStyle = '#dc2626';
  ctx.fillRect(s * 0.04, s * 0.10, s * 0.28, s * 0.80);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 22px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('BAKERY', s * 0.18, s * 0.50);

  // 2) 노란색/녹색 편의점 간판 (CU/GS25 스타일)
  ctx.fillStyle = '#059669';
  ctx.fillRect(s * 0.36, s * 0.10, s * 0.28, s * 0.80);
  ctx.fillStyle = '#facc15';
  ctx.font = 'bold 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('24시마트', s * 0.50, s * 0.50);

  // 3) 파란색 약국/클리닉 간판
  ctx.fillStyle = '#2563eb';
  ctx.fillRect(s * 0.68, s * 0.10, s * 0.28, s * 0.80);
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 24px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('약국', s * 0.82, s * 0.50);
}

/**
 * Slot 19: 아파트 현관 포치 & 캐노피
 */
function drawSlot19_AptPorch(ctx: CanvasRenderingContext2D, s: number): void {
  // 화강석 브라운 & 다크 알루미늄
  ctx.fillStyle = '#5c4033';
  ctx.fillRect(0, 0, s, s);

  // 캐노피 언더라이트 (따뜻한 백색광)
  const lGrad = ctx.createRadialGradient(s * 0.5, s * 0.5, 10, s * 0.5, s * 0.5, s * 0.45);
  lGrad.addColorStop(0, '#fef08a');
  lGrad.addColorStop(0.6, '#ca8a04');
  lGrad.addColorStop(1, '#5c4033');
  ctx.fillStyle = lGrad;
  ctx.fillRect(s * 0.10, s * 0.10, s * 0.80, s * 0.80);
}

// ---------------------------------------------------------------------------
// 20개 Material 배열 팩토리 (싱글톤 캐시)
// ---------------------------------------------------------------------------

import {
  getVworldPhotorealMaterials,
  classifyVworldPhotorealBuilding,
  PHOTOREAL_ROOF_COLORS,
} from '@/lib/vendor/vworldPhotorealEngine';

export function getPrecisionBuildingMaterials(): THREE.MeshStandardMaterial[] {
  return getScenarioBuildingMaterials();
}
