/**
 * 실사 3D 타일이 로드된 영역 레지스트리.
 * 절차적 건물 레이어가 이 영역과 겹치는 가짜 건물을 만들지/남기지 않도록 한다.
 */
type Box = [west: number, south: number, east: number, north: number];

const boxes = new Map<object, Box>();
let enabled = true;
let listener: (() => void) | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;

function notify() {
  if (timer) clearTimeout(timer);
  timer = setTimeout(() => listener?.(), 400);
}

export const photorealCoverage = {
  add(key: object, region: ArrayLike<number>) {
    const deg = 180 / Math.PI;
    boxes.set(key, [region[0] * deg, region[1] * deg, region[2] * deg, region[3] * deg]);
    notify();
  },
  // 제거는 재빌드를 유발하지 않는다(다음 moveend의 증분 빌드가 빈 곳을 채움).
  remove(key: object) {
    boxes.delete(key);
  },
  clear() {
    boxes.clear();
  },
  setEnabled(value: boolean) {
    enabled = value;
  },
  onChange(fn: (() => void) | null) {
    listener = fn;
  },
  isCovered(lng: number, lat: number): boolean {
    if (!enabled) return false;
    for (const [w, s, e, n] of boxes.values()) {
      if (lng >= w && lng <= e && lat >= s && lat <= n) return true;
    }
    return false;
  },
};
