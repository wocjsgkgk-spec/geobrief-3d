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
      if (z >= 16 && data.byteLength < 14000 && (await isMaskedTile(data, z))) {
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
 * 흐림 처리된 보안 타일 판정(실측 2026-12, 강원 12개 지점 z16~18).
 * - 타일 전체가 흐림: 이웃 픽셀 차 평균이 보안 타일 0.3~1.9, 실제 영상은 호수·논까지 3.5 이상.
 * - 일부만 흐림(보안 구역 경계 타일): 32px 구역 중 "변화는 거의 없는데(차 평균 < 1.5) 색 폭은 큰(표준편차 > 12)"
 *   구역의 비율. 실제 영상은 0~0.02(물·숲은 색 폭도 작다), 경계 타일은 0.05 이상.
 */
async function isMaskedTile(data: ArrayBuffer, z: number): Promise<boolean> {
  try {
    const bm = await createImageBitmap(new Blob([data]));
    const w = bm.width, h = bm.height;
    const c = new OffscreenCanvas(w, h);
    // CPU 메모리 캔버스로 만들어 픽셀 읽기가 GPU 왕복을 기다리지 않게 한다(첫 로딩에 수 초 멈추던 원인)
    const g = c.getContext('2d', { willReadFrequently: true }) as OffscreenCanvasRenderingContext2D | null;
    if (!g) return false;
    g.drawImage(bm, 0, 0);
    bm.close();
    const d = g.getImageData(0, 0, w, h).data;
    const B = 32;
    let gradAll = 0, nAll = 0, blocks = 0, blurred = 0, gSum = 0, gN = 0;
    for (let by = 0; by + B <= h; by += B) {
      for (let bx = 0; bx + B <= w; bx += B) {
        let gs = 0, n = 0, s = 0, s2 = 0;
        for (let y = by; y < by + B - 1; y++) {
          for (let x = bx; x < bx + B - 1; x++) {
            const i = (y * w + x) * 4 + 1; // 녹색 채널
            const v = d[i];
            gs += Math.abs(d[i + 4] - v) + Math.abs(d[i + w * 4] - v);
            n += 2;
            s += v;
            s2 += v * v;
          }
        }
        const m = n / 2;
        const mean = s / m;
        const sd = Math.sqrt(Math.max(0, s2 / m - mean * mean));
        gSum += s; gN += m;
        gradAll += gs;
        nAll += n;
        blocks++;
        if (gs / n < 1.5 && sd > 12) blurred++;
      }
    }
    if (nAll === 0) return false;
    // 잔잔한 바다(속초 앞바다, 녹색 평균 약 45)도 변화가 적어 흐림으로 오판되어 남색 Google 타일로 바뀌었다.
    // 흐림 보안 타일은 밝게 번진 지형(평균 90 이상)이므로 어두운 수면은 제외한다.
    if (gSum / gN < 70) return false;
    // z19는 V-World가 z18을 확대해 만든 타일이라 정상 영상도 매끄럽다(태백 시내 실측 2.11).
    // 2.2 기준을 그대로 쓰면 정상 타일이 다른 날짜의 구글 영상 조각으로 바뀌어 네모난 얼룩이 생겼다.
    // 같은 이유로 z19는 부분 흐림 비율도 정상 타일에서 0.06이 나왔다(삼척 시내). 철원 보안 타일은 z19에서
    // 전체 변화량이 0.2~0.4라 전체 기준만으로 걸러진다.
    if (z >= 19) return gradAll / nAll < 1.0;
    return gradAll / nAll < 2.2 || blurred / blocks >= 0.06;
  } catch {
    return false;
  }
}
