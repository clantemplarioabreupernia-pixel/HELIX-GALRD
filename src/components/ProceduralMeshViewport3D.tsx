import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { ProceduralMeshData, Vec3 } from '../core';

export type StudioLightingId = 'sunlight' | 'portrait' | 'deep_night' | 'studio';
export type StudioMaterialId = 'skin' | 'ceramic' | 'titanium' | 'ocean_crystal' | 'gold_bronze';

export interface ViewportCameraPose {
  pitch: number;
  yaw: number;
  roll?: number;
}

export interface ProceduralMeshViewport3DProps {
  mesh: ProceduralMeshData;
  hairStrands?: Vec3[][];
  skeletonJoints?: { name: string; position: Vec3; parent: string | null }[];
  avatarHeightM?: number;
  isAvatarMode?: boolean;
  lightingPreset: StudioLightingId;
  materialId: StudioMaterialId;
  fovYDeg: number;
  autoSpin: boolean;
  showWireframe: boolean;
  showSkeleton: boolean;
  showRuleOfThirds: boolean;
  handheldMotion: boolean;
  resetCameraTrigger: number;
  playbackCameraPose?: ViewportCameraPose | null;
  onCameraTelemetrySample?: (pose: { yaw: number; pitch: number; pos: [number, number, number] }) => void;
  onCanvasReady?: (canvas: HTMLCanvasElement | null) => void;
}

const LIGHTING_CONFIG: Record<
  StudioLightingId,
  {
    bgHex: string;
    fogHex: string;
    keyColor: number;
    keyIntensity: number;
    keyPos: [number, number, number];
    fillSky: number;
    fillGround: number;
    fillIntensity: number;
    rimColor: number;
    rimIntensity: number;
    rimPos: [number, number, number];
  }
> = {
  sunlight: {
    bgHex: '#081326',
    fogHex: '#071122',
    keyColor: 0xfff3de,
    keyIntensity: 2.8,
    keyPos: [3.2, 4.4, 3.0],
    fillSky: 0x7dd3fc,
    fillGround: 0x1e293b,
    fillIntensity: 0.95,
    rimColor: 0x38bdf8,
    rimIntensity: 1.4,
    rimPos: [-3.0, 2.2, -3.2],
  },
  portrait: {
    bgHex: '#120c18',
    fogHex: '#0d0912',
    keyColor: 0xffe4cc,
    keyIntensity: 2.4,
    keyPos: [2.6, 3.1, 3.8],
    fillSky: 0xd8b4fe,
    fillGround: 0x271923,
    fillIntensity: 0.8,
    rimColor: 0xf59e0b,
    rimIntensity: 1.65,
    rimPos: [-2.8, 2.4, -2.8],
  },
  deep_night: {
    bgHex: '#040814',
    fogHex: '#040814',
    keyColor: 0xc7d2fe,
    keyIntensity: 2.1,
    keyPos: [-2.8, 4.2, 2.6],
    fillSky: 0x3b82f6,
    fillGround: 0x090d1a,
    fillIntensity: 0.72,
    rimColor: 0x818cf8,
    rimIntensity: 1.8,
    rimPos: [3.0, 2.0, -3.2],
  },
  studio: {
    bgHex: '#090f1d',
    fogHex: '#090f1d',
    keyColor: 0xffffff,
    keyIntensity: 2.5,
    keyPos: [2.5, 4.0, 3.5],
    fillSky: 0xbae6fd,
    fillGround: 0x1e293b,
    fillIntensity: 0.9,
    rimColor: 0x22d3ee,
    rimIntensity: 1.35,
    rimPos: [-3.2, 2.6, -2.6],
  },
};

function createStudioMaterial(materialId: StudioMaterialId, wireframe: boolean): THREE.MeshPhysicalMaterial {
  switch (materialId) {
    case 'skin':
      return new THREE.MeshPhysicalMaterial({
        color: 0xd69a82,
        roughness: 0.48,
        metalness: 0.0,
        sheen: 0.45,
        sheenRoughness: 0.6,
        sheenColor: new THREE.Color(0xffb49a),
        clearcoat: 0.06,
        wireframe,
      });
    case 'titanium':
      return new THREE.MeshPhysicalMaterial({
        color: 0xaab9ca,
        roughness: 0.22,
        metalness: 0.92,
        clearcoat: 0.35,
        clearcoatRoughness: 0.18,
        wireframe,
      });
    case 'gold_bronze':
      return new THREE.MeshPhysicalMaterial({
        color: 0xd4a45a,
        roughness: 0.28,
        metalness: 0.88,
        clearcoat: 0.3,
        clearcoatRoughness: 0.22,
        wireframe,
      });
    case 'ocean_crystal':
      return new THREE.MeshPhysicalMaterial({
        color: 0x38bdf8,
        roughness: 0.12,
        metalness: 0.08,
        transmission: wireframe ? 0 : 0.45,
        thickness: 0.9,
        ior: 1.52,
        clearcoat: 0.9,
        clearcoatRoughness: 0.08,
        emissive: new THREE.Color(0x032238),
        emissiveIntensity: 0.35,
        wireframe,
      });
    case 'ceramic':
    default:
      return new THREE.MeshPhysicalMaterial({
        color: 0xe2e8f0,
        roughness: 0.32,
        metalness: 0.04,
        clearcoat: 0.28,
        clearcoatRoughness: 0.25,
        wireframe,
      });
  }
}

export function ProceduralMeshViewport3D({
  mesh,
  hairStrands,
  skeletonJoints,
  avatarHeightM = 1.72,
  isAvatarMode = false,
  lightingPreset,
  materialId,
  fovYDeg,
  autoSpin,
  showWireframe,
  showSkeleton,
  showRuleOfThirds,
  handheldMotion,
  resetCameraTrigger,
  playbackCameraPose,
  onCameraTelemetrySample,
  onCanvasReady,
}: ProceduralMeshViewport3DProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);

  const sceneRefs = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    subjectGroup: THREE.Group;
    meshObj: THREE.Mesh | null;
    hairLines: THREE.LineSegments | null;
    skeletonGroup: THREE.Group | null;
    gridHelper: THREE.GridHelper;
    shadowFloor: THREE.Mesh;
    keyLight: THREE.DirectionalLight;
    fillLight: THREE.HemisphereLight;
    rimLight: THREE.DirectionalLight;
  } | null>(null);

  const propsRef = useRef({
    autoSpin,
    handheldMotion,
    playbackCameraPose,
    onCameraTelemetrySample,
  });
  propsRef.current = {
    autoSpin,
    handheldMotion,
    playbackCameraPose,
    onCameraTelemetrySample,
  };

  // Inicialización de escena Three.js WebGL PBR
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglFailed(true);
      return;
    }

    const width = Math.max(320, container.clientWidth || 540);
    const height = Math.max(240, container.clientHeight || 420);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.className = 'h-full w-full block cursor-grab active:cursor-grabbing outline-none';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);
    onCanvasReady?.(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglFailed(true);
    };
    const onContextRestored = () => setWebglFailed(false);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090f1d');
    scene.fog = new THREE.FogExp2('#090f1d', 0.065);

    const camera = new THREE.PerspectiveCamera(40, width / height, 0.05, 50);
    camera.position.set(1.45, 0.72, 2.35);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.065;
    controls.enablePan = true;
    controls.minDistance = 0.85;
    controls.maxDistance = 8.0;
    controls.target.set(0, 0, 0);

    const keyLight = new THREE.DirectionalLight(0xffffff, 2.5);
    keyLight.position.set(2.5, 4.0, 3.5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 0.5;
    keyLight.shadow.camera.far = 14;
    keyLight.shadow.camera.left = -2;
    keyLight.shadow.camera.right = 2;
    keyLight.shadow.camera.top = 2;
    keyLight.shadow.camera.bottom = -2;
    keyLight.shadow.bias = -0.0005;
    scene.add(keyLight);

    const fillLight = new THREE.HemisphereLight(0xbae6fd, 0x1e293b, 0.9);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0x22d3ee, 1.35);
    rimLight.position.set(-3.2, 2.6, -2.6);
    scene.add(rimLight);

    const subjectGroup = new THREE.Group();
    scene.add(subjectGroup);

    const gridHelper = new THREE.GridHelper(6, 12, 0x38bdf8, 0x1e293b);
    const gridMat = gridHelper.material;
    if (Array.isArray(gridMat)) {
      gridMat.forEach((m) => {
        m.transparent = true;
        m.opacity = 0.35;
      });
    } else {
      gridMat.transparent = true;
      gridMat.opacity = 0.35;
    }
    scene.add(gridHelper);

    const shadowFloor = new THREE.Mesh(
      new THREE.PlaneGeometry(10, 10),
      new THREE.ShadowMaterial({ opacity: 0.38 }),
    );
    shadowFloor.rotation.x = -Math.PI / 2;
    shadowFloor.receiveShadow = true;
    scene.add(shadowFloor);

    sceneRefs.current = {
      renderer,
      scene,
      camera,
      controls,
      subjectGroup,
      meshObj: null,
      hairLines: null,
      skeletonGroup: null,
      gridHelper,
      shadowFloor,
      keyLight,
      fillLight,
      rimLight,
    };

    const resizeObserver = new ResizeObserver((entries) => {
      const entry = entries[0];
      if (!entry) return;
      const w = Math.max(200, Math.floor(entry.contentRect.width));
      const h = Math.max(180, Math.floor(entry.contentRect.height));
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    });
    resizeObserver.observe(container);

    let rafId = 0;
    const startTime = performance.now();
    let sampleTick = 0;

    const animate = (now: number) => {
      const elapsed = (now - startTime) * 0.001;
      const cur = propsRef.current;

      if (cur.playbackCameraPose) {
        const dist = camera.position.distanceTo(controls.target) || 2.4;
        const yaw = cur.playbackCameraPose.yaw;
        const pitch = Math.max(-0.95, Math.min(0.95, cur.playbackCameraPose.pitch));
        camera.position.set(
          controls.target.x + Math.sin(yaw) * Math.cos(pitch) * dist,
          controls.target.y + Math.sin(pitch) * dist,
          controls.target.z + Math.cos(yaw) * Math.cos(pitch) * dist,
        );
        controls.autoRotate = false;
      } else {
        controls.autoRotate = cur.autoSpin;
        controls.autoRotateSpeed = 1.65;
      }

      controls.update();

      if (cur.handheldMotion && !cur.playbackCameraPose) {
        subjectGroup.position.y = Math.sin(elapsed * 1.3) * 0.008;
        subjectGroup.rotation.z = Math.sin(elapsed * 0.85) * 0.008;
      } else {
        subjectGroup.position.y = 0;
        subjectGroup.rotation.z = 0;
      }

      renderer.render(scene, camera);

      sampleTick += 1;
      if (cur.onCameraTelemetrySample && sampleTick % 3 === 0) {
        const offset = camera.position.clone().sub(controls.target);
        const yaw = Math.atan2(offset.x, offset.z);
        const horiz = Math.max(1e-4, Math.hypot(offset.x, offset.z));
        const pitch = Math.atan2(offset.y, horiz);
        cur.onCameraTelemetrySample({
          yaw,
          pitch,
          pos: [camera.position.x, camera.position.y, camera.position.z],
        });
      }

      rafId = requestAnimationFrame(animate);
    };

    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      resizeObserver.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      renderer.dispose();
      onCanvasReady?.(null);
      sceneRefs.current = null;
    };
  }, [onCanvasReady]);

  // Actualizar geometría 3D, cabello y esqueleto
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    if (refs.meshObj) {
      refs.subjectGroup.remove(refs.meshObj);
      refs.meshObj.geometry.dispose();
      if (Array.isArray(refs.meshObj.material)) {
        refs.meshObj.material.forEach((m) => m.dispose());
      } else {
        refs.meshObj.material.dispose();
      }
      refs.meshObj = null;
    }

    if (refs.hairLines) {
      refs.subjectGroup.remove(refs.hairLines);
      refs.hairLines.geometry.dispose();
      (refs.hairLines.material as THREE.Material).dispose();
      refs.hairLines = null;
    }

    if (refs.skeletonGroup) {
      refs.subjectGroup.remove(refs.skeletonGroup);
      refs.skeletonGroup.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments) {
          obj.geometry.dispose();
          if (Array.isArray(obj.material)) obj.material.forEach((m) => m.dispose());
          else obj.material.dispose();
        }
      });
      refs.skeletonGroup = null;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(mesh.vertices, 3));
    if (mesh.normals && mesh.normals.length === mesh.vertices.length) {
      geometry.setAttribute('normal', new THREE.BufferAttribute(mesh.normals, 3));
    } else {
      geometry.computeVertexNormals();
    }
    geometry.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    geometry.computeBoundingBox();

    const mat = createStudioMaterial(materialId, showWireframe);
    const meshObj = new THREE.Mesh(geometry, mat);
    meshObj.castShadow = true;
    meshObj.receiveShadow = true;
    refs.subjectGroup.add(meshObj);
    refs.meshObj = meshObj;

    const minY = geometry.boundingBox ? geometry.boundingBox.min.y : -0.8;
    const floorY = isAvatarMode ? -avatarHeightM * 0.5 : minY - 0.02;
    refs.gridHelper.position.y = floorY;
    refs.shadowFloor.position.y = floorY - 0.002;

    if (hairStrands && hairStrands.length > 0) {
      const segPts: number[] = [];
      for (const strand of hairStrands) {
        for (let i = 0; i < strand.length - 1; i++) {
          const a = strand[i];
          const b = strand[i + 1];
          segPts.push(a[0], a[1], a[2], b[0], b[1], b[2]);
        }
      }
      if (segPts.length > 0) {
        const hairGeo = new THREE.BufferGeometry();
        hairGeo.setAttribute('position', new THREE.Float32BufferAttribute(segPts, 3));
        const hairMat = new THREE.LineBasicMaterial({
          color: materialId === 'ocean_crystal' ? 0x67e8f9 : 0x3f2a1d,
          transparent: true,
          opacity: 0.85,
        });
        const hairLines = new THREE.LineSegments(hairGeo, hairMat);
        refs.subjectGroup.add(hairLines);
        refs.hairLines = hairLines;
      }
    }

    if (showSkeleton && skeletonJoints && skeletonJoints.length > 0) {
      const skelGroup = new THREE.Group();
      const yOff = -avatarHeightM * 0.5;
      const jointMap = new Map(
        skeletonJoints.map((j) => [j.name, new THREE.Vector3(j.position[0], j.position[1] + yOff, j.position[2])]),
      );

      const boneCoords: number[] = [];
      for (const j of skeletonJoints) {
        if (!j.parent) continue;
        const pChild = jointMap.get(j.name);
        const pParent = jointMap.get(j.parent);
        if (pChild && pParent) {
          boneCoords.push(pParent.x, pParent.y, pParent.z, pChild.x, pChild.y, pChild.z);
        }
      }
      if (boneCoords.length > 0) {
        const boneGeo = new THREE.BufferGeometry();
        boneGeo.setAttribute('position', new THREE.Float32BufferAttribute(boneCoords, 3));
        const boneMat = new THREE.LineBasicMaterial({ color: 0x38bdf8, depthTest: false });
        const boneLines = new THREE.LineSegments(boneGeo, boneMat);
        boneLines.renderOrder = 2;
        skelGroup.add(boneLines);
      }

      const jointGeo = new THREE.SphereGeometry(0.022, 10, 10);
      const jointMat = new THREE.MeshBasicMaterial({ color: 0xf8fafc, depthTest: false });
      for (const pos of jointMap.values()) {
        const dot = new THREE.Mesh(jointGeo, jointMat);
        dot.position.copy(pos);
        dot.renderOrder = 3;
        skelGroup.add(dot);
      }

      refs.subjectGroup.add(skelGroup);
      refs.skeletonGroup = skelGroup;
    }
  }, [mesh, hairStrands, skeletonJoints, avatarHeightM, isAvatarMode, materialId, showWireframe, showSkeleton]);

  // Actualizar iluminación física y ambiente
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    const cfg = LIGHTING_CONFIG[lightingPreset];
    refs.scene.background = new THREE.Color(cfg.bgHex);
    refs.scene.fog = new THREE.FogExp2(cfg.fogHex, 0.055);
    refs.keyLight.color.setHex(cfg.keyColor);
    refs.keyLight.intensity = cfg.keyIntensity;
    refs.keyLight.position.set(...cfg.keyPos);
    refs.fillLight.color.setHex(cfg.fillSky);
    refs.fillLight.groundColor.setHex(cfg.fillGround);
    refs.fillLight.intensity = cfg.fillIntensity;
    refs.rimLight.color.setHex(cfg.rimColor);
    refs.rimLight.intensity = cfg.rimIntensity;
    refs.rimLight.position.set(...cfg.rimPos);
  }, [lightingPreset]);

  // Actualizar distancia focal / FOV óptico real
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    refs.camera.fov = Math.max(18, Math.min(82, fovYDeg));
    refs.camera.updateProjectionMatrix();
  }, [fovYDeg]);

  // Reencuadrar cámara
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;
    const dist = isAvatarMode ? 2.65 : 2.15;
    refs.controls.target.set(0, isAvatarMode ? 0.05 : 0, 0);
    refs.camera.position.set(dist * 0.56, dist * 0.28, dist);
    refs.controls.update();
  }, [resetCameraTrigger, isAvatarMode]);

  if (webglFailed) {
    return (
      <div className="relative flex h-[420px] w-full flex-col items-center justify-center border border-slate-800 bg-[#040812] p-6 text-center">
        <p className="text-xs font-medium text-slate-200">{mesh.name}</p>
        <p className="mt-1 font-mono text-[11px] text-slate-400">
          {mesh.vertexCount} vértices · {mesh.triangleCount} triángulos (exportación lista en .STL / .OBJ / .glTF)
        </p>
      </div>
    );
  }

  return (
    <div className="relative h-[420px] w-full overflow-hidden border border-slate-800 bg-[#040812]">
      <div ref={containerRef} className="h-full w-full" />
      {showRuleOfThirds && (
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute bottom-0 left-1/3 top-0 w-px bg-sky-400/15" />
          <div className="absolute bottom-0 left-2/3 top-0 w-px bg-sky-400/15" />
          <div className="absolute left-0 right-0 top-1/3 h-px bg-sky-400/15" />
          <div className="absolute left-0 right-0 top-2/3 h-px bg-sky-400/15" />
        </div>
      )}
    </div>
  );
}
