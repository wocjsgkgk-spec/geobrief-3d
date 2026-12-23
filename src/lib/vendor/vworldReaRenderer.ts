/**
 * src/lib/vendor/vworldReaRenderer.ts
 *
 * [GeoBrief 3D 2단계: V-World 3D 엔진 역공학(REA) 벤더링]
 * 강원 18개 시·군 정위치 건물에 서울 V-World급 5단 입체 구조 및 16종 실사 아틀라스 적용
 *
 * 1. [2-1] 강원 18개 시·군 건물 규모·용도별 정밀 층고 산출:
 *    - 브이월드 LT_C_SPBD 및 건축물대장의 실제 지상층수(gro_flo_co * 3.2m) 최우선 반영
 *    - 층수 미상 건물은 폴리곤 바닥 면적(area)에 따라 강원 전역 일관 높이 부여:
 *      1) 단독주택·다세대 빌라·농어촌 주택 (30㎡ <= area < 220㎡): 6.5m ~ 10.5m (2층 ~ 3층)
 *         -> 좌측 하단 시가지 0m 바닥 눌림 및 비정상 고층 튐 원천 방지
 *      2) 시·군 중심 상가·근린생활·원룸 (220㎡ <= area < 600㎡): 12m ~ 21m (4층 ~ 6층)
 *      3) 도청·시청·군청·혁신도시 공공청사(석탄공사·심평원·건보공단 등)·학교·병원 (area >= 600㎡ 비주거): 16m ~ 45m (4층 ~ 14층)
 *      4) 아파트 단지 (apartments 또는 단지 내 판상형/ㄱ자형/타워형 주거동): 45m ~ 75m (15층 ~ 25층)
 *      5) 비건물 제외: 면적 4,500㎡ 초과 단일 구획(운동장, 공원, 대형 필지 전체) 및 폭 5m 미만 도로/옹벽 폴리곤 압출 제외
 *
 * 2. [2-2] 단일 재질 통일 해체 — geometry.addGroup 기반 16종 독립 실사 Material & 5단 입체 파츠:
 *    - 앱 최초 로드 시 1회 생성되어 전역 캐싱되는 16종 고해상도(1024x1024) CanvasTexture & MeshLambertMaterial 배열(GLOBAL_VWORLD_MATERIALS[0..15])
 *    - 아파트 단지 (Mat 0~4): 밝은 순백색(#f8fafc), 크림 아이보리(#f4f1ea), 실버 그레이(#e2e8f0) 외벽
 *      + 촘촘한 다크 차콜(#1e293b) 발코니 유리창 격자와 백색 창틀 + 하단 3개 층 화강석 기단부 투톤 도색
 *      + 양옆 좁은 측벽(Side Wall) 창문 없는 화이트 벽면에 청록/블루/브라운 수직 브랜드 라인
 *    - 시내 상가·오피스 빌딩 (Mat 5~9): 1층(0~3.8m) 어두운 화강석 쇼윈도 기단부
 *      + 1~3층 창문 아래 빨강·파랑·노랑·초록·흰색 한국형 가로 간판 패치
 *      + 베이지 화강석(#d6cfc2), 붉은 적벽돌(#7f1d1d), 다크 차콜 메탈(#334155) 외벽
 *    - 공공청사·관공서·학교 (Mat 10~12): 화강석 포디움
 *      + 다크 에메랄드/스카이블루(#0f766e ~ #0284c7) 반사 유리 커튼월과 알루미늄 멀리언 프레임
 *      + 살구색/오렌지 테라코타(#d97742) 학교 교사동
 *    - 단독주택·빌라 (Mat 13~15): 적벽돌(#7c2d12), 황토벽돌(#9a3412), 밝은 스타코(#f5f5f4) 외벽과 백색 창틀
 *    - 입체 옥상(윗면) 난간(Parapet) & 4종 지붕 분리:
 *      * 높이 0.85m 회백색 콘크리트 테두리 난간(Parapet, Mat 20)
 *      * 난간 안쪽 옥상 바닥 4종 분리:
 *        ① 한국형 초록색/에메랄드 우레탄 방수 옥상 (#2d6a4f, #3b7a57 — 상가·빌라 50%, Mat 16)
 *        ② 밝은 시멘트 회색 슬래브 (#94a3b8 + 중앙 높이 3m 엘리베이터 옥탑방 박스 — 아파트·빌딩 30%, Mat 17)
 *        ③ 3D 경사 박공지붕 + 적갈색 기와 (#7c2d12 — 주택·학교 15%, Mat 18)
 *        ④ 코발트 블루 강판 (#1d4ed8 — 창고·공장 5%, Mat 19)
 *      * 높이 3.0m 옥탑 엘리베이터 권상기실 (Penthouse Box, Mat 21)
 */

import * as THREE from 'three';
import earcut from 'earcut';
import maplibregl from 'maplibre-gl';
import {
  gpuBuildingBaseExpr,
  BUILDING_HEIGHT_EXPR,
} from '@/utils/gpuRealisticBuildingStack';
import { VworldMasterEngine } from './vworldMasterEngine';
import { attachSharedPbrShader } from './photorealisticPbrShader';

const Earcut = (earcut as any).default || earcut;

export interface Point2D {
  x: number;
  z: number;
}

export interface VWorldReaBuildingStyle {
  slot: number; // 0..15
  category: 'apartment' | 'commercial' | 'public' | 'residential' | 'industrial';
  height: number;
  levels: number;
  roofType: 'urethane' | 'concrete' | 'gabled' | 'zinc';
  roofMaterialIndex: number; // 0..3 (Mat 16..19)
  isApartment: boolean;
  parapetHeight: number; // 0.85m
  penthouseHeight: number; // 3.0m
  hasPenthouse: boolean;
}

export interface BuildVWorldReaMeshOptions {
  pts2D: Point2D[];
  baseElev: number;
  height?: number;
  seed?: number;
  featProps?: Record<string, any>;
  holeIndices?: number[];
  innerRings2D?: Point2D[][];
  areaSqm?: number;
  minWidth?: number;
  coordsLngLat?: [number, number];
}

// =============================================================================
// [1] 전역 싱글톤 16종 독립 Material & 4종 지붕 & 난간 & 옥탑방 캐시
// =============================================================================

export let GLOBAL_VWORLD_MATERIALS: THREE.MeshStandardMaterial[] | null = null;
export let GLOBAL_VWORLD_ROOF_MATERIALS: THREE.MeshStandardMaterial[] | null = null;
export let GLOBAL_VWORLD_PARAPET_MATERIAL: THREE.MeshStandardMaterial | null = null;
export let GLOBAL_VWORLD_PENTHOUSE_MATERIAL: THREE.MeshStandardMaterial | null = null;
export let GLOBAL_ALL_VWORLD_REA_MATERIALS: THREE.MeshStandardMaterial[] | null = null;

/**
 * 1024x1024 고해상도 CanvasTexture 생성 헬퍼
 */
let cachedGrainPattern: CanvasPattern | null = null;
function getMicroGrainPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (cachedGrainPattern) return cachedGrainPattern;
  if (typeof document === 'undefined') return null;
  const gCanvas = document.createElement('canvas');
  gCanvas.width = 128;
  gCanvas.height = 128;
  const gCtx = gCanvas.getContext('2d');
  if (!gCtx) return null;
  const img = gCtx.createImageData(128, 128);
  const d = img.data;
  let seed = 1337;
  for (let i = 0; i < d.length; i += 4) {
    seed = (seed * 1664525 + 1013904223) | 0;
    const v = (seed >>> 24) & 1;
    d[i] = v ? 255 : 0;
    d[i + 1] = v ? 255 : 0;
    d[i + 2] = v ? 255 : 0;
    d[i + 3] = 7; // 아주 은은한 2.7% 미세 입자감 (CPU 부하 0ms)
  }
  gCtx.putImageData(img, 0, 0);
  cachedGrainPattern = ctx.createPattern(gCanvas, 'repeat');
  return cachedGrainPattern;
}

/**
 * 한 텍스처에 cells×cells 칸(=베이×층)을 서로 다르게 그린다.
 * 같은 창문이 수백 번 똑같이 반복되면 격자무늬 장난감처럼 보이므로,
 * 칸마다 커튼·블라인드·실내 밝기·반사를 바꾸고 texture.repeat로 한 칸이 3.2m×3.0m가 되게 한다.
 */
function createProceduralCanvasTexture(
  drawFn: (ctx: CanvasRenderingContext2D, width: number, height: number) => void,
  cells = 1
): THREE.CanvasTexture {
  if (typeof document === 'undefined') {
    const fallbackCanvas = { width: 1024, height: 1024 };
    const tex = new THREE.CanvasTexture(fallbackCanvas as any);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    return tex;
  }

  const canvas = document.createElement('canvas');
  canvas.width = 1024;
  canvas.height = 1024;
  const ctx = canvas.getContext('2d');
  if (ctx) {
    const cellPx = 1024 / cells;
    for (let cy = 0; cy < cells; cy++) {
      for (let cx = 0; cx < cells; cx++) {
        CELL_SEED = cells === 1 ? 0 : cy * cells + cx + 1;
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx * cellPx, cy * cellPx, cellPx, cellPx);
        ctx.clip();
        ctx.translate(cx * cellPx, cy * cellPx);
        ctx.scale(1 / cells, 1 / cells);
        drawFn(ctx, 1024, 1024);
        ctx.restore();
      }
    }
    CELL_SEED = 0;
    const pat = getMicroGrainPattern(ctx);
    if (pat) {
      ctx.save();
      ctx.fillStyle = pat;
      ctx.fillRect(0, 0, 1024, 1024);
      ctx.restore();
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1 / cells, 1 / cells);
  texture.anisotropy = 16;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.needsUpdate = true;
  return texture;
}

/** 지금 그리는 칸 번호(0=변주 없음). paintGlass가 칸마다 다른 실내를 고른다. */
let CELL_SEED = 0;
function cellRand(k: number): number {
  const x = Math.sin((CELL_SEED + 1) * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

const GLASS_TONES = {
  // 실제 한국 아파트·상가 복층유리: 하늘을 비춘 위쪽은 회청색, 아래는 어두운 실내
  neutral: ['#b4c0c8', '#73818b', '#454f57'],
  blue: ['#aebfce', '#667b90', '#3c4a59'],
  green: ['#adbdb8', '#62756d', '#2f3c37'],
  silver: ['#c9d0d5', '#929fa8', '#56616a'],
} as const;

/**
 * 사실적인 유리창 한 장. 쨍한 하늘색 대신 어두운 실내 + 옅은 하늘 반사,
 * 칸마다 커튼·블라인드·조명·어두운 방을 섞는다.
 */
function paintGlass(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  tone: keyof typeof GLASS_TONES = 'neutral'
) {
  const p = GLASS_TONES[tone];
  const r0 = cellRand(1);
  const r1 = cellRand(2);
  const r2 = cellRand(3);
  const g = ctx.createLinearGradient(x, y, x, y + h);
  g.addColorStop(0, p[0]);
  g.addColorStop(0.3 + r0 * 0.25, p[1]);
  g.addColorStop(1, p[2]);
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);

  if (r1 < 0.28) {
    // 커튼(한쪽 또는 양쪽)
    const a = 0.45 + r2 * 0.25;
    ctx.fillStyle = r2 < 0.5 ? `rgba(226, 218, 202, ${a})` : `rgba(206, 208, 204, ${a})`;
    const cw = w * (0.22 + r0 * 0.2);
    if (r2 < 0.66) ctx.fillRect(x, y, cw, h);
    if (r2 > 0.33) ctx.fillRect(x + w - cw, y, cw, h);
  } else if (r1 < 0.42) {
    // 내린 블라인드
    const bh = h * (0.3 + r2 * 0.5);
    ctx.fillStyle = 'rgba(214, 212, 204, 0.55)';
    ctx.fillRect(x, y, w, bh);
    ctx.fillStyle = 'rgba(90, 90, 86, 0.18)';
    for (let by = y + 10; by < y + bh; by += 18) ctx.fillRect(x, by, w, 3);
  } else if (r1 < 0.58) {
    // 불 꺼진 깊은 방
    ctx.fillStyle = 'rgba(8, 12, 16, 0.28)';
    ctx.fillRect(x, y, w, h);
  } else if (r1 < 0.66) {
    // 낮에도 켠 실내등(따뜻한 빛)
    ctx.fillStyle = 'rgba(255, 228, 180, 0.13)';
    ctx.fillRect(x, y + h * 0.3, w, h * 0.7);
  }

  // 은은한 대각선 하늘 반사
  ctx.fillStyle = `rgba(235, 242, 248, ${0.05 + r2 * 0.07})`;
  ctx.beginPath();
  ctx.moveTo(x + w * 0.05, y);
  ctx.lineTo(x + w * 0.35, y);
  ctx.lineTo(x + w * 0.18, y + h);
  ctx.lineTo(x, y + h);
  ctx.closePath();
  ctx.fill();
}

// -----------------------------------------------------------------------------
// [1-1] 16종 서울 V-World 실사 텍스처 드로잉 팩토리
// -----------------------------------------------------------------------------

function drawApartmentSideWall(ctx: CanvasRenderingContext2D, w: number, h: number, variant: number) {
  // 아파트 측벽(박공벽) 한 장을 벽 전체에 늘려 붙인다(u 0..1 = 벽 폭, v 0..1 = 전체 높이).
  // 실제 측벽: 무지 도장면 + 상부 크라운 띠 + 상부 대형 슈퍼그래픽 + 하부 어두운 기단.
  // 층 줄눈·창은 층수와 어긋나므로 그리지 않는다. 단지명·동 번호도 실제와 달라질 수 있어 넣지 않는다.
  const configs = [
    { base: '#e6e1d7', accent: '#5f7183', accent2: '#a7b4bf' }, // 샌드 + 슬레이트 블루
    { base: '#e1ded8', accent: '#6c7d6a', accent2: '#b3bfa9' }, // 웜그레이 + 세이지 그린
    { base: '#e8e4dc', accent: '#8a6f5c', accent2: '#c8b4a2' }, // 아이보리 + 브라운
  ];
  const cfg = configs[variant % configs.length];

  ctx.fillStyle = cfg.base;
  ctx.fillRect(0, 0, w, h);

  // 위로 갈수록 살짝 밝아지는 하늘빛 반사
  const sky = ctx.createLinearGradient(0, 0, 0, h);
  sky.addColorStop(0, 'rgba(255,255,255,0.08)');
  sky.addColorStop(1, 'rgba(0,0,0,0.05)');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, w, h);

  // 상부 슈퍼그래픽: 벽 위쪽 1/4에 걸친 완만한 곡선 두 겹
  ctx.fillStyle = cfg.accent2;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.30);
  ctx.bezierCurveTo(w * 0.35, h * 0.20, w * 0.65, h * 0.26, w, h * 0.12);
  ctx.lineTo(w, h * 0.05);
  ctx.lineTo(0, h * 0.05);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = cfg.accent;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.20);
  ctx.bezierCurveTo(w * 0.40, h * 0.12, w * 0.70, h * 0.17, w, h * 0.07);
  ctx.lineTo(w, h * 0.05);
  ctx.lineTo(0, h * 0.05);
  ctx.closePath();
  ctx.fill();

  // 크라운(옥상 난간 아래) 띠
  ctx.fillStyle = cfg.accent;
  ctx.fillRect(0, 0, w, h * 0.05);
  ctx.fillStyle = 'rgba(255,255,255,0.35)';
  ctx.fillRect(0, h * 0.05, w, 4);

  // 모서리 기둥 음영(벽 양끝이 살짝 돌출된 느낌)
  ctx.fillStyle = 'rgba(0,0,0,0.06)';
  ctx.fillRect(0, 0, w * 0.035, h);
  ctx.fillRect(w * 0.965, 0, w * 0.035, h);

  // 하부 기단(1~2층 높이) 석재 마감
  ctx.fillStyle = '#b9b4aa';
  ctx.fillRect(0, h * 0.955, w, h * 0.045);
  ctx.fillStyle = 'rgba(0,0,0,0.12)';
  ctx.fillRect(0, h * 0.955, w, 3);
}

/** 실제 크기 적벽돌(0.19m × 0.065m, 한 켜 약 0.075m, 반 장 엇갈림) — 텍스처 한 장 = 폭 3.2m × 높이 3.0m */
function paintBrickWall(ctx: CanvasRenderingContext2D, w: number, h: number, mortar: string, rgb: [number, number, number], rnd: () => number) {
  ctx.fillStyle = mortar;
  ctx.fillRect(0, 0, w, h);
  const courseH = h / 40;
  const brickW = (w / 3.2) * 0.2;
  const joint = Math.max(2, courseH * 0.14);
  for (let row = 0; row < 40; row++) {
    const off = row % 2 ? brickW / 2 : 0;
    for (let x = -off; x < w; x += brickW) {
      const k = 0.82 + rnd() * 0.3;
      ctx.fillStyle = `rgb(${Math.min(255, rgb[0] * k) | 0},${Math.min(255, rgb[1] * k * (0.95 + rnd() * 0.1)) | 0},${Math.min(255, rgb[2] * k) | 0})`;
      ctx.fillRect(x + joint / 2, row * courseH + joint / 2, brickW - joint, courseH - joint);
    }
  }
}

/** 화강석 판석(약 0.6m × 0.3m) 붙임 — 판마다 밝기·결이 조금씩 다르다 */
function paintStonePanels(ctx: CanvasRenderingContext2D, w: number, h: number, rgb: [number, number, number], rnd: () => number) {
  ctx.fillStyle = 'rgba(60,60,60,1)';
  ctx.fillRect(0, 0, w, h);
  const pw = (w / 3.2) * 0.6, ph = h / 10;
  for (let row = 0; row < 10; row++) {
    const off = row % 2 ? pw / 2 : 0;
    for (let x = -off; x < w; x += pw) {
      const k = 0.9 + rnd() * 0.16;
      ctx.fillStyle = `rgb(${Math.min(255, rgb[0] * k) | 0},${Math.min(255, rgb[1] * k) | 0},${Math.min(255, rgb[2] * k) | 0})`;
      ctx.fillRect(x + 2, row * ph + 2, pw - 4, ph - 4);
      for (let i = 0; i < 40; i++) {
        ctx.fillStyle = rnd() < 0.5 ? 'rgba(255,255,255,0.10)' : 'rgba(0,0,0,0.08)';
        ctx.fillRect(x + rnd() * pw, row * ph + rnd() * ph, 3, 3);
      }
    }
  }
}

function drawCommercialUpperFacade(ctx: CanvasRenderingContext2D, w: number, h: number, variant: number) {
  const wallThemes = [
    { base: '#cfc6b8', stone: '#b8c0c8', frame: '#334155' }, // Warm Beige Limestone
    { base: '#9b6c5c', stone: '#a87d6c', frame: '#3a3f45' }, // Rich Terracotta Brick
  ];
  const theme = wallThemes[variant % wallThemes.length];

  // 단색 + 줄눈 몇 줄이라 석재·벽돌로 보이지 않았다: 실제 판석·벽돌을 그린다
  let seed = 11 + variant * 7919 + CELL_SEED * 104729;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  if (variant === 0) paintStonePanels(ctx, w, h, [207, 198, 184], rnd);
  else paintBrickWall(ctx, w, h, '#cfc5b8', [155, 108, 92], rnd);

  // 상가/오피스 창문 (화사한 스카이 블루 반사 유리)
  const wx = 120;
  const wy = 160;
  const ww = w - 240;
  const wh = 700;

  ctx.fillStyle = theme.frame;
  ctx.fillRect(wx - 14, wy - 14, ww + 28, wh + 28);

  paintGlass(ctx, wx, wy, ww, wh, variant % 2 === 0 ? 'blue' : 'neutral');

  ctx.strokeStyle = '#c9ced3';
  ctx.lineWidth = 4;
  ctx.strokeRect(wx, wy, ww, wh);
  ctx.beginPath();
  ctx.moveTo(wx + ww * 0.5, wy);
  ctx.lineTo(wx + ww * 0.5, wy + wh);
  ctx.moveTo(wx, wy + 200);
  ctx.lineTo(wx + ww, wy + 200);
  ctx.stroke();
}

function drawCommercialPodiumFacade(ctx: CanvasRenderingContext2D, w: number, h: number, variant: number) {
  // 1층 석재 기단부: 모든 상가가 짙은 남색이면 거리가 검은 띠로 보여, 변형마다 흔한 석재색을 쓴다
  ctx.fillStyle = ['#a3a5a4', '#bcae9b', '#83878a'][variant % 3];
  ctx.fillRect(0, 0, w, h);

  // 1층 상단 가로 간판 구역 (y: 60 ~ 320)
  const signH = 240;
  const signY = 60;
  const signW = w - 80;
  const signX = 40;

  ctx.save();
  // 한국 상가 1층 가로 간판: 예전엔 변형 0만 회갈색 띠를 그려 거리에서 간판이 거의 안 보였다.
  // 변형마다 다른 색 계열의 간판판 + 흰/밝은 글자 블록(한글 상호 느낌)을 그린다. 원색보다 한 톤 낮춘 색.
  const palettes = [
    ['#1f4e8c', '#2563a8', '#0f5d6b'], // 청색·청록 (은행·약국·병원 계열)
    ['#a3322a', '#b4532a', '#8c2f4a'], // 적색·주황·와인 (식당·치킨·분식 계열)
    ['#2f6b3a', '#c99a1e', '#3d4a5c'], // 녹색·황색·감청 (편의점·카페·학원 계열)
  ];
  const pal = palettes[variant % 3];
  ctx.fillStyle = pal[Math.floor(cellRand(5 + variant) * pal.length)];
  ctx.fillRect(signX, signY, signW, signH);
  // 간판 테두리 프레임
  ctx.fillStyle = 'rgba(255, 255, 255, 0.18)';
  ctx.fillRect(signX, signY, signW, 10);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.25)';
  ctx.fillRect(signX, signY + signH - 10, signW, 10);
  // 상호 글자 블록(굵은 한글 음절처럼 네모 블록 3~4개)
  const glyphs = 3 + Math.floor(cellRand(11 + variant) * 2);
  const gH = signH * 0.5;
  const gW = gH * 0.9;
  const gap = gW * 0.25;
  const totalW = glyphs * gW + (glyphs - 1) * gap;
  let gx = signX + (signW - totalW) * (0.25 + cellRand(13 + variant) * 0.3);
  const gy = signY + (signH - gH) / 2;
  ctx.fillStyle = '#f5f5f0';
  for (let g = 0; g < glyphs; g++) {
    // 음절 하나를 획 3개로: 가로획·세로획 조합
    ctx.fillRect(gx, gy, gW * 0.45, gH * 0.18);
    ctx.fillRect(gx + gW * 0.55, gy, gW * 0.18, gH);
    ctx.fillRect(gx, gy + gH * 0.62, gW * 0.5, gH * 0.38);
    gx += gW + gap;
  }
  ctx.restore();

  // 1층 하단 통유리 쇼윈도 및 출입문 (y: 350 ~ 980)
  const glassY = 350;
  const glassH = h - glassY - 30;
  const glassX = 50;
  const glassW = w - 100;

  paintGlass(ctx, glassX, glassY, glassW, glassH, 'neutral');
  // 상점 실내 조명(낮에도 밝은 매장)
  if (cellRand(7) < 0.55) {
    ctx.fillStyle = 'rgba(250, 240, 220, 0.22)';
    ctx.fillRect(glassX, glassY + glassH * 0.15, glassW, glassH * 0.85);
  }

  // 알루미늄 통유리 프레임 및 출입문 분할선
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 6;
  ctx.strokeRect(glassX, glassY, glassW, glassH);

  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(w * 0.5, glassY);
  ctx.lineTo(w * 0.5, glassY + glassH);
  ctx.moveTo(glassX + glassW * 0.25, glassY);
  ctx.lineTo(glassX + glassW * 0.25, glassY + glassH);
  ctx.moveTo(glassX + glassW * 0.75, glassY);
  ctx.lineTo(glassX + glassW * 0.75, glassY + glassH);
  ctx.stroke();

  // 문 손잡이
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(w * 0.5 - 12, glassY + glassH * 0.45, 6, 80);
  ctx.fillRect(w * 0.5 + 6, glassY + glassH * 0.45, 6, 80);
}

/** 아파트 발코니·창 유리: 실제로는 하늘을 비춰 중간 밝기 회청색으로 보인다(그냥 두면 층마다 검은 띠가 된다). */
function aptGlass(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, tone: keyof typeof GLASS_TONES) {
  paintGlass(ctx, x, y, w, h, tone);
  ctx.fillStyle = 'rgba(190, 204, 216, 0.34)';
  ctx.fillRect(x, y, w, h);
}

function drawApartmentFacade(ctx: CanvasRenderingContext2D, w: number, h: number, variant: number) {
  // Variant 4: 아파트 측벽 (기본 101동)
  if (variant === 4) {
    drawApartmentSideWall(ctx, w, h, 0);
    return;
  }

  // 한 칸 = 1베이(3.2m) × 1층(3.0m). 텍스처 가로 4칸(12.8m)을 한 세대로 보고
  // [거실 발코니 유리 2칸] → [실외기실 루버] → [침실 창 벽] 순서로 그린다.
  // 모든 칸에 같은 창+기둥을 반복하면 오피스 격자처럼 보이므로 세대 리듬을 준다.
  const walls = ['#e9e5dc', '#e4e1da', '#ebe7df', '#e2ddd3'];
  const sashes = ['#f4f4f1', '#eceeee', '#5c636b', '#f1efea'];
  const wall = walls[variant % walls.length];
  const sash = sashes[variant % sashes.length];
  const tone = variant % 2 === 0 ? 'neutral' : 'green';
  const col = CELL_SEED > 0 ? (CELL_SEED - 1) % 4 : 1;

  ctx.fillStyle = wall;
  ctx.fillRect(0, 0, w, h);

  const glassTop = 70;
  const slabTop = 880; // 슬래브 밴드(약 0.42m)

  if (col === 0 || col === 1) {
    // 거실 확장 발코니: 두 칸에 걸친 연속 유리(6.4m), 기둥 없음
    ctx.fillStyle = sash;
    ctx.fillRect(0, glassTop - 10, w, slabTop - glassTop + 10);
    aptGlass(ctx, 0, glassTop, w, slabTop - glassTop - 8, tone);
    // 미닫이 샤시 세로살(칸당 2개)
    ctx.fillStyle = sash;
    for (const mx of [w * 0.5, col === 0 ? 14 : w - 14]) ctx.fillRect(mx - 9, glassTop, 18, slabTop - glassTop);
    // 유리 난간(하단 1.1m)과 손스침
    const railY = glassTop + (slabTop - glassTop) * 0.6;
    ctx.fillStyle = 'rgba(222, 228, 232, 0.28)';
    ctx.fillRect(0, railY, w, slabTop - railY);
    ctx.fillStyle = '#dfe3e5';
    ctx.fillRect(0, railY - 5, w, 11);
    ctx.fillStyle = 'rgba(70, 80, 90, 0.35)';
    ctx.fillRect(0, railY + 6, w, 3);
  } else if (col === 2) {
    // 실외기실 루버 + 작은 다용도실 창
    ctx.fillStyle = '#7d858c';
    ctx.fillRect(60, 150, 420, slabTop - 210);
    ctx.fillStyle = '#9aa2a8';
    for (let ly = 162; ly < slabTop - 70; ly += 22) ctx.fillRect(66, ly, 408, 9);
    ctx.fillStyle = 'rgba(30, 35, 40, 0.25)';
    ctx.fillRect(60, slabTop - 64, 420, 4);
    ctx.fillStyle = sash;
    ctx.fillRect(600, 260, 300, 380);
    aptGlass(ctx, 612, 272, 276, 356, tone);
  } else {
    // 침실 창이 있는 벽 + 세대 경계 홈
    ctx.fillStyle = sash;
    ctx.fillRect(170, 190, 620, 560);
    aptGlass(ctx, 184, 204, 592, 532, tone);
    ctx.fillStyle = sash;
    ctx.fillRect(470, 204, 16, 532);
    ctx.fillStyle = 'rgba(0, 0, 0, 0.10)';
    ctx.fillRect(160, 750, 640, 10); // 창 밑 그림자
    ctx.fillStyle = 'rgba(60, 60, 60, 0.22)';
    ctx.fillRect(w - 18, 0, 18, h); // 세대 경계 홈
  }

  // 층마다 이어지는 슬래브 밴드: 아파트 특유의 강한 수평선
  ctx.fillStyle = '#f2f0eb';
  ctx.fillRect(0, slabTop, w, h - slabTop);
  ctx.fillStyle = 'rgba(40, 45, 50, 0.30)';
  ctx.fillRect(0, h - 10, w, 10); // 슬래브 아래 그림자
  ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
  ctx.fillRect(0, slabTop, w, 5);
}

function drawPublicHQFacade(ctx: CanvasRenderingContext2D, w: number, h: number, variant: number) {
  // 1-Bay (3.2m) × 1-Floor (3.0m) V-World Bright Curtain Wall Module at 1024×1024
  const glassThemes = [
    { start: '#a9bab5', mid: '#6b817a', end: '#34443f', mullion: '#c9ced1', tone: 'green' as const }, // 0: 녹회색 로이유리
    { start: '#a9b8c6', mid: '#647889', end: '#2f3c49', mullion: '#cdd2d6', tone: 'blue' as const }, // 1: 청회색 로이유리
    { start: '#c6cdd3', mid: '#8b98a2', end: '#4b5761', mullion: '#d5d9dc', tone: 'silver' as const }, // 2: 은색 반사유리
    { start: '#bcc3c9', mid: '#8a939b', end: '#4f5860', mullion: '#d7dadc', tone: 'neutral' as const }, // 3: 티타늄 유리
  ];
  const theme = glassThemes[variant % glassThemes.length];

  const grad = ctx.createLinearGradient(0, 0, w, h);
  grad.addColorStop(0, theme.start);
  grad.addColorStop(0.5, theme.mid);
  grad.addColorStop(1, theme.end);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  // 스팬드럴(층 사이 불투명 패널) 아래 투명 구간은 칸마다 다른 실내
  paintGlass(ctx, 12, 336, w * 0.5 - 20, h - 354, theme.tone);
  paintGlass(ctx, w * 0.5 + 8, 336, w * 0.5 - 20, h - 354, theme.tone);

  // Clean Aluminum Mullion & Spandrel Profile
  ctx.fillStyle = theme.mullion;
  ctx.fillRect(0, 0, 12, h);
  ctx.fillRect(w - 12, 0, 12, h);
  ctx.fillRect(0, 0, w, 18);
  ctx.fillRect(0, h - 18, w, 18);
  ctx.fillRect(w * 0.5 - 8, 0, 16, h);
  ctx.fillRect(0, 320, w, 16);
}

function drawCommercialFacade(ctx: CanvasRenderingContext2D, w: number, h: number, variant: number) {
  // 1-Bay (3.2m) × 1-Floor (3.0m) Clean V-World Commercial/Office Module at 1024×1024
  const wallThemes = [
    { base: '#ece6da', stone: '#dfd7c8', frame: '#475569', accent: '#5f7a6c' }, // 0: Sunlit Ivory Granite
    { base: '#d8dee6', stone: '#cbd5e1', frame: '#334155', accent: '#56677d' }, // 1: Cool Silver-Gray Stone
    { base: '#a7786a', stone: '#9a6d5f', frame: '#475569', accent: '#7a5048' }, // 2: Warm Terracotta Brick
    { base: '#e2d7c5', stone: '#d4c5ae', frame: '#64748b', accent: '#8a7454' }, // 3: Champagne Limestone
  ];
  const theme = wallThemes[variant % wallThemes.length];

  ctx.fillStyle = theme.base;
  ctx.fillRect(0, 0, w, h);

  // Subtle architectural stone cladding joints (저주파 연회색 줄눈으로 원경 모아레 방지)
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
  ctx.lineWidth = 2;
  for (let y = 0; y < h; y += 512) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  // Commercial Office/Retail Glazing (x: 112px to 912px, y: 150px to 870px)
  const wx = 112;
  const wy = 150;
  const ww = w - 224;
  const wh = 720;

  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(wx - 6, wy - 6, ww + 12, wh + 12);

  paintGlass(ctx, wx, wy, ww, wh, 'neutral');

  // [V-World 실사 사진급 실내 깊이감] 상단 수평 블라인드 실루엣 + 대각선 하늘 반사광
  ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.fillRect(wx, wy, ww, wh * 0.28);
  for (let by = wy + 18; by < wy + wh * 0.26; by += 24) {
    ctx.fillStyle = 'rgba(30, 58, 138, 0.10)';
    ctx.fillRect(wx + 8, by, ww - 16, 4);
  }

  // Clean sunlit sky glint & vertical mullion sash
  ctx.fillStyle = 'rgba(255, 255, 255, 0.20)';
  ctx.beginPath();
  ctx.moveTo(wx, wy);
  ctx.lineTo(wx + ww * 0.55, wy);
  ctx.lineTo(wx + ww * 0.20, wy + wh);
  ctx.lineTo(wx, wy + wh);
  ctx.closePath();
  ctx.fill();

  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 5;
  ctx.strokeRect(wx, wy, ww, wh);
  ctx.beginPath();
  ctx.moveTo(wx + ww * 0.5, wy);
  ctx.lineTo(wx + ww * 0.5, wy + wh);
  ctx.moveTo(wx, wy + 220);
  ctx.lineTo(wx + ww, wy + 220);
  ctx.stroke();

  // Clean architectural transom accent bar (no repeating text artifacts)
  if (variant === 0 || variant === 3) {
    ctx.fillStyle = theme.accent;
    ctx.fillRect(wx + 6, wy + 6, ww - 12, 54);
    ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
    ctx.fillRect(wx + 6, wy + 6, ww - 12, 12);
  }
}

function drawVillaResidentialFacade(ctx: CanvasRenderingContext2D, w: number, h: number, variant: number) {
  // 1-Bay (3.2m) × 1-Floor (3.0m) Clean V-World Residential Villa/School Module at 1024×1024
  const brickThemes = [
    { base: '#a46a56', mortar: '#d9d1c6' }, // Sunlit Terracotta Brick
    { base: '#e9e4da', mortar: '#f5efe6' }, // 밝은 중성 도장벽(건물별 색은 정점 색조가 입힌다)
    { base: '#dfd8cc', mortar: '#f8fafc' }, // Clean Limestone Brick
  ];
  const theme = brickThemes[variant % brickThemes.length];

  // 단색으로 칠하면 '벽돌'·'스타코'가 그냥 색 판으로 보였다: 실제 재료 질감을 그린다(이 텍스처 한 장 = 폭 3.2m × 높이 3.0m)
  let seed = 1 + variant * 7919 + CELL_SEED * 104729; // 칸마다 무늬가 달라 반복이 덜 보이게
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  if (variant === 0) {
    paintBrickWall(ctx, w, h, theme.mortar, [164, 96, 78], rnd);
  } else {
    // 스타코(뿜칠·도장 벽): 잔잔한 거친 입자와 얼룩
    ctx.fillStyle = theme.base;
    ctx.fillRect(0, 0, w, h);
    for (let i = 0; i < 9000; i++) {
      const a = rnd() * 0.08;
      ctx.fillStyle = rnd() < 0.5 ? `rgba(255,255,255,${a})` : `rgba(80,70,60,${a})`;
      const sz = 2 + rnd() * 5;
      ctx.fillRect(rnd() * w, rnd() * h, sz, sz);
    }
  }

  // Residential Casement Window (x: 190 to 834, y: 170 to 830)
  // 네 칸 중 한 열은 욕실·계단실의 작은 창: 같은 창만 이어지면 주택이 사무실처럼 보였다
  const small = CELL_SEED > 0 && (CELL_SEED - 1) % 4 === 3;
  const wx = small ? 350 : 190;
  const wy = small ? 230 : 170;
  const ww = w - wx * 2;
  const wh = small ? 330 : 660;

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(wx - 16, wy - 16, ww + 32, wh + 32);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 3;
  ctx.strokeRect(wx - 16, wy - 16, ww + 32, wh + 32);

  paintGlass(ctx, wx, wy, ww, wh, 'neutral');

  // 창 아래 콘크리트 창대·위 인방(그늘 한 줄): 창이 벽에 붙인 스티커처럼 보이지 않게
  ctx.fillStyle = '#d8d4cc';
  ctx.fillRect(wx - 40, wy + wh + 16, ww + 80, 30);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fillRect(wx - 40, wy + wh + 46, ww + 80, 10);
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  ctx.fillRect(wx - 16, wy - 16, ww + 32, 14);

  // White window sash division
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(wx + ww * 0.5 - 8, wy, 16, wh);
  ctx.fillRect(wx, wy + wh * 0.5 - 8, ww, 16);
}

// -----------------------------------------------------------------------------
// [1-2] 4종 실사 옥상 & 난간 & 옥탑방 텍스처 드로잉
// -----------------------------------------------------------------------------

function drawUrethaneGreenRoof(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // Seamless clean V-World sage-emerald waterproof urethane coating
  ctx.fillStyle = '#6e8f78';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#728f7a';
  for (let y = 0; y < h; y += 128) {
    for (let x = 0; x < w; x += 128) {
      if ((x + y) % 256 === 0) {
        ctx.fillRect(x, y, 128, 128);
      }
    }
  }

  // Clean subtle expansion control joint seams
  ctx.strokeStyle = 'rgba(20, 62, 34, 0.28)';
  ctx.lineWidth = 4;
  for (let x = 0; x <= w; x += 256) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += 256) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
  ctx.strokeStyle = 'rgba(200, 214, 204, 0.16)';
  ctx.lineWidth = 2;
  for (let x = 0; x <= w; x += 256) {
    ctx.beginPath();
    ctx.moveTo(x + 3, 0);
    ctx.lineTo(x + 3, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += 256) {
    ctx.beginPath();
    ctx.moveTo(0, y + 3);
    ctx.lineTo(w, y + 3);
    ctx.stroke();
  }
}

function drawConcreteSlabRoof(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // Seamless clean V-World bright warm concrete slab surface
  ctx.fillStyle = '#c9cccd';
  ctx.fillRect(0, 0, w, h);

  ctx.fillStyle = '#cdd0d0';
  for (let y = 0; y < h; y += 128) {
    for (let x = 0; x < w; x += 128) {
      if ((x + y) % 256 === 0) {
        ctx.fillRect(x, y, 128, 128);
      }
    }
  }

  ctx.strokeStyle = 'rgba(100, 116, 139, 0.30)';
  ctx.lineWidth = 3;
  for (let x = 0; x <= w; x += 256) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, h);
    ctx.stroke();
  }
  for (let y = 0; y <= h; y += 256) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }
}

function drawTerracottaTileRoof(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // Bright sunlit Korean clay terracotta tile (#b85d43, #cc7256)
  ctx.fillStyle = '#986455';
  ctx.fillRect(0, 0, w, h);

  // 1024px = 6m: 기와 한 줄 약 0.3m(52px), 한 장 폭 약 0.25m(42px), 줄마다 반 장씩 엇갈림
  const tileSpacing = 52;
  const tileW = 42;
  for (let y = 0, row = 0; y < h; y += tileSpacing, row++) {
    ctx.fillStyle = 'rgba(52, 16, 6, 0.42)';
    ctx.fillRect(0, y, w, 7);
    ctx.fillStyle = '#a46d5d';
    ctx.fillRect(0, y + 7, w, 16);
    const off = (row % 2) * (tileW / 2);
    ctx.fillStyle = 'rgba(52, 16, 6, 0.28)';
    for (let x = -tileW + off; x < w; x += tileW) ctx.fillRect(x, y + 7, 3, tileSpacing - 7);
  }
}

function drawCobaltSteelRoof(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // Bright Korean cobalt blue corrugated steel (#3b76d8, #558ae8)
  ctx.fillStyle = '#56769f';
  ctx.fillRect(0, 0, w, h);

  // 1024px = 6m: 골 간격 약 0.37m(64px). 골은 경사 방향(v)으로 흐른다.
  const ribW = 32;
  for (let x = 0; x < w; x += ribW * 2) {
    ctx.fillStyle = '#6587b0';
    ctx.fillRect(x, 0, 10, h);
    ctx.fillStyle = 'rgba(15, 23, 42, 0.38)';
    ctx.fillRect(x + ribW - 4, 0, 4, h);
  }
}

function drawParapetConcrete(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // 0.85m Parapet Coping Rim with Light Concrete Cap & Inner Drop Shadow
  ctx.fillStyle = '#cbd5e1';
  ctx.fillRect(0, 0, w, h);

  // Top coping edge
  ctx.fillStyle = '#f1f5f9';
  ctx.fillRect(0, 0, w, 160);

  // Coping drip edge line
  ctx.fillStyle = '#475569';
  ctx.fillRect(0, 160, w, 24);

  // Inner vertical drop shadow gradient
  const shadowGrad = ctx.createLinearGradient(0, 184, 0, h);
  shadowGrad.addColorStop(0, 'rgba(30, 41, 59, 0.45)');
  shadowGrad.addColorStop(1, 'rgba(30, 41, 59, 0.05)');
  ctx.fillStyle = shadowGrad;
  ctx.fillRect(0, 184, w, h - 184);
}

function drawPenthouseLouver(ctx: CanvasRenderingContext2D, w: number, h: number) {
  // 3.0m Elevator Traction Machine Room Penthouse
  ctx.fillStyle = '#94a3b8';
  ctx.fillRect(0, 0, w, h);

  // Aluminum acoustic ventilation louvers
  ctx.fillStyle = '#1e293b';
  ctx.fillRect(80, 80, w - 160, 480);

  ctx.fillStyle = '#cbd5e1';
  for (let y = 100; y < 540; y += 22) {
    ctx.fillRect(95, y, w - 190, 8);
  }

  // Steel machine room door (bottom center)
  const dw = 240;
  const dh = 360;
  const dx = (w - dw) / 2;
  const dy = h - dh - 20;
  ctx.fillStyle = '#475569';
  ctx.fillRect(dx, dy, dw, dh);
  ctx.strokeStyle = '#334155';
  ctx.lineWidth = 4;
  ctx.strokeRect(dx, dy, dw, dh);
  // Door handle
  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(dx + 28, dy + dh * 0.5 - 6, 12, 32);
}

// =============================================================================
// [2] 16종 독립 Material 싱글톤 캐시 초기화 함수
// =============================================================================

export function getGlobalVWorldMaterials(): THREE.MeshStandardMaterial[] {
  if (GLOBAL_VWORLD_MATERIALS && GLOBAL_VWORLD_MATERIALS.length === 16) {
    return GLOBAL_VWORLD_MATERIALS;
  }

  const materials: THREE.MeshStandardMaterial[] = [];

  // Mat 0~3: 아파트 전·후면 발코니 샤시 (4종)
  for (let i = 0; i < 4; i++) {
    const tex = createProceduralCanvasTexture((ctx, w, h) => drawApartmentFacade(ctx, w, h, i), 4);
    materials.push(new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.35,
      // 환경맵이 없는 장면이라 금속성은 반사 없이 벽만 어둡게 한다(그늘 면이 검게 보였다)
      metalness: 0.04,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    }));
  }

  // Mat 4: 아파트 측벽 Variant A - 101동 (네이비 & 오렌지 브랜드 밴드)
  {
    const tex = createProceduralCanvasTexture((ctx, w, h) => drawApartmentSideWall(ctx, w, h, 0));
    materials.push(new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.45,
      metalness: 0.03,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    }));
  }

  // Mat 5~6: 상가·오피스 기준층(2층+) 외벽 (간판 없이 정돈된 오피스 창호)
  for (let i = 0; i < 2; i++) {
    const tex = createProceduralCanvasTexture((ctx, w, h) => drawCommercialUpperFacade(ctx, w, h, i), 4);
    materials.push(new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.35,
      metalness: 0.20,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    }));
  }

  // Mat 7~9: 상가 1층 포디움 쇼윈도 & 실제 한국형 브랜드 가로 간판 (편의점, 약국/베이커리, 카페)
  for (let i = 0; i < 3; i++) {
    const tex = createProceduralCanvasTexture((ctx, w, h) => drawCommercialPodiumFacade(ctx, w, h, i), 4);
    materials.push(new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.28,
      metalness: 0.30,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    }));
  }

  // Mat 10~11: 공공청사·관공서·하이엔드 오피스 PBR 반사 유리 커튼월 (블루/에메랄드)
  for (let i = 0; i < 2; i++) {
    const tex = createProceduralCanvasTexture((ctx, w, h) => drawPublicHQFacade(ctx, w, h, i), 4);
    materials.push(new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.15,
      metalness: 0.65,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    }));
  }

  // Mat 12~13: 다세대 빌라·단독주택 (적벽돌 & 스타코)
  for (let i = 0; i < 2; i++) {
    const tex = createProceduralCanvasTexture((ctx, w, h) => drawVillaResidentialFacade(ctx, w, h, i), 4);
    materials.push(new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.55,
      metalness: 0.08,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    }));
  }

  // Mat 14: 아파트 측벽 Variant B - 102동 (버건디 & 골드 티타늄 브랜드 밴드)
  {
    const tex = createProceduralCanvasTexture((ctx, w, h) => drawApartmentSideWall(ctx, w, h, 1));
    materials.push(new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.45,
      metalness: 0.15,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    }));
  }

  // Mat 15: 아파트 측벽 Variant C - 201동 (포레스트 틸 & 실버 브랜드 밴드)
  {
    const tex = createProceduralCanvasTexture((ctx, w, h) => drawApartmentSideWall(ctx, w, h, 2));
    materials.push(new THREE.MeshStandardMaterial({
      map: tex,
      roughness: 0.45,
      metalness: 0.15,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    }));
  }

  // 22개 멀티 재질에 StreetsGL + V-World 실사 PBR 셰이더 (15cm 창호 인셋 드롭 섀도우 & GGX 스페큘러) 일괄 주입
  for (let m = 0; m < materials.length; m++) {
    attachSharedPbrShader(materials[m]);
  }

  GLOBAL_VWORLD_MATERIALS = materials;
  return GLOBAL_VWORLD_MATERIALS;
}

export function getGlobalVWorldRoofMaterials(): THREE.MeshStandardMaterial[] {
  if (GLOBAL_VWORLD_ROOF_MATERIALS && GLOBAL_VWORLD_ROOF_MATERIALS.length === 4) {
    return GLOBAL_VWORLD_ROOF_MATERIALS;
  }

  GLOBAL_VWORLD_ROOF_MATERIALS = [
    // 0: 한국형 초록색 우레탄 방수 옥상 (#2d6a4f, #3b7a57 — 상가·빌라 45%) (Mat 16)
    new THREE.MeshStandardMaterial({
      map: createProceduralCanvasTexture((ctx, w, h) => drawUrethaneGreenRoof(ctx, w, h)),
      roughness: 0.32,
      metalness: 0.10,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    }),
    // 1: 밝은 시멘트 회색 슬래브 (#94a3b8 + 중앙 3m 엘리베이터 옥탑방 — 아파트·청사 35%) (Mat 17)
    new THREE.MeshStandardMaterial({
      map: createProceduralCanvasTexture((ctx, w, h) => drawConcreteSlabRoof(ctx, w, h)),
      roughness: 0.60,
      metalness: 0.05,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    }),
    // 2: 3D 경사 박공지붕 + 적갈색 기와 (#6c3428 — 주택·학교 15%) (Mat 18)
    new THREE.MeshStandardMaterial({
      map: createProceduralCanvasTexture((ctx, w, h) => drawTerracottaTileRoof(ctx, w, h)),
      roughness: 0.55,
      metalness: 0.06,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    }),
    // 3: 코발트 블루 강판 (#3b76d8 — 5%) (Mat 19) - envMap 없는 씬 암화 방지를 위해 저금속성 적용
    new THREE.MeshStandardMaterial({
      map: createProceduralCanvasTexture((ctx, w, h) => drawCobaltSteelRoof(ctx, w, h)),
      roughness: 0.45,
      metalness: 0.08,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    }),
  ];

  for (let m = 0; m < GLOBAL_VWORLD_ROOF_MATERIALS.length; m++) {
    attachSharedPbrShader(GLOBAL_VWORLD_ROOF_MATERIALS[m]);
  }

  return GLOBAL_VWORLD_ROOF_MATERIALS;
}

export function getGlobalParapetMaterial(): THREE.MeshStandardMaterial {
  if (!GLOBAL_VWORLD_PARAPET_MATERIAL) {
    GLOBAL_VWORLD_PARAPET_MATERIAL = new THREE.MeshStandardMaterial({
      map: createProceduralCanvasTexture((ctx, w, h) => drawParapetConcrete(ctx, w, h)),
      roughness: 0.65,
      metalness: 0.05,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    });
    attachSharedPbrShader(GLOBAL_VWORLD_PARAPET_MATERIAL);
  }
  return GLOBAL_VWORLD_PARAPET_MATERIAL;
}

export function getGlobalPenthouseMaterial(): THREE.MeshStandardMaterial {
  if (!GLOBAL_VWORLD_PENTHOUSE_MATERIAL) {
    GLOBAL_VWORLD_PENTHOUSE_MATERIAL = new THREE.MeshStandardMaterial({
      map: createProceduralCanvasTexture((ctx, w, h) => drawPenthouseLouver(ctx, w, h)),
      roughness: 0.50,
      metalness: 0.15,
      vertexColors: true,
      side: THREE.DoubleSide,
      color: 0xffffff,
      depthTest: true,
      depthWrite: true,
    });
    attachSharedPbrShader(GLOBAL_VWORLD_PENTHOUSE_MATERIAL);
  }
  return GLOBAL_VWORLD_PENTHOUSE_MATERIAL;
}

/**
 * 22개 전체 Material 슬롯 일괄 반환 (geometry.addGroup 바인딩용)
 * - 0..15: 16종 외벽 Material
 * - 16..19: 4종 지붕 Material
 * - 20: 0.85m 테두리 난간(Parapet)
 * - 21: 3.0m 옥탑 권상기실(Penthouse)
 */
let VILLA_ENTRANCE_MATERIALS: THREE.MeshStandardMaterial[] | null = null;
/**
 * 빌라·주택 1층(현관): 기준층과 같은 벽에, 4칸(약 12.8m)마다 한 번 창 대신 현관문·차양을 그린다.
 * 예전엔 1층도 창만 반복돼 출입구 없는 상자처럼 보였다. [적벽돌, 스타코]
 */
export function getVillaEntranceMaterials(): THREE.MeshStandardMaterial[] {
  if (VILLA_ENTRANCE_MATERIALS) return VILLA_ENTRANCE_MATERIALS;
  VILLA_ENTRANCE_MATERIALS = [0, 1].map((variant) => {
    const tex = createProceduralCanvasTexture((ctx, w, h) => {
      drawVillaResidentialFacade(ctx, w, h, variant);
      if ((CELL_SEED - 1) % 4 !== 1) return;
      const m = w / 3.2; // 1m당 픽셀
      const dw = 1.0 * m, dh = 2.2 * m, dx = w * 0.5 - dw / 2, dy = h - dh;
      ctx.fillStyle = variant === 0 ? '#a46a56' : '#e9e4da';
      ctx.fillRect(dx - 0.8 * m, 0, dw + 1.6 * m, h); // 창 지우기
      ctx.fillStyle = '#d8d4cc'; // 문틀
      ctx.fillRect(dx - 0.08 * m, dy - 0.08 * m, dw + 0.16 * m, dh + 0.08 * m);
      ctx.fillStyle = '#5b4636'; // 현관문(짙은 갈색 철문)
      ctx.fillRect(dx, dy, dw, dh);
      ctx.fillStyle = 'rgba(255,255,255,0.10)';
      ctx.fillRect(dx + 0.08 * m, dy + 0.1 * m, dw - 0.16 * m, dh * 0.45);
      ctx.fillStyle = '#c9b48a'; // 손잡이
      ctx.fillRect(dx + dw * 0.8, dy + dh * 0.5, 0.06 * m, 0.14 * m);
      ctx.fillStyle = '#8a9096'; // 차양
      ctx.fillRect(dx - 0.35 * m, dy - 0.32 * m, dw + 0.7 * m, 0.12 * m);
      ctx.fillStyle = 'rgba(0,0,0,0.28)';
      ctx.fillRect(dx - 0.35 * m, dy - 0.2 * m, dw + 0.7 * m, 0.1 * m);
    }, 4);
    const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.55, metalness: 0.08, vertexColors: true, side: THREE.DoubleSide, color: 0xffffff });
    attachSharedPbrShader(mat);
    return mat;
  });
  return VILLA_ENTRANCE_MATERIALS;
}

export function getGlobalAllMaterialsArray(): THREE.MeshStandardMaterial[] {
  if (GLOBAL_ALL_VWORLD_REA_MATERIALS && GLOBAL_ALL_VWORLD_REA_MATERIALS.length === 22) {
    return GLOBAL_ALL_VWORLD_REA_MATERIALS;
  }

  const walls = getGlobalVWorldMaterials();
  const roofs = getGlobalVWorldRoofMaterials();
  const parapet = getGlobalParapetMaterial();
  const penthouse = getGlobalPenthouseMaterial();

  GLOBAL_ALL_VWORLD_REA_MATERIALS = [...walls, ...roofs, parapet, penthouse];
  return GLOBAL_ALL_VWORLD_REA_MATERIALS;
}

// =============================================================================
// [3] 강원 18개 시·군 건물 규모·용도별 정밀 층고 산출 엔진 (지시사항 [2-1])
// =============================================================================

export function calculateVWorldPreciseBuildingHeight(
  featProps: Record<string, any> = {},
  areaSqm: number = 150,
  minWidth: number = 10,
  seed: number = 0,
  _coordsLngLat?: [number, number]
): number {
  // [규격 5: 비건물 단일 구획 면적 > 3,800㎡ 및 폭 < 4.5m 제외]
  if (
    featProps.is_site_boundary === true ||
    featProps.is_non_building === true ||
    featProps.layer_type === 'cadastral' ||
    featProps.layer_type === 'zoning' ||
    featProps.layer_type === 'landuse' ||
    featProps.building === 'no' ||
    featProps.jimok === '임' ||
    featProps.jimok === '임야' ||
    featProps.natural === 'wood' ||
    featProps.natural === 'water' ||
    areaSqm > 3800.0 ||
    areaSqm < 30.0 ||
    minWidth < 4.5
  ) {
    return 0;
  }

  // 1) 국토부 브이월드 LT_C_SPBD 및 건축물대장의 실제 지상층수(gro_flo_co * 3.1m) 최우선 반영
  const rawFlr = Number(
    featProps.gro_flo_co ||
    featProps.grnd_flr ||
    featProps.levels ||
    featProps.FLR_CNT ||
    featProps['building:levels'] ||
    0
  );
  const rawH = Number(featProps.height || featProps.bd_hgt || featProps.hei || 0);

  if (rawFlr > 0) {
    return Math.max(6.5, rawFlr * 3.1);
  }
  if (rawH >= 4.0) {
    return rawH;
  }

  // 2) 층수 미상 건물: 폴리곤 바닥 면적(areaSqm)에 따라 강원 전역 실제 도시 비례 높이 부여
  const isApt = Boolean(
    featProps.usageType === 'apartment' ||
    featProps.bld_category === 'apartment' ||
    featProps.class === 'apartments' ||
    featProps.building === 'apartments' ||
    String(featProps.name || featProps.buld_nm || '').includes('아파트') ||
    areaSqm >= 2000.0
  );

  // 4) 아파트 단지 (15층 ~ 25층): 45.0m ~ 75.0m
  if (isApt && areaSqm >= 220) {
    return 45.0 + (Math.abs(seed) % 31) * 1.0;
  }

  // 1) 단독주택·빌라·농가 (30㎡ <= area < 220㎡): 6.5m ~ 10.0m (2~3층)
  if (areaSqm < 220 || minWidth < 7.5) {
    return 6.5 + (Math.abs(seed) % 36) * 0.1; // 6.5m ~ 10.0m
  }

  // 2) 시내 중심 상가·근린생활 (220㎡ <= area < 600㎡): 12.0m ~ 20.0m (4~6층)
  if (areaSqm >= 220 && areaSqm < 600) {
    return 12.0 + (Math.abs(seed) % 9) * 1.0; // 12.0m ~ 20.0m
  }

  // 3) 공공청사(혁신도시 심평원·건보공단·석탄공사 등)·시군청·학교·병원 (600㎡ <= area <= 3,800㎡ 비주거): 16.0m ~ 42.0m (4~13층)
  return 16.0 + (Math.abs(seed) % 27) * 1.0; // 16.0m ~ 42.0m
}

// -----------------------------------------------------------------------------
// [3-1] 건축 스타일 및 머티리얼 슬롯 분류 함수
// -----------------------------------------------------------------------------

export function classifyVWorldReaStyle(
  featProps: Record<string, any> = {},
  seed: number = 0,
  areaSqm: number = 150,
  height: number = 10,
  coordsLngLat?: [number, number]
): VWorldReaBuildingStyle {
  // 면적만으로 아파트로 보던 규칙은 층수를 아는 1~4층 상가·공장까지 발코니 외벽을 입혔다.
  // 층수가 있으면 5층 이상일 때만 면적 규칙을 쓴다.
  const knownFloors = Number(featProps.gro_flo_co || featProps.grnd_flr || featProps.levels || 0) || 0;
  const areaSuggestsApt = areaSqm >= 320.0 && areaSqm <= 2500.0 && (knownFloors === 0 || knownFloors >= 5);
  const isApt = Boolean(
    featProps.usageType === 'apartment' ||
    featProps.bld_category === 'apartment' ||
    featProps.class === 'apartments' ||
    featProps.building === 'apartments' ||
    String(featProps.name || featProps.buld_nm || '').includes('아파트') ||
    areaSuggestsApt ||
    height >= 38.0
  );

  const rawUse = String(
    featProps.usageType ||
    featProps.bld_category ||
    featProps.class ||
    featProps.building ||
    featProps.main_purps_cd_nm ||
    ''
  ).toLowerCase();

  const cLng = coordsLngLat ? coordsLngLat[0] : Number(featProps.centerLng || featProps.lng || 0);
  const cLat = coordsLngLat ? coordsLngLat[1] : Number(featProps.centerLat || featProps.lat || 0);
  const isBangokZone = cLng > 0 && cLat > 0 && VworldMasterEngine.isBangokInnovationZone(cLng, cLat);

  // [혁신도시 공공청사·관공서·학교·오피스 (Mat 5~8)]: 밝은 화강석 포디움 + 에메랄드/스카이블루 커튼월
  const isPublic =
    !isApt &&
    ((isBangokZone && (areaSqm >= 220 || height >= 14.0)) ||
      (areaSqm >= 600 &&
        (rawUse.includes('public') ||
          rawUse.includes('government') ||
          rawUse.includes('hospital') ||
          rawUse.includes('office') ||
          rawUse.includes('civic') ||
          String(featProps.name || featProps.buld_nm || '').includes('청사') ||
          String(featProps.name || featProps.buld_nm || '').includes('공단') ||
          String(featProps.name || featProps.buld_nm || '').includes('공사') ||
          String(featProps.name || featProps.buld_nm || '').includes('병원') ||
          String(featProps.name || featProps.buld_nm || '').includes('학교'))));

  // [시내 상가·근린생활 (Mat 9~12)]: 쇼윈도 기단부 + 한국형 가로 간판
  const isCommercial =
    !isApt &&
    !isPublic &&
    (rawUse.includes('commercial') ||
      rawUse.includes('retail') ||
      (areaSqm >= 200 && (areaSqm < 600 || (knownFloors >= 1 && knownFloors <= 4))));

  let slot = 0;
  let category: VWorldReaBuildingStyle['category'] = 'residential';
  let roofType: VWorldReaBuildingStyle['roofType'] = 'concrete';
  let roofMaterialIndex = 1; // 1: 시멘트 슬래브 (Mat 17)
  let computedHeight = height;

  if (isApt) {
    category = 'apartment';
    slot = Math.abs(seed) % 4; // Mat 0~3: 아파트 전·후면 발코니 샤시 (4종)
    const aptPick = Math.abs(seed) % 100;
    if (aptPick < 65) {
      roofType = 'concrete';
      roofMaterialIndex = 1; // Mat 17 밝은 콘크리트
    } else if (aptPick < 85) {
      roofType = 'urethane';
      roofMaterialIndex = 0; // Mat 16 에메랄드 우레탄
    } else {
      // 파란 강판은 실제 아파트 옥상(항공사진: 회색 콘크리트·녹색 방수)과 어긋나 콘크리트로 대체
      roofType = 'concrete';
      roofMaterialIndex = 1;
    }
    if (computedHeight < 45.0) {
      computedHeight = 48.0 + (Math.abs(seed) % 28) * 1.0; // 48m ~ 75m
    }
  } else if (isPublic) {
    category = 'public';
    // 혁신도시 및 공공청사: Mat 10~11 (2종 에메랄드/스카이블루 반사 PBR 커튼월)
    slot = 10 + (Math.abs(seed) % 2);
    const pubPick = Math.abs(seed) % 100;
    roofType = pubPick < 70 ? 'concrete' : 'zinc';
    roofMaterialIndex = pubPick < 70 ? 1 : 3;
    if (computedHeight < 25.0) {
      computedHeight = 28.0 + (Math.abs(seed) % 33) * 1.0; // 28m ~ 60m
    }
  } else if (isCommercial) {
    category = 'commercial';
    // 시내 상가·오피스 기준층: Mat 5~6 (2종 베이지 화강석, 적벽돌 오피스 창호)
    slot = 5 + (Math.abs(seed) % 2);
    const comPick = Math.abs(seed) % 100;
    if (comPick < 40) {
      roofType = 'urethane';
      roofMaterialIndex = 0; // Mat 16
    } else if (comPick < 80) {
      roofType = 'concrete';
      roofMaterialIndex = 1; // Mat 17
    } else {
      roofType = 'zinc';
      roofMaterialIndex = 3; // Mat 19
    }
    if (computedHeight < 11.0 || computedHeight > 25.0) {
      computedHeight = 12.0 + (Math.abs(seed) % 10) * 1.0; // 12m ~ 21m
    }
  } else {
    category = 'residential';
    // 단독주택·빌라: Mat 12~13 (2종 적벽돌, 스타코)
    slot = 12 + (Math.abs(seed) % 2);
    const isEastCoast = coordsLngLat ? coordsLngLat[0] >= 128.45 : false;
    const isHighland = coordsLngLat ? (coordsLngLat[1] < 37.45 && coordsLngLat[0] >= 128.15) : false;
    const pick = Math.abs(seed) % 100;
    if (isEastCoast) {
      // 강원 영동 해안권(강릉·속초·동해·삼척·고성·양양): 코발트/징크 강판 및 밝은 슬래브 비중 상향
      if (pick < 35) {
        roofType = 'gabled';
        roofMaterialIndex = 2;
      } else if (pick < 65) {
        roofType = 'concrete';
        roofMaterialIndex = 1;
      } else if (pick < 88) {
        roofType = 'zinc';
        roofMaterialIndex = 3;
      } else {
        roofType = 'urethane';
        roofMaterialIndex = 0;
      }
    } else if (isHighland) {
      // 강원 고원권(태백·평창·정선·영월): 경사 박공 및 강판 지붕 비중 상향
      if (pick < 65) {
        roofType = 'gabled';
        roofMaterialIndex = 2;
      } else if (pick < 85) {
        roofType = 'zinc';
        roofMaterialIndex = 3;
      } else {
        roofType = 'concrete';
        roofMaterialIndex = 1;
      }
    } else {
      if (pick < 55) {
        roofType = 'gabled';
        roofMaterialIndex = 2; // Mat 18 (기와)
      } else if (pick < 80) {
        roofType = 'concrete';
        roofMaterialIndex = 1; // Mat 17 (슬래브)
      } else if (pick < 90) {
        roofType = 'urethane';
        roofMaterialIndex = 0; // Mat 16 (우레탄)
      } else {
        roofType = 'zinc';
        roofMaterialIndex = 3; // Mat 19 (징크/코발트)
      }
    }
    // 건축물대장 구조를 알면 무작위 대신 그에 맞춘다: 콘크리트는 평지붕, 단층 목조·조적은 경사지붕
    const strct = String(featProps.strct || '');
    if (/콘크리트/.test(strct)) {
      if (roofType === 'gabled') {
        roofType = 'concrete';
        roofMaterialIndex = 1;
      }
    } else if (/목구조|통나무|벽돌|조적|블록|흙/.test(strct) && Number(featProps.grnd_flr) === 1 && roofType !== 'zinc') {
      roofType = 'gabled';
      roofMaterialIndex = 2;
    }
    if (computedHeight < 6.0 || computedHeight > 11.0) {
      computedHeight = 6.5 + (Math.abs(seed) % 36) * 0.1; // 6.5m ~ 10.0m
    }
  }

  return {
    slot,
    category,
    height: computedHeight,
    levels: Math.max(1, Math.round(computedHeight / 3.1)),
    roofType,
    roofMaterialIndex,
    isApartment: isApt,
    parapetHeight: 0.85,
    penthouseHeight: 3.0,
    hasPenthouse: computedHeight >= 14.0 && roofType !== 'gabled',
  };
}

// =============================================================================
// [4] 5단 입체 지오메트리 빌더 (geometry.addGroup 강제 적용 — 지시사항 [2-2])
// =============================================================================

export function buildVWorldRea5PartGeometry(
  options: BuildVWorldReaMeshOptions
): THREE.BufferGeometry {
  const {
    pts2D,
    baseElev,
    seed = 0,
    featProps = {},
    holeIndices,
    areaSqm = 150,
    minWidth = 10,
    coordsLngLat,
  } = options;

  const geometry = new THREE.BufferGeometry();
  if (!pts2D || pts2D.length < 3) return geometry;

  // 1. 정밀 층고 계산
  let finalH = options.height || 0;
  if (finalH <= 0) {
    finalH = calculateVWorldPreciseBuildingHeight(featProps, areaSqm, minWidth, seed, coordsLngLat);
  }
  finalH = Math.max(6.5, finalH);

  // 2. 바운딩 박스
  let minX = pts2D[0].x, maxX = pts2D[0].x;
  let minZ = pts2D[0].z, maxZ = pts2D[0].z;
  for (let i = 1; i < pts2D.length; i++) {
    minX = Math.min(minX, pts2D[i].x);
    maxX = Math.max(maxX, pts2D[i].x);
    minZ = Math.min(minZ, pts2D[i].z);
    maxZ = Math.max(maxZ, pts2D[i].z);
  }

  // 3. 건축 스타일 분류
  const style = classifyVWorldReaStyle(featProps, seed, areaSqm, finalH);

  const topElev = baseElev + finalH;
  const parapetTopElev = topElev + style.parapetHeight; // H + 0.85m

  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];

  geometry.clearGroups();

  function addQuad(
    pBL: [number, number, number],
    pBR: [number, number, number],
    pTR: [number, number, number],
    pTL: [number, number, number],
    norm: [number, number, number],
    uvBL: [number, number],
    uvBR: [number, number],
    uvTR: [number, number],
    uvTL: [number, number]
  ) {
    positions.push(
      pBL[0], pBL[1], pBL[2],
      pBR[0], pBR[1], pBR[2],
      pTR[0], pTR[1], pTR[2],
      pBL[0], pBL[1], pBL[2],
      pTR[0], pTR[1], pTR[2],
      pTL[0], pTL[1], pTL[2]
    );
    normals.push(
      norm[0], norm[1], norm[2],
      norm[0], norm[1], norm[2],
      norm[0], norm[1], norm[2],
      norm[0], norm[1], norm[2],
      norm[0], norm[1], norm[2],
      norm[0], norm[1], norm[2]
    );
    uvs.push(
      uvBL[0], uvBL[1],
      uvBR[0], uvBR[1],
      uvTR[0], uvTR[1],
      uvBL[0], uvBL[1],
      uvTR[0], uvTR[1],
      uvTL[0], uvTL[1]
    );
  }

  // ---------------------------------------------------------------------------
  // [Part 1 & 2: 본동 외벽 (0 ~ H) — geometry.addGroup]
  // 아파트(isApartment)인 경우:
  // - 장변(전·후면 발코니 샤시): style.slot (0..3)
  // - 단변(측벽 2개 변): slot 4 (순백 콘크리트 + 브랜드 스트라이프 + 101동 네온 배지)
  // ---------------------------------------------------------------------------
  const n = pts2D.length;
  const edgeLens: number[] = [];
  let maxEdgeLen = 0;
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const elen = Math.hypot(pts2D[next].x - pts2D[i].x, pts2D[next].z - pts2D[i].z);
    edgeLens.push(elen);
    if (elen > maxEdgeLen) maxEdgeLen = elen;
  }

  const sideWallIndices = new Set<number>();
  if (style.isApartment && finalH >= 20.0 && n >= 4) {
    const sorted = edgeLens
      .map((elen, idx) => ({ idx, elen }))
      .sort((a, b) => a.elen - b.elen);
    for (const item of sorted) {
      if (sideWallIndices.size >= 2) break;
      if (item.elen < maxEdgeLen * 0.75) {
        sideWallIndices.add(item.idx);
      }
    }
  }

  // 1) 전·후면 메인 파사드 외벽
  const startVertexMain = positions.length / 3;
  for (let i = 0; i < n; i++) {
    if (sideWallIndices.has(i)) continue;
    const next = (i + 1) % n;
    const p1 = pts2D[i];
    const p2 = pts2D[next];
    const edgeLen = edgeLens[i];
    if (edgeLen < 0.001) continue;

    const nx = -(p2.z - p1.z) / edgeLen;
    const nz = (p2.x - p1.x) / edgeLen;

    const uRepeat = edgeLen / 3.4;
    const vRepeat = finalH / 3.1;

    addQuad(
      [p1.x, baseElev, p1.z],
      [p2.x, baseElev, p2.z],
      [p2.x, topElev, p2.z],
      [p1.x, topElev, p1.z],
      [nx, 0, nz],
      [0, 0],
      [uRepeat, 0],
      [uRepeat, vRepeat],
      [0, vRepeat]
    );
  }

  const countVertexMain = positions.length / 3 - startVertexMain;
  if (countVertexMain > 0) {
    geometry.addGroup(startVertexMain, countVertexMain, style.slot); // Mat 0..15 (아파트의 경우 0..3)
  }

  // 2) 아파트 측벽 (Side Wall, Mat 4: 순백색 콘크리트 + 101동 배지)
  if (sideWallIndices.size > 0) {
    const startVertexSide = positions.length / 3;
    for (const i of sideWallIndices) {
      const next = (i + 1) % n;
      const p1 = pts2D[i];
      const p2 = pts2D[next];
      const edgeLen = edgeLens[i];
      if (edgeLen < 0.001) continue;

      const nx = -(p2.z - p1.z) / edgeLen;
      const nz = (p2.x - p1.x) / edgeLen;

      // 측벽 전체 1회 맵핑 (101동 배지가 상층부에 정위치 배치)
      const uRepeat = 1.0;
      const vRepeat = 1.0;

      addQuad(
        [p1.x, baseElev, p1.z],
        [p2.x, baseElev, p2.z],
        [p2.x, topElev, p2.z],
        [p1.x, topElev, p1.z],
        [nx, 0, nz],
        [0, 0],
        [uRepeat, 0],
        [uRepeat, vRepeat],
        [0, vRepeat]
      );
    }

    const countVertexSide = positions.length / 3 - startVertexSide;
    if (countVertexSide > 0) {
      const sideWallSlot = [4, 14, 15][Math.abs(seed) % 3];
      geometry.addGroup(startVertexSide, countVertexSide, sideWallSlot); // Mat 4, 14, 15: 101동/102동/201동 배지
    }
  }

  // ---------------------------------------------------------------------------
  // [Part 3: 0.85m 회백색 콘크리트 테두리 난간(Parapet Wall, H ~ H + 0.85m)]
  // Material Index = 20 (Parapet Slot)
  // ---------------------------------------------------------------------------
  const startVertexParapet = positions.length / 3;
  for (let i = 0; i < n; i++) {
    const next = (i + 1) % n;
    const p1 = pts2D[i];
    const p2 = pts2D[next];

    const dx = p2.x - p1.x;
    const dz = p2.z - p1.z;
    const edgeLen = Math.hypot(dx, dz);
    if (edgeLen < 0.001) continue;

    const nx = -dz / edgeLen;
    const nz = dx / edgeLen;

    const uRepeat = edgeLen / 2.0;
    const vRepeat = style.parapetHeight / 0.85;

    // 외측 난간벽
    addQuad(
      [p1.x, topElev, p1.z],
      [p2.x, topElev, p2.z],
      [p2.x, parapetTopElev, p2.z],
      [p1.x, parapetTopElev, p1.z],
      [nx, 0, nz],
      [0, 0],
      [uRepeat, 0],
      [uRepeat, vRepeat],
      [0, vRepeat]
    );
  }

  const countVertexParapet = positions.length / 3 - startVertexParapet;
  if (countVertexParapet > 0) {
    geometry.addGroup(startVertexParapet, countVertexParapet, 20); // Mat 20: Parapet
  }

  // ---------------------------------------------------------------------------
  // [Part 4: 4종 실사 옥상 바닥 (H)]
  // Material Index = 16 + roofMaterialIndex (Mat 16, 17, 18, 19)
  // ---------------------------------------------------------------------------
  const startVertexRoof = positions.length / 3;
  const flatCoords: number[] = [];
  for (let i = 0; i < pts2D.length; i++) {
    flatCoords.push(pts2D[i].x, pts2D[i].z);
  }

  try {
    const triangles = Earcut(flatCoords, holeIndices, 2);
    const spanX = Math.max(1, maxX - minX);
    const spanZ = Math.max(1, maxZ - minZ);

    for (let t = 0; t < triangles.length; t += 3) {
      const idxA = triangles[t];
      const idxB = triangles[t + 1];
      const idxC = triangles[t + 2];

      const pA = pts2D[idxA];
      const pB = pts2D[idxB];
      const pC = pts2D[idxC];

      if (!pA || !pB || !pC) continue;

      positions.push(
        pA.x, topElev, pA.z,
        pB.x, topElev, pB.z,
        pC.x, topElev, pC.z
      );
      normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0);

      uvs.push(
        (pA.x - minX) / spanX, (pA.z - minZ) / spanZ,
        (pB.x - minX) / spanX, (pB.z - minZ) / spanZ,
        (pC.x - minX) / spanX, (pC.z - minZ) / spanZ
      );
    }
  } catch {}

  const countVertexRoof = positions.length / 3 - startVertexRoof;
  if (countVertexRoof > 0) {
    const roofSlot = 16 + style.roofMaterialIndex; // 16, 17, 18, 19
    geometry.addGroup(startVertexRoof, countVertexRoof, roofSlot);
  }

  // ---------------------------------------------------------------------------
  // [Part 5: 4층 이상 (H >= 12m) 옥탑 엘리베이터 권상기실 (Penthouse Box)]
  // Material Index = 21 (Penthouse Slot)
  // ---------------------------------------------------------------------------
  if (style.hasPenthouse) {
    const startVertexPenthouse = positions.length / 3;
    const cX = (minX + maxX) / 2;
    const cZ = (minZ + maxZ) / 2;
    const halfW = Math.min(3.5, (maxX - minX) * 0.22);
    const halfD = Math.min(3.5, (maxZ - minZ) * 0.22);
    const pentH = 3.0;
    const pBottom = topElev;
    const pTop = topElev + pentH;

    const pBoxPts = [
      { x: cX - halfW, z: cZ - halfD },
      { x: cX + halfW, z: cZ - halfD },
      { x: cX + halfW, z: cZ + halfD },
      { x: cX - halfW, z: cZ + halfD },
    ];

    for (let i = 0; i < 4; i++) {
      const next = (i + 1) % 4;
      const pA = pBoxPts[i];
      const pB = pBoxPts[next];

      addQuad(
        [pA.x, pBottom, pA.z],
        [pB.x, pBottom, pB.z],
        [pB.x, pTop, pB.z],
        [pA.x, pTop, pA.z],
        [0, 0, 1],
        [0, 0], [1, 0], [1, 1], [0, 1]
      );
    }

    // Penthouse Roof
    positions.push(
      pBoxPts[0].x, pTop, pBoxPts[0].z,
      pBoxPts[1].x, pTop, pBoxPts[1].z,
      pBoxPts[2].x, pTop, pBoxPts[2].z,
      pBoxPts[0].x, pTop, pBoxPts[0].z,
      pBoxPts[2].x, pTop, pBoxPts[2].z,
      pBoxPts[3].x, pTop, pBoxPts[3].z
    );
    normals.push(0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0);
    uvs.push(0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1);

    const countVertexPenthouse = positions.length / 3 - startVertexPenthouse;
    if (countVertexPenthouse > 0) {
      geometry.addGroup(startVertexPenthouse, countVertexPenthouse, 21); // Mat 21
    }
  }

  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.computeBoundingSphere();

  return geometry;
}

// =============================================================================
// [5] 밝은 서울식 주광 조명 시스템
// =============================================================================

export function setupSeoulDaylightLighting(scene: THREE.Scene): {
  ambientLight: THREE.AmbientLight;
  hemisphereLight: THREE.HemisphereLight;
  directionalLight: THREE.DirectionalLight;
} {
  const ambientLight = new THREE.AmbientLight(0xffffff, 1.35);
  const hemisphereLight = new THREE.HemisphereLight(0xffffff, 0xe2e8f0, 1.0);
  const directionalLight = new THREE.DirectionalLight(0xffffff, 1.45);

  directionalLight.position.set(200, 450, 150);

  scene.add(ambientLight);
  scene.add(hemisphereLight);
  scene.add(directionalLight);

  return { ambientLight, hemisphereLight, directionalLight };
}

// =============================================================================
// [6] MapLibre 네이티브 5단 fill-extrusion 실사 레이어 및 패턴 연동
// =============================================================================

export const VWORLD_REA_PATTERN_IDS = {
  PODIUM_COMMERCIAL: 'vworld-rea-podium-signboard',
  WINDOW_FACADE_GRID: 'vworld-rea-window-facade-grid',
  ROOF_PARAPET_AO: 'vworld-rea-roof-parapet-ao',
  PENTHOUSE_CORE: 'vworld-rea-penthouse-core',
} as const;

export function ensureVWorldReaPatterns(map: maplibregl.Map): void {
  if (!map || typeof document === 'undefined') return;

  const patterns = [
    {
      id: VWORLD_REA_PATTERN_IDS.PODIUM_COMMERCIAL,
      draw: (ctx: CanvasRenderingContext2D, size: number) => {
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(0, 0, size, size);
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(8, 8, size - 16, 40);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(20, 22, size - 40, 12);
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(8, 60, size - 16, size - 68);
        ctx.fillStyle = 'rgba(254, 240, 138, 0.45)';
        ctx.fillRect(12, 64, size - 24, 40);
      },
    },
    {
      id: VWORLD_REA_PATTERN_IDS.WINDOW_FACADE_GRID,
      draw: (ctx: CanvasRenderingContext2D, size: number) => {
        ctx.fillStyle = '#f8fafc';
        ctx.fillRect(0, 0, size, size);
        const cols = 4, rows = 4;
        const cW = size / cols, cH = size / rows;
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            ctx.fillStyle = '#ffffff';
            ctx.fillRect(c * cW + 4, r * cH + 4, cW - 8, cH - 8);
            ctx.fillStyle = '#1e293b';
            ctx.fillRect(c * cW + 7, r * cH + 7, cW - 14, cH - 14);
            ctx.strokeStyle = '#ffffff';
            ctx.lineWidth = 1.5;
            ctx.strokeRect(c * cW + 7, r * cH + 7, cW - 14, cH - 14);
          }
        }
      },
    },
    {
      id: VWORLD_REA_PATTERN_IDS.ROOF_PARAPET_AO,
      draw: (ctx: CanvasRenderingContext2D, size: number) => {
        ctx.fillStyle = '#cbd5e1';
        ctx.fillRect(0, 0, size, size);
        const g = ctx.createLinearGradient(0, size - 32, 0, size);
        g.addColorStop(0, 'rgba(15, 23, 42, 0.0)');
        g.addColorStop(1, 'rgba(15, 23, 42, 0.65)');
        ctx.fillStyle = g;
        ctx.fillRect(0, size - 32, size, 32);
      },
    },
    {
      id: VWORLD_REA_PATTERN_IDS.PENTHOUSE_CORE,
      draw: (ctx: CanvasRenderingContext2D, size: number) => {
        ctx.fillStyle = '#94a3b8';
        ctx.fillRect(0, 0, size, size);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(16, 16, Math.round(size * 0.45), Math.round(size * 0.55));
        ctx.fillStyle = '#cbd5e1';
        for (let y = 20; y < size * 0.55; y += 6) {
          ctx.fillRect(18, y, Math.round(size * 0.45) - 4, 2.5);
        }
      },
    },
  ];

  for (const p of patterns) {
    if (!map.hasImage(p.id)) {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 256;
        canvas.height = 256;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          p.draw(ctx, 256);
          const img = ctx.getImageData(0, 0, 256, 256);
          map.addImage(p.id, img);
        }
      } catch (err) {
        console.warn(`[VWorldReaRenderer] addImage notice (${p.id}):`, err);
      }
    }
  }
}

// =============================================================================
// [7] VWorldReaRenderer 마스터 통합 클래스
// =============================================================================

export class VWorldReaRenderer {
  public static getMaterials(): THREE.MeshStandardMaterial[] {
    return getGlobalVWorldMaterials();
  }

  public static getRoofMaterials(): THREE.MeshStandardMaterial[] {
    return getGlobalVWorldRoofMaterials();
  }

  public static getAllMaterials(): THREE.MeshStandardMaterial[] {
    return getGlobalAllMaterialsArray();
  }

  public static calculatePreciseHeight(
    featProps: Record<string, any> = {},
    areaSqm: number = 150,
    minWidth: number = 10,
    seed: number = 0,
    coordsLngLat?: [number, number]
  ): number {
    return calculateVWorldPreciseBuildingHeight(featProps, areaSqm, minWidth, seed, coordsLngLat);
  }

  public static classifyBuildingStyle(
    featProps: Record<string, any> = {},
    seed: number = 0,
    areaSqm: number = 150,
    height: number = 10,
    coordsLngLat?: [number, number]
  ): VWorldReaBuildingStyle {
    return classifyVWorldReaStyle(featProps, seed, areaSqm, height, coordsLngLat);
  }

  public static buildBuildingGeometry(options: BuildVWorldReaMeshOptions): THREE.BufferGeometry {
    return buildVWorldRea5PartGeometry(options);
  }

  public static setupLighting(scene: THREE.Scene) {
    return setupSeoulDaylightLighting(scene);
  }

  public static ensurePatterns(map: maplibregl.Map): void {
    ensureVWorldReaPatterns(map);
  }
}
