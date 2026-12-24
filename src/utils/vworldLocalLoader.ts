/**
 * utils/vworldLocalLoader.ts
 *
 * [GeoBrief 3D 2단계: 브이월드 다운로드 데이터(SHP/GeoJSON) 로컬 로더 및 1순위 하이브리드 병합 엔진]
 *
 * 1. 로컬 변환 데이터(public/data/vworld/converted) 자동 감지:
 *    - manifest.json 및 {region}.geojson, {region}_core.geojson 색인
 *    - 브라우저 클라이언트 및 Next.js 서버 사이드(Node.js fs) 양방향 지원
 *
 * 2. 1순위(최우선) 로컬 데이터 주입:
 *    - 사용자 다운로드 실측 데이터(GIS건물통합정보)가 존재하면 실시간 WFS보다 1순위로 즉시 채택
 *    - 지상층수(grnd_flr), 실측높이(hei), 용도(bdtyp_cd), 한글 건물명(buld_nm) 100% 보존
 *
 * 3. 미보유 지역 무중단 실시간 API 폴백:
 *    - 로컬 파일이 없는 시·군은 브이월드 실시간 WFS(LT_C_SPBD) + Overpass API로 자동 전환
 */

import type { ExternalSpatialBuildingFeature } from '@/utils/externalSpatialData';
import { resolveFullUrl } from '@/utils/urlHelper';
import { realDataSpatialStore } from '@/utils/realDataGeometryInjector';
import { ghostDownloaderEngine } from '@/lib/vendor/ghostDownloaderEngine';
import { findGangwonRegionByCoords } from '@/constants/gangwon18Regions';

export interface VworldRegionManifest {
  admCode: string;
  name: string;
  file: string;
  coreFile?: string;
  totalCount: number;
  coreCount?: number;
  fileSizeMb?: number;
  updatedAt?: string;
  bbox: [number, number, number, number];
}

export interface VworldManifest {
  generatedAt: string;
  regions: Record<string, VworldRegionManifest>;
}

export interface LocalVworldFetchResult {
  success: boolean;
  hasLocalData: boolean;
  regionId?: string;
  featureCount: number;
  message: string;
  features: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[];
}

// -----------------------------------------------------------------------------
// [1. 클라이언트 사이드 인메모리 캐시 (0ms 무지연 반환)]
// -----------------------------------------------------------------------------
const localBuildingsMemoryCache = new Map<string, GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[]>();

/**
 * 시·군 핵심본 압축 파일(<coreFile>.gz)을 받아 푼다. 운영 배포에는 원본 대신 이 압축본(지역당 2~3MB)이 들어 있다.
 * V-World 실시간 API(LT_C_SPBD)에는 빠진 건물(예: 삼척시청사)이 있어, 압축본이 있으면 그것을 1순위로 쓴다.
 * 정적 서버가 Content-Encoding으로 이미 풀어 보낼 수도 있어 gzip 매직 바이트를 보고 판단한다.
 */
const gzCoreMissing = new Set<string>();
const gzCoreLoading = new Map<string, Promise<GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[] | null>>();
const MAX_CACHED_REGIONS = 3;

function loadGzCore(fileName: string): Promise<GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[] | null> {
  if (gzCoreMissing.has(fileName) || typeof DecompressionStream === 'undefined') return Promise.resolve(null);
  const inflight = gzCoreLoading.get(fileName);
  if (inflight) return inflight;
  const job = (async () => {
    try {
      const res = await fetch(resolveFullUrl(`/data/vworld/converted/${fileName}.gz`), { cache: 'force-cache' });
      if (!res.ok) {
        gzCoreMissing.add(fileName);
        return null;
      }
      const buf = new Uint8Array(await res.arrayBuffer());
      const text =
        buf[0] === 0x1f && buf[1] === 0x8b
          ? await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text()
          : new TextDecoder().decode(buf);
      return (JSON.parse(text).features || []) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[];
    } catch {
      gzCoreMissing.add(fileName);
      return null;
    } finally {
      gzCoreLoading.delete(fileName);
    }
  })();
  gzCoreLoading.set(fileName, job);
  return job;
}

/** 시·군을 여러 곳 옮겨 다녀도 메모리가 계속 늘지 않게 최근 몇 곳만 남긴다 */
function rememberRegionFeatures(cacheKey: string, features: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[]) {
  localBuildingsMemoryCache.delete(cacheKey);
  localBuildingsMemoryCache.set(cacheKey, features);
  while (localBuildingsMemoryCache.size > MAX_CACHED_REGIONS) {
    const oldest = localBuildingsMemoryCache.keys().next().value;
    if (oldest === undefined) break;
    localBuildingsMemoryCache.delete(oldest);
  }
}

function registerFeaturesToRealStore(features: any[]): void {
  try {
    if (!features || features.length === 0) return;
    const records = features.map((f: any) => {
      const p = f.properties || {};
      return {
        id: f.id,
        bldNm: p.name || p.buildingName || p.buld_nm,
        dongNm: p.dongName,
        platPlc: p.address,
        pnu: p.pnu,
        grndFlrCnt: Number(p.grnd_flr || p.levels || 1),
        heit: Number(p.height || 0),
        mainPurpsCdNm: p.main_purps_cd_nm,
        strctCdNm: p.strct_cd_nm,
        roofCdNm: p.roof_cd_nm,
        geometry: f.geometry,
        source: 'vworld_local',
      };
    });
    realDataSpatialStore.loadRecords(records);
  } catch {
    // ignore
  }
}
export const DEFAULT_VWORLD_MANIFEST: VworldManifest = {
  generatedAt: '2026-11-25T13:20:00.000Z',
  regions: {
    wonju: {
      admCode: '51130',
      name: '원주시',
      file: 'wonju.geojson',
      coreFile: 'wonju_core.geojson',
      totalCount: 91422,
      coreCount: 30037,
      fileSizeMb: 65.12,
      updatedAt: '2026-11-05T03:10:27.590Z',
      bbox: [127.8, 37.15, 128.15, 37.55],
    },
    chuncheon: { admCode: '51110', name: '춘천시', file: 'chuncheon_core.geojson', coreFile: 'chuncheon_core.geojson', totalCount: 35000, coreCount: 35000, bbox: [127.50, 37.68, 127.95, 38.08] },
    gangneung: { admCode: '51150', name: '강릉시', file: 'gangneung_core.geojson', coreFile: 'gangneung_core.geojson', totalCount: 35000, coreCount: 35000, bbox: [128.60, 37.50, 129.10, 37.95] },
    donghae: { admCode: '51170', name: '동해시', file: 'donghae_core.geojson', coreFile: 'donghae_core.geojson', totalCount: 35000, coreCount: 35000, bbox: [128.95, 37.45, 129.16, 37.62] },
    taebaek: { admCode: '51190', name: '태백시', file: 'taebaek_core.geojson', coreFile: 'taebaek_core.geojson', totalCount: 17449, coreCount: 17449, bbox: [128.85, 37.05, 129.10, 37.36] },
    sokcho: { admCode: '51210', name: '속초시', file: 'sokcho_core.geojson', coreFile: 'sokcho_core.geojson', totalCount: 29874, coreCount: 29874, bbox: [128.45, 38.14, 128.63, 38.25] },
    samcheok: { admCode: '51230', name: '삼척시', file: 'samcheok_core.geojson', coreFile: 'samcheok_core.geojson', totalCount: 35000, coreCount: 35000, bbox: [128.90, 37.00, 129.40, 37.50] },
    hongcheon: { admCode: '51720', name: '홍천군', file: 'hongcheon_core.geojson', coreFile: 'hongcheon_core.geojson', totalCount: 35000, coreCount: 35000, bbox: [127.70, 37.55, 128.40, 38.00] },
    hoengseong: { admCode: '51730', name: '횡성군', file: 'hoengseong_core.geojson', coreFile: 'hoengseong_core.geojson', totalCount: 35000, coreCount: 35000, bbox: [127.80, 37.40, 128.30, 37.66] },
    yeongwol: { admCode: '51750', name: '영월군', file: 'yeongwol_core.geojson', coreFile: 'yeongwol_core.geojson', totalCount: 35000, coreCount: 35000, bbox: [128.20, 37.05, 128.80, 37.39] },
    pyeongchang: { admCode: '51760', name: '평창군', file: 'pyeongchang_core.geojson', coreFile: 'pyeongchang_core.geojson', totalCount: 35000, coreCount: 35000, bbox: [128.20, 37.28, 128.75, 37.80] },
    jeongseon: { admCode: '51770', name: '정선군', file: 'jeongseon_core.geojson', coreFile: 'jeongseon_core.geojson', totalCount: 27560, coreCount: 27560, bbox: [128.50, 37.15, 129.00, 37.60] },
    cheorwon: { admCode: '51780', name: '철원군', file: 'cheorwon_core.geojson', coreFile: 'cheorwon_core.geojson', totalCount: 32715, coreCount: 32715, bbox: [127.10, 38.05, 127.76, 38.35] },
    hwacheon: { admCode: '51790', name: '화천군', file: 'hwacheon_core.geojson', coreFile: 'hwacheon_core.geojson', totalCount: 26899, coreCount: 26899, bbox: [127.42, 37.98, 127.90, 38.26] },
    yanggu: { admCode: '51800', name: '양구군', file: 'yanggu_core.geojson', coreFile: 'yanggu_core.geojson', totalCount: 22085, coreCount: 22085, bbox: [127.85, 38.00, 128.20, 38.35] },
    inje: { admCode: '51810', name: '인제군', file: 'inje_core.geojson', coreFile: 'inje_core.geojson', totalCount: 22307, coreCount: 22307, bbox: [128.05, 37.90, 128.55, 38.38] },
    goseong: { admCode: '51820', name: '고성군', file: 'goseong_core.geojson', coreFile: 'goseong_core.geojson', totalCount: 27986, coreCount: 27986, bbox: [128.25, 38.20, 128.60, 38.63] },
    yangyang: { admCode: '51830', name: '양양군', file: 'yangyang_core.geojson', coreFile: 'yangyang_core.geojson', totalCount: 34137, coreCount: 34137, bbox: [128.40, 37.88, 128.82, 38.17] },
  },
};

let cachedManifest: VworldManifest | null = null;
let manifestFetchPromise: Promise<VworldManifest | null> | null = null;

/**
 * public/data/vworld/converted/manifest.json 매니페스트 조회
 */
export async function getVworldManifest(): Promise<VworldManifest | null> {
  if (cachedManifest) return cachedManifest;

  if (manifestFetchPromise) return manifestFetchPromise;

  manifestFetchPromise = (async () => {
    // 1) 서버 사이드 (Node.js) 환경일 경우 직접 fs 읽기
    if (typeof window === 'undefined') {
      try {
        const fs = await import('fs');
        const path = await import('path');
        const manifestPath = path.join(process.cwd(), 'public/data/vworld/converted/manifest.json');
        if (fs.existsSync(manifestPath)) {
          const raw = fs.readFileSync(manifestPath, 'utf8');
          const parsed = JSON.parse(raw);
          cachedManifest = {
            generatedAt: parsed.generatedAt || DEFAULT_VWORLD_MANIFEST.generatedAt,
            regions: { ...DEFAULT_VWORLD_MANIFEST.regions, ...(parsed.regions || {}) },
          };
          return cachedManifest;
        }
      } catch {
        // ignore
      }
      cachedManifest = DEFAULT_VWORLD_MANIFEST;
      return cachedManifest;
    }

    // 2) 브라우저 클라이언트 환경일 경우 즉시 기본 매니페스트 반환 후 백그라운드 병합
    try {
      const url = '/data/vworld/converted/manifest.json';
      const controller = new AbortController();
      const t = setTimeout(() => controller.abort(), 1200);
      const res = await fetch(url, { cache: 'default', signal: controller.signal });
      clearTimeout(t);
      if (res.ok) {
        const parsed = await res.json();
        cachedManifest = {
          generatedAt: parsed.generatedAt || DEFAULT_VWORLD_MANIFEST.generatedAt,
          regions: { ...DEFAULT_VWORLD_MANIFEST.regions, ...(parsed.regions || {}) },
        };
        return cachedManifest;
      }
    } catch {
      // ignore
    }

    cachedManifest = DEFAULT_VWORLD_MANIFEST;
    return cachedManifest;
  })();

  return manifestFetchPromise;
}

/**
 * BBOX 또는 지역 ID가 로컬 V-World 변환 데이터 보유 영역인지 확인
 */
export async function hasLocalVworldData(
  bbox?: [number, number, number, number],
  regionId?: string
): Promise<{ hasData: boolean; matchedRegionId?: string; manifestInfo?: VworldRegionManifest }> {
  const manifest = await getVworldManifest();
  if (!manifest || !manifest.regions) {
    return { hasData: false };
  }

  const normalizedReqId = regionId?.toLowerCase();

  // 0) BBOX 중심을 실제로 포함하는 시·군 파일을 최우선(여럿이면 범위가 가장 좁은 곳).
  //    선택 지역/거리 기준만 쓰면 삼척 도심이 동해 파일로 잡혀 건물이 거의 비는 문제가 있었다.
  if (bbox) {
    const cLng = (bbox[0] + bbox[2]) * 0.5;
    const cLat = (bbox[1] + bbox[3]) * 0.5;
    let best: { id: string; info: VworldRegionManifest; area: number } | null = null;
    for (const [rId, info] of Object.entries(manifest.regions)) {
      const [a, b, c, d] = info.bbox;
      if (cLng < a || cLng > c || cLat < b || cLat > d) continue;
      const area = (c - a) * (d - b);
      // 실제 행정구역에 가까운 지역 판정이 있으면 그 지역을 우선
      const exact = findGangwonRegionByCoords(cLng, cLat)?.id === rId ? -1 : 0;
      const score = exact * 1e9 + area;
      if (!best || score < best.area) best = { id: rId, info, area: score };
    }
    if (best) return { hasData: true, matchedRegionId: best.id, manifestInfo: best.info };
  }

  // 1) 요청된 regionId가 있고 BBOX도 해당 region과 겹치면 해당 regionId를 1순위로 선택 (인접 시군 간섭 방지)
  if (normalizedReqId && manifest.regions[normalizedReqId]) {
    const reqInfo = manifest.regions[normalizedReqId];
    if (!bbox) {
      return { hasData: true, matchedRegionId: normalizedReqId, manifestInfo: reqInfo };
    }
    const [minLng, minLat, maxLng, maxLat] = bbox;
    const [rMinLng, rMinLat, rMaxLng, rMaxLat] = reqInfo.bbox;
    const overlapsReq = !(
      maxLng < rMinLng ||
      minLng > rMaxLng ||
      maxLat < rMinLat ||
      minLat > rMaxLat
    );
    if (overlapsReq) {
      return { hasData: true, matchedRegionId: normalizedReqId, manifestInfo: reqInfo };
    }
  }

  // 2) 카메라가 다른 시군으로 패닝된 경우 BBOX 중심점 기준 최적 매칭
  if (bbox) {
    const [minLng, minLat, maxLng, maxLat] = bbox;
    const cLng = (minLng + maxLng) * 0.5;
    const cLat = (minLat + maxLat) * 0.5;

    let bestMatch: { id: string; info: VworldRegionManifest; dist: number } | null = null;
    for (const [rId, info] of Object.entries(manifest.regions)) {
      const [rMinLng, rMinLat, rMaxLng, rMaxLat] = info.bbox;
      const overlaps = !(
        maxLng < rMinLng ||
        minLng > rMaxLng ||
        maxLat < rMinLat ||
        minLat > rMaxLat
      );
      if (overlaps) {
        const dist = Math.hypot((rMinLng + rMaxLng) * 0.5 - cLng, (rMinLat + rMaxLat) * 0.5 - cLat);
        if (!bestMatch || dist < bestMatch.dist) {
          bestMatch = { id: rId, info, dist };
        }
      }
    }
    if (bestMatch) {
      return {
        hasData: true,
        matchedRegionId: bestMatch.id,
        manifestInfo: bestMatch.info,
      };
    }
  }

  return { hasData: false };
}

const localDataMissingRegions = new Set<string>();

/** 핵심본 파일이 배포에 있는지 HEAD 한 번으로 확인 */
async function localFileExists(fileName: string): Promise<boolean> {
  try {
    const res = await fetch(resolveFullUrl(`/data/vworld/converted/${fileName}`), { method: 'HEAD' });
    return res.ok;
  } catch {
    return false;
  }
}

/**
 * 로컬 V-World 변환 건물 GeoJSON 조회 (1순위 최우선 로드)
 */
export async function fetchLocalVworldBuildings(options: {
  bbox?: [number, number, number, number];
  regionId?: string;
  useCoreOnly?: boolean;
}): Promise<LocalVworldFetchResult> {
  const { bbox, regionId = 'wonju', useCoreOnly = true } = options;

  const match = await hasLocalVworldData(bbox, regionId);
  if (!match.hasData || !match.matchedRegionId || !match.manifestInfo) {
    return {
      success: false,
      hasLocalData: false,
      featureCount: 0,
      message: '로컬 브이월드 다운로드 데이터 없음 (실시간 WFS로 자동 전환)',
      features: [],
    };
  }

  const rId = match.matchedRegionId;
  const info = match.manifestInfo;
  // 운영(Vercel)에는 시·군 핵심본 파일이 없다. 한 번 확인되면 매 이동마다 다시 찾지 않는다.
  if (localDataMissingRegions.has(rId)) {
    return {
      success: false,
      hasLocalData: false,
      featureCount: 0,
      message: '로컬 브이월드 다운로드 데이터 없음 (실시간 WFS로 자동 전환)',
      features: [],
    };
  }
  // useCoreOnly가 true이거나 BBOX가 강원/원주 영역 내에 있으면 즉각 30,466동 coreFile(23MB) 최우선 사용
  const preferCore = Boolean(info.coreFile) && (useCoreOnly !== false);
  const fileName = preferCore ? info.coreFile! : info.file;
  const cacheKey = `${rId}_${fileName}`;

  // 1) 인메모리 캐시 선확인
  if (localBuildingsMemoryCache.has(cacheKey)) {
    const cached = localBuildingsMemoryCache.get(cacheKey)!;
    return {
      success: true,
      hasLocalData: true,
      regionId: rId,
      featureCount: cached.length,
      message: `브이월드 로컬 정밀 건물 캐시 로드 (${cached.length.toLocaleString()}동 / 1순위 최우선 적용)`,
      features: filterFeaturesByBbox(cached, bbox),
    };
  }

  // 2) 서버 사이드 파일 로드 (Node.js)
  if (typeof window === 'undefined') {
    try {
      const fs = await import('fs');
      const path = await import('path');
      const filePath = path.join(process.cwd(), 'public/data/vworld/converted', fileName);
      if (fs.existsSync(filePath)) {
        const raw = fs.readFileSync(filePath, 'utf8');
        const json = JSON.parse(raw);
        const features = json.features || [];
        localBuildingsMemoryCache.set(cacheKey, features);
        registerFeaturesToRealStore(features);

        return {
          success: true,
          hasLocalData: true,
          regionId: rId,
          featureCount: features.length,
          message: `브이월드 로컬 다운로드 데이터 로드 (${features.length.toLocaleString()}동 / 1순위 최우선 적용)`,
          features: filterFeaturesByBbox(features, bbox),
        };
      }
    } catch {
      // ignore
    }
  }

  // 2.5) 브라우저: 배포에 들어 있는 시·군 핵심본 압축 파일을 1순위로 사용
  if (typeof window !== 'undefined') {
    const gzFeatures = await loadGzCore(fileName);
    if (gzFeatures && gzFeatures.length > 0) {
      rememberRegionFeatures(cacheKey, gzFeatures);
      registerFeaturesToRealStore(gzFeatures);
      return {
        success: true,
        hasLocalData: true,
        regionId: rId,
        featureCount: gzFeatures.length,
        message: `브이월드 로컬 정밀 건물 압축본 로드 (${gzFeatures.length.toLocaleString()}동 / 1순위 최우선 적용)`,
        features: filterFeaturesByBbox(gzFeatures, bbox),
      };
    }
  }

  // 3) 클라이언트 사이드 스트리밍 로드
  // [무지연 렌더링 혁신]: 23MB(30,466동) 파일 전체를 브라우저에 다운로드하여 메인 스레드를 3초간 프리즈시키는 방식을 폐기하고,
  // 서버 사이드 BBOX 공간 인덱싱 API(/api/gangwon-spatial)를 통해 현재 뷰포트 내 건물(~150KB)만 초고속 수신합니다.
  try {
    // 서버에서는 이 함수를 부르는 곳이 바로 이 API라서 자기 자신을 끝없이 다시 부르게 된다
    if (typeof window !== 'undefined' && bbox && Array.isArray(bbox) && bbox.length === 4) {
      const bboxStr = bbox.map((v) => Number(v).toFixed(5)).join(',');
      const apiUrl = `/api/gangwon-spatial?bbox=${bboxStr}&regionId=${rId}&layers=buildings`;
      const apiRes = await fetch(apiUrl, { headers: { Accept: 'application/json' }, cache: 'no-store' });
      if (apiRes.ok) {
        const apiJson = await apiRes.json();
        const features = (apiJson.data?.buildings?.features || []) as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[];
        if (features.length > 0) {
          registerFeaturesToRealStore(features);
          return {
            success: true,
            hasLocalData: true,
            regionId: rId,
            featureCount: features.length,
            message: `브이월드 로컬 뷰포트 스트리밍 (${features.length.toLocaleString()}동 초고속 로드)`,
            features,
          };
        }
        // 서버가 정상 응답했는데 0동이면 이 범위(또는 이 배포)에 로컬 데이터가 없는 것이다.
        // 23MB 원본을 통째로 받으러 가지 않는다(운영에서는 404 두 번에 1.5초 이상 걸렸다).
        if ((apiJson.counts?.buildings ?? 0) === 0 && typeof window !== 'undefined' && !(await localFileExists(info.coreFile || info.file))) {
          localDataMissingRegions.add(rId);
        }
        return {
          success: false,
          hasLocalData: false,
          featureCount: 0,
          message: '로컬 뷰포트 데이터 없음 (실시간 WFS로 자동 전환)',
          features: [],
        };
      }
      // 횟수 제한·서버 오류 때 원본 파일 전체를 받으러 가면 더 느려진다. 실시간 조회로 넘긴다
      return { success: false, hasLocalData: false, featureCount: 0, message: `건물 조회 실패 (HTTP ${apiRes.status})`, features: [] };
    }

    // BBOX 미지정 또는 스트리밍 폴백 시 Ghost-Downloader-3 멀티청크 분할 엔진으로 고속 수신
    const fileUrl = resolveFullUrl(`/data/vworld/converted/${fileName}`);
    try {
      const json = await ghostDownloaderEngine.downloadJson<{ features?: any[] }>(fileUrl);
      const features = json.features || [];
      localBuildingsMemoryCache.set(cacheKey, features);
      registerFeaturesToRealStore(features);
      return {
        success: true,
        hasLocalData: true,
        regionId: rId,
        featureCount: features.length,
        message: `Ghost-Downloader-3 멀티청크 로드 완료 (${features.length.toLocaleString()}동)`,
        features: filterFeaturesByBbox(features, bbox),
      };
    } catch {
      if (fileName !== info.file) {
        const fallbackUrl = resolveFullUrl(`/data/vworld/converted/${info.file}`);
        try {
          const json = await ghostDownloaderEngine.downloadJson<{ features?: any[] }>(fallbackUrl);
          const features = json.features || [];
          localBuildingsMemoryCache.set(cacheKey, features);
          registerFeaturesToRealStore(features);
          return {
            success: true,
            hasLocalData: true,
            regionId: rId,
            featureCount: features.length,
            message: `Ghost-Downloader-3 폴백 멀티청크 로드 완료 (${features.length.toLocaleString()}동)`,
            features: filterFeaturesByBbox(features, bbox),
          };
        } catch {
          // ignore
        }
      }
      return {
        success: false,
        hasLocalData: false,
        featureCount: 0,
        message: '로컬 데이터 파일 로드 실패',
        features: [],
      };
    }
  } catch (err: any) {
    return {
      success: false,
      hasLocalData: false,
      featureCount: 0,
      message: `로컬 데이터 fetch 오류: ${err.message}`,
      features: [],
    };
  }
}

/**
 * BBOX 공간 필터링 도우미 (요청 뷰포트 내 건물만 선택)
 */
function filterFeaturesByBbox(
  features: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[],
  bbox?: [number, number, number, number]
): GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>[] {
  if (!bbox) return features;

  const [minLng, minLat, maxLng, maxLat] = bbox;
  // BBOX에 여유 마진 (0.01도, 약 1km) 부여하여 카메라 회전 시 경계 깜빡임 방지
  const padLng = 0.01;
  const padLat = 0.01;
  const bMinLng = minLng - padLng;
  const bMaxLng = maxLng + padLng;
  const bMinLat = minLat - padLat;
  const bMaxLat = maxLat + padLat;

  const filtered = features.filter((f) => {
    const ring =
      f.geometry?.type === 'Polygon'
        ? f.geometry.coordinates[0]
        : f.geometry?.coordinates?.[0]?.[0];
    if (!ring || ring.length < 3) return false;
    let sumLng = 0, sumLat = 0;
    for (const pt of ring) { sumLng += pt[0]; sumLat += pt[1]; }
    const cLng = sumLng / ring.length;
    const cLat = sumLat / ring.length;

    // 군 유휴부지 내부 건물도 받아 둔다(마스터플랜 보기에서만 렌더 단계에서 비움).

    if (bbox) {
      return cLng >= bMinLng && cLng <= bMaxLng && cLat >= bMinLat && cLat <= bMaxLat;
    }
    return true;
  });

  // [0ms 초고속 정렬]: O(N) 1회 사전 거리 연산 데코레이션 후 인덱스 정렬 (21만 회 중복 삼각함수 연산 소멸)
  let orderedList = filtered;
  if (bbox && filtered.length > 0) {
    const cLng = (minLng + maxLng) * 0.5;
    const cLat = (minLat + maxLat) * 0.5;
    const cosLat = Math.cos((cLat * Math.PI) / 180);
    const n = filtered.length;
    const distSqList = new Float64Array(n);

    for (let i = 0; i < n; i++) {
      const f = filtered[i];
      const pt: any = f.geometry?.type === 'Polygon' ? f.geometry.coordinates[0]?.[0] : f.geometry?.coordinates?.[0]?.[0];
      if (pt && typeof pt[0] === 'number' && typeof pt[1] === 'number') {
        const dx = (pt[0] - cLng) * cosLat;
        const dy = pt[1] - cLat;
        distSqList[i] = dx * dx + dy * dy;
      } else {
        distSqList[i] = Infinity;
      }
    }

    const indices = new Int32Array(n);
    for (let i = 0; i < n; i++) indices[i] = i;
    indices.sort((a, b) => distSqList[a] - distSqList[b]);

    orderedList = new Array(n);
    for (let i = 0; i < n; i++) {
      orderedList[i] = filtered[indices[i]];
    }
  }

  // [MapLibre varint 10-byte overflow 방지] 순수 숫자 ID에 'bld_' 강제 접두
  return orderedList.map((f, idx) => {
    let fid = f.id !== undefined && f.id !== null ? String(f.id) : `bld_local_${idx}`;
    if (/^\d+$/.test(fid)) {
      fid = `bld_${fid}`;
    }
    return {
      ...f,
      id: fid,
      properties: {
        ...(f.properties || {}),
        id: fid,
      },
    };
  });
}
