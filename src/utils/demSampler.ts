/**
 * 화면과 무관하게 DEM 타일을 직접 읽는 표고 조회기.
 * map.queryTerrainElevation은 화면에 올라온 타일만 읽어 화면 밖은 0m가 나온다.
 * 표고 = R×256 + G + B/256 − 32768 (m, Terrarium). 원본 해상도는 약 30m.
 */
export type ElevationSampler = (lngLat: [number, number]) => number;

const tiles = new Map<string, Promise<Uint8ClampedArray>>();

function toTile([lng, lat]: [number, number], z: number): [number, number] {
  const n = 2 ** z;
  const r = (lat * Math.PI) / 180;
  return [((lng + 180) / 360) * n, ((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n];
}

async function fetchTile(key: string): Promise<Uint8ClampedArray> {
  const res = await fetch(`/api/terrain-dem/${key}.png`);
  if (!res.ok || res.headers.get('X-Terrain-Fallback')) throw new Error('지형 타일을 받지 못했습니다.');
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const ctx = new OffscreenCanvas(256, 256).getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bmp, 0, 0);
  bmp.close();
  return ctx.getImageData(0, 0, 256, 256).data;
}

function loadTile(key: string): Promise<Uint8ClampedArray> {
  let t = tiles.get(key);
  if (!t) {
    if (tiles.size >= 64) tiles.delete(tiles.keys().next().value as string);
    t = fetchTile(key);
    tiles.set(key, t);
    t.catch(() => tiles.delete(key)); // 실패는 다음에 다시 받는다
  }
  return t;
}

/** 중심에서 radiusM 안의 표고를 읽는 함수를 준비한다. 타일이 하나라도 없으면 거부된다. */
export async function loadElevationSampler(center: [number, number], radiusM: number, z = 13): Promise<ElevationSampler> {
  const dLat = (radiusM * 1.02) / 110900;
  const dLng = dLat / Math.cos((center[1] * Math.PI) / 180);
  const [x0, y0] = toTile([center[0] - dLng, center[1] + dLat], z).map(Math.floor);
  const [x1, y1] = toTile([center[0] + dLng, center[1] - dLat], z).map(Math.floor);
  const data = new Map<string, Uint8ClampedArray>();
  const jobs: Promise<void>[] = [];
  for (let x = x0; x <= x1; x++)
    for (let y = y0; y <= y1; y++) jobs.push(loadTile(`${z}/${x}/${y}`).then((d) => void data.set(`${x}/${y}`, d)));
  await Promise.all(jobs);
  return (lngLat) => {
    const [fx, fy] = toTile(lngLat, z);
    const d = data.get(`${Math.floor(fx)}/${Math.floor(fy)}`);
    if (!d) throw new Error('준비한 범위를 벗어난 표고 조회');
    const i = (Math.floor((fy % 1) * 256) * 256 + Math.floor((fx % 1) * 256)) * 4;
    return d[i] * 256 + d[i + 1] + d[i + 2] / 256 - 32768;
  };
}
