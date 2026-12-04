/**
 * 위성(항공) 타일 공급: V-World 우선, 없으면 Google 위성으로 대체.
 *
 * V-World 항공영상은 고성 등 접경·군사 보안 구역에서 z15 이상을 404로 돌려준다.
 * 그러면 MapLibre는 z14 부모 타일을 늘려 그려 화면 절반이 흐려지고, 지붕 항공사진 아틀라스도
 * 비어 건물 지붕이 회색이 된다. 타일 단위로 404일 때만 대체 영상을 쓴다.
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
    if (primary?.ok) return { data: await primary.arrayBuffer() };
    const fallback = await fetch(fallbackSatelliteUrl(z, x, y), { signal });
    if (!fallback.ok) throw new Error(`위성 타일 없음 ${z}/${x}/${y}`);
    return { data: await fallback.arrayBuffer() };
  });
}
