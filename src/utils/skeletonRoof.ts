import SkeletonBuilder from '../lib/vendor/straight-skeleton/SkeletonBuilder';

type P = { x: number; z: number };
export interface RoofFace {
  a: P; // 처마선 시작
  b: P; // 처마선 끝
  ring: (P & { rise: number })[]; // rise: 처마선에서의 수평 거리(m) — 경사를 곱하면 높이
}

const cross = (a: P, b: P, c: P) => (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);

function ringArea(r: P[]): number {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    s += (a.x - r[0].x) * (b.z - r[0].z) - (b.x - r[0].x) * (a.z - r[0].z);
  }
  return s / 2;
}

/** 0.3m보다 짧은 변과 거의 일직선인 점을 뺀다 */
function simplify(pts: P[]): P[] {
  const r = [...pts];
  for (let i = 0; i < r.length && r.length > 3; ) {
    const a = r[(i - 1 + r.length) % r.length], b = r[i], c = r[(i + 1) % r.length];
    const l1 = Math.hypot(b.x - a.x, b.z - a.z), l2 = Math.hypot(c.x - b.x, c.z - b.z);
    if (l1 < 0.3 || Math.abs(cross(a, b, c)) < 0.05 * l1 * l2) {
      r.splice(i, 1);
      i = Math.max(0, i - 1);
    } else i++;
  }
  return r;
}

/**
 * ㄱ자·ㄷ자처럼 오목한 평면의 경사지붕 면. 변마다 한 면이 나오고 합치면 평면과 정확히 겹친다.
 * 볼록하거나(기존 용마루 방식으로 충분) 골격 계산이 틀리면 null.
 */
export function skeletonRoofFaces(pts: P[]): RoofFace[] | null {
  const ring = simplify(pts);
  const area = ringArea(ring);
  const sign = Math.sign(area);
  if (!ring.some((b, i) => cross(ring[(i - 1 + ring.length) % ring.length], b, ring[(i + 1) % ring.length]) * sign < -0.05)) return null;
  try {
    const { Edges } = SkeletonBuilder.BuildFromGeoJSON([[ring.map((p): [number, number] => [p.x, p.z])]]);
    let sum = 0;
    const faces: RoofFace[] = [];
    for (const { Edge, Polygon } of Edges) {
      const a = { x: Edge.Begin.X, z: Edge.Begin.Y }, b = { x: Edge.End.X, z: Edge.End.Y };
      const len = Math.hypot(b.x - a.x, b.z - a.z);
      const face = Polygon.map((v: any) => ({ x: v.X, z: v.Y, rise: Math.abs((b.x - a.x) * (v.Y - a.z) - (b.z - a.z) * (v.X - a.x)) / len }));
      sum += Math.abs(ringArea(face));
      faces.push({ a, b, ring: [...face] });
    }
    // NaN도 여기서 걸린다
    return faces.length === ring.length && Math.abs(sum - Math.abs(area)) <= 0.01 * Math.abs(area) ? faces : null;
  } catch {
    return null;
  }
}
