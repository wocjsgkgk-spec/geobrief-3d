/**
 * V-World API의 domain 파라미터. 키 발급 시 등록한 도메인과 일치해야 인증된다.
 * 우선순위: VWORLD_DOMAIN → Vercel이 자동 주입하는 운영 도메인 → localhost(로컬 개발)
 */
export function getVworldDomain(): string {
  return (
    process.env.VWORLD_DOMAIN?.trim() ||
    process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim() ||
    'localhost'
  );
}
