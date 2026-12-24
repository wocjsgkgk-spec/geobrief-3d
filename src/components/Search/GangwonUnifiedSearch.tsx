'use client';

import React, { useState, useEffect, useRef } from 'react';
import { Search, MapPin, Loader2, X, Building, Shield, Compass, ChevronRight, Brain, Sparkles } from 'lucide-react';
import { useMapStore } from '@/store/useMapStore';
import { UnifiedSearchResult } from '@/app/api/gangwon-search/route';
import { useShallow } from 'zustand/react/shallow';

interface GangwonUnifiedSearchProps {
  onSelectLocation?: (result: UnifiedSearchResult) => void;
  className?: string;
}

export const GangwonUnifiedSearch: React.FC<GangwonUnifiedSearchProps> = ({
  onSelectLocation,
  className = '',
}) => {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<UnifiedSearchResult[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [expanded, setExpanded] = useState(false); // 누르면 넓게 펼친다(휴대폰은 화면 폭)
  const [failed, setFailed] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState<number>(-1);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const { flyToLocation, selectRegion, selectIdleSite, updateMetadata, selectedRegionId } = useMapStore(
    useShallow((s) => ({ flyToLocation: s.flyToLocation, selectRegion: s.selectRegion, selectIdleSite: s.selectIdleSite, updateMetadata: s.updateMetadata, selectedRegionId: s.selectedRegionId }))
  );

  // 바깥 클릭 시 드롭다운 닫기
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (wrapperRef.current && !wrapperRef.current.contains(e.target as Node)) {
        setIsOpen(false);
        setExpanded(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // 250ms 디바운스 검색
  useEffect(() => {
    if (!query.trim() || query.trim().length < 1) {
      setResults([]);
      setIsLoading(false);
      setSelectedIndex(-1);
      return;
    }

    let alive = true; // 늦게 온 이전 검색어의 응답이 새 결과를 덮지 않게
    const timer = setTimeout(async () => {
      setIsLoading(true);
      setFailed(false);
      try {
        const regionQuery = encodeURIComponent(selectedRegionId || 'wonju');
        const res = await fetch(`/api/gangwon-search?q=${encodeURIComponent(query.trim())}&regionId=${regionQuery}`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!alive) return;
        setResults(data.results ?? []);
        setIsOpen(true);
        setSelectedIndex(-1);
      } catch (err) {
        console.warn('[GangwonUnifiedSearch] Search fetch failed:', err);
        if (!alive) return;
        setResults([]);
        setFailed(true);
        setIsOpen(true);
      } finally {
        if (alive) setIsLoading(false);
      }
    }, 250);

    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [query, selectedRegionId]);

  const handleSelect = (item: UnifiedSearchResult) => {
    const [lng, lat] = item.coords;

    if (!isNaN(lat) && !isNaN(lng)) {
      // 1. 행정구역 및 군 유휴부지 선택 동기화
      if (item.regionId) {
        selectRegion(item.regionId);
      }
      if (item.siteId) {
        selectIdleSite(item.siteId);
      }

      // 2. 카메라 이동. 시·군 선택이 화면을 시·군 중심으로 옮기므로 그 뒤에 부른다(부지는 selectIdleSite가 맞는 배율로 이동)
      if (!item.siteId) {
        flyToLocation({
          longitude: lng,
          latitude: lat,
          zoom: item.category === 'region' ? 14 : 17,
          pitch: item.category === 'region' ? 52 : 55,
          bearing: 20,
        });
      }

      // 3. 브리핑 부제 업데이트
      const shortTitle = item.title.split('(')[0].trim();
      updateMetadata({
        subtitle: `${shortTitle} 일원 공간 분석`,
      });

      // 4. 부모 콜백 (필지 하이라이트 및 4대 리포트 트리거)
      if (onSelectLocation) {
        onSelectLocation(item);
      } else {
        // 전역 커스텀 이벤트 발송 (MapViewer에서 자동 수신)
        window.dispatchEvent(
          new CustomEvent('gangwon-search-select', {
            detail: item,
          })
        );
      }

      setQuery(item.title);
      setIsOpen(false);
      setExpanded(false);
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!isOpen || results.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev < results.length - 1 ? prev + 1 : 0));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev > 0 ? prev - 1 : results.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (selectedIndex >= 0 && selectedIndex < results.length) {
        handleSelect(results[selectedIndex]);
      } else if (results.length > 0) {
        handleSelect(results[0]);
      }
    } else if (e.key === 'Escape') {
      setIsOpen(false);
    }
  };

  const handleClear = () => {
    setQuery('');
    setResults([]);
    setIsOpen(false);
    setSelectedIndex(-1);
    if (inputRef.current) inputRef.current.focus();
  };

  // 카테고리별 뱃지 아이콘 및 스타일
  const renderCategoryIcon = (category: string, source?: string) => {
    if (source === 'semantic_ontology') {
      return <Brain className="w-3.5 h-3.5 text-emerald-400 animate-pulse" />;
    }
    switch (category) {
      case 'military_site':
        return <Shield className="w-3.5 h-3.5 text-amber-400" />;
      case 'region':
        return <Compass className="w-3.5 h-3.5 text-emerald-400" />;
      case 'parcel':
        return <Building className="w-3.5 h-3.5 text-cyan-400" />;
      default:
        return <MapPin className="w-3.5 h-3.5 text-blue-400" />;
    }
  };

  return (
    <div ref={wrapperRef} className={`relative select-none ${expanded ? 'max-md:fixed max-md:inset-x-2 max-md:top-2 z-50 md:w-64' : ''} ${className}`}>
      {/* Search Input Box */}
      <div className="relative flex items-center">
        <div className="absolute left-2.5 text-emerald-400 pointer-events-none flex items-center justify-center">
          {isLoading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin text-emerald-400" />
          ) : (
            <Search className="w-3.5 h-3.5 text-emerald-400" />
          )}
        </div>
        <input
          ref={inputRef}
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onFocus={() => {
            setExpanded(true);
            if (results.length > 0) setIsOpen(true);
          }}
          onKeyDown={handleKeyDown}
          placeholder="주소·지번 또는 '원주 제한보호구역 3만평 산업적지' 자연어 검색..."
          className="w-full bg-[#111913] border border-[#2b3e30] focus:border-emerald-400 rounded-lg pl-8 pr-7 py-1.5 text-xs text-slate-100 placeholder-slate-400 focus:outline-none transition-all shadow-inner focus:ring-1 focus:ring-emerald-500/50"
        />
        {query && (
          <button
            onClick={handleClear}
            className="absolute right-2 text-slate-400 hover:text-slate-100 p-0.5 rounded transition-colors"
            title="검색어 지우기"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        )}
      </div>

      {isOpen && !isLoading && query.trim() && results.length === 0 && (
        <div role="status" className="absolute top-10 left-0 w-full min-w-[200px] px-3 py-2 bg-[#0c1410] border border-[#2a4030] rounded-xl shadow-2xl z-50 text-xs text-slate-300">
          {failed ? '검색하지 못했습니다. 잠시 뒤 다시 시도해 주세요.' : '검색 결과가 없습니다.'}
        </div>
      )}

      {/* Auto-Complete Dropdown */}
      {isOpen && results.length > 0 && (
        <div className="absolute top-10 left-0 w-full sm:w-[420px] bg-[#0c1410]/95 backdrop-blur-xl border border-[#2a4030] rounded-xl shadow-2xl z-50 overflow-hidden divide-y divide-[#1c2c21] animate-in fade-in zoom-in-95 duration-100 max-h-[70vh] overflow-y-auto">
          <div className="px-3 py-1.5 bg-[#121f17] text-[11px] font-bold text-slate-400 flex items-center justify-between">
            <span className="text-emerald-300 flex items-center gap-1.5">
              <Sparkles className="w-3 h-3 text-emerald-400" />
              강원 18개 시·군 통합 & 시맨틱 검색 ({results.length})
            </span>
            <span className="text-slate-400 font-mono text-[11px]">클릭하면 해당 위치로 이동</span>
          </div>

          <div className="py-1">
            {results.map((item, index) => {
              const isSelected = selectedIndex === index;
              const isSemantic = item.source === 'semantic_ontology';
              return (
                <button
                  key={item.id}
                  onClick={() => handleSelect(item)}
                  className={`w-full px-3 py-2 text-left flex items-start justify-between gap-2 transition-colors ${
                    isSelected
                      ? 'bg-emerald-950/80 text-emerald-200 border-l-2 border-emerald-400'
                      : isSemantic
                      ? 'bg-[#102419]/70 hover:bg-[#153022] text-slate-100'
                      : 'hover:bg-[#16241a] text-slate-200'
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0">
                    <div className="mt-0.5 flex-shrink-0">{renderCategoryIcon(item.category, item.source)}</div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="font-bold text-xs text-white truncate">{item.title}</span>
                        {item.badge && (
                          <span className={`text-[11px] px-1.5 py-0.2 rounded font-mono font-medium border ${
                            isSemantic
                              ? 'bg-emerald-900/60 text-emerald-200 border-emerald-600/70'
                              : 'bg-[#1a2d21] text-emerald-300 border-[#2d4d38]'
                          }`}>
                            {item.badge}
                          </span>
                        )}
                      </div>
                      {item.address && (
                        <p className="text-[11px] text-slate-400 truncate mt-0.5">{item.address}</p>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 flex-shrink-0 text-slate-400 mt-1">
                    <span className="text-[11px] font-mono">{item.categoryLabel}</span>
                    <ChevronRight className="w-3 h-3 text-slate-400" />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
