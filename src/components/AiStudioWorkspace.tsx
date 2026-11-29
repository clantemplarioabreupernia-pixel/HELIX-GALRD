import { ChangeEvent, KeyboardEvent as ReactKeyboardEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Eye,
  EyeOff,
  Image as ImageIcon,
  Layers,
  MessageSquare,
  Mic,
  MicOff,
  Music,
  Paperclip,
  Send,
  Square,
  Type,
  User,
  Video,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  buildHelixZeroGcGoCinemaZip,
  createHelixCoreEngine,
  createStarterUniversalNodes,
  EngineeringReport,
  UniversalNode,
  verifyAndFixSceneCoherence,
} from '../core';
import {
  evolveCompanionWithTurn,
  getInitialCompanionGreeting,
  loadCompanionBond,
  updateGuardianName,
} from '../core/helixCompanionBond';
import {
  buildHumanCineReply,
  isActionOrCreationIntent,
  toSpokenSummary,
} from '../core/helixConversationalBrain';
import {
  buildProceduralCineAudioPlan,
  CineAudioLiveFrame,
  playProceduralGaldrCinema,
  ProceduralCineAudioPlan,
} from '../core/helixProceduralCineAudio';
import {
  parseStoryIntoMusicalScore,
  playStoryScoreLive,
  StoryLiveMotionFrame,
  StorySceneMoldKind,
} from '../core/helixStoryScoreEngine';
import { MORPH_SHAPE_LABELS } from '../data/morphShapeLabels';
import {
  getSortedWebSpeechVoices,
  inferVoiceGenderFromVoice,
  loadPersistedVoicePrefs,
  savePersistedVoicePrefs,
  speakAndPulseHologram,
  VoiceGender,
} from '../utils/cochlearPulseSynth';
import { HelixBiopixel3DStage } from './HelixBiopixel3DStage';
import type { LiquidMorphShape } from './LiquidBiopixelCanvas';
import {
  CommunityAvatarSummary,
  ProceduralCreatorStudio,
  StudioCreatorMode,
} from './ProceduralCreatorStudio';
import { UniversalWorldComposer } from './UniversalWorldComposer';

export interface HologramProjectionPayload {
  id: number;
  hlxScript: string;
  title: string;
  subtitle?: string;
  shape?: LiquidMorphShape;
  accentHex?: string;
}

interface AiStudioWorkspaceProps {
  dnaLabTrigger?: number;
  externalProjection?: HologramProjectionPayload | null;
}

type ConsoleMode = StudioCreatorMode | 'biopixel';

interface AssistantChatMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

interface GeminiCompanionPayload {
  reply?: string;
  sceneAction?: 'none' | 'morph' | 'story_cinema' | 'game_mode' | 'omega_fusion' | 'galdr_music';
  shape?: LiquidMorphShape;
  storyMold?: StorySceneMoldKind | 'none';
  storyText?: string;
  accentHex?: string;
  detectedGuardianName?: string;
}

function triggerZipDownload(fileName: string, zipBytes: Uint8Array): void {
  const copy = new Uint8Array(zipBytes.byteLength);
  copy.set(zipBytes);
  const blob = new Blob([copy.buffer], { type: 'application/zip' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}

function inferShapeAndAccent(
  text: string,
  report?: EngineeringReport,
): { shape: LiquidMorphShape; accentHex: string } {
  const combined = text.toLowerCase();
  if (/\b(qu[ií]mic|mol[eé]cul|[aá]tomo|enlace|reacci[oó]n|agua)\b/.test(combined)) {
    return { shape: 'chemistry_molecule', accentHex: '#22d3ee' };
  }
  if (
    combined.includes('montañ') ||
    combined.includes('montana') ||
    combined.includes('bosque') ||
    combined.includes('paisaje') ||
    combined.includes('terreno')
  ) {
    return { shape: 'terrain', accentHex: '#38bdf8' };
  }
  if (combined.includes('cristal') || combined.includes('diamante') || combined.includes('prisma')) {
    return { shape: 'crystal', accentHex: '#38bdf8' };
  }
  if (combined.includes('anillo') || combined.includes('castillo') || combined.includes('arquitect') || combined.includes('cúpula') || combined.includes('cupula')) {
    return { shape: 'torus', accentHex: '#f59e0b' };
  }
  if (combined.includes('música') || combined.includes('musica') || combined.includes('mar') || combined.includes('ola') || combined.includes('océano') || combined.includes('oceano')) {
    return { shape: 'cymatic_wave', accentHex: '#0ea5e9' };
  }
  if (report?.detectedCategory === 'CUANTICA') {
    return { shape: 'quantum_bloch', accentHex: '#a78bfa' };
  }
  return { shape: 'crystal', accentHex: '#38bdf8' };
}

const STAGE_SCENE_PRESETS: ReadonlyArray<{
  id: string;
  label: string;
  shape: LiquidMorphShape;
  storyMold: StorySceneMoldKind | null;
  accentHex: string;
  secondaryHex: string;
}> = [
  { id: 'crystal', label: 'Cristal Cauchy', shape: 'crystal', storyMold: null, accentHex: '#38bdf8', secondaryHex: '#a78bfa' },
  { id: 'torus', label: 'Toroide Áureo', shape: 'torus', storyMold: null, accentHex: '#f59e0b', secondaryHex: '#38bdf8' },
  { id: 'quantum', label: 'Campo Cuántico', shape: 'quantum_bloch', storyMold: null, accentHex: '#a78bfa', secondaryHex: '#22d3ee' },
  { id: 'ocean', label: 'Océano Vivo', shape: 'cymatic_wave', storyMold: 'olas_mar', accentHex: '#0ea5e9', secondaryHex: '#f59e0b' },
  { id: 'alpine', label: 'Cordillera', shape: 'terrain', storyMold: 'montana_aves', accentHex: '#38bdf8', secondaryHex: '#f8fafc' },
  { id: 'arch', label: 'Arquitectura', shape: 'torus', storyMold: 'castillo_toroide', accentHex: '#f59e0b', secondaryHex: '#38bdf8' },
  { id: 'forest', label: 'Bosque Vivo', shape: 'terrain', storyMold: 'bosque_caperucita', accentHex: '#10b981', secondaryHex: '#f59e0b' },
  { id: 'molecule', label: 'Molécula 3D', shape: 'chemistry_molecule', storyMold: 'molecula_quimica', accentHex: '#22d3ee', secondaryHex: '#fb7185' },
];

export function AiStudioWorkspace({
  dnaLabTrigger = 0,
  externalProjection,
}: AiStudioWorkspaceProps) {
  const stopCineScoreRef = useRef<(() => void) | null>(null);
  const stopGaldrRef = useRef<(() => void) | null>(null);
  const msgSeqRef = useRef<number>(1);

  // Consola Única Unificada (sin múltiples páginas ni paneles de ecuaciones)
  const [consoleMode, setConsoleMode] = useState<ConsoleMode>('avatar');
  const [stageViewMode, setStageViewMode] = useState<'gpu' | 'composer'>('gpu');
  const [composerNodes, setComposerNodes] = useState<UniversalNode[]>(() => createStarterUniversalNodes());
  const [composerTitle, setComposerTitle] = useState<string>('Atrio Da Vinci HELIX');
  const [assistantOpen, setAssistantOpen] = useState<boolean>(false);
  const [zenMode, setZenMode] = useState<boolean>(false);
  const [savedAvatars, setSavedAvatars] = useState<CommunityAvatarSummary[]>([]);

  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(false);
  const [engine] = useState(() => createHelixCoreEngine());

  // Chat natural + Voz
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [inputText, setInputText] = useState('');
  const [initialVoicePrefs] = useState(() => loadPersistedVoicePrefs());
  const [voiceEnabled, setVoiceEnabled] = useState<boolean>(initialVoicePrefs.enabled);
  const [voiceGender, setVoiceGender] = useState<VoiceGender>(initialVoicePrefs.gender);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceURI, setSelectedVoiceURI] = useState<string>(initialVoicePrefs.voiceURI);
  const [selectedVoiceName, setSelectedVoiceName] = useState<string>(initialVoicePrefs.voiceName);
  const [micActive, setMicActive] = useState(false);
  const [isSpeaking, setIsSpeaking] = useState(false);
  const [isThinking, setIsThinking] = useState(false);
  const [micNotice, setMicNotice] = useState<string | null>(null);
  const [attachedImageDataUrl, setAttachedImageDataUrl] = useState<string | null>(null);
  const [attachedImageName, setAttachedImageName] = useState<string | null>(null);

  // Escenario 3D en vivo
  const [currentShape, setCurrentShape] = useState<LiquidMorphShape>(
    externalProjection?.shape ?? 'crystal',
  );
  const [activeStoryMold, setActiveStoryMold] = useState<{
    moldKind: StorySceneMoldKind;
    primaryHex: string;
    secondaryHex: string;
    caption?: string;
  } | null>(null);
  const [accentHex, setAccentHex] = useState<string>('#38bdf8');
  const [pulseCounter, setPulseCounter] = useState<number>(1);
  const [activeCinePlan, setActiveCinePlan] = useState<ProceduralCineAudioPlan | null>(null);
  const [activeCineFrame, setActiveCineFrame] = useState<CineAudioLiveFrame | null>(null);
  const [isCinePlaying, setIsCinePlaying] = useState<boolean>(false);
  const [storyMotion, setStoryMotion] = useState<StoryLiveMotionFrame | null>(null);

  // Grabación de video .webm del Escenario 3D
  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveAudioStreamRef = useRef<MediaStream | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<BlobPart[]>([]);
  const [isRecordingVideo, setIsRecordingVideo] = useState<boolean>(false);
  const [recordedVideoUrl, setRecordedVideoUrl] = useState<string | null>(null);
  const [videoStatusNotice, setVideoStatusNotice] = useState<string | null>(null);

  const [bondSnapshot, setBondSnapshot] = useState(() => loadCompanionBond());
  const [messages, setMessages] = useState<AssistantChatMessage[]>(() => [
    {
      id: 'welcome-1',
      role: 'assistant',
      text: getInitialCompanionGreeting(loadCompanionBond()),
    },
  ]);

  const chatEndRef = useRef<HTMLDivElement | null>(null);
  const recognitionRef = useRef<BrowserSpeechRecognition | null>(null);
  const speakTimerRef = useRef<number | null>(null);

  const registeredTools = useMemo(() => engine.getRegisteredTools(), [engine]);

  const refreshMemory = useCallback(async () => {
    try {
      const res = await fetch('/api/evolution/memory');
      if (!res.ok) return;
      const data = (await res.json()) as {
        memory?: { avatars?: CommunityAvatarSummary[] };
      };
      if (Array.isArray(data?.memory?.avatars)) {
        setSavedAvatars(data.memory.avatars);
      }
    } catch {
      // Mantiene memoria actual en caso de red offline
    }
  }, []);

  useEffect(() => {
    void refreshMemory();
    void fetch('/api/companion/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((payload: { geminiConfigured?: boolean } | null) => {
        if (payload && typeof payload.geminiConfigured === 'boolean') {
          setGeminiConfigured(payload.geminiConfigured);
        }
      })
      .catch(() => setGeminiConfigured(false));
  }, [refreshMemory]);

  useEffect(() => {
    const onGlobalKey = (e: globalThis.KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.key.toLowerCase() === 'h') {
        setZenMode((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, []);

  useEffect(() => {
    if (dnaLabTrigger > 0) {
      setConsoleMode('biopixel');
      setZenMode(false);
    }
  }, [dnaLabTrigger]);

  useEffect(() => {
    if (!externalProjection || !externalProjection.hlxScript.trim()) return;
    stopAllPlayback();
    setActiveStoryMold(null);
    setCurrentShape(externalProjection.shape ?? 'crystal');
    setAccentHex(externalProjection.accentHex ?? '#38bdf8');
    setPulseCounter((c) => c + 1);
    setConsoleMode('biopixel');
  }, [externalProjection]);

  const stopAllPlayback = () => {
    stopCineScoreRef.current?.();
    stopCineScoreRef.current = null;
    stopGaldrRef.current?.();
    stopGaldrRef.current = null;
    setIsCinePlaying(false);
    setActiveCineFrame(null);
    setStoryMotion(null);
  };

  const launchStorySequence = (narrativeText: string) => {
    const cues = parseStoryIntoMusicalScore(narrativeText);
    if (cues.length === 0) return cues;
    stopAllPlayback();
    const first = cues[0];
    setActiveStoryMold({
      moldKind: first.moldKind,
      primaryHex: first.primaryHex,
      secondaryHex: first.secondaryHex,
      caption: first.hlxCompactCode,
    });
    setAccentHex(first.primaryHex);
    setConsoleMode('biopixel');
    stopCineScoreRef.current = playStoryScoreLive(
      cues,
      (cue) => {
        setActiveStoryMold({
          moldKind: cue.moldKind,
          primaryHex: cue.primaryHex,
          secondaryHex: cue.secondaryHex,
          caption: cue.hlxCompactCode,
        });
        setAccentHex(cue.primaryHex);
        setPulseCounter((n) => n + 1);
      },
      {
        onFrameUpdate: (frame) => setStoryMotion(frame),
        onAudioStreamReady: (stream) => {
          liveAudioStreamRef.current = stream;
        },
        onComplete: () => setStoryMotion(null),
      },
    );
    return cues;
  };

  const handlePlayGaldrCinema = (planOverride?: ProceduralCineAudioPlan) => {
    if (isCinePlaying && !planOverride) {
      stopAllPlayback();
      return;
    }
    const plan = planOverride ?? activeCinePlan ?? buildProceduralCineAudioPlan(registeredTools.slice(0, 3));
    stopAllPlayback();
    setActiveCinePlan(plan);
    setActiveStoryMold(null);
    setCurrentShape(plan.shape);
    setIsCinePlaying(true);
    setConsoleMode('biopixel');
    stopGaldrRef.current = playProceduralGaldrCinema(
      plan,
      (frame) => {
        setActiveCineFrame(frame);
        setAccentHex(frame.primaryHex);
        setPulseCounter((c) => c + 1);
      },
      () => {
        setIsCinePlaying(false);
        setActiveCineFrame(null);
      },
      (stream) => {
        liveAudioStreamRef.current = stream;
      },
    );
  };

  const handleToggleVideoRecord = () => {
    setVideoStatusNotice(null);
    if (isRecordingVideo && mediaRecorderRef.current) {
      try {
        if (mediaRecorderRef.current.state !== 'inactive') {
          mediaRecorderRef.current.stop();
        }
      } catch {
        setIsRecordingVideo(false);
      }
      return;
    }

    const canvas = stageCanvasRef.current;
    if (!canvas || typeof canvas.captureStream !== 'function' || typeof MediaRecorder === 'undefined') {
      setVideoStatusNotice('Tu navegador no soporta captura directa a video.');
      return;
    }

    try {
      const videoStream = canvas.captureStream(60);
      const tracks: MediaStreamTrack[] = [...videoStream.getVideoTracks()];
      const audioStream = liveAudioStreamRef.current;
      if (audioStream) {
        for (const audioTrack of audioStream.getAudioTracks()) {
          if (audioTrack.readyState === 'live') {
            tracks.push(audioTrack);
          }
        }
      }
      const combinedStream = new MediaStream(tracks);
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')
        ? 'video/webm;codecs=vp9,opus'
        : MediaRecorder.isTypeSupported('video/webm')
          ? 'video/webm'
          : '';
      const recorder = mimeType
        ? new MediaRecorder(combinedStream, { mimeType })
        : new MediaRecorder(combinedStream);

      recordedChunksRef.current = [];
      if (recordedVideoUrl) {
        URL.revokeObjectURL(recordedVideoUrl);
        setRecordedVideoUrl(null);
      }

      recorder.ondataavailable = (ev: BlobEvent) => {
        if (ev.data && ev.data.size > 0) {
          recordedChunksRef.current.push(ev.data);
        }
      };
      recorder.onstop = () => {
        const blob = new Blob(recordedChunksRef.current, { type: mimeType || 'video/webm' });
        if (blob.size > 0) {
          setRecordedVideoUrl(URL.createObjectURL(blob));
        }
        setIsRecordingVideo(false);
      };
      recorder.onerror = () => {
        setIsRecordingVideo(false);
        setVideoStatusNotice('No se pudo completar la grabación.');
      };

      mediaRecorderRef.current = recorder;
      recorder.start(250);
      setIsRecordingVideo(true);
    } catch {
      setIsRecordingVideo(false);
      setVideoStatusNotice('No se pudo iniciar la grabación de video.');
    }
  };

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages.length, isThinking, assistantOpen]);

  useEffect(() => {
    savePersistedVoicePrefs({
      enabled: voiceEnabled,
      gender: voiceGender,
      voiceURI: selectedVoiceURI,
      voiceName: selectedVoiceName,
    });
  }, [voiceEnabled, voiceGender, selectedVoiceURI, selectedVoiceName]);

  useEffect(() => {
    return () => {
      stopAllPlayback();
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // Ignore recorder cleanup errors
        }
      }
      if (speakTimerRef.current !== null) window.clearTimeout(speakTimerRef.current);
      if (recognitionRef.current) {
        try {
          recognitionRef.current.stop();
        } catch {
          // Ignore stop errors on unmount
        }
      }
    };
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const syncVoices = () => {
      try {
        const list = getSortedWebSpeechVoices(window.speechSynthesis.getVoices());
        setAvailableVoices(list);
      } catch {
        // Ignore voice enumeration errors
      }
    };
    syncVoices();
    window.speechSynthesis.addEventListener?.('voiceschanged', syncVoices);
    return () => {
      window.speechSynthesis.removeEventListener?.('voiceschanged', syncVoices);
    };
  }, []);

  const triggerVoiceReply = (
    text: string,
    gender: VoiceGender = voiceGender,
    overrideVoiceURI?: string | null,
  ) => {
    if (!voiceEnabled || !text.trim()) return;
    if (speakTimerRef.current !== null) window.clearTimeout(speakTimerRef.current);
    const activeURI = overrideVoiceURI !== undefined ? overrideVoiceURI : selectedVoiceURI || null;
    setIsSpeaking(true);
    speakAndPulseHologram(text, gender, {
      voiceURI: activeURI,
      onStart: () => setIsSpeaking(true),
      onBoundary: () => setPulseCounter((c) => c + 1),
      onEnd: () => setIsSpeaking(false),
    });
    const fallbackMs = Math.min(12000, Math.max(2200, text.length * 75));
    speakTimerRef.current = window.setTimeout(() => setIsSpeaking(false), fallbackMs);
  };

  const handleAttachFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const isTextStory = file.type.startsWith('text/') || /\.(txt|md)$/i.test(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== 'string') return;
      if (isTextStory) {
        const cleanStory = reader.result.trim().slice(0, 1400);
        if (cleanStory) {
          void handleSendInstruction(`Escanea este cuento (${file.name}): ${cleanStory}`);
        }
      } else {
        setAttachedImageDataUrl(reader.result);
        setAttachedImageName(file.name);
      }
    };
    if (isTextStory) reader.readAsText(file);
    else reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleSendInstruction = async (overrideText?: string) => {
    const rawTyped = (overrideText ?? inputText).trim();
    const text =
      rawTyped ||
      (attachedImageName ? `Proyecta una escena inspirada en ${attachedImageName}` : '');
    if (!text) return;
    if (!overrideText) setInputText('');

    const currentImageDataUrl = attachedImageDataUrl;
    const currentImageName = attachedImageName;
    setAttachedImageDataUrl(null);
    setAttachedImageName(null);
    setMicNotice(null);

    const userSeq = msgSeqRef.current++;
    setMessages((prev) => [
      ...prev,
      {
        id: `u_${Date.now()}_${userSeq}`,
        role: 'user',
        text: currentImageName ? `${text} [${currentImageName}]` : text,
      },
    ]);
    setIsThinking(true);

    // Cambios directos de sección desde el asistente natural
    if (/\b(avatar|personaje|cuerpo|rostro)\b/i.test(text) && !/\bescenario\b/i.test(text)) {
      setConsoleMode('avatar');
    } else if (/\b(foto|imagen\s*2d|silueta|st[eé]ncil|imprimir)\b/i.test(text)) {
      setConsoleMode('photo2d');
    } else if (/\b(runa|melod[ií]a|frase|texto\s*a\s*3d)\b/i.test(text)) {
      setConsoleMode('runes3d');
    } else if (/\b(edificio|[aá]rbol|terreno|objeto|arquitectura)\b/i.test(text)) {
      setConsoleMode('object');
    }

    const actionIntent = isActionOrCreationIntent(text) || Boolean(currentImageDataUrl);
    const report = engine.analyzeIntent(text, {}, 'AUTO', {}, true);
    const { shape: inferredShape, accentHex: nextHex } = actionIntent
      ? inferShapeAndAccent(text, report)
      : { shape: currentShape, accentHex };

    const bondStep = evolveCompanionWithTurn(text, MORPH_SHAPE_LABELS[inferredShape] ?? 'Escena 3D');
    setBondSnapshot(bondStep.state);

    const isStoryRequest =
      /\b(escanea.*cuento|hab[ií]a una vez|cuento|relato|historia|aventura|m[uú]sica|bosque)\b/i.test(text);

    let geminiPayload: GeminiCompanionPayload | null = null;
    if (geminiConfigured) {
      try {
        const res = await fetch('/api/companion/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: text,
            history: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
            companionName: bondStep.state.name,
            guardianName: bondStep.state.guardianName,
            activeScene: activeStoryMold?.moldKind ?? MORPH_SHAPE_LABELS[currentShape] ?? currentShape,
            engineCount: 23,
            toolCount: registeredTools.length,
          }),
        });
        if (res.ok) {
          const json = (await res.json()) as { ok?: boolean; data?: GeminiCompanionPayload };
          if (json?.ok && json.data?.reply) {
            geminiPayload = json.data;
          }
        } else if (res.status === 503) {
          setGeminiConfigured(false);
        }
      } catch {
        // Continúa con respuesta conversacional local
      }
    }

    if (geminiPayload?.detectedGuardianName) {
      setBondSnapshot(updateGuardianName(geminiPayload.detectedGuardianName));
    }

    let finalReply = '';
    if (geminiPayload?.reply) {
      finalReply = geminiPayload.reply;
      if (geminiPayload.accentHex && /^#[0-9a-f]{6}$/i.test(geminiPayload.accentHex)) {
        setAccentHex(geminiPayload.accentHex);
      }
      if (geminiPayload.sceneAction === 'story_cinema') {
        launchStorySequence(geminiPayload.storyText?.trim() || text);
      } else if (geminiPayload.sceneAction === 'galdr_music') {
        handlePlayGaldrCinema();
      } else if (geminiPayload.sceneAction === 'morph' || geminiPayload.sceneAction === 'game_mode') {
        stopAllPlayback();
        setActiveStoryMold(
          geminiPayload.storyMold && geminiPayload.storyMold !== 'none'
            ? {
                moldKind: geminiPayload.storyMold,
                primaryHex: geminiPayload.accentHex || nextHex,
                secondaryHex: '#f59e0b',
              }
            : null,
        );
        setCurrentShape(geminiPayload.shape ?? inferredShape);
        setPulseCounter((c) => c + 1);
        setConsoleMode('biopixel');
      }
    } else {
      if (actionIntent) {
        setCurrentShape(inferredShape);
        setAccentHex(nextHex);
        setConsoleMode('biopixel');
      }
      setPulseCounter((c) => c + 1);

      const { replyText } = buildHumanCineReply(
        text,
        MORPH_SHAPE_LABELS[inferredShape] ?? 'Escena 3D',
        report.activatedEngines.length,
        actionIntent,
        {
          engine,
          report,
          userName: bondStep.state.guardianName || undefined,
          history: messages.slice(-6).map((m) => ({ role: m.role, text: m.text })),
        },
      );

      const activeCues = isStoryRequest ? parseStoryIntoMusicalScore(text) : [];
      stopAllPlayback();
      if (isStoryRequest && activeCues.length > 0) {
        launchStorySequence(text);
        finalReply = `Listo, convertí tu relato en ${activeCues.length} escenas animadas en 3D con música en el Escenario.`;
      } else {
        setActiveStoryMold(null);
        finalReply = bondStep.bondReplyOverride ?? replyText;
      }
    }

    setIsThinking(false);
    const assistantSeq = msgSeqRef.current++;
    setMessages((prev) => [
      ...prev,
      {
        id: `a_${Date.now()}_${assistantSeq}`,
        role: 'assistant',
        text: finalReply,
      },
    ]);

    if (voiceEnabled) {
      triggerVoiceReply(toSpokenSummary(finalReply), voiceGender);
    }
  };

  const handleToggleMic = () => {
    setMicNotice(null);
    if (micActive && recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        // Ignore stop errors
      }
      setMicActive(false);
      return;
    }

    const win = window as unknown as {
      SpeechRecognition?: new () => BrowserSpeechRecognition;
      webkitSpeechRecognition?: new () => BrowserSpeechRecognition;
    };
    const SpeechRecCtor = win.SpeechRecognition || win.webkitSpeechRecognition;

    if (!SpeechRecCtor) {
      setMicNotice('Tu navegador no permite dictado por micrófono; puedes escribir aquí.');
      return;
    }

    try {
      const recognition = new SpeechRecCtor();
      recognition.lang = 'es-ES';
      recognition.interimResults = false;
      recognition.maxAlternatives = 1;
      recognition.onresult = (event) => {
        const transcript = event.results?.[0]?.[0]?.transcript?.trim() ?? '';
        setMicActive(false);
        if (transcript) void handleSendInstruction(transcript);
      };
      recognition.onerror = () => setMicActive(false);
      recognition.onend = () => setMicActive(false);

      recognitionRef.current = recognition;
      setMicActive(true);
      recognition.start();
    } catch {
      setMicActive(false);
      setMicNotice('No fue posible iniciar el micrófono.');
    }
  };

  const handleToggleVoiceOutput = () => {
    const next = !voiceEnabled;
    setVoiceEnabled(next);
    if (!next && typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
      } catch {
        // Ignore cancel errors
      }
      setIsSpeaking(false);
    }
  };

  const handleKeyDown = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      void handleSendInstruction();
    }
  };

  const handleDownloadGoEngineZip = () => {
    const bundle = buildHelixZeroGcGoCinemaZip();
    triggerZipDownload('helix-zero-gc-cinema-go.zip', bundle.zipBytes);
  };

  return (
    <div className="flex h-full w-full flex-col overflow-hidden bg-[#040812] text-slate-100">
      {/* Modo Pantalla Pura (H) */}
      {zenMode && (
        <div className="pointer-events-auto fixed right-4 top-4 z-30">
          <button
            type="button"
            onClick={() => setZenMode(false)}
            className="inline-flex items-center gap-1.5 border border-slate-700 bg-[#060a14]/92 px-3 py-1.5 text-xs font-medium text-slate-100 hover:border-sky-500/50"
          >
            <Eye className="h-3.5 w-3.5 text-sky-300" />
            <span>Mostrar Consola (H)</span>
          </button>
        </div>
      )}

      {/* Barra Superior Única: Contrato de 3 Zonas */}
      {!zenMode && (
        <header className="flex shrink-0 items-center justify-between gap-8 border-b border-slate-800 bg-[#060a14] px-6 py-3">
          {/* Zona 1: Wordmark único */}
          <span className="shrink-0 whitespace-nowrap font-display text-base font-bold tracking-wider text-white">
            HELIX
          </span>

          {/* Zona 2: 5 herramientas directas de una sola consola (sin páginas múltiples) */}
          <nav className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { id: 'avatar', label: 'Avatares', icon: User },
                { id: 'object', label: 'Objetos y Mundo', icon: Layers },
                { id: 'photo2d', label: 'Foto 2D → 3D', icon: ImageIcon },
                { id: 'runes3d', label: 'Texto y Runas → 3D', icon: Type },
                { id: 'biopixel', label: 'Escenario 3D', icon: Eye },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = consoleMode === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setConsoleMode(item.id)}
                  className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-3 py-1.5 text-xs font-medium transition-colors ${
                    active
                      ? 'border border-sky-500/50 bg-sky-500/15 text-sky-200'
                      : 'text-slate-300 hover:bg-slate-900 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Zona 3: Descarga Motor Go, Asistente y Pantalla Pura */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadGoEngineZip}
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border border-slate-700 bg-[#0b111e] px-3 py-1.5 text-xs font-medium text-slate-200 hover:border-sky-500/50"
            >
              <Download className="h-3.5 w-3.5 text-emerald-300" />
              <span className="hidden lg:inline">Motor Go (.zip)</span>
            </button>

            <button
              type="button"
              onClick={() => setAssistantOpen((v) => !v)}
              className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border px-3 py-1.5 text-xs font-medium ${
                assistantOpen
                  ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                  : 'border-slate-700 bg-[#0b111e] text-slate-200 hover:border-sky-500/50'
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5 text-sky-300" />
              <span className="hidden sm:inline">Asistente</span>
            </button>

            <button
              type="button"
              onClick={() => setZenMode(true)}
              title="Pantalla Pura (H)"
              className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap bg-sky-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 hover:bg-sky-400"
            >
              <EyeOff className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Pantalla Pura</span>
            </button>
          </div>
        </header>
      )}

      {videoStatusNotice && !zenMode && (
        <div className="border-b border-amber-500/40 bg-amber-500/10 px-4 py-1.5 text-xs text-amber-200">
          {videoStatusNotice}
        </div>
      )}

      {/* Cuerpo único */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <section className="relative min-w-0 flex-1 overflow-hidden bg-[#040812]">
          {/* Visor 3D en vivo (activo en Escena GPU de Escenario 3D o Pantalla Pura) */}
          <div
            className={
              zenMode || (consoleMode === 'biopixel' && stageViewMode === 'gpu')
                ? 'absolute inset-0 z-0'
                : 'pointer-events-none absolute inset-0 -z-10 opacity-0'
            }
          >
            <HelixBiopixel3DStage
              shape={currentShape}
              storyMold={activeStoryMold?.moldKind ?? null}
              storyPrevMold={storyMotion?.prevMoldKind ?? null}
              storyMorphMix={storyMotion?.morphMix ?? 1.0}
              storyPrimaryHex={activeStoryMold?.primaryHex}
              storySecondaryHex={activeStoryMold?.secondaryHex}
              disneySquashY={storyMotion?.squashY ?? 1.0}
              disneyStretchXZ={storyMotion?.stretchXZ ?? 1.0}
              disneyArcX={storyMotion?.arcOffsetX ?? 0.0}
              disneyArcY={storyMotion?.arcOffsetY ?? 0.0}
              accentHex={accentHex}
              energy={isSpeaking || isCinePlaying || Boolean(storyMotion) ? 0.88 : 0.48}
              tension={micActive ? 0.72 : 0.35}
              pulseCounter={pulseCounter}
              cineFovDeg={
                activeCineFrame?.fovDeg ??
                (storyMotion ? (storyMotion.cineState.fovRad * 180) / Math.PI : undefined)
              }
              c6DeltaZ={activeCineFrame ? activeCineFrame.unified.deltaZ : undefined}
              onCanvasReady={(canvas) => {
                stageCanvasRef.current = canvas;
              }}
            />
          </div>

          {/* Compositor Multi-Objeto Universal (.helix.world) */}
          {!zenMode && consoleMode === 'biopixel' && stageViewMode === 'composer' && (
            <div className="relative z-10 h-full overflow-y-auto bg-[#05080f] pt-14">
              <UniversalWorldComposer
                nodes={composerNodes}
                onChangeNodes={setComposerNodes}
                projectTitle={composerTitle}
                onChangeProjectTitle={setComposerTitle}
              />
            </div>
          )}

          {/* Controles flotantes discretos sobre Escenario 3D */}
          {!zenMode && consoleMode === 'biopixel' && (
            <>
              <div className="pointer-events-none absolute left-4 top-4 z-20 flex max-w-[72%] flex-wrap items-center gap-1.5">
                <div className="pointer-events-auto mr-1 inline-flex border border-slate-700 bg-[#060a14]/90 p-0.5 backdrop-blur-sm">
                  <button
                    type="button"
                    onClick={() => setStageViewMode('gpu')}
                    className={`px-2.5 py-1 text-xs font-medium ${
                      stageViewMode === 'gpu'
                        ? 'bg-sky-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Escena GPU
                  </button>
                  <button
                    type="button"
                    onClick={() => setStageViewMode('composer')}
                    className={`px-2.5 py-1 text-xs font-medium ${
                      stageViewMode === 'composer'
                        ? 'bg-sky-500 text-slate-950'
                        : 'text-slate-300 hover:text-white'
                    }`}
                  >
                    Compositor Universal
                  </button>
                </div>

                {stageViewMode === 'gpu' &&
                  STAGE_SCENE_PRESETS.map((sceneOpt) => {
                    const isActive =
                      sceneOpt.storyMold !== null
                        ? activeStoryMold?.moldKind === sceneOpt.storyMold
                        : !activeStoryMold && currentShape === sceneOpt.shape;
                    return (
                      <button
                        key={sceneOpt.id}
                        type="button"
                        onClick={() => {
                          stopAllPlayback();
                          setCurrentShape(sceneOpt.shape);
                          setAccentHex(sceneOpt.accentHex);
                          setActiveStoryMold(
                            sceneOpt.storyMold
                              ? {
                                  moldKind: sceneOpt.storyMold,
                                  primaryHex: sceneOpt.accentHex,
                                  secondaryHex: sceneOpt.secondaryHex,
                                }
                              : null,
                          );
                          setPulseCounter((c) => c + 1);
                        }}
                        className={`pointer-events-auto shrink-0 whitespace-nowrap border px-2.5 py-1.5 text-xs font-medium backdrop-blur-sm transition-colors ${
                          isActive
                            ? 'border-sky-500/60 bg-sky-500/20 text-sky-100'
                            : 'border-slate-800/90 bg-[#060a14]/80 text-slate-300 hover:text-white'
                        }`}
                      >
                        {sceneOpt.label}
                      </button>
                    );
                  })}
              </div>

              {stageViewMode === 'gpu' && (
                <div className="pointer-events-auto absolute right-4 top-4 z-20 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handlePlayGaldrCinema()}
                    className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border px-3 py-1.5 text-xs font-medium backdrop-blur-sm ${
                      isCinePlaying
                        ? 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                        : 'border-slate-700 bg-[#060a14]/85 text-slate-200 hover:border-sky-500/50'
                    }`}
                  >
                    {isCinePlaying ? <Square className="h-3.5 w-3.5" /> : <Music className="h-3.5 w-3.5 text-sky-300" />}
                    <span>{isCinePlaying ? 'Detener audio' : 'Cine-Audio'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleVideoRecord}
                    className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap border px-3 py-1.5 text-xs font-medium backdrop-blur-sm ${
                      isRecordingVideo
                        ? 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                        : 'border-slate-700 bg-[#060a14]/85 text-slate-200 hover:border-sky-500/50'
                    }`}
                  >
                    {isRecordingVideo ? <Square className="h-3.5 w-3.5" /> : <Video className="h-3.5 w-3.5 text-emerald-300" />}
                    <span>{isRecordingVideo ? 'Detener video' : 'Grabar .webm'}</span>
                  </button>

                  {recordedVideoUrl && (
                    <a
                      href={recordedVideoUrl}
                      download={`helix_escena_${Date.now()}.webm`}
                      className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap border border-emerald-500/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-medium text-emerald-200 backdrop-blur-sm"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Descargar .webm</span>
                    </a>
                  )}
                </div>
              )}
            </>
          )}

          {/* Estudio 3D Procedural unificado (Avatares, Objetos, Foto 2D->3D, Texto/Runas->3D) */}
          {!zenMode && consoleMode !== 'biopixel' && (
            <div className="relative z-10 h-full overflow-y-auto bg-[#05080f] p-4 lg:p-6">
              <ProceduralCreatorStudio
                activeMode={consoleMode}
                onChangeMode={(m) => setConsoleMode(m)}
                hideInternalHeader={true}
                savedAvatars={savedAvatars}
                onRefreshMemory={refreshMemory}
                onAddToUniversalComposer={(item) => {
                  const idx = composerNodes.length;
                  const angle = idx * 2.3999632;
                  const radius = idx === 0 ? 0 : 2.4 + Math.sqrt(idx) * 1.1;
                  const newNode: UniversalNode = {
                    id: `node_${Date.now()}_${idx + 1}`,
                    name: item.name,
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
                    params: item.params,
                  };
                  const audited = verifyAndFixSceneCoherence([...composerNodes, newNode]);
                  setComposerNodes(audited.nodes);
                  setStageViewMode('composer');
                  setConsoleMode('biopixel');
                }}
                onProjectToBiopixel={(shape, hex) => {
                  stopAllPlayback();
                  setActiveStoryMold(null);
                  setCurrentShape(shape);
                  if (hex) setAccentHex(hex);
                  setPulseCounter((c) => c + 1);
                  setStageViewMode('gpu');
                  setConsoleMode('biopixel');
                }}
              />
            </div>
          )}
        </section>

        {/* Asistente Creativo (solo lenguaje natural, voz e imagen; cero ecuaciones o CLI) */}
        {!zenMode && assistantOpen && (
          <aside className="flex h-full w-full shrink-0 flex-col border-l border-slate-800 bg-[#060a14] md:w-[380px]">
            <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3">
              <span className="text-xs font-semibold text-white">Asistente {bondSnapshot.name}</span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleToggleVoiceOutput}
                  title={voiceEnabled ? 'Silenciar voz' : 'Activar voz'}
                  className={`border p-1.5 ${
                    voiceEnabled
                      ? 'border-sky-500/50 bg-sky-500/15 text-sky-200'
                      : 'border-slate-700 bg-[#0b111e] text-slate-400'
                  }`}
                >
                  {voiceEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
                </button>
                <button
                  type="button"
                  onClick={() => setAssistantOpen(false)}
                  aria-label="Cerrar asistente"
                  className="border border-slate-700 bg-[#0b111e] p-1.5 text-slate-400 hover:text-white"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {voiceEnabled && (
              <div className="flex items-center gap-2 border-b border-slate-800 px-4 py-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => setVoiceGender('female')}
                  className={`border px-2 py-1 ${
                    voiceGender === 'female'
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                      : 'border-slate-700 bg-[#0b111e] text-slate-400'
                  }`}
                >
                  Femenina
                </button>
                <button
                  type="button"
                  onClick={() => setVoiceGender('male')}
                  className={`border px-2 py-1 ${
                    voiceGender === 'male'
                      ? 'border-sky-500/60 bg-sky-500/15 text-sky-200'
                      : 'border-slate-700 bg-[#0b111e] text-slate-400'
                  }`}
                >
                  Masculina
                </button>
                {availableVoices.length > 0 && (
                  <select
                    aria-label="Voz"
                    value={selectedVoiceURI}
                    onChange={(e) => {
                      const nextURI = e.target.value;
                      const chosen = availableVoices.find((v) => v.voiceURI === nextURI);
                      setSelectedVoiceURI(nextURI);
                      setSelectedVoiceName(chosen?.name ?? '');
                      const inferred = chosen ? inferVoiceGenderFromVoice(chosen) : null;
                      if (inferred) setVoiceGender(inferred);
                    }}
                    className="min-w-0 flex-1 border border-slate-700 bg-[#0b111e] px-2 py-1 text-[11px] text-slate-200"
                  >
                    <option value="">Voz automática</option>
                    {availableVoices.slice(0, 12).map((v) => (
                      <option key={v.voiceURI} value={v.voiceURI}>
                        {v.name}
                      </option>
                    ))}
                  </select>
                )}
              </div>
            )}

            <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
              {messages.map((m) => (
                <div
                  key={m.id}
                  className={`border p-3 leading-relaxed ${
                    m.role === 'user'
                      ? 'ml-6 border-sky-500/35 bg-sky-500/10 text-sky-100'
                      : 'mr-4 border-slate-800 bg-[#0b111e] text-slate-200'
                  }`}
                >
                  <div className="whitespace-pre-wrap">{m.text}</div>
                </div>
              ))}
              {isThinking && (
                <div className="mr-6 border border-slate-800 bg-[#0b111e] p-3 text-xs text-slate-400">
                  Preparando escena...
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            <div className="border-t border-slate-800 p-3 space-y-2">
              <div className="flex flex-wrap gap-1.5">
                {[
                  'Cuenta una historia en el bosque con música',
                  'Proyecta un cristal azul con dispersión óptica',
                  'Crea un océano al atardecer con olas',
                ].map((prompt) => (
                  <button
                    key={prompt}
                    type="button"
                    onClick={() => void handleSendInstruction(prompt)}
                    className="border border-slate-800 bg-[#0b111e] px-2 py-1 text-[11px] text-slate-300 hover:border-sky-500/40 hover:text-white"
                  >
                    {prompt}
                  </button>
                ))}
              </div>

              {attachedImageName && (
                <div className="flex items-center justify-between border border-sky-500/40 bg-sky-500/10 px-2.5 py-1 text-[11px] text-sky-200">
                  <span className="truncate">Archivo: {attachedImageName}</span>
                  <button
                    type="button"
                    onClick={() => {
                      setAttachedImageDataUrl(null);
                      setAttachedImageName(null);
                    }}
                    className="ml-2 text-sky-300 hover:text-white"
                  >
                    Quitar
                  </button>
                </div>
              )}

              {micNotice && <div className="text-[11px] text-amber-300">{micNotice}</div>}

              <div className="flex items-center gap-1.5">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,.txt,.md"
                  onChange={handleAttachFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  title="Adjuntar foto o cuento"
                  className="border border-slate-700 bg-[#0b111e] p-2 text-slate-300 hover:border-sky-500/50"
                >
                  <Paperclip className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={handleToggleMic}
                  title="Hablar por micrófono"
                  className={`border p-2 ${
                    micActive
                      ? 'border-rose-500/60 bg-rose-500/20 text-rose-200'
                      : 'border-slate-700 bg-[#0b111e] text-slate-300 hover:border-sky-500/50'
                  }`}
                >
                  {micActive ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                </button>
                <input
                  type="text"
                  value={inputText}
                  onChange={(e) => setInputText(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder="Describe qué quieres crear o ver..."
                  className="min-w-0 flex-1 border border-slate-700 bg-[#0b111e] px-2.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-sky-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => void handleSendInstruction()}
                  className="bg-sky-500 p-2 text-slate-950 hover:bg-sky-400"
                >
                  <Send className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
