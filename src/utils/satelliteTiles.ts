/**
 * 위성(항공) 타일 공급: V-World 항공영상만 쓴다.
 *
 * 접경·군사 보안 구역에서 V-World는 타일을 빼거나(404) 일부러 흐리게 처리해 준다.
 * 이는 국가공간정보 보안처리 결과이므로 다른 사업자 영상으로 바꿔 넣지 않는다
 * (예전엔 Google 위성으로 대체해 보안처리를 우회했다). 빠진 타일은 MapLibre가 상위 줌을 늘려 그린다.
 */
import maplibregl from 'maplibre-gl';

export const vworldSatelliteUrl = (z: number, x: number, y: number) =>
  `https://xdworld.vworld.kr/2d/Satellite/service/${z}/${x}/${y}.jpeg`;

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
    const res = await fetch(vworldSatelliteUrl(z, x, y), { signal: abortController.signal });
    if (!res.ok) throw new Error(`위성 타일 없음(보안처리 또는 미제공) ${z}/${x}/${y}`);
    return { data: await res.arrayBuffer() };
  });
}
