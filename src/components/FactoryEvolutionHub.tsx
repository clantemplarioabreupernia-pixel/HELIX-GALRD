import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Cpu,
  Database,
  Download,
  FileCode2,
  FolderArchive,
  Play,
  Plug,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  APP_FACTORY_PRESETS,
  AppTargetStack,
  generateEsp32ArduinoSketch,
  generatePcDaemonGoBridge,
  HardwareTelemetryFrame,
  HELIX_BIOPIXEL_WGSL_COMPUTE,
  isWebSerialSupported,
  ParallelComputeStepReport,
  parseHardwareTelemetryLine,
  probeWebGpuCapability,
  runParallelBiopixelComputeStep,
  synthesizeCompleteHelixApp,
  SynthesizedAppBundle,
  WebGpuCapabilityProbe,
} from '../core';
import { triggerZipDownload } from '../utils/zipBuilder';
import { DEFAULT_HELIX_PHYSICS_PROGRAM } from '../utils/helixVm';
import type { LiquidMorphShape } from './LiquidBiopixelCanvas';
import { CommunityAvatarSummary, ProceduralCreatorStudio } from './ProceduralCreatorStudio';

type EvolutionPillarTab = 'creator' | 'factory' | 'webgpu_smt' | 'memory' | 'hardware';

interface EvolutionMemoryView {
  updatedAtIso: string;
  appBuilds: {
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
  }[];
  colabRuns: {
    id: string;
    cellId: string;
    title: string;
    durationMs: number;
    status: 'ok' | 'err';
    summary: string;
    createdAtIso: string;
  }[];
  hardwareEvents: {
    id: string;
    source: string;
    summary: string;
    rttMs?: number;
    createdAtIso: string;
  }[];
  avatars?: CommunityAvatarSummary[];
}

interface SmtVerifyResponse {
  ok: boolean;
  solverEngine: string;
  nativeZ3Installed: boolean;
  nativeZ3Output: string;
  durationMs: number;
  smt2Script: string;
  audit?: {
    approved: boolean;
    reason: string;
    godelProduct: string;
    pccCertificateSha256: string;
  };
}

interface FactoryEvolutionHubProps {
  onProjectToBiopixel: (shape: LiquidMorphShape, accentHex?: string, promptNote?: string) => void;
}

export function FactoryEvolutionHub({ onProjectToBiopixel }: FactoryEvolutionHubProps) {
  const [activeTab, setActiveTab] = useState<EvolutionPillarTab>('creator');

  // 1. App Factory State
  const [factoryPrompt, setFactoryPrompt] = useState(APP_FACTORY_PRESETS[0].prompt);
  const [factoryAppName, setFactoryAppName] = useState('');
  const [factoryStack, setFactoryStack] = useState<AppTargetStack>('web-vite-ts');
  const [isSynthesizing, setIsSynthesizing] = useState(false);
  const [aiRefinedFlag, setAiRefinedFlag] = useState<boolean | null>(null);
  const [bundle, setBundle] = useState<SynthesizedAppBundle>(() =>
    synthesizeCompleteHelixApp({
      prompt: APP_FACTORY_PRESETS[0].prompt,
      stack: 'web-vite-ts',
    }),
  );
  const [selectedFileIndex, setSelectedFileIndex] = useState(0);

  // 2. WebGPU + SMT-LIBv2 State
  const [gpuProbe, setGpuProbe] = useState<WebGpuCapabilityProbe | null>(null);
  const [particleCount, setParticleCount] = useState(4096);
  const [curlGain, setCurlGain] = useState(0.45);
  const [viscosityEta, setViscosityEta] = useState(0.08);
  const [gpuReport, setGpuReport] = useState<ParallelComputeStepReport | null>(null);
  const [isRunningGpu, setIsRunningGpu] = useState(false);
  const [showWgslSource, setShowWgslSource] = useState(false);

  const [smtHlxInput, setSmtHlxInput] = useState(DEFAULT_HELIX_PHYSICS_PROGRAM);
  const [smtResult, setSmtResult] = useState<SmtVerifyResponse | null>(null);
  const [isRunningSmt, setIsRunningSmt] = useState(false);

  // 3. Evolutionary Memory State
  const [memoryData, setMemoryData] = useState<EvolutionMemoryView | null>(null);
  const [memoryLoading, setMemoryLoading] = useState(false);
  const [memoryError, setMemoryError] = useState<string | null>(null);

  // 4. Hardware Bridge State (/ws + WebSerial)
  const wsRef = useRef<WebSocket | null>(null);
  const pingSentTsRef = useRef<number>(0);
  const [wsConnected, setWsConnected] = useState(false);
  const [wsRttMs, setWsRttMs] = useState<number | null>(null);
  const [wsFrames, setWsFrames] = useState<string[]>([]);
  const [serialSupported] = useState(() => isWebSerialSupported());
  const [serialConnected, setSerialConnected] = useState(false);
  const [serialNotice, setSerialNotice] = useState<string | null>(null);
  const [hardwareFrames, setHardwareFrames] = useState<HardwareTelemetryFrame[]>([]);
  const [bridgeCodeKind, setBridgeCodeKind] = useState<'esp32' | 'go_daemon'>('esp32');
  const [copiedBridgeCode, setCopiedBridgeCode] = useState(false);

  const refreshMemory = useCallback(async () => {
    setMemoryLoading(true);
    setMemoryError(null);
    try {
      const res = await fetch('/api/evolution/memory');
      const data = (await res.json()) as { ok?: boolean; memory?: EvolutionMemoryView; error?: string };
      if (!res.ok || !data.ok || !data.memory) {
        setMemoryError(data.error || 'No se pudo cargar la memoria evolutiva.');
      } else {
        setMemoryData(data.memory);
      }
    } catch {
      setMemoryError('Error de red al consultar /api/evolution/memory.');
    } finally {
      setMemoryLoading(false);
    }
  }, []);

  useEffect(() => {
    void probeWebGpuCapability().then(setGpuProbe);
    void refreshMemory();
  }, [refreshMemory]);

  useEffect(() => {
    return () => {
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
    };
  }, []);

  const handleSynthesizeApp = async () => {
    const cleanPrompt = factoryPrompt.trim();
    if (!cleanPrompt || isSynthesizing) return;
    setIsSynthesizing(true);
    setAiRefinedFlag(null);

    let aiName = factoryAppName.trim() || undefined;
    let aiFeatures: string[] | undefined;

    try {
      const res = await fetch('/api/factory/synthesize', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: cleanPrompt,
          appName: aiName,
          stack: factoryStack,
        }),
      });
      if (res.ok) {
        const data = (await res.json()) as {
          ok?: boolean;
          refinedByGemini?: boolean;
          appName?: string;
          aiFeatures?: string[];
        };
        if (data.appName && !aiName) aiName = data.appName;
        if (Array.isArray(data.aiFeatures) && data.aiFeatures.length > 0) aiFeatures = data.aiFeatures;
        setAiRefinedFlag(Boolean(data.refinedByGemini));
      }
    } catch {
      setAiRefinedFlag(false);
    }

    const built = synthesizeCompleteHelixApp({
      prompt: cleanPrompt,
      appName: aiName,
      stack: factoryStack,
      aiFeatures,
    });
    setBundle(built);
    setSelectedFileIndex(0);

    try {
      await fetch('/api/evolution/memory', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'appBuild',
          payload: {
            slug: built.slug,
            appName: built.appName,
            archetype: built.archetype,
            stack: built.stack,
            prompt: cleanPrompt,
            godelProduct: built.godelProduct,
            pccSha256: built.pccSha256,
            smtStatus: built.smtStatus,
            filesCount: built.files.length,
          },
        }),
      });
      void refreshMemory();
    } catch {
      // No bloquear descarga local si la persistencia falla
    } finally {
      setIsSynthesizing(false);
    }
  };

  const handleDispatchCompute = async () => {
    setIsRunningGpu(true);
    try {
      const report = await runParallelBiopixelComputeStep({
        particleCount,
        curlGain,
        viscosityEta,
        dtSec: 0.016,
        substeps: 6,
      });
      setGpuReport(report);
    } finally {
      setIsRunningGpu(false);
    }
  };

  const handleRunServerSmt = async () => {
    setIsRunningSmt(true);
    try {
      const res = await fetch('/api/smt/verify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          hlxScript: smtHlxInput,
          title: bundle.appName,
        }),
      });
      const data = (await res.json()) as SmtVerifyResponse;
      setSmtResult(data);
    } catch {
      setSmtResult({
        ok: false,
        solverEngine: 'NETWORK_ERROR',
        nativeZ3Installed: false,
        nativeZ3Output: 'No se pudo contactar con /api/smt/verify.',
        durationMs: 0,
        smt2Script: '',
      });
    } finally {
      setIsRunningSmt(false);
    }
  };

  const handleClearMemory = async () => {
    await fetch('/api/evolution/memory', { method: 'DELETE' });
    void refreshMemory();
  };

  const handleToggleWs = () => {
    if (wsRef.current) {
      wsRef.current.close();
      wsRef.current = null;
      setWsConnected(false);
      return;
    }
    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = new WebSocket(`${proto}//${window.location.host}/ws`);
    ws.onopen = () => {
      setWsConnected(true);
      pingSentTsRef.current = performance.now();
      ws.send(JSON.stringify({ type: 'ping', clientTs: Date.now() }));
    };
    ws.onmessage = (evt) => {
      const text = String(evt.data);
      try {
        const msg = JSON.parse(text) as Record<string, unknown>;
        if (msg.type === 'pong') {
          const rtt = Number((performance.now() - pingSentTsRef.current).toFixed(2));
          setWsRttMs(rtt);
          return;
        }
        if (msg.type === 'device_frame') {
          const parsed = parseHardwareTelemetryLine(
            JSON.stringify(msg.payload ?? {}),
            'pc_go_daemon',
          );
          if (parsed) setHardwareFrames((prev) => [parsed, ...prev].slice(0, 20));
        }
      } catch {
        // Ignorar líneas no JSON
      }
      setWsFrames((prev) => [`[${new Date().toLocaleTimeString('es-ES')}] ${text.slice(0, 140)}`, ...prev].slice(0, 18));
    };
    ws.onclose = () => {
      setWsConnected(false);
      wsRef.current = null;
    };
    wsRef.current = ws;
  };

  const handleSendWsPing = () => {
    if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return;
    pingSentTsRef.current = performance.now();
    wsRef.current.send(JSON.stringify({ type: 'ping', clientTs: Date.now() }));
  };

  const handleConnectWebSerial = async () => {
    if (!serialSupported) {
      setSerialNotice('Este navegador o contexto sandbox no expone navigator.serial.');
      return;
    }
    try {
      setSerialNotice(null);
      const navSerial = navigator as unknown as {
        serial: {
          requestPort(): Promise<{
            open(opts: { baudRate: number }): Promise<void>;
            readable: ReadableStream<Uint8Array> | null;
          }>;
        };
      };
      const port = await navSerial.serial.requestPort();
      await port.open({ baudRate: 115200 });
      setSerialConnected(true);
      if (port.readable) {
        const reader = port.readable.getReader();
        const decoder = new TextDecoder();
        let lineBuf = '';
        void (async () => {
          try {
            while (true) {
              const { value, done } = await reader.read();
              if (done) break;
              lineBuf += decoder.decode(value, { stream: true });
              const lines = lineBuf.split(/\r?\n/);
              lineBuf = lines.pop() ?? '';
              for (const ln of lines) {
                const frame = parseHardwareTelemetryLine(ln, 'esp32_webserial');
                if (frame) {
                  setHardwareFrames((prev) => [frame, ...prev].slice(0, 20));
                }
              }
            }
          } catch {
            setSerialConnected(false);
          }
        })();
      }
    } catch (err) {
      setSerialNotice(err instanceof Error ? err.message : 'Selección de puerto USB cancelada.');
    }
  };

  const selectedFile = bundle.files[selectedFileIndex] ?? bundle.files[0];
  const selectedFileText = useMemo(() => {
    if (!selectedFile) return '';
    return typeof selectedFile.content === 'string'
      ? selectedFile.content
      : new TextDecoder().decode(selectedFile.content);
  }, [selectedFile]);

  const bridgeSnippet = useMemo(() => {
    const wsUrl =
      typeof window !== 'undefined'
        ? `${window.location.protocol === 'https:' ? 'wss:' : 'ws:'}//${window.location.host}/ws`
        : 'ws://localhost:3000/ws';
    return bridgeCodeKind === 'esp32'
      ? generateEsp32ArduinoSketch()
      : generatePcDaemonGoBridge(wsUrl);
  }, [bridgeCodeKind]);

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[#060a14] text-slate-100">
      {/* Encabezado de sub-navegación plano y limpio */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-4 border-b border-slate-800 bg-[#080d1a] px-6 py-3">
        <div>
          <h2 className="text-sm font-semibold text-white">Estudio 3D, Fábrica Evolutiva & GPU</h2>
          <p className="text-xs text-slate-400">
            Creador 3D (.obj/.stl/.gltf) · Compilador 1-Prompt (.zip) · GPU & Verificador · Memoria · Hardware
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-1 bg-[#05080f] p-1 border border-slate-800">
          {(
            [
              { id: 'creator', label: '00. Creador 3D & Avatares', icon: Sparkles },
              { id: 'factory', label: '01. Fábrica Apps', icon: FolderArchive },
              { id: 'webgpu_smt', label: '02. GPU & SMT', icon: Cpu },
              { id: 'memory', label: '03. Memoria Evolutiva', icon: Database },
              { id: 'hardware', label: '04. Puente Físico', icon: Plug },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`inline-flex items-center gap-1.5 whitespace-nowrap px-3 py-1.5 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-sky-500/20 text-sky-200 border border-sky-500/40'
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

      {/* Contenido scrollable */}
      <div className="min-h-0 flex-1 overflow-y-auto p-6">
        {activeTab === 'creator' && (
          <ProceduralCreatorStudio
            savedAvatars={memoryData?.avatars ?? []}
            onRefreshMemory={refreshMemory}
            onProjectToBiopixel={onProjectToBiopixel}
          />
        )}

        {activeTab === 'factory' && (
          <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-5">
              <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-3">
                <div className="text-xs font-semibold text-white">1. Especificación 1-Prompt → Repositorio</div>
                <div className="flex flex-wrap gap-1.5">
                  {APP_FACTORY_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        setFactoryPrompt(preset.prompt);
                        setFactoryStack(preset.stack);
                        setFactoryAppName(preset.title);
                      }}
                      className="border border-slate-700 bg-[#05080f] px-2.5 py-1 text-[11px] text-slate-300 hover:border-sky-500/50 hover:text-white"
                    >
                      {preset.title}
                    </button>
                  ))}
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Nombre opcional del proyecto</label>
                  <input
                    type="text"
                    value={factoryAppName}
                    onChange={(e) => setFactoryAppName(e.target.value)}
                    placeholder="Ej: Motor Orbital Zero-G"
                    className="w-full border border-slate-700 bg-[#05080f] px-3 py-1.5 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">¿Qué aplicación quieres compilar con ADN HELIX?</label>
                  <textarea
                    rows={3}
                    value={factoryPrompt}
                    onChange={(e) => setFactoryPrompt(e.target.value)}
                    className="w-full border border-slate-700 bg-[#05080f] px-3 py-2 text-xs text-slate-100 focus:border-sky-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Stack de salida</label>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'web-vite-ts', label: 'Web Vite + TS' },
                        { id: 'go-service', label: 'Servicio Go' },
                        { id: 'fullstack-ws', label: 'Full-Stack WS' },
                      ] as const
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        onClick={() => setFactoryStack(st.id)}
                        className={`px-2 py-1.5 text-[11px] font-medium border ${
                          factoryStack === st.id
                            ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                            : 'border-slate-700 bg-[#05080f] text-slate-300'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="flex flex-wrap gap-2 pt-1">
                  <button
                    type="button"
                    disabled={isSynthesizing}
                    onClick={() => void handleSynthesizeApp()}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>{isSynthesizing ? 'Sintetizando...' : 'Sintetizar Proyecto'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => triggerZipDownload(`${bundle.slug}-helix.zip`, bundle.zipBytes)}
                    className="inline-flex items-center gap-1.5 border border-emerald-500/50 bg-emerald-500/15 px-3 py-2 text-xs font-medium text-emerald-200 hover:bg-emerald-500/25"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Descargar .zip</span>
                  </button>
                </div>
              </div>

              <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-2 text-xs">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-white">{bundle.appName}</span>
                  <span className="font-mono tabular-nums text-[11px] text-emerald-300">
                    {bundle.smtStatus}
                  </span>
                </div>
                <div className="font-mono tabular-nums text-[11px] text-slate-400 space-y-1">
                  <div>Arquetipo: {bundle.archetype} · Stack: {bundle.stack}</div>
                  <div>Archivos: {bundle.files.length} · PKZIP: {(bundle.totalBytes / 1024).toFixed(1)} KB</div>
                  <div>Gödel P₃₃: {bundle.godelProduct.slice(0, 26)}</div>
                  <div>PCC SHA-256: {bundle.pccSha256.slice(0, 24)}</div>
                  {aiRefinedFlag !== null && (
                    <div>Arquitectura asistida por Gemini: {aiRefinedFlag ? 'Activa' : 'Modo determinista local'}</div>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() =>
                    onProjectToBiopixel(
                      bundle.shapeHint,
                      bundle.accentHex,
                      `ADN de ${bundle.appName} (${bundle.archetype})`,
                    )
                  }
                  className="mt-2 inline-flex items-center gap-1.5 border border-slate-700 bg-[#05080f] px-3 py-1.5 text-xs text-sky-300 hover:border-sky-500/50"
                >
                  <span>Proyectar ADN en Biopíxeles 3D</span>
                </button>
              </div>
            </div>

            <div className="border border-slate-800 bg-[#0b111e] p-4 flex flex-col gap-3 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <span className="text-xs font-semibold text-white">Archivos generados ({bundle.files.length})</span>
                <span className="font-mono tabular-nums text-[11px] text-slate-400">{selectedFile?.path}</span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {bundle.files.map((f, idx) => (
                  <button
                    key={f.path}
                    type="button"
                    onClick={() => setSelectedFileIndex(idx)}
                    className={`px-2.5 py-1 text-[11px] font-mono border ${
                      idx === selectedFileIndex
                        ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                        : 'border-slate-800 bg-[#05080f] text-slate-400 hover:text-white'
                    }`}
                  >
                    {f.path.split('/').slice(1).join('/')}
                  </button>
                ))}
              </div>
              <pre className="min-h-[320px] max-h-[420px] overflow-auto border border-slate-800 bg-[#05080f] p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                {selectedFileText}
              </pre>
            </div>
          </div>
        )}

        {activeTab === 'webgpu_smt' && (
          <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-2">
            {/* WebGPU / Float32 Parallel Compute */}
            <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <div>
                  <h3 className="text-xs font-semibold text-white">Motor GPU Paralelo (WGSL Compute / Float32)</h3>
                  <p className="font-mono tabular-nums text-[11px] text-slate-400">
                    {gpuProbe ? `${gpuProbe.adapterLabel} · ${gpuProbe.reason}` : 'Sondeando adaptador WebGPU...'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowWgslSource((v) => !v)}
                  className="border border-slate-700 bg-[#05080f] px-2.5 py-1 text-[11px] text-slate-300"
                >
                  {showWgslSource ? 'Ver Métricas' : 'Ver Shader WGSL'}
                </button>
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs">
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Partículas</label>
                  <select
                    value={particleCount}
                    onChange={(e) => setParticleCount(Number(e.target.value))}
                    className="w-full border border-slate-700 bg-[#05080f] px-2 py-1.5 font-mono text-xs text-slate-100"
                  >
                    <option value={1024}>1,024</option>
                    <option value={4096}>4,096</option>
                    <option value={8192}>8,192</option>
                    <option value={16384}>16,384</option>
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Curl Gain</label>
                  <input
                    type="number"
                    step="0.05"
                    value={curlGain}
                    onChange={(e) => setCurlGain(Number(e.target.value))}
                    className="w-full border border-slate-700 bg-[#05080f] px-2 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] text-slate-400">Viscosidad η</label>
                  <input
                    type="number"
                    step="0.02"
                    value={viscosityEta}
                    onChange={(e) => setViscosityEta(Number(e.target.value))}
                    className="w-full border border-slate-700 bg-[#05080f] px-2 py-1.5 font-mono text-xs text-slate-100"
                  />
                </div>
              </div>

              <button
                type="button"
                disabled={isRunningGpu}
                onClick={() => void handleDispatchCompute()}
                className="inline-flex w-full items-center justify-center gap-1.5 bg-sky-500 px-3 py-2 text-xs font-semibold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
              >
                <Play className="h-3.5 w-3.5" />
                <span>{isRunningGpu ? 'Ejecutando workgroups...' : `Ejecutar ${particleCount.toLocaleString()} partículas (6 subpasos)`}</span>
              </button>

              {showWgslSource ? (
                <pre className="max-h-72 overflow-auto border border-slate-800 bg-[#05080f] p-3 font-mono text-[11px] text-sky-200">
                  {HELIX_BIOPIXEL_WGSL_COMPUTE}
                </pre>
              ) : gpuReport ? (
                <div className="space-y-3">
                  <div className="grid grid-cols-2 gap-2 border border-slate-800 bg-[#05080f] p-3 font-mono tabular-nums text-[11px]">
                    <div>Backend real: {gpuReport.executionBackend}</div>
                    <div>Latencia: {gpuReport.durationMs} ms</div>
                    <div>Workgroups (×64): {gpuReport.workgroupsDispatched}</div>
                    <div>Energía cinética: {gpuReport.totalKineticEnergy}</div>
                    <div>Estrés Curl medio: {gpuReport.meanStress}</div>
                    <div>Vel. máx: {gpuReport.maxSpeed}</div>
                  </div>
                  <svg viewBox="-2.2 -2.2 4.4 4.4" className="h-44 w-full border border-slate-800 bg-[#040812]">
                    <line x1="-2.2" y1="0" x2="2.2" y2="0" stroke="#1e293b" strokeWidth="0.02" />
                    <line x1="0" y1="-2.2" x2="0" y2="2.2" stroke="#1e293b" strokeWidth="0.02" />
                    {gpuReport.samplePositions.map((pt, idx) => (
                      <circle
                        key={idx}
                        cx={pt.x}
                        cy={pt.y}
                        r={0.045}
                        fill={pt.stress > gpuReport.meanStress ? '#f59e0b' : '#38bdf8'}
                      />
                    ))}
                  </svg>
                </div>
              ) : (
                <div className="border border-slate-800 bg-[#05080f] p-4 text-xs text-slate-400">
                  Pulsa ejecutar para medir latencia real de cómputo paralelo y visualizar la distribución muestreada.
                </div>
              )}
            </div>

            {/* Verificador Formal Server-Side SMT-LIBv2 / Z3 */}
            <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-4">
              <div className="flex items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <div>
                  <h3 className="text-xs font-semibold text-white">Verificador Formal SMT-LIBv2 en Servidor</h3>
                  <p className="text-[11px] text-slate-400">
                    Emite contrato `.smt2` (QF_NRA) · Usa Z3 nativo si está instalado o motor simbólico HELIX + PCC.
                  </p>
                </div>
                <ShieldCheck className="h-4 w-4 text-emerald-400" />
              </div>

              <textarea
                rows={6}
                value={smtHlxInput}
                onChange={(e) => setSmtHlxInput(e.target.value)}
                className="w-full border border-slate-700 bg-[#05080f] p-2.5 font-mono text-[11px] text-slate-100 focus:border-sky-500 focus:outline-none"
              />

              <button
                type="button"
                disabled={isRunningSmt}
                onClick={() => void handleRunServerSmt()}
                className="inline-flex w-full items-center justify-center gap-1.5 border border-emerald-500/50 bg-emerald-500/15 px-3 py-2 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/25 disabled:opacity-50"
              >
                <ShieldCheck className="h-3.5 w-3.5" />
                <span>{isRunningSmt ? 'Verificando en servidor...' : 'Auditar .hlx + Generar Prueba SMT-LIBv2'}</span>
              </button>

              {smtResult && (
                <div className="space-y-2">
                  <div className="border border-slate-800 bg-[#05080f] p-3 font-mono tabular-nums text-[11px] space-y-1">
                    <div className={smtResult.ok ? 'text-emerald-300' : 'text-rose-300'}>
                      Motor: {smtResult.solverEngine} · {smtResult.durationMs} ms · Z3 CLI: {smtResult.nativeZ3Installed ? 'Sí' : 'No detectado en host'}
                    </div>
                    <div className="text-slate-300">{smtResult.nativeZ3Output}</div>
                    {smtResult.audit && (
                      <div className="text-slate-400">
                        PCC: {smtResult.audit.pccCertificateSha256.slice(0, 20)} · {smtResult.audit.reason}
                      </div>
                    )}
                  </div>
                  {smtResult.smt2Script && (
                    <pre className="max-h-48 overflow-auto border border-slate-800 bg-[#05080f] p-2.5 font-mono text-[10px] text-slate-300">
                      {smtResult.smt2Script}
                    </pre>
                  )}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'memory' && (
          <div className="mx-auto max-w-6xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 border border-slate-800 bg-[#0b111e] p-4">
              <div>
                <h3 className="text-xs font-semibold text-white">Memoria Evolutiva Persistente en Servidor</h3>
                <p className="font-mono tabular-nums text-[11px] text-slate-400">
                  {memoryData
                    ? `Última actualización: ${new Date(memoryData.updatedAtIso).toLocaleString('es-ES')} · ${memoryData.avatars?.length ?? 0} avatares · ${memoryData.appBuilds.length} apps · ${memoryData.colabRuns.length} celdas Colab · ${memoryData.hardwareEvents.length} eventos hardware`
                    : 'Cargando historial persistido...'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => void refreshMemory()}
                  className="inline-flex items-center gap-1.5 border border-slate-700 bg-[#05080f] px-3 py-1.5 text-xs text-slate-200 hover:border-sky-500/50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${memoryLoading ? 'animate-spin' : ''}`} />
                  <span>Actualizar</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleClearMemory()}
                  className="inline-flex items-center gap-1.5 border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs text-rose-200 hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>Reiniciar Historial</span>
                </button>
              </div>
            </div>

            {memoryError && (
              <div className="border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-200">
                {memoryError}
              </div>
            )}

            <div className="grid gap-4 lg:grid-cols-3">
              <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-2">
                <div className="text-xs font-semibold text-white">Apps Sintetizadas ({memoryData?.appBuilds.length ?? 0})</div>
                {!memoryData || memoryData.appBuilds.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Sintetiza un proyecto en la pestaña Fábrica Apps para registrarlo de forma persistente.
                  </p>
                ) : (
                  <div className="max-h-80 space-y-2 overflow-y-auto">
                    {[...memoryData.appBuilds].reverse().map((b) => (
                      <div key={b.id} className="border border-slate-800 bg-[#05080f] p-2.5 text-[11px]">
                        <div className="flex items-center justify-between font-semibold text-sky-200">
                          <span className="truncate">{b.appName}</span>
                          <span className="font-mono tabular-nums text-[10px] text-emerald-300">{b.smtStatus}</span>
                        </div>
                        <div className="mt-1 font-mono tabular-nums text-[10px] text-slate-400">
                          {b.stack} · {b.filesCount} archivos · PCC {b.pccSha256.slice(0, 10)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-2">
                <div className="text-xs font-semibold text-white">Ejecuciones Colab ({memoryData?.colabRuns.length ?? 0})</div>
                {!memoryData || memoryData.colabRuns.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Ejecuta cualquier celda del Notebook Colab en el dock derecho para guardar mediciones reales aquí.
                  </p>
                ) : (
                  <div className="max-h-80 space-y-2 overflow-y-auto">
                    {[...memoryData.colabRuns].reverse().map((c) => (
                      <div key={c.id} className="border border-slate-800 bg-[#05080f] p-2.5 text-[11px]">
                        <div className="flex items-center justify-between font-medium text-slate-200">
                          <span className="truncate">{c.title}</span>
                          <span className="font-mono tabular-nums text-[10px] text-sky-300">{c.durationMs} ms</span>
                        </div>
                        <div className="mt-1 truncate font-mono text-[10px] text-slate-400">{c.summary}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-2">
                <div className="text-xs font-semibold text-white">Eventos Puente Físico ({memoryData?.hardwareEvents.length ?? 0})</div>
                {!memoryData || memoryData.hardwareEvents.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    Conecta el WebSocket /ws o envía paquetes desde un ESP32 / daemon Go para ver registros reales.
                  </p>
                ) : (
                  <div className="max-h-80 space-y-2 overflow-y-auto">
                    {[...memoryData.hardwareEvents].reverse().map((h) => (
                      <div key={h.id} className="border border-slate-800 bg-[#05080f] p-2.5 text-[11px]">
                        <div className="flex items-center justify-between font-medium text-amber-200">
                          <span>{h.source}</span>
                          {typeof h.rttMs === 'number' && (
                            <span className="font-mono tabular-nums text-[10px]">{h.rttMs} ms</span>
                          )}
                        </div>
                        <div className="mt-1 break-all font-mono text-[10px] text-slate-400">{h.summary}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'hardware' && (
          <div className="mx-auto grid max-w-6xl gap-6 lg:grid-cols-2">
            <div className="space-y-4">
              <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-xs font-semibold text-white">Puente WebSocket en Vivo (`/ws`)</h3>
                    <p className="font-mono tabular-nums text-[11px] text-slate-400">
                      Estado: {wsConnected ? 'Conectado' : 'Desconectado'}
                      {wsRttMs !== null ? ` · RTT: ${wsRttMs} ms` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleToggleWs}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium border ${
                        wsConnected
                          ? 'border-rose-500/50 bg-rose-500/15 text-rose-200'
                          : 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                      }`}
                    >
                      {wsConnected ? <WifiOff className="h-3.5 w-3.5" /> : <Wifi className="h-3.5 w-3.5" />}
                      <span>{wsConnected ? 'Desconectar' : 'Conectar /ws'}</span>
                    </button>
                    {wsConnected && (
                      <button
                        type="button"
                        onClick={handleSendWsPing}
                        className="border border-slate-700 bg-[#05080f] px-2.5 py-1.5 text-xs text-slate-200"
                      >
                        Ping RTT
                      </button>
                    )}
                  </div>
                </div>

                <div className="max-h-40 overflow-y-auto border border-slate-800 bg-[#05080f] p-2.5 font-mono text-[10px] text-slate-300 space-y-1">
                  {wsFrames.length === 0 ? (
                    <div className="text-slate-500">Sin tramas recibidas. Pulsa "Conectar /ws" para abrir el canal real.</div>
                  ) : (
                    wsFrames.map((ln, idx) => <div key={idx}>{ln}</div>)
                  )}
                </div>
              </div>

              <div className="border border-slate-800 bg-[#0b111e] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold text-white">Puerto USB WebSerial (ESP32 / Arduino)</h3>
                    <p className="text-[11px] text-slate-400">
                      {serialSupported
                        ? serialConnected
                          ? 'Puerto USB abierto a 115200 baudios'
                          : 'API WebSerial lista para enlazar puerto USB físico'
                        : 'Tu navegador actual no soporta WebSerial (usa Chrome/Edge local para USB directo).'}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleConnectWebSerial()}
                    className="inline-flex items-center gap-1.5 border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200"
                  >
                    <Plug className="h-3.5 w-3.5" />
                    <span>Conectar ESP32</span>
                  </button>
                </div>

                {serialNotice && (
                  <div className="border border-amber-500/40 bg-amber-500/10 p-2 text-[11px] text-amber-200">
                    {serialNotice}
                  </div>
                )}

                <div className="max-h-36 overflow-y-auto border border-slate-800 bg-[#05080f] p-2.5 font-mono tabular-nums text-[10px] text-slate-300 space-y-1">
                  {hardwareFrames.length === 0 ? (
                    <div className="text-slate-500">
                      Esperando lecturas reales de ESP32 USB o paquetes `device_frame` del daemon Go.
                    </div>
                  ) : (
                    hardwareFrames.map((f, idx) => (
                      <div key={idx}>
                        [{f.source}] {f.tempC !== undefined ? `T=${f.tempC}°C ` : ''}
                        {f.voltageV !== undefined ? `V=${f.voltageV}V ` : ''}
                        {f.heapMiB !== undefined ? `Heap=${f.heapMiB.toFixed(1)}MiB ` : ''}
                        · {f.rawLine}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>

            <div className="border border-slate-800 bg-[#0b111e] p-4 flex flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
                <div className="flex items-center gap-1.5">
                  <FileCode2 className="h-4 w-4 text-sky-300" />
                  <span className="text-xs font-semibold text-white">Código para Dispositivo Físico</span>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setBridgeCodeKind('esp32')}
                    className={`px-2.5 py-1 text-[11px] border ${
                      bridgeCodeKind === 'esp32'
                        ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                        : 'border-slate-700 bg-[#05080f] text-slate-400'
                    }`}
                  >
                    ESP32 (.ino)
                  </button>
                  <button
                    type="button"
                    onClick={() => setBridgeCodeKind('go_daemon')}
                    className={`px-2.5 py-1 text-[11px] border ${
                      bridgeCodeKind === 'go_daemon'
                        ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                        : 'border-slate-700 bg-[#05080f] text-slate-400'
                    }`}
                  >
                    PC Daemon (.go)
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(bridgeSnippet);
                      setCopiedBridgeCode(true);
                      setTimeout(() => setCopiedBridgeCode(false), 1800);
                    }}
                    className="inline-flex items-center gap-1 border border-slate-700 bg-[#05080f] px-2.5 py-1 text-[11px] text-slate-200"
                  >
                    {copiedBridgeCode ? <Check className="h-3 w-3 text-emerald-300" /> : <Copy className="h-3 w-3" />}
                    <span>{copiedBridgeCode ? 'Copiado' : 'Copiar'}</span>
                  </button>
                </div>
              </div>
              <pre className="min-h-[320px] max-h-[420px] overflow-auto border border-slate-800 bg-[#05080f] p-3 font-mono text-[11px] leading-relaxed text-slate-200">
                {bridgeSnippet}
              </pre>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
