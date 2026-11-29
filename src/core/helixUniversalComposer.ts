import {
  buildWorldEntitySdf,
  FUTHORC_RUNE_FORCE_TABLE,
  WorldEntityKind,
} from './helixCinemaTemporalEngine';
import {
  AvatarParametricSpec,
  buildPresetSdf,
  extractIsoSurfaceMesh,
  generateParametricAvatarAsset,
  ProceduralMeshData,
  ProceduralSculptPreset,
  Vec3,
} from './helixProceduralHyperEngine';

export type UniversalDomain =
  | 'cinematography'
  | 'architecture'
  | 'science'
  | 'avatar'
  | 'sculpture2d3d';

export type UniversalMaterialId =
  | 'skin'
  | 'ceramic'
  | 'titanium'
  | 'gold_bronze'
  | 'ocean_crystal';

export type UniversalArchetypeId =
  | 'davinci_dome'
  | 'golden_arch'
  | 'helix_column'
  | 'monolith'
  | 'organic_torus'
  | 'alpine_rock'
  | 'golden_tree'
  | 'building_shell'
  | 'forged_tool'
  | 'avatar_guardian';

export interface UniversalNodeParams {
  twist?: number;
  ribCount?: number;
  goldenScale?: number;
  avatarBuild?: 'masculine' | 'feminine' | 'neutral';
  avatarHeightM?: number;
}

export interface UniversalNode {
  id: string;
  name: string;
  domain: UniversalDomain;
  archetype: UniversalArchetypeId;
  position: Vec3;
  rotationYDeg: number;
  scale: number;
  material: UniversalMaterialId;
  runeIndex: number; // 0..32 (mapeado a P33)
  params?: UniversalNodeParams;
}

export interface UniversalWorldProject {
  version: string;
  id: string;
  title: string;
  author: string;
  createdAtIso: string;
  updatedAtIso: string;
  nodes: UniversalNode[];
  galdrFramesCount: number;
  sha256?: string;
}

export interface CoherenceDiagnostic {
  nodeId: string;
  nodeName: string;
  rule: 'GRAVITY_ANCHOR' | 'TORSION_LIMIT' | 'POSITIVE_SCALE' | 'COPRIME_HARMONY';
  message: string;
}

export interface CoherenceAuditReport {
  isCoherent: boolean;
  fixesApplied: number;
  diagnostics: CoherenceDiagnostic[];
  nodes: UniversalNode[];
}

export interface GoapAgentState {
  id: string;
  name: string;
  position: Vec3;
  velocity: Vec3;
  maxSpeedMs: number;
  energy: number; // 0..100
  harmony: number; // 0..100
  currentAction: 'Explorar' | 'RecargarCristal' | 'ArmonizarRuna';
  targetPos: Vec3;
  runeIndex: number;
}

export const HRR_MEMORY_DIM = 64;

const ARCHETYPE_SIGNATURES: Record<
  UniversalArchetypeId,
  { domain: UniversalDomain; material: UniversalMaterialId; label: string; tokens: string[] }
> = {
  davinci_dome: {
    domain: 'architecture',
    material: 'gold_bronze',
    label: 'Cúpula Da Vinci',
    tokens: ['cupula', 'domo', 'leonardo', 'davinci', 'templo', 'boveda', 'renacimiento', 'epico', 'arquitectura'],
  },
  golden_arch: {
    domain: 'architecture',
    material: 'ceramic',
    label: 'Puente Áureo',
    tokens: ['puente', 'arco', 'acueducto', 'portal', 'piedra', 'aureo', 'pabellon'],
  },
  helix_column: {
    domain: 'architecture',
    material: 'gold_bronze',
    label: 'Columna Helicoidal',
    tokens: ['columna', 'pilar', 'torre', 'obelisco', 'espiral', 'estria', 'antiguo'],
  },
  monolith: {
    domain: 'sculpture2d3d',
    material: 'titanium',
    label: 'Monolito',
    tokens: ['monolito', 'escultura', 'totem', 'prisma', 'cristal', 'corte', 'titanio'],
  },
  organic_torus: {
    domain: 'science',
    material: 'ocean_crystal',
    label: 'Toroide Cuántico',
    tokens: ['toroide', 'anillo', 'cuantico', 'atomo', 'molecula', 'energia', 'luz', 'campo'],
  },
  alpine_rock: {
    domain: 'sculpture2d3d',
    material: 'ceramic',
    label: 'Roca Alpina',
    tokens: ['roca', 'montana', 'terreno', 'piedra', 'acantilado', 'paisaje'],
  },
  golden_tree: {
    domain: 'science',
    material: 'ceramic',
    label: 'Árbol Áureo',
    tokens: ['arbol', 'bosque', 'planta', 'vida', 'naturaleza', 'madera', 'jardin'],
  },
  building_shell: {
    domain: 'architecture',
    material: 'ceramic',
    label: 'Pabellón Base',
    tokens: ['edificio', 'casa', 'refugio', 'taller', 'cabana', 'ciudad', 'palacio'],
  },
  forged_tool: {
    domain: 'sculpture2d3d',
    material: 'titanium',
    label: 'Herramienta Forjada',
    tokens: ['herramienta', 'llave', 'forja', 'espada', 'mecanismo', 'instrumento'],
  },
  avatar_guardian: {
    domain: 'avatar',
    material: 'skin',
    label: 'Avatar Guardián',
    tokens: ['avatar', 'persona', 'humano', 'guardian', 'explorador', 'arquitecto', 'heroe', 'npc'],
  },
};

export function normalizeSpanishText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hashTokenVector(token: string, dim = HRR_MEMORY_DIM): Float32Array {
  const vec = new Float32Array(dim);
  let seed = 2166136261;
  for (let i = 0; i < token.length; i++) {
    seed ^= token.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  let normSq = 0;
  for (let i = 0; i < dim; i++) {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    const val = ((seed >>> 0) % 2000) / 1000 - 1;
    vec[i] = val;
    normSq += val * val;
  }
  const invNorm = normSq > 1e-8 ? 1 / Math.sqrt(normSq) : 1;
  for (let i = 0; i < dim; i++) vec[i] *= invNorm;
  return vec;
}

export function circularConvolveHrr(a: Float32Array, b: Float32Array): Float32Array {
  const n = a.length;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    let sum = 0;
    for (let j = 0; j < n; j++) {
      sum += a[j] * b[(i - j + n) % n];
    }
    out[i] = sum;
  }
  return out;
}

export function cosineSimilarityHrr(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  const denom = Math.sqrt(magA) * Math.sqrt(magB);
  return denom > 1e-8 ? dot / denom : 0;
}

/**
 * Memoria Semántica HRR Determinista:
 * Mapea descripciones en lenguaje natural a nodos 3D coherentes multi-disciplina
 * y aprende preferencias de estilo mediante refuerzo vectorial ligero.
 */
export class HrrSemanticMemory {
  private readonly archetypeTraces: Map<UniversalArchetypeId, Float32Array> = new Map();
  public preferenceTrace: Float32Array = new Float32Array(HRR_MEMORY_DIM);

  constructor() {
    (Object.keys(ARCHETYPE_SIGNATURES) as UniversalArchetypeId[]).forEach((archId) => {
      const trace = new Float32Array(HRR_MEMORY_DIM);
      const roleVec = hashTokenVector(`role_${ARCHETYPE_SIGNATURES[archId].domain}`);
      for (const tok of ARCHETYPE_SIGNATURES[archId].tokens) {
        const bound = circularConvolveHrr(roleVec, hashTokenVector(tok));
        for (let i = 0; i < HRR_MEMORY_DIM; i++) trace[i] += bound[i];
      }
      this.archetypeTraces.set(archId, trace);
    });
  }

  public reinforcePreference(concept: string, weight = 0.25): void {
    const clean = normalizeSpanishText(concept);
    if (!clean) return;
    const words = clean.split(' ').filter(Boolean);
    for (const w of words) {
      const hv = hashTokenVector(w);
      for (let i = 0; i < HRR_MEMORY_DIM; i++) {
        this.preferenceTrace[i] += hv[i] * weight;
      }
    }
  }

  public interpretPromptToNode(
    rawPrompt: string,
    existingNodes: UniversalNode[] = [],
  ): { node: UniversalNode; matchedArchetype: UniversalArchetypeId; confidence: number } {
    const clean = normalizeSpanishText(rawPrompt);
    const words = clean.split(' ').filter(Boolean);

    // 1. Puntuación combinada léxica + similitud coseno HRR
    let bestArch: UniversalArchetypeId = 'davinci_dome';
    let bestScore = -Infinity;

    for (const archId of Object.keys(ARCHETYPE_SIGNATURES) as UniversalArchetypeId[]) {
      const meta = ARCHETYPE_SIGNATURES[archId];
      const roleVec = hashTokenVector(`role_${meta.domain}`);
      const queryVec = new Float32Array(HRR_MEMORY_DIM);
      let lexicalHits = 0;

      for (const w of words) {
        const bound = circularConvolveHrr(roleVec, hashTokenVector(w));
        for (let i = 0; i < HRR_MEMORY_DIM; i++) queryVec[i] += bound[i];
        if (meta.tokens.some((tok) => w.includes(tok) || tok.includes(w))) {
          lexicalHits += 1.4;
        }
      }
      const trace = this.archetypeTraces.get(archId)!;
      const hrrSim = cosineSimilarityHrr(queryVec, trace);
      const prefBoost = cosineSimilarityHrr(this.preferenceTrace, trace) * 0.15;
      const total = lexicalHits + hrrSim + prefBoost;
      if (total > bestScore) {
        bestScore = total;
        bestArch = archId;
      }
    }

    const meta = ARCHETYPE_SIGNATURES[bestArch];

    // 2. Material y propiedades físicas deducidas del texto
    let material: UniversalMaterialId = meta.material;
    if (/\b(bronce|oro|dorado|metal|antiguo|renacim)\b/.test(clean)) material = 'gold_bronze';
    else if (/\b(cristal|hielo|vidrio|agua|cuantic|luz|azul)\b/.test(clean)) material = 'ocean_crystal';
    else if (/\b(titanio|acero|plata|industrial)\b/.test(clean)) material = 'titanium';
    else if (/\b(marmol|ceramica|piedra|barro|blanco)\b/.test(clean)) material = 'ceramic';
    else if (/\b(piel|humano|organico)\b/.test(clean)) material = 'skin';

    let scale = 1.0;
    if (/\b(gigante|epico|monumental|grande|colosal)\b/.test(clean)) scale = 1.45;
    else if (/\b(pequeno|compacto|miniatura|detalle)\b/.test(clean)) scale = 0.72;

    const twist = /\b(espiral|torcid|helic|dinamic)\b/.test(clean) ? 1.5 : 0.85;
    const ribCount = /\b(denso|fino|multiple|gotico)\b/.test(clean) ? 10 : 8;

    // 3. Posición sin colisión siguiendo espiral áurea respecto a nodos existentes
    const idx = existingNodes.length;
    const goldenAngle = idx * 2.3999632;
    const radius = idx === 0 ? 0 : 2.4 + Math.sqrt(idx) * 1.15;
    const posX = idx === 0 ? 0 : Number((Math.cos(goldenAngle) * radius).toFixed(2));
    const posZ = idx === 0 ? 0 : Number((Math.sin(goldenAngle) * radius).toFixed(2));

    const runeIndex = (idx * 5 + words.length * 3) % FUTHORC_RUNE_FORCE_TABLE.length;
    const displayName = rawPrompt.trim()
      ? rawPrompt.trim().slice(0, 32)
      : `${meta.label} #${idx + 1}`;

    const rawNode: UniversalNode = {
      id: `node_${Date.now()}_${idx + 1}`,
      name: displayName,
      domain: meta.domain,
      archetype: bestArch,
      position: [posX, 0, posZ],
      rotationYDeg: Math.round((idx * 45) % 360),
      scale,
      material,
      runeIndex,
      params: {
        twist,
        ribCount,
        goldenScale: 1.0,
        avatarBuild: /\b(mujer|femenin|elena|nora)\b/.test(clean)
          ? 'feminine'
          : /\b(hombre|masculin|mateo)\b/.test(clean)
            ? 'masculine'
            : 'neutral',
        avatarHeightM: 1.75,
      },
    };

    const audited = verifyAndFixSceneCoherence([...existingNodes, rawNode]);
    const finalNode = audited.nodes[audited.nodes.length - 1];
    this.reinforcePreference(clean, 0.2);

    return {
      node: finalNode,
      matchedArchetype: bestArch,
      confidence: Number(Math.max(0.25, Math.min(0.99, 0.45 + bestScore * 0.2)).toFixed(2)),
    };
  }
}

/**
 * Verificador Determinista de Coherencia Física y Armónica (Equivalente TS de coherence_verifier.go):
 * 1. Anclaje gravitacional sobre plano suelo (y >= 0).
 * 2. Límite estructural Da Vinci de torsión helicoidal (<= PI).
 * 3. Escala positiva estricta (>= 0.25m).
 * 4. Desacoplamiento acústico P33 para evitar batimentos ásperos entre nodos cercanos (< 3.0 m).
 */
export function verifyAndFixSceneCoherence(inputNodes: UniversalNode[]): CoherenceAuditReport {
  const nodes: UniversalNode[] = inputNodes.map((n) => ({
    ...n,
    position: [...n.position] as Vec3,
    params: n.params ? { ...n.params } : undefined,
  }));

  const diagnostics: CoherenceDiagnostic[] = [];
  let fixesApplied = 0;

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i];

    if (node.position[1] < 0) {
      diagnostics.push({
        nodeId: node.id,
        nodeName: node.name,
        rule: 'GRAVITY_ANCHOR',
        message: `Anclado al plano suelo (y=${node.position[1].toFixed(2)}m → 0.00m).`,
      });
      node.position[1] = 0;
      fixesApplied++;
    }

    if (!Number.isFinite(node.scale) || node.scale < 0.25) {
      diagnostics.push({
        nodeId: node.id,
        nodeName: node.name,
        rule: 'POSITIVE_SCALE',
        message: `Escala corregida a rango métrico válido (${node.scale} → 1.0).`,
      });
      node.scale = 1.0;
      fixesApplied++;
    }

    if (node.params?.twist !== undefined && node.params.twist > Math.PI) {
      diagnostics.push({
        nodeId: node.id,
        nodeName: node.name,
        rule: 'TORSION_LIMIT',
        message: `Torsión excesiva suavizada a proporción áurea (1.618 rad).`,
      });
      node.params.twist = 1.6180339;
      fixesApplied++;
    }

    // Normalizar índice de runa al subanillo [0..32]
    node.runeIndex = ((Math.round(node.runeIndex) % 33) + 33) % 33;
  }

  // Verificar batimentos armónicos ásperos entre pares cercanos (< 3.0 m)
  for (let i = 0; i < nodes.length; i++) {
    for (let j = i + 1; j < nodes.length; j++) {
      const a = nodes[i];
      const b = nodes[j];
      const dist = Math.hypot(
        a.position[0] - b.position[0],
        a.position[1] - b.position[1],
        a.position[2] - b.position[2],
      );
      if (dist >= 3.0) continue;

      const hzA = FUTHORC_RUNE_FORCE_TABLE[a.runeIndex]?.pureHarmonicHz ?? 261.63;
      const hzB = FUTHORC_RUNE_FORCE_TABLE[b.runeIndex]?.pureHarmonicHz ?? 261.63;
      const ratio = hzA >= hzB ? hzA / Math.max(1, hzB) : hzB / Math.max(1, hzA);
      if (ratio > 1.02 && ratio < 1.12) {
        const nextIdx = (b.runeIndex + 7) % 33;
        b.runeIndex = nextIdx;
        diagnostics.push({
          nodeId: b.id,
          nodeName: b.name,
          rule: 'COPRIME_HARMONY',
          message: `Acorde coprimo ajustado (runa ${FUTHORC_RUNE_FORCE_TABLE[nextIdx].glyph}) para eliminar disonancia con "${a.name}".`,
        });
        fixesApplied++;
      }
    }
  }

  return {
    isCoherent: fixesApplied === 0,
    fixesApplied,
    diagnostics,
    nodes,
  };
}

/**
 * Genera la malla 3D métrica exacta para cualquier nodo del Compositor Universal,
 * reutilizando los extractores SDF / Avatares de HELIX con base apoyada en y = 0.
 */
export function buildUniversalNodeMesh(
  node: UniversalNode,
  resolution = 14,
): ProceduralMeshData {
  let mesh: ProceduralMeshData;
  if (node.archetype === 'avatar_guardian') {
    const spec: AvatarParametricSpec = {
      name: node.name,
      role: 'Agente Universal',
      personalityTrait: 'Coherente',
      obligations: ['Explorar entorno'],
      heightM: node.params?.avatarHeightM ?? 1.75,
      build: node.params?.avatarBuild ?? 'neutral',
      musculature: 0.45,
      weightFactor: 0.35,
      ageFactor: 0.28,
      armRaiseDeg: 12,
      hairLengthM: 0.22,
      hairFrizz: 0.2,
      seed: 137 + node.runeIndex * 7,
    };
    mesh = generateParametricAvatarAsset(spec, resolution).mesh;
  } else if (
    node.archetype === 'golden_tree' ||
    node.archetype === 'building_shell' ||
    node.archetype === 'forged_tool'
  ) {
    const sdf = buildWorldEntitySdf(node.archetype as WorldEntityKind, 137 + node.runeIndex * 11);
    mesh = extractIsoSurfaceMesh(sdf, 1.0, resolution, node.name);
  } else {
    const sdf = buildPresetSdf(node.archetype as ProceduralSculptPreset, {
      twist: node.params?.twist ?? 0.9,
      ribCount: node.params?.ribCount ?? 8,
      goldenScale: node.params?.goldenScale ?? 1.0,
    });
    mesh = extractIsoSurfaceMesh(sdf, 1.0, resolution, node.name);
  }

  // Normalizar la base de la malla exactamente sobre y = 0 para coherencia arquitectónica
  const minY = mesh.boundsMin[1];
  if (Number.isFinite(minY) && Math.abs(minY) > 1e-4) {
    const shiftedVerts = new Float32Array(mesh.vertices);
    for (let i = 1; i < shiftedVerts.length; i += 3) {
      shiftedVerts[i] -= minY;
    }
    return {
      ...mesh,
      vertices: shiftedVerts,
      boundsMin: [mesh.boundsMin[0], 0, mesh.boundsMin[2]],
      boundsMax: [mesh.boundsMax[0], mesh.boundsMax[1] - minY, mesh.boundsMax[2]],
    };
  }
  return mesh;
}

/**
 * Agente autónomo GOAP + navegación por campo de potencial SDF:
 * evade obstáculos del mundo compuesto sin colisiones ni navmesh prehorneado.
 */
export function stepAutonomousGoapAgent(
  agent: GoapAgentState,
  sceneNodes: UniversalNode[],
  dtSec: number,
  timeSec: number,
): GoapAgentState {
  const dt = Math.max(0.005, Math.min(0.05, dtSec));
  let energy = Math.max(0, Math.min(100, agent.energy - dt * 3.8));
  let harmony = Math.max(0, Math.min(100, agent.harmony - dt * 2.4));

  // 1. Selección de meta GOAP determinista
  let nextAction: GoapAgentState['currentAction'] = 'Explorar';
  let target: Vec3 = [
    Math.cos(timeSec * 0.45 + agent.runeIndex) * 3.6,
    0,
    Math.sin(timeSec * 0.38 + agent.runeIndex * 1.3) * 3.6,
  ];

  const crystalNode = sceneNodes.find(
    (n) => n.archetype === 'organic_torus' || n.archetype === 'davinci_dome' || n.archetype === 'monolith',
  );
  const soundNode = sceneNodes.find(
    (n) => n.archetype === 'helix_column' || n.archetype === 'golden_tree',
  );

  if (energy < 35 && crystalNode) {
    nextAction = 'RecargarCristal';
    target = [crystalNode.position[0], 0, crystalNode.position[2]];
  } else if (harmony < 45 && soundNode) {
    nextAction = 'ArmonizarRuna';
    target = [soundNode.position[0], 0, soundNode.position[2]];
  } else if (sceneNodes.length > 0 && energy >= 35 && harmony >= 45) {
    const tourIdx = Math.floor(timeSec / 5) % sceneNodes.length;
    const focus = sceneNodes[tourIdx];
    const orbitAngle = timeSec * 0.65 + agent.runeIndex;
    const orbitDist = 1.65 * focus.scale;
    target = [
      focus.position[0] + Math.cos(orbitAngle) * orbitDist,
      0,
      focus.position[2] + Math.sin(orbitAngle) * orbitDist,
    ];
  }

  // 2. Fuerza atractiva hacia meta
  let fx = target[0] - agent.position[0];
  let fz = target[2] - agent.position[2];
  const distToTarget = Math.hypot(fx, fz);
  if (distToTarget > 0.05) {
    fx /= distToTarget;
    fz /= distToTarget;
  } else {
    fx = 0;
    fz = 0;
  }

  // Recarga cuando alcanza el objetivo cercano
  if (nextAction === 'RecargarCristal' && distToTarget < 1.8) {
    energy = Math.min(100, energy + dt * 42);
  }
  if (nextAction === 'ArmonizarRuna' && distToTarget < 1.8) {
    harmony = Math.min(100, harmony + dt * 38);
  }

  // 3. Repulsión analítica por SDF de cada nodo en la escena
  for (const node of sceneNodes) {
    const rx = agent.position[0] - node.position[0];
    const rz = agent.position[2] - node.position[2];
    const dist = Math.hypot(rx, rz);
    const safeRadius = 1.15 * Math.max(0.6, node.scale);
    if (dist < safeRadius) {
      const push = ((safeRadius - dist) / safeRadius) * 2.8;
      if (dist > 1e-4) {
        fx += (rx / dist) * push;
        fz += (rz / dist) * push;
      } else {
        fx += 1.0;
      }
    }
  }

  // 4. Integración suave + límite de velocidad
  let vx = agent.velocity[0] * 0.85 + fx * agent.maxSpeedMs * 0.35;
  let vz = agent.velocity[2] * 0.85 + fz * agent.maxSpeedMs * 0.35;
  const speed = Math.hypot(vx, vz);
  if (speed > agent.maxSpeedMs) {
    vx = (vx / speed) * agent.maxSpeedMs;
    vz = (vz / speed) * agent.maxSpeedMs;
  }

  const nextX = Math.max(-7.5, Math.min(7.5, agent.position[0] + vx * dt));
  const nextZ = Math.max(-7.5, Math.min(7.5, agent.position[2] + vz * dt));

  return {
    ...agent,
    position: [nextX, 0, nextZ],
    velocity: [vx, 0, vz],
    energy: Number(energy.toFixed(1)),
    harmony: Number(harmony.toFixed(1)),
    currentAction: nextAction,
    targetPos: target,
  };
}

export async function computeSha256Hex(text: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const bytes = new TextEncoder().encode(text);
    const digest = await crypto.subtle.digest('SHA-256', bytes);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Fallback determinista para entornos sin subtle
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16).padStart(64, '0');
}

export function createStarterUniversalNodes(): UniversalNode[] {
  return [
    {
      id: 'starter_dome',
      name: 'Cúpula Da Vinci Central',
      domain: 'architecture',
      archetype: 'davinci_dome',
      position: [0, 0, 0],
      rotationYDeg: 0,
      scale: 1.2,
      material: 'gold_bronze',
      runeIndex: 0,
      params: { twist: 0.9, ribCount: 10, goldenScale: 1.05 },
    },
    {
      id: 'starter_column',
      name: 'Columna Helicoidal Este',
      domain: 'architecture',
      archetype: 'helix_column',
      position: [2.6, 0, -1.4],
      rotationYDeg: 35,
      scale: 1.05,
      material: 'ceramic',
      runeIndex: 4,
      params: { twist: 1.6, ribCount: 8, goldenScale: 1.0 },
    },
    {
      id: 'starter_torus',
      name: 'Toroide Cuántico Oeste',
      domain: 'science',
      archetype: 'organic_torus',
      position: [-2.5, 0, 1.2],
      rotationYDeg: 20,
      scale: 0.95,
      material: 'ocean_crystal',
      runeIndex: 11,
      params: { twist: 0.8, goldenScale: 1.0 },
    },
  ];
}
