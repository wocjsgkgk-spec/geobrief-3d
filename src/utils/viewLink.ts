/** 지도 시점을 담은 공유 주소(?view=경도,위도,줌,기울기,방위각) */
export interface LinkedView {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
}

export function buildViewLink(pageUrl: string, v: LinkedView): string {
  const url = new URL(pageUrl);
  url.search = '';
  url.hash = '';
  const n = (x: number, d: number) => Number(x.toFixed(d));
  url.searchParams.set('view', [n(v.center[0], 6), n(v.center[1], 6), n(v.zoom, 2), n(v.pitch, 1), n(v.bearing, 1)].join(','));
  return url.toString();
}

/** 값이 빠졌거나 국내 범위를 벗어나면 null(평소 첫 화면으로 연다) */
export function parseViewLink(search: string): LinkedView | null {
  const parts = (new URLSearchParams(search).get('view') ?? '').split(',').map((s) => (s.trim() ? Number(s) : NaN));
  if (parts.length !== 5 || !parts.every(Number.isFinite)) return null;
  const [lng, lat, zoom, pitch, bearing] = parts;
  if (lng < 124 || lng > 132 || lat < 33 || lat > 39 || zoom < 3 || zoom > 20 || pitch < 0 || pitch > 85) return null;
  return { center: [lng, lat], zoom, pitch, bearing };
}
