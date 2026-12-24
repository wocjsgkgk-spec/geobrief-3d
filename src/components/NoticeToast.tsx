'use client';

import { useEffect, useState } from 'react';

/** 화면 아래에 잠깐 보이는 안내. React 밖(지도 이벤트 등)에서도 부를 수 있다 */
export function showNotice(message: string) {
  window.dispatchEvent(new CustomEvent('geobrief-notice', { detail: message }));
}

export function NoticeToast() {
  const [message, setMessage] = useState('');

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onNotice = (e: Event) => {
      setMessage((e as CustomEvent<string>).detail);
      clearTimeout(timer);
      timer = setTimeout(() => setMessage(''), 8000);
    };
    window.addEventListener('geobrief-notice', onNotice);

    // API를 부르는 곳이 20곳이 넘어 횟수 제한(429, IP당 1분 60건)은 여기서 한 번에 알린다
    const original = window.fetch;
    const wrapped: typeof fetch = async (...args) => {
      const res = await original(...args);
      if (res.status === 429 && new URL(res.url, location.href).origin === location.origin) {
        showNotice('요청이 많아 조회가 잠시 제한되었습니다. 1분 뒤 다시 시도해 주세요.');
      }
      return res;
    };
    window.fetch = wrapped;

    return () => {
      clearTimeout(timer);
      window.removeEventListener('geobrief-notice', onNotice);
      if (window.fetch === wrapped) window.fetch = original;
    };
  }, []);

  return (
    <div role="status" className="fixed bottom-20 left-1/2 -translate-x-1/2 z-[60] w-max max-w-[90vw] pointer-events-none">
      {message && (
        <p className="px-4 py-2.5 rounded-lg bg-[#1f1a0d] border border-amber-500/60 text-amber-100 text-xs font-semibold shadow-2xl">{message}</p>
      )}
    </div>
  );
}
