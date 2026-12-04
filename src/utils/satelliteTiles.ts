/**
 * 위성(항공) 타일 공급: V-World 우선, 없으면 Google 위성으로 대체.
 *
 * V-World 항공영상은 고성 등 접경·군사 보안 구역에서 z15 이상을 404로 돌려준다.
 * 그러면 MapLibre는 z14 부모 타일을 늘려 그려 화면 절반이 흐려지고, 지붕 항공사진 아틀라스도
 * 비어 건물 지붕이 회색이 된다. 타일 단위로 404이거나 흐림 처리된 보안 타일일 때만 대체 영상을 쓴다.
 */
import maplibregl from 'maplibre-gl';

export const vworldSatelliteUrl = (z: number, x: number, y: number) =>
  `https://xdworld.vworld.kr/2d/Satellite/service/${z}/${x}/${y}.jpeg`;

export const fallbackSatelliteUrl = (z: number, x: number, y: number) =>
  `https://mt1.google.com/vt/lyrs=s&x=${x}&y=${y}&z=${z}`;

/** MapLibre raster 소스에 넣는 타일 주소 템플릿 */
export const SATELLITE_TILE_TEMPLATE = 'vwsat://{z}/{x}/{y}';

let registered = false;

export function registerSatelliteProtocol(): void {
  if (registered) return;
  registered = true;
  maplibregl.addProtocol('vwsat', async (params, abortController) => {
    const m = /^vwsat:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!m) throw new Error(`잘못된 위성 타일 주소: ${params.url}`);
    const [z, x, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const signal = abortController.signal;
    const primary = await fetch(vworldSatelliteUrl(z, x, y), { signal }).catch((e) => {
      if (signal.aborted) throw e;
      return null;
    });
    if (primary?.ok) {
      const data = await primary.arrayBuffer();
      // 접경 보안 구역(철원 북부 등)은 404 대신 일부러 흐리게 만든 타일을 200으로 준다. 그런 타일만 대체 영상으로 바꾼다.
      if (z >= 16 && data.byteLength < 12000 && (await isMaskedTile(data))) {
        const alt = await fetch(fallbackSatelliteUrl(z, x, y), { signal }).catch(() => null);
        if (alt?.ok) return { data: await alt.arrayBuffer() };
      }
      return { data };
    }
    const fallback = await fetch(fallbackSatelliteUrl(z, x, y), { signal });
    if (!fallback.ok) throw new Error(`위성 타일 없음 ${z}/${x}/${y}`);
    return { data: await fallback.arrayBuffer() };
  });
}

/**
 * 흐림 처리된 보안 타일 판정: 이웃 픽셀 간 녹색 채널 차이의 평균.
 * 실측(2026-12): 보안 타일 z16 이상 0.3~1.9, 실제 영상은 호수·논까지 3.5 이상.
 */
async function isMaskedTile(data: ArrayBuffer): Promise<boolean> {
  try {
    const bm = await createImageBitmap(new Blob([data]));
    const w = bm.width, h = bm.height;
    const c = new OffscreenCanvas(w, h);
    const g = c.getContext('2d');
    if (!g) return false;
    g.drawImage(bm, 0, 0);
    bm.close();
    const d = g.getImageData(0, 0, w, h).data;
    let sum = 0, n = 0;
    for (let y = 0; y < h - 1; y += 2) {
      for (let x = 0; x < w - 1; x += 2) {
        const i = (y * w + x) * 4 + 1;
        sum += Math.abs(d[i + 4] - d[i]) + Math.abs(d[i + w * 4] - d[i]);
        n += 2;
      }
    }
    return sum / n < 2.2;
  } catch {
    return false;
  }
}
