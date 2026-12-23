# straight-skeleton (벤더링)
- 출처: https://github.com/StrandedKitty/straight-skeleton (MIT, LICENSE 동봉)
- 브랜치 v1, 커밋 e3b3f2cf6e731a41c00bfc95efdadb004dbc955d (순수 TypeScript)
- v2·v3은 CGAL(GPL)을 WASM으로 감싼 것이라 쓰지 않는다. 올리지 말 것.
- 포함: src/lib (index.ts 제외). 수정: 각 파일 첫 줄에 `// @ts-nocheck`만 추가
- 검사: 강원 18개 시·군 2층 이하·층수 미상 건물 약 52만 동으로 `skeletonRoof.ts`를 돌려 중단 없이 완료(오류가 난 건물은 기존 지붕으로 대체), 평균 0.1ms 미만. 별도 표본 97,966동에서는 91동이 예외·면적 오류였다. 직접 부르지 말고 결과를 검사하는 `src/utils/skeletonRoof.ts`로 쓸 것
