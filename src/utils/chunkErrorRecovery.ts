/**
 * 배포 직후 열려 있던 탭이나 일시적인 네트워크 끊김으로 JS 청크를 못 받으면(ChunkLoadError)
 * 오류 화면 대신 한 번만 자동 새로고침한다. 30초 안에 다시 실패하면 오류 화면을 그대로 보여 준다.
 */
const KEY = 'geobrief-chunk-reload-at';

export function isChunkLoadError(error: unknown): boolean {
  const e = error as { name?: string; message?: string } | null;
  const text = `${e?.name || ''} ${e?.message || ''}`;
  return /ChunkLoadError|Loading (CSS )?chunk [\w-]+ failed|Failed to fetch dynamically imported module|Importing a module script failed/i.test(text);
}

/** 자동 새로고침을 시작했으면 true */
export function recoverFromChunkError(error: unknown): boolean {
  if (typeof window === 'undefined' || !isChunkLoadError(error)) return false;
  try {
    const last = Number(sessionStorage.getItem(KEY) || 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(KEY, String(Date.now()));
  } catch {
    // sessionStorage 불가 환경에서도 한 번은 시도
  }
  window.location.reload();
  return true;
}
