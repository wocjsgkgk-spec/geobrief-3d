'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Ruler,
  Maximize2,
  Building,
  Mountain,
  Boxes,
  Copy,
  Check,
  X,
  FileCheck,
  TrendingUp,
  Landmark,
} from 'lucide-react';

export interface PolygonMeasurementCardProps {
  polygon: GeoJSON.Feature<GeoJSON.Polygon> | null;
  areaSqm: number;
  areaPyeong: number;
  perimeterM: number;
  buildingCount: number;
  meanElevation: number | null;
  averageSlopeDeg: number | null;
  /** null = 아직 DEM 토공량 분석 전(예전엔 면적×고정 배수로 지어낸 값을 보였다) */
  cutFillM3: {
    cut: number;
    fill: number;
    net: number;
  } | null;
  onClose: () => void;
  onOpenCutFillModal?: () => void;
}

export const PolygonMeasurementCard: React.FC<PolygonMeasurementCardProps> = ({
  polygon,
  areaSqm,
  areaPyeong,
  perimeterM,
  buildingCount,
  meanElevation,
  averageSlopeDeg,
  cutFillM3,
  onClose,
  onOpenCutFillModal,
}) => {
  const [copied, setCopied] = useState(false);
  // 구역 내 필지 실데이터(V-World 연속지적도 jiga): 요청 시에만 조회
  const [parcels, setParcels] = useState<
    | { state: 'idle' | 'loading' }
    | { state: 'error'; message: string }
    | { state: 'done'; parcelCount: number; overlapSqm: number; avgPricePerSqm: number; landValueWon: number; jimokSqm: Record<string, number>; truncated: boolean }
  >({ state: 'idle' });
  // 조회 중에 다각형을 다시 그리면 늦게 온 이전 결과를 새 구역에 붙이지 않는다
  const polygonRef = useRef(polygon);
  polygonRef.current = polygon;
  useEffect(() => setParcels({ state: 'idle' }), [polygon]);
  const loadParcels = async () => {
    const asked = polygon;
    setParcels({ state: 'loading' });
    try {
      const res = await fetch('/api/parcels-in-area', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ polygon: asked }),
      });
      const j = await res.json();
      if (polygonRef.current !== asked) return;
      setParcels(res.ok ? { state: 'done', ...j } : { state: 'error', message: j.error || `조회 실패 (${res.status})` });
    } catch {
      if (polygonRef.current === asked) setParcels({ state: 'error', message: '필지 조회 실패' });
    }
  };

  if (!polygon || areaSqm <= 0) return null;

  const handleCopy = () => {
    const text = `[GeoBrief 3D 다각형 구역 실측 측정서]
- 총 실측 면적: ${areaSqm.toLocaleString()} ㎡ (약 ${areaPyeong.toLocaleString()} 평)
- 외곽 둘레: ${perimeterM.toLocaleString()} m
- 구역 내 건물 수: ${buildingCount} 동
- 지형 평균 표고: ${meanElevation === null ? '-' : `EL. ${meanElevation} m`}
- 지형 평균 경사도: ${averageSlopeDeg === null ? '-' : `${averageSlopeDeg}°`}
- 토공량: ${cutFillM3 ? `절토 ${cutFillM3.cut.toLocaleString()} ㎥ / 성토 ${cutFillM3.fill.toLocaleString()} ㎥ (순토공량: ${cutFillM3.net >= 0 ? '+' : ''}${cutFillM3.net.toLocaleString()} ㎥)` : '미산출'}${parcels.state === 'done' ? `\n- 구역 내 필지: ${parcels.parcelCount}필지, 개별공시지가 합계 ${parcels.landValueWon.toLocaleString()}원 (면적가중 평균 ${parcels.avgPricePerSqm.toLocaleString()}원/㎡)` : ''}`;
    navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div
      id="polygon-measurement-card"
      className="absolute top-20 left-4 md:left-72 z-30 w-80 md:w-88 bg-[#091410]/95 backdrop-blur-xl border border-emerald-400/80 rounded-2xl shadow-2xl overflow-hidden ring-2 ring-emerald-500/30 text-xs text-slate-200 select-none animate-in fade-in zoom-in-95 duration-150"
    >
      {/* 헤더 */}
      <div className="bg-gradient-to-r from-[#0d261b] via-[#113324] to-[#0d261b] p-3 border-b border-[#234232] flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="p-1 rounded-lg bg-emerald-950 border border-emerald-600/70 text-emerald-400">
            <Ruler className="w-4 h-4" />
          </span>
          <div>
            <h4 className="font-extrabold text-white text-xs tracking-tight">
              다각형 부지 정밀 측정 HUD
            </h4>
            <span className="text-[10px] text-emerald-400 font-mono">
              Turf.js 2D/3D 공간연산
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800/80 transition-colors"
          title="측정 HUD 닫기"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* 실시간 정량 메트릭 그리드 */}
      <div className="p-3 space-y-2.5">
        {/* 총면적 & 평수 카드 */}
        <div className="grid grid-cols-2 gap-2 text-center bg-[#0d1c14] p-2.5 rounded-xl border border-[#1b3425]">
          <div>
            <span className="text-[10px] text-slate-400 block font-medium">총 실측 면적</span>
            <span className="font-mono font-black text-sm text-emerald-300">
              {areaSqm.toLocaleString()} <span className="text-xs font-normal">㎡</span>
            </span>
          </div>
          <div>
            <span className="text-[10px] text-slate-400 block font-medium">평수 환산</span>
            <span className="font-mono font-black text-sm text-amber-300">
              {areaPyeong.toLocaleString()} <span className="text-xs font-normal">평</span>
            </span>
          </div>
        </div>

        {/* 둘레, 건물 수, 표고, 경사도 4대 그리드 */}
        <div className="grid grid-cols-2 gap-2 text-[10.5px] bg-[#0c1611] p-2 rounded-xl border border-[#1a2e21]">
          <div className="flex items-center justify-between p-1 bg-[#122218] rounded-lg">
            <span className="text-slate-400">외곽 둘레</span>
            <span className="font-mono font-bold text-slate-200">{perimeterM.toLocaleString()} m</span>
          </div>
          <div className="flex items-center justify-between p-1 bg-[#122218] rounded-lg">
            <span className="text-slate-400 flex items-center gap-1">
              <Building className="w-3 h-3 text-cyan-400" />
              구역 내 건물
            </span>
            <span className="font-mono font-bold text-cyan-300" title="지도에 불러온 건물 기준이며, 건물을 더 불러오면 다시 셉니다">{buildingCount} 동</span>
          </div>
          <div className="flex items-center justify-between p-1 bg-[#122218] rounded-lg">
            <span className="text-slate-400 flex items-center gap-1">
              <Mountain className="w-3 h-3 text-amber-400" />
              평균 표고
            </span>
            <span className="font-mono font-bold text-slate-200">{meanElevation === null ? '-' : `EL. ${meanElevation} m`}</span>
          </div>
          <div className="flex items-center justify-between p-1 bg-[#122218] rounded-lg">
            <span className="text-slate-400 flex items-center gap-1">
              <TrendingUp className="w-3 h-3 text-emerald-400" />
              평균 경사도
            </span>
            <span className="font-mono font-bold text-emerald-300">{averageSlopeDeg === null ? '-' : `${averageSlopeDeg}°`}</span>
          </div>
        </div>

        {/* 추정 토공량 (절토/성토) 요약 */}
        <div className="bg-[#0c1611] p-2 rounded-xl border border-[#1a2e21] text-[10.5px]">
          <div className="flex items-center justify-between text-[10px] font-bold text-slate-300 mb-1">
            <span className="flex items-center gap-1 text-emerald-400">
              <Boxes className="w-3 h-3 text-emerald-400" />
              추정 토공량 (Cut & Fill)
            </span>
            {cutFillM3 && meanElevation !== null && <span className="font-mono text-slate-400">평균 표고 EL.{meanElevation}m</span>}
          </div>
          {!cutFillM3 ? (
            <p className="text-[10px] text-slate-400">아래 &apos;3D 토공량 정밀 분석&apos;을 누르면 DEM 격자로 계산합니다.</p>
          ) : (
          <div className="grid grid-cols-3 gap-1 text-center font-mono">
            <div className="bg-[#142319] p-1 rounded">
              <span className="text-[9px] text-amber-400 block">절토(Cut)</span>
              <span className="font-bold text-amber-300 text-[11px]">{cutFillM3.cut.toLocaleString()} ㎥</span>
            </div>
            <div className="bg-[#142319] p-1 rounded">
              <span className="text-[9px] text-blue-400 block">성토(Fill)</span>
              <span className="font-bold text-blue-300 text-[11px]">{cutFillM3.fill.toLocaleString()} ㎥</span>
            </div>
            <div className="bg-[#142319] p-1 rounded">
              <span className="text-[9px] text-emerald-400 block">순토공</span>
              <span className="font-bold text-emerald-300 text-[11px]">
                {cutFillM3.net >= 0 ? '+' : ''}{cutFillM3.net.toLocaleString()} ㎥
              </span>
            </div>
          </div>
          )}
        </div>

        {/* 구역 내 필지·공시지가 (V-World 연속지적도 실데이터) */}
        <div className="bg-[#0c1611] p-2 rounded-xl border border-[#1a2e21] text-[10.5px]">
          <div className="flex items-center justify-between text-[10px] font-bold mb-1">
            <span className="flex items-center gap-1 text-emerald-400">
              <Landmark className="w-3 h-3" />
              구역 내 필지·개별공시지가
            </span>
            {parcels.state !== 'loading' && (
              <button type="button" onClick={loadParcels} className="px-1.5 py-0.5 rounded bg-[#17271e] border border-[#2d4b38] text-slate-200 hover:bg-[#203629]">
                {parcels.state === 'done' ? '다시 조회' : '조회'}
              </button>
            )}
          </div>
          {parcels.state === 'idle' && <p className="text-[10px] text-slate-400">조회를 누르면 구역과 겹치는 필지의 실제 공시지가×겹친 면적을 합산합니다.</p>}
          {parcels.state === 'loading' && <p className="text-[10px] text-slate-400">V-World 연속지적도 조회 중…</p>}
          {parcels.state === 'error' && <p className="text-[10px] text-rose-300">{parcels.message}</p>}
          {parcels.state === 'done' && (
            <div className="space-y-1 font-mono">
              <div className="flex justify-between"><span className="text-slate-400 font-sans">필지 수</span><span>{parcels.parcelCount.toLocaleString()}필지{parcels.truncated ? ' (일부)' : ''}</span></div>
              <div className="flex justify-between"><span className="text-slate-400 font-sans">공시지가 합계</span><span className="text-amber-300 font-bold">{Math.round(parcels.landValueWon / 1e6).toLocaleString()}백만원</span></div>
              <div className="flex justify-between"><span className="text-slate-400 font-sans">면적가중 평균</span><span>{parcels.avgPricePerSqm.toLocaleString()}원/㎡</span></div>
              <div className="text-[9.5px] text-slate-400 font-sans">
                지목: {Object.entries(parcels.jimokSqm).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${k} ${Math.round((v / Math.max(1, parcels.overlapSqm)) * 100)}%`).join(' · ')}
              </div>
            </div>
          )}
        </div>

        {/* 액션 버튼 그룹 */}
        <div className="flex items-center gap-1.5 pt-0.5">
          {onOpenCutFillModal && (
            <button
              type="button"
              onClick={onOpenCutFillModal}
              className="flex-1 py-1.5 px-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-[11px] flex items-center justify-center gap-1 transition-all shadow-md shadow-emerald-950/60"
            >
              <Boxes className="w-3.5 h-3.5" />
              <span>3D 토공량 정밀 분석</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopy}
            className="py-1.5 px-2.5 rounded-xl bg-[#17271e] hover:bg-[#203629] border border-[#2d4b38] text-slate-200 text-[11px] font-semibold flex items-center gap-1 transition-colors"
            title="측정 결과 클립보드에 복사"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-slate-300" />}
            <span>{copied ? '복사됨' : '복사'}</span>
          </button>
        </div>
      </div>
    </div>
  );
};
