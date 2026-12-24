'use client';

import maplibregl from 'maplibre-gl';
import * as THREE from 'three';
import {
  ThreatDomeState,
  SecurityWallState,
  LosAnalysisState,
  LosAnalysisResult,
  LosPoint,
} from '@/types/map';
import { extractCustomLayerMatrix } from '@/utils/customLayerMatrix';
import { TacticalLosEngine } from '@/lib/vendor/tacticalLosEngine';

/**
 * [3단계 신규: 지휘통제 및 보안 관제]
 * - 1. 반구형 3D 레이더/방공 센서 탐지 돔 (Hemisphere Threat Dome)
 * - 2. 3D 수직 경계 울타리 / 보안벽 (Perimeter Security Curtain Wall)
 * - 3. 정밀 3D 가시선 (Line of Sight, LOS) DEM 레이캐스트 광선 분석
 */
export class TacticalDefenseLayer implements maplibregl.CustomLayerInterface {
  id = 'tactical-defense-custom-layer';
  type = 'custom' as const;
  renderingMode = '3d' as const;

  private map: maplibregl.Map | null = null;
  /** 분석 고도는 실제 값(과장 제거)이라, 과장된 지형 위에 그릴 때 같은 배율을 곱한다. */
  private terrainEx(): number {
    return this.map?.getTerrain?.()?.exaggeration ?? 1;
  }
  private camera: THREE.Camera = new THREE.Camera();
  private scene: THREE.Scene = new THREE.Scene();
  private renderer: THREE.WebGLRenderer | null = null;

  // 3개 하위 그룹
  private threatDomeGroup: THREE.Group = new THREE.Group();
  private securityWallGroup: THREE.Group = new THREE.Group();
  private losGroup: THREE.Group = new THREE.Group();

  // 레이더 스위프 빔 & 펄스 애니메이션 객체
  private radarSweepMesh: THREE.Mesh | null = null;
  private radarPulseMesh: THREE.Mesh | null = null;
  private wallMaterial: THREE.MeshBasicMaterial | null = null;
  private wallTexture: THREE.CanvasTexture | null = null;
  private losBlockedPulseMesh: THREE.Mesh | null = null;
  private losBlockedRotMesh: THREE.Mesh | null = null;
  private losClearPulseMesh: THREE.Group | null = null;
  private losClearStartPt: THREE.Vector3 = new THREE.Vector3();
  private losClearEndPt: THREE.Vector3 = new THREE.Vector3();

  // 상태 데이터 캐시
  private threatDomeState: ThreatDomeState = {
    enabled: false,
    coords: [127.925, 37.342],
    elevation: 100,
    radiusMeters: 3000,
    color: '#06B6D4',
  };
  private securityWallState: SecurityWallState = {
    enabled: false,
    heightMeters: 6,
    color: '#F59E0B',
    pulseSpeed: 0.3,
  };
  private losState: LosAnalysisState = {
    isActive: false,
    step: 'idle',
    pointA: null,
    pointB: null,
    result: null,
  };
  private polygonGeojson: GeoJSON.Feature<GeoJSON.Polygon> | null = null;

  // 애니메이션 타이머
  private lastTime = 0;
  private animTimer = 0;

  // 콜백
  private onLosCalculated?: (result: LosAnalysisResult) => void;
  private isVisible = true;

  public setVisible(visible: boolean): void {
    this.isVisible = visible;
    this.threatDomeGroup.visible = visible && this.threatDomeState.enabled;
    this.securityWallGroup.visible = visible && this.securityWallState.enabled;
    this.losGroup.visible = visible && this.losState.isActive;
    if (this.map) {
      this.map.triggerRepaint();
    }
  }

  constructor() {
    this.scene.add(this.threatDomeGroup);
    this.scene.add(this.securityWallGroup);
    this.scene.add(this.losGroup);
  }

  setCallbacks(onLosCalculated: (result: LosAnalysisResult) => void): void {
    this.onLosCalculated = onLosCalculated;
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
        console.warn('[TacticalDefenseLayer] WebGLRenderer setup error:', err);
      }

      // 1. 보안벽 전용 동적 네온 사선 스트라이프 텍스처 생성
      this.initWallTexture();

      // 2. 초기 메쉬 빌드
      this.rebuildThreatDome();
      this.rebuildSecurityWall();
      this.rebuildLosRay();
    } catch (onAddErr) {
      console.warn('[TacticalDefenseLayer] onAdd error suppressed:', onAddErr);
    }
  }

  render(gl: WebGLRenderingContext | WebGL2RenderingContext, options: any): void {
    if (!this.map || !this.renderer || !this.isVisible) return;
    if (!this.threatDomeState.enabled && !this.securityWallState.enabled && !this.losState.isActive) {
      return;
    }

    try {
      const rawMatrix = extractCustomLayerMatrix(options, this.map);
      if (!rawMatrix) return;

      this.camera.projectionMatrix.fromArray(rawMatrix);

      const now = performance.now();
      const deltaSec = this.lastTime ? Math.min((now - this.lastTime) / 1000, 0.1) : 0.016;
      this.lastTime = now;
      this.animTimer += deltaSec;

      // 1. 레이더 스위프 빔 360도 회전 및 중심 펄스 애니메이션
      if (this.threatDomeState.enabled && this.radarSweepMesh) {
        this.radarSweepMesh.rotation.y += deltaSec * 1.5;

        if (this.radarPulseMesh) {
          const pulseScale = 1 + 0.35 * Math.sin(this.animTimer * 4);
          this.radarPulseMesh.scale.set(pulseScale, pulseScale, pulseScale);
        }
      }

      // 2. 3D 보안벽 상향 네온 펄스 텍스처 스크롤
      if (this.securityWallState.enabled && this.wallTexture) {
        this.wallTexture.offset.y += deltaSec * this.securityWallState.pulseSpeed;
      }

      // 3. LOS 시계 차단 지점 및 발광 펄스 애니메이션
      if (this.losClearPulseMesh) {
        const pulseT = (this.animTimer * 1.5) % 1.0;
        this.losClearPulseMesh.position.lerpVectors(
          this.losClearStartPt,
          this.losClearEndPt,
          pulseT
        );
      }

      if (this.losBlockedPulseMesh) {
        const s = 1 + 0.45 * Math.sin(this.animTimer * 6);
        this.losBlockedPulseMesh.scale.set(s, s, s);
      }

      if (this.losBlockedRotMesh) {
        this.losBlockedRotMesh.rotation.y += deltaSec * 3.0;
      }

      const prevFbo = options?.defaultFramebuffer ?? null;
      this.renderer.resetState();
      this.renderer.render(this.scene, this.camera);
      this.renderer.resetState();

      if (gl && typeof (gl as any).bindFramebuffer === 'function') {
        (gl as any).bindFramebuffer(gl.FRAMEBUFFER, prevFbo);
      }

      // [온디맨드 렌더링 최적화] 정적 돔/벽체는 카메라 이동 시 MapLibre가 자동으로 렌더하므로 상시 렌더 루프 중단
      // (LOS 펄스 빔 애니메이션이 활성화되어 있을 때만 프레임 갱신)
      if (this.losClearPulseMesh || this.losBlockedPulseMesh) {
        this.map.triggerRepaint();
      }
    } catch (renderErr) {
      console.warn('[TacticalDefenseLayer] render error suppressed:', renderErr);
    }
  }

  // =========================================================================
  // 1. 반구형 3D 레이더/방공 센서 탐지 돔 (Hemisphere Threat Dome)
  // =========================================================================

  updateThreatDome(dome: ThreatDomeState): void {
    this.threatDomeState = { ...dome };
    this.rebuildThreatDome();
  }

  private rebuildThreatDome(): void {
    // 기존 메쉬 정리
    while (this.threatDomeGroup.children.length > 0) {
      const child = this.threatDomeGroup.children[0];
      this.threatDomeGroup.remove(child);
      this.disposeHierarchy(child);
    }
    this.radarSweepMesh = null;
    this.radarPulseMesh = null;

    if (!this.threatDomeState.enabled || !this.map) return;

    const { coords, elevation, radiusMeters, color } = this.threatDomeState;
    const baseColor = new THREE.Color(color || '#06B6D4');

    // Mercator 좌표계 정렬
    const mercator = maplibregl.MercatorCoordinate.fromLngLat(coords, elevation * this.terrainEx());
    const meterScale = mercator.meterInMercatorCoordinateUnits();

    const root = new THREE.Group();
    root.position.set(mercator.x, mercator.y, mercator.z);
    root.scale.set(meterScale, meterScale, meterScale);
    root.rotation.x = Math.PI / 2; // Y-Up -> Z-Up 정렬

    // (1) 3D 반구 기하구조 (SphereGeometry 상단 반구: theta 0 ~ PI/2)
    const sphereGeo = new THREE.SphereGeometry(
      radiusMeters,
      40,
      24,
      0,
      Math.PI * 2,
      0,
      Math.PI / 2
    );

    // 반투명 쉘 메쉬
    const shellMat = new THREE.MeshBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.18,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const shellMesh = new THREE.Mesh(sphereGeo, shellMat);
    root.add(shellMesh);

    // 위도/경도 와이어프레임 라인 메쉬
    const wireGeo = new THREE.WireframeGeometry(sphereGeo);
    const wireMat = new THREE.LineBasicMaterial({
      color: baseColor.clone().offsetHSL(0, 0, 0.15),
      transparent: true,
      opacity: 0.42,
      depthWrite: false,
    });
    const wireSegments = new THREE.LineSegments(wireGeo, wireMat);
    root.add(wireSegments);

    // (2) 바닥 레이더 등간격 동심 링 (25%, 50%, 75%, 100%)
    [0.25, 0.5, 0.75, 1.0].forEach((ratio) => {
      const r = radiusMeters * ratio;
      const ringGeo = new THREE.RingGeometry(r * 0.995, r * 1.005, 64);
      const ringMat = new THREE.MeshBasicMaterial({
        color: baseColor,
        transparent: true,
        opacity: ratio === 1.0 ? 0.75 : 0.35,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.rotation.x = -Math.PI / 2;
      ring.position.y = 0.5;
      root.add(ring);
    });

    // 바닥 십자 방위 축선 (Crosshair Azimuth Axis)
    const axisMat = new THREE.LineBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.5,
      depthWrite: false,
    });
    const axisGeoX = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(-radiusMeters, 0.5, 0),
      new THREE.Vector3(radiusMeters, 0.5, 0),
    ]);
    const axisGeoZ = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(0, 0.5, -radiusMeters),
      new THREE.Vector3(0, 0.5, radiusMeters),
    ]);
    root.add(new THREE.Line(axisGeoX, axisMat));
    root.add(new THREE.Line(axisGeoZ, axisMat));

    // (3) 레이더 스위프(Sweep) 360도 회전 빔 부채꼴 메쉬 (45도 섹터)
    const sweepGroup = new THREE.Group();
    const sweepGeo = new THREE.CircleGeometry(radiusMeters, 32, 0, Math.PI / 4);
    const sweepMat = new THREE.MeshBasicMaterial({
      color: baseColor.clone().offsetHSL(0, 0, 0.25),
      transparent: true,
      opacity: 0.32,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const sweepCircle = new THREE.Mesh(sweepGeo, sweepMat);
    sweepCircle.rotation.x = -Math.PI / 2;
    sweepCircle.position.y = 0.8;
    sweepGroup.add(sweepCircle);

    // 수직 회전 빔 평면 (Vertical Fan Beam)
    const vertFanGeo = new THREE.BufferGeometry();
    const vertVerts = new Float32Array([
      0, 0, 0,
      radiusMeters, 0, 0,
      0, radiusMeters, 0,
    ]);
    vertFanGeo.setAttribute('position', new THREE.BufferAttribute(vertVerts, 3));
    const vertFanMat = new THREE.MeshBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.25,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const vertFanMesh = new THREE.Mesh(vertFanGeo, vertFanMat);
    sweepGroup.add(vertFanMesh);

    root.add(sweepGroup);
    this.radarSweepMesh = sweepGroup as unknown as THREE.Mesh;

    // (4) 레이더 중심 송신탑 및 펄스 코어 구체
    const coreMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.9,
    });
    const coreMesh = new THREE.Mesh(new THREE.SphereGeometry(radiusMeters * 0.025, 16, 16), coreMat);
    coreMesh.position.y = radiusMeters * 0.03;
    root.add(coreMesh);

    const pulseMat = new THREE.MeshBasicMaterial({
      color: baseColor,
      transparent: true,
      opacity: 0.6,
      wireframe: true,
    });
    const pulseMesh = new THREE.Mesh(new THREE.SphereGeometry(radiusMeters * 0.045, 16, 16), pulseMat);
    pulseMesh.position.y = radiusMeters * 0.03;
    root.add(pulseMesh);
    this.radarPulseMesh = pulseMesh;

    this.threatDomeGroup.add(root);
    this.map.triggerRepaint();
  }

  // =========================================================================
  // 2. 3D 수직 경계 울타리 / 보안벽 (Perimeter Security Wall)
  // =========================================================================

  updateSecurityWall(
    wall: SecurityWallState,
    polygon: GeoJSON.Feature<GeoJSON.Polygon> | null
  ): void {
    this.securityWallState = { ...wall };
    this.polygonGeojson = polygon;
    this.rebuildSecurityWall();
  }

  private initWallTexture(): void {
    // 256x256 캔버스에 사선 군사 경고 스트라이프 및 상향 그라데이션 그리기
    const canvas = document.createElement('canvas');
    canvas.width = 256;
    canvas.height = 256;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // 배경: 상향 네온 그라데이션 (하단: 반투명, 상단: 밝은 네온)
    const grad = ctx.createLinearGradient(0, 256, 0, 0);
    grad.addColorStop(0, 'rgba(245, 158, 11, 0.15)');
    grad.addColorStop(0.7, 'rgba(245, 158, 11, 0.45)');
    grad.addColorStop(1, 'rgba(255, 255, 255, 0.95)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, 256, 256);

    // 사선 보안 스트라이프 (/ / / /)
    ctx.strokeStyle = 'rgba(251, 191, 36, 0.65)';
    ctx.lineWidth = 14;
    for (let x = -256; x < 512; x += 36) {
      ctx.beginPath();
      ctx.moveTo(x, 256);
      ctx.lineTo(x + 256, 0);
      ctx.stroke();
    }

    // 최상단 경계선 볼드 라인
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, 256, 8);

    const texture = new THREE.CanvasTexture(canvas);
    texture.wrapS = THREE.RepeatWrapping;
    texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(8, 1);

    this.wallTexture = texture;
    this.wallMaterial = new THREE.MeshBasicMaterial({
      map: texture,
      color: new THREE.Color(this.securityWallState.color || '#F59E0B'),
      transparent: true,
      opacity: 0.82,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
  }

  private rebuildSecurityWall(): void {
    while (this.securityWallGroup.children.length > 0) {
      const child = this.securityWallGroup.children[0];
      this.securityWallGroup.remove(child);
      this.disposeHierarchy(child);
    }

    if (
      !this.securityWallState.enabled ||
      !this.polygonGeojson ||
      !this.map ||
      !this.wallMaterial
    ) {
      return;
    }

    const coords = this.polygonGeojson.geometry.coordinates[0];
    if (!coords || coords.length < 3) return;

    const wallHeight = this.securityWallState.heightMeters || 6;
    this.wallMaterial.color.set(this.securityWallState.color || '#F59E0B');

    // 쿼드 스트립 정점 생성 (지면 하단점과 상단점 연결)
    const positions: number[] = [];
    const uvs: number[] = [];
    const topPoints: THREE.Vector3[] = [];

    let totalLenMeters = 0;
    const mercatorPoints: { bottom: THREE.Vector3; top: THREE.Vector3 }[] = [];

    for (let i = 0; i < coords.length; i++) {
      const pt = coords[i];
      let elev = 0;
      if (this.map.queryTerrainElevation) {
        const queryVal = this.map.queryTerrainElevation(pt as [number, number]);
        if (queryVal !== null && queryVal !== undefined) {
          elev = queryVal;
        }
      }

      const mercBottom = maplibregl.MercatorCoordinate.fromLngLat(
        pt as [number, number],
        elev
      );
      const mercTop = maplibregl.MercatorCoordinate.fromLngLat(
        pt as [number, number],
        elev + wallHeight
      );

      mercatorPoints.push({
        bottom: new THREE.Vector3(mercBottom.x, mercBottom.y, mercBottom.z),
        top: new THREE.Vector3(mercTop.x, mercTop.y, mercTop.z),
      });

      topPoints.push(new THREE.Vector3(mercTop.x, mercTop.y, mercTop.z));

      if (i > 0) {
        const prevPt = coords[i - 1];
        const dx = (pt[0] - prevPt[0]) * 88000;
        const dy = (pt[1] - prevPt[1]) * 111000;
        totalLenMeters += Math.sqrt(dx * dx + dy * dy);
      }
    }

    // 쿼드 메쉬 버텍스 결합
    let currentLen = 0;
    for (let i = 0; i < mercatorPoints.length - 1; i++) {
      const p0 = mercatorPoints[i];
      const p1 = mercatorPoints[i + 1];

      const u0 = currentLen / 15; // 15m마다 텍스처 패턴 반복
      const pt0 = coords[i];
      const pt1 = coords[i + 1];
      const segLen = Math.hypot((pt1[0] - pt0[0]) * 88000, (pt1[1] - pt0[1]) * 111000);
      currentLen += segLen;
      const u1 = currentLen / 15;

      // 삼각형 1 (p0.bottom, p1.bottom, p0.top)
      positions.push(p0.bottom.x, p0.bottom.y, p0.bottom.z);
      uvs.push(u0, 0);
      positions.push(p1.bottom.x, p1.bottom.y, p1.bottom.z);
      uvs.push(u1, 0);
      positions.push(p0.top.x, p0.top.y, p0.top.z);
      uvs.push(u0, 1);

      // 삼각형 2 (p1.bottom, p1.top, p0.top)
      positions.push(p1.bottom.x, p1.bottom.y, p1.bottom.z);
      uvs.push(u1, 0);
      positions.push(p1.top.x, p1.top.y, p1.top.z);
      uvs.push(u1, 1);
      positions.push(p0.top.x, p0.top.y, p0.top.z);
      uvs.push(u0, 1);
    }

    const wallGeo = new THREE.BufferGeometry();
    wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));

    const wallMesh = new THREE.Mesh(wallGeo, this.wallMaterial);
    this.securityWallGroup.add(wallMesh);

    // 최상단 경계선 발광 네온 라인
    const topLineGeo = new THREE.BufferGeometry().setFromPoints(topPoints);
    const topLineMat = new THREE.LineBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    const topLine = new THREE.Line(topLineGeo, topLineMat);
    this.securityWallGroup.add(topLine);

    this.map.triggerRepaint();
  }

  // =========================================================================
  // 3. 정밀 3D 가시선 (Line of Sight, LOS) DEM 레이캐스트 광선 분석
  // =========================================================================

  updateLosState(state: LosAnalysisState): void {
    this.losState = { ...state };
    this.rebuildLosRay();
  }

  private rebuildLosRay(): void {
    while (this.losGroup.children.length > 0) {
      const child = this.losGroup.children[0];
      this.losGroup.remove(child);
      this.disposeHierarchy(child);
    }
    this.losBlockedPulseMesh = null;
    this.losBlockedRotMesh = null;
    this.losClearPulseMesh = null;

    if (!this.map) return;
    const { pointA, pointB, viewshedMode, viewshedRadius, observerHeight, targetHeight } = this.losState;
    if (!pointA) return;

    const obsH = observerHeight ?? pointA.heightOffset ?? 15.0;
    const tgtH = targetHeight ?? pointB?.heightOffset ?? 2.0;

    // 1. 360° 전방위 관측권(Viewshed) 분석 및 3D 부채꼴 메쉬 표출
    if (viewshedMode) {
      const radius = viewshedRadius || 1500;
      const viewshed = TacticalLosEngine.analyzeViewshed360(this.map, { ...pointA, heightOffset: obsH }, radius, 36);
      const viewshedMesh = TacticalLosEngine.buildViewshed3DMesh(viewshed, this.map);
      this.losGroup.add(viewshedMesh);

      if (this.onLosCalculated && !pointB && !this.losState.result) {
        this.onLosCalculated({
          pointA: { ...pointA, heightOffset: obsH },
          pointB: {
            coords: pointA.coords,
            elevation: pointA.elevation,
            heightOffset: radius,
            name: `360° 전방위 관측권 (${radius}m)`,
          },
          isClear: viewshed.overallVisibilityRate > 50,
          distanceMeters: radius,
          horizontalDistanceMeters: radius,
          elevationDiffMeters: 0,
          samplingCount: 36,
          calculatedAt: viewshed.calculatedAt,
          visibilityRate: viewshed.overallVisibilityRate,
          statusText: `360° 전방위 가시율 ${viewshed.overallVisibilityRate}%`,
        });
      }
    }

    // 2. 관측점 A 단독 마커 렌더링
    const mercA = maplibregl.MercatorCoordinate.fromLngLat(
      pointA.coords,
      (pointA.elevation + obsH) * this.terrainEx()
    );
    const markerAMesh = this.buildPointMarker(
      mercA,
      '#10B981',
      pointA.coords,
      pointA.elevation,
      obsH
    );
    this.losGroup.add(markerAMesh);

    if (!pointB) {
      this.map.triggerRepaint();
      return;
    }

    // 3. 목표점 B 마커 렌더링
    const mercB = maplibregl.MercatorCoordinate.fromLngLat(
      pointB.coords,
      (pointB.elevation + tgtH) * this.terrainEx()
    );
    const markerBMesh = this.buildPointMarker(
      mercB,
      '#38BDF8',
      pointB.coords,
      pointB.elevation,
      tgtH
    );
    this.losGroup.add(markerBMesh);

    // 4. 지형(DEM) + 3D 건물 통합 광선(Raycasting) 분석
    const losResult = TacticalLosEngine.analyzeRay(
      this.map,
      { ...pointA, heightOffset: obsH },
      { ...pointB, heightOffset: tgtH },
      { observerHeight: obsH, targetHeight: tgtH }
    );

    // 결과 통지
    if (this.onLosCalculated && this.losState.step === 'analyzed' && !this.losState.result) {
      this.onLosCalculated(losResult);
    }

    // 5. 3D 가시선 빔 렌더링 & 발광 펄스
    if (losResult.isClear || !losResult.blockedPoint) {
      // (1) 관측 확보: A부터 B까지 에메랄드 그린(#10B981) 실선 빔
      const lineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(mercA.x, mercA.y, mercA.z),
        new THREE.Vector3(mercB.x, mercB.y, mercB.z),
      ]);
      const lineMat = new THREE.LineBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      this.losGroup.add(new THREE.Line(lineGeo, lineMat));

      // 에메랄드 그린 발광 펄스 패킷
      const pulseGroup = new THREE.Group();
      const photon = new THREE.Mesh(
        new THREE.SphereGeometry(3.5, 12, 12),
        new THREE.MeshBasicMaterial({ color: 0x34d399 })
      );
      pulseGroup.add(photon);

      const halo = new THREE.Mesh(
        new THREE.RingGeometry(4.5, 6.5, 16),
        new THREE.MeshBasicMaterial({
          color: 0x10b981,
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
        })
      );
      pulseGroup.add(halo);
      pulseGroup.scale.setScalar(mercA.meterInMercatorCoordinateUnits()); // 미터 → 지도 좌표(없으면 지구보다 커서 안 보인다)

      this.losGroup.add(pulseGroup);
      this.losClearPulseMesh = pulseGroup;
      this.losClearStartPt.set(mercA.x, mercA.y, mercA.z);
      this.losClearEndPt.set(mercB.x, mercB.y, mercB.z);
    } else {
      // (2) 관측 차폐: A -> 차폐점(에메랄드 그린 실선), 차폐점 -> B(선명한 적색 점선)
      const bPt = losResult.blockedPoint;
      const mercBlocked = maplibregl.MercatorCoordinate.fromLngLat(
        bPt.coords,
        bPt.rayElevation * this.terrainEx()
      );

      // A -> 차폐점 (에메랄드 그린 실선)
      const clearGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(mercA.x, mercA.y, mercA.z),
        new THREE.Vector3(mercBlocked.x, mercBlocked.y, mercBlocked.z),
      ]);
      const clearMat = new THREE.LineBasicMaterial({
        color: 0x10b981,
        transparent: true,
        opacity: 0.95,
        depthWrite: false,
      });
      this.losGroup.add(new THREE.Line(clearGeo, clearMat));

      // 에메랄드 그린 발광 펄스 패킷
      const pulseGroup = new THREE.Group();
      const photon = new THREE.Mesh(
        new THREE.SphereGeometry(3.5, 12, 12),
        new THREE.MeshBasicMaterial({ color: 0x34d399 })
      );
      pulseGroup.add(photon);

      const halo = new THREE.Mesh(
        new THREE.RingGeometry(4.5, 6.5, 16),
        new THREE.MeshBasicMaterial({
          color: 0x10b981,
          transparent: true,
          opacity: 0.85,
          side: THREE.DoubleSide,
        })
      );
      pulseGroup.add(halo);
      pulseGroup.scale.setScalar(mercA.meterInMercatorCoordinateUnits()); // 미터 → 지도 좌표(없으면 지구보다 커서 안 보인다)

      this.losGroup.add(pulseGroup);
      this.losClearPulseMesh = pulseGroup;
      this.losClearStartPt.set(mercA.x, mercA.y, mercA.z);
      this.losClearEndPt.set(mercBlocked.x, mercBlocked.y, mercBlocked.z);

      // 차폐점 -> B (선명한 적색 점선 #EF4444)
      const blockedGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(mercBlocked.x, mercBlocked.y, mercBlocked.z),
        new THREE.Vector3(mercB.x, mercB.y, mercB.z),
      ]);
      const blockedMat = new THREE.LineDashedMaterial({
        color: 0xef4444,
        dashSize: 12 * mercA.meterInMercatorCoordinateUnits(),
        gapSize: 8 * mercA.meterInMercatorCoordinateUnits(),
        transparent: true,
        opacity: 0.9,
        depthWrite: false,
      });
      const blockedLine = new THREE.Line(blockedGeo, blockedMat);
      blockedLine.computeLineDistances();
      this.losGroup.add(blockedLine);

      // (3) [최초 차폐 장애물] 3D 적색 경고 마커 & 능선/건물 충돌 펄스 링 & 3D 빌보드 라벨
      const meterScale = mercBlocked.meterInMercatorCoordinateUnits();
      const markerGroup = new THREE.Group();
      markerGroup.position.set(mercBlocked.x, mercBlocked.y, mercBlocked.z);
      markerGroup.scale.set(meterScale, meterScale, meterScale);
      markerGroup.rotation.x = Math.PI / 2;

      // 붉은색 역원추(Cone) 마커
      const coneGeo = new THREE.ConeGeometry(5, 14, 8);
      coneGeo.rotateX(Math.PI);
      const coneMat = new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.9,
      });
      const coneMesh = new THREE.Mesh(coneGeo, coneMat);
      coneMesh.position.y = 10;
      markerGroup.add(coneMesh);

      // 3D 회전 다이아몬드 비컨 (Octahedron)
      const diamondGeo = new THREE.OctahedronGeometry(4.5, 0);
      const diamondMat = new THREE.MeshBasicMaterial({
        color: 0xef4444,
        wireframe: false,
      });
      const diamondMesh = new THREE.Mesh(diamondGeo, diamondMat);
      diamondMesh.position.y = 19;
      markerGroup.add(diamondMesh);
      this.losBlockedRotMesh = diamondMesh;

      // 지면/장애물 상단까지 이어지는 수직 적색 점선 지시선
      const mercGround = maplibregl.MercatorCoordinate.fromLngLat(
        bPt.coords,
        bPt.elevation * this.terrainEx()
      );
      const groundLineGeo = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(mercBlocked.x, mercBlocked.y, mercBlocked.z),
        new THREE.Vector3(mercGround.x, mercGround.y, mercGround.z),
      ]);
      const groundLineMat = new THREE.LineBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.75,
      });
      this.losGroup.add(new THREE.Line(groundLineGeo, groundLineMat));

      // 차폐점 충돌 펄스 링
      const pulseGeo = new THREE.RingGeometry(8, 11, 24);
      const pulseMat = new THREE.MeshBasicMaterial({
        color: 0xef4444,
        transparent: true,
        opacity: 0.75,
        side: THREE.DoubleSide,
      });
      const pulseRing = new THREE.Mesh(pulseGeo, pulseMat);
      pulseRing.rotation.x = -Math.PI / 2;
      markerGroup.add(pulseRing);
      this.losBlockedPulseMesh = pulseRing;

      // 3D 텍스트 빌보드 스프라이트
      try {
        const labelCanvas = document.createElement('canvas');
        labelCanvas.width = 460;
        labelCanvas.height = 76;
        const lCtx = labelCanvas.getContext('2d');
        if (lCtx) {
          lCtx.fillStyle = 'rgba(15, 23, 42, 0.94)';
          lCtx.beginPath();
          lCtx.roundRect(4, 4, 452, 68, 10);
          lCtx.fill();
          lCtx.strokeStyle = '#EF4444';
          lCtx.lineWidth = 3;
          lCtx.stroke();

          lCtx.fillStyle = '#EF4444';
          lCtx.fillRect(10, 10, 8, 56);

          lCtx.fillStyle = '#FFFFFF';
          lCtx.font = 'bold 20px sans-serif';
          const obstacleLabel = losResult.firstObstacleName
            ? `⚠️ ${losResult.firstObstacleName}`
            : `⚠️ 차폐 장애물 EL. ${Math.round(bPt.elevation)}m`;
          lCtx.fillText(obstacleLabel, 28, 46);
        }
        const labelTex = new THREE.CanvasTexture(labelCanvas);
        const spriteMat = new THREE.SpriteMaterial({
          map: labelTex,
          depthTest: false,
          transparent: true,
        });
        const labelSprite = new THREE.Sprite(spriteMat);
        labelSprite.scale.set(52, 9, 1);
        labelSprite.position.set(0, 30, 0);
        markerGroup.add(labelSprite);
      } catch (spriteErr) {
        // Sprite creation fallback
      }

      this.losGroup.add(markerGroup);
    }

    this.map.triggerRepaint();
  }

  /**
   * 관측점/목표점 3D 핀 마커 생성 헬퍼
   */
  private buildPointMarker(
    merc: maplibregl.MercatorCoordinate,
    hexColor: string,
    coords: [number, number],
    groundElev: number,
    heightOffset: number
  ): THREE.Group {
    const group = new THREE.Group();
    const meterScale = merc.meterInMercatorCoordinateUnits();

    // 지면에서 광선 높이까지 올라가는 수직 기둥
    const mercGround = maplibregl.MercatorCoordinate.fromLngLat(coords, groundElev * this.terrainEx());
    const stemGeo = new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(mercGround.x, mercGround.y, mercGround.z),
      new THREE.Vector3(merc.x, merc.y, merc.z),
    ]);
    const stemMat = new THREE.LineBasicMaterial({
      color: new THREE.Color(hexColor),
      transparent: true,
      opacity: 0.8,
    });
    group.add(new THREE.Line(stemGeo, stemMat));

    // 상단 발광 구체 마커
    const headGroup = new THREE.Group();
    headGroup.position.set(merc.x, merc.y, merc.z);
    headGroup.scale.set(meterScale, meterScale, meterScale);
    headGroup.rotation.x = Math.PI / 2;

    const sphereMesh = new THREE.Mesh(
      new THREE.SphereGeometry(3.2, 16, 16),
      new THREE.MeshBasicMaterial({ color: new THREE.Color(hexColor) })
    );
    headGroup.add(sphereMesh);

    // 외곽 링
    const ringMesh = new THREE.Mesh(
      new THREE.RingGeometry(4.2, 5.2, 24),
      new THREE.MeshBasicMaterial({
        color: new THREE.Color(hexColor),
        transparent: true,
        opacity: 0.6,
        side: THREE.DoubleSide,
      })
    );
    ringMesh.rotation.x = -Math.PI / 2;
    headGroup.add(ringMesh);

    group.add(headGroup);
    return group;
  }

  private disposeHierarchy(obj: THREE.Object3D): void {
    obj.traverse((child) => {
      // 선·글자표도 GPU 자원을 쥐고 있으므로 메시만 고르지 않는다(보안벽 무늬 텍스처는 계속 쓰므로 남긴다)
      const m = child as THREE.Mesh;
      m.geometry?.dispose();
      for (const mat of m.material ? [m.material].flat() : []) {
        const tex = (mat as THREE.MeshBasicMaterial).map;
        if (tex && tex !== this.wallTexture) tex.dispose();
        if (mat !== this.wallMaterial) mat.dispose();
      }
    });
  }

  onRemove(): void {
    while (this.scene.children.length > 0) {
      const child = this.scene.children[0];
      this.scene.remove(child);
      this.disposeHierarchy(child);
    }
    if (this.wallTexture) {
      this.wallTexture.dispose();
      this.wallTexture = null;
    }
    if (this.renderer) {
      this.renderer.dispose();
      this.renderer = null;
    }
    this.map = null;
  }
}
