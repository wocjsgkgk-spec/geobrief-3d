import { NextRequest, NextResponse } from 'next/server';
import { validateUpstreamUrl } from '@/utils/securityValidator';
import { getVworldDomain } from '@/utils/vworldDomain';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Server-side V-World WMS Proxy Route
 * ----------------------------------------------------------------------------
 * Eliminates client-side V-World API key exposure by securely attaching
 * the server environment key and validating target URL against SSRF rules.
 */
// 지도 이미지 요청에 필요한 값만 넘긴다. 전부 넘기면 GetCapabilities 응답에 인증키가 섞여 나오고, HTML·외부 SLD 요청도 통과한다
const GETMAP_PARAMS = ['LAYERS', 'STYLES', 'CRS', 'BBOX', 'WIDTH', 'HEIGHT', 'TRANSPARENT'];

export async function GET(req: NextRequest) {
  try {
    const { searchParams } = new URL(req.url);

    const apiKey =
      process.env.VWORLD_API_KEY ||
      process.env.NEXT_PUBLIC_VWORLD_API_KEY ||
      '';

    const forwardParams = new URLSearchParams({ SERVICE: 'WMS', REQUEST: 'GetMap', VERSION: '1.3.0', FORMAT: 'image/png' });
    searchParams.forEach((val, key) => {
      if (GETMAP_PARAMS.includes(key.toUpperCase())) forwardParams.set(key.toUpperCase(), val);
    });
    if (!(Number(forwardParams.get('WIDTH')) <= 1024 && Number(forwardParams.get('HEIGHT')) <= 1024)) {
      return NextResponse.json({ error: 'WIDTH·HEIGHT는 1024 이하여야 합니다' }, { status: 400 });
    }

    if (apiKey) {
      forwardParams.set('KEY', apiKey.trim());
    }
    forwardParams.set('DOMAIN', getVworldDomain());

    const upstreamUrl = `https://api.vworld.kr/req/wms?${forwardParams.toString()}`;

    // SSRF 검증
    const validation = validateUpstreamUrl(upstreamUrl);
    if (!validation.valid || !validation.sanitizedUrl) {
      return NextResponse.json(
        { error: validation.error || 'SSRF verification failed' },
        { status: 403 }
      );
    }

    const upstreamRes = await fetch(validation.sanitizedUrl, {
      method: 'GET',
      headers: {
        'User-Agent': 'GeoBrief3D/SecurityGateway',
        Accept: 'image/png,image/*;q=0.9,*/*;q=0.8',
      },
      next: { revalidate: 86400 }, // 24-hour cache
      signal: AbortSignal.timeout(10000),
    });

    if (!upstreamRes.ok) {
      return new NextResponse(null, { status: upstreamRes.status });
    }

    const buffer = await upstreamRes.arrayBuffer();
    const contentType = upstreamRes.headers.get('content-type') || '';
    if (!contentType.startsWith('image/')) return new NextResponse(null, { status: 502 }); // 오류 문서를 이미지로 캐시하지 않는다

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Cache-Control': 'public, max-age=86400, s-maxage=86400, stale-while-revalidate=604800',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.warn('[V-World WMS Proxy]', error);
    return NextResponse.json(
      { error: 'Internal proxy error' },
      { status: 500 }
    );
  }
}
