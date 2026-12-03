/**
 * 실사 3D 모델(LoD4)이 실제로 있는 '건물' 레지스트리.
 *
 * 실사 b3dm을 받으면 건물(batch)마다 수평 경계를 계산해 등록한다. 타일 경계 단위로 막으면
 * 실사 모델이 없는 저층 주택가까지 비어 버리므로, 건물 단위로만 절차적 건물을 대체한다.
 * 등록은 누적(같은 지역 안에서는 지우지 않음)이라 LOD 교체·언로드로 깜빡이지 않는다.
 */
export type Box = [west: number, south: number, east: number, north: number];

const CELL_DEG = 0.004; // 약 350m 격자 색인
const grid = new Map<string, Box[]>();
const keys = new Set<string>();
let boxCount = 0;
let enabled = true;
let listener: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

const cellKey = (ix: number, iy: number) => `${ix}:${iy}`;

function notify() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => listener?.(), 400);
}

export const photorealCoverage = {
  /** 건물 하나의 경위도 경계(도). key가 같으면 한 번만 등록. */
  addBuilding(key: string, box: Box) {
    if (keys.has(key)) return;
    keys.add(key);
    const x0 = Math.floor(box[0] / CELL_DEG);
    const x1 = Math.floor(box[2] / CELL_DEG);
    const y0 = Math.floor(box[1] / CELL_DEG);
    const y1 = Math.floor(box[3] / CELL_DEG);
    // 비정상적으로 큰 경계(교량·지형 덩어리 등)는 건물 대체에 쓰지 않음
    if ((x1 - x0 + 1) * (y1 - y0 + 1) > 16) return;
    for (let ix = x0; ix <= x1; ix++) {
      for (let iy = y0; iy <= y1; iy++) {
        const k = cellKey(ix, iy);
        const list = grid.get(k);
        if (list) list.push(box);
        else grid.set(k, [box]);
      }
    }
    boxCount++;
    notify();
  },
  clear() {
    grid.clear();
    keys.clear();
    boxCount = 0;
    notify();
  },
  /** 검증용: 등록된 경계 일부 */
  sample(n = 20): Box[] {
    const out: Box[] = [];
    for (const list of grid.values()) {
      for (const b of list) {
        if (out.length >= n) return out;
        if (!out.includes(b)) out.push(b);
      }
    }
    return out;
  },
  get size() {
    return boxCount;
  },
  setEnabled(value: boolean) {
    if (enabled === value) return;
    enabled = value;
    notify();
  },
  onChange(fn: (() => void) | null) {
    listener = fn;
  },
  isCovered(lng: number, lat: number): boolean {
    if (!enabled || boxCount === 0) return false;
    const list = grid.get(cellKey(Math.floor(lng / CELL_DEG), Math.floor(lat / CELL_DEG)));
    if (!list) return false;
    for (const [w, s, e, n] of list) {
      if (lng >= w && lng <= e && lat >= s && lat <= n) return true;
    }
    return false;
  },
};
