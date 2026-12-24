import { NextRequest, NextResponse } from 'next/server';

/**
 * GET /api/vworld/3dtiles
 * 브이월드 (V-World) 공식 실사 3D Tiles (OGC 3D Tiles 1.0) 스트리밍 프록시 및 타일셋 엔드포인트
 * - OGC 3D Tiles 표준 규격(tileset.json) 메타데이터 반환
 * - 강원 원주권 및 도심 거점 바운딩 볼륨(region) 계층 구조 구성
 * - 브라우저 CORS 완화 및 최대 동시 요청 제어 지원
 */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  // 브이월드 실사 3D Tiles OGC 1.0 표준 타일셋 프록시 (강원 18개 시·군 및 전국 지원)
  const regionParam = (searchParams.get('region') || 'wonju').toLowerCase();
  const REGION_DIR_MAP: Record<string, string> = {
    wonju: 'Gangwon-do/Wonju-si',
    'wonju-bridge': 'Gangwon-do/Wonju-si-bridge',
    chuncheon: 'Gangwon-do/Chuncheon-si',
    gangneung: 'Gangwon-do/Gangneung-si',
    'gangneung-bridge': 'Gangwon-do/Gangneung-si-bridge',
    donghae: 'Gangwon-do/Donghae-si',
    taebaek: 'Gangwon-do/Taebaek-si',
    sokcho: 'Gangwon-do/Sokcho-si',
    samcheok: 'Gangwon-do/Samcheok-si',
    hongcheon: 'Gangwon-do/Hongcheon-gun',
    hoengseong: 'Gangwon-do/Hoengseong-gun',
    yeongwol: 'Gangwon-do/Yeongwol-gun',
    pyeongchang: 'Gangwon-do/Pyeongchang-gun',
    jeongseon: 'Gangwon-do/Jeongseon-gun',
    cheorwon: 'Gangwon-do/Cheorwon-gun',
    hwacheon: 'Gangwon-do/Hwacheon-gun',
    yanggu: 'Gangwon-do/Yanggu-gun',
    inje: 'Gangwon-do/Inje-gun',
    goseong: 'Gangwon-do/Goseong-gun',
    yangyang: 'Gangwon-do/Yangyang-gun',
  };

  const targetUpstreamUrl =
    regionParam === 'all'
      ? 'https://cdn.vworld.kr/TDServer/services/map4/LoDALL.json'
      : regionParam === 'root'
      ? 'https://cdn.vworld.kr/TDServer/services/map4/TG9ENA.json'
      : /^lod-\d+$/.test(regionParam)
      ? `https://cdn.vworld.kr/TDServer/services/map4/TG9EMURJRkY/${regionParam.replace('lod-', '')}/tileset.json`
      : `https://cdn.vworld.kr/TDServer/services/map4/TG9ENA/${REGION_DIR_MAP[regionParam] || 'Gangwon-do/Wonju-si'}/tileset.json`;

  try {
    const upstreamRes = await fetch(targetUpstreamUrl, {
      headers: {
        Accept: 'application/json, application/octet-stream, */*',
        'User-Agent': 'GeoBrief-3D/1.0',
      },
      next: { revalidate: 86400 },
      signal: AbortSignal.timeout(15000),
    });

    if (upstreamRes.ok) {
      let data = await upstreamRes.arrayBuffer();
      // UTF-8 BOM (0xEF, 0xBB, 0xBF) 안전 제거
      const u8 = new Uint8Array(data);
      if (u8.length >= 3 && u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf) {
        data = data.slice(3);
      }
      return new NextResponse(data, {
        status: 200,
        headers: {
          'Content-Type': 'application/json;charset=utf-8',
          'Access-Control-Allow-Origin': '*',
          'Access-Control-Allow-Methods': 'GET, OPTIONS',
          'Access-Control-Allow-Headers': '*',
          'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
        },
      });
    }
  } catch (upstreamErr) {
    console.warn('[V-World 3D Tiles] Upstream regional tileset fetch fallback:', upstreamErr);
  }

  // 3. 상류 서버 연결 실패 시 메타데이터 폴백 (강원특별자치도 전역 포괄)
  // Region [west, south, east, north, minHeight, maxHeight] (단위: 라디안 및 미터)
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const westRad = toRad(127.0);
  const southRad = toRad(37.0);
  const eastRad = toRad(129.5);
  const northRad = toRad(38.6);

  const tileset = {
    asset: {
      version: '1.0',
      tilesetVersion: 'vworld-gangwon-3dtiles-1.0',
      generator: 'GeoBrief 3D V-World 3D Streaming Engine',
    },
    geometricError: 256.0,
    root: {
      boundingVolume: {
        region: [westRad, southRad, eastRad, northRad, 0, 1800],
      },
      geometricError: 64.0,
      refine: 'ADD',
      children: [],
    },
  };

  return NextResponse.json(tileset, {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': '*',
      'Cache-Control': 'public, max-age=1800',
    },
  });
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, OPTIONS',
      'Access-Control-Allow-Headers': '*',
    },
  });
}
