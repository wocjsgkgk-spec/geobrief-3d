import maplibregl from 'maplibre-gl';
import * as THREE from 'three';
import { extractCustomLayerMatrix } from '@/utils/customLayerMatrix';
import { makeWaterSpectrum, WATER_SLOPE_GLSL } from '@/lib/vendor/mengto-skills/waterSurface';

/**
 * 강원권 지형 특화 저류·침수 수위(Water Level) 시뮬레이션 커스텀 레이어
 * - MapLibre WebGL 컨텍스트와 깊이 버퍼(Depth Buffer) 공유
 * - 설정된 해발고도(EL. m) 수평 수면 메쉬 렌더링
 * - 3D DEM 지형보다 낮은 저지대에 물이 차오르고 빠지는 수위 애니메이션
 */
export class WaterLevelLayer implements maplibregl.CustomLayerInterface {
  id = 'custom-water-level-layer';
  type = 'custom' as const;
  renderingMode = '3d' as const;

  private map: maplibregl.Map | null = null;
  private camera: THREE.Camera = new THREE.Camera();
  private scene: THREE.Scene = new THREE.Scene();
  private renderer: THREE.WebGLRenderer | null = null;

  private waterMesh: THREE.Mesh | null = null;
  private waterMaterial: THREE.ShaderMaterial | null = null;

  private isVisible = false;
  private targetElevation = 100; // 목표 해발고도 (m)
  private currentElevation = 100; // 보간 해발고도 (m)
  private centerLngLat: [number, number] = [127.925, 37.342];
  private planeSizeMeters = 8000; // 가로/세로 8km 수면 평면
  private animTime = 0;

  // 60fps 무할당 렌더링용 캐시 행렬 및 벡터
  private readonly cachedRawMatrix = new THREE.Matrix4();
  private readonly cachedLocalMatrix = new THREE.Matrix4();
  private readonly cachedScaleVector = new THREE.Vector3();
  private readonly cachedEye = new THREE.Vector4();

  constructor() {
    this.initWaterMesh();
  }

  private initWaterMesh() {
    // 침수 경계는 계산 결과라 흔들리면 안 된다: 수면은 평평하게 두고 물결은 빛 반사(법선)로만 표현한다
    const geometry = new THREE.PlaneGeometry(this.planeSizeMeters, this.planeSizeMeters);
    this.waterMaterial = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uSpectrum: { value: makeWaterSpectrum() },
        uEye: { value: new THREE.Vector3(0, 0, 1000) }, // 수면 중심 기준 카메라 위치(m)
        uBody: { value: new THREE.Color(0x1f6f8f) },
        uSky: { value: new THREE.Color(0xb9d3e4) },
        uSunDir: { value: new THREE.Vector3(0.45, 0.35, 0.82).normalize() },
      },
      vertexShader: `
        varying vec2 vPos;
        varying vec2 vUv;
        void main() {
          vUv = uv;
          vPos = position.xy;
          gl_Position = projectionMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: `
        uniform vec3 uEye, uBody, uSky, uSunDir;
        varying vec2 vPos;
        varying vec2 vUv;
        ${WATER_SLOPE_GLSL}
        void main() {
          float footprint = max(length(dFdx(vPos)), length(dFdy(vPos)));
          vec2 slope = waterSlope(vPos, footprint);
          vec3 N = normalize(vec3(-slope, 1.0));
          vec3 V = normalize(uEye - vec3(vPos, 0.0));
          float fresnel = waterFresnel(clamp(dot(N, V), 0.01, 1.0));
          vec3 color = mix(uBody * (1.0 + 0.9 * (slope.x + slope.y)), uSky, fresnel);
          float glint = pow(max(dot(N, normalize(uSunDir + V)), 0.0), 220.0);
          color += vec3(1.0, 0.97, 0.88) * glint * 0.5;
          float edge = min(min(vUv.x, 1.0 - vUv.x), min(vUv.y, 1.0 - vUv.y));
          gl_FragColor = vec4(color, mix(0.66, 0.92, fresnel) * smoothstep(0.0, 0.06, edge));
        }
      `,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
    });

    this.waterMesh = new THREE.Mesh(geometry, this.waterMaterial);
    this.waterMesh.frustumCulled = false;
    this.scene.add(this.waterMesh);
  }

  onAdd(map: maplibregl.Map, gl: WebGLRenderingContext | WebGL2RenderingContext): void {
    try {
      this.map = map;

      try {
        this.renderer = new THREE.WebGLRenderer({
          canvas: map.getCanvas(),
          context: gl,
          antialias: true,
          alpha: true,
        });
        this.renderer.autoClear = false;
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        const pr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 1.5) : 1;
        this.renderer.setPixelRatio(pr);
      } catch (err) {
        console.warn('[WaterLevelLayer] WebGLRenderer initialization warning:', err);
      }
    } catch (onAddErr) {
      console.warn('[WaterLevelLayer] onAdd error suppressed:', onAddErr);
    }
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, options: any): void {
    if (!this.isVisible || !this.renderer || !this.map || !this.waterMesh || this.targetElevation <= 0) {
      return;
    }

    try {
      const rawMatrix = extractCustomLayerMatrix(options, this.map);
      if (!rawMatrix) return;

      // 수위 슬라이더 조작 시 부드러운 수위 상승/하강 보간 (Lerp)
      const diff = this.targetElevation - this.currentElevation;
      // 지역이 바뀌거나 처음 켤 때의 큰 차이는 바로 맞춘다(느린 기기에서 수면이 한참 땅속에 머물렀다)
      if (Math.abs(diff) > 0.05 && Math.abs(diff) < 30) {
        this.currentElevation += diff * 0.12;
        this.map.triggerRepaint();
      } else {
        this.currentElevation = this.targetElevation;
      }

      // 수면 반사광 잔물결 애니메이션 (uTime 갱신)
      this.animTime += 0.016;
      if (this.waterMaterial) {
        this.waterMaterial.uniforms.uTime.value = this.animTime;
      }

      // Mercator 좌표 변환 (지정된 해발고도 표고 적용)
      const mercator = maplibregl.MercatorCoordinate.fromLngLat(
        this.centerLngLat,
        this.currentElevation * (this.map.getTerrain()?.exaggeration ?? 1) // 지형과 같은 높이 배율
      );

      const meterScale = mercator.meterInMercatorCoordinateUnits();

      // 평면의 x=동, y=북, z=위(m). MapLibre도 z가 위라서 회전하면 수면이 벽처럼 선다
      this.cachedRawMatrix.fromArray(rawMatrix);
      this.cachedScaleVector.set(meterScale, -meterScale, meterScale);
      this.cachedLocalMatrix
        .makeTranslation(mercator.x, mercator.y, mercator.z)
        .scale(this.cachedScaleVector);

      this.camera.projectionMatrix.copy(this.cachedRawMatrix).multiply(this.cachedLocalMatrix);

      // 투영 행렬에서 카메라 위치를 되찾는다(화면상 x=y=w=0이 되는 점)
      const eye = this.cachedEye.set(0, 0, 1, 0).applyMatrix4(this.cachedLocalMatrix.copy(this.camera.projectionMatrix).invert());
      this.waterMaterial?.uniforms.uEye.value.set(eye.x / eye.w, eye.y / eye.w, eye.z / eye.w);

      // WebGL 상태 복원 및 렌더링 (GPU 파이프라인 스톨 방지)
      const prevFbo = options?.defaultFramebuffer ?? null;
      this.renderer.resetState();
      this.renderer.render(this.scene, this.camera);
      this.renderer.resetState();

      if (gl && typeof (gl as any).bindFramebuffer === 'function') {
        (gl as any).bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
      }

      // 지형(DEM)과의 깊이 테스트를 위해 렌더 후 맵 리페인트 요청 (수위 변화 시)
      if (Math.abs(diff) > 0.05) {
        this.map.triggerRepaint();
      }
    } catch (e) {
      console.warn('[WaterLevelLayer] Render exception:', e);
    }
  }

  onRemove(): void {
    if (this.waterMesh) {
      this.scene.remove(this.waterMesh);
      this.waterMesh.geometry.dispose();
      this.waterMaterial?.uniforms.uSpectrum.value.dispose();
      this.waterMaterial?.dispose();
      this.waterMesh = null;
    }
    this.renderer?.dispose();
    this.renderer = null;
    this.map = null;
  }

  // 외부 제어 인터페이스
  public setVisible(visible: boolean) {
    this.isVisible = visible;
    this.map?.triggerRepaint();
  }

  public setElevation(elevationMeters: number) {
    this.targetElevation = elevationMeters;
    this.map?.triggerRepaint();
  }

  public setCenter(lngLat: [number, number]) {
    this.centerLngLat = lngLat;
    this.map?.triggerRepaint();
  }

  public getElevation(): number {
    return this.targetElevation;
  }
}
