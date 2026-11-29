import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  CheckCircle2,
  Download,
  FolderOpen,
  Play,
  Plus,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Trash2,
  Users,
} from 'lucide-react';
import {
  buildUniversalNodeMesh,
  computeSha256Hex,
  createStarterUniversalNodes,
  exportMeshToGlbBinary,
  FUTHORC_RUNE_FORCE_TABLE,
  GoapAgentState,
  HrrSemanticMemory,
  ProceduralMeshData,
  stepAutonomousGoapAgent,
  UniversalArchetypeId,
  UniversalDomain,
  UniversalMaterialId,
  UniversalNode,
  UniversalWorldProject,
  verifyAndFixSceneCoherence,
} from '../core';

export interface SavedUniversalProjectSummary {
  id: string;
  title: string;
  author: string;
  sha256: string;
  nodesCount: number;
  projectJson: string;
  updatedAtIso: string;
}

interface UniversalWorldComposerProps {
  nodes: UniversalNode[];
  onChangeNodes: (nextNodes: UniversalNode[]) => void;
  projectTitle: string;
  onChangeProjectTitle: (title: string) => void;
}

const ARCHETYPE_PALETTE: ReadonlyArray<{
  archetype: UniversalArchetypeId;
  domain: UniversalDomain;
  label: string;
  material: UniversalMaterialId;
}> = [
  { archetype: 'davinci_dome', domain: 'architecture', label: 'Cúpula Da Vinci', material: 'gold_bronze' },
  { archetype: 'golden_arch', domain: 'architecture', label: 'Puente Áureo', material: 'ceramic' },
  { archetype: 'helix_column', domain: 'architecture', label: 'Columna', material: 'gold_bronze' },
  { archetype: 'organic_torus', domain: 'science', label: 'Toroide Cuántico', material: 'ocean_crystal' },
  { archetype: 'golden_tree', domain: 'science', label: 'Árbol Áureo', material: 'ceramic' },
  { archetype: 'monolith', domain: 'sculpture2d3d', label: 'Monolito', material: 'titanium' },
  { archetype: 'avatar_guardian', domain: 'avatar', label: 'Avatar', material: 'skin' },
  { archetype: 'forged_tool', domain: 'sculpture2d3d', label: 'Herramienta', material: 'titanium' },
];

const MATERIAL_OPTIONS: ReadonlyArray<{
  id: UniversalMaterialId;
  label: string;
  rgba: [number, number, number, number];
  metallic: number;
  roughness: number;
}> = [
  { id: 'gold_bronze', label: 'Bronce Da Vinci', rgba: [0.83, 0.64, 0.35, 1], metallic: 0.88, roughness: 0.28 },
  { id: 'ceramic', label: 'Cerámica', rgba: [0.89, 0.91, 0.94, 1], metallic: 0.04, roughness: 0.32 },
  { id: 'titanium', label: 'Titanio', rgba: [0.67, 0.73, 0.79, 1], metallic: 0.92, roughness: 0.22 },
  { id: 'ocean_crystal', label: 'Cristal', rgba: [0.22, 0.74, 0.97, 1], metallic: 0.08, roughness: 0.14 },
  { id: 'skin', label: 'Orgánico', rgba: [0.84, 0.6, 0.51, 1], metallic: 0.0, roughness: 0.48 },
];

function createComposerPbrMaterial(matId: UniversalMaterialId): THREE.MeshPhysicalMaterial {
  switch (matId) {
    case 'gold_bronze':
      return new THREE.MeshPhysicalMaterial({
        color: 0xd4a45a,
        metalness: 0.88,
        roughness: 0.28,
        clearcoat: 0.3,
      });
    case 'titanium':
      return new THREE.MeshPhysicalMaterial({
        color: 0xaab9ca,
        metalness: 0.92,
        roughness: 0.22,
        clearcoat: 0.35,
      });
    case 'ocean_crystal':
      return new THREE.MeshPhysicalMaterial({
        color: 0x38bdf8,
        metalness: 0.08,
        roughness: 0.14,
        transmission: 0.4,
        ior: 1.52,
        clearcoat: 0.9,
        emissive: new THREE.Color(0x032238),
        emissiveIntensity: 0.3,
      });
    case 'skin':
      return new THREE.MeshPhysicalMaterial({
        color: 0xd69a82,
        metalness: 0.0,
        roughness: 0.48,
        sheen: 0.4,
      });
    case 'ceramic':
    default:
      return new THREE.MeshPhysicalMaterial({
        color: 0xe2e8f0,
        metalness: 0.04,
        roughness: 0.32,
        clearcoat: 0.25,
      });
  }
}

function triggerBinaryDownload(fileName: string, bytes: Uint8Array, mimeType: string): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy.buffer], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function createInitialAgents(): GoapAgentState[] {
  return [
    {
      id: 'agent_elena',
      name: 'Elena',
      position: [-3.2, 0, -2.5],
      velocity: [0, 0, 0],
      maxSpeedMs: 1.85,
      energy: 82,
      harmony: 74,
      currentAction: 'Explorar',
      targetPos: [0, 0, 0],
      runeIndex: 2,
    },
    {
      id: 'agent_mateo',
      name: 'Mateo',
      position: [3.4, 0, 2.6],
      velocity: [0, 0, 0],
      maxSpeedMs: 1.65,
      energy: 64,
      harmony: 55,
      currentAction: 'Explorar',
      targetPos: [0, 0, 0],
      runeIndex: 9,
    },
  ];
}

const LOCAL_PROJECTS_KEY = 'helix_universal_projects_v1';

export function UniversalWorldComposer({
  nodes,
  onChangeNodes,
  projectTitle,
  onChangeProjectTitle,
}: UniversalWorldComposerProps) {
  const hrrRef = useRef<HrrSemanticMemory>(new HrrSemanticMemory());
  const containerRef = useRef<HTMLDivElement | null>(null);

  const [selectedNodeId, setSelectedNodeId] = useState<string>(nodes[0]?.id ?? '');
  const [semanticPrompt, setSemanticPrompt] = useState('');
  const [coherenceStatus, setCoherenceStatus] = useState<string | null>(null);
  const [agentsRunning, setAgentsRunning] = useState<boolean>(true);
  const [agents, setAgents] = useState<GoapAgentState[]>(createInitialAgents);
  const [savedProjects, setSavedProjects] = useState<SavedUniversalProjectSummary[]>([]);
  const [isSaving, setIsSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);

  const nodesRef = useRef<UniversalNode[]>(nodes);
  nodesRef.current = nodes;
  const agentsRef = useRef<GoapAgentState[]>(agents);
  agentsRef.current = agents;
  const agentsRunningRef = useRef<boolean>(agentsRunning);
  agentsRunningRef.current = agentsRunning;

  useEffect(() => {
    if (nodes.length > 0 && !nodes.some((n) => n.id === selectedNodeId)) {
      setSelectedNodeId(nodes[0].id);
    }
  }, [nodes, selectedNodeId]);

  const selectedNode = useMemo(
    () => nodes.find((n) => n.id === selectedNodeId) ?? nodes[0] ?? null,
    [nodes, selectedNodeId],
  );

  // Cachear las mallas generadas por nodo según arquetipo/runa/parámetros
  const compiledMeshes = useMemo(() => {
    const map = new Map<string, ProceduralMeshData>();
    for (const node of nodes) {
      map.set(node.id, buildUniversalNodeMesh(node, 14));
    }
    return map;
  }, [nodes]);

  const loadSavedProjects = async () => {
    try {
      const res = await fetch('/api/projects');
      if (res.ok) {
        const payload = (await res.json()) as { projects?: SavedUniversalProjectSummary[] };
        if (Array.isArray(payload.projects)) {
          setSavedProjects(payload.projects);
          return;
        }
      }
    } catch {
      // Fallback local
    }
    try {
      const raw = localStorage.getItem(LOCAL_PROJECTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SavedUniversalProjectSummary[];
        if (Array.isArray(parsed)) setSavedProjects(parsed);
      }
    } catch {
      // Ignorar storage inválido
    }
  };

  useEffect(() => {
    void loadSavedProjects();
  }, []);

  // Refs Three.js
  const sceneRefs = useRef<{
    scene: THREE.Scene;
    worldGroup: THREE.Group;
    selectionRing: THREE.Mesh;
    agentGroup: THREE.Group;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
  } | null>(null);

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

    const w = Math.max(320, container.clientWidth || 640);
    const h = Math.max(280, container.clientHeight || 460);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.08;
    renderer.domElement.className = 'block h-full w-full cursor-grab active:cursor-grabbing outline-none';

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglFailed(true);
    };
    const onContextRestored = () => setWebglFailed(false);
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#070d1a');
    scene.fog = new THREE.Fog('#070d1a', 14, 34);

    const camera = new THREE.PerspectiveCamera(42, w / h, 0.1, 80);
    camera.position.set(5.4, 4.1, 6.8);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.07;
    controls.target.set(0, 0.9, 0);
    controls.minDistance = 2.0;
    controls.maxDistance = 22.0;
    controls.maxPolarAngle = Math.PI * 0.49;

    const hemi = new THREE.HemisphereLight(0x93c5fd, 0x0f172a, 0.95);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff1dc, 2.5);
    keyLight.position.set(6, 9, 5);
    keyLight.castShadow = true;
    keyLight.shadow.mapSize.set(1024, 1024);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x38bdf8, 1.35);
    rimLight.position.set(-6, 4, -5);
    scene.add(rimLight);

    const grid = new THREE.GridHelper(18, 18, 0x1e3a5f, 0x0f172a);
    grid.position.y = 0.002;
    scene.add(grid);

    const shadowPlane = new THREE.Mesh(
      new THREE.PlaneGeometry(24, 24),
      new THREE.ShadowMaterial({ opacity: 0.35 }),
    );
    shadowPlane.rotation.x = -Math.PI / 2;
    shadowPlane.receiveShadow = true;
    scene.add(shadowPlane);

    const selectionRing = new THREE.Mesh(
      new THREE.RingGeometry(0.95, 1.08, 48),
      new THREE.MeshBasicMaterial({ color: 0x38bdf8, side: THREE.DoubleSide }),
    );
    selectionRing.rotation.x = -Math.PI / 2;
    selectionRing.position.y = 0.012;
    scene.add(selectionRing);

    const worldGroup = new THREE.Group();
    scene.add(worldGroup);

    const agentGroup = new THREE.Group();
    scene.add(agentGroup);

    // Crear avatares visuales de agentes autónomos GOAP/SDF
    const agentMeshes = new Map<string, THREE.Group>();
    const syncAgentMeshes = (list: GoapAgentState[]) => {
      for (const ag of list) {
        let g = agentMeshes.get(ag.id);
        if (!g) {
          g = new THREE.Group();
          const body = new THREE.Mesh(
            new THREE.CapsuleGeometry(0.14, 0.56, 6, 12),
            new THREE.MeshPhysicalMaterial({
              color: ag.id.includes('elena') ? 0x10b981 : 0xf59e0b,
              roughness: 0.35,
              metalness: 0.25,
            }),
          );
          body.position.y = 0.45;
          body.castShadow = true;
          const head = new THREE.Mesh(
            new THREE.SphereGeometry(0.11, 12, 12),
            new THREE.MeshPhysicalMaterial({ color: 0xf1f5f9, roughness: 0.3 }),
          );
          head.position.y = 0.96;
          head.castShadow = true;
          g.add(body, head);
          agentGroup.add(g);
          agentMeshes.set(ag.id, g);
        }
        g.position.set(ag.position[0], 0, ag.position[2]);
      }
    };

    sceneRefs.current = { scene, worldGroup, selectionRing, agentGroup, camera, controls };

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const nw = Math.max(320, Math.round(entry.contentRect.width));
        const nh = Math.max(280, Math.round(entry.contentRect.height));
        camera.aspect = nw / nh;
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
      }
    });
    ro.observe(container);

    let rafId = 0;
    let lastTime = performance.now();
    let uiSyncAccum = 0;

    const animate = (now: number) => {
      rafId = requestAnimationFrame(animate);
      const dt = Math.min(0.05, Math.max(0.004, (now - lastTime) / 1000));
      lastTime = now;
      const tSec = now / 1000;

      if (agentsRunningRef.current) {
        const nextAgents = agentsRef.current.map((ag) =>
          stepAutonomousGoapAgent(ag, nodesRef.current, dt, tSec),
        );
        agentsRef.current = nextAgents;
        syncAgentMeshes(nextAgents);
        uiSyncAccum += dt;
        if (uiSyncAccum > 0.25) {
          uiSyncAccum = 0;
          setAgents(nextAgents);
        }
      } else {
        syncAgentMeshes(agentsRef.current);
      }

      controls.update();
      renderer.render(scene, camera);
    };
    rafId = requestAnimationFrame(animate);

    return () => {
      cancelAnimationFrame(rafId);
      ro.disconnect();
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);
      controls.dispose();
      renderer.dispose();
    };
  }, []);

  // Reconstruir mallas en worldGroup cuando cambian nodos o selección
  useEffect(() => {
    const refs = sceneRefs.current;
    if (!refs) return;

    while (refs.worldGroup.children.length > 0) {
      const child = refs.worldGroup.children[0] as THREE.Mesh;
      refs.worldGroup.remove(child);
      child.geometry?.dispose();
      if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
      else child.material?.dispose();
    }

    for (const node of nodes) {
      const meshData = compiledMeshes.get(node.id);
      if (!meshData || meshData.vertexCount === 0) continue;

      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(meshData.vertices, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(meshData.normals, 3));
      geo.setIndex(new THREE.BufferAttribute(meshData.indices, 1));

      const mat = createComposerPbrMaterial(node.material);
      const meshObj = new THREE.Mesh(geo, mat);
      meshObj.position.set(node.position[0], node.position[1], node.position[2]);
      meshObj.rotation.y = (node.rotationYDeg * Math.PI) / 180;
      meshObj.scale.setScalar(node.scale);
      meshObj.castShadow = true;
      meshObj.receiveShadow = true;
      refs.worldGroup.add(meshObj);
    }

    if (selectedNode) {
      refs.selectionRing.visible = true;
      refs.selectionRing.position.set(selectedNode.position[0], 0.012, selectedNode.position[2]);
      refs.selectionRing.scale.setScalar(Math.max(0.7, selectedNode.scale));
    } else {
      refs.selectionRing.visible = false;
    }
  }, [nodes, compiledMeshes, selectedNode]);

  const handleSemanticBuild = () => {
    const prompt = semanticPrompt.trim();
    if (!prompt) return;
    const { node } = hrrRef.current.interpretPromptToNode(prompt, nodes);
    onChangeNodes([...nodes, node]);
    setSelectedNodeId(node.id);
    setSemanticPrompt('');
    setCoherenceStatus(`"${node.name}" integrado al espacio métrico.`);
  };

  const handleQuickAdd = (item: (typeof ARCHETYPE_PALETTE)[number]) => {
    const idx = nodes.length;
    const angle = idx * 2.3999632;
    const radius = idx === 0 ? 0 : 2.4 + Math.sqrt(idx) * 1.1;
    const newNode: UniversalNode = {
      id: `node_${Date.now()}_${idx + 1}`,
      name: `${item.label} #${idx + 1}`,
      domain: item.domain,
      archetype: item.archetype,
      position: [
        idx === 0 ? 0 : Number((Math.cos(angle) * radius).toFixed(2)),
        0,
        idx === 0 ? 0 : Number((Math.sin(angle) * radius).toFixed(2)),
      ],
      rotationYDeg: (idx * 35) % 360,
      scale: 1.0,
      material: item.material,
      runeIndex: (idx * 5) % 33,
      params: { twist: 0.9, ribCount: 8, goldenScale: 1.0 },
    };
    const audited = verifyAndFixSceneCoherence([...nodes, newNode]);
    onChangeNodes(audited.nodes);
    setSelectedNodeId(newNode.id);
    setCoherenceStatus(null);
  };

  const updateSelectedNode = (patch: Partial<UniversalNode>) => {
    if (!selectedNode) return;
    onChangeNodes(
      nodes.map((n) => (n.id === selectedNode.id ? { ...n, ...patch } : n)),
    );
  };

  const handleRunCoherenceAudit = () => {
    const report = verifyAndFixSceneCoherence(nodes);
    onChangeNodes(report.nodes);
    setCoherenceStatus(
      report.isCoherent
        ? 'Escena 100% coherente en gravedad, escala y armonía P33.'
        : `Coherencia restaurada (${report.fixesApplied} ajuste(s)): ${report.diagnostics[0]?.message ?? ''}`,
    );
  };

  const handleExportSelectedGlb = () => {
    if (!selectedNode) return;
    const mesh = compiledMeshes.get(selectedNode.id);
    if (!mesh) return;
    const matInfo = MATERIAL_OPTIONS.find((m) => m.id === selectedNode.material) ?? MATERIAL_OPTIONS[0];
    const glbBytes = exportMeshToGlbBinary(mesh, {
      baseColorRgba: matInfo.rgba,
      metallic: matInfo.metallic,
      roughness: matInfo.roughness,
      includeSkeletonAnim: true,
      materialName: `Helix_${matInfo.id}`,
    });
    const slug = selectedNode.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'helix_asset';
    triggerBinaryDownload(`${slug}.glb`, glbBytes, 'model/gltf-binary');
  };

  const handleExportWorldFile = async () => {
    const project: UniversalWorldProject = {
      version: 'HELIX-UNIVERSAL-1.0',
      id: `world_${Date.now()}`,
      title: projectTitle.trim() || 'Mundo HELIX',
      author: 'Creador HELIX',
      createdAtIso: new Date().toISOString(),
      updatedAtIso: new Date().toISOString(),
      nodes,
      galdrFramesCount: 0,
    };
    const payload = JSON.stringify(project, null, 2);
    const sha256 = await computeSha256Hex(payload);
    project.sha256 = sha256;
    const finalBytes = new TextEncoder().encode(JSON.stringify(project, null, 2));
    const slug = (project.title || 'mundo_helix').toLowerCase().replace(/[^a-z0-9]+/g, '_');
    triggerBinaryDownload(`${slug}.helix.world.json`, finalBytes, 'application/json');
  };

  const handleSaveProject = async () => {
    if (isSaving) return;
    setIsSaving(true);
    setSaveNotice(null);
    const id = `world_${Date.now()}`;
    const title = projectTitle.trim() || 'Mundo HELIX';
    const project: UniversalWorldProject = {
      version: 'HELIX-UNIVERSAL-1.0',
      id,
      title,
      author: 'Creador HELIX',
      createdAtIso: new Date().toISOString(),
      updatedAtIso: new Date().toISOString(),
      nodes,
      galdrFramesCount: 0,
    };
    const projectJson = JSON.stringify(project);
    const sha256 = await computeSha256Hex(projectJson);

    let savedOnServer = false;
    try {
      const res = await fetch('/api/projects', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, projectJson }),
      });
      if (res.ok) {
        savedOnServer = true;
        await loadSavedProjects();
      }
    } catch {
      // Continúa con respaldo local
    }

    if (!savedOnServer) {
      const localRec: SavedUniversalProjectSummary = {
        id,
        title,
        author: 'Creador HELIX',
        sha256,
        nodesCount: nodes.length,
        projectJson,
        updatedAtIso: new Date().toISOString(),
      };
      const nextLocal = [...savedProjects.filter((p) => p.id !== id), localRec].slice(-20);
      setSavedProjects(nextLocal);
      try {
        localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(nextLocal));
      } catch {
        // Ignorar cuota llena
      }
    }

    setSaveNotice(`"${title}" guardado (${nodes.length} elementos).`);
    setIsSaving(false);
  };

  const handleLoadProject = (rec: SavedUniversalProjectSummary) => {
    try {
      const parsed = JSON.parse(rec.projectJson) as { title?: string; nodes?: UniversalNode[] };
      if (Array.isArray(parsed.nodes) && parsed.nodes.length > 0) {
        onChangeNodes(parsed.nodes);
        setSelectedNodeId(parsed.nodes[0].id);
        onChangeProjectTitle(parsed.title || rec.title);
        setSaveNotice(`Proyecto "${rec.title}" cargado.`);
      }
    } catch {
      setSaveNotice('No se pudo abrir el proyecto guardado.');
    }
  };

  const handleDeleteProject = async (id: string) => {
    try {
      await fetch(`/api/projects/${encodeURIComponent(id)}`, { method: 'DELETE' });
    } catch {
      // Ignorar si offline
    }
    const next = savedProjects.filter((p) => p.id !== id);
    setSavedProjects(next);
    try {
      localStorage.setItem(LOCAL_PROJECTS_KEY, JSON.stringify(next));
    } catch {
      // Ignorar
    }
  };

  return (
    <div className="mx-auto max-w-6xl space-y-4 p-4 lg:p-6">
      {/* Cabecera compacta del proyecto */}
      <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-800 bg-[#0b111e] px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <input
            type="text"
            value={projectTitle}
            onChange={(e) => onChangeProjectTitle(e.target.value)}
            aria-label="Nombre del mundo"
            className="w-full max-w-xs border border-slate-700 bg-[#05080f] px-3 py-1.5 text-xs font-semibold text-white focus:border-sky-500 focus:outline-none"
          />
          <span className="hidden text-xs text-slate-400 sm:inline">
            {nodes.length} {nodes.length === 1 ? 'objeto' : 'objetos'} en escala real (1u = 1m)
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleRunCoherenceAudit}
            className="inline-flex items-center gap-1.5 border border-slate-700 bg-[#05080f] px-3 py-1.5 text-xs text-slate-200 hover:border-sky-500/50"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-300" />
            <span>Coherencia</span>
          </button>
          <button
            type="button"
            onClick={() => setAgentsRunning((v) => !v)}
            className={`inline-flex items-center gap-1.5 border px-3 py-1.5 text-xs ${
              agentsRunning
                ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700 bg-[#05080f] text-slate-300'
            }`}
          >
            {agentsRunning ? <Square className="h-3 w-3" /> : <Play className="h-3 w-3" />}
            <span>{agentsRunning ? 'Pausar Agentes' : 'Simular Agentes'}</span>
          </button>
          <button
            type="button"
            onClick={handleExportSelectedGlb}
            disabled={!selectedNode}
            className="inline-flex items-center gap-1.5 border border-amber-500/50 bg-amber-500/15 px-3 py-1.5 text-xs font-medium text-amber-200 hover:bg-amber-500/25 disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            <span>.GLB (Roblox/UE)</span>
          </button>
          <button
            type="button"
            onClick={() => void handleExportWorldFile()}
            className="inline-flex items-center gap-1.5 border border-slate-700 bg-[#05080f] px-3 py-1.5 text-xs text-slate-200 hover:border-sky-500/50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>.helix.world</span>
          </button>
          <button
            type="button"
            onClick={() => void handleSaveProject()}
            disabled={isSaving}
            className="inline-flex items-center gap-1.5 bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
          >
            <Save className="h-3.5 w-3.5" />
            <span>{isSaving ? 'Guardando...' : 'Guardar Proyecto'}</span>
          </button>
        </div>
      </div>

      {coherenceStatus && (
        <div className="border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
          {coherenceStatus}
        </div>
      )}
      {saveNotice && (
        <div className="border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs text-sky-200">
          {saveNotice}
        </div>
      )}

      <div className="grid gap-5 lg:grid-cols-12">
        {/* Visor Multi-Objeto PBR + Barra de Intención HRR */}
        <div className="space-y-3 lg:col-span-7">
          <div className="border border-slate-800 bg-[#0b111e] p-3 space-y-2.5">
            <div className="flex gap-2">
              <input
                type="text"
                value={semanticPrompt}
                onChange={(e) => setSemanticPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSemanticBuild();
                }}
                placeholder="Describe qué añadir al mundo (ej. Cúpula antigua en bronce, Árbol áureo, Avatar guardián)..."
                className="min-w-0 flex-1 border border-slate-700 bg-[#05080f] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={handleSemanticBuild}
                className="inline-flex shrink-0 items-center gap-1.5 bg-sky-500 px-3.5 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400"
              >
                <Sparkles className="h-3.5 w-3.5" />
                <span>Construir</span>
              </button>
            </div>

            {webglFailed ? (
              <div className="flex h-[400px] items-center justify-center border border-slate-800 bg-[#05080f] text-xs text-slate-400">
                El visor WebGL 3D no está disponible en este entorno.
              </div>
            ) : (
              <div
                ref={containerRef}
                className="h-[400px] w-full overflow-hidden border border-slate-800 bg-[#070d1a]"
              />
            )}

            {/* Estado breve de agentes autónomos en escena */}
            <div className="grid gap-2 sm:grid-cols-2">
              {agents.map((ag) => (
                <div
                  key={ag.id}
                  className="flex items-center justify-between border border-slate-800 bg-[#05080f] px-3 py-2 text-[11px]"
                >
                  <div className="flex items-center gap-2">
                    <Users className="h-3.5 w-3.5 text-emerald-300" />
                    <span className="font-semibold text-white">{ag.name}</span>
                    <span className="text-sky-300">{ag.currentAction}</span>
                  </div>
                  <span className="font-mono tabular-nums text-slate-400">
                    ({ag.position[0].toFixed(1)}, {ag.position[2].toFixed(1)})
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Panel derecho: Catálogo rápido, Lista de Nodos, Propiedades y Proyectos */}
        <div className="space-y-4 lg:col-span-5">
          {/* Añadir elemento directo */}
          <div className="border border-slate-800 bg-[#0b111e] p-3.5 space-y-2.5">
            <div className="flex items-center justify-between text-xs font-semibold text-white">
              <span>Añadir Elemento al Mundo</span>
              <button
                type="button"
                onClick={() => {
                  const starter = createStarterUniversalNodes();
                  onChangeNodes(starter);
                  setSelectedNodeId(starter[0].id);
                  setCoherenceStatus(null);
                }}
                className="inline-flex items-center gap-1 text-[11px] font-normal text-slate-400 hover:text-white"
              >
                <RotateCcw className="h-3 w-3" />
                <span>Reiniciar</span>
              </button>
            </div>
            <div className="grid grid-cols-2 gap-1.5">
              {ARCHETYPE_PALETTE.map((item) => (
                <button
                  key={item.archetype}
                  type="button"
                  onClick={() => handleQuickAdd(item)}
                  className="inline-flex items-center gap-1.5 border border-slate-700 bg-[#05080f] px-2.5 py-1.5 text-left text-[11px] text-slate-200 hover:border-sky-500/50"
                >
                  <Plus className="h-3 w-3 shrink-0 text-sky-400" />
                  <span className="truncate">{item.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Lista de nodos + Inspector */}
          <div className="border border-slate-800 bg-[#0b111e] p-3.5 space-y-3">
            <div className="text-xs font-semibold text-white">Elementos en Escena ({nodes.length})</div>
            <div className="max-h-36 space-y-1 overflow-y-auto">
              {nodes.map((node) => {
                const isSel = selectedNode?.id === node.id;
                return (
                  <div
                    key={node.id}
                    className={`flex items-center justify-between border px-2.5 py-1.5 text-xs ${
                      isSel
                        ? 'border-sky-500/60 bg-sky-500/15 text-sky-100'
                        : 'border-slate-800 bg-[#05080f] text-slate-300'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => setSelectedNodeId(node.id)}
                      className="min-w-0 flex-1 truncate text-left font-medium"
                    >
                      {node.name}
                    </button>
                    {nodes.length > 1 && (
                      <button
                        type="button"
                        onClick={() => onChangeNodes(nodes.filter((n) => n.id !== node.id))}
                        aria-label={`Quitar ${node.name}`}
                        className="ml-2 text-slate-500 hover:text-rose-300"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {selectedNode && (
              <div className="space-y-3 border-t border-slate-800 pt-3 text-xs">
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                      <span>Posición X</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {selectedNode.position[0].toFixed(1)} m
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-6}
                      max={6}
                      step={0.2}
                      value={selectedNode.position[0]}
                      onChange={(e) =>
                        updateSelectedNode({
                          position: [Number(e.target.value), selectedNode.position[1], selectedNode.position[2]],
                        })
                      }
                      className="w-full accent-sky-400"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                      <span>Posición Z</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {selectedNode.position[2].toFixed(1)} m
                      </span>
                    </div>
                    <input
                      type="range"
                      min={-6}
                      max={6}
                      step={0.2}
                      value={selectedNode.position[2]}
                      onChange={(e) =>
                        updateSelectedNode({
                          position: [selectedNode.position[0], selectedNode.position[1], Number(e.target.value)],
                        })
                      }
                      className="w-full accent-sky-400"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                      <span>Escala</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {selectedNode.scale.toFixed(2)}×
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0.5}
                      max={2.0}
                      step={0.05}
                      value={selectedNode.scale}
                      onChange={(e) => updateSelectedNode({ scale: Number(e.target.value) })}
                      className="w-full accent-sky-400"
                    />
                  </div>
                  <div>
                    <div className="mb-1 flex justify-between text-[11px] text-slate-400">
                      <span>Rotación</span>
                      <span className="font-mono tabular-nums text-slate-200">
                        {selectedNode.rotationYDeg}°
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={360}
                      step={5}
                      value={selectedNode.rotationYDeg}
                      onChange={(e) => updateSelectedNode({ rotationYDeg: Number(e.target.value) })}
                      className="w-full accent-sky-400"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Acabado y Runa Armónica</label>
                  <div className="grid grid-cols-3 gap-1">
                    {MATERIAL_OPTIONS.map((m) => (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => updateSelectedNode({ material: m.id })}
                        className={`border px-2 py-1 text-[11px] ${
                          selectedNode.material === m.id
                            ? 'border-emerald-500/60 bg-emerald-500/15 text-emerald-200'
                            : 'border-slate-700 bg-[#05080f] text-slate-300'
                        }`}
                      >
                        {m.label}
                      </button>
                    ))}
                    <select
                      aria-label="Runa armónica del nodo"
                      value={selectedNode.runeIndex}
                      onChange={(e) => updateSelectedNode({ runeIndex: Number(e.target.value) })}
                      className="border border-slate-700 bg-[#05080f] px-2 py-1 text-[11px] text-sky-200"
                    >
                      {FUTHORC_RUNE_FORCE_TABLE.map((r, idx) => (
                        <option key={r.glyph} value={idx}>
                          {r.glyph} {r.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Proyectos guardados */}
          <div className="border border-slate-800 bg-[#0b111e] p-3.5 space-y-2">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <FolderOpen className="h-3.5 w-3.5 text-sky-300" />
              <span>Proyectos Guardados ({savedProjects.length})</span>
            </div>
            {savedProjects.length === 0 ? (
              <p className="text-[11px] text-slate-400">
                Pulsa "Guardar Proyecto" para conservar tu composición y abrirla cuando regreses.
              </p>
            ) : (
              <div className="max-h-32 space-y-1.5 overflow-y-auto">
                {[...savedProjects].reverse().map((proj) => (
                  <div
                    key={proj.id}
                    className="flex items-center justify-between border border-slate-800 bg-[#05080f] px-2.5 py-1.5 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => handleLoadProject(proj)}
                      className="min-w-0 flex-1 truncate text-left font-medium text-slate-200 hover:text-sky-300"
                    >
                      {proj.title} ({proj.nodesCount} nodos)
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteProject(proj.id)}
                      aria-label={`Eliminar ${proj.title}`}
                      className="ml-2 text-slate-500 hover:text-rose-300"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
