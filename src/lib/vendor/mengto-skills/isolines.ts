// MengTo/Skills interactive-topography (MIT)의 slice를 가져와 선 잇기를 더함. VENDOR.md 참고.
type Point = [number, number];

/**
 * 표고 격자를 삼각형으로 나눠 등고선을 자른다(사각 격자의 안장점 모호함이 없다).
 * 표고가 null인 꼭짓점이 낀 삼각형은 건너뛴다. 이웃 삼각형은 같은 격자 변을 공유하므로
 * 거리 비교 대신 변 번호로 선분을 잇는다.
 */
export function traceIsolines(
  xs: number[],
  ys: number[],
  grid: (number | null)[][],
  step: number
): { level: number; line: Point[] }[] {
  const cols = xs.length;
  const total = cols * ys.length;
  const points = new Map<number, Map<number, Point>>(); // level index → 변 번호 → 교점
  const links = new Map<number, Map<number, number[]>>(); // level index → 변 번호 → 이웃 변

  const slice = (tri: number[]) => {
    const h = tri.map((i) => grid[Math.floor(i / cols)][i % cols]);
    if (h.some((v) => v == null)) return;
    const hs = h as number[];
    for (let k = Math.ceil(Math.min(...hs) / step); k <= Math.floor(Math.max(...hs) / step); k++) {
      const level = k * step;
      const crossed: number[] = [];
      for (let e = 0; e < 3; e++) {
        let p = e, q = (e + 1) % 3;
        if ((hs[p] < level) === (hs[q] < level)) continue;
        if (tri[p] > tri[q]) [p, q] = [q, p];
        const edge = tri[p] * total + tri[q];
        const t = (level - hs[p]) / (hs[q] - hs[p]);
        const px = xs[tri[p] % cols], py = ys[Math.floor(tri[p] / cols)];
        const qx = xs[tri[q] % cols], qy = ys[Math.floor(tri[q] / cols)];
        if (!points.has(k)) { points.set(k, new Map()); links.set(k, new Map()); }
        points.get(k)!.set(edge, [px + t * (qx - px), py + t * (qy - py)]);
        crossed.push(edge);
      }
      if (crossed.length === 2) {
        const l = links.get(k)!;
        crossed.forEach((edge, i) => l.set(edge, [...(l.get(edge) ?? []), crossed[1 - i]]));
      }
    }
  };
  for (let r = 0; r < ys.length - 1; r++) for (let c = 0; c < cols - 1; c++) {
    const a = r * cols + c;
    slice([a, a + 1, a + cols + 1]);
    slice([a, a + cols + 1, a + cols]);
  }

  const out: { level: number; line: Point[] }[] = [];
  for (const [k, l] of links) {
    const at = points.get(k)!;
    const seen = new Set<number>();
    const walk = (start: number) => {
      const line: Point[] = [at.get(start)!];
      seen.add(start);
      let cur = start;
      for (;;) {
        const next = l.get(cur)!.find((n) => !seen.has(n));
        if (next === undefined) break;
        seen.add(next);
        line.push(at.get(next)!);
        cur = next;
      }
      if (line.length > 2 && l.get(cur)!.includes(start)) line.push(line[0]); // 닫힌 봉우리
      if (line.length > 1) out.push({ level: k * step, line });
    };
    for (const [edge, n] of l) if (n.length === 1 && !seen.has(edge)) walk(edge); // 열린 선은 끝에서 시작
    for (const edge of l.keys()) if (!seen.has(edge)) walk(edge);
  }
  return out;
}
