# MengTo/Skills (일부 벤더링)
- 출처: https://github.com/MengTo/Skills (MIT, LICENSE 동봉)
- 커밋 e822e1e038c94172ed35ecf986c81249795bb7a8
- `waterSurface.ts`: agent-skills/3d/3d-harbour-water/demo/assets/harbour-water.js 의 makeSpectrum(이음매 없는 물결 기울기 텍스처)과 물결 합성·프레넬 식.
  제외: 거울 반사(MapLibre 지형을 두 번 그려야 해 무거움), 정점 물결(침수 경계가 흔들림), 배 항적·빗방울·조명
- `isolines.ts`: agent-skills/3d/interactive-topography/demo/index.html 의 slice(삼각형별 등고선 절단).
  추가: 격자 변 번호로 선분을 이어 긴 선으로 만들기, 표고 없는 칸 건너뛰기
