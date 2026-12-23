/**
 * lib/vendor/precisionBuildingBuilder.ts
 *
 * [GeoBrief 3D 2단계: V-World급 5단 분리형 초정밀 3D 건축 지오메트리 & 3-LOD 최적화 엔진]
 *
 * 1. 3단계 동적 LOD(Level of Detail) 아키텍처:
 *    - LOD 3 (High, 근거리): 5단 서브구조물 100% 완전 표출
 *      * 1단: 0.2m 돌출 화강석 포디움 + 0.35m 돌출 가로 간판 박스(3면) / 아파트 현관 포치 & 캐노피
 *      * 2단: 3.2m 베이 × 3.0m 층고 정밀 UV 타일링, 고층 아파트 양 끝단 측벽(Slot 16) 분리
 *      * 3단: 3면 3D 파라펫 난간 (외벽-0.35m 상판 턱-내벽 안쪽 옥상 바닥 홈 및 AO 그림자)
 *      * 4단: 용도별 옥상 바닥 슬래브 (우레탄 녹색, 콘크리트 슬래브, 박공기와, 징크) + 처마 돌출 & 게이블 박공벽 차폐
 *      * 5단: 엘리베이터 옥탑방 코어 + 실외기 + [신규] 태양광 발전 패널 어레이 + 원통형 FRP 물탱크 + 공공청사 옥상 정원
 *    - LOD 2 (Medium, 중거리): 시각적 형상은 온전히 유지하면서 미세 부속물(간판 측면/실외기)을 생략하여 정점 45% 절감
 *    - LOD 1 (Low, 원거리): 단일 외벽 쿼드 + 단일 솔리드 옥상 바닥 캡(지붕 소실 0%, 정점 80% 절감, 수만 동 60fps 보장)
 */

import * as THREE from 'three';
import earcut from 'earcut';
import { skeletonRoofFaces } from '@/utils/skeletonRoof';
import {
  BuildingStyleAssignment,
  classifyBuildingStyle,
  ROOF_COLORS,
} from '@/utils/precisionBuildingMaterials';
import {
  computeOrientedGableRidge,
  computeVisualPoleOfInaccessibility,
  normalizePolygonCcw,
} from '@/lib/vendor/vworldOpenSourceSuite';

const Earcut = (earcut as any).default || earcut;

export interface Point2D {
  x: number;
  z: number;
}

export type AddSlotQuadFn = (
  slotIndex: number,
  pBL: [number, number, number],
  pBR: [number, number, number],
  pTR: [number, number, number],
  pTL: [number, number, number],
  norm: [number, number, number],
  uvBL: [number, number],
  uvBR: [number, number],
  uvTR: [number, number],
  uvTL: [number, number],
  color?: [number, number, number]
) => void;

export type AddSlotTriangleFn = (
  slotIndex: number,
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  norm: [number, number, number],
  uv0: [number, number],
  uv1: [number, number],
  uv2: [number, number],
  color?: [number, number, number]
) => void;

export type AddRooftopQuadFn = (
  pBL: [number, number, number],
  pBR: [number, number, number],
  pTR: [number, number, number],
  pTL: [number, number, number],
  norm: [number, number, number],
  uvBL: [number, number],
  uvBR: [number, number],
  uvTR: [number, number],
  uvTL: [number, number],
  color?: [number, number, number]
) => void;

export type AddRooftopTriangleFn = (
  p0: [number, number, number],
  p1: [number, number, number],
  p2: [number, number, number],
  norm: [number, number, number],
  uv0: [number, number],
  uv1: [number, number],
  uv2: [number, number],
  color?: [number, number, number]
) => void;

export interface PrecisionBuildingOptions {
  pts2D: Point2D[];
  baseElev: number;
  height: number;
  seed: number;
  edgeLens: number[];
  maxEdgeLen: number;
  minEdgeLen: number;
  featProps?: Record<string, any>;
  centerLngLat?: [number, number];
  holeIndices?: number[];
  innerRings2D?: Point2D[][];
  lodLevel?: 1 | 2 | 3;
  addSlotQuad: AddSlotQuadFn;
  addSlotTriangle: AddSlotTriangleFn;
  addRooftopQuad: AddRooftopQuadFn;
  addRooftopTriangle: AddRooftopTriangleFn;
}

export class PrecisionBuildingBuilder {
  /**
   * Builds a watertight oriented gable roof from the polygon's major axis ridge.
   */
  /** 삼각형 실제 면 법선(위쪽을 향하게). 경사 지붕 명암·재질 판정에 쓴다. */
  private static upwardFaceNormal(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number]
  ): [number, number, number] {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    if (ny < 0) { nx = -nx; ny = -ny; nz = -nz; }
    return [nx / len, ny / len, nz / len];
  }

  /** 지붕 질감 한 장이 차지하는 실제 크기(m). 면 크기와 상관없이 기와 줄·골판 간격이 일정하게 보이게 한다. */
  private static readonly ROOF_TEX_M = 6;

  /**
   * 경사면 삼각형의 실측 UV. u = 처마(a→b) 방향 거리, v = 처마선에서 잰 경사 길이.
   * ridgeBase=true면 a·b가 용마루(같은 높이)이고 c가 처마 꼭짓점이다.
   */
  private static slopeUV(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    ridgeBase = false
  ): [[number, number], [number, number], [number, number]] {
    const S = PrecisionBuildingBuilder.ROOF_TEX_M;
    let ex = b[0] - a[0];
    let ez = b[2] - a[2];
    const len = Math.hypot(ex, ez) || 1;
    ex /= len;
    ez /= len;
    const dx = c[0] - a[0];
    const dz = c[2] - a[2];
    const along = dx * ex + dz * ez;
    const perp = Math.abs(dx * ez - dz * ex);
    const slant = Math.hypot(perp, c[1] - a[1]) / S;
    // 처마선이 v=0이 되도록: 용마루 기준이면 a·b가 위쪽(v=slant), c가 처마(v=0)
    return ridgeBase
      ? [[0, slant], [len / S, slant], [along / S, 0]]
      : [[0, 0], [len / S, 0], [along / S, slant]];
  }

  private static buildOrientedGableRoof(
    pts2D: Point2D[],
    cx: number,
    cz: number,
    topElev: number,
    ridgeHeight: number,
    roofColorRgb: [number, number, number],
    addRooftopTriangle: AddRooftopTriangleFn
  ): void {
    // ㄱ자·ㄷ자 평면: 용마루 두 점에 부채꼴로 이으면 지붕이 외벽 밖으로 나가므로 변마다 한 면씩 만든다
    const faces = skeletonRoofFaces(pts2D);
    if (faces) {
      const S = PrecisionBuildingBuilder.ROOF_TEX_M;
      const slope = Math.min(0.7, ridgeHeight / Math.max(...faces.flatMap((f) => f.ring.map((p) => p.rise)))); // 최대 35°
      for (const { a, b, ring } of faces) {
        const len = Math.hypot(b.x - a.x, b.z - a.z);
        const at = ring.map((p): [number, number, number] => [p.x, topElev + p.rise * slope, p.z]);
        const uv = ring.map((p): [number, number] => [
          ((p.x - a.x) * (b.x - a.x) + (p.z - a.z) * (b.z - a.z)) / len / S,
          (p.rise * Math.hypot(1, slope)) / S,
        ]);
        const tri = Earcut(ring.flatMap((p) => [p.x, p.z]));
        for (let k = 0; k < tri.length; k += 3) {
          const [i, j, l] = [tri[k], tri[k + 1], tri[k + 2]];
          addRooftopTriangle(at[i], at[j], at[l], PrecisionBuildingBuilder.upwardFaceNormal(at[i], at[j], at[l]), uv[i], uv[j], uv[l], roofColorRgb);
        }
      }
      return;
    }

    const N = pts2D.length;
    const ridgeElev = topElev + ridgeHeight;
    const ridge = computeOrientedGableRidge(pts2D, cx, cz);
    const r0: [number, number, number] = [ridge.p0[0], ridgeElev, ridge.p0[1]];
    const r1: [number, number, number] = [ridge.p1[0], ridgeElev, ridge.p1[1]];
    const edgeTargets: number[] = new Array(N);
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const midX = (pts2D[i].x + pts2D[j].x) * 0.5;
      const midZ = (pts2D[i].z + pts2D[j].z) * 0.5;
      const d0 = (midX - r0[0]) * (midX - r0[0]) + (midZ - r0[2]) * (midZ - r0[2]);
      const d1 = (midX - r1[0]) * (midX - r1[0]) + (midZ - r1[2]) * (midZ - r1[2]);
      edgeTargets[i] = d0 <= d1 ? 0 : 1;
      const ta: [number, number, number] = [pts2D[i].x, topElev, pts2D[i].z];
      const tb: [number, number, number] = [pts2D[j].x, topElev, pts2D[j].z];
      const tc = edgeTargets[i] === 0 ? r0 : r1;
      const [ua, ub, uc] = PrecisionBuildingBuilder.slopeUV(ta, tb, tc);
      addRooftopTriangle(
        ta,
        tb,
        tc,
        PrecisionBuildingBuilder.upwardFaceNormal(ta, tb, tc),
        ua,
        ub,
        uc,
        roofColorRgb
      );
    }
    // Seal ridge transitions between r0 and r1 fans so the gable roof is watertight
    for (let i = 0; i < N; i++) {
      const prev = (i - 1 + N) % N;
      if (edgeTargets[prev] !== edgeTargets[i]) {
        const first = edgeTargets[prev] === 0 ? r0 : r1;
        const second = edgeTargets[prev] === 0 ? r1 : r0;
        const sa: [number, number, number] = [pts2D[i].x, topElev, pts2D[i].z];
        // 처마 꼭짓점 sa에서 용마루 쪽으로 오르는 면이라 sa를 처마선으로 보고 같은 실측 UV를 쓴다
        const [va, vb, vc] = PrecisionBuildingBuilder.slopeUV(first, second, sa, true);
        addRooftopTriangle(
          sa,
          first,
          second,
          PrecisionBuildingBuilder.upwardFaceNormal(sa, first, second),
          vc,
          va,
          vb,
          roofColorRgb
        );
      }
    }
  }

  /**
   * 5단 분리형 초정밀 3D 건물 지오메트리 & 동적 3-LOD 빌더
   */
  public static buildBuilding(options: PrecisionBuildingOptions): void {
    const {
      pts2D: rawPts2D,
      baseElev,
      height: rawHeight,
      seed,
      edgeLens,
      maxEdgeLen,
      featProps = {},
      centerLngLat,
      holeIndices = [],
      lodLevel = 3,
      addSlotQuad: rawAddSlotQuad,
      addSlotTriangle,
      addRooftopQuad,
      addRooftopTriangle,
    } = options;

    const pts2D = normalizePolygonCcw(rawPts2D);
    const N = pts2D.length;
    if (N < 3) return;

    // 면적 및 중심 계산
    let sumX = 0;
    let sumZ = 0;
    let signedArea = 0;
    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      sumX += pts2D[i].x;
      sumZ += pts2D[i].z;
      signedArea += pts2D[i].x * (-pts2D[j].z) - pts2D[j].x * (-pts2D[i].z);
    }
    const areaSqm = Math.max(10, Math.abs(signedArea) * 0.5);
    const cx = sumX / N;
    const cz = sumZ / N;

    // [2단계 핵심] Bounding Box 최소 폭 산출 및 뾰족 기둥(바늘 타워) 강제 클램핑 (250㎡ 미만 또는 폭 8m 미만: 최대 12m)
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < N; i++) {
      const p = pts2D[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    const minWidth = Math.min(Math.max(1, maxX - minX), Math.max(1, maxZ - minZ));
    const spanX = Math.max(1, maxX - minX);
    const spanZ = Math.max(1, maxZ - minZ);
    const uvScale = Math.max(1, Math.floor(Math.max(spanX, spanZ) / 28));

    const getRoofUv = (px: number, pz: number): [number, number] => [
      ((px - minX) / spanX) * uvScale,
      ((pz - minZ) / spanZ) * uvScale,
    ];

    const rawFlr = Number(
      featProps.gro_flo_co ||
      featProps.grnd_flr ||
      featProps.levels ||
      featProps.FLR_CNT ||
      featProps['building:levels'] ||
      0
    );

    const isApartmentFeat =
      featProps.building === 'apartments' ||
      featProps.usageType === 'apartment' ||
      featProps.bld_category === 'apartment' ||
      String(featProps.buld_nm || featProps.name || '').includes('아파트');

    let clampedHeight = Math.max(6.0, rawHeight);
    if (rawFlr > 0) {
      // [1순위] 실제 층수: 층고 3.0m(외벽 텍스처 한 칸과 같음) + 기초 0.8m.
      // 호출자(RealisticKoreanCityLayer)가 경사 보정·공장 높이를 더해 넘기므로 그 값이 더 크면 존중한다.
      clampedHeight = Math.max(rawFlr * 3.0 + 0.8, rawHeight);
    } else if (rawHeight >= 3.0) {
      clampedHeight = rawHeight;
    } else if (areaSqm < 220 || minWidth < 7.5) {
      // 단독주택·다세대 빌라·농어촌 주택 (30㎡ <= area < 220㎡): 6.5m ~ 10.0m (2~3층)
      clampedHeight = Math.min(10.0, Math.max(6.5, 6.5 + (seed % 36) * 0.1));
    } else if (isApartmentFeat || areaSqm >= 2000 || (maxEdgeLen && maxEdgeLen >= 35.0)) {
      // 아파트 단지 주거동: 45m ~ 75m (15층 ~ 25층)
      clampedHeight = Math.min(75.0, Math.max(45.0, 45.0 + (seed % 31) * 1.0));
    } else if (areaSqm >= 220 && areaSqm < 600) {
      // 시내 중심 상가·근린생활 (220㎡ <= area < 600㎡): 12.0m ~ 20.0m (4~6층)
      clampedHeight = Math.min(20.0, Math.max(12.0, 12.0 + (seed % 9) * 1.0));
    } else if (areaSqm >= 600) {
      // 공공청사·시군청·학교·병원 (600㎡ <= area <= 3,800㎡ 비주거): 16.0m ~ 42.0m (4~13층)
      clampedHeight = Math.min(42.0, Math.max(16.0, 16.0 + (seed % 27) * 1.0));
    }
    const height = clampedHeight;
    const topElev = baseElev + height;
    // [V-World 3D 실사화: 강원 경사지 기초 스커트 고도화] 건물 크기와 경사에 맞춰 최대 -8.0m까지 지반에 완벽 밀착
    const skirtDepth = Math.max(4.5, Math.min(8.0, (maxEdgeLen || 20) * 0.22));
    const groundElev = Math.max(0, baseElev - skirtDepth);

    // 16종 독립 스타일 배분
    const style: BuildingStyleAssignment = classifyBuildingStyle(
      featProps,
      seed,
      areaSqm,
      height,
      centerLngLat
    );

    // 외벽 무늬(4×4칸)를 건물마다 정수 칸만큼 밀어 같은 창 배열이 반복되지 않게 하고(층·베이 정렬은 그대로),
    // 색을 넘기지 않는 근경 벽에도 건물 색조를 입힌다(예전엔 다가갈수록 모든 벽이 같은 색이 됐다).
    const uShift = Math.abs(seed) % 4;
    const vShift = Math.floor(Math.abs(seed) / 4) % 4;
    const addSlotQuad: AddSlotQuadFn = (slot, a, b, c, d, n, uvA, uvB, uvC, uvD, color) => {
      const isWall = slot <= 13 && slot !== 4 || slot === 24 || slot === 25;
      if (!isWall) return rawAddSlotQuad(slot, a, b, c, d, n, uvA, uvB, uvC, uvD, color);
      const sh = (uv: [number, number]): [number, number] => [uv[0] + uShift, uv[1] + vShift];
      rawAddSlotQuad(slot, a, b, c, d, n, sh(uvA), sh(uvB), sh(uvC), sh(uvD), color ?? style.wallColorRgb);
    };

    const isApartment = style.category === 'apartment';
    const isCommercial = style.category === 'commercial';
    const isPublic = style.category === 'public';
    const isLowRise = style.category === 'villa';

    // 1층 기단부 높이 결정
    const podiumH = Math.min(height, 3.8);
    const mainH = height - podiumH;
    const podiumElev = baseElev + podiumH;
    // 기단(1층) 외벽은 기초 스커트(지하 4.5~8m)까지 내려가므로, 텍스처 한 층(3.0m)을 기단 윗면 기준으로 맞춘다.
    // (예전에는 스커트 포함 전체에 한 층을 늘려 붙여 1층 창이 위아래로 찌그러졌다)
    const podiumV0 = 1 - (podiumElev - groundElev) / 3.0;

    // 아파트 측벽 판별 (높이 24m 이상 고층 아파트에서 가장 짧은 2개 변)
    const sideWallEdgeIndices = new Set<number>();
    if (isApartment && height >= 24.0 && N >= 4) {
      const sortedEdges = edgeLens
        .map((elen, idx) => ({ idx, elen }))
        .sort((a, b) => a.elen - b.elen);
      for (const item of sortedEdges) {
        if (sideWallEdgeIndices.size >= 2) break;
        if (item.elen < maxEdgeLen * 0.75) {
          sideWallEdgeIndices.add(item.idx);
        }
      }
    }

    // 공장·창고: 가장 긴 두 외벽에 셔터 출입구를 붙여 민짜 패널 벽을 깬다.
    // 재질은 옥탑 기계실(21번)의 루버 살 부분만 잘라 써서 가로살 셔터처럼 보이게 한다.
    if (style.category === 'industrial' && lodLevel !== 1 && height >= 6.0) {
      // baseElev는 최저 모서리보다 낮게 잡혀 있어(경사 매립) 문 아래쪽은 땅에 묻힌다.
      // 그래서 문 윗선을 벽 높이 기준으로 잡고, 아래는 기초 쪽까지 내려 지면에서 잘리게 한다.
      const doorTop = baseElev + Math.max(4.0, height * 0.62);
      const doorBottom = groundElev;
      const doorW = 4.5;
      const longEdges = pts2D
        .map((p, i) => {
          const q = pts2D[(i + 1) % N];
          return { i, len: Math.hypot(q.x - p.x, q.z - p.z) };
        })
        .filter((e) => e.len >= 14)
        .sort((a, b) => b.len - a.len)
        .slice(0, 2);
      for (const { i, len } of longEdges) {
        const p0 = pts2D[i];
        const p1 = pts2D[(i + 1) % N];
        let ux = (p1.x - p0.x) / len;
        let uz = (p1.z - p0.z) / len;
        let ox = p0.x;
        let oz = p0.z;
        // 바깥쪽을 향하게: 변 중점에서 중심 반대쪽이 법선이 되도록 방향을 맞춘다(셔터 재질은 단면)
        if ((-uz) * ((p0.x + p1.x) / 2 - cx) + ux * ((p0.z + p1.z) / 2 - cz) < 0) {
          ox = p1.x;
          oz = p1.z;
          ux = -ux;
          uz = -uz;
        }
        const nx = -uz;
        const nz = ux;
        const off = 0.06; // 벽면 Z-fighting 방지
        const count = Math.min(3, Math.floor(len / 22) + 1);
        for (let k = 0; k < count; k++) {
          const jitter = (((seed >> (k + i)) % 3) - 1) * 0.1;
          const mid = len * Math.min(0.85, Math.max(0.15, (k + 0.5) / count + jitter / count));
          const a = mid - doorW / 2;
          const b = mid + doorW / 2;
          const ax = ox + ux * a + nx * off;
          const az = oz + uz * a + nz * off;
          const bx = ox + ux * b + nx * off;
          const bz = oz + uz * b + nz * off;
          addSlotQuad(
            21,
            [ax, doorBottom, az],
            [bx, doorBottom, bz],
            [bx, doorTop, bz],
            [ax, doorTop, az],
            [nx, 0, nz],
            [0.12, 0.5],
            [0.88, 0.5],
            [0.88, 0.88],
            [0.12, 0.88],
            [0.92, 0.93, 0.95]
          );
        }
      }
    }

    // =========================================================================
    // [LOD 1: 원거리 시점 (거리 > 1400m 또는 줌 < 14.0)]
    // 단일 외벽 쿼드 + 단일 솔리드 옥상 바닥 캡 (버텍스 80% 절감, 지붕 소실 0%)
    // =========================================================================
    if (lodLevel === 1) {
      // 1~2단 일체형 외벽
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N;
        const elen = edgeLens[i];
        if (elen < 0.1) continue;

        const p0 = pts2D[i];
        const p1 = pts2D[j];
        const dx = p1.x - p0.x;
        const dz = p1.z - p0.z;
        const normLen = Math.hypot(dx, dz) || 1;
        const nx = -dz / normLen;
        const nz = dx / normLen;

        const pBL: [number, number, number] = [p0.x, groundElev, p0.z];
        const pBR: [number, number, number] = [p1.x, groundElev, p1.z];
        const pTR: [number, number, number] = [p1.x, topElev, p1.z];
        const pTL: [number, number, number] = [p0.x, topElev, p0.z];

        const isSide = sideWallEdgeIndices.has(i);
        const slot = isSide ? style.sideWallSlot : style.facadeSlot;
        let u0 = 0, u1 = 1;
        let v0 = 0, v1 = 1;
        if (isApartment) {
          if (isSide) {
            u0 = 0.0;
            u1 = 1.0;
            v0 = 0.0;
            v1 = 1.0;
          } else {
            u0 = 0.0;
            u1 = elen / 3.2;
            v0 = 0.0;
            v1 = height / 3.0;
          }
        } else {
          // [V-World 원경 모아레 제거] LOD 1에서는 UV 밀도를 절반으로 완화해 창문이 검게 뭉치지 않도록 보정
          u0 = 0.0;
          u1 = Math.max(1.0, elen / 6.4);
          v0 = 0.0;
          v1 = Math.max(1.0, height / 6.0);
        }

        addSlotQuad(slot, pBL, pBR, pTR, pTL, [nx, 0, nz], [u0, v0], [u1, v0], [u1, v1], [u0, v1], style.wallColorRgb);
      }

      // 4단: 단일 솔리드 옥상 바닥 캡 (절대 지붕 뚫림 없음)
      if (style.roofType === 'gabled') {
        PrecisionBuildingBuilder.buildOrientedGableRoof(
          pts2D,
          cx,
          cz,
          topElev,
          2.0,
          style.roofColorRgb,
          addRooftopTriangle
        );
      } else {
        // [2단계: 원거리 LOD 1에서도 0.85m 외곽 돌출 난간(Parapet) 생성]
        const parapetH = 0.85;
        const parapetTopElev = topElev + parapetH;
        for (let i = 0; i < N; i++) {
          const j = (i + 1) % N;
          const p0 = pts2D[i];
          const p1 = pts2D[j];
          const dx = p1.x - p0.x;
          const dz = p1.z - p0.z;
          const normLen = Math.hypot(dx, dz) || 1;
          const nx = -dz / normLen;
          const nz = dx / normLen;
          addRooftopQuad(
            [p0.x, topElev, p0.z],
            [p1.x, topElev, p1.z],
            [p1.x, parapetTopElev, p1.z],
            [p0.x, parapetTopElev, p0.z],
            [nx, 0, nz],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            style.parapetColorRgb
          );
        }

        const flatCoords: number[] = [];
        for (const p of pts2D) {
          flatCoords.push(p.x, p.z);
        }
        const triIndices = Earcut(flatCoords, holeIndices, 2);
        for (let k = 0; k < triIndices.length; k += 3) {
          const pA = pts2D[triIndices[k]];
          const pB = pts2D[triIndices[k + 1]];
          const pC = pts2D[triIndices[k + 2]];
          if (!pA || !pB || !pC) continue;

          addRooftopTriangle(
            [pA.x, topElev, pA.z],
            [pB.x, topElev, pB.z],
            [pC.x, topElev, pC.z],
            [0, 1, 0],
            getRoofUv(pA.x, pA.z),
            getRoofUv(pB.x, pB.z),
            getRoofUv(pC.x, pC.z),
            style.roofColorRgb
          );
        }
      }
      return;
    }

    // =========================================================================
    // [LOD 2: 중거리 시점 (거리 600m ~ 1400m 또는 줌 14.0 ~ 15.2)]
    // 기단부 외벽 + 기준층 창문 타일링 + 단일 옥상 난간 + 옥탑 코어 (버텍스 45% 절감)
    // =========================================================================
    if (lodLevel === 2) {
      // 1단 기단부 (돌출 간판 및 포치 생략)
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N;
        const elen = edgeLens[i];
        if (elen < 0.1) continue;

        const p0 = pts2D[i];
        const p1 = pts2D[j];
        const dx = p1.x - p0.x;
        const dz = p1.z - p0.z;
        const normLen = Math.hypot(dx, dz) || 1;
        const nx = -dz / normLen;
        const nz = dx / normLen;

        const pBL: [number, number, number] = [p0.x, groundElev, p0.z];
        const pBR: [number, number, number] = [p1.x, groundElev, p1.z];
        const pTR: [number, number, number] = [p1.x, podiumElev, p1.z];
        const pTL: [number, number, number] = [p0.x, podiumElev, p0.z];

        const isSide = sideWallEdgeIndices.has(i);
        const slot = isSide ? style.sideWallSlot : isApartment ? style.facadeSlot : style.podiumSlot;
        let u0 = 0, u1 = 1;
        if (isApartment) {
          if (isSide) {
            u0 = 0.0;
            u1 = 1.0;
          } else {
            u0 = 0.0;
            u1 = elen / 3.2;
          }
        } else {
          u0 = 0.0;
          u1 = elen / 3.2;
        }

        const podiumAoTint: [number, number, number] = [
          style.wallColorRgb[0] * 0.88,
          style.wallColorRgb[1] * 0.88,
          style.wallColorRgb[2] * 0.90,
        ];
        addSlotQuad(slot, pBL, pBR, pTR, pTL, [nx, 0, nz], [u0, isSide ? 0 : podiumV0], [u1, isSide ? 0 : podiumV0], [u1, 1], [u0, 1], podiumAoTint);

        // 2단 본동 외벽
        if (mainH > 0.5) {
          const wBL: [number, number, number] = [p0.x, podiumElev, p0.z];
          const wBR: [number, number, number] = [p1.x, podiumElev, p1.z];
          const wTR: [number, number, number] = [p1.x, topElev, p1.z];
          const wTL: [number, number, number] = [p0.x, topElev, p0.z];

          const mainSlot = isSide ? style.sideWallSlot : style.facadeSlot;
          let vu0 = 0, vu1 = 1;
          let vv0 = 0, vv1 = mainH / 3.0;
          if (isApartment) {
            if (isSide) {
              vu0 = 0.0;
              vu1 = 1.0;
              vv0 = 0.0;
              vv1 = 1.0;
            } else {
              vu0 = 0.0;
              vu1 = elen / 3.2;
            }
          } else {
            vu0 = 0.0;
            vu1 = elen / 3.2;
          }

          addSlotQuad(mainSlot, wBL, wBR, wTR, wTL, [nx, 0, nz], [vu0, vv0], [vu1, vv0], [vu1, vv1], [vu0, vv1], style.wallColorRgb);
        }

        // 3단 단일 옥상 난간 (내벽 인셋 생략)
        if (style.roofType !== 'gabled') {
          const parapetH = 0.85; // [2단계: 0.85m 돌출 난간]
          addRooftopQuad(
            [p0.x, topElev, p0.z],
            [p1.x, topElev, p1.z],
            [p1.x, topElev + parapetH, p1.z],
            [p0.x, topElev + parapetH, p0.z],
            [nx, 0, nz],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            style.parapetColorRgb
          );
        }
      }

      // 4단 옥상 바닥 슬래브
      if (style.roofType === 'gabled') {
        PrecisionBuildingBuilder.buildOrientedGableRoof(
          pts2D,
          cx,
          cz,
          topElev,
          2.2,
          style.roofColorRgb,
          addRooftopTriangle
        );
      } else {
        // [2단계: 원거리 LOD 1에서도 0.85m 외곽 돌출 난간(Parapet) 생성]
        const parapetH = 0.85;
        const parapetTopElev = topElev + parapetH;
        for (let i = 0; i < N; i++) {
          const j = (i + 1) % N;
          const p0 = pts2D[i];
          const p1 = pts2D[j];
          const dx = p1.x - p0.x;
          const dz = p1.z - p0.z;
          const normLen = Math.hypot(dx, dz) || 1;
          const nx = -dz / normLen;
          const nz = dx / normLen;
          addRooftopQuad(
            [p0.x, topElev, p0.z],
            [p1.x, topElev, p1.z],
            [p1.x, parapetTopElev, p1.z],
            [p0.x, parapetTopElev, p0.z],
            [nx, 0, nz],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            style.parapetColorRgb
          );
        }

        const flatCoords: number[] = [];
        for (const p of pts2D) {
          flatCoords.push(p.x, p.z);
        }
        const triIndices = Earcut(flatCoords, holeIndices, 2);
        for (let k = 0; k < triIndices.length; k += 3) {
          const pA = pts2D[triIndices[k]];
          const pB = pts2D[triIndices[k + 1]];
          const pC = pts2D[triIndices[k + 2]];
          if (!pA || !pB || !pC) continue;

          addRooftopTriangle(
            [pA.x, topElev, pA.z],
            [pB.x, topElev, pB.z],
            [pC.x, topElev, pC.z],
            [0, 1, 0],
            getRoofUv(pA.x, pA.z),
            getRoofUv(pB.x, pB.z),
            getRoofUv(pC.x, pC.z),
            style.roofColorRgb
          );
        }
      }

      // [craft-anything 기반 고층 건물 상층부 셋백(Setback) 타워형 매스 변주]
      if (style.roofType !== 'gabled' && height >= 24.0 && areaSqm >= 380 && (Math.abs(seed) % 100) < 35) {
        const setbackH = Math.min(9.0, Math.max(4.5, height * 0.18));
        const sbTop = topElev + setbackH;
        const sbScale = 0.78;
        const sbPts = pts2D.map((p) => ({
          x: cx + (p.x - cx) * sbScale,
          z: cz + (p.z - cz) * sbScale,
        }));
        for (let i = 0; i < sbPts.length; i++) {
          const j = (i + 1) % sbPts.length;
          const p0 = sbPts[i];
          const p1 = sbPts[j];
          const dx = p1.x - p0.x;
          const dz = p1.z - p0.z;
          const elen = Math.hypot(dx, dz);
          if (elen < 0.1) continue;
          const nx = -dz / elen;
          const nz = dx / elen;
          addSlotQuad(
            style.facadeSlot,
            [p0.x, topElev, p0.z],
            [p1.x, topElev, p1.z],
            [p1.x, sbTop, p1.z],
            [p0.x, sbTop, p0.z],
            [nx, 0, nz],
            [0, 0],
            [elen / 3.2, 0],
            [elen / 3.2, setbackH / 3.0],
            [0, setbackH / 3.0],
            style.wallColorRgb
          );
        }
        const sbFlat: number[] = [];
        for (const p of sbPts) sbFlat.push(p.x, p.z);
        const sbTris = Earcut(sbFlat, holeIndices, 2);
        for (let k = 0; k < sbTris.length; k += 3) {
          const pA = sbPts[sbTris[k]];
          const pB = sbPts[sbTris[k + 1]];
          const pC = sbPts[sbTris[k + 2]];
          if (!pA || !pB || !pC) continue;
          addRooftopTriangle(
            [pA.x, sbTop, pA.z],
            [pB.x, sbTop, pB.z],
            [pC.x, sbTop, pC.z],
            [0, 1, 0],
            getRoofUv(pA.x, pA.z),
            getRoofUv(pB.x, pB.z),
            getRoofUv(pC.x, pC.z),
            style.roofColorRgb
          );
        }
      }

      // 5단 옥상 구조물 (LOD 2 중거리 V-World REA 표준 실루엣: 옥탑방 + 물탱크 + 태양광)
      if (style.roofType !== 'gabled') {
        const absSeed = Math.abs(seed);

        // A. 옥탑 엘리베이터 코어 (중거리 필수 실루엣 - Polylabel 최대 내접원 중심 배치)
        if (height >= 12.0 && areaSqm >= 110) {
          const pole = computeVisualPoleOfInaccessibility(pts2D);
          if (pole.radius >= 1.8) {
            const coreSize = Math.min(4.2, Math.max(2.0, pole.radius * 1.1));
            const coreH = 3.0;
            const coreTop = topElev + coreH;
            const ox = pole.x;
            const oz = pole.z;
            const half = coreSize * 0.5;

          const c0: [number, number] = [ox - half, oz - half];
          const c1: [number, number] = [ox + half, oz - half];
          const c2: [number, number] = [ox + half, oz + half];
          const c3: [number, number] = [ox - half, oz + half];
          const corePts = [c0, c1, c2, c3];

          for (let k = 0; k < 4; k++) {
            const nextK = (k + 1) % 4;
            const cdx = corePts[nextK][0] - corePts[k][0];
            const cdz = corePts[nextK][1] - corePts[k][1];
            const clen = Math.hypot(cdx, cdz) || 1;
            const cnx = -cdz / clen;
            const cnz = cdx / clen;
            addRooftopQuad(
              [corePts[k][0], topElev, corePts[k][1]],
              [corePts[nextK][0], topElev, corePts[nextK][1]],
              [corePts[nextK][0], coreTop, corePts[nextK][1]],
              [corePts[k][0], coreTop, corePts[k][1]],
              [cnx, 0, cnz],
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
              style.penthouseColorRgb
            );
          }
          addRooftopQuad(
            [c0[0], coreTop, c0[1]],
            [c1[0], coreTop, c1[1]],
            [c2[0], coreTop, c2[1]],
            [c3[0], coreTop, c3[1]],
            [0, 1, 0],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            [style.penthouseColorRgb[0] * 1.1, style.penthouseColorRgb[1] * 1.1, style.penthouseColorRgb[2] * 1.1]
          );
          }
        }

        // B. 중거리 FRP 물탱크 (저층 주택 및 중소형 상가 필수 실루엣)
        const hasWaterTank =
          (isLowRise || (isCommercial && height <= 20.0)) &&
          areaSqm >= 70 &&
          areaSqm < 380 &&
          absSeed % 3 < 2;

        if (hasWaterTank) {
          const wx = cx - 1.5;
          const wz = cz - 1.5;
          const tankRadius = 0.85;
          const tankH = 1.5;
          const tankTop = topElev + tankH;
          const tankColor = absSeed % 2 === 0 ? ROOF_COLORS.waterTankBlue : ROOF_COLORS.waterTankSilver;

          // 4각 원통 실루엣
          const wt0: [number, number] = [wx - tankRadius, wz - tankRadius];
          const wt1: [number, number] = [wx + tankRadius, wz - tankRadius];
          const wt2: [number, number] = [wx + tankRadius, wz + tankRadius];
          const wt3: [number, number] = [wx - tankRadius, wz + tankRadius];
          const wtPts = [wt0, wt1, wt2, wt3];

          for (let k = 0; k < 4; k++) {
            const nextK = (k + 1) % 4;
            addRooftopQuad(
              [wtPts[k][0], topElev, wtPts[k][1]],
              [wtPts[nextK][0], topElev, wtPts[nextK][1]],
              [wtPts[nextK][0], tankTop, wtPts[nextK][1]],
              [wtPts[k][0], tankTop, wtPts[k][1]],
              [0, 0, 1],
              [0, 0],
              [1, 0],
              [1, 1],
              [0, 1],
              tankColor
            );
          }
          addRooftopQuad(
            [wt0[0], tankTop, wt0[1]],
            [wt1[0], tankTop, wt1[1]],
            [wt2[0], tankTop, wt2[1]],
            [wt3[0], tankTop, wt3[1]],
            [0, 1, 0],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            tankColor
          );
        }

        // C. 중거리 태양광 발전 패널 어레이 (아파트/공공/상가 남향 경사)
        const hasSolar =
          ((isApartment && height >= 18.0 && areaSqm >= 160) ||
            (isPublic && areaSqm >= 180) ||
            (isCommercial && areaSqm >= 250)) &&
          absSeed % 5 < 3;

        if (hasSolar) {
          const sx = cx - 2.0;
          const sz = cz + 1.2;
          const solW = 5.0;
          const solL = 3.0;
          const sHalfW = solW * 0.5;
          const sHalfL = solL * 0.5;

          const solTop = topElev + 1.7;
          const solBot = topElev + 0.5;

          addRooftopQuad(
            [sx - sHalfW, solBot, sz + sHalfL],
            [sx + sHalfW, solBot, sz + sHalfL],
            [sx + sHalfW, solTop, sz - sHalfL],
            [sx - sHalfW, solTop, sz - sHalfL],
            [0, 0.91, 0.42],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            ROOF_COLORS.solarCell
          );
        }
      }
      return;
    }

    // =========================================================================
    // [LOD 3: 근거리 시점 (거리 < 750m 또는 줌 >= 15.2)]
    // 초정밀 5단 분리형 건축 모델 + 태양광 어레이 + 물탱크 + 옥상정원 + 게이블 박공벽
    // =========================================================================

    // -------------------------------------------------------------------------
    // 1단: 1층 기단부 (Ground Podium, 0m ~ 3.8m)
    // -------------------------------------------------------------------------
    const outsetM = isApartment ? 0.0 : 0.20; // 상가·오피스는 0.2m 돌출 화강석 프레임

    for (let i = 0; i < N; i++) {
      const j = (i + 1) % N;
      const elen = edgeLens[i];
      if (elen < 0.1) continue;

      const p0 = pts2D[i];
      const p1 = pts2D[j];

      // 법선 벡터 (Outward Normal: CCW 기준 (-dz, dx))
      const dx = p1.x - p0.x;
      const dz = p1.z - p0.z;
      const normLen = Math.hypot(dx, dz) || 1;
      const nx = -dz / normLen;
      const nz = dx / normLen;

      if (!isApartment && podiumH >= 2.5) {
        // 상가·오피스·관공서 0.2m 돌출 화강석 기단부 외벽 (기초 스커트 groundElev 적용)
        const pBL: [number, number, number] = [p0.x + nx * outsetM, groundElev, p0.z + nz * outsetM];
        const pBR: [number, number, number] = [p1.x + nx * outsetM, groundElev, p1.z + nz * outsetM];
        const pTR: [number, number, number] = [p1.x + nx * outsetM, podiumElev, p1.z + nz * outsetM];
        const pTL: [number, number, number] = [p0.x + nx * outsetM, podiumElev, p0.z + nz * outsetM];

        // 1층 쇼윈도 통유리 + 화강석 프레임 (Slot 17)
        const u = elen / 3.2;
        addSlotQuad(
          style.podiumSlot,
          pBL,
          pBR,
          pTR,
          pTL,
          [nx, 0, nz],
          [0, podiumV0],
          [u, podiumV0],
          [u, 1],
          [0, 1]
        );

        // 0.2m 수평 상단 턱 (Podium Cap)
        addSlotQuad(
          style.podiumSlot,
          pTL,
          pTR,
          [p1.x, podiumElev, p1.z],
          [p0.x, podiumElev, p0.z],
          [0, 1, 0],
          [0, 0],
          [u, 0],
          [u, 0.2],
          [0, 0.2]
        );

        // 1층 상단 돌출 가로 간판 박스 (3.0m ~ 3.7m 지점, 0.35m 돌출)
        if ((isCommercial || isPublic) && elen >= 4.5 && podiumH >= 3.6) {
          const signOutset = 0.35;
          const signBot = baseElev + 3.0;
          const signTop = baseElev + 3.7;

          // 간판 전면
          const sBL: [number, number, number] = [p0.x + nx * signOutset, signBot, p0.z + nz * signOutset];
          const sBR: [number, number, number] = [p1.x + nx * signOutset, signBot, p1.z + nz * signOutset];
          const sTR: [number, number, number] = [p1.x + nx * signOutset, signTop, p1.z + nz * signOutset];
          const sTL: [number, number, number] = [p0.x + nx * signOutset, signTop, p0.z + nz * signOutset];

          const su = Math.max(1.0, elen / 3.0);
          addSlotQuad(
            style.signboardSlot,
            sBL,
            sBR,
            sTR,
            sTL,
            [nx, 0, nz],
            [0, 0],
            [su, 0],
            [su, 1],
            [0, 1]
          );

          // 간판 상부 덮개
          addSlotQuad(
            style.signboardSlot,
            sTL,
            sTR,
            [p1.x + nx * outsetM, signTop, p1.z + nz * outsetM],
            [p0.x + nx * outsetM, signTop, p0.z + nz * outsetM],
            [0, 1, 0],
            [0, 0],
            [su, 0],
            [su, 0.2],
            [0, 0.2]
          );

          // 간판 하부 덮개
          addSlotQuad(
            style.signboardSlot,
            [p0.x + nx * outsetM, signBot, p0.z + nz * outsetM],
            [p1.x + nx * outsetM, signBot, p1.z + nz * outsetM],
            sBR,
            sBL,
            [0, -1, 0],
            [0, 0],
            [su, 0],
            [su, 0.2],
            [0, 0.2]
          );
        }
      } else {
        // 아파트 및 일반 저층: 1층 기단부 기본 외벽
        const pBL: [number, number, number] = [p0.x, groundElev, p0.z];
        const pBR: [number, number, number] = [p1.x, groundElev, p1.z];
        const pTR: [number, number, number] = [p1.x, podiumElev, p1.z];
        const pTL: [number, number, number] = [p0.x, podiumElev, p0.z];

        const isSide = sideWallEdgeIndices.has(i);
        const slot = isSide ? style.sideWallSlot : isApartment ? style.facadeSlot : style.podiumSlot;
        let u0 = 0, u1 = 1;
        if (isApartment) {
          if (isSide) {
            u0 = 0.0;
            u1 = 1.0;
          } else {
            u0 = 0.0;
            u1 = elen / 3.2;
          }
        } else {
          u0 = 0.0;
          u1 = elen / 3.2;
        }

        addSlotQuad(
          slot,
          pBL,
          pBR,
          pTR,
          pTL,
          [nx, 0, nz],
          [u0, isSide ? 0 : podiumV0],
          [u1, isSide ? 0 : podiumV0],
          [u1, 1],
          [u0, 1],
          [style.wallColorRgb[0] * 0.88, style.wallColorRgb[1] * 0.88, style.wallColorRgb[2] * 0.90]
        );
      }
    }

    // 아파트 1층 현관 포치 (입구 캐노피 돌출 박스 및 캐노피 지붕)
    if (isApartment && height >= 15.0 && N >= 4) {
      let longestEdgeIdx = 0;
      let maxLen = 0;
      for (let i = 0; i < N; i++) {
        if (!sideWallEdgeIndices.has(i) && edgeLens[i] > maxLen) {
          maxLen = edgeLens[i];
          longestEdgeIdx = i;
        }
      }

      if (maxLen >= 10.0) {
        const j = (longestEdgeIdx + 1) % N;
        const p0 = pts2D[longestEdgeIdx];
        const p1 = pts2D[j];

        const dx = p1.x - p0.x;
        const dz = p1.z - p0.z;
        const normLen = Math.hypot(dx, dz) || 1;
        const nx = -dz / normLen;
        const nz = dx / normLen;
        const ux = dx / normLen;
        const uz = dz / normLen;

        // 중앙점 기준 폭 3.6m, 돌출 1.8m, 높이 3.2m
        const mx = (p0.x + p1.x) * 0.5;
        const mz = (p0.z + p1.z) * 0.5;
        const halfW = 1.8;
        const depth = 1.8;
        const porchTop = baseElev + 3.2;

        const cL: [number, number, number] = [mx - ux * halfW + nx * depth, groundElev, mz - uz * halfW + nz * depth];
        const cR: [number, number, number] = [mx + ux * halfW + nx * depth, groundElev, mz + uz * halfW + nz * depth];
        const cTR: [number, number, number] = [mx + ux * halfW + nx * depth, porchTop, mz + uz * halfW + nz * depth];
        const cTL: [number, number, number] = [mx - ux * halfW + nx * depth, porchTop, mz - uz * halfW + nz * depth];

        const wL: [number, number, number] = [mx - ux * halfW, porchTop, mz - uz * halfW];
        const wR: [number, number, number] = [mx + ux * halfW, porchTop, mz + uz * halfW];

        // 포치 정면
        addSlotQuad(
          style.porchSlot,
          cL,
          cR,
          cTR,
          cTL,
          [nx, 0, nz],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1]
        );

        // 포치 상판 캐노피 슬래브
        addSlotQuad(
          style.porchSlot,
          cTL,
          cTR,
          wR,
          wL,
          [0, 1, 0],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1]
        );
      }
    }

    // -------------------------------------------------------------------------
    // 2단: 기준층 본동 외벽 (Main Facade, 3.8m ~ H)
    // -------------------------------------------------------------------------
    if (mainH > 0.5) {
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N;
        const elen = edgeLens[i];
        if (elen < 0.1) continue;

        const p0 = pts2D[i];
        const p1 = pts2D[j];

        const dx = p1.x - p0.x;
        const dz = p1.z - p0.z;
        const normLen = Math.hypot(dx, dz) || 1;
        const nx = -dz / normLen;
        const nz = dx / normLen;

        const pBL: [number, number, number] = [p0.x, podiumElev, p0.z];
        const pBR: [number, number, number] = [p1.x, podiumElev, p1.z];
        const pTR: [number, number, number] = [p1.x, topElev, p1.z];
        const pTL: [number, number, number] = [p0.x, topElev, p0.z];

        const isSide = sideWallEdgeIndices.has(i);

        if (isSide) {
          // 아파트 측벽: 매끈한 콘크리트 + 단지 브랜드 수직 컬러 줄눈 + "101동" 네온 배지 전면 1:1 맵핑 (Slot 4)
          addSlotQuad(
            style.sideWallSlot,
            pBL,
            pBR,
            pTR,
            pTL,
            [nx, 0, nz],
            [0.0, 0.0],
            [1.0, 0.0],
            [1.0, 1.0],
            [0.0, 1.0]
          );
        } else {
          // 기준층 본동 외벽: 3.2m 베이 × 3.0m 층고 정밀 타일링 (왜곡 없는 1:1 종횡비)
          const u = elen / 3.2;
          const v = mainH / 3.0;

          addSlotQuad(
            style.facadeSlot,
            pBL,
            pBR,
            pTR,
            pTL,
            [nx, 0, nz],
            [0, 0],
            [u, 0],
            [u, v],
            [0, v]
          );
        }
      }
    }

    // -------------------------------------------------------------------------
    // 3단: 옥상 테두리 입체 난간 (3D Parapet Wall, H ~ H + 0.85m)
    // -------------------------------------------------------------------------
    const parapetThick = 0.35; // [2단계: 난간 두께 0.35m]
    const parapetH = 0.85;     // [2단계: 난간 높이 0.85m]
    const parapetTopElev = topElev + parapetH;

    // 인셋 폴리곤 계산 (옥상 안쪽 0.35m)
    const innerPts2D: Point2D[] = [];
    for (let i = 0; i < N; i++) {
      const prev = (i - 1 + N) % N;
      const next = (i + 1) % N;

      const dPrevX = pts2D[i].x - pts2D[prev].x;
      const dPrevZ = pts2D[i].z - pts2D[prev].z;
      const lenPrev = Math.hypot(dPrevX, dPrevZ) || 1;
      const nPrevX = dPrevZ / lenPrev; // CCW inward normal
      const nPrevZ = -dPrevX / lenPrev;

      const dNextX = pts2D[next].x - pts2D[i].x;
      const dNextZ = pts2D[next].z - pts2D[i].z;
      const lenNext = Math.hypot(dNextX, dNextZ) || 1;
      const nNextX = dNextZ / lenNext;
      const nNextZ = -dNextX / lenNext;

      let avgNx = (nPrevX + nNextX) * 0.5;
      let avgNz = (nPrevZ + nNextZ) * 0.5;
      const avgLen = Math.hypot(avgNx, avgNz) || 1;
      avgNx /= avgLen;
      avgNz /= avgLen;

      // 중심점 거리 대비 인셋 안전 보정
      const distToCenter = Math.hypot(pts2D[i].x - cx, pts2D[i].z - cz);
      const shift = distToCenter > parapetThick * 2 ? parapetThick : distToCenter * 0.4;

      innerPts2D.push({
        x: pts2D[i].x + avgNx * shift,
        z: pts2D[i].z + avgNz * shift,
      });
    }

    if (style.roofType !== 'gabled') {
      // 평지붕 건물에 3D 입체 난간 생성 (위에서 볼 때 안쪽 홈과 AO 그림자 형성)
      for (let i = 0; i < N; i++) {
        const j = (i + 1) % N;
        const p0 = pts2D[i];
        const p1 = pts2D[j];
        const ip0 = innerPts2D[i];
        const ip1 = innerPts2D[j];

        const dx = p1.x - p0.x;
        const dz = p1.z - p0.z;
        const normLen = Math.hypot(dx, dz) || 1;
        const nx = -dz / normLen;
        const nz = dx / normLen;

        // 1) 난간 외측 벽체 (H ~ H + 1.0m)
        addRooftopQuad(
          [p0.x, topElev, p0.z],
          [p1.x, topElev, p1.z],
          [p1.x, parapetTopElev, p1.z],
          [p0.x, parapetTopElev, p0.z],
          [nx, 0, nz],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          style.parapetColorRgb
        );

        // 2) 난간 상단 수평 턱 (Top Cap, 두께 0.35m)
        addRooftopQuad(
          [p0.x, parapetTopElev, p0.z],
          [p1.x, parapetTopElev, p1.z],
          [ip1.x, parapetTopElev, ip1.z],
          [ip0.x, parapetTopElev, ip0.z],
          [0, 1, 0],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          [style.parapetColorRgb[0] * 1.08, style.parapetColorRgb[1] * 1.08, style.parapetColorRgb[2] * 1.08]
        );

        // 3) 난간 내측 벽체 (H + 1.0m ~ H, AO 그림자 쉐이딩 반영)
        addRooftopQuad(
          [ip0.x, parapetTopElev, ip0.z],
          [ip1.x, parapetTopElev, ip1.z],
          [ip1.x, topElev, ip1.z],
          [ip0.x, topElev, ip0.z],
          [-nx, 0, -nz],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          [style.parapetColorRgb[0] * 0.78, style.parapetColorRgb[1] * 0.78, style.parapetColorRgb[2] * 0.78]
        );
      }
    }

    // -------------------------------------------------------------------------
    // 4단: 용도별 실제 옥상 바닥 (Roof Deck, 높이 H)
    // -------------------------------------------------------------------------
    const deckPolygon = style.roofType === 'gabled' ? pts2D : innerPts2D;

    if (style.roofType === 'gabled') {
      // 실제 ㅅ자형 경사 박공지붕(Gabled Roof) 메쉬 + 0.25m 처마 돌출(Eaves) 수밀 통합
      const eavesPts2D: Point2D[] = pts2D.map((p) => {
        const dx = p.x - cx;
        const dz = p.z - cz;
        const len = Math.hypot(dx, dz) || 1;
        return { x: p.x + (dx / len) * 0.25, z: p.z + (dz / len) * 0.25 };
      });
      PrecisionBuildingBuilder.buildOrientedGableRoof(
        eavesPts2D,
        cx,
        cz,
        topElev,
        2.4,
        style.roofColorRgb,
        addRooftopTriangle
      );
    } else {
      // 평면 옥상 바닥 슬래브 삼각화 (초록 우레탄 45%, 콘크리트 슬래브 35%, 징크 5%)
      const flatCoords: number[] = [];
      for (const p of deckPolygon) {
        flatCoords.push(p.x, p.z);
      }

      const triIndices = Earcut(flatCoords, holeIndices, 2);
      for (let k = 0; k < triIndices.length; k += 3) {
        const i0 = triIndices[k];
        const i1 = triIndices[k + 1];
        const i2 = triIndices[k + 2];

        const p0 = deckPolygon[i0];
        const p1 = deckPolygon[i1];
        const p2 = deckPolygon[i2];
        if (!p0 || !p1 || !p2) continue;

        let pA = p0;
        let pB = p1;
        let pC = p2;
        const crossY = (pB.z - pA.z) * (pC.x - pA.x) - (pB.x - pA.x) * (pC.z - pA.z);
        if (crossY < 0) {
          const tmp = pB;
          pB = pC;
          pC = tmp;
        }

        addRooftopTriangle(
          [pA.x, topElev, pA.z],
          [pB.x, topElev, pB.z],
          [pC.x, topElev, pC.z],
          [0, 1, 0],
          getRoofUv(pA.x, pA.z),
          getRoofUv(pB.x, pB.z),
          getRoofUv(pC.x, pC.z),
          style.roofColorRgb
        );
      }
    }

    // -------------------------------------------------------------------------
    // 5단: 옥상 설비, 엘리베이터 옥탑방, 태양광 패널, 물탱크, 옥상 정원 (H ~ H + 3.2m)
    // -------------------------------------------------------------------------
    if (style.roofType !== 'gabled') {
      const absSeed = Math.abs(seed);

      // A. 엘리베이터 권상기실(옥탑방) 코어 박스 (4층 이상, 12m+, 면적 120㎡+ - Polylabel 내접 코어)
      if (height >= 12.0 && areaSqm >= 120) {
        const pole = computeVisualPoleOfInaccessibility(pts2D);
        const coreSize = Math.min(4.5, Math.max(2.2, pole.radius * 1.15));
        const coreH = 3.0;
        const coreTop = topElev + coreH;

        const ox = pole.radius >= 1.6 ? pole.x : cx;
        const oz = pole.radius >= 1.6 ? pole.z : cz;
        const half = coreSize * 0.5;

        const c0: [number, number] = [ox - half, oz - half];
        const c1: [number, number] = [ox + half, oz - half];
        const c2: [number, number] = [ox + half, oz + half];
        const c3: [number, number] = [ox - half, oz + half];
        const corePts = [c0, c1, c2, c3];

        // 코어 박스 4면 벽체
        for (let k = 0; k < 4; k++) {
          const nextK = (k + 1) % 4;
          const b0 = corePts[k];
          const b1 = corePts[nextK];
          const cdx = b1[0] - b0[0];
          const cdz = b1[1] - b0[1];
          const clen = Math.hypot(cdx, cdz) || 1;
          const cnx = -cdz / clen;
          const cnz = cdx / clen;

          addRooftopQuad(
            [b0[0], topElev, b0[1]],
            [b1[0], topElev, b1[1]],
            [b1[0], coreTop, b1[1]],
            [b0[0], coreTop, b0[1]],
            [cnx, 0, cnz],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            style.penthouseColorRgb
          );
        }

        // 코어 박스 상단 슬래브
        addRooftopQuad(
          [c0[0], coreTop, c0[1]],
          [c1[0], coreTop, c1[1]],
          [c2[0], coreTop, c2[1]],
          [c3[0], coreTop, c3[1]],
          [0, 1, 0],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          [style.penthouseColorRgb[0] * 1.1, style.penthouseColorRgb[1] * 1.1, style.penthouseColorRgb[2] * 1.1]
        );

        // B. 코어 박스 옆 냉각탑/실외기 박스 (2.2m × 2.2m × 1.4m)
        const hvacSize = 2.2;
        const hvacH = 1.4;
        const hvacTop = topElev + hvacH;
        const hx = ox - coreSize * 0.8;
        const hz = oz;
        const hHalf = hvacSize * 0.5;
        const hColor: [number, number, number] = [0.75, 0.77, 0.80]; // 실버 그레이

        const h0: [number, number] = [hx - hHalf, hz - hHalf];
        const h1: [number, number] = [hx + hHalf, hz - hHalf];
        const h2: [number, number] = [hx + hHalf, hz + hHalf];
        const h3: [number, number] = [hx - hHalf, hz + hHalf];
        const hPts = [h0, h1, h2, h3];

        for (let k = 0; k < 4; k++) {
          const nextK = (k + 1) % 4;
          addRooftopQuad(
            [hPts[k][0], topElev, hPts[k][1]],
            [hPts[nextK][0], topElev, hPts[nextK][1]],
            [hPts[nextK][0], hvacTop, hPts[nextK][1]],
            [hPts[k][0], hvacTop, hPts[k][1]],
            [0, 0, 1],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            hColor
          );
        }

        addRooftopQuad(
          [h0[0], hvacTop, h0[1]],
          [h1[0], hvacTop, h1[1]],
          [h2[0], hvacTop, h2[1]],
          [h3[0], hvacTop, h3[1]],
          [0, 1, 0],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          hColor
        );
      }

      // C. [2단계 신규] 옥상 태양광 발전 패널 어레이 (Solar PV Array)
      // 한국 신축 아파트, 공공기관, 대형 상가 옥상 남향(South, +z) 25도 경사 솔라 패널
      const hasSolar =
        ((isApartment && height >= 18.0 && areaSqm >= 160) ||
          (isPublic && areaSqm >= 180) ||
          (isCommercial && areaSqm >= 280)) &&
        absSeed % 5 < 3;

      if (hasSolar) {
        const solW = 6.0;  // 동서 가로 6m
        const solL = 3.4;  // 남북 길이 3.4m
        const sx = cx - 2.5;
        const sz = cz + 1.5; // 남측 구역 배치

        const sHalfW = solW * 0.5;
        const sHalfL = solL * 0.5;

        // 25도 남향 경사: 북쪽 높이 +1.8m, 남쪽 높이 +0.6m
        const solTopElev = topElev + 1.8;
        const solBotElev = topElev + 0.6;

        const spTL: [number, number, number] = [sx - sHalfW, solTopElev, sz - sHalfL];
        const spTR: [number, number, number] = [sx + sHalfW, solTopElev, sz - sHalfL];
        const spBR: [number, number, number] = [sx + sHalfW, solBotElev, sz + sHalfL];
        const spBL: [number, number, number] = [sx - sHalfW, solBotElev, sz + sHalfL];

        // 짙은 딥블루 솔라 셀 패널
        addRooftopQuad(
          spBL,
          spBR,
          spTR,
          spTL,
          [0, 0.91, 0.42],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          ROOF_COLORS.solarCell
        );

        // 4개 모서리 아연도금 지지대 다리
        const legs = [spTL, spTR, spBR, spBL];
        for (const leg of legs) {
          addRooftopQuad(
            [leg[0] - 0.1, topElev, leg[2] - 0.1],
            [leg[0] + 0.1, topElev, leg[2] - 0.1],
            [leg[0] + 0.1, leg[1], leg[2] + 0.1],
            [leg[0] - 0.1, leg[1], leg[2] + 0.1],
            [0, 0, 1],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            ROOF_COLORS.solarFrame
          );
        }
      }

      // D. [2단계 신규] 한국 도심형 원통형 FRP 물탱크 (Cylindrical Water Tank)
      // 저층 다세대 빌라, 원룸, 중소형 상가 옥상의 파란색 FRP 또는 은색 물탱크
      const hasWaterTank =
        (isLowRise || (isCommercial && height <= 20.0)) &&
        areaSqm >= 70 &&
        areaSqm < 400 &&
        absSeed % 4 < 2;

      if (hasWaterTank) {
        const wx = cx - 1.5;
        const wz = cz - 1.5;
        const radius = 0.9;
        const tankH = 1.6;
        const tankTop = topElev + tankH;
        const tankPadH = topElev + 0.25;

        // 1) 콘크리트 받침대 사각 패드 (2.2m × 2.2m × 0.25m)
        const pR = 1.1;
        addRooftopQuad(
          [wx - pR, tankPadH, wz - pR],
          [wx + pR, tankPadH, wz - pR],
          [wx + pR, tankPadH, wz + pR],
          [wx - pR, tankPadH, wz + pR],
          [0, 1, 0],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          [0.60, 0.60, 0.58]
        );

        // 2) 8각 원통 기둥
        const tankColor = absSeed % 2 === 0 ? ROOF_COLORS.waterTankBlue : ROOF_COLORS.waterTankSilver;
        const octPts: [number, number][] = [];
        for (let a = 0; a < 8; a++) {
          const ang = (a * Math.PI) / 4;
          octPts.push([wx + Math.cos(ang) * radius, wz + Math.sin(ang) * radius]);
        }

        for (let a = 0; a < 8; a++) {
          const nextA = (a + 1) % 8;
          const a0 = octPts[a];
          const a1 = octPts[nextA];

          addRooftopQuad(
            [a0[0], tankPadH, a0[1]],
            [a1[0], tankPadH, a1[1]],
            [a1[0], tankTop, a1[1]],
            [a0[0], tankTop, a0[1]],
            [0, 0, 1],
            [0, 0],
            [1, 0],
            [1, 1],
            [0, 1],
            tankColor
          );

          // 상단 원뿔 뚜껑 삼각형
          addRooftopTriangle(
            [a0[0], tankTop, a0[1]],
            [a1[0], tankTop, a1[1]],
            [wx, tankTop + 0.35, wz],
            [0, 1, 0],
            [0, 0],
            [1, 0],
            [0.5, 1],
            [tankColor[0] * 0.9, tankColor[1] * 0.9, tankColor[2] * 0.9]
          );
        }
      }

      // E. [2단계 신규] 공공청사 옥상 정원 및 목재 휴게 데크 (Rooftop Garden)
      // 반곡동 혁신도시 공공기관 청사, 시청, 도청 스타일 녹화 정원
      const hasGarden = isPublic && areaSqm >= 260;
      if (hasGarden) {
        const gw = Math.min(8.0, Math.sqrt(areaSqm) * 0.35);
        const gl = Math.min(6.0, Math.sqrt(areaSqm) * 0.28);
        const gx = cx - 2.0;
        const gz = cz - 2.0;
        const gHalfW = gw * 0.5;
        const gHalfL = gl * 0.5;
        const gElev = topElev + 0.15;

        // 잔디 화단 패치
        addRooftopQuad(
          [gx - gHalfW, gElev, gz - gHalfL],
          [gx + gHalfW, gElev, gz - gHalfL],
          [gx + gHalfW, gElev, gz + gHalfL],
          [gx - gHalfW, gElev, gz + gHalfL],
          [0, 1, 0],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          ROOF_COLORS.lawnGreen
        );

        // 화단 옆 목재 휴게 데크
        const dw = 3.2;
        const dl = gl;
        const dx = gx + gHalfW + dw * 0.5 + 0.3;
        addRooftopQuad(
          [dx - dw * 0.5, topElev + 0.08, gz - dl * 0.5],
          [dx + dw * 0.5, topElev + 0.08, gz - dl * 0.5],
          [dx + dw * 0.5, topElev + 0.08, gz + dl * 0.5],
          [dx - dw * 0.5, topElev + 0.08, gz + dl * 0.5],
          [0, 1, 0],
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
          ROOF_COLORS.woodDeck
        );
      }
    }
  }
}
