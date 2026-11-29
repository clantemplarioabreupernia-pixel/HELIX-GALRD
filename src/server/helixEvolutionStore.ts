import fs from 'node:fs';
import path from 'node:path';

export interface EvolutionAppBuildRecord {
  id: string;
  slug: string;
  appName: string;
  archetype: string;
  stack: string;
  prompt: string;
  godelProduct: string;
  pccSha256: string;
  smtStatus: string;
  filesCount: number;
  createdAtIso: string;
}

export interface EvolutionColabRunRecord {
  id: string;
  cellId: string;
  title: string;
  durationMs: number;
  status: 'ok' | 'err';
  summary: string;
  createdAtIso: string;
}

export interface EvolutionHardwareEventRecord {
  id: string;
  source: string;
  summary: string;
  rttMs?: number;
  createdAtIso: string;
}

export interface EvolutionAvatarRecord {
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

export interface EvolutionUniversalProjectRecord {
  id: string;
  title: string;
  author: string;
  sha256: string;
  nodesCount: number;
  projectJson: string;
  createdAtIso: string;
  updatedAtIso: string;
}

export interface HelixEvolutionMemoryState {
  version: number;
  updatedAtIso: string;
  appBuilds: EvolutionAppBuildRecord[];
  colabRuns: EvolutionColabRunRecord[];
  hardwareEvents: EvolutionHardwareEventRecord[];
  avatars: EvolutionAvatarRecord[];
  projects: EvolutionUniversalProjectRecord[];
}

const MEMORY_FILE = 'helix_evolution_memory.json';

function createEmptyMemory(): HelixEvolutionMemoryState {
  return {
    version: 1,
    updatedAtIso: new Date().toISOString(),
    appBuilds: [],
    colabRuns: [],
    hardwareEvents: [],
    avatars: [],
    projects: [],
  };
}

export function loadEvolutionMemory(baseDir: string): HelixEvolutionMemoryState {
  const filePath = path.join(baseDir, MEMORY_FILE);
  if (!fs.existsSync(filePath)) {
    return createEmptyMemory();
  }
  try {
    const raw = fs.readFileSync(filePath, 'utf8');
    const parsed = JSON.parse(raw) as Partial<HelixEvolutionMemoryState>;
    return {
      version: 1,
      updatedAtIso: typeof parsed.updatedAtIso === 'string' ? parsed.updatedAtIso : new Date().toISOString(),
      appBuilds: Array.isArray(parsed.appBuilds) ? parsed.appBuilds.slice(-60) : [],
      colabRuns: Array.isArray(parsed.colabRuns) ? parsed.colabRuns.slice(-120) : [],
      hardwareEvents: Array.isArray(parsed.hardwareEvents) ? parsed.hardwareEvents.slice(-80) : [],
      avatars: Array.isArray(parsed.avatars) ? parsed.avatars.slice(-40) : [],
      projects: Array.isArray(parsed.projects) ? parsed.projects.slice(-40) : [],
    };
  } catch {
    return createEmptyMemory();
  }
}

export function saveEvolutionMemory(baseDir: string, state: HelixEvolutionMemoryState): void {
  const filePath = path.join(baseDir, MEMORY_FILE);
  const next: HelixEvolutionMemoryState = {
    ...state,
    updatedAtIso: new Date().toISOString(),
    appBuilds: state.appBuilds.slice(-60),
    colabRuns: state.colabRuns.slice(-120),
    hardwareEvents: state.hardwareEvents.slice(-80),
    avatars: (state.avatars ?? []).slice(-40),
    projects: (state.projects ?? []).slice(-40),
  };
  fs.writeFileSync(filePath, JSON.stringify(next, null, 2), 'utf8');
}

export function recordAppBuildInMemory(
  baseDir: string,
  entry: Omit<EvolutionAppBuildRecord, 'id' | 'createdAtIso'>,
): HelixEvolutionMemoryState {
  const current = loadEvolutionMemory(baseDir);
  const rec: EvolutionAppBuildRecord = {
    ...entry,
    id: `app_${Date.now()}_${current.appBuilds.length + 1}`,
    createdAtIso: new Date().toISOString(),
  };
  current.appBuilds.push(rec);
  saveEvolutionMemory(baseDir, current);
  return current;
}

export function recordColabRunInMemory(
  baseDir: string,
  entry: Omit<EvolutionColabRunRecord, 'id' | 'createdAtIso'>,
): HelixEvolutionMemoryState {
  const current = loadEvolutionMemory(baseDir);
  const rec: EvolutionColabRunRecord = {
    ...entry,
    id: `colab_${Date.now()}_${current.colabRuns.length + 1}`,
    createdAtIso: new Date().toISOString(),
  };
  current.colabRuns.push(rec);
  saveEvolutionMemory(baseDir, current);
  return current;
}

export function recordHardwareEventInMemory(
  baseDir: string,
  entry: Omit<EvolutionHardwareEventRecord, 'id' | 'createdAtIso'>,
): HelixEvolutionMemoryState {
  const current = loadEvolutionMemory(baseDir);
  const rec: EvolutionHardwareEventRecord = {
    ...entry,
    id: `hw_${Date.now()}_${current.hardwareEvents.length + 1}`,
    createdAtIso: new Date().toISOString(),
  };
  current.hardwareEvents.push(rec);
  saveEvolutionMemory(baseDir, current);
  return current;
}

export function recordAvatarInMemory(
  baseDir: string,
  entry: Omit<EvolutionAvatarRecord, 'id' | 'createdAtIso'>,
): HelixEvolutionMemoryState {
  const current = loadEvolutionMemory(baseDir);
  const rec: EvolutionAvatarRecord = {
    ...entry,
    id: `avatar_${Date.now()}_${current.avatars.length + 1}`,
    createdAtIso: new Date().toISOString(),
  };
  current.avatars.push(rec);
  saveEvolutionMemory(baseDir, current);
  return current;
}

export function recordProjectInMemory(
  baseDir: string,
  entry: Omit<EvolutionUniversalProjectRecord, 'createdAtIso' | 'updatedAtIso'>,
): { memory: HelixEvolutionMemoryState; project: EvolutionUniversalProjectRecord } {
  const current = loadEvolutionMemory(baseDir);
  const nowIso = new Date().toISOString();
  const idx = current.projects.findIndex((p) => p.id === entry.id);
  const project: EvolutionUniversalProjectRecord = {
    ...entry,
    createdAtIso: idx >= 0 ? current.projects[idx].createdAtIso : nowIso,
    updatedAtIso: nowIso,
  };
  if (idx >= 0) {
    current.projects[idx] = project;
  } else {
    current.projects.push(project);
  }
  saveEvolutionMemory(baseDir, current);
  return { memory: current, project };
}

export function deleteProjectFromMemory(
  baseDir: string,
  projectId: string,
): { memory: HelixEvolutionMemoryState; deleted: boolean } {
  const current = loadEvolutionMemory(baseDir);
  const before = current.projects.length;
  current.projects = current.projects.filter((p) => p.id !== projectId);
  const deleted = current.projects.length < before;
  if (deleted) {
    saveEvolutionMemory(baseDir, current);
  }
  return { memory: current, deleted };
}

export function clearEvolutionMemory(baseDir: string): HelixEvolutionMemoryState {
  const empty = createEmptyMemory();
  saveEvolutionMemory(baseDir, empty);
  return empty;
}
