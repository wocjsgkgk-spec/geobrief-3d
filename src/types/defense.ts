import type { ZoneFinding, ZoningLimit } from '@/utils/landUseZones';

// 군사시설보호구역·비행안전구역 판정: 토지이용계획에 등록된 지정만 근거로 삼는다
export type DefenseZoneClassification = 'controlled' | 'restricted' | 'flight_safety' | 'general' | 'unknown';

export interface DefenseAnalysisResult {
  classification: DefenseZoneClassification;
  zoneName: string;
  statute: string;
  jurisdiction: string;
  feasibilityText: string;
  feasibilityDescription: string;
  badgeVariant: 'rose' | 'amber' | 'emerald' | 'blue';
  hasFlightSafetyZone: boolean;
  /** 3D 제한고도면을 그릴 때 쓰는 가정 높이(m). 법정 고도가 아니다 */
  assumedCeilingM: number;
  officialOpinionDraft: string;
  keyCheckpoints: { label: string; value: string; status: 'pass' | 'warn' | 'block' }[];
  /** 군 관련 외 행위제한까지 포함한 지정 목록 */
  findings: ZoneFinding[];
  /** 조회한 필지에서 가장 넓은 용도지역(조회 전·실패는 null) */
  zoning: ZoningLimit | null;
}
