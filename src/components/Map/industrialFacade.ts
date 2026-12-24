/**
 * 공장·창고·물류시설 전용 외관.
 *
 * 이전에는 공장도 면적만 보고 아파트(발코니 샤시)나 상가(간판 쇼윈도) 외벽을 입어서
 * 공단이 주거지처럼 보였다. 한국 공단의 실제 모습(골강판·샌드위치 패널 외벽, 단층이지만 8~12m 높이)을 따른다.
 */
import * as THREE from 'three';

/** 재질 배열에서 공장 외벽이 쓰는 슬롯 번호(22번은 항공사진 지붕). */
export const INDUSTRIAL_SLOT = 23;

const INDUSTRIAL_PURPOSE = /공장|창고|물류|작업장|위험물|자동차관련|자원순환|분뇨|발전|동[·.]?식물|축사|돈사|우사|정비|하역|저장|산업|공업|제작|제조|철강|금속|레미콘|플랜트|사료|정미|냉동|가공|공작소/;
const NON_INDUSTRIAL_NAME = /학교|병원|청사|아파트|교회|성당|체육관|마트|백화점|호텔/;

function floorsOf(props: Record<string, any>): number {
  return Number(props.gro_flo_co || props.grnd_flr || props.levels || props.FLR_CNT || 0) || 0;
}

/** 용도(건축물대장/LT_C_SPBD)로 공장·창고를 판별한다. 용도가 없으면 넓은 단층 건물만 공장으로 본다. */
export function isIndustrialBuilding(props: Record<string, any> = {}, areaSqm: number): boolean {
  const name = String(props.buld_nm || props.name || props.buildingName || '');
  if (NON_INDUSTRIAL_NAME.test(name)) return false;
  const floors = floorsOf(props);
  if (props.bld_category === 'industrial') return floors <= 4;
  // 실시간 데이터(LT_C_SPBD)의 용도 라벨은 이름에서 추정한 값이라 '공장·창고' 외에는 믿지 않는다.
  // 건축물대장 용도(로컬 데이터 등)는 그대로 쓴다.
  const purpose = String(props.main_purps_cd_nm || props.main_purps_nm || props.usage_nm || '');
  if (INDUSTRIAL_PURPOSE.test(purpose) || INDUSTRIAL_PURPOSE.test(name)) return floors <= 4;
  // 용도가 기록돼 있는데 공장·창고가 아니면(학교·체육관·판매시설 등) 공장으로 보지 않는다
  if (props.main_purps_cd_nm) return false;
  // 이름도 용도도 단서가 없으면 아주 넓은 단층·2층 건물만 공장으로 본다
  return props.bld_category !== 'apartment' && floors <= 2 && floors > 0 && areaSqm >= 1500;
}

/** 공장 높이: 층수 기반 높이(1층=최대 6.5m)는 실제 공장보다 낮아서 면적에 맞춰 올린다. */
export function industrialHeight(props: Record<string, any>, areaSqm: number, current: number): number {
  const floors = floorsOf(props);
  const byArea = Math.min(13.0, 7.0 + Math.sqrt(Math.max(0, areaSqm)) / 14.0);
  if (floors <= 1) return Math.max(current, byArea);
  return Math.max(current, Math.min(floors * 5.0, byArea + 3.0));
}

/** 건물마다 다른 패널 색(밝은 회색·아이보리·청색·녹회색)을 정점 색으로 곱한다. */
const PANEL_TINTS: [number, number, number][] = [
  [0.95, 0.96, 0.97],
  [0.97, 0.95, 0.89],
  [0.72, 0.82, 0.95],
  [0.80, 0.88, 0.84],
  [0.88, 0.89, 0.90],
];

export function industrialTint(seed: number): [number, number, number] {
  return PANEL_TINTS[Math.abs(seed) % PANEL_TINTS.length];
}

let cachedMaterial: THREE.MeshStandardMaterial | null = null;

/**
 * 텍스처 한 장 = 가로 3.2m × 세로 3.0m(빌더의 벽 UV 규칙).
 * 세로 골(약 25cm 간격)과 패널 이음선만 그려, 반복돼도 이음매가 드러나지 않는다.
 */
export function getIndustrialPanelMaterial(): THREE.MeshStandardMaterial {
  if (cachedMaterial) return cachedMaterial;
  const S = 512;
  let texture: THREE.Texture;
  if (typeof document !== 'undefined') {
    const canvas = document.createElement('canvas');
    canvas.width = S;
    canvas.height = S;
    const ctx = canvas.getContext('2d')!;
    ctx.fillStyle = '#d9dcdf';
    ctx.fillRect(0, 0, S, S);
    const ribs = 13;
    const step = S / ribs;
    for (let i = 0; i < ribs; i++) {
      const x = i * step;
      const g = ctx.createLinearGradient(x, 0, x + step, 0);
      g.addColorStop(0.0, 'rgba(0,0,0,0.20)');
      g.addColorStop(0.18, 'rgba(255,255,255,0.16)');
      g.addColorStop(0.32, 'rgba(255,255,255,0.0)');
      g.addColorStop(0.82, 'rgba(0,0,0,0.0)');
      g.addColorStop(1.0, 'rgba(0,0,0,0.22)');
      ctx.fillStyle = g;
      ctx.fillRect(x, 0, step, S);
    }
    // 샌드위치 패널 세로 이음(약 1.07m 간격, 한 장에 3개)
    ctx.fillStyle = 'rgba(20,24,28,0.30)';
    for (let k = 0; k < 3; k++) ctx.fillRect(Math.round((k * S) / 3), 0, 4, S);
    // 패널 가로 이음선과 아래쪽 빗물 얼룩
    ctx.fillStyle = 'rgba(0,0,0,0.16)';
    ctx.fillRect(0, 0, S, 3);
    const stain = ctx.createLinearGradient(0, S * 0.75, 0, S);
    stain.addColorStop(0, 'rgba(60,55,50,0)');
    stain.addColorStop(1, 'rgba(60,55,50,0.10)');
    ctx.fillStyle = stain;
    ctx.fillRect(0, S * 0.75, S, S * 0.25);
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.anisotropy = 8;
    texture = tex;
  } else {
    texture = new THREE.Texture();
  }
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  cachedMaterial = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 0.55,
    metalness: 0.25,
    vertexColors: true,
    side: THREE.DoubleSide,
    color: 0xffffff,
    fog: false, // three 기본 안개는 이 레이어에서 카메라 거리가 아니라 원점 거리로 계산된다
  });
  return cachedMaterial;
}

/**
 * 철골 구조의 저층 비주거 건물(창고·축사·농업시설 등)은 실제로 샌드위치 패널 외벽이 대부분이다.
 * 외벽 재질에만 쓴다: isIndustrialBuilding에 넣으면 공장 높이(7m+)까지 올라가 작은 창고가 부풀었다.
 */
export function hasSteelPanelWalls(props: Record<string, any> = {}): boolean {
  const purpose = String(props.main_purps_cd_nm || props.main_purps_nm || props.usage_nm || '');
  return /경량철골|일반철골|강파이프|기타강/.test(String(props.strct || '')) && floorsOf(props) <= 2 && !/주택|공동|근린|교육|의료|종교/.test(purpose);
}
