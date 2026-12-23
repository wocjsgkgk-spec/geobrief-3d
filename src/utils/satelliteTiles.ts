/**
 * 위성(항공) 타일 공급: V-World 항공영상만 쓴다.
 *
 * 접경·군사 보안 구역에서 V-World는 타일을 빼거나(404) 일부러 흐리게 처리해 준다.
 * 이는 국가공간정보 보안처리 결과이므로 다른 사업자 영상으로 바꿔 넣지 않는다
 * (예전엔 Google 위성으로 대체해 보안처리를 우회했다). 빠진 타일은 V-World가 공개한
 * 상위 줌 영상을 잘라 늘려 그린다(MapLibre는 상위 타일을 미리 받은 경우에만 늘려 그려, 곧바로 확대하면 검게 남았다).
 */
import maplibregl from 'maplibre-gl';

export const vworldSatelliteUrl = (z: number, x: number, y: number) =>
  `https://xdworld.vworld.kr/2d/Satellite/service/${z}/${x}/${y}.jpeg`;

/** MapLibre raster 소스에 넣는 타일 주소 템플릿 */
export const SATELLITE_TILE_TEMPLATE = 'vwsat://{z}/{x}/{y}';

/** 상위 타일(없으면 null). 같은 상위를 이웃 타일들이 되풀이해 찾으므로 결과를 나눠 쓴다. */
const parents = new Map<string, Promise<Blob | null>>();
function loadParent(z: number, x: number, y: number): Promise<Blob | null> {
  const key = `${z}/${x}/${y}`;
  let hit = parents.get(key);
  if (!hit) {
    if (parents.size > 400) parents.clear();
    hit = fetch(vworldSatelliteUrl(z, x, y)).then((r) => (r.ok ? r.blob() : null));
    hit.catch(() => parents.delete(key));
    parents.set(key, hit);
  }
  return hit;
}

async function stretchParent(z: number, x: number, y: number): Promise<ArrayBuffer | null> {
  for (let up = 1; up <= 6 && z - up >= 6; up++) {
    const blob = await loadParent(z - up, x >> up, y >> up);
    if (!blob) continue;
    const bitmap = await createImageBitmap(blob);
    const size = bitmap.width / 2 ** up;
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 256;
    canvas.getContext('2d')!.drawImage(bitmap, (x % 2 ** up) * size, (y % 2 ** up) * size, size, size, 0, 0, 256, 256);
    bitmap.close();
    const out = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/jpeg', 0.9));
    return out ? out.arrayBuffer() : null;
  }
  return null;
}

let registered = false;

export function registerSatelliteProtocol(): void {
  if (registered) return;
  registered = true;
  maplibregl.addProtocol('vwsat', async (params, abortController) => {
    const m = /^vwsat:\/\/(\d+)\/(\d+)\/(\d+)/.exec(params.url);
    if (!m) throw new Error(`잘못된 위성 타일 주소: ${params.url}`);
    const [z, x, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const res = await fetch(vworldSatelliteUrl(z, x, y), { signal: abortController.signal });
    if (res.status === 404) {
      const data = await stretchParent(z, x, y);
      if (data) return { data };
    }
    if (!res.ok) throw new Error(`위성 타일 없음(보안처리 또는 미제공) ${z}/${x}/${y}`);
    return { data: await res.arrayBuffer() };
  });
}
