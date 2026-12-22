# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## 프로젝트 개요

GeoBrief 3D — 강원특별자치도 18개 시·군 대상 3D 지형·건축물 공간 브리핑 플랫폼(군 유휴부지·인프라 분석, 16:9 슬라이드/4K PNG/PPTX 내보내기). Next.js 16 App Router + React 19 + MapLibre GL v5 + Three.js r186 + deck.gl/loaders.gl, 상태는 Zustand. 제품 요구사항은 `PRD.md`, UI 디자인 토큰·레이어 위계는 `DESIGN.md`, 배포/Supabase 설정은 `DEPLOYMENT.md` 참고.

## 명령어

```bash
npm run dev              # 개발 서버 (기본 3000)
npm run build            # 프로덕션 빌드 — 별도 테스트 러너가 없으므로 이것이 주된 검증 수단
npx tsc --noEmit         # 타입 체크만 빠르게
npx next start -H 0.0.0.0 -p 8080   # 로컬 프로덕션 실행
npm run convert-vworld   # scripts/ingest-vworld-data.mjs → public/data/vworld/converted/
npm run convert-cadastral
```

- 단위 테스트는 없습니다. `scripts/verify-*.mjs` / `capture-*.mjs`는 headless Chrome(`/usr/bin/google-chrome`, SwiftShader WebGL)을 CDP WebSocket으로 직접 구동해 실행 중인 앱을 스크린샷·콘솔 검사하는 일회성 검증 스크립트입니다. 대부분 `http://localhost:3110`(일부는 3000)을 가정하므로 먼저 해당 포트로 서버를 띄운 뒤 `node scripts/<name>.mjs`로 실행합니다. 일부 스크립트는 산출물 경로가 다른 머신 경로로 하드코딩되어 있으니 실행 전 확인하세요.
- ESLint는 쓰지 않습니다(설정 없음). `dev`·`build`는 `next.config.ts`의 `webpack` 설정(`node:` 치환 등) 때문에 `--webpack`으로 실행합니다.
- `reactStrictMode: false`는 의도적입니다(MapLibre 인스턴스 이중 마운트 충돌 방지).

## 구조상 주의점

- **실제 소스는 `src/` 아래뿐입니다.** `@/*` 경로 별칭은 `./src/*`로 매핑됩니다.
- 진입점 `src/app/page.tsx`는 `Header`, `ControlPanel`, `MapViewer`를 `dynamic(..., { ssr: false })`로 불러옵니다(WebGL 클라이언트 전용).
- **`src/components/Map/MapViewer.tsx`(~9.2k줄)** 가 사실상 앱의 중심입니다. MapLibre 맵 생성, 베이스맵/DEM 설정, 모든 커스텀 3D 레이어 등록, 분석·내보내기·시네마틱 기능이 여기서 연결됩니다. **`src/store/useMapStore.ts`(~2.7k줄)** 가 전역 상태(지역 선택, 레이어 토글, `renderMode3D` 등)를 갖고, **`src/components/Panel/ControlPanel.tsx`** 가 대부분의 UI 토글을 담당합니다. 큰 파일이므로 grep으로 위치를 찾은 뒤 부분적으로 읽으세요.
- **3D 건물 렌더러가 여러 개 공존**합니다(MapLibre fill-extrusion 계열, `RealisticKoreanCityLayer`, `LOD2BuildingEngine`, `ThreeboxBuildingLayer`, `VWorld3DTileLayer`, deck.gl `Deck3DTilesOverlay`, `src/lib/vendor/*` 엔진들). 중복 렌더링/Z-fighting을 막기 위해 `src/utils/master3DRendererManager.ts`의 `syncMaster3DRenderer`가 `renderMode3D`(`'facade' | 'native' | 'tiles3d'`)에 따라 단 하나의 엔진만 켜고 나머지와 `ALL_FILL_EXTRUSION_LAYER_IDS`를 숨깁니다. 새 건물 레이어를 추가하면 여기에 등록해야 합니다. 비건물 폴리곤 제외·소형 필지 높이 클램핑 같은 전역 필터도 이 파일에 있습니다.
- **V-World 실사 건물은 `src/components/Map/PhotorealTilesLayer.ts`** 가 그립니다. LOD·컬링·캐시는 벤더링한 NASA-AMMOS `3d-tiles-renderer`(`src/lib/vendor/3d-tiles-renderer/`, Apache-2.0, `VENDOR.md` 참고)가 담당합니다. V-World LoD4(`TG9ENA`) 실사 모델은 강원에서 원주·춘천·강릉·속초(+교량)에만 있고, `TG9EMURJRkY`(=LoD1DIFF)는 텍스처 없는 흰 상자라 쓰지 않습니다. 실사가 화면에 표시된 영역은 `src/utils/photorealCoverage.ts`를 통해 `RealisticKoreanCityLayer`(절차적 facade)가 건너뜁니다. 실사 타일은 unlit 사진이므로 텍스처 `NoColorSpace` + 렌더러 `LinearSRGBColorSpace`로 원색 그대로 출력합니다(바꾸면 하얗게 뜸).
- Three.js 커스텀 레이어는 `src/utils/customLayerMatrix.ts`로 MapLibre 투영 행렬을 얻고, 지면 고도는 `src/utils/elevationCache.ts`(DEM 샘플링 캐시)에서 가져와 건물/나무를 지형에 맞춥니다. 지역 전환 시 캐시·재빌드 플래그 리셋이 필요합니다(최근 커밋 참고).

## V-World / 외부 데이터 프록시

브라우저 CORS 회피를 위해 외부 데이터는 모두 `src/app/api/*` 서버 라우트를 거칩니다.

- `api/vworld/3dtiles/` + `[...path]`: V-World 3D Tiles(`tileset.json`, `.b3dm`) 프록시. `?region=<id>`로 강원 18개 시·군 디렉터리(`Gangwon-do/<City>`)에 매핑되며, `TG9ENA/`, `TG9EMURJRkY/`, `TG9EMw/` 접두 경로는 `cdn.vworld.kr/TDServer/services/map4/`로 그대로 전달됩니다. 하위 타일셋 경로 보존이 중요합니다.
- `api/terrain-dem/[...path]`: AWS Terrarium DEM 타일 프록시(인메모리 LRU, 실패 시 0m PNG 폴백).
- `api/vworld-xdo-proxy`, `api/vworld/wms`, `api/vworld-buildings`, `api/vworld-zoning`, `api/cadastral-*`, `api/molit-hub`, `api/land-valuation`, `api/gangwon-*` 등: 건물·지적·용도지역·건축물대장 데이터.
- 지역 메타데이터는 `src/constants/gangwon18Regions.ts`, `gangwonRegions.ts`, 군 시설은 `gangwon18MilitarySites.ts` 등.

## 환경 변수

`.env.example` 참고. `NEXT_PUBLIC_VWORLD_API_KEY`(없으면 OpenFreeMap 벡터 타일로 폴백), `NEXT_PUBLIC_SUPABASE_URL`/`ANON_KEY`(없으면 localStorage 폴백), `DATA_GO_KR_API_KEY`(건축HUB·교량/터널, 인코딩/디코딩 키 자동 정규화), 선택적으로 Kakao 키.

## 기타

- 코드 주석·UI 문구·문서는 한국어가 기본입니다.
- `scratch/`와 대부분의 `public/data/`는 gitignore 대상입니다(`public/data/vworld/converted/`의 `manifest.json`, `wonju_core.geojson`, 18개 시·군 `*_core.geojson.gz`만 추적). WASM 디코더는 `public/draco/`, `public/basis/`.
- `.agents/skills/`는 Stitch 디자인 스킬 번들이며 앱 코드와 무관합니다.

## 코딩 행동 지침

Behavioral guidelines to reduce common LLM coding mistakes. Merge with project-specific instructions as needed.

> 이 저장소에는 테스트 러너가 없습니다. 아래 4번의 "테스트로 검증"은 테스트 프레임워크를 새로 들이지 말고 `npx tsc --noEmit`, `npm run build`, `scripts/verify-*.mjs`로 바꿔 적용합니다.

**Tradeoff:** These guidelines bias toward caution over speed. For trivial tasks, use judgment.

## 1. Think Before Coding

**Don't assume. Don't hide confusion. Surface tradeoffs.**

Before implementing:
- State your assumptions explicitly. If uncertain, ask.
- If multiple interpretations exist, present them - don't pick silently.
- If a simpler approach exists, say so. Push back when warranted.
- If something is unclear, stop. Name what's confusing. Ask.

## 2. Simplicity First

**Minimum code that solves the problem. Nothing speculative.**

- No features beyond what was asked.
- No abstractions for single-use code.
- No "flexibility" or "configurability" that wasn't requested.
- No error handling for impossible scenarios.
- If you write 200 lines and it could be 50, rewrite it.

Ask yourself: "Would a senior engineer say this is overcomplicated?" If yes, simplify.

## 3. Surgical Changes

**Touch only what you must. Clean up only your own mess.**

When editing existing code:
- Don't "improve" adjacent code, comments, or formatting.
- Don't refactor things that aren't broken.
- Match existing style, even if you'd do it differently.
- If you notice unrelated dead code, mention it - don't delete it.

When your changes create orphans:
- Remove imports/variables/functions that YOUR changes made unused.
- Don't remove pre-existing dead code unless asked.

The test: Every changed line should trace directly to the user's request.

## 4. Goal-Driven Execution

**Define success criteria. Loop until verified.**

Transform tasks into verifiable goals:
- "Add validation" → "Write tests for invalid inputs, then make them pass"
- "Fix the bug" → "Write a test that reproduces it, then make it pass"
- "Refactor X" → "Ensure tests pass before and after"

For multi-step tasks, state a brief plan:
```
1. [Step] → verify: [check]
2. [Step] → verify: [check]
3. [Step] → verify: [check]
```

Strong success criteria let you loop independently. Weak criteria ("make it work") require constant clarification.

---

**These guidelines are working if:** fewer unnecessary changes in diffs, fewer rewrites due to overcomplication, and clarifying questions come before implementation rather than after mistakes.
