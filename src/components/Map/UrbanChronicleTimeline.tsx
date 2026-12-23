/**
 * components/Map/UrbanChronicleTimeline.tsx
 *
 * [DeanChensj/jiangshan-map 벤더링: 인터랙티브 도시·군사 시계열 연혁 타임라인]
 *
 * 깃허브 스타 7.9k의 역사 GIS 지도 'jiangshan-map'의 시계열 슬라이더를 벤더링하여,
 * 원주 옛 제1군수지원사령부 터의 연혁(공개 보도로 확인한 사실)과 개발 구상안을 오가는 타임라인입니다.
 *
 * - 좌측 메뉴(ControlPanel) 내 최적화 배치 모드 지원 (화면 중앙 시야 100% 개방)
 */

'use client';

import React, { useState, useEffect, useRef } from 'react';
import {
  Calendar,
  Play,
  Pause,
  ChevronUp,
  ChevronDown,
  Sparkles,
  Shield,
  Clock,
} from 'lucide-react';

export interface ChronicleEpoch {
  id: string;
  year: number;
  label: string;
  tag: string;
  title: string;
  summary: string;
  /** 출처. 구상안은 출처가 없으므로 planned로 표시한다 */
  source: { name: string; url: string } | null;
  planned: boolean;
}

const YNA_2025 = { name: '연합뉴스 2025-02-21', url: 'https://news.nate.com/view/20250221n11118' };

/** 공개 보도로 확인한 사실만 연혁에 넣는다. 부대 편성·시설 배치는 담지 않는다 */
export const CHRONICLE_EPOCHS: ChronicleEpoch[] = [
  { id: 'epoch-1971', year: 1971, label: '1971', tag: '창설', title: '제1군수지원사령부 창설', summary: '1971년 1월 15일 원주시 단구동에서 창설됐습니다.', source: YNA_2025, planned: false },
  { id: 'epoch-1977', year: 1977, label: '1977', tag: '학성동 이전', title: '학성동으로 이전', summary: '1977년 학성동으로 옮긴 뒤 약 50년간 주둔했습니다. 2015년 호저면 만종리 이전이 확정됐습니다.', source: YNA_2025, planned: false },
  { id: 'epoch-2019', year: 2019, label: '2019', tag: '개발계획 확정', title: '원주권 군부지 개발사업 확정', summary: '기획재정부 국유재산정책심의회가 확정했습니다. 1군지사 터를 학성저류지와 연계해 호수공원을 갖춘 수변도시로 만드는 계획으로, 당시 완료 목표는 2028년이었습니다.', source: { name: '신아일보 2019-11-12', url: 'http://www.shinailbo.co.kr/news/articleView.html?idxno=1222690' }, planned: false },
  { id: 'epoch-2025', year: 2025, label: '2025', tag: '부대 이전', title: '호저면 만종리로 부대 이전', summary: '2025년 2월 24일부터 3월 7일까지 이전한다고 발표했습니다. 이후 철거·착공 여부는 공개 자료로 확인하지 못했습니다.', source: YNA_2025, planned: false },
  { id: 'epoch-plan', year: 2030, label: '구상안', tag: '가정', title: '개발 구상안 3D 보기', summary: '이 앱이 만든 가정 배치입니다. 확정된 정부·원주시 계획이 아닙니다.', source: null, planned: true },
];

interface UrbanChronicleTimelineProps {
  currentYear?: number;
  isSidebarMode?: boolean;
  onEpochChange?: (epoch: ChronicleEpoch) => void;
}

export const UrbanChronicleTimeline: React.FC<UrbanChronicleTimelineProps> = ({
  currentYear = 2026,
  isSidebarMode = true,
  onEpochChange,
}) => {
  const [selectedIndex, setSelectedIndex] = useState<number>(3); // 최근 사실을 기본 선택
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playSpeed, setPlaySpeed] = useState<number>(1); // 1x or 2x
  const [isExpanded, setIsExpanded] = useState<boolean>(true);
  const playTimerRef = useRef<NodeJS.Timeout | null>(null);

  const activeEpoch = CHRONICLE_EPOCHS[selectedIndex] || CHRONICLE_EPOCHS[3];

  const handleSelectEpoch = (idx: number) => {
    setSelectedIndex(idx);
    if (onEpochChange) {
      onEpochChange(CHRONICLE_EPOCHS[idx]);
    }
    // 전역 동기화 이벤트 디스패치
    if (typeof window !== 'undefined') {
      window.dispatchEvent(
        new CustomEvent('chronicle-epoch-change', { detail: CHRONICLE_EPOCHS[idx] })
      );
    }
  };

  // 자동 재생 루프 (jiangshan-map 스타일 시계열 재생)
  useEffect(() => {
    if (!isPlaying) {
      if (playTimerRef.current) {
        clearInterval(playTimerRef.current);
        playTimerRef.current = null;
      }
      return;
    }

    const interval = 3500 / playSpeed;
    playTimerRef.current = setInterval(() => {
      setSelectedIndex((prev) => {
        const next = (prev + 1) % CHRONICLE_EPOCHS.length;
        if (onEpochChange) {
          onEpochChange(CHRONICLE_EPOCHS[next]);
        }
        if (typeof window !== 'undefined') {
          window.dispatchEvent(
            new CustomEvent('chronicle-epoch-change', { detail: CHRONICLE_EPOCHS[next] })
          );
        }
        return next;
      });
    }, interval);

    return () => {
      if (playTimerRef.current) {
        clearInterval(playTimerRef.current);
        playTimerRef.current = null;
      }
    };
  }, [isPlaying, playSpeed, onEpochChange]);

  const containerClassName = isSidebarMode
    ? 'w-full bg-[#08131d]/95 border border-cyan-500/40 rounded-xl shadow-lg ring-1 ring-cyan-500/20 overflow-hidden text-slate-100'
    : 'absolute bottom-14 left-1/2 -translate-x-1/2 z-20 pointer-events-auto select-none transition-all duration-300 w-[94%] max-w-4xl bg-[#08131d]/95 backdrop-blur-md border border-cyan-500/40 rounded-2xl shadow-[0_8px_32px_rgba(0,0,0,0.65)] ring-1 ring-cyan-500/20 overflow-hidden text-slate-100';

  return (
    <div id="urban-chronicle-timeline" className={containerClassName}>
      {/* 상단 헤더 & 컨트롤 바 */}
      <div className="flex items-center justify-between px-3 py-2 bg-gradient-to-r from-cyan-950/80 via-slate-900/90 to-blue-950/80 border-b border-cyan-500/20 text-xs">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="flex items-center justify-center w-5 h-5 rounded-md bg-cyan-500/20 text-cyan-400 shrink-0">
            <Calendar className="w-3.5 h-3.5" />
          </span>
          <span className="font-extrabold tracking-wider text-cyan-300 uppercase text-[11px] truncate">
            원주 1군지사 터 연혁
          </span>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {/* 재생 / 일시정지 */}
          <button
            id="btn-timeline-play-toggle"
            onClick={() => setIsPlaying(!isPlaying)}
            className={`flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-semibold transition-all ${
              isPlaying
                ? 'bg-amber-500 text-slate-950 hover:bg-amber-400 font-bold animate-pulse'
                : 'bg-cyan-900/60 text-cyan-200 hover:bg-cyan-800 border border-cyan-500/30'
            }`}
            title={isPlaying ? '자동 재생 일시 정지' : '시계열 연혁 자동 재생'}
          >
            {isPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
            <span>{isPlaying ? '정지' : '재생'}</span>
          </button>

          {/* 배속 토글 */}
          <button
            onClick={() => setPlaySpeed((s) => (s === 1 ? 2 : 1))}
            className="px-1.5 py-0.5 rounded text-[11px] font-bold bg-slate-800 text-cyan-300 hover:bg-slate-700 border border-white/10"
            title="재생 속도"
          >
            {playSpeed}x
          </button>

          {/* 접기/펼치기 */}
          <button
            onClick={() => setIsExpanded(!isExpanded)}
            className="p-1 rounded text-slate-400 hover:text-cyan-300 hover:bg-slate-800/60 transition-colors"
            title={isExpanded ? '접기' : '펼치기'}
          >
            {isExpanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* 본체 컨텐츠 (접기 가능) */}
      {isExpanded && (
        <div className="p-2.5 space-y-2">
          {/* 현재 선택 에포크 배지 */}
          <div className="flex items-center justify-between text-[11px]">
            <span className="text-[11px] font-bold text-slate-200">
              {activeEpoch.planned ? '구상안(가정)' : `${activeEpoch.year}년 · ${activeEpoch.tag}`}
            </span>
          </div>

          {/* 1) 에포크 탭 버튼 그리드 (사이드바 5열 컴팩트) */}
          <div className="grid grid-cols-5 gap-1">
            {CHRONICLE_EPOCHS.map((epoch, idx) => {
              const isSelected = idx === selectedIndex;
              return (
                <button
                  key={epoch.id}
                  onClick={() => handleSelectEpoch(idx)}
                  className={`relative flex flex-col items-center justify-center py-1.5 px-0.5 rounded-lg text-center transition-all ${
                    isSelected
                      ? 'bg-cyan-500/25 border border-cyan-400 text-white shadow-[0_0_12px_rgba(6,182,212,0.35)] scale-[1.02]'
                      : 'bg-slate-900/60 hover:bg-slate-800/70 border border-white/5 text-slate-400 hover:text-slate-200'
                  }`}
                  title={epoch.title}
                >
                  <span className="text-[11px] font-mono font-bold text-cyan-300">
                    {epoch.label}
                  </span>
                  <span className="text-[11px] font-medium truncate max-w-full">
                    {epoch.tag}
                  </span>
                  {isSelected && (
                    <span className="absolute -bottom-0.5 w-1.5 h-1.5 bg-cyan-400 rotate-45 rounded-[1px]" />
                  )}
                </button>
              );
            })}
          </div>

          {/* 2) 시계열 슬라이더 바 (Jiangshan Scrubber) */}
          <div className="relative pt-1 px-0.5">
            <input
              type="range"
              aria-label="연혁 시점"
              min={0}
              max={CHRONICLE_EPOCHS.length - 1}
              step={1}
              value={selectedIndex}
              onChange={(e) => handleSelectEpoch(parseInt(e.target.value, 10))}
              className="w-full h-1.5 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-cyan-400"
            />
          </div>

          {/* 3) 선택된 에포크 상세 해설 카드 */}
          <div className="bg-[#0b1b2a]/80 rounded-lg p-2 border border-cyan-500/20 text-xs space-y-1">
            <div className="flex items-center gap-1.5">
              <span className="font-extrabold text-cyan-200 text-[11px] leading-tight">
                {activeEpoch.title}
              </span>
            </div>
            <p className="text-[11px] text-slate-300 leading-relaxed">
              {activeEpoch.summary}
            </p>
            {activeEpoch.source && (
              <a href={activeEpoch.source.url} target="_blank" rel="noreferrer" className="block pt-1 text-[11px] text-cyan-300 underline underline-offset-2">
                출처: {activeEpoch.source.name}
              </a>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
