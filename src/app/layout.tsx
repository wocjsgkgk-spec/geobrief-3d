import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'GeoBrief 3D - 군 유휴부지 브리핑 맵 빌더',
  description: '강원특별자치도 군 유휴부지 및 인프라 분석 3D 지형 브리핑 시스템',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="ko" className="dark" suppressHydrationWarning>
      <head>
        {/* CSS 중간의 @import는 브라우저가 무시해 Noto Sans KR이 한 번도 로드되지 않았다(㎡ 등이 □로 표시) */}
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400;500;700&display=swap" />
      </head>
      <body className="bg-[#0b0f0d] text-slate-100 antialiased min-h-screen" suppressHydrationWarning>
        {children}
      </body>
    </html>
  );
}
