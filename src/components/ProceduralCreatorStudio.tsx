import { ChangeEvent, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CheckCircle2,
  Circle,
  Download,
  Eye,
  Film,
  Image as ImageIcon,
  Layers,
  Music,
  Play,
  RotateCcw,
  RotateCw,
  Save,
  Sparkles,
  Square,
  Type,
  Upload,
  User,
  Users,
} from 'lucide-react';
import {
  auditMeshWatertightManifold,
  AvatarParametricSpec,
  BidirectionalGaldrRecorder,
  buildPresetSdf,
  buildWorldEntitySdf,
  BuiltinStencil2DId,
  CinemaSensorId,
  computeRealLensProjection,
  encodeSdfToSparse3dDct,
  exportMeshToGlbBinary,
  exportMeshToGltfJson,
  exportMeshToObj,
  exportMeshToStlAscii,
  extractIsoSurfaceMesh,
  FUTHORC_RUNE_FORCE_TABLE,
  generateBuiltin2DStencil,
  generateParametricAvatarAsset,
  inflate2DImageToWatertightMesh,
  ProceduralMeshData,
  ProceduralSculptPreset,
  Raster2DInput,
  synthesizeRunicWorldSculpture,
  UniversalArchetypeId,
  UniversalDomain,
  UniversalMaterialId,
  UniversalNodeParams,
  Vec3,
  WorldEntityKind,
} from '../core';
import type { LiquidMorphShape } from './LiquidBiopixelCanvas';
import {
  ProceduralMeshViewport3D,
  StudioLightingId,
  StudioMaterialId,
  ViewportCameraPose,
} from './ProceduralMeshViewport3D';

export interface CommunityAvatarSummary {
  id: string;
  name: string;
  role: string;
  personalityTrait: string;
  obligations: string[];
  build: 'masculine' | 'feminine' | 'neutral';
  heightM: number;
  vertexCount: number;
  triangleCount: number;
  hologramBytes: number;
  createdAtIso: string;
}

export type StudioCreatorMode = 'avatar' | 'object' | 'photo2d' | 'runes3d';

interface ProceduralCreatorStudioProps {
  savedAvatars: CommunityAvatarSummary[];
  onRefreshMemory: () => Promise<void> | void;
  onProjectToBiopixel: (shape: LiquidMorphShape, accentHex?: string, promptNote?: string) => void;
  onAddToUniversalComposer?: (payload: {
    name: string;
    domain: UniversalDomain;
    archetype: UniversalArchetypeId;
    material: UniversalMaterialId;
    params?: UniversalNodeParams;
  }) => void;
  activeMode?: StudioCreatorMode;
  onChangeMode?: (mode: StudioCreatorMode) => void;
  hideInternalHeader?: boolean;
}

type CreatorMode = StudioCreatorMode;
type LightingPresetId = StudioLightingId;
type SurfaceMaterialId = StudioMaterialId;

type ObjectCatalogItem =
  | { kind: 'sculpt'; id: ProceduralSculptPreset; label: string; subtitle: string; shapeHint: LiquidMorphShape; defaultMaterial: SurfaceMaterialId }
  | { kind: 'world'; id: WorldEntityKind; label: string; subtitle: string; shapeHint: LiquidMorphShape; defaultMaterial: SurfaceMaterialId };

const LIGHTING_PRESETS: Record<
  LightingPresetId,
  {
    label: string;
    keyDir: Vec3;
    accentHex: string;
    defaultFocalMm: number;
    defaultFStop: number;
  }
> = {
  sunlight: {
    label: 'Luz Solar',
    keyDir: [0.62, 0.72, 0.45],
    accentHex: '#38bdf8',
    defaultFocalMm: 35,
    defaultFStop: 5.6,
  },
  portrait: {
    label: 'Retrato Suave',
    keyDir: [0.48, 0.55, 0.68],
    accentHex: '#f59e0b',
    defaultFocalMm: 85,
    defaultFStop: 1.8,
  },
  deep_night: {
    label: 'Noche Profunda',
    keyDir: [-0.55, 0.76, 0.34],
    accentHex: '#818cf8',
    defaultFocalMm: 50,
    defaultFStop: 2.2,
  },
  studio: {
    label: 'Estudio Neutro',
    keyDir: [0.35, 0.65, 0.67],
    accentHex: '#22d3ee',
    defaultFocalMm: 50,
    defaultFStop: 4.0,
  },
};

const SURFACE_MATERIALS: Record<SurfaceMaterialId, { label: string }> = {
  skin: { label: 'Piel Natural' },
  ceramic: { label: 'Cerámica Mate' },
  titanium: { label: 'Titanio Pulido' },
  gold_bronze: { label: 'Bronce Da Vinci' },
  ocean_crystal: { label: 'Cristal Oceánico' },
};

const OBJECT_CATALOG: ObjectCatalogItem[] = [
  { kind: 'sculpt', id: 'davinci_dome', label: 'Cúpula Da Vinci', subtitle: 'Nervaduras áureas y óculo central', shapeHint: 'crystal', defaultMaterial: 'gold_bronze' },
  { kind: 'sculpt', id: 'golden_arch', label: 'Puente Autoportante', subtitle: 'Arco portante con dovela clave', shapeHint: 'torus', defaultMaterial: 'ceramic' },
  { kind: 'sculpt', id: 'helix_column', label: 'Columna Helicoidal', subtitle: 'Fuste estriado con torsión áurea', shapeHint: 'crystal', defaultMaterial: 'gold_bronze' },
  { kind: 'sculpt', id: 'monolith', label: 'Monolito Esculpido', subtitle: 'Bloque tallado continuo', shapeHint: 'crystal', defaultMaterial: 'titanium' },
  { kind: 'sculpt', id: 'organic_torus', label: 'Toroide Orgánico', subtitle: 'Anillo fluido fusionado', shapeHint: 'torus', defaultMaterial: 'ocean_crystal' },
  { kind: 'sculpt', id: 'alpine_rock', label: 'Roca Alpina', subtitle: 'Relieve natural de montaña', shapeHint: 'terrain', defaultMaterial: 'ceramic' },
  { kind: 'world', id: 'golden_tree', label: 'Árbol Áureo (4.5 m)', subtitle: 'Copa y ramas proporcionales', shapeHint: 'terrain', defaultMaterial: 'ceramic' },
  { kind: 'world', id: 'building_shell', label: 'Pabellón Base (6×3.2 m)', subtitle: 'Estructura con vano de acceso', shapeHint: 'crystal', defaultMaterial: 'ceramic' },
  { kind: 'world', id: 'terrain_plot', label: 'Parcela Terreno (64 m)', subtitle: 'Relieve ondulatorio continuo', shapeHint: 'terrain', defaultMaterial: 'ocean_crystal' },
  { kind: 'world', id: 'forged_tool', label: 'Herramienta Forjada', subtitle: 'Perfil simétrico de mano', shapeHint: 'crystal', defaultMaterial: 'titanium' },
];

const STENCIL_OPTIONS: { id: BuiltinStencil2DId; label: string }[] = [
  { id: 'emblem', label: 'Emblema Heráldico' },
  { id: 'delta_ship', label: 'Nave Delta' },
  { id: 'botanical_leaf', label: 'Hoja Botánica' },
  { id: 'citadel', label: 'Ciudadela' },
  { id: 'rune_key', label: 'Llave Maestra' },
];

const AVATAR_TEMPLATES: AvatarParametricSpec[] = [
  {
    name: 'Elena Vance',
    role: 'Arquitecta Áurea',
    personalityTrait: 'Metódica y creativa',
    obligations: ['Trazar cúpula armónica', 'Calibrar lentes', 'Coordinar taller'],
    heightM: 1.72,
    build: 'feminine',
    musculature: 0.35,
    weightFactor: 0.32,
    ageFactor: 0.25,
    armRaiseDeg: 14,
    hairLengthM: 0.32,
    hairFrizz: 0.22,
    seed: 137,
  },
  {
    name: 'Mateo Solís',
    role: 'Guardián de Biosfera',
    personalityTrait: 'Protector y sereno',
    obligations: ['Supervisar cultivos', 'Mantener drenaje hídrico', 'Patrulla norte'],
    heightM: 1.84,
    build: 'masculine',
    musculature: 0.68,
    weightFactor: 0.45,
    ageFactor: 0.38,
    armRaiseDeg: 8,
    hairLengthM: 0.12,
    hairFrizz: 0.35,
    seed: 251,
  },
  {
    name: 'Nora Kai',
    role: 'Exploradora de Terreno',
    personalityTrait: 'Ágil y observadora',
    obligations: ['Cartografiar valles', 'Recolectar muestras', 'Reportar clima'],
    heightM: 1.66,
    build: 'neutral',
    musculature: 0.48,
    weightFactor: 0.28,
    ageFactor: 0.18,
    armRaiseDeg: 28,
    hairLengthM: 0.22,
    hairFrizz: 0.55,
    seed: 409,
  },
];

function triggerTextDownload(fileName: string, content: string, mimeType = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function triggerBinaryDownload(fileName: string, bytes: Uint8Array, mimeType: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function normalizeVec3(v: Vec3): Vec3 {
  const len = Math.max(1e-6, Math.hypot(v[0], v[1], v[2]));
  return [v[0] / len, v[1] / len, v[2] / len];
}

function playHarmonicSequenceAudio(freqsHz: number[]): void {
  if (typeof window === 'undefined') return;
  const AudioCtx =
    window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return;

  const ctx = new AudioCtx();
  const now = ctx.currentTime;
  const slice = freqsHz.slice(0, 6);
  slice.forEach((hz, idx) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(hz, now + idx * 0.14);
    gain.gain.setValueAtTime(0.001, now + idx * 0.14);
    gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.14 + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.0005, now + idx * 0.14 + 0.55);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now + idx * 0.14);
    osc.stop(now + idx * 0.14 + 0.58);
  });
  setTimeout(() => {
    void ctx.close();
  }, 1500);
}

export function ProceduralCreatorStudio({
  savedAvatars,
  onRefreshMemory,
  onProjectToBiopixel,
  onAddToUniversalComposer,
  activeMode,
  onChangeMode,
  hideInternalHeader = false,
}: ProceduralCreatorStudioProps) {
  const [internalMode, setInternalMode] = useState<CreatorMode>(activeMode ?? 'avatar');
  const creatorMode = activeMode ?? internalMode;

  const setCreatorMode = (nextMode: CreatorMode) => {
    setInternalMode(nextMode);
    onChangeMode?.(nextMode);
  };

  // 1. Estado de Avatar
  const [avatarSpec, setAvatarSpec] = useState<AvatarParametricSpec>(AVATAR_TEMPLATES[0]);
  const [obligationsText, setObligationsText] = useState(AVATAR_TEMPLATES[0].obligations.join(', '));
  const [isSavingAvatar, setIsSavingAvatar] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<string | null>(null);

  // 2. Estado de Objetos, Arquitectura Da Vinci y Entidades de Mundo
  const [selectedObjectIdx, setSelectedObjectIdx] = useState(0);
  const [meshResolution, setMeshResolution] = useState<12 | 16 | 20>(16);
  const [sculptTwist, setSculptTwist] = useState<number>(0.9);
  const [sculptRibs, setSculptRibs] = useState<number>(8);
  const [sculptPhiScale, setSculptPhiScale] = useState<number>(1.0);

  // 3. Estado Foto 2D -> 3D Estanco
  const [stencilId, setStencilId] = useState<BuiltinStencil2DId>('emblem');
  const [uploadedRaster, setUploadedRaster] = useState<Raster2DInput | null>(null);
  const [uploadedLabel, setUploadedLabel] = useState<string | null>(null);
  const [extrudeDepthM, setExtrudeDepthM] = useState(0.22);
  const [silhouetteThreshold, setSilhouetteThreshold] = useState(0.16);

  // 4. Estado Texto / Runas -> 3D + Música + Grabador Bidireccional (.galdr.json)
  const [runesPrompt, setRunesPrompt] = useState('ᚠᚩᚱᚳ HELIX SOL');
  const galdrRecorderRef = useRef<BidirectionalGaldrRecorder>(new BidirectionalGaldrRecorder(128, 128, 60));
  const [isGaldrRecording, setIsGaldrRecording] = useState(false);
  const [isGaldrPlaying, setIsGaldrPlaying] = useState(false);
  const [galdrDirection, setGaldrDirection] = useState<1 | -1>(1);
  const [galdrFramesCount, setGaldrFramesCount] = useState(0);
  const [galdrPlayIndex, setGaldrPlayIndex] = useState(0);
  const [playbackCameraPose, setPlaybackCameraPose] = useState<ViewportCameraPose | null>(null);

  // 5. Cámara Física + Iluminación
  const [sensorId, setSensorId] = useState<CinemaSensorId>('super35');
  const [lightingPreset, setLightingPreset] = useState<LightingPresetId>('portrait');
  const [materialId, setMaterialId] = useState<SurfaceMaterialId>('skin');
  const [focalLengthMm, setFocalLengthMm] = useState<number>(85);
  const [fStop, setFStop] = useState<number>(1.8);
  const [autoFrameRuleOfThirds, setAutoFrameRuleOfThirds] = useState(true);
  const [handheldCamera, setHandheldCamera] = useState(true);
  const [temporalCinemaMode, setTemporalCinemaMode] = useState(true);

  // 6. Estado del Visor 3D GPU (Three.js PBR)
  const viewportCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveCameraPoseRef = useRef<{ yaw: number; pitch: number; pos: [number, number, number] }>({
    yaw: 0.42,
    pitch: 0.22,
    pos: [1.45, 0.72, 2.35],
  });
  const galdrTickCounterRef = useRef(0);
  const [resetCameraTrigger, setResetCameraTrigger] = useState(0);
  const [autoSpin, setAutoSpin] = useState(true);
  const [showWireframe, setShowWireframe] = useState(false);
  const [showSkeleton, setShowSkeleton] = useState(false);

  const currentObjectMetaForMaterial = OBJECT_CATALOG[selectedObjectIdx] ?? OBJECT_CATALOG[0];

  useEffect(() => {
    if (creatorMode === 'avatar') setMaterialId('skin');
    else if (creatorMode === 'object') setMaterialId(currentObjectMetaForMaterial.defaultMaterial);
    else if (creatorMode === 'photo2d') setMaterialId('titanium');
    else setMaterialId('ocean_crystal');
  }, [creatorMode, currentObjectMetaForMaterial.defaultMaterial]);

  const activeSpecWithObligations = useMemo<AvatarParametricSpec>(() => {
    const parsedObligations = obligationsText
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 6);
    return {
      ...avatarSpec,
      obligations: parsedObligations.length > 0 ? parsedObligations : ['Explorar entorno'],
    };
  }, [avatarSpec, obligationsText]);

  const avatarAsset = useMemo(
    () =>
      creatorMode === 'avatar'
        ? generateParametricAvatarAsset(activeSpecWithObligations, meshResolution)
        : null,
    [creatorMode, activeSpecWithObligations, meshResolution],
  );

  const currentObjectMeta = OBJECT_CATALOG[selectedObjectIdx] ?? OBJECT_CATALOG[0];

  const objectAsset = useMemo(() => {
    if (creatorMode !== 'object') return null;
    const sdf =
      currentObjectMeta.kind === 'sculpt'
        ? buildPresetSdf(currentObjectMeta.id, {
            twist: sculptTwist,
            ribCount: sculptRibs,
            goldenScale: sculptPhiScale,
          })
        : buildWorldEntitySdf(currentObjectMeta.id, 137);
    const mesh = extractIsoSurfaceMesh(sdf, 1.0, meshResolution, `helix_${currentObjectMeta.id}`);
    const compact = encodeSdfToSparse3dDct(sdf, 12, 256, 1.0, 137);
    const tradRefBytes = 35 * 1024 * 1024;
    const compressionRatioPct = Number(((1 - compact.estimatedRamBytes / tradRefBytes) * 100).toFixed(4));
    const manifoldAudit = auditMeshWatertightManifold(mesh);
    return { mesh, compact, compressionRatioPct, manifoldAudit };
  }, [creatorMode, currentObjectMeta, meshResolution, sculptTwist, sculptRibs, sculptPhiScale]);

  const photo2dAsset = useMemo(() => {
    if (creatorMode !== 'photo2d') return null;
    const raster = uploadedRaster ?? generateBuiltin2DStencil(stencilId, 28);
    const slug = uploadedLabel
      ? uploadedLabel.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9]+/g, '_')
      : stencilId;
    return inflate2DImageToWatertightMesh(
      raster.luminance,
      raster.width,
      raster.height,
      extrudeDepthM,
      silhouetteThreshold,
      `helix_${slug}`,
    );
  }, [creatorMode, uploadedRaster, uploadedLabel, stencilId, extrudeDepthM, silhouetteThreshold]);

  const runicAsset = useMemo(() => {
    if (creatorMode !== 'runes3d') return null;
    return synthesizeRunicWorldSculpture(runesPrompt, meshResolution);
  }, [creatorMode, runesPrompt, meshResolution]);

  const activeMesh: ProceduralMeshData = avatarAsset
    ? avatarAsset.mesh
    : objectAsset
      ? objectAsset.mesh
      : photo2dAsset
        ? photo2dAsset.mesh
        : runicAsset!.mesh;

  const activeAudit = useMemo(() => {
    if (photo2dAsset) return photo2dAsset.audit;
    if (objectAsset) return objectAsset.manifoldAudit;
    if (runicAsset) return runicAsset.manifoldAudit;
    return auditMeshWatertightManifold(activeMesh);
  }, [photo2dAsset, objectAsset, runicAsset, activeMesh]);

  const activeCompactBytes = avatarAsset
    ? avatarAsset.hologram4Kb.estimatedRamBytes
    : objectAsset
      ? objectAsset.compact.estimatedRamBytes
      : Math.min(4096, Math.max(384, Math.round(activeMesh.vertexCount * 6)));

  const activeCompressionPct = avatarAsset
    ? avatarAsset.compressionRatioPct
    : objectAsset
      ? objectAsset.compressionRatioPct
      : Number(((1 - activeCompactBytes / (35 * 1024 * 1024)) * 100).toFixed(4));

  const lensProjection = useMemo(
    () => computeRealLensProjection(sensorId, focalLengthMm),
    [sensorId, focalLengthMm],
  );

  // Grabación / Reproducción Bidireccional .galdr.json sincronizada con el visor Three.js
  useEffect(() => {
    if (!isGaldrRecording && !isGaldrPlaying) {
      setPlaybackCameraPose(null);
      return;
    }
    const startSec = performance.now() / 1000;
    const timer = window.setInterval(() => {
      galdrTickCounterRef.current += 1;
      const elapsed = performance.now() / 1000 - startSec;
      if (isGaldrPlaying && galdrRecorderRef.current.sequence.tramas.length > 0) {
        const kf = galdrRecorderRef.current.stepPlayback();
        if (kf) {
          setPlaybackCameraPose({ pitch: kf.cr[0], yaw: kf.cr[1], roll: kf.cr[2] });
          setGaldrPlayIndex(galdrRecorderRef.current.currentIndex);
        }
      }
      if (isGaldrRecording) {
        const lightDir = normalizeVec3(LIGHTING_PRESETS[lightingPreset].keyDir);
        const pose = liveCameraPoseRef.current;
        const activeRuneId =
          runicAsset?.sequence[galdrTickCounterRef.current % Math.max(1, runicAsset.sequence.length)]?.index ?? 1;
        galdrRecorderRef.current.recordFrame({
          t: Number(elapsed.toFixed(3)),
          r: activeRuneId,
          rms: Number((0.45 + 0.25 * Math.sin(elapsed * 3.0)).toFixed(3)),
          cp: [
            Number(pose.pos[0].toFixed(3)),
            Number(pose.pos[1].toFixed(3)),
            Number(pose.pos[2].toFixed(3)),
          ],
          cr: [Number(pose.pitch.toFixed(4)), Number(pose.yaw.toFixed(4)), 0],
          ld: [Number(lightDir[0].toFixed(3)), Number(lightDir[1].toFixed(3)), Number(lightDir[2].toFixed(3))],
        });
        if (galdrRecorderRef.current.sequence.tramas.length > 720) {
          setIsGaldrRecording(false);
        }
        setGaldrFramesCount(galdrRecorderRef.current.sequence.tramas.length);
      }
    }, 33);
    return () => window.clearInterval(timer);
  }, [isGaldrRecording, isGaldrPlaying, lightingPreset, runicAsset]);

  const handleCapturePng = () => {
    const canvas = viewportCanvasRef.current;
    if (!canvas) return;
    const dataUrl = canvas.toDataURL('image/png');
    const anchor = document.createElement('a');
    anchor.href = dataUrl;
    anchor.download = `${activeMesh.name || 'helix_estudio'}.png`;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  };

  const handleUploadImage2D = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result ?? '');
      const img = new Image();
      img.onload = () => {
        const size = 28;
        const c = document.createElement('canvas');
        c.width = size;
        c.height = size;
        const cctx = c.getContext('2d');
        if (!cctx) return;
        cctx.fillStyle = '#000000';
        cctx.fillRect(0, 0, size, size);
        cctx.drawImage(img, 1, 1, size - 2, size - 2);
        const raw = cctx.getImageData(0, 0, size, size).data;
        const lum = new Float32Array(size * size);
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            const p = (y * size + x) * 4;
            const alpha = raw[p + 3] / 255;
            const luma = (0.299 * raw[p] + 0.587 * raw[p + 1] + 0.114 * raw[p + 2]) / 255;
            lum[y * size + x] = x === 0 || y === 0 || x === size - 1 || y === size - 1 ? 0 : luma * alpha;
          }
        }
        setUploadedRaster({ width: size, height: size, luminance: lum });
        setUploadedLabel(file.name);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const applyLightingPreset = (id: LightingPresetId) => {
    setLightingPreset(id);
    setFocalLengthMm(LIGHTING_PRESETS[id].defaultFocalMm);
    setFStop(LIGHTING_PRESETS[id].defaultFStop);
  };

  const handleSaveAvatar = async () => {
    if (!avatarAsset || isSavingAvatar) return;
    setIsSavingAvatar(true);
    setSaveFeedback(null);
    try {
      const res = await fetch('/api/evolution/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'avatar',
          payload: {
            name: activeSpecWithObligations.name,
            role: activeSpecWithObligations.role,
            personalityTrait: activeSpecWithObligations.personalityTrait,
            obligations: activeSpecWithObligations.obligations,
            build: activeSpecWithObligations.build,
            heightM: activeSpecWithObligations.heightM,
            vertexCount: avatarAsset.mesh.vertexCount,
            triangleCount: avatarAsset.mesh.triangleCount,
            hologramBytes: avatarAsset.hologram4Kb.estimatedRamBytes,
          },
        }),
      });
      if (res.ok) {
        setSaveFeedback(`${activeSpecWithObligations.name} guardado en tu comunidad persistente.`);
        await onRefreshMemory();
      } else {
        setSaveFeedback('No se pudo guardar el perfil en este momento.');
      }
    } catch {
      setSaveFeedback('Error de red al guardar el perfil.');
    } finally {
      setIsSavingAvatar(false);
    }
  };

  const baseFileName = activeMesh.name || 'modelo_helix';

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {!hideInternalHeader && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-800 bg-[#0b111e] px-4 py-3">
          <div>
            <h3 className="text-sm font-semibold text-white">Estudio 3D Procedural, Cine y Foto a 3D</h3>
            <p className="text-xs text-slate-400">
              Avatares con identidad, arquitectura del mundo, conversión de imagen 2D a pieza 3D imprimible y esculturas musicales.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 border border-slate-800 bg-[#05080f] p-1">
            {(
              [
                { id: 'avatar', label: 'Avatares', icon: User },
                { id: 'object', label: 'Objetos y Mundo', icon: Layers },
                { id: 'photo2d', label: 'Foto 2D → 3D', icon: ImageIcon },
                { id: 'runes3d', label: 'Texto y Runas → 3D', icon: Type },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = creatorMode === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setCreatorMode(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium ${
                    active
                      ? 'border border-sky-500/50 bg-sky-500/15 text-sky-200'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-12">
        {/* Columna izquierda: Visor Cinematográfico + Exportación */}
        <div className="space-y-4 lg:col-span-6">
          <div className="border border-slate-800 bg-[#0b111e] p-3 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-medium text-slate-200">
                Visor 3D PBR (arrastra para rotar, rueda para zoom)
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setAutoSpin((v) => !v)}
                  className={`inline-flex items-center gap-1 border px-2 py-1 text-[11px] ${
                    autoSpin
                      ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                      : 'border-slate-700 bg-[#05080f] text-slate-400'
                  }`}
                >
                  <RotateCw className="h-3 w-3" />
                  <span>Giro</span>
                </button>
                <button
                  type="button"
                  onClick={() => setResetCameraTrigger((n) => n + 1)}
                  className="inline-flex items-center gap-1 border border-slate-700 bg-[#05080f] px-2 py-1 text-[11px] text-slate-300 hover:border-sky-500/50"
                >
                  <RotateCcw className="h-3 w-3" />
                  <span>Centrar</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowWireframe((v) => !v)}
                  className={`inline-flex items-center gap-1 border px-2 py-1 text-[11px] ${
                    showWireframe
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                      : 'border-slate-700 bg-[#05080f] text-slate-400'
                  }`}
                >
                  <Eye className="h-3 w-3" />
                  <span>Malla</span>
                </button>
                {creatorMode === 'avatar' && (
                  <button
                    type="button"
                    onClick={() => setShowSkeleton((v) => !v)}
                    className={`inline-flex items-center gap-1 border px-2 py-1 text-[11px] ${
                      showSkeleton
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                        : 'border-slate-700 bg-[#05080f] text-slate-400'
                    }`}
                  >
                    <span>Esqueleto</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleCapturePng}
                  className="inline-flex items-center gap-1 border border-slate-700 bg-[#05080f] px-2 py-1 text-[11px] text-slate-200 hover:border-sky-500/50"
                >
                  <Camera className="h-3 w-3 text-sky-300" />
                  <span>PNG</span>
                </button>
              </div>
            </div>

            <ProceduralMeshViewport3D
              mesh={activeMesh}
              hairStrands={avatarAsset?.hairStrands}
              skeletonJoints={avatarAsset?.proportions.joints}
              avatarHeightM={avatarSpec.heightM}
              isAvatarMode={creatorMode === 'avatar'}
              lightingPreset={lightingPreset}
              materialId={materialId}
              fovYDeg={lensProjection.fovYDeg}
              autoSpin={autoSpin}
              showWireframe={showWireframe}
              showSkeleton={showSkeleton}
              showRuleOfThirds={creatorMode === 'avatar' && autoFrameRuleOfThirds}
              handheldMotion={handheldCamera}
              resetCameraTrigger={resetCameraTrigger}
              playbackCameraPose={playbackCameraPose}
              onCameraTelemetrySample={(pose) => {
                liveCameraPoseRef.current = pose;
              }}
              onCanvasReady={(canvas) => {
                viewportCanvasRef.current = canvas;
              }}
            />

            {/* Ficha limpia de especificaciones sin fórmulas */}
            <div className="grid grid-cols-2 gap-2 border border-slate-800 bg-[#05080f] p-2.5 text-[11px] sm:grid-cols-4">
              <div>
                <div className="text-slate-500">Escala real</div>
                <div className="font-mono tabular-nums text-slate-100">
                  {creatorMode === 'avatar'
                    ? `${avatarSpec.heightM.toFixed(2)} m`
                    : creatorMode === 'object'
                      ? currentObjectMeta.label.includes('(')
                        ? currentObjectMeta.label.split('(')[1].replace(')', '')
                        : `${(1.6 * sculptPhiScale).toFixed(2)} m`
                      : `${activeAudit.estimatedVolumeCm3} cm³`}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Vértices / Caras</div>
                <div className="font-mono tabular-nums text-slate-100">
                  {activeMesh.vertexCount} / {activeMesh.triangleCount}
                </div>
              </div>
              <div>
                <div className="text-slate-500">Peso en memoria</div>
                <div className="font-mono tabular-nums text-emerald-300">
                  {(activeCompactBytes / 1024).toFixed(2)} KB
                </div>
              </div>
              <div>
                <div className="text-slate-500">Imprimibilidad</div>
                <div className="font-mono tabular-nums text-sky-300">
                  {activeAudit.isWatertight
                    ? 'Estanca · 0 huecos'
                    : `${activeAudit.openBoundaryEdges} bordes · ${activeCompressionPct.toFixed(1)}% ahorro`}
                </div>
              </div>
            </div>

            {/* Descarga directa en estándares 3D + Proyección */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => triggerTextDownload(`${baseFileName}.obj`, exportMeshToObj(activeMesh))}
                className="inline-flex items-center gap-1.5 border border-slate-700 bg-[#05080f] px-3 py-1.5 text-xs text-slate-200 hover:border-sky-500/50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>.OBJ</span>
              </button>
              <button
                type="button"
                onClick={() => triggerTextDownload(`${baseFileName}.stl`, exportMeshToStlAscii(activeMesh))}
                className="inline-flex items-center gap-1.5 border border-slate-700 bg-[#05080f] px-3 py-1.5 text-xs text-slate-200 hover:border-sky-500/50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>.STL (Impresión)</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerTextDownload(
                    `${baseFileName}.gltf`,
                    exportMeshToGltfJson(activeMesh),
                    'model/gltf+json',
                  )
                }
                className="inline-flex items-center gap-1.5 border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
              >
                <Download className="h-3.5 w-3.5" />
                <span>.glTF 2.0</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  const pbrMap: Record<SurfaceMaterialId, { rgba: [number, number, number, number]; m: number; r: number }> = {
                    skin: { rgba: [0.84, 0.6, 0.51, 1], m: 0.0, r: 0.48 },
                    ceramic: { rgba: [0.89, 0.91, 0.94, 1], m: 0.04, r: 0.32 },
                    titanium: { rgba: [0.67, 0.73, 0.79, 1], m: 0.92, r: 0.22 },
                    gold_bronze: { rgba: [0.83, 0.64, 0.35, 1], m: 0.88, r: 0.28 },
                    ocean_crystal: { rgba: [0.22, 0.74, 0.97, 1], m: 0.08, r: 0.14 },
                  };
                  const matCfg = pbrMap[materialId];
                  const glbBytes = exportMeshToGlbBinary(activeMesh, {
                    baseColorRgba: matCfg.rgba,
                    metallic: matCfg.m,
                    roughness: matCfg.r,
                    includeSkeletonAnim: true,
                    materialName: `Helix_${materialId}`,
                  });
                  triggerBinaryDownload(`${baseFileName}.glb`, glbBytes, 'model/gltf-binary');
                }}
                className="inline-flex items-center gap-1.5 border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25"
              >
                <Download className="h-3.5 w-3.5" />
                <span>.GLB (Roblox/UE)</span>
              </button>
              {onAddToUniversalComposer && (creatorMode === 'avatar' || (creatorMode === 'object' && currentObjectMeta.id !== 'terrain_plot' && currentObjectMeta.id !== 'orbital_pod')) && (
                <button
                  type="button"
                  onClick={() => {
                    if (creatorMode === 'avatar') {
                      onAddToUniversalComposer({
                        name: activeSpecWithObligations.name,
                        domain: 'avatar',
                        archetype: 'avatar_guardian',
                        material: materialId,
                        params: {
                          avatarBuild: activeSpecWithObligations.build,
                          avatarHeightM: activeSpecWithObligations.heightM,
                        },
                      });
                    } else {
                      const archMap: Record<string, UniversalArchetypeId> = {
                        davinci_dome: 'davinci_dome',
                        golden_arch: 'golden_arch',
                        helix_column: 'helix_column',
                        monolith: 'monolith',
                        organic_torus: 'organic_torus',
                        alpine_rock: 'alpine_rock',
                        golden_tree: 'golden_tree',
                        building_shell: 'building_shell',
                        forged_tool: 'forged_tool',
                      };
                      const mapped = archMap[currentObjectMeta.id] ?? 'monolith';
                      onAddToUniversalComposer({
                        name: currentObjectMeta.label.split('(')[0].trim(),
                        domain: currentObjectMeta.kind === 'sculpt' ? 'architecture' : 'science',
                        archetype: mapped,
                        material: materialId,
                        params: {
                          twist: sculptTwist,
                          ribCount: sculptRibs,
                          goldenScale: sculptPhiScale,
                        },
                      });
                    }
                  }}
                  className="inline-flex items-center gap-1.5 border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25"
                >
                  <Layers className="h-3.5 w-3.5" />
                  <span>Añadir al Compositor</span>
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  onProjectToBiopixel(
                    creatorMode === 'avatar'
                      ? 'quantum_bloch'
                      : creatorMode === 'object'
                        ? currentObjectMeta.shapeHint
                        : 'crystal',
                    LIGHTING_PRESETS[lightingPreset].accentHex,
                    creatorMode === 'avatar'
                      ? `Avatar ${activeSpecWithObligations.name} (${activeSpecWithObligations.role})`
                      : creatorMode === 'photo2d'
                        ? `Pieza 3D desde ${uploadedLabel ?? stencilId}`
                        : creatorMode === 'runes3d'
                          ? `Tótem acústico ${runesPrompt}`
                          : `Objeto ${currentObjectMeta.label}`,
                  )
                }
                className="inline-flex flex-1 items-center justify-center gap-1.5 bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Proyectar en Escenario 3D</span>
              </button>
            </div>
          </div>

          {/* Control de Cámara de Cine, Sensor y Modo Película */}
          <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                <Camera className="h-3.5 w-3.5 text-sky-300" />
                <span>Cámara de Cine e Iluminación</span>
              </div>
              <span className="font-mono tabular-nums text-[11px] text-slate-400">
                {lensProjection.sensorId === 'super35' ? 'Super 35mm' : 'Full Frame'} · {lensProjection.fovXDeg.toFixed(0)}° · {focalLengthMm}mm · f/{fStop.toFixed(1)}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {(Object.keys(LIGHTING_PRESETS) as LightingPresetId[]).map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => applyLightingPreset(id)}
                  className={`border px-2.5 py-1.5 text-[11px] font-medium ${
                    lightingPreset === id
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                      : 'border-slate-700 bg-[#05080f] text-slate-300'
                  }`}
                >
                  {LIGHTING_PRESETS[id].label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                  <span>Distancia focal</span>
                  <span className="font-mono tabular-nums text-slate-200">{focalLengthMm} mm</span>
                </div>
                <input
                  type="range"
                  min={24}
                  max={135}
                  step={1}
                  value={focalLengthMm}
                  onChange={(e) => setFocalLengthMm(Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
              </div>
              <div>
                <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                  <span>Apertura de lente</span>
                  <span className="font-mono tabular-nums text-slate-200">f/{fStop.toFixed(1)}</span>
                </div>
                <input
                  type="range"
                  min={1.4}
                  max={11}
                  step={0.2}
                  value={fStop}
                  onChange={(e) => setFStop(Number(e.target.value))}
                  className="w-full accent-sky-400"
                />
              </div>
            </div>

            {/* Opciones cinematográficas naturales sin tecnicismos */}
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSensorId((s) => (s === 'super35' ? 'full_frame' : 'super35'))}
                className="border border-slate-700 bg-[#05080f] px-2.5 py-1 text-slate-200 hover:border-sky-500/50"
              >
                Formato: {sensorId === 'super35' ? 'Cine Super 35mm' : 'Full Frame 35mm'}
              </button>
              <button
                type="button"
                onClick={() => setTemporalCinemaMode((v) => !v)}
                className={`inline-flex items-center gap-1 border px-2.5 py-1 ${
                  temporalCinemaMode
                    ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                    : 'border-slate-700 bg-[#05080f] text-slate-400'
                }`}
              >
                <Film className="h-3 w-3" />
                <span>Película Suave y Grano</span>
              </button>
              <button
                type="button"
                onClick={() => setHandheldCamera((v) => !v)}
                className={`border px-2.5 py-1 ${
                  handheldCamera
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                    : 'border-slate-700 bg-[#05080f] text-slate-400'
                }`}
              >
                <span>Pulso de Operador</span>
              </button>
              {creatorMode === 'avatar' && (
                <button
                  type="button"
                  onClick={() => setAutoFrameRuleOfThirds((v) => !v)}
                  className={`border px-2.5 py-1 ${
                    autoFrameRuleOfThirds
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                      : 'border-slate-700 bg-[#05080f] text-slate-400'
                  }`}
                >
                  <span>Encuadre Automático</span>
                </button>
              )}
            </div>

            <div>
              <label className="mb-1 block text-[11px] text-slate-400">Acabado de superficie</label>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
                {(Object.keys(SURFACE_MATERIALS) as SurfaceMaterialId[]).map((matKey) => (
                  <button
                    key={matKey}
                    type="button"
                    onClick={() => setMaterialId(matKey)}
                    className={`border px-2 py-1.5 text-[11px] ${
                      materialId === matKey
                        ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                        : 'border-slate-700 bg-[#05080f] text-slate-300'
                    }`}
                  >
                    {SURFACE_MATERIALS[matKey].label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Columna derecha: Panel específico del modo activo + Comunidad */}
        <div className="space-y-4 lg:col-span-6">
          {creatorMode === 'avatar' && (
            <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <span className="text-xs font-semibold text-white">Identidad, Cuerpo y Obligaciones</span>
                <div className="flex flex-wrap gap-1">
                  {AVATAR_TEMPLATES.map((tpl) => (
                    <button
                      key={tpl.name}
                      type="button"
                      onClick={() => {
                        setAvatarSpec(tpl);
                        setObligationsText(tpl.obligations.join(', '));
                        setSaveFeedback(null);
                      }}
                      className="border border-slate-700 bg-[#05080f] px-2 py-1 text-[11px] text-slate-300 hover:border-sky-500/50 hover:text-white"
                    >
                      {tpl.name.split(' ')[0]}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 text-xs">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Nombre del avatar</label>
                  <input
                    type="text"
                    value={avatarSpec.name}
                    onChange={(e) => setAvatarSpec((s) => ({ ...s, name: e.target.value }))}
                    className="w-full border border-slate-700 bg-[#05080f] px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Rol en la comunidad</label>
                  <input
                    type="text"
                    value={avatarSpec.role}
                    onChange={(e) => setAvatarSpec((s) => ({ ...s, role: e.target.value }))}
                    className="w-full border border-slate-700 bg-[#05080f] px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 text-xs">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Rasgo de carácter</label>
                  <input
                    type="text"
                    value={avatarSpec.personalityTrait}
                    onChange={(e) => setAvatarSpec((s) => ({ ...s, personalityTrait: e.target.value }))}
                    className="w-full border border-slate-700 bg-[#05080f] px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Complexión base</label>
                  <div className="grid grid-cols-3 gap-1">
                    {(
                      [
                        { id: 'feminine', label: 'Femenina' },
                        { id: 'masculine', label: 'Masculina' },
                        { id: 'neutral', label: 'Neutral' },
                      ] as const
                    ).map((b) => (
                      <button
                        key={b.id}
                        type="button"
                        onClick={() => setAvatarSpec((s) => ({ ...s, build: b.id }))}
                        className={`border py-1.5 text-[11px] ${
                          avatarSpec.build === b.id
                            ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                            : 'border-slate-700 bg-[#05080f] text-slate-300'
                        }`}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-slate-400">
                  Obligaciones y tareas diarias (separadas por coma)
                </label>
                <input
                  type="text"
                  value={obligationsText}
                  onChange={(e) => setObligationsText(e.target.value)}
                  className="w-full border border-slate-700 bg-[#05080f] px-2.5 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2 text-xs">
                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                    <span>Estatura</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {avatarSpec.heightM.toFixed(2)} m
                    </span>
                  </div>
                  <input
                    type="range"
                    min={1.45}
                    max={2.1}
                    step={0.01}
                    value={avatarSpec.heightM}
                    onChange={(e) => setAvatarSpec((s) => ({ ...s, heightM: Number(e.target.value) }))}
                    className="w-full accent-sky-400"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                    <span>Musculatura</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {Math.round(avatarSpec.musculature * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={avatarSpec.musculature}
                    onChange={(e) => setAvatarSpec((s) => ({ ...s, musculature: Number(e.target.value) }))}
                    className="w-full accent-sky-400"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                    <span>Peso corporal</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {Math.round(avatarSpec.weightFactor * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={avatarSpec.weightFactor}
                    onChange={(e) => setAvatarSpec((s) => ({ ...s, weightFactor: Number(e.target.value) }))}
                    className="w-full accent-sky-400"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                    <span>Edad aparente</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {Math.round(20 + avatarSpec.ageFactor * 50)} años
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={avatarSpec.ageFactor}
                    onChange={(e) => setAvatarSpec((s) => ({ ...s, ageFactor: Number(e.target.value) }))}
                    className="w-full accent-sky-400"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                    <span>Postura de brazos</span>
                    <span className="font-mono tabular-nums text-slate-200">{avatarSpec.armRaiseDeg}°</span>
                  </div>
                  <input
                    type="range"
                    min={-20}
                    max={85}
                    step={1}
                    value={avatarSpec.armRaiseDeg}
                    onChange={(e) => setAvatarSpec((s) => ({ ...s, armRaiseDeg: Number(e.target.value) }))}
                    className="w-full accent-sky-400"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                    <span>Largo de cabello</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {Math.round(avatarSpec.hairLengthM * 100)} cm
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.05}
                    max={0.5}
                    step={0.01}
                    value={avatarSpec.hairLengthM}
                    onChange={(e) => setAvatarSpec((s) => ({ ...s, hairLengthM: Number(e.target.value) }))}
                    className="w-full accent-sky-400"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex items-center gap-1.5 text-[11px]">
                  <span className="text-slate-400">Detalle:</span>
                  {([12, 16, 20] as const).map((res) => (
                    <button
                      key={res}
                      type="button"
                      onClick={() => setMeshResolution(res)}
                      className={`border px-2 py-1 ${
                        meshResolution === res
                          ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                          : 'border-slate-700 bg-[#05080f] text-slate-400'
                      }`}
                    >
                      {res === 12 ? 'Rápido' : res === 16 ? 'Estándar' : 'Fino'}
                    </button>
                  ))}
                </div>
                <button
                  type="button"
                  disabled={isSavingAvatar}
                  onClick={() => void handleSaveAvatar()}
                  className="inline-flex items-center gap-1.5 bg-emerald-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  <span>{isSavingAvatar ? 'Guardando...' : 'Guardar en Comunidad'}</span>
                </button>
              </div>

              {saveFeedback && (
                <div className="border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                  {saveFeedback}
                </div>
              )}
            </div>
          )}

          {creatorMode === 'object' && (
            <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-4">
              <div className="border-b border-slate-800 pb-2 text-xs font-semibold text-white">
                Arquitectura Da Vinci, Escultura y Entorno de Mundo
              </div>
              <div className="grid grid-cols-2 gap-2">
                {OBJECT_CATALOG.map((preset, idx) => (
                  <button
                    key={`${preset.kind}-${preset.id}`}
                    type="button"
                    onClick={() => {
                      setSelectedObjectIdx(idx);
                      setMaterialId(preset.defaultMaterial);
                    }}
                    className={`border px-3 py-2 text-left text-xs ${
                      selectedObjectIdx === idx
                        ? 'border-sky-500/60 bg-sky-500/15 text-sky-100'
                        : 'border-slate-700 bg-[#05080f] text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <div className="font-medium">{preset.label}</div>
                    <div className="mt-0.5 text-[11px] text-slate-400">{preset.subtitle}</div>
                  </button>
                ))}
              </div>

              {currentObjectMeta.kind === 'sculpt' && (
                <div className="grid gap-3 border-t border-slate-800 pt-3 sm:grid-cols-3 text-xs">
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                      <span>Torsión helicoidal</span>
                      <span className="font-mono tabular-nums text-slate-200">{sculptTwist.toFixed(1)}</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={2.4}
                      step={0.1}
                      value={sculptTwist}
                      onChange={(e) => setSculptTwist(Number(e.target.value))}
                      className="w-full accent-sky-400"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                      <span>Nervaduras</span>
                      <span className="font-mono tabular-nums text-slate-200">{sculptRibs}</span>
                    </div>
                    <input
                      type="range"
                      min={4}
                      max={12}
                      step={1}
                      value={sculptRibs}
                      onChange={(e) => setSculptRibs(Number(e.target.value))}
                      className="w-full accent-sky-400"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                      <span>Proporción áurea</span>
                      <span className="font-mono tabular-nums text-slate-200">{sculptPhiScale.toFixed(2)}×</span>
                    </div>
                    <input
                      type="range"
                      min={0.75}
                      max={1.35}
                      step={0.05}
                      value={sculptPhiScale}
                      onChange={(e) => setSculptPhiScale(Number(e.target.value))}
                      className="w-full accent-sky-400"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="mb-1.5 block text-[11px] text-slate-400">Calidad de la malla</label>
                <div className="grid grid-cols-3 gap-2">
                  {([12, 16, 20] as const).map((res) => (
                    <button
                      key={res}
                      type="button"
                      onClick={() => setMeshResolution(res)}
                      className={`border py-2 text-xs ${
                        meshResolution === res
                          ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                          : 'border-slate-700 bg-[#05080f] text-slate-300'
                      }`}
                    >
                      {res === 12 ? 'Ligero' : res === 16 ? 'Equilibrado' : 'Alta Definición'}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {creatorMode === 'photo2d' && (
            <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <div>
                  <div className="text-xs font-semibold text-white">Imagen 2D → Pieza 3D Cerrada (Imprimible)</div>
                  <p className="text-[11px] text-slate-400">
                    Sube cualquier foto, icono o boceto 2D para inflarlo en un modelo 3D simétrico y sin huecos.
                  </p>
                </div>
                <label className="inline-flex cursor-pointer items-center gap-1.5 border border-sky-500/50 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 hover:bg-sky-500/25">
                  <Upload className="h-3.5 w-3.5" />
                  <span>Subir Foto 2D</span>
                  <input type="file" accept="image/*" onChange={handleUploadImage2D} className="hidden" />
                </label>
              </div>

              {uploadedLabel && (
                <div className="flex items-center justify-between border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
                  <span>Imagen activa: {uploadedLabel}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setUploadedRaster(null);
                      setUploadedLabel(null);
                    }}
                    className="underline text-[11px]"
                  >
                    Volver a plantillas
                  </button>
                </div>
              )}

              <div>
                <div className="mb-1.5 text-[11px] text-slate-400">Siluetas rápidas incluidas</div>
                <div className="flex flex-wrap gap-1.5">
                  {STENCIL_OPTIONS.map((st) => (
                    <button
                      key={st.id}
                      type="button"
                      onClick={() => {
                        setUploadedRaster(null);
                        setUploadedLabel(null);
                        setStencilId(st.id);
                      }}
                      className={`border px-2.5 py-1.5 text-[11px] ${
                        !uploadedRaster && stencilId === st.id
                          ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                          : 'border-slate-700 bg-[#05080f] text-slate-300'
                      }`}
                    >
                      {st.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                    <span>Volumen y relieve</span>
                    <span className="font-mono tabular-nums text-slate-200">{extrudeDepthM.toFixed(2)} m</span>
                  </div>
                  <input
                    type="range"
                    min={0.08}
                    max={0.42}
                    step={0.02}
                    value={extrudeDepthM}
                    onChange={(e) => setExtrudeDepthM(Number(e.target.value))}
                    className="w-full accent-sky-400"
                  />
                </div>
                <div>
                  <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                    <span>Recorte de silueta</span>
                    <span className="font-mono tabular-nums text-slate-200">
                      {Math.round(silhouetteThreshold * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.06}
                    max={0.55}
                    step={0.02}
                    value={silhouetteThreshold}
                    onChange={(e) => setSilhouetteThreshold(Number(e.target.value))}
                    className="w-full accent-sky-400"
                  />
                </div>
              </div>

              <div className="flex items-center gap-2 border border-slate-800 bg-[#05080f] p-2.5 text-xs">
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                <div className="text-[11px] text-slate-300">
                  Verificación para impresión 3D:{' '}
                  <span className="font-semibold text-emerald-300">
                    {activeAudit.isWatertight ? 'Lista para laminar (estanca, 0 huecos)' : 'Abierta'}
                  </span>{' '}
                  · Volumen estimado <span className="font-mono tabular-nums">{activeAudit.estimatedVolumeCm3} cm³</span>
                </div>
              </div>
            </div>
          )}

          {creatorMode === 'runes3d' && runicAsset && (
            <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-4">
              <div className="border-b border-slate-800 pb-2">
                <div className="text-xs font-semibold text-white">Texto o Runas → Escultura 3D + Acorde Armónico</div>
                <p className="text-[11px] text-slate-400">
                  Cada letra o runa esculpe el volumen de la pieza y genera su melodía armónica sin archivos pesados.
                </p>
              </div>

              <div>
                <label className="mb-1 block text-[11px] text-slate-400">Frase o secuencia rúnica</label>
                <input
                  type="text"
                  value={runesPrompt}
                  onChange={(e) => setRunesPrompt(e.target.value)}
                  className="w-full border border-slate-700 bg-[#05080f] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap gap-1">
                {FUTHORC_RUNE_FORCE_TABLE.slice(0, 16).map((r) => (
                  <button
                    key={r.glyph}
                    type="button"
                    onClick={() => setRunesPrompt((prev) => `${prev}${r.glyph}`)}
                    title={r.name}
                    className="border border-slate-700 bg-[#05080f] px-2 py-1 text-xs text-sky-200 hover:border-sky-500/50"
                  >
                    {r.glyph}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => playHarmonicSequenceAudio(runicAsset.sequence.map((s) => s.pureHarmonicHz))}
                  className="inline-flex items-center gap-1.5 bg-amber-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-amber-400"
                >
                  <Music className="h-3.5 w-3.5" />
                  <span>Escuchar Melodía de la Pieza</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const hasAnim = galdrRecorderRef.current.sequence.tramas.length > 0;
                    triggerTextDownload(
                      `${baseFileName}.galdr.json`,
                      hasAnim ? galdrRecorderRef.current.toCompactJson() : runicAsset.galdrRecipeJson,
                      'application/json',
                    );
                  }}
                  className="inline-flex items-center gap-1.5 border border-slate-700 bg-[#05080f] px-3 py-2 text-xs text-slate-200 hover:border-sky-500/50"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Descargar (.galdr.json)</span>
                </button>
              </div>

              {/* Grabador y Reproductor Bidireccional de Escena */}
              <div className="border-t border-slate-800 pt-3 space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-slate-200">Grabador Bidireccional de Cámara y Pieza</span>
                  <span className="font-mono tabular-nums text-slate-400">
                    {galdrFramesCount} cuadros · {galdrDirection === 1 ? 'Adelante' : 'Reversa'}
                  </span>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      if (!isGaldrRecording) {
                        galdrRecorderRef.current = new BidirectionalGaldrRecorder(128, 128, 60);
                        setGaldrFramesCount(0);
                        setGaldrPlayIndex(0);
                        setIsGaldrPlaying(false);
                        setIsGaldrRecording(true);
                      } else {
                        setIsGaldrRecording(false);
                        setGaldrFramesCount(galdrRecorderRef.current.sequence.tramas.length);
                      }
                    }}
                    className={`inline-flex items-center gap-1.5 border px-2.5 py-1.5 text-xs font-medium ${
                      isGaldrRecording
                        ? 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                        : 'border-slate-700 bg-[#05080f] text-slate-200 hover:border-sky-500/50'
                    }`}
                  >
                    {isGaldrRecording ? <Square className="h-3 w-3" /> : <Circle className="h-3 w-3 text-rose-400" />}
                    <span>{isGaldrRecording ? 'Detener' : 'Grabar movimiento'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={galdrFramesCount === 0}
                    onClick={() => {
                      setIsGaldrRecording(false);
                      setIsGaldrPlaying((p) => !p);
                    }}
                    className="inline-flex items-center gap-1.5 border border-slate-700 bg-[#05080f] px-2.5 py-1.5 text-xs text-slate-200 hover:border-sky-500/50 disabled:opacity-40"
                  >
                    {isGaldrPlaying ? <Square className="h-3 w-3 text-sky-300" /> : <Play className="h-3 w-3 text-emerald-300" />}
                    <span>{isGaldrPlaying ? `Pausar (${galdrPlayIndex})` : 'Reproducir'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={galdrFramesCount === 0}
                    onClick={() => {
                      const nextDir = galdrRecorderRef.current.reverseDirection();
                      setGaldrDirection(nextDir);
                    }}
                    className="inline-flex items-center gap-1.5 border border-slate-700 bg-[#05080f] px-2.5 py-1.5 text-xs text-slate-200 hover:border-amber-500/50 disabled:opacity-40"
                  >
                    <RotateCcw className="h-3 w-3 text-amber-300" />
                    <span>Invertir sentido</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Comunidad guardada en el servidor */}
          <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-3">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
                <Users className="h-3.5 w-3.5 text-emerald-300" />
                <span>Comunidad Guardada ({savedAvatars.length})</span>
              </div>
              <span className="text-[11px] text-slate-400">Haz clic en uno para cargarlo</span>
            </div>

            {savedAvatars.length === 0 ? (
              <p className="text-xs text-slate-400">
                Aún no hay personajes guardados. Personaliza tu primer avatar y pulsa "Guardar en Comunidad".
              </p>
            ) : (
              <div className="max-h-56 space-y-2 overflow-y-auto">
                {[...savedAvatars].reverse().map((av) => (
                  <button
                    key={av.id}
                    type="button"
                    onClick={() => {
                      setCreatorMode('avatar');
                      setAvatarSpec((prev) => ({
                        ...prev,
                        name: av.name,
                        role: av.role,
                        personalityTrait: av.personalityTrait,
                        obligations: av.obligations,
                        build: av.build,
                        heightM: av.heightM,
                      }));
                      setObligationsText(av.obligations.join(', '));
                    }}
                    className="w-full border border-slate-800 bg-[#05080f] p-2.5 text-left hover:border-sky-500/40"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-white">{av.name}</span>
                      <span className="font-mono tabular-nums text-[10px] text-emerald-300">
                        {av.heightM.toFixed(2)} m · {(av.hologramBytes / 1024).toFixed(1)} KB
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11px] text-sky-300">
                      {av.role} · {av.personalityTrait}
                    </div>
                    {av.obligations.length > 0 && (
                      <div className="mt-1 text-[10px] text-slate-400">
                        Tareas: {av.obligations.join(' · ')}
                      </div>
                    )}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
