'use client';

import React, { useEffect, useRef, useState } from 'react';
import { MapPin, Scale, X } from 'lucide-react';
import { useShallow } from 'zustand/react/shallow';
import { useMapStore } from '@/store/useMapStore';
import { GANGWON_18_MILITARY_SITES, type Gangwon18MilitarySite } from '@/constants/gangwon18MilitarySites';
import { analyzeAccessibility } from '@/utils/infrastructureAnalysis';
import { classifyLandUse, isFlightZone, isMilitaryZone } from '@/utils/landUseZones';

type Loaded = any | 'error' | undefined;

/** 토지이용계획의 '상대·절대보호구역'은 학교 주변 구역인데 군사 구역으로 오해하기 쉽다 */
const zoneLabel = (name: string) => name.replace(/^(절대|상대)보호구역/, '$&(학교)');
const eok = (won: number) => `${Math.round(won / 1e8).toLocaleString()}억원`;

/** 비교 항목. 자료가 없으면 null을 돌려주고 화면은 '자료 없음'으로 적는다(값을 지어내지 않는다). */
const ROWS: { label: string; note?: string; get: (site: Gangwon18MilitarySite, d: any) => string[] | null }[] = [
  { label: '용도지역', note: '부지 안 면적 비율', get: (_, d) => (d.zoning?.fetched ? (d.zoning.shares ?? [{ name: d.zoning.zoneName, pct: 100 }]).slice(0, 3).map((z: any) => `${z.name} ${z.pct}%`) : null) },
  { label: '평균 공시지가', note: '필지 면적가중', get: (_, d) => (d.sourceMeta?.isRealtimeVworld ? [`${d.landPrice.pricePerSqm.toLocaleString()}원/㎡`, `${d.landPrice.standardYear}년 기준`] : null) },
  { label: '공시지가 합계', get: (_, d) => (d.siteParcelSummary?.landValueWon ? [eok(d.siteParcelSummary.landValueWon), `${d.siteParcelSummary.parcelCount.toLocaleString()}필지`] : null) },
  {
    label: '군사 관련 지정',
    note: '넓은 필지 최대 12곳',
    get: (_, d) => {
      if (!d.landUse) return null;
      const hit = classifyLandUse(d.landUse).filter((f) => isMilitaryZone(f.name) || isFlightZone(f.name));
      return hit.length ? hit.map((f) => `${zoneLabel(f.name)} ${f.parcels}/${d.landUse.checked}필지`) : ['지정 없음'];
    },
  },
  {
    label: '그 밖의 제한',
    note: '제약이 큰 순',
    get: (_, d) => {
      if (!d.landUse) return null;
      const hit = classifyLandUse(d.landUse).filter((f) => !isMilitaryZone(f.name) && !isFlightZone(f.name) && f.stance !== 'positive');
      return hit.length ? [...hit.slice(0, 4).map((f) => `${zoneLabel(f.name)} ${f.parcels}/${d.landUse.checked}필지`), ...(hit.length > 4 ? [`외 ${hit.length - 4}건`] : [])] : ['주요 제한 없음'];
    },
  },
];

const accessText = (site: Gangwon18MilitarySite, category: string) => {
  const row = analyzeAccessibility(site.center)?.rows.find((r) => r.category === category);
  return row ? `${row.facilityName} ${row.distanceKm}km` : '자료 없음';
};

export const SpatialCompareMatrixModal: React.FC = () => {
  const { isOpen, setOpen, selectIdleSite, selectedIdleSiteId } = useMapStore(
    useShallow((s) => ({ isOpen: s.isCompareMatrixOpen, setOpen: s.setCompareMatrixOpen, selectIdleSite: s.selectIdleSite, selectedIdleSiteId: s.selectedIdleSiteId }))
  );
  const [ids, setIds] = useState<string[]>([]);
  const [data, setData] = useState<Record<string, Loaded>>({});
  const requested = useRef(new Set<string>());

  // 열 때 지금 보는 부지를 첫 칸에 둔다
  useEffect(() => {
    if (!isOpen) return;
    setIds((prev) => [...new Set([selectedIdleSiteId, ...prev, 'wj-1st-logistics', 'cc-camp-page', 'cw-6th-div-site', 'wj-camp-long'])].filter((id) => GANGWON_18_MILITARY_SITES.some((s) => s.id === id)).slice(0, 3) as string[]);
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, selectedIdleSiteId, setOpen]);

  useEffect(() => {
    if (!isOpen) return;
    for (const id of ids) {
      const site = GANGWON_18_MILITARY_SITES.find((s) => s.id === id);
      if (!site || requested.current.has(id)) continue;
      requested.current.add(id);
      fetch(`/api/land-valuation?lng=${site.center[0]}&lat=${site.center[1]}&siteId=${id}`)
        .then((r) => r.json())
        .then((d) => {
          if (!d.success) throw new Error('land-valuation');
          setData((prev) => ({ ...prev, [id]: d }));
        })
        .catch(() => {
          requested.current.delete(id); // 다시 고르면 재시도한다
          setData((prev) => ({ ...prev, [id]: 'error' }));
        });
    }
  }, [isOpen, ids]);

  if (!isOpen) return null;
  const sites = ids.map((id) => GANGWON_18_MILITARY_SITES.find((s) => s.id === id)!);
  const asOf = ids.map((id) => data[id]?.landUse?.asOf).find(Boolean);

  const cell = (site: Gangwon18MilitarySite, get: (typeof ROWS)[number]['get']) => {
    const d = data[site.id];
    if (d === undefined) return <span className="block h-4 w-3/4 rounded bg-[#1b2b20] animate-pulse" aria-label="조회 중" />;
    const lines = d === 'error' ? null : get(site, d);
    if (!lines) return <span className="text-slate-400">{d === 'error' ? '조회하지 못함' : '자료 없음'}</span>;
    return lines.map((l, i) => <span key={l} className={`block ${i ? 'text-slate-300' : 'font-semibold text-white'}`}>{l}</span>);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-6 bg-black/75" onClick={() => setOpen(false)}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="compare-title"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-5xl max-h-[90vh] flex flex-col bg-[#0e1511] border border-[#2b3a2e] rounded-xl shadow-2xl overflow-hidden text-xs text-slate-200"
      >
        <div className="flex items-start justify-between gap-4 px-5 py-4 border-b border-[#242f27]">
          <div>
            <h2 id="compare-title" className="text-base font-bold text-white flex items-center gap-2"><Scale className="w-4 h-4 text-emerald-400" />유휴부지 비교</h2>
            <p className="mt-1 text-slate-400">공시지가·용도지역·토지이용계획을 실시간으로 조회해 나란히 보여 줍니다. 점수나 순위는 매기지 않습니다.</p>
          </div>
          <button type="button" autoFocus onClick={() => setOpen(false)} aria-label="비교 창 닫기" className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800"><X className="w-4 h-4" /></button>
        </div>

        <div className="overflow-auto">
          <table className="w-full min-w-[720px] border-collapse table-fixed">
            <colgroup><col className="w-36" />{ids.map((id) => <col key={id} />)}</colgroup>
            <thead className="sticky top-0 bg-[#111913]">
              <tr>
                <th className="px-5 py-3 text-left font-semibold text-slate-400">비교 부지</th>
                {ids.map((id, i) => (
                  <th key={id} className="px-3 py-3 text-left font-normal">
                    <select
                      value={id}
                      aria-label={`비교 부지 ${i + 1}`}
                      onChange={(e) => setIds((prev) => prev.map((p, j) => (j === i ? e.target.value : p)))}
                      className="w-full rounded-lg bg-[#18221b] border border-[#2b3a2e] px-2 py-2 text-xs font-semibold text-white"
                    >
                      {GANGWON_18_MILITARY_SITES.map((s) => <option key={s.id} value={s.id} disabled={s.id !== id && ids.includes(s.id)}>{s.regionName} · {s.shortName}</option>)}
                    </select>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="[&_td]:px-3 [&_td]:py-3 [&_td]:align-top [&_th]:px-5 [&_th]:py-3 [&_th]:align-top [&_th]:text-left [&_th]:font-semibold [&_th]:text-slate-300 [&_tr]:border-t [&_tr]:border-[#1e2a22] leading-relaxed">
              <tr><th scope="row">등록 면적<span className="block font-normal text-slate-400">경계는 근사값</span></th>{sites.map((s) => <td key={s.id}><span className="block font-semibold text-white">{s.areaSqm.toLocaleString()}㎡</span><span className="text-slate-300">{s.areaPyeong.toLocaleString()}평</span></td>)}</tr>
              {ROWS.map((row) => (
                <tr key={row.label}><th scope="row">{row.label}{row.note && <span className="block font-normal text-slate-400">{row.note}</span>}</th>{sites.map((s) => <td key={s.id}>{cell(s, row.get)}</td>)}</tr>
              ))}
              <tr><th scope="row">가까운 IC·철도역<span className="block font-normal text-slate-400">직선거리</span></th>{sites.map((s) => <td key={s.id}><span className="block">{accessText(s, 'expressway_ic')}</span><span className="block">{accessText(s, 'railway_ktx')}</span></td>)}</tr>
              <tr><th scope="row"><span className="sr-only">이동</span></th>{sites.map((s) => (
                <td key={s.id}><button type="button" onClick={() => { setOpen(false); selectIdleSite(s.id); }} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-emerald-600/70 text-emerald-300 font-semibold hover:bg-emerald-600 hover:text-white"><MapPin className="w-3.5 h-3.5" />지도에서 보기</button></td>
              ))}</tr>
            </tbody>
          </table>
        </div>
        <p className="px-5 py-3 border-t border-[#242f27] text-slate-400">자료: V-World 개별공시지가·토지이용계획{asOf ? `(${asOf} 갱신)` : ''}. 최종 확인은 토지이용계획확인서로 하세요.</p>
      </div>
    </div>
  );
};
