import * as turf from '@turf/turf';

/** public/data/gangwon-facilities.json: { asOf, items: [종류, 이름, 경도, 위도][] } (OpenStreetMap, ODbL) */
export type FacilityKind = 'school' | 'university' | 'hospital' | 'office' | 'bus' | 'market' | 'library' | 'park';
export interface FacilityData { asOf: string; items: [FacilityKind, string, number, number][] }

export const FACILITY_LABEL: Record<FacilityKind, string> = {
  school: '학교', university: '대학', hospital: '병원', office: '행정기관', bus: '버스터미널', market: '마트·시장', library: '도서관', park: '공원',
};

export interface Surrounding { kind: FacilityKind; label: string; name: string; km: number; within1km: number }

export function analyzeSurroundings(center: [number, number], data: FacilityData): Surrounding[] {
  const best = new Map<FacilityKind, Surrounding>();
  for (const [kind, name, lng, lat] of data.items) {
    const km = turf.distance(center, [lng, lat]);
    const cur = best.get(kind);
    const near = km <= 1 ? 1 : 0;
    if (!cur) best.set(kind, { kind, label: FACILITY_LABEL[kind], name, km, within1km: near });
    else {
      cur.within1km += near;
      if (km < cur.km) { cur.km = km; cur.name = name; }
    }
  }
  return (Object.keys(FACILITY_LABEL) as FacilityKind[]).flatMap((k) => {
    const s = best.get(k);
    return s ? [{ ...s, km: Math.round(s.km * 10) / 10 }] : [];
  });
}
