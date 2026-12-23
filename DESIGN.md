# GeoBrief 3D — V-World Geospatial Design System (`DESIGN.md`)

> Aligned with `google-labs-code/stitch-skills` (`stitch-design` / `stitch-build`).

## 1. Visual Identity & Atmosphere
- **Theme**: Tactical Dark-Slate & Emerald HUD over High-Contrast V-World Photorealistic 3D Satellite Terrain.
- **Primary Canvas**: Full-bleed MapLibre GL + Three.js r186 WebGL2 (`ACESFilmicToneMapping`), 60fps locked.
- **3D Realism Standard**: V-World `.b3dm` LOD3/4 photogrammetry for Big-4 Gangwon cities (Wonju, Chuncheon, Gangneung, Sokcho) seamlessly fused with 22-slot PBR procedural buildings, 1-draw-call directional ground shadows, and Preetham atmospheric sky scattering across all 18 Gangwon regions.

## 2. Color Tokens
| Token | Hex | Usage |
|---|---|---|
| `--bg-hud-surface` | `#0e1511` / `#111913` | Control panel & floating drawer surfaces (`backdrop-blur-md`) |
| `--border-hud-subtle` | `#242f27` | Crisp 1px panel dividers |
| `--accent-primary` | `#10b981` (Emerald 500) | Active layers, building selection highlight, primary CTAs |
| `--accent-solar` | `#f59e0b` (Amber 500) | Solar trajectory, cadastral overlays, conditional badges |
| `--accent-info` | `#06b6d4` (Cyan 500) | Spatial metrics, UAV/telemetry indicators |
| `--text-primary` | `#f1f5f9` (Slate 100) | Primary headings and metric values |
| `--text-muted` | `#94a3b8` (Slate 400) | Secondary labels, coordinates, and metadata |

## 3. Typography & Layout Rules
- **Sans**: Korean-friendly system UI stack (`Pretendard`, `Inter`, `Noto Sans KR`).
- **Monospace**: `tabular-nums` monospace for coordinates (`lng, lat`), elevations (`m`), floor counts, and FPS telemetry.
- **Progressive Disclosure**: Heavy secondary tools (e.g. `3D 일조권 & 그림자 침해 시뮬레이터`, `3D 옥상 일조권 카드`) stay collapsed by default (`aria-expanded="false"`) so the 3D map canvas remains unobstructed.

## 4. 3D/2D Layer Hierarchy
1. **Basemap**: V-World Satellite (`xdworld.vworld.kr`, maxzoom 19) + Hybrid labels + Terrarium 3D DEM.
2. **Ground Overlays**: 60fps planar ground shadows (`groundShadowMesh`), zoning/cadastral lines, 3D water level.
3. **3D Structures**: V-World `.b3dm` LOD3/4 tiles (`zoom >= 14.4`) + `RealisticKoreanCityLayer` PBR buildings (`slopeEmbedM` foundation grounding, watertight oriented gable/flat roofs).
4. **HUD & Drawers**: Header search (`GangwonUnifiedSearch`), collapsible `ControlPanel`, and `VWorldSpatialInspectorDrawer`.

## 화면 원칙 (2026-12 정리)

- 글자는 11px 이상, 보조 글자색은 `slate-400` 이상 밝기. 이모지 대신 lucide 아이콘.
- 지도가 먼저 보이게: 부지 측정·교통 접근성·지형 단면은 닫아 두고 하단 '부지 도구' 줄에서 연다. 선택한 부지만 카드로, 나머지는 이름표로 표시.
- 지도 위 요소에 `backdrop-blur`, 반복 깜빡임, 장식 그라데이션을 새로 쓰지 않는다(지도 이동이 느려진다).
- 키보드 초점 테두리와 `prefers-reduced-motion`은 `globals.css`에서 전역 처리한다.
- 근거 자료가 없는 점수·등급·경제효과는 표시하지 않는다. 가정값에는 '가정'을 붙인다.
