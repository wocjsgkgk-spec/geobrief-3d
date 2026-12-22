import { inflateSync } from 'zlib';

/**
 * 서버용 실측 표고·경사 조회 — AWS Terrarium DEM 타일(z14, 픽셀 약 7~10m)을 직접 받아 해석한다.
 * 표고 = R×256 + G + B/256 − 32768 (m). 원본 해상도는 SRTM급(약 30m)이라 필지 단위 미세 지형은 못 잡는다.
 */
const Z = 14;
const TILE_URL = (x: number, y: number) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${Z}/${x}/${y}.png`;
const cache = new Map<string, Uint8Array>(); // 키 → 256×256 RGB(3바이트) 픽셀

/** 8비트 RGB/RGBA 비인터레이스 PNG만 해석한다(Terrarium 타일 형식). */
export function decodePngRgb(buf: Uint8Array): { width: number; height: number; rgb: Uint8Array } {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  let off = 8;
  let width = 0, height = 0, bpp = 3;
  const idat: Uint8Array[] = [];
  while (off < buf.length) {
    const len = dv.getUint32(off);
    const type = String.fromCharCode(...buf.subarray(off + 4, off + 8));
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = dv.getUint32(off + 8);
      height = dv.getUint32(off + 12);
      const bitDepth = data[8], colorType = data[9], interlace = data[12];
      if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6) || interlace !== 0) throw new Error('지원하지 않는 PNG 형식');
      bpp = colorType === 6 ? 4 : 3;
    } else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    off += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const out = new Uint8Array(width * height * bpp);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const cur = out.subarray(y * stride, (y + 1) * stride);
    const prev = y > 0 ? out.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0;
      const b = prev ? prev[i] : 0;
      const c = prev && i >= bpp ? prev[i - bpp] : 0;
      let v = src[i];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      cur[i] = v & 0xff;
    }
  }
  if (bpp === 3) return { width, height, rgb: out };
  const rgb = new Uint8Array(width * height * 3);
  for (let p = 0; p < width * height; p++) rgb.set(out.subarray(p * 4, p * 4 + 3), p * 3);
  return { width, height, rgb };
}

async function loadTile(x: number, y: number): Promise<Uint8Array> {
  const key = `${x}/${y}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const res = await fetch(TILE_URL(x, y), { signal: AbortSignal.timeout(6000) });
  if (!res.ok) throw new Error(`DEM 타일 ${res.status}`);
  const { rgb } = decodePngRgb(new Uint8Array(await res.arrayBuffer()));
  if (cache.size > 64) cache.delete(cache.keys().next().value as string);
  cache.set(key, rgb);
  return rgb;
}

export async function elevationAt(lng: number, lat: number): Promise<number> {
  const n = 2 ** Z;
  const fx = ((lng + 180) / 360) * n;
  const latR = (lat * Math.PI) / 180;
  const fy = ((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2) * n;
  const tx = Math.floor(fx), ty = Math.floor(fy);
  const px = Math.min(255, Math.floor((fx - tx) * 256)), py = Math.min(255, Math.floor((fy - ty) * 256));
  const rgb = await loadTile(tx, ty);
  const i = (py * 256 + px) * 3;
  return rgb[i] * 256 + rgb[i + 1] + rgb[i + 2] / 256 - 32768;
}

/** 중심 표고와, ±stepM 지점의 고도 차로 구한 경사(도). 실패하면 null. */
export async function terrainAt(lng: number, lat: number, stepM = 60): Promise<{ elevationM: number; slopeDeg: number } | null> {
  try {
    const dLat = stepM / 111320;
    const dLng = stepM / (111320 * Math.cos((lat * Math.PI) / 180));
    const [c, e, w, nn, s] = await Promise.all([
      elevationAt(lng, lat), elevationAt(lng + dLng, lat), elevationAt(lng - dLng, lat),
      elevationAt(lng, lat + dLat), elevationAt(lng, lat - dLat),
    ]);
    const gx = (e - w) / (2 * stepM), gy = (nn - s) / (2 * stepM);
    return {
      elevationM: Math.round(c * 10) / 10,
      slopeDeg: Math.round(((Math.atan(Math.hypot(gx, gy)) * 180) / Math.PI) * 10) / 10,
    };
  } catch {
    return null;
  }
}
