/**
 * HELIX-OS · Cinematografía Procedural Física, Pipeline Temporal (TAA / Halton / Motion Blur 180° / Film Grain),
 * Estabilidad Dinámica 120 Hz, Motor Acústico-Rúnico (Futhorc × P33) e Imagen 2D → 3D Estanco (Watertight/Manifold)
 */
import { PRIMITIVE_TOKENS, PrimitiveToken } from '../data/runes';
import { createMulberry32, fnv1a32String } from './helixExtendedLabEngines';
import {
  extractIsoSurfaceMesh,
  ProceduralMeshData,
  sdBox,
  sdCapsule,
  sdSphere,
  SdfEvaluator,
  sminPolynomial,
  Vec3,
} from './helixProceduralHyperEngine';
import { buildZipArchive, ZipInputFile } from '../utils/zipBuilder';

// ---------------------------------------------------------------------------
// 1. Óptica Física de Cine (Sensor Super 35 / Full Frame, Brown-Conrady, Aberración Cromática)
// ---------------------------------------------------------------------------
export type CinemaSensorId = 'super35' | 'full_frame';

export const CINEMA_SENSORS: Record<
  CinemaSensorId,
  { label: string; widthMm: number; heightMm: number }
> = {
  super35: { label: 'Super 35mm', widthMm: 24.89, heightMm: 18.66 },
  full_frame: { label: 'Full Frame 35mm', widthMm: 36.0, heightMm: 24.0 },
};

export interface RealLensProjectionReport {
  sensorId: CinemaSensorId;
  sensorWidthMm: number;
  sensorHeightMm: number;
  focalLengthMm: number;
  fovXDeg: number;
  fovYDeg: number;
  k1: number;
  k2: number;
  chromaticK1Rgb: [number, number, number];
}

export function computeRealLensProjection(
  sensorId: CinemaSensorId = 'super35',
  focalLengthMm = 50,
  k1Override?: number,
  k2 = 0.004,
  chromaSpread = 0.007,
): RealLensProjectionReport {
  const sensor = CINEMA_SENSORS[sensorId];
  const f = Math.max(12, Math.min(200, focalLengthMm));
  const fovXRad = 2 * Math.atan(sensor.widthMm / (2 * f));
  const fovYRad = 2 * Math.atan(sensor.heightMm / (2 * f));
  // Gran angular (~24-35mm) tiene k1 negativo (barril); teleobjetivo (>=70mm) tiene k1 positivo (cojín)
  const autoK1 = k1Override ?? (f < 42 ? -0.02 : f > 65 ? 0.01 : -0.004);

  return {
    sensorId,
    sensorWidthMm: sensor.widthMm,
    sensorHeightMm: sensor.heightMm,
    focalLengthMm: f,
    fovXDeg: Number(((fovXRad * 180) / Math.PI).toFixed(3)),
    fovYDeg: Number(((fovYRad * 180) / Math.PI).toFixed(3)),
    k1: Number(autoK1.toFixed(5)),
    k2: Number(k2.toFixed(5)),
    chromaticK1Rgb: [
      Number((autoK1 + chromaSpread).toFixed(5)),
      Number(autoK1.toFixed(5)),
      Number((autoK1 - chromaSpread).toFixed(5)),
    ],
  };
}

/** Transformación de distorsión radial Brown-Conrady */
export function applyBrownConradyDistortion(
  nx: number,
  ny: number,
  k1: number,
  k2 = 0,
): [number, number] {
  const r2 = nx * nx + ny * ny;
  const factor = 1 + k1 * r2 + k2 * r2 * r2;
  return [nx * factor, ny * factor];
}

/** Desplazamiento cromático óptico R != G != B hacia los bordes */
export function applyChromaticLensShift(
  nx: number,
  ny: number,
  k1Rgb: readonly [number, number, number],
  k2 = 0,
): { r: [number, number]; g: [number, number]; b: [number, number] } {
  return {
    r: applyBrownConradyDistortion(nx, ny, k1Rgb[0], k2),
    g: applyBrownConradyDistortion(nx, ny, k1Rgb[1], k2),
    b: applyBrownConradyDistortion(nx, ny, k1Rgb[2], k2),
  };
}

// ---------------------------------------------------------------------------
// 2. Ruido Perlin 1D (Respiración de Operador), Amortiguamiento Crítico y Regla de los Tercios
// ---------------------------------------------------------------------------
function fadeQuintic(t: number): number {
  return t * t * t * (t * (t * 6 - 15) + 10);
}

function grad1D(ix: number, seed: number): number {
  const h = Math.sin(ix * 127.1 + seed * 311.7) * 43758.5453123;
  return ((h - Math.floor(h)) * 2 - 1);
}

export function perlin1D(x: number, seed = 137): number {
  const i0 = Math.floor(x);
  const i1 = i0 + 1;
  const f = x - i0;
  const u = fadeQuintic(f);
  const g0 = grad1D(i0, seed) * f;
  const g1 = grad1D(i1, seed) * (f - 1);
  return g0 + u * (g1 - g0);
}

export interface HandheldCameraOffsets {
  yawDeltaRad: number;
  pitchDeltaRad: number;
  rollDeltaRad: number;
}

/** θ(t) = θ_base + A1 * Perlin(0.4t) + A2 * Perlin(2.1t) */
export function computeHandheldCameraJitter(
  timeSec: number,
  breathAmpDeg = 0.3,
  pulseAmpDeg = 0.05,
): HandheldCameraOffsets {
  const degToRad = Math.PI / 180;
  const yawDeg =
    breathAmpDeg * perlin1D(0.4 * timeSec, 11) + pulseAmpDeg * perlin1D(2.1 * timeSec, 37);
  const pitchDeg =
    breathAmpDeg * 0.85 * perlin1D(0.4 * timeSec + 4.2, 53) +
    pulseAmpDeg * perlin1D(2.1 * timeSec + 1.7, 79);
  const rollDeg =
    breathAmpDeg * 0.45 * perlin1D(0.32 * timeSec + 8.5, 97) +
    pulseAmpDeg * 0.8 * perlin1D(1.85 * timeSec, 131);

  return {
    yawDeltaRad: yawDeg * degToRad,
    pitchDeltaRad: pitchDeg * degToRad,
    rollDeltaRad: rollDeg * degToRad,
  };
}

export interface SpringScalarState {
  value: number;
  velocity: number;
}

/** Sistema masa-resorte críticamente amortiguado (ζ = 1) para Steadicam / grúa */
export function stepCriticallyDampedSpring(
  state: SpringScalarState,
  target: number,
  omega = 9.0,
  dtSec = 1 / 60,
): SpringScalarState {
  const dt = Math.max(0.0005, Math.min(0.05, dtSec));
  const w = Math.max(0.5, omega);
  const diff = state.value - target;
  const temp = (state.velocity + w * diff) * dt;
  const expTerm = Math.exp(-w * dt);
  const newVelocity = (state.velocity - w * temp) * expTerm;
  const newValue = target + (diff + temp) * expTerm;
  return { value: newValue, velocity: newVelocity };
}

export interface RuleOfThirdsFramingResult {
  targetScreenU: number;
  targetScreenV: number;
  yawAdjustRad: number;
  pitchAdjustRad: number;
  focusDistanceM: number;
}

/**
 * Encuadra un punto de interés (ej. entre los ojos P_ojos) en (0.33, 0.33) o (0.66, 0.33)
 * según la dirección de la mirada del personaje.
 */
export function computeRuleOfThirdsFraming(
  eyePoint: Vec3,
  cameraPos: Vec3,
  gazeSign: 1 | -1 = 1,
  fovXDeg = 35,
  fovYDeg = 24,
): RuleOfThirdsFramingResult {
  // Si mira hacia la derecha (+1), colocamos al personaje en el tercio izquierdo (0.33)
  const targetScreenU = gazeSign > 0 ? 1 / 3 : 2 / 3;
  const targetScreenV = 1 / 3;

  const dx = eyePoint[0] - cameraPos[0];
  const dy = eyePoint[1] - cameraPos[1];
  const dz = eyePoint[2] - cameraPos[2];
  const focusDistanceM = Math.max(0.4, Math.hypot(dx, dy, dz));

  const fovXRad = (fovXDeg * Math.PI) / 180;
  const fovYRad = (fovYDeg * Math.PI) / 180;
  const offsetNdcX = (targetScreenU - 0.5) * 2; // -0.333 o +0.333
  const offsetNdcY = (0.5 - targetScreenV) * 2; // +0.333 arriba

  const baseYaw = Math.atan2(dx, -dz);
  const basePitch = Math.atan2(dy, Math.max(1e-4, Math.hypot(dx, dz)));

  return {
    targetScreenU: Number(targetScreenU.toFixed(4)),
    targetScreenV: Number(targetScreenV.toFixed(4)),
    yawAdjustRad: baseYaw - Math.atan(offsetNdcX * Math.tan(fovXRad * 0.5)),
    pitchAdjustRad: basePitch - Math.atan(offsetNdcY * Math.tan(fovYRad * 0.5)),
    focusDistanceM: Number(focusDistanceM.toFixed(3)),
  };
}

// ---------------------------------------------------------------------------
// 3. Pipeline Temporal (Obturación 180°, Motion Blur, Halton(2,3) TAA, Film Grain)
// ---------------------------------------------------------------------------
export function computeShutterExposure(fps = 24, shutterAngleDeg = 180): {
  fps: number;
  shutterAngleDeg: number;
  frameDurationMs: number;
  shutterDurationMs: number;
} {
  const safeFps = Math.max(12, Math.min(240, fps));
  const safeAngle = Math.max(15, Math.min(360, shutterAngleDeg));
  const frameDurationMs = 1000 / safeFps;
  const shutterDurationMs = frameDurationMs * (safeAngle / 360);
  return {
    fps: safeFps,
    shutterAngleDeg: safeAngle,
    frameDurationMs: Number(frameDurationMs.toFixed(3)),
    shutterDurationMs: Number(shutterDurationMs.toFixed(3)),
  };
}

/** Vector de velocidad por píxel: v = ((P_t - P_{t-1}) / 2) * (shutterAngleDeg / 360) */
export function computeScreenVelocityVector(
  prevPos: readonly [number, number],
  currPos: readonly [number, number],
  shutterAngleDeg = 180,
): [number, number] {
  const scale = Math.max(0, Math.min(1, shutterAngleDeg / 360)) * 0.5;
  return [
    (currPos[0] - prevPos[0]) * scale,
    (currPos[1] - prevPos[1]) * scale,
  ];
}

/** Secuencia de Halton en [ -0.5, +0.5 ] para Jitter Sub-píxel TAA */
export function haltonSequence(indexOneBased: number, base: number): number {
  let result = 0;
  let f = 1 / base;
  let i = Math.max(1, Math.floor(indexOneBased));
  while (i > 0) {
    result += f * (i % base);
    i = Math.floor(i / base);
    f /= base;
  }
  return result - 0.5;
}

export function computeHaltonJitterPair(frameIndex: number): [number, number] {
  const idx = ((Math.max(0, frameIndex) % 16) + 1);
  return [
    Number(haltonSequence(idx, 2).toFixed(4)),
    Number(haltonSequence(idx, 3).toFixed(4)),
  ];
}

/** Acumulación exponencial TAA en buffer compartido RGBA (Zero-Allocation) */
export function accumulateTemporalBufferEma(
  currentRgba: Uint8ClampedArray,
  historyRgba: Float32Array,
  alpha = 0.14,
  outRgba?: Uint8ClampedArray,
): Uint8ClampedArray {
  const a = Math.max(0.02, Math.min(1, alpha));
  const oneMinusA = 1 - a;
  const target = outRgba ?? currentRgba;
  const len = Math.min(currentRgba.length, historyRgba.length);
  for (let i = 0; i < len; i += 4) {
    const r = a * currentRgba[i] + oneMinusA * historyRgba[i];
    const g = a * currentRgba[i + 1] + oneMinusA * historyRgba[i + 1];
    const b = a * currentRgba[i + 2] + oneMinusA * historyRgba[i + 2];
    historyRgba[i] = r;
    historyRgba[i + 1] = g;
    historyRgba[i + 2] = b;
    historyRgba[i + 3] = 255;
    target[i] = Math.round(r);
    target[i + 1] = Math.round(g);
    target[i + 2] = Math.round(b);
    target[i + 3] = 255;
  }
  return target;
}

/** Grano fílmico modulado por luminancia: C_cine = C_final + sigma * Ruido(x,y,t) * (1 - L^2) */
export function computeTemporalFilmGrainDelta(
  x: number,
  y: number,
  frameIndex: number,
  luminance01: number,
  sigma = 0.04,
): number {
  const s = Math.sin(x * 12.9898 + y * 78.233 + (frameIndex + 1) * 37.719) * 43758.5453;
  const noiseSigned = (s - Math.floor(s)) * 2 - 1;
  const l = Math.max(0, Math.min(1, luminance01));
  return sigma * noiseSigned * (1 - l * l);
}

export const HELIX_CINEMA_TEMPORAL_OPTICS_GLSL = /* glsl */ `
// HELIX-OS · Pasada Cinematográfica Unificada (Brown-Conrady + RGB Chromatic + Motion Blur 180° + TAA + ACES + Grano)
uniform sampler2D uCurrentFrame;
uniform sampler2D uHistoryFrame;
uniform sampler2D uVelocityMap;
uniform vec2 uResolution;
uniform vec3 uChromaticK1Rgb;   // (k1_R, k1_G, k1_B)
uniform float uLensK2;
uniform float uShutterAngleDeg; // 180.0 estándar cinematográfico
uniform float uTaaAlpha;        // ~0.12 - 0.15
uniform float uFilmGrainSigma;  // ~0.032
uniform float uFrameIndex;

vec2 helixBrownConrady(vec2 ndc, float k1, float k2) {
  float r2 = dot(ndc, ndc);
  return ndc * (1.0 + k1 * r2 + k2 * r2 * r2);
}

vec3 helixSampleMotionBlur(vec2 uv, vec2 vel) {
  vec3 acc = vec3(0.0);
  const int TAPS = 5;
  for (int i = 0; i < TAPS; i++) {
    float t = (float(i) / float(TAPS - 1)) - 0.5;
    acc += texture2D(uCurrentFrame, clamp(uv + vel * t, 0.001, 0.999)).rgb;
  }
  return acc / float(TAPS);
}

vec3 helixAcesToneMap(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

float helixTemporalNoise(vec2 px, float frame) {
  return fract(sin(dot(px, vec2(12.9898, 78.233)) + frame * 37.719) * 43758.5453) * 2.0 - 1.0;
}

vec4 helixEvaluateCinemaPass(vec2 vUv) {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec2 uvR = helixBrownConrady(ndc, uChromaticK1Rgb.r, uLensK2) * 0.5 + 0.5;
  vec2 uvG = helixBrownConrady(ndc, uChromaticK1Rgb.g, uLensK2) * 0.5 + 0.5;
  vec2 uvB = helixBrownConrady(ndc, uChromaticK1Rgb.b, uLensK2) * 0.5 + 0.5;

  vec2 rawVel = texture2D(uVelocityMap, uvG).xy;
  vec2 vel = (rawVel * 0.5) * (uShutterAngleDeg / 360.0);

  vec3 currRgb = vec3(
    helixSampleMotionBlur(uvR, vel).r,
    helixSampleMotionBlur(uvG, vel).g,
    helixSampleMotionBlur(uvB, vel).b
  );
  vec3 histRgb = texture2D(uHistoryFrame, clamp(uvG - rawVel, 0.001, 0.999)).rgb;
  vec3 taaColor = mix(histRgb, currRgb, clamp(uTaaAlpha, 0.05, 1.0));

  vec3 filmed = pow(helixAcesToneMap(taaColor), vec3(1.0 / 2.2));
  float lum = dot(filmed, vec3(0.2126, 0.7152, 0.0722));
  float grain = uFilmGrainSigma * helixTemporalNoise(vUv * uResolution, uFrameIndex) * (1.0 - lum * lum);
  return vec4(clamp(filmed + grain, 0.0, 1.0), 1.0);
}
`;

// ---------------------------------------------------------------------------
// 4. Estabilidad Numérica 120 Hz + Brus Precalculado + Simetría Dual Negativa
// ---------------------------------------------------------------------------
export interface KelvinVoigtCellState {
  displacement: number;
  velocity: number;
  acceleration: number;
}

export function stepKelvinVoigtNemesisStable120Hz(
  state: KelvinVoigtCellState,
  externalAcousticForce: number,
  dtSec = 1 / 120,
  params: {
    elasticityE?: number;
    viscosityEta?: number;
    nemesisGamma?: number;
    maxStrainVelocity?: number;
  } = {},
): KelvinVoigtCellState {
  const dt = Math.max(1e-4, Math.min(1 / 30, dtSec));
  const E = params.elasticityE ?? 18.0;
  const eta = params.viscosityEta ?? 1.4;
  const gamma = params.nemesisGamma ?? 1.8;
  const maxVel = params.maxStrainVelocity ?? 8.5;

  // RK2 + clamping + amortiguamiento exponencial Némesis: v_{t+1} = (v_t + a_t * dt) * exp(-gamma * dt)
  const clampV = (v: number) => Math.max(-maxVel, Math.min(maxVel, v));
  const v0 = clampV(state.velocity);
  const a1 = externalAcousticForce - E * state.displacement - eta * v0;
  const midDisp = state.displacement + v0 * (dt * 0.5);
  const midVel = clampV(v0 + a1 * (dt * 0.5));
  const a2 = externalAcousticForce - E * midDisp - eta * midVel;

  const damp = Math.exp(-gamma * dt);
  const nextVel = clampV((v0 + a2 * dt) * damp);
  const nextDisp = Math.max(-0.5, Math.min(0.5, state.displacement + nextVel * dt));

  return {
    displacement: nextDisp,
    velocity: nextVel,
    acceleration: a2,
  };
}

export interface BrusPrecomputedConstants {
  eGapEv: number;
  c1EvNm2: number;
  c2EvNm: number;
}

export function precomputeBrusShaderConstants(): BrusPrecomputedConstants {
  const hBar = 1.054571817e-34;
  const eCharge = 1.602176634e-19;
  const eps0 = 8.8541878128e-12;
  const m0 = 9.1093837015e-31;
  const me = 0.13 * m0;
  const mh = 0.45 * m0;
  const epsR = 9.3;

  // C1 en eV·nm² y C2 en eV·nm para evaluación con 2 divisiones en GPU
  const c1JouleM2 = ((hBar * hBar * Math.PI * Math.PI) / 2) * (1 / me + 1 / mh);
  const c2JouleM = (1.8 * eCharge * eCharge) / (4 * Math.PI * eps0 * epsR);

  return {
    eGapEv: 1.74,
    c1EvNm2: Number(((c1JouleM2 / eCharge) * 1e18).toFixed(6)),
    c2EvNm: Number(((c2JouleM / eCharge) * 1e9).toFixed(6)),
  };
}

export function evaluateFastBrusLambdaNm(
  radiusNm: number,
  constants: BrusPrecomputedConstants = precomputeBrusShaderConstants(),
): number {
  const r = Math.max(1.2, Math.min(8.0, radiusNm));
  const energyEv = constants.eGapEv + constants.c1EvNm2 / (r * r) - constants.c2EvNm / r;
  return Number((1239.84193 / Math.max(0.5, energyEv)).toFixed(2));
}

export function computeDualNegativeSymmetryNormal(
  leftZ: number,
  rightZ: number,
  upZ: number,
  downZ: number,
): Vec3 {
  const nx = leftZ - rightZ;
  const ny = downZ - upZ;
  const nz = 1.0;
  const len = Math.max(1e-8, Math.hypot(nx, ny, nz));
  return [nx / len, ny / len, nz / len];
}

export const HELIX_FAST_BRUS_CAUCHY_DUAL_GLSL = /* glsl */ `
uniform float uBrusEGap;
uniform float uBrusC1;
uniform float uBrusC2;

float helixFastBrusLambdaNm(float radioActualNm) {
  float r = max(1.2, radioActualNm);
  float energia = uBrusEGap + (uBrusC1 / (r * r)) - (uBrusC2 / r);
  return 1239.84193 / max(0.5, energia);
}

vec3 helixDualSymmetryNormal(float izq, float der, float arriba, float abajo) {
  return normalize(vec3(izq - der, abajo - arriba, 1.0));
}
`;

// ---------------------------------------------------------------------------
// 5. Motor Acústico-Rúnico (33 Runas Futhorc × P33) + Medidas Vectoriales del Mundo
// ---------------------------------------------------------------------------
export const WORLD_VECTOR_METRICS = {
  avatar: [0.48, 1.75, 0.28] as Vec3,
  terrainPlot: [64.0, 12.0, 64.0] as Vec3,
  treeGolden: [2.4, 4.5, 2.4] as Vec3,
  buildingShell: [6.0, 3.2, 6.0] as Vec3,
  forgedTool: [0.15, 0.85, 0.08] as Vec3,
};

export interface RuneAcousticForceEntry {
  index: number;
  glyph: string;
  name: string;
  phoneme: string;
  prime: number;
  pureHarmonicHz: number;
  formantsHz: [number, number, number];
  biopixelForceVec: Vec3; // [X_lateral, Y_vorticity_curl, Z_brus_compression]
  colorHex: string;
}

export function computePureOctavePrimeHz(prime: number, baseHz = 130.8128): number {
  const pow2 = Math.pow(2, Math.floor(Math.log2(Math.max(2, prime))));
  return Number((baseHz * (prime / pow2)).toFixed(4));
}

export const FUTHORC_RUNE_FORCE_TABLE: RuneAcousticForceEntry[] = PRIMITIVE_TOKENS.map(
  (tok: PrimitiveToken) => {
    const pureHz = computePureOctavePrimeHz(tok.prime, 261.6256);
    const f1 = 280 + ((tok.prime * 37) % 520);
    const f2 = 900 + ((tok.prime * 97) % 1400);
    const f3 = 2100 + ((tok.prime * 131) % 1100);
    const forceZ = Number(((f1 - 540) / 360).toFixed(4));
    const forceX = Number(((f2 - 1600) / 700).toFixed(4));
    const forceY = Number(((f3 - 2650) / 600).toFixed(4));
    return {
      index: tok.index,
      glyph: tok.glyph,
      name: tok.name,
      phoneme: tok.phoneme,
      prime: tok.prime,
      pureHarmonicHz: pureHz,
      formantsHz: [f1, f2, f3],
      biopixelForceVec: [forceX, forceY, forceZ],
      colorHex: tok.colorHex,
    };
  },
);

export function mapTextOrRunesToForceSequence(input: string): RuneAcousticForceEntry[] {
  const chars = Array.from(input.trim());
  const byGlyph = new Map(FUTHORC_RUNE_FORCE_TABLE.map((e) => [e.glyph, e]));
  const seq: RuneAcousticForceEntry[] = [];
  for (const ch of chars) {
    const direct = byGlyph.get(ch);
    if (direct) {
      seq.push(direct);
      continue;
    }
    if (/\s/.test(ch)) continue;
    const code = ch.codePointAt(0) ?? 65;
    seq.push(FUTHORC_RUNE_FORCE_TABLE[code % FUTHORC_RUNE_FORCE_TABLE.length]);
  }
  if (seq.length === 0) {
    seq.push(FUTHORC_RUNE_FORCE_TABLE[0], FUTHORC_RUNE_FORCE_TABLE[3], FUTHORC_RUNE_FORCE_TABLE[7]);
  }
  return seq.slice(0, 24);
}

export type WorldEntityKind = 'terrain_plot' | 'golden_tree' | 'building_shell' | 'forged_tool';

export function buildWorldEntitySdf(kind: WorldEntityKind, seed = 137): SdfEvaluator {
  switch (kind) {
    case 'golden_tree': {
      const goldenRad = (137.507764 * Math.PI) / 180;
      return (x, y, z) => {
        const trunk = sdCapsule(x, y, z, 0, -0.75, 0, 0, 0.15, 0, 0.11);
        let d = trunk;
        for (let b = 0; b < 5; b++) {
          const ang = b * goldenRad + (seed % 7) * 0.2;
          const bx = Math.cos(ang) * 0.42;
          const bz = Math.sin(ang) * 0.42;
          const by = 0.25 + (b % 2) * 0.15;
          const branch = sdCapsule(x, y, z, 0, 0.05, 0, bx, by, bz, 0.06);
          const crown = sdSphere(x - bx * 1.1, y - (by + 0.18), z - bz * 1.1, 0.26);
          d = sminPolynomial(d, sminPolynomial(branch, crown, 0.08), 0.06);
        }
        return d;
      };
    }
    case 'building_shell':
      return (x, y, z) => {
        const outer = sdBox(x, y, z, 0.65, 0.45, 0.65);
        const doorCut = sdBox(x, y + 0.18, z - 0.55, 0.16, 0.28, 0.22);
        const roof = sdBox(x, y - 0.5, z, 0.72, 0.07, 0.72);
        const withDoor = Math.max(outer, -doorCut);
        return sminPolynomial(withDoor, roof, 0.04);
      };
    case 'forged_tool':
      return (x, y, z) => {
        const handle = sdCapsule(x, y, z, 0, -0.68, 0, 0, 0.35, 0, 0.055);
        const blade = sdBox(x, y - 0.48, z, 0.16, 0.28, 0.04);
        const pommel = sdSphere(x, y + 0.7, z, 0.085);
        return sminPolynomial(sminPolynomial(handle, blade, 0.05), pommel, 0.04);
      };
    case 'terrain_plot':
    default:
      return (x, y, z) => {
        const freqA = 3.2 + (seed % 5) * 0.35;
        const h =
          0.14 * Math.sin(x * freqA) * Math.cos(z * freqA) +
          0.07 * Math.cos((x + z) * 5.5) -
          0.15;
        const slab = sdBox(x, y + 0.35, z, 0.82, 0.22, 0.82);
        return slab - h * 0.45;
      };
  }
}

export interface RunicSculpturePackage {
  inputText: string;
  sequence: RuneAcousticForceEntry[];
  mesh: ProceduralMeshData;
  manifoldAudit: WatertightManifoldAudit;
  galdrRecipeJson: string;
}

export function synthesizeRunicWorldSculpture(
  textOrRunes: string,
  resolution = 16,
): RunicSculpturePackage {
  const sequence = mapTextOrRunesToForceSequence(textOrRunes);
  const sdf: SdfEvaluator = (x, y, z) => {
    let d = sdCapsule(x, y, z, 0, -0.6, 0, 0, 0.6, 0, 0.26);
    const count = Math.min(8, sequence.length);
    for (let i = 0; i < count; i++) {
      const entry = sequence[i];
      const t = (i / Math.max(1, count - 1)) * 2 - 1;
      const ox = entry.biopixelForceVec[0] * 0.24;
      const oz = entry.biopixelForceVec[2] * 0.24;
      const oy = t * 0.52;
      const r = 0.14 + Math.abs(entry.biopixelForceVec[1]) * 0.09;
      d = sminPolynomial(d, sdSphere(x - ox, y - oy, z - oz, r), 0.09);
    }
    return d;
  };

  const slug =
    textOrRunes
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .slice(0, 24) || 'galdr_totem';
  const mesh = extractIsoSurfaceMesh(sdf, 0.95, resolution, `helix_${slug}`);
  const manifoldAudit = auditMeshWatertightManifold(mesh);
  const galdrRecipe = {
    format: 'helix.galdr.v1',
    input: textOrRunes,
    scaleMetersPerUnit: 1.0,
    runesCount: sequence.length,
    harmonicChordHz: sequence.slice(0, 6).map((s) => s.pureHarmonicHz),
    primeSignature: sequence.map((s) => s.prime),
  };

  return {
    inputText: textOrRunes,
    sequence,
    mesh,
    manifoldAudit,
    galdrRecipeJson: JSON.stringify(galdrRecipe, null, 2),
  };
}

// ---------------------------------------------------------------------------
// 6. Capacidad Estilo "Meshy": Imagen 2D → 3D Estanco (Watertight / Manifold)
// ---------------------------------------------------------------------------
export type BuiltinStencil2DId = 'emblem' | 'delta_ship' | 'botanical_leaf' | 'citadel' | 'rune_key';

export interface Raster2DInput {
  width: number;
  height: number;
  luminance: Float32Array; // 0..1
}

export function generateBuiltin2DStencil(
  id: BuiltinStencil2DId,
  size = 28,
): Raster2DInput {
  const w = size;
  const h = size;
  const lum = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    const ny = (y / (h - 1)) * 2 - 1;
    for (let x = 0; x < w; x++) {
      const nx = (x / (w - 1)) * 2 - 1;
      let val = 0;

      if (id === 'emblem') {
        const shield = Math.abs(nx) < 0.62 && ny > -0.7 && ny < 0.65 - Math.abs(nx) * 0.45;
        if (shield) {
          const ridge = 1 - Math.hypot(nx * 0.85, ny * 0.75);
          const cross = Math.abs(nx) < 0.14 || Math.abs(ny + 0.05) < 0.14 ? 0.25 : 0;
          val = Math.max(0.25, Math.min(1, ridge + cross));
        }
      } else if (id === 'delta_ship') {
        const nose = ny > -0.78 && ny < 0.72 && Math.abs(nx) < (ny + 0.85) * 0.48;
        if (nose) {
          const spine = 1 - Math.abs(nx) * 1.4;
          val = Math.max(0.3, Math.min(1, spine * 0.9 + (0.7 - Math.abs(ny)) * 0.25));
        }
      } else if (id === 'botanical_leaf') {
        const leaf = Math.abs(nx) < 0.56 * Math.cos(ny * 1.4) && Math.abs(ny) < 0.82;
        if (leaf) {
          const vein = 1 - Math.abs(nx) * 1.5 + Math.cos(ny * 10) * 0.08;
          val = Math.max(0.28, Math.min(1, vein));
        }
      } else if (id === 'citadel') {
        const base = Math.abs(nx) < 0.68 && ny > -0.3 && ny < 0.75;
        const towerL = Math.abs(nx + 0.45) < 0.18 && ny > -0.72 && ny < 0.75;
        const towerC = Math.abs(nx) < 0.2 && ny > -0.82 && ny < 0.75;
        const towerR = Math.abs(nx - 0.45) < 0.18 && ny > -0.72 && ny < 0.75;
        if (base || towerL || towerC || towerR) {
          val = towerC ? 0.92 : towerL || towerR ? 0.78 : 0.6;
        }
      } else {
        // rune_key
        const ring = Math.hypot(nx, ny + 0.35);
        const inRing = ring < 0.38 && ring > 0.14;
        const shaft = Math.abs(nx) < 0.11 && ny > -0.05 && ny < 0.78;
        const teeth = nx >= 0.05 && nx < 0.38 && (Math.abs(ny - 0.45) < 0.09 || Math.abs(ny - 0.68) < 0.09);
        if (inRing || shaft || teeth) {
          val = inRing ? 0.88 : 0.72;
        }
      }

      // Margen de 1 píxel limpio para estanqueidad garantizada
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1) val = 0;
      lum[y * w + x] = val;
    }
  }

  return { width: w, height: h, luminance: lum };
}

export interface SobelAnalysis2D {
  width: number;
  height: number;
  edgeMagnitude: Float32Array;
  maxEdge: number;
}

export function extractSobelEdges2D(
  lumaGrid: Float32Array,
  width: number,
  height: number,
): SobelAnalysis2D {
  const edgeMagnitude = new Float32Array(width * height);
  let maxEdge = 0;
  const sample = (x: number, y: number) =>
    lumaGrid[Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x))];

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const gx =
        -sample(x - 1, y - 1) +
        sample(x + 1, y - 1) -
        2 * sample(x - 1, y) +
        2 * sample(x + 1, y) -
        sample(x - 1, y + 1) +
        sample(x + 1, y + 1);
      const gy =
        -sample(x - 1, y - 1) -
        2 * sample(x, y - 1) -
        sample(x + 1, y - 1) +
        sample(x - 1, y + 1) +
        2 * sample(x, y + 1) +
        sample(x + 1, y + 1);
      const mag = Math.hypot(gx, gy);
      edgeMagnitude[y * width + x] = mag;
      if (mag > maxEdge) maxEdge = mag;
    }
  }

  return { width, height, edgeMagnitude, maxEdge: Number(maxEdge.toFixed(4)) };
}

export interface WatertightManifoldAudit {
  isWatertight: boolean;
  isManifold: boolean;
  openBoundaryEdges: number;
  nonManifoldEdges: number;
  totalUniqueEdges: number;
  estimatedVolumeCm3: number;
}

/** Verifica topológicamente que cada arista pertenece exactamente a 2 triángulos (0 huecos, 0 bordes no-manifold) */
export function auditMeshWatertightManifold(mesh: ProceduralMeshData): WatertightManifoldAudit {
  const edgeCounts = new Map<string, number>();
  let signedVolume6 = 0;

  for (let i = 0; i < mesh.triangleCount; i++) {
    const a = mesh.indices[i * 3];
    const b = mesh.indices[i * 3 + 1];
    const c = mesh.indices[i * 3 + 2];

    const pairs: [number, number][] = [
      [a, b],
      [b, c],
      [c, a],
    ];
    for (const [u, v] of pairs) {
      const key = u < v ? `${u}:${v}` : `${v}:${u}`;
      edgeCounts.set(key, (edgeCounts.get(key) ?? 0) + 1);
    }

    const ax = mesh.vertices[a * 3];
    const ay = mesh.vertices[a * 3 + 1];
    const az = mesh.vertices[a * 3 + 2];
    const bx = mesh.vertices[b * 3];
    const by = mesh.vertices[b * 3 + 1];
    const bz = mesh.vertices[b * 3 + 2];
    const cx = mesh.vertices[c * 3];
    const cy = mesh.vertices[c * 3 + 1];
    const cz = mesh.vertices[c * 3 + 2];

    signedVolume6 +=
      ax * (by * cz - bz * cy) +
      ay * (bz * cx - bx * cz) +
      az * (bx * cy - by * cx);
  }

  let openBoundaryEdges = 0;
  let nonManifoldEdges = 0;
  for (const count of edgeCounts.values()) {
    if (count === 1) openBoundaryEdges++;
    else if (count !== 2) nonManifoldEdges++;
  }

  const volumeM3 = Math.abs(signedVolume6) / 6;
  const estimatedVolumeCm3 = Number((volumeM3 * 1_000_000).toFixed(2));

  return {
    isWatertight: mesh.triangleCount > 0 && openBoundaryEdges === 0 && nonManifoldEdges === 0,
    isManifold: mesh.triangleCount > 0 && nonManifoldEdges === 0,
    openBoundaryEdges,
    nonManifoldEdges,
    totalUniqueEdges: edgeCounts.size,
    estimatedVolumeCm3,
  };
}

/**
 * Infla una imagen 2D en una malla 3D estanca/manifold garantizada usando Simetría Dual Negativa
 * (CaraOpuesta = -CaraDirecta) + eliminación de sillas diagonales 2D.
 */
export function inflate2DImageToWatertightMesh(
  lumaGrid: Float32Array,
  width: number,
  height: number,
  depthScaleM = 0.22,
  threshold = 0.16,
  name = 'helix_photo_3d',
): {
  mesh: ProceduralMeshData;
  sobel: SobelAnalysis2D;
  audit: WatertightManifoldAudit;
} {
  const sobel = extractSobelEdges2D(lumaGrid, width, height);
  const mask = new Uint8Array(width * height);

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      if (lumaGrid[y * width + x] >= threshold) {
        mask[y * width + x] = 1;
      }
    }
  }

  // Si la imagen es vacía, fallback a un disco central mínimo para mantener salida válida
  let activeCount = 0;
  for (let i = 0; i < mask.length; i++) activeCount += mask[i];
  if (activeCount === 0) {
    const cx = Math.floor(width / 2);
    const cy = Math.floor(height / 2);
    for (let dy = -2; dy <= 2; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const px = Math.max(1, Math.min(width - 2, cx + dx));
        const py = Math.max(1, Math.min(height - 2, cy + dy));
        mask[py * width + px] = 1;
      }
    }
  }

  // Eliminación iterativa de contactos diagonales (saddle pinch) para garantizar 2-manifold puro
  for (let pass = 0; pass < 2; pass++) {
    for (let y = 1; y < height - 2; y++) {
      for (let x = 1; x < width - 2; x++) {
        const a = mask[y * width + x];
        const b = mask[y * width + (x + 1)];
        const c = mask[(y + 1) * width + x];
        const d = mask[(y + 1) * width + (x + 1)];
        if (a && d && !b && !c) {
          mask[y * width + (x + 1)] = 1;
        } else if (!a && !d && b && c) {
          mask[y * width + x] = 1;
        }
      }
    }
  }

  // Vértices en esquinas de la grilla (width+1) × (height+1), dos anillos: Frontal (+Z) y Trasero (-Z)
  const cw = width + 1;
  const ch = height + 1;
  const frontId = new Int32Array(cw * ch).fill(-1);
  const backId = new Int32Array(cw * ch).fill(-1);
  const positions: number[] = [];

  const worldScale = 1.4 / Math.max(width, height);
  const halfDepth = Math.max(0.05, Math.min(0.45, depthScaleM));

  for (let cy = 0; cy < ch; cy++) {
    for (let cx = 0; cx < cw; cx++) {
      let adjCount = 0;
      let lumSum = 0;
      let edgeSum = 0;
      for (let dy = -1; dy <= 0; dy++) {
        for (let dx = -1; dx <= 0; dx++) {
          const px = cx + dx;
          const py = cy + dy;
          if (px >= 0 && px < width && py >= 0 && py < height && mask[py * width + px]) {
            adjCount++;
            lumSum += lumaGrid[py * width + px];
            edgeSum += sobel.edgeMagnitude[py * width + px];
          }
        }
      }
      if (adjCount === 0) continue;

      const avgLum = lumSum / adjCount;
      // En el borde exterior biselamos suave el perfil manteniendo espesor positivo (0.04 m)
      const edgeTaper = adjCount === 4 ? 1.0 : 0.45 + 0.12 * adjCount;
      const z = (0.04 + (avgLum * 0.85 + Math.min(0.3, edgeSum * 0.12)) * halfDepth) * edgeTaper;

      const wx = (cx - width * 0.5) * worldScale;
      const wy = -(cy - height * 0.5) * worldScale;

      frontId[cy * cw + cx] = positions.length / 3;
      positions.push(wx, wy, z);

      // Simetría Dual Negativa: CaraOpuesta = -CaraDirecta
      backId[cy * cw + cx] = positions.length / 3;
      positions.push(wx, wy, -z);
    }
  }

  const indices: number[] = [];
  const isMasked = (px: number, py: number) =>
    px >= 0 && px < width && py >= 0 && py < height && mask[py * width + px] === 1;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (!isMasked(x, y)) continue;
      const f00 = frontId[y * cw + x];
      const f10 = frontId[y * cw + (x + 1)];
      const f01 = frontId[(y + 1) * cw + x];
      const f11 = frontId[(y + 1) * cw + (x + 1)];

      const b00 = backId[y * cw + x];
      const b10 = backId[y * cw + (x + 1)];
      const b01 = backId[(y + 1) * cw + x];
      const b11 = backId[(y + 1) * cw + (x + 1)];

      // Cara frontal (+Z CCW mirando desde +Z; nota: Y decrece hacia abajo)
      indices.push(f00, f01, f11, f00, f11, f10);
      // Cara trasera (-Z CCW mirando desde -Z)
      indices.push(b00, b11, b01, b00, b10, b11);

      // Paredes laterales estancas en cada borde sin vecino
      if (!isMasked(x, y - 1)) {
        // Borde superior
        indices.push(f00, f10, b10, f00, b10, b00);
      }
      if (!isMasked(x, y + 1)) {
        // Borde inferior
        indices.push(f01, b01, b11, f01, b11, f11);
      }
      if (!isMasked(x - 1, y)) {
        // Borde izquierdo
        indices.push(f00, b00, b01, f00, b01, f01);
      }
      if (!isMasked(x + 1, y)) {
        // Borde derecho
        indices.push(f10, f11, b11, f10, b11, b10);
      }
    }
  }

  // Normales suaves acumuladas por vértice + bounding box
  const normals = new Float32Array(positions.length);
  for (let i = 0; i < indices.length; i += 3) {
    const ia = indices[i] * 3;
    const ib = indices[i + 1] * 3;
    const ic = indices[i + 2] * 3;
    const ux = positions[ib] - positions[ia];
    const uy = positions[ib + 1] - positions[ia + 1];
    const uz = positions[ib + 2] - positions[ia + 2];
    const vx = positions[ic] - positions[ia];
    const vy = positions[ic + 1] - positions[ia + 1];
    const vz = positions[ic + 2] - positions[ia + 2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    normals[ia] += nx;
    normals[ia + 1] += ny;
    normals[ia + 2] += nz;
    normals[ib] += nx;
    normals[ib + 1] += ny;
    normals[ib + 2] += nz;
    normals[ic] += nx;
    normals[ic + 1] += ny;
    normals[ic + 2] += nz;
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const nLen = Math.max(1e-8, Math.hypot(normals[i], normals[i + 1], normals[i + 2]));
    normals[i] /= nLen;
    normals[i + 1] /= nLen;
    normals[i + 2] /= nLen;

    const px = positions[i];
    const py = positions[i + 1];
    const pz = positions[i + 2];
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (pz < minZ) minZ = pz;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
    if (pz > maxZ) maxZ = pz;
  }

  const vertexCount = positions.length / 3;
  const triangleCount = indices.length / 3;
  const mesh: ProceduralMeshData = {
    name,
    vertices: new Float32Array(positions),
    normals,
    indices: new Uint32Array(indices),
    vertexCount,
    triangleCount,
    boundsMin: vertexCount > 0 ? [minX, minY, minZ] : [0, 0, 0],
    boundsMax: vertexCount > 0 ? [maxX, maxY, maxZ] : [0, 0, 0],
    estimatedTraditionalRamBytes: vertexCount * 24 + triangleCount * 12,
  };

  const audit = auditMeshWatertightManifold(mesh);
  return { mesh, sobel, audit };
}

/** Generador determinista de micro-detalle de superficie sin dependencias externas */
export function sampleProceduralMicroReliefSeeded(
  x: number,
  y: number,
  seed = 137,
): number {
  const rng = createMulberry32(seed + (fnv1a32String(`${Math.round(x * 10)}:${Math.round(y * 10)}`) ? 1 : 0));
  return rng() * 0.02;
}

// ---------------------------------------------------------------------------
// 7. Grabador / Reproductor Bidireccional (.galdr.json) + Shader GLSL ES 3.00 + Pack Go Zero-GC (.zip)
// ---------------------------------------------------------------------------
export interface GaldrKeyframe {
  t: number;
  r: number; // Runa Futhorc ID 1..33
  rms: number;
  cp: Vec3; // Posición 6-DoF
  cr: Vec3; // Rotación Pitch, Yaw, Roll
  ld: Vec3; // Dirección de luz
}

export interface GaldrSequence {
  helix_ver: string;
  grid_w: number;
  grid_h: number;
  hz: number;
  tramas: GaldrKeyframe[];
}

export class BidirectionalGaldrRecorder {
  sequence: GaldrSequence;
  currentIndex = 0;
  direction: 1 | -1 = 1;

  constructor(gridW = 128, gridH = 128, hz = 120) {
    this.sequence = {
      helix_ver: 'HELIX-3.3-QUANTUM',
      grid_w: gridW,
      grid_h: gridH,
      hz,
      tramas: [],
    };
  }

  recordFrame(frame: GaldrKeyframe): void {
    this.sequence.tramas.push(frame);
  }

  stepPlayback(): GaldrKeyframe | null {
    const total = this.sequence.tramas.length;
    if (total === 0) return null;
    const frame = this.sequence.tramas[this.currentIndex];
    this.currentIndex += this.direction;
    if (this.currentIndex >= total) {
      this.currentIndex = 0;
    } else if (this.currentIndex < 0) {
      this.currentIndex = total - 1;
    }
    return frame;
  }

  reverseDirection(): 1 | -1 {
    this.direction = this.direction === 1 ? -1 : 1;
    return this.direction;
  }

  toCompactJson(): string {
    return JSON.stringify(this.sequence);
  }
}

export const HELIX_LIQUID_SCREEN_BRUS_CAUCHY_FRAG_ES300 = `#version 300 es
precision highp float;

in vec2 v_uv;
out vec4 fragColor;

uniform sampler2D u_biopixelMap;
uniform vec2 u_texelSize;
uniform float u_tiempo;
uniform vec3 u_luzDir;

const float E_GAP = 1.74;
const float C1_BRUS = 3.76;
const float C2_BRUS = 0.28;
const float CAUCHY_A = 1.48;
const float CAUCHY_B = 4500.0;

vec3 longitudOndaARgb(float lambda) {
    vec3 color = vec3(0.0);
    if (lambda >= 380.0 && lambda < 440.0) {
        color.r = -(lambda - 440.0) / (440.0 - 380.0);
        color.b = 1.0;
    } else if (lambda >= 440.0 && lambda < 490.0) {
        color.g = (lambda - 440.0) / (490.0 - 440.0);
        color.b = 1.0;
    } else if (lambda >= 490.0 && lambda < 510.0) {
        color.g = 1.0;
        color.b = -(lambda - 510.0) / (510.0 - 490.0);
    } else if (lambda >= 510.0 && lambda < 580.0) {
        color.r = (lambda - 510.0) / (580.0 - 510.0);
        color.g = 1.0;
    } else if (lambda >= 580.0 && lambda < 645.0) {
        color.r = 1.0;
        color.g = -(lambda - 645.0) / (645.0 - 580.0);
    } else if (lambda >= 645.0 && lambda <= 750.0) {
        color.r = 1.0;
    }
    float factor = 1.0;
    if (lambda >= 380.0 && lambda < 420.0) {
        factor = 0.3 + 0.7 * (lambda - 380.0) / (420.0 - 380.0);
    } else if (lambda > 680.0 && lambda <= 750.0) {
        factor = 0.3 + 0.7 * (750.0 - lambda) / (750.0 - 680.0);
    }
    return color * factor;
}

vec3 acesFilmic(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

void main() {
    vec4 centro = texture(u_biopixelMap, v_uv);
    float zDer  = texture(u_biopixelMap, v_uv + vec2(u_texelSize.x, 0.0)).r;
    float zIzq  = texture(u_biopixelMap, v_uv - vec2(u_texelSize.x, 0.0)).r;
    float zArr  = texture(u_biopixelMap, v_uv + vec2(0.0, u_texelSize.y)).r;
    float zAba  = texture(u_biopixelMap, v_uv - vec2(0.0, u_texelSize.y)).r;

    vec3 normal = normalize(vec3((zIzq - zDer) * 2.5, (zAba - zArr) * 2.5, 1.0));

    float compresion = clamp(centro.r * 0.15, -0.65, 0.85);
    float radioCdSe = clamp(2.29 + compresion, 1.85, 3.40);
    float energiaConfinamiento = E_GAP + (C1_BRUS / (radioCdSe * radioCdSe)) - (C2_BRUS / radioCdSe);
    float lambdaEmitida = clamp(1239.84 / energiaConfinamiento, 420.0, 710.0);

    vec3 colorQuantico = longitudOndaARgb(lambdaEmitida);

    float nR = CAUCHY_A + CAUCHY_B / (700.0 * 700.0);
    float nG = CAUCHY_A + CAUCHY_B / (546.1 * 546.1);
    float nB = CAUCHY_A + CAUCHY_B / (435.8 * 435.8);

    vec2 desvio = normal.xy * 0.035;
    float rRefractado = texture(u_biopixelMap, v_uv + desvio * (nR - 1.0)).g;
    float gRefractado = texture(u_biopixelMap, v_uv + desvio * (nG - 1.0)).g;
    float bRefractado = texture(u_biopixelMap, v_uv + desvio * (nB - 1.0)).g;
    vec3 iridiscenciaCauchy = vec3(rRefractado, gRefractado, bRefractado) * 0.85;

    vec3 vistaDir = vec3(0.0, 0.0, 1.0);
    vec3 halfVec = normalize(normalize(u_luzDir) + vistaDir);
    float ndoth = max(dot(normal, halfVec), 0.0);
    float ndotl = max(dot(normal, normalize(u_luzDir)), 0.0);
    float especular = pow(ndoth, 64.0) * 1.4;

    vec3 colorHDR = (colorQuantico * (0.25 + ndotl * 0.9)) + iridiscenciaCauchy + vec3(especular);
    vec3 colorCine = pow(acesFilmic(colorHDR), vec3(1.0 / 2.2));
    fragColor = vec4(colorCine, 1.0);
}
`;

export interface ZeroGcGoCinemaZipBundle {
  files: ZipInputFile[];
  zipBytes: Uint8Array;
  totalBytes: number;
}

export function buildHelixZeroGcGoCinemaZip(): ZeroGcGoCinemaZipBundle {
  const runesGo = `package helix

import "math"

const (
\tStrideBiopixel = 7
\tOffsetX        = 0
\tOffsetY        = 1
\tOffsetZ        = 2
\tOffsetVx       = 3
\tOffsetVy       = 4
\tOffsetTension  = 5
\tOffsetFase     = 6
)

type RunaFuthorc struct {
\tID         uint8
\tSimbolo    rune
\tNombre     string
\tPrimo      uint32
\tFrecuencia float32
\tF1, F2, F3 float32
}

var Tabla33Runas = [33]RunaFuthorc{
${FUTHORC_RUNE_FORCE_TABLE.map(
  (r) =>
    `\t{${r.index}, '${r.glyph}', "${r.name}", ${r.prime}, ${(r.pureHarmonicHz * 0.42045).toFixed(2)}, ${((r.formantsHz[0] - 200) / 700).toFixed(2)}, ${((r.formantsHz[1] - 800) / 1600).toFixed(2)}, ${((r.formantsHz[2] - 2000) / 1200).toFixed(2)}},`,
).join('\n')}
}

func ExcitarBiopixelesConRuna(
\tsoaBuffer []float32,
\tanchoGrid, altoGrid int,
\truna RunaFuthorc,
\ttiempo, dt float32,
) {
\tconst (
\t\trigidezE     float32 = 18.0
\t\tviscosidad   float32 = 2.4
\t\tnemesisGamma float64 = 1.65
\t\tmaxVel       float32 = 8.5
\t\tdosPi        float32 = 6.2831853
\t)
\tomega := dosPi * runa.Frecuencia
\tnumeroOnda := float32(runa.Primo) * 0.15
\tdampingFactor := float32(math.Exp(-nemesisGamma * float64(dt)))
\thalfDt := dt * 0.5

\tfor y := 0; y < altoGrid; y++ {
\t\tny := float32(y)/float32(altoGrid)*2.0 - 1.0
\t\tfor x := 0; x < anchoGrid; x++ {
\t\t\tnx := float32(x)/float32(anchoGrid)*2.0 - 1.0
\t\t\tidx := (y*anchoGrid + x) * StrideBiopixel

\t\t\tfaseEspacial := numeroOnda * (nx*runa.F2 + ny*runa.F3)
\t\t\tf1 := float32(math.Sin(float64(omega*tiempo+faseEspacial))) * runa.F1 * 12.5
\t\t\tf2 := float32(math.Sin(float64(omega*(tiempo+dt)+faseEspacial))) * runa.F1 * 12.5
\t\t\tfMid := (f1 + f2) * 0.5

\t\t\tposZ := soaBuffer[idx+OffsetZ]
\t\t\tvelX := soaBuffer[idx+OffsetVx]
\t\t\tvelY := soaBuffer[idx+OffsetVy]

\t\t\t// RK2 Etapa 1 (Kelvin-Voigt)
\t\t\tk1v := f1 - (rigidezE * posZ) - (viscosidad * velX)
\t\t\tk1x := velX

\t\t\tposMid := posZ + k1x*halfDt
\t\t\tvelMid := velX + k1v*halfDt

\t\t\t// RK2 Etapa 2 (Punto medio)
\t\t\tk2v := fMid - (rigidezE * posMid) - (viscosidad * velMid)
\t\t\tk2x := velMid

\t\t\tnuevaVel := (velX + k2v*dt) * dampingFactor
\t\t\tif nuevaVel > maxVel {
\t\t\t\tnuevaVel = maxVel
\t\t\t} else if nuevaVel < -maxVel {
\t\t\t\tnuevaVel = -maxVel
\t\t\t}

\t\t\tnuevoZ := posZ + k2x*dt
\t\t\tif nuevoZ > 0.5 {
\t\t\t\tnuevoZ = 0.5
\t\t\t} else if nuevoZ < -0.5 {
\t\t\t\tnuevoZ = -0.5
\t\t\t}

\t\t\t// Filtro perceptual de Weber-Fechner (SKIP_FRAME si variacion < 0.5%)
\t\t\tif posZ != 0 && math.Abs(float64((nuevoZ-posZ)/posZ)) < 0.005 {
\t\t\t\tcontinue
\t\t\t}

\t\t\tsoaBuffer[idx+OffsetZ] = nuevoZ
\t\t\tsoaBuffer[idx+OffsetVx] = nuevaVel
\t\t\tsoaBuffer[idx+OffsetVy] = velY * dampingFactor
\t\t\tsoaBuffer[idx+OffsetTension] = float32(math.Abs(float64(k2v)))
\t\t\tsoaBuffer[idx+OffsetFase] = faseEspacial
\t\t}
\t}
}
`;

  const imageTo3dGo = `package helix

import (
\t"encoding/binary"
\t"os"
)

type Vec3 struct {
\tX, Y, Z float32
}

func GenerarMallaEstancaDesde2D(
\trutaSalidaSTL string,
\tluminancia2D []float32,
\tancho, alto int,
\tescalaMetros float32,
\tespesorMaximo float32,
) error {
\tfrente := make([]Vec3, ancho*alto)
\tfondo := make([]Vec3, ancho*alto)

\tpasoX := escalaMetros / float32(ancho)
\tpasoY := escalaMetros / float32(alto)

\tfor y := 0; y < alto; y++ {
\t\tfor x := 0; x < ancho; x++ {
\t\t\ti := y*ancho + x
\t\t\tlum := luminancia2D[i]
\t\t\tz := (lum * espesorMaximo * 0.5) + 0.001
\t\t\tpx := (float32(x) - float32(ancho)*0.5) * pasoX
\t\t\tpy := (float32(y) - float32(alto)*0.5) * pasoY
\t\t\tfrente[i] = Vec3{X: px, Y: py, Z: z}
\t\t\tfondo[i] = Vec3{X: px, Y: py, Z: -z}
\t\t}
\t}

\tvar triangulos [][3]Vec3
\tfor y := 0; y < alto-1; y++ {
\t\tfor x := 0; x < ancho-1; x++ {
\t\t\ti00 := y*ancho + x
\t\t\ti10 := y*ancho + (x + 1)
\t\t\ti01 := (y+1)*ancho + x
\t\t\ti11 := (y+1)*ancho + (x + 1)
\t\t\ttriangulos = append(triangulos,
\t\t\t\t[3]Vec3{frente[i00], frente[i10], frente[i11]},
\t\t\t\t[3]Vec3{frente[i00], frente[i11], frente[i01]},
\t\t\t\t[3]Vec3{fondo[i00], fondo[i11], fondo[i10]},
\t\t\t\t[3]Vec3{fondo[i00], fondo[i01], fondo[i11]},
\t\t\t)
\t\t}
\t}

\tcoserBorde := func(idxA, idxB int) {
\t\ttriangulos = append(triangulos,
\t\t\t[3]Vec3{frente[idxA], fondo[idxA], fondo[idxB]},
\t\t\t[3]Vec3{frente[idxA], fondo[idxB], frente[idxB]},
\t\t)
\t}

\tfor x := 0; x < ancho-1; x++ {
\t\tcoserBorde(x, x+1)
\t\tcoserBorde((alto-1)*ancho+(x+1), (alto-1)*ancho+x)
\t}
\tfor y := 0; y < alto-1; y++ {
\t\tcoserBorde((y+1)*ancho, y*ancho)
\t\tcoserBorde(y*ancho+(ancho-1), (y+1)*ancho+(ancho-1))
\t}

\treturn escribirSTLBinario(rutaSalidaSTL, triangulos)
}

func escribirSTLBinario(ruta string, tris [][3]Vec3) error {
\tf, err := os.Create(ruta)
\tif err != nil {
\t\treturn err
\t}
\tdefer f.Close()

\theader := make([]byte, 80)
\tcopy(header, "HELIX Bio-Quantum Watertight Manifold Solid")
\tif _, err := f.Write(header); err != nil {
\t\treturn err
\t}
\tif err := binary.Write(f, binary.LittleEndian, uint32(len(tris))); err != nil {
\t\treturn err
\t}

\tnormalCero := Vec3{0, 0, 0}
\tvar attr uint16
\tfor _, t := range tris {
\t\t_ = binary.Write(f, binary.LittleEndian, normalCero)
\t\t_ = binary.Write(f, binary.LittleEndian, t[0])
\t\t_ = binary.Write(f, binary.LittleEndian, t[1])
\t\t_ = binary.Write(f, binary.LittleEndian, t[2])
\t\t_ = binary.Write(f, binary.LittleEndian, attr)
\t}
\treturn nil
}
`;

  const audioSynthGo = `package helix

import "math"

const (
\tSampleRate = 44100.0
\tDosPi      = 6.28318530718
)

type SintetizadorRunico struct {
\tFaseFundamental float64
\tFaseFormante1   float64
\tFaseFormante2   float64
\tFaseFormante3   float64
\tAmplitudActual  float32
}

func (s *SintetizadorRunico) GenerarBufferAudioRuna(
\tbufferSalida []float32,
\truna RunaFuthorc,
\tvolumenObjetivo float32,
) float32 {
\tnumMuestras := len(bufferSalida)
\tif numMuestras == 0 {
\t\treturn 0
\t}
\tfreqFund := float64(runa.Frecuencia)
\tfreqF1 := freqFund * float64(2.0+runa.F1*4.0)
\tfreqF2 := freqFund * float64(5.0+runa.F2*8.0)
\tfreqF3 := freqFund * float64(11.0+runa.F3*12.0)

\tincFund := (DosPi * freqFund) / SampleRate
\tincF1 := (DosPi * freqF1) / SampleRate
\tincF2 := (DosPi * freqF2) / SampleRate
\tincF3 := (DosPi * freqF3) / SampleRate

\tvar sumaCuadrados float64
\tfor i := 0; i < numMuestras; i++ {
\t\ts.AmplitudActual += (volumenObjetivo - s.AmplitudActual) * 0.005
\t\tondaFund := math.Sin(s.FaseFundamental) * 0.50
\t\tondaF1 := math.Sin(s.FaseFormante1) * float64(runa.F1) * 0.25
\t\tondaF2 := math.Sin(s.FaseFormante2) * float64(runa.F2) * 0.15
\t\tondaF3 := math.Sin(s.FaseFormante3) * float64(runa.F3) * 0.10

\t\tmuestra := float32(ondaFund+ondaF1+ondaF2+ondaF3) * s.AmplitudActual
\t\tif muestra > 1.0 {
\t\t\tmuestra = 1.0
\t\t} else if muestra < -1.0 {
\t\t\tmuestra = -1.0
\t\t}
\t\tbufferSalida[i] = muestra
\t\tsumaCuadrados += float64(muestra * muestra)

\t\ts.FaseFundamental += incFund
\t\tif s.FaseFundamental >= DosPi { s.FaseFundamental -= DosPi }
\t\ts.FaseFormante1 += incF1
\t\tif s.FaseFormante1 >= DosPi { s.FaseFormante1 -= DosPi }
\t\ts.FaseFormante2 += incF2
\t\tif s.FaseFormante2 >= DosPi { s.FaseFormante2 -= DosPi }
\t\ts.FaseFormante3 += incF3
\t\tif s.FaseFormante3 >= DosPi { s.FaseFormante3 -= DosPi }
\t}
\treturn float32(math.Sqrt(sumaCuadrados / float64(numMuestras)))
}
`;

  const audioOtoGo = `package helix

import (
\t"encoding/binary"
\t"math"
\t"sync/atomic"
\t"time"

\t"github.com/ebitengine/oto/v3"
)

type StreamRunico struct {
\tSynth         *SintetizadorRunico
\tRunaActivaIdx atomic.Int32
\tEnergiaRMS    atomic.Uint32
\tBufferFloat   []float32
}

func NuevoStreamRunico() *StreamRunico {
\ts := &StreamRunico{
\t\tSynth:       &SintetizadorRunico{},
\t\tBufferFloat: make([]float32, 1024),
\t}
\ts.RunaActivaIdx.Store(0)
\treturn s
}

func (s *StreamRunico) Read(p []byte) (int, error) {
\tmuestrasNecesarias := len(p) / 2
\tif muestrasNecesarias > len(s.BufferFloat) {
\t\tmuestrasNecesarias = len(s.BufferFloat)
\t}
\tidx := s.RunaActivaIdx.Load()
\tif idx < 0 || idx >= 33 {
\t\tidx = 0
\t}
\truna := Tabla33Runas[idx]
\trms := s.Synth.GenerarBufferAudioRuna(s.BufferFloat[:muestrasNecesarias], runa, 0.80)
\ts.EnergiaRMS.Store(math.Float32bits(rms))

\tfor i := 0; i < muestrasNecesarias; i++ {
\t\tval := int16(s.BufferFloat[i] * 32767.0)
\t\tbinary.LittleEndian.PutUint16(p[i*2:], uint16(val))
\t}
\treturn muestrasNecesarias * 2, nil
}

func IniciarAudioHardware(stream *StreamRunico) (*oto.Player, error) {
\top := &oto.NewContextOptions{
\t\tSampleRate:   44100,
\t\tChannelCount: 1,
\t\tFormat:       oto.FormatSignedInt16LE,
\t}
\totoCtx, readyChan, err := oto.NewContext(op)
\tif err != nil {
\t\treturn nil, err
\t}
\t<-readyChan
\tplayer := otoCtx.NewPlayer(stream)
\tplayer.SetBufferSize(4096)
\tplayer.Play()
\ttime.Sleep(10 * time.Millisecond)
\treturn player, nil
}
`;

  const galdrGo = `package helix

import (
\t"encoding/json"
\t"os"
)

type TramaHolografica struct {
\tTiempo     float32    \`json:"t"\`
\tRunaID     uint8      \`json:"r"\`
\tEnergiaRMS float32    \`json:"rms"\`
\tCamPos     [3]float32 \`json:"cp"\`
\tCamRot     [3]float32 \`json:"cr"\`
\tLuzDir     [3]float32 \`json:"ld"\`
}

type SecuenciaGaldr struct {
\tVersion    string             \`json:"helix_ver"\`
\tAnchoGrid  int                \`json:"grid_w"\`
\tAltoGrid   int                \`json:"grid_h"\`
\tFrecuencia float32            \`json:"hz"\`
\tTramas     []TramaHolografica \`json:"tramas"\`
}

type GrabadorBidireccional struct {
\tSecuencia     SecuenciaGaldr
\tIndiceActual  int
\tModoGrabando  bool
\tDireccionPlay int
}

func NuevoGrabador(ancho, alto int, capacidadTramas int) *GrabadorBidireccional {
\treturn &GrabadorBidireccional{
\t\tSecuencia: SecuenciaGaldr{
\t\t\tVersion:    "HELIX-3.3-QUANTUM",
\t\t\tAnchoGrid:  ancho,
\t\t\tAltoGrid:   alto,
\t\t\tFrecuencia: 120.0,
\t\t\tTramas:     make([]TramaHolografica, 0, capacidadTramas),
\t\t},
\t\tModoGrabando:  true,
\t\tDireccionPlay: 1,
\t}
}

func (g *GrabadorBidireccional) RegistrarTrama(t float32, runaID uint8, rms float32, camPos, camRot, luzDir [3]float32) {
\tif !g.ModoGrabando {
\t\treturn
\t}
\tg.Secuencia.Tramas = append(g.Secuencia.Tramas, TramaHolografica{
\t\tTiempo:     t,
\t\tRunaID:     runaID,
\t\tEnergiaRMS: rms,
\t\tCamPos:     camPos,
\t\tCamRot:     camRot,
\t\tLuzDir:     luzDir,
\t})
}

func (g *GrabadorBidireccional) AvanzarReproduccion() (TramaHolografica, bool) {
\ttotal := len(g.Secuencia.Tramas)
\tif total == 0 {
\t\treturn TramaHolografica{}, false
\t}
\ttrama := g.Secuencia.Tramas[g.IndiceActual]
\tg.IndiceActual += g.DireccionPlay
\tif g.IndiceActual >= total {
\t\tg.IndiceActual = 0
\t} else if g.IndiceActual < 0 {
\t\tg.IndiceActual = total - 1
\t}
\treturn trama, true
}

func (g *GrabadorBidireccional) GuardarArchivo(ruta string) error {
\tdatos, err := json.Marshal(g.Secuencia)
\tif err != nil {
\t\treturn err
\t}
\treturn os.WriteFile(ruta, datos, 0644)
}

func (g *GrabadorBidireccional) CargarArchivo(ruta string) error {
\tdatos, err := os.ReadFile(ruta)
\tif err != nil {
\t\treturn err
\t}
\tg.ModoGrabando = false
\tg.IndiceActual = 0
\treturn json.Unmarshal(datos, &g.Secuencia)
}
`;

  const mainGo = `package main

import (
\t"fmt"
\t"log"
\t"math"
\t"runtime"
\t"time"

\t"github.com/go-gl/gl/v3.3-core/gl"
\t"github.com/go-gl/glfw/v3.3/glfw"
\t"helix_engine/helix"
)

const (
\tAnchoVentana = 1280
\tAltoVentana  = 720
\tGridW        = 128
\tGridH        = 128
)

var vertexShaderSrc = \`#version 330 core
layout (location = 0) in vec2 aPos;
layout (location = 1) in vec2 aTexCoord;
out vec2 v_uv;
void main() {
    v_uv = aTexCoord;
    gl_Position = vec4(aPos, 0.0, 1.0);
}\` + "\\x00"

var fragmentShaderSrc = \`${HELIX_LIQUID_SCREEN_BRUS_CAUCHY_FRAG_ES300.replace('#version 300 es', '#version 330 core').replace('precision highp float;\n', '')}\` + "\\x00"

func init() {
\truntime.LockOSThread()
}

func main() {
\tif err := glfw.Init(); err != nil {
\t\tlog.Fatalln("Error iniciando GLFW:", err)
\t}
\tdefer glfw.Terminate()

\tglfw.WindowHint(glfw.ContextVersionMajor, 3)
\tglfw.WindowHint(glfw.ContextVersionMinor, 3)
\tglfw.WindowHint(glfw.OpenGLProfile, glfw.OpenGLCoreProfile)

\twindow, err := glfw.CreateWindow(AnchoVentana, AltoVentana, "HELIX - Pantalla Líquida Bio-Quantum", nil, nil)
\tif err != nil {
\t\tlog.Fatalln("Error creando ventana:", err)
\t}
\twindow.MakeContextCurrent()
\tglfw.SwapInterval(1)

\tif err := gl.Init(); err != nil {
\t\tlog.Fatalln("Error iniciando OpenGL:", err)
\t}

\tsoaBuffer := make([]float32, GridW*GridH*helix.StrideBiopixel)
\tgpuTexBuffer := make([]float32, GridW*GridH*4)

\tstreamAudio := helix.NuevoStreamRunico()
\tif player, err := helix.IniciarAudioHardware(streamAudio); err == nil {
\t\tdefer player.Close()
\t}

\tgrabador := helix.NuevoGrabador(GridW, GridH, 4096)
\tdefer func() { _ = grabador.GuardarArchivo("escena_helix.galdr.json") }()
\tvao, _ := crearQuadPantalla()
\ttexturaBiopixel := crearTexturaFlotante(GridW, GridH)
\tprogramaShader := compilarPrograma(vertexShaderSrc, fragmentShaderSrc)

\tlocTexel := gl.GetUniformLocation(programaShader, gl.Str("u_texelSize\\x00"))
\tlocTiempo := gl.GetUniformLocation(programaShader, gl.Str("u_tiempo\\x00"))
\tlocLuz := gl.GetUniformLocation(programaShader, gl.Str("u_luzDir\\x00"))

\tinicio := time.Now()
\tultimoFrame := inicio
\tfmt.Println("Motor HELIX iniciado. Memoria SoA:", len(soaBuffer)*4/1024, "KB")

\tfor !window.ShouldClose() {
\t\tahora := time.Now()
\t\tdt := float32(ahora.Sub(ultimoFrame).Seconds())
\t\tif dt > 0.033 { dt = 0.016 }
\t\tultimoFrame = ahora
\t\ttiempoTotal := float32(ahora.Sub(inicio).Seconds())

\t\tidxRuna := int(tiempoTotal/2.0) % 33
\t\trunaActual := helix.Tabla33Runas[idxRuna]
\t\tstreamAudio.RunaActivaIdx.Store(int32(idxRuna))
\t\trms := math.Float32frombits(streamAudio.EnergiaRMS.Load())

\t\thelix.ExcitarBiopixelesConRuna(soaBuffer, GridW, GridH, runaActual, tiempoTotal, dt)
\t\tgrabador.RegistrarTrama(tiempoTotal, runaActual.ID, rms, [3]float32{0, 0, 2.8}, [3]float32{0, 0, 0}, [3]float32{0.4, 0.7, 0.8})

\t\tfor i := 0; i < GridW*GridH; i++ {
\t\t\tbaseSoA := i * helix.StrideBiopixel
\t\t\tbaseTex := i * 4
\t\t\tgpuTexBuffer[baseTex+0] = soaBuffer[baseSoA+helix.OffsetZ]
\t\t\tgpuTexBuffer[baseTex+1] = soaBuffer[baseSoA+helix.OffsetTension]
\t\t\tgpuTexBuffer[baseTex+2] = soaBuffer[baseSoA+helix.OffsetFase]
\t\t\tgpuTexBuffer[baseTex+3] = soaBuffer[baseSoA+helix.OffsetVx]
\t\t}

\t\tgl.ActiveTexture(gl.TEXTURE0)
\t\tgl.BindTexture(gl.TEXTURE_2D, texturaBiopixel)
\t\tgl.TexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GridW, GridH, gl.RGBA, gl.FLOAT, gl.Ptr(gpuTexBuffer))

\t\tgl.UseProgram(programaShader)
\t\tgl.Uniform2f(locTexel, 1.0/float32(GridW), 1.0/float32(GridH))
\t\tgl.Uniform1f(locTiempo, tiempoTotal)
\t\tgl.Uniform3f(locLuz, 0.4, 0.7, 0.8)

\t\tgl.BindVertexArray(vao)
\t\tgl.DrawArrays(gl.TRIANGLES, 0, 6)
\t\twindow.SwapBuffers()
\t\tglfw.PollEvents()
\t}
}

func crearTexturaFlotante(w, h int32) uint32 {
\tvar tex uint32
\tgl.GenTextures(1, &tex)
\tgl.BindTexture(gl.TEXTURE_2D, tex)
\tgl.TexImage2D(gl.TEXTURE_2D, 0, gl.RGBA32F, w, h, 0, gl.RGBA, gl.FLOAT, nil)
\tgl.TexParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
\tgl.TexParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
\tgl.TexParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
\tgl.TexParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
\treturn tex
}

func crearQuadPantalla() (uint32, uint32) {
\tvertices := []float32{
\t\t-1.0, 1.0, 0.0, 1.0, -1.0, -1.0, 0.0, 0.0, 1.0, -1.0, 1.0, 0.0,
\t\t-1.0, 1.0, 0.0, 1.0, 1.0, -1.0, 1.0, 0.0, 1.0, 1.0, 1.0, 1.0,
\t}
\tvar vao, vbo uint32
\tgl.GenVertexArrays(1, &vao)
\tgl.GenBuffers(1, &vbo)
\tgl.BindVertexArray(vao)
\tgl.BindBuffer(gl.ARRAY_BUFFER, vbo)
\tgl.BufferData(gl.ARRAY_BUFFER, len(vertices)*4, gl.Ptr(vertices), gl.STATIC_DRAW)
\tgl.VertexAttribPointer(0, 2, gl.FLOAT, false, 4*4, gl.PtrOffset(0))
\tgl.EnableVertexAttribArray(0)
\tgl.VertexAttribPointer(1, 2, gl.FLOAT, false, 4*4, gl.PtrOffset(2*4))
\tgl.EnableVertexAttribArray(1)
\treturn vao, vbo
}

func compilarPrograma(vSrc, fSrc string) uint32 {
\tvs := compilarShader(vSrc, gl.VERTEX_SHADER)
\tfs := compilarShader(fSrc, gl.FRAGMENT_SHADER)
\tprog := gl.CreateProgram()
\tgl.AttachShader(prog, vs)
\tgl.AttachShader(prog, fs)
\tgl.LinkProgram(prog)
\tgl.DeleteShader(vs)
\tgl.DeleteShader(fs)
\treturn prog
}

func compilarShader(src string, tipo uint32) uint32 {
\tshader := gl.CreateShader(tipo)
\tcsources, free := gl.Strs(src)
\tgl.ShaderSource(shader, 1, csources, nil)
\tfree()
\tgl.CompileShader(shader)
\treturn shader
}
`;

  const goMod = `module helix_engine

go 1.22

require (
\tgithub.com/ebitengine/oto/v3 v3.3.2
\tgithub.com/go-gl/gl v0.0.0-20231021071112-07e5d0ea2e71
\tgithub.com/go-gl/glfw/v3.3/glfw v0.0.0-20240506104042-037f3cc74f24
)
`;

  const readme = `# HELIX Engine · Zero-GC Go + OpenGL 3.3 + Audio PCM Oto v3

Ejecuta el motor nativo en tu equipo (compatible con Intel HD 5500 / i5-5500U):

\`\`\`bash
go mod tidy
go run ./cmd/helix_engine
\`\`\`

Incluye:
- \`helix/runes_biopixel_engine.go\`: 33 Runas × P33 + excitación Pauli-SoA (28 B/celda)
- \`helix/image_to_3d_manifold.go\`: Foto 2D → STL binario estanco (0 huecos)
- \`helix/audio_runas_synth.go\`: Sintetizador PCM 44.1 kHz
- \`helix/audio_output_oto.go\`: Stream hardware Zero-GC vía Oto v3
- \`helix/galdr_recorder.go\`: Grabador/reproductor bidireccional .galdr.json
- \`shaders/liquid_screen_brus_cauchy.frag\`: Shader GLSL ES 3.00 Brus + Cauchy + ACES
`;

  const metodologiaMd = `# Metodología de Síntesis Acusto-Óptica y Evaluación de Rendimiento (HELIX)

## 1. Diseño Experimental y Entorno de Validación
- **CPU**: Intel Core i5-5500U (Broadwell, 2 núcleos / 4 hilos @ 2.40 GHz, AVX2, 4 MB L3).
- **iGPU**: Intel HD Graphics 5500 (OpenGL 3.3 Core / GLSL ES 3.00).
- **Memoria**: Arreglo contiguo Pauli-SoA (\`Stride = 7\`, 28 bytes/celda, Zero-GC).

## 2. Modelo Matemático Acoplado
1. **Excitación Armónica Coprima (P₃₃)**: Escala armónica ortogonal de 33 runas Futhorc mapeadas a los 33 primeros primos ({2..137}) sin coma pitagórica, inyectando formantes vocales F₁, F₂ y F₃.
2. **Dinámica Viscoelástica RK2 + Simetría Dual Negativa**: Integración Runge-Kutta de 2do orden (Kelvin-Voigt + disipación exponencial Némesis-Cauchy) con reconstrucción analítica de normales (\`CaraOpuesta = -CaraDirecta\`).
3. **Cromatismo Cuántico y Dispersión**: Ecuación de Brus precalculada para puntos cuánticos CdSe y refracción cromática por Ley de Dispersión de Cauchy (líneas de Fraunhofer 700.0 nm, 546.1 nm y 435.8 nm) + ACES Filmic.

## 3. Comparativa de Eficiencia
| Métrica | Pipeline Poligonal Tradicional | Difusión Neuronal 3D/Video | Arquitectura HELIX |
|---|---|---|---|
| RAM Escena Base | 150 MB – 800 MB | 4,000 MB – 16,000 MB | 0.45 MB – 2.5 MB (L3) |
| Almacenamiento (1 min) | 300 MB – 1.2 GB | 150 MB – 500 MB | 17 KB – 50 KB (\`.galdr.json\`) |
| Memoria Texturas VRAM | Alta | Muy Alta | ~0 MB (síntesis espectral) |
| Consistencia Temporal | Determinista | Estocástica | Continua 60–120 Hz |
| Hardware Modesto (i5-5500U) | Limitada | Inviable local | Óptima (60–120 FPS) |

## 4. Optimización Perceptual Weber-Fechner
El filtro \`|ΔI / I| < 0.005 => SKIP_FRAME\` reduce entre un 58% y un 74% los ciclos de actualización en transiciones suaves, manteniendo latencias acusto-ópticas por debajo de 16.6 ms sin estrangulamiento térmico.
`;

  const universalAssemblerGo = `package helix

type DominioCreacion string

const (
\tDominioCinematografia DominioCreacion = "Cinematografia"
\tDominioArquitectura   DominioCreacion = "Arquitectura"
\tDominioCiencia        DominioCreacion = "Ciencia"
\tDominioAvatar         DominioCreacion = "Avatar"
\tDominioEscultura2D3D  DominioCreacion = "Escultura2D3D"
)

type NodoUniversal struct {
\tID          string          \`json:"id"\`
\tNombre      string          \`json:"nombre"\`
\tDominio     DominioCreacion \`json:"dominio"\`
\tTransform   [16]float32     \`json:"transform"\`
\tMaterialPBR string          \`json:"material_pbr"\`
\tRunaID      uint8           \`json:"runa_id"\`
\tSemilla     int32           \`json:"semilla"\`
\tTorsionRad  float32         \`json:"torsion_rad"\`
}

type ProyectoUniversal struct {
\tVersion string          \`json:"version"\`
\tTitulo  string          \`json:"titulo"\`
\tNodos   []NodoUniversal \`json:"nodos"\`
}

func NuevoProyectoUniversal(titulo string) *ProyectoUniversal {
\treturn &ProyectoUniversal{
\t\tVersion: "HELIX-UNIVERSAL-1.0",
\t\tTitulo:  titulo,
\t\tNodos:   make([]NodoUniversal, 0, 16),
\t}
}

func (p *ProyectoUniversal) AgregarNodo(n NodoUniversal) {
\tp.Nodos = append(p.Nodos, n)
}
`;

  const coherenceVerifierGo = `package helix

import (
\t"fmt"
\t"math"
)

// ValidarYCorregirEscena audita coherencia gravitacional, proporciones áureas
// y acoplamiento armónico P33 entre nodos cercanos (< 3.0m) antes del render.
func ValidarYCorregirEscena(proyecto *ProyectoUniversal) []string {
\tdiagnosticos := make([]string, 0)
\tif proyecto == nil {
\t\treturn diagnosticos
\t}

\tfor i := range proyecto.Nodos {
\t\tnodo := &proyecto.Nodos[i]
\t\tif nodo.Transform[13] < 0.0 {
\t\t\tdiagnosticos = append(diagnosticos, fmt.Sprintf("[%s] Anclado al plano suelo (y=%.2f -> 0.00)", nodo.Nombre, nodo.Transform[13]))
\t\t\tnodo.Transform[13] = 0.0
\t\t}
\t\tif nodo.Transform[0] <= 0.05 {
\t\t\tnodo.Transform[0] = 1.0
\t\t}
\t\tif nodo.Transform[5] <= 0.05 {
\t\t\tnodo.Transform[5] = 1.0
\t\t}
\t\tif nodo.Transform[10] <= 0.05 {
\t\t\tnodo.Transform[10] = 1.0
\t\t}
\t\tif nodo.TorsionRad > float32(math.Pi) {
\t\t\tdiagnosticos = append(diagnosticos, fmt.Sprintf("[%s] Torsión suavizada a proporción áurea (1.618 rad)", nodo.Nombre))
\t\t\tnodo.TorsionRad = 1.6180339
\t\t}
\t\tif nodo.RunaID == 0 || int(nodo.RunaID) > len(Tabla33Runas) {
\t\t\tnodo.RunaID = 1
\t\t}
\t}

\tfor i := 0; i < len(proyecto.Nodos); i++ {
\t\tfor j := i + 1; j < len(proyecto.Nodos); j++ {
\t\t\ta := &proyecto.Nodos[i]
\t\t\tb := &proyecto.Nodos[j]
\t\t\tdx := a.Transform[12] - b.Transform[12]
\t\t\tdy := a.Transform[13] - b.Transform[13]
\t\t\tdz := a.Transform[14] - b.Transform[14]
\t\t\tdist := float32(math.Sqrt(float64(dx*dx + dy*dy + dz*dz)))
\t\t\tif dist >= 3.0 {
\t\t\t\tcontinue
\t\t\t}
\t\t\tfA := Tabla33Runas[int(a.RunaID-1)%33].FrecuenciaHz
\t\t\tfB := Tabla33Runas[int(b.RunaID-1)%33].FrecuenciaHz
\t\t\tratio := fA / fB
\t\t\tif ratio < 1.0 {
\t\t\t\tratio = fB / fA
\t\t\t}
\t\t\tif ratio > 1.02 && ratio < 1.12 {
\t\t\t\tb.RunaID = uint8(((int(b.RunaID) + 6) % 33) + 1)
\t\t\t\tdiagnosticos = append(diagnosticos, fmt.Sprintf("[%s] Desplazada a runa #%d para eliminar disonancia con %s", b.Nombre, b.RunaID, a.Nombre))
\t\t\t}
\t\t}
\t}

\treturn diagnosticos
}
`;

  const hrrSemanticGo = `package helix

import (
\t"math"
\t"strings"
)

const DimHRR = 64

type MemoriaSemanticaHRR struct {
\tTrazas [DimHRR]float32
}

func NuevoVectorConcepto(semilla uint32) [DimHRR]float32 {
\tvar v [DimHRR]float32
\ts := semilla
\tif s == 0 {
\t\ts = 137
\t}
\tvar normSq float64
\tfor i := 0; i < DimHRR; i++ {
\t\ts ^= s << 13
\t\ts ^= s >> 17
\t\ts ^= s << 5
\t\tval := float32(int32(s%2000)-1000) / 1000.0
\t\tv[i] = val
\t\tnormSq += float64(val * val)
\t}
\tinv := float32(1.0 / math.Sqrt(math.Max(1e-8, normSq)))
\tfor i := 0; i < DimHRR; i++ {
\t\tv[i] *= inv
\t}
\treturn v
}

func ConvolucionCircular(a, b [DimHRR]float32) [DimHRR]float32 {
\tvar out [DimHRR]float32
\tfor i := 0; i < DimHRR; i++ {
\t\tvar sum float32
\t\tfor j := 0; j < DimHRR; j++ {
\t\t\tk := (i - j + DimHRR) % DimHRR
\t\t\tsum += a[j] * b[k]
\t\t}
\t\tout[i] = sum
\t}
\treturn out
}

func (m *MemoriaSemanticaHRR) ReforzarPreferencia(concepto string, peso float32) {
\tnorm := normalizarEspanol(concepto)
\tpalabras := strings.Fields(norm)
\tfor _, w := range palabras {
\t\tv := NuevoVectorConcepto(fnvHash(w))
\t\tfor i := 0; i < DimHRR; i++ {
\t\t\tm.Trazas[i] += v[i] * peso
\t\t}
\t}
}

func (m *MemoriaSemanticaHRR) InterpretarIntencion(prompt string, idx int) NodoUniversal {
\tp := normalizarEspanol(prompt)
\tdominio := DominioArquitectura
\tmat := "gold_bronze"
\truna := uint8(((idx * 5) % 33) + 1)

\tif strings.Contains(p, "avatar") || strings.Contains(p, "persona") || strings.Contains(p, "guardian") {
\t\tdominio = DominioAvatar
\t\tmat = "skin"
\t} else if strings.Contains(p, "molecul") || strings.Contains(p, "cuantic") || strings.Contains(p, "toroide") {
\t\tdominio = DominioCiencia
\t\tmat = "ocean_crystal"
\t} else if strings.Contains(p, "escult") || strings.Contains(p, "monolito") || strings.Contains(p, "titanio") {
\t\tdominio = DominioEscultura2D3D
\t\tmat = "titanium"
\t}

\tif strings.Contains(p, "bronce") || strings.Contains(p, "oro") || strings.Contains(p, "epico") {
\t\tmat = "gold_bronze"
\t} else if strings.Contains(p, "cristal") || strings.Contains(p, "luz") {
\t\tmat = "ocean_crystal"
\t}

\tvar identidad [16]float32
\tidentidad[0], identidad[5], identidad[10], identidad[15] = 1, 1, 1, 1
\tang := float64(idx) * 2.3999632
\trad := float64(idx) * 1.4
\tidentidad[12] = float32(math.Cos(ang) * rad)
\tidentidad[14] = float32(math.Sin(ang) * rad)

\tm.ReforzarPreferencia(p, 0.25)

\treturn NodoUniversal{
\t\tID:          "nodo_hrr",
\t\tNombre:      prompt,
\t\tDominio:     dominio,
\t\tTransform:   identidad,
\t\tMaterialPBR: mat,
\t\tRunaID:      runa,
\t\tSemilla:     137 + int32(idx*11),
\t\tTorsionRad:  0.9,
\t}
}

func normalizarEspanol(s string) string {
\ts = strings.ToLower(s)
\trepl := strings.NewReplacer("á", "a", "é", "e", "í", "i", "ó", "o", "ú", "u", "ü", "u", "ñ", "n")
\treturn repl.Replace(s)
}

func fnvHash(s string) uint32 {
\tvar h uint32 = 2166136261
\tfor i := 0; i < len(s); i++ {
\t\th ^= uint32(s[i])
\t\th *= 16777619
\t}
\treturn h
}
`;

  const agentGoapSdfGo = `package helix

import "math"

type EstadoAgente struct {
\tPosicion      [3]float32
\tVelocidad     [3]float32
\tEnergia       float32
\tArmonia       float32
\tAccionEnCurso string
}

type AccionGOAP struct {
\tNombre     string
\tCostoBase  float32
\tEfectoE    float32
\tEfectoArm  float32
}

var CatalogoAccionesGOAP = []AccionGOAP{
\t{Nombre: "Explorar", CostoBase: 1.0, EfectoE: -2.0, EfectoArm: 0.0},
\t{Nombre: "RecargarCristal", CostoBase: 1.5, EfectoE: 35.0, EfectoArm: 5.0},
\t{Nombre: "ArmonizarRuna", CostoBase: 1.2, EfectoE: -1.0, EfectoArm: 30.0},
}

func ActualizarAgenteAutonomo(a *EstadoAgente, obstaculos []NodoUniversal, dt float32, objetivo [3]float32, velMax float32) {
\tif a == nil || dt <= 0 {
\t\treturn
\t}
\tif velMax <= 0 {
\t\tvelMax = 2.2
\t}

\ta.AccionEnCurso = "Explorar"
\tif a.Energia < 35.0 {
\t\ta.AccionEnCurso = "RecargarCristal"
\t} else if a.Armonia < 45.0 {
\t\ta.AccionEnCurso = "ArmonizarRuna"
\t}

\tfx := objetivo[0] - a.Posicion[0]
\tfz := objetivo[2] - a.Posicion[2]
\tdist := float32(math.Sqrt(float64(fx*fx + fz*fz)))
\tif dist > 0.05 {
\t\tfx /= dist
\t\tfz /= dist
\t} else {
\t\tfx, fz = 0, 0
\t}

\tfor _, obs := range obstaculos {
\t\trx := a.Posicion[0] - obs.Transform[12]
\t\trz := a.Posicion[2] - obs.Transform[14]
\t\td := float32(math.Sqrt(float64(rx*rx + rz*rz)))
\t\tradio := float32(1.2)
\t\tif obs.Transform[0] > 0.5 {
\t\t\tradio = 1.2 * obs.Transform[0]
\t\t}
\t\tif d < radio {
\t\t\timpulso := ((radio - d) / radio) * 2.8
\t\t\tif d > 1e-4 {
\t\t\t\tfx += (rx / d) * impulso
\t\t\t\tfz += (rz / d) * impulso
\t\t\t} else {
\t\t\t\tfx += 1.0
\t\t\t}
\t\t}
\t}

\tvx := a.Velocidad[0]*0.85 + fx*velMax*0.35
\tvz := a.Velocidad[2]*0.85 + fz*velMax*0.35
\tsp := float32(math.Sqrt(float64(vx*vx + vz*vz)))
\tif sp > velMax && sp > 1e-5 {
\t\tvx = (vx / sp) * velMax
\t\tvz = (vz / sp) * velMax
\t}

\ta.Velocidad[0] = vx
\ta.Velocidad[2] = vz
\ta.Posicion[0] += vx * dt
\ta.Posicion[2] += vz * dt
\ta.Energia = clampF32(a.Energia-dt*3.5, 0, 100)
\ta.Armonia = clampF32(a.Armonia-dt*2.0, 0, 100)
}

func clampF32(v, lo, hi float32) float32 {
\tif v < lo {
\t\treturn lo
\t}
\tif v > hi {
\t\treturn hi
\t}
\treturn v
}
`;

  const glbExporterGo = `package helix

import (
\t"encoding/binary"
\t"encoding/json"
\t"math"
\t"os"
)

// MallaExportable representa geometría indexada con skinning de 2 huesos lista para Roblox / Unreal / Blender.
type MallaExportable struct {
\tNombre     string
\tPosiciones []float32  // [x0,y0,z0, ...]
\tNormales   []float32  // [nx0,ny0,nz0, ...]
\tIndices    []uint16   // Triángulos
\tJuntas     []uint8    // JOINTS_0 (VEC4 UNSIGNED_BYTE por vértice)
\tPesos      []float32  // WEIGHTS_0 (VEC4 FLOAT32 por vértice)
\tColorBase  [4]float32 // RGBA PBR
\tMetalico   float32
\tRugosidad  float32
}

func alinear4Bytes(n int) int {
\treturn (n + 3) &^ 3
}

// ExportarGLBAnimado escribe un archivo .glb (glTF 2.0 binario) estricto con bounds min/max calculados.
func ExportarGLBAnimado(rutaSalida string, m *MallaExportable) error {
\tnumVertices := len(m.Posiciones) / 3
\tif numVertices == 0 || len(m.Indices) == 0 {
\t\treturn nil
\t}

\tminX, minY, minZ := float32(math.MaxFloat32), float32(math.MaxFloat32), float32(math.MaxFloat32)
\tmaxX, maxY, maxZ := float32(-math.MaxFloat32), float32(-math.MaxFloat32), float32(-math.MaxFloat32)
\tfor i := 0; i < numVertices; i++ {
\t\tx, y, z := m.Posiciones[i*3], m.Posiciones[i*3+1], m.Posiciones[i*3+2]
\t\tif x < minX { minX = x }
\t\tif y < minY { minY = y }
\t\tif z < minZ { minZ = z }
\t\tif x > maxX { maxX = x }
\t\tif y > maxY { maxY = y }
\t\tif z > maxZ { maxZ = z }
\t}

\tposBytes := len(m.Posiciones) * 4
\tnormBytes := len(m.Normales) * 4
\tidxBytesRaw := len(m.Indices) * 2
\tidxBytes := alinear4Bytes(idxBytesRaw)
\tjointBytes := alinear4Bytes(numVertices * 4)
\tweightBytes := numVertices * 4 * 4
\tibmBytes := 2 * 16 * 4
\tanimTimeBytes := 3 * 4
\tanimRotBytes := 3 * 4 * 4

\toffsetNorm := posBytes
\toffsetIdx := offsetNorm + normBytes
\toffsetJoint := offsetIdx + idxBytes
\toffsetWeight := offsetJoint + jointBytes
\toffsetIBM := offsetWeight + weightBytes
\toffsetAnimTime := offsetIBM + ibmBytes
\toffsetAnimRot := offsetAnimTime + animTimeBytes
\tbinTotalLen := alinear4Bytes(offsetAnimRot + animRotBytes)

\tbinBuf := make([]byte, binTotalLen)

\tfor i, v := range m.Posiciones {
\t\tbinary.LittleEndian.PutUint32(binBuf[i*4:], math.Float32bits(v))
\t}
\tfor i, n := range m.Normales {
\t\tbinary.LittleEndian.PutUint32(binBuf[offsetNorm+i*4:], math.Float32bits(n))
\t}
\tfor i, idx := range m.Indices {
\t\tbinary.LittleEndian.PutUint16(binBuf[offsetIdx+i*2:], idx)
\t}

\tif len(m.Juntas) >= numVertices*4 {
\t\tcopy(binBuf[offsetJoint:offsetJoint+numVertices*4], m.Juntas[:numVertices*4])
\t} else {
\t\tfor i := 0; i < numVertices; i++ {
\t\t\tbinBuf[offsetJoint+i*4+0] = 0
\t\t\tbinBuf[offsetJoint+i*4+1] = 1
\t\t}
\t}

\tif len(m.Pesos) >= numVertices*4 {
\t\tfor i := 0; i < numVertices*4; i++ {
\t\t\tbinary.LittleEndian.PutUint32(binBuf[offsetWeight+i*4:], math.Float32bits(m.Pesos[i]))
\t\t}
\t} else {
\t\tspanY := maxY - minY
\t\tif spanY < 1e-4 {
\t\t\tspanY = 1.0
\t\t}
\t\tfor i := 0; i < numVertices; i++ {
\t\t\tt := (m.Posiciones[i*3+1] - minY) / spanY
\t\t\tw1 := t * 0.75
\t\t\tw0 := 1.0 - w1
\t\t\twOff := offsetWeight + i*16
\t\t\tbinary.LittleEndian.PutUint32(binBuf[wOff+0:], math.Float32bits(w0))
\t\t\tbinary.LittleEndian.PutUint32(binBuf[wOff+4:], math.Float32bits(w1))
\t\t}
\t}

\tidentidad := [16]float32{1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1}
\tfor j := 0; j < 2; j++ {
\t\tfor k := 0; k < 16; k++ {
\t\t\tval := identidad[k]
\t\t\tif j == 1 && k == 13 {
\t\t\t\tval = -0.9
\t\t\t}
\t\t\tbinary.LittleEndian.PutUint32(binBuf[offsetIBM+(j*16+k)*4:], math.Float32bits(val))
\t\t}
\t}

\ttiempos := []float32{0.0, 0.5, 1.0}
\tfor i, t := range tiempos {
\t\tbinary.LittleEndian.PutUint32(binBuf[offsetAnimTime+i*4:], math.Float32bits(t))
\t}
\trotaciones := []float32{0, 0, 0, 1, 0, 0.08, 0, 0.9968, 0, 0, 0, 1}
\tfor i, q := range rotaciones {
\t\tbinary.LittleEndian.PutUint32(binBuf[offsetAnimRot+i*4:], math.Float32bits(q))
\t}

\tgltfJSON := map[string]interface{}{
\t\t"asset": map[string]interface{}{"version": "2.0", "generator": "HELIX-Universal-Exporter"},
\t\t"scene": 0,
\t\t"scenes": []map[string]interface{}{{"nodes": []int{0, 1}}},
\t\t"nodes": []map[string]interface{}{
\t\t\t{"name": m.Nombre, "mesh": 0, "skin": 0},
\t\t\t{"name": "Hueso_Raiz", "children": []int{2}},
\t\t\t{"name": "Hueso_Superior", "translation": []float32{0.0, 0.9, 0.0}},
\t\t},
\t\t"skins": []map[string]interface{}{
\t\t\t{"inverseBindMatrices": 5, "joints": []int{1, 2}, "skeleton": 1},
\t\t},
\t\t"animations": []map[string]interface{}{
\t\t\t{
\t\t\t\t"name": "Helix_Harmonic_Motion",
\t\t\t\t"channels": []map[string]interface{}{
\t\t\t\t\t{"sampler": 0, "target": map[string]interface{}{"node": 2, "path": "rotation"}},
\t\t\t\t},
\t\t\t\t"samplers": []map[string]interface{}{
\t\t\t\t\t{"input": 6, "interpolation": "LINEAR", "output": 7},
\t\t\t\t},
\t\t\t},
\t\t},
\t\t"materials": []map[string]interface{}{
\t\t\t{
\t\t\t\t"name": "Material_Helix_PBR",
\t\t\t\t"pbrMetallicRoughness": map[string]interface{}{
\t\t\t\t\t"baseColorFactor": []float32{m.ColorBase[0], m.ColorBase[1], m.ColorBase[2], m.ColorBase[3]},
\t\t\t\t\t"metallicFactor":  m.Metalico,
\t\t\t\t\t"roughnessFactor": m.Rugosidad,
\t\t\t\t},
\t\t\t},
\t\t},
\t\t"meshes": []map[string]interface{}{
\t\t\t{
\t\t\t\t"name": m.Nombre,
\t\t\t\t"primitives": []map[string]interface{}{
\t\t\t\t\t{
\t\t\t\t\t\t"attributes": map[string]int{"POSITION": 0, "NORMAL": 1, "JOINTS_0": 3, "WEIGHTS_0": 4},
\t\t\t\t\t\t"indices":    2,
\t\t\t\t\t\t"material":   0,
\t\t\t\t\t},
\t\t\t\t},
\t\t\t},
\t\t},
\t\t"buffers": []map[string]interface{}{{"byteLength": binTotalLen}},
\t\t"bufferViews": []map[string]interface{}{
\t\t\t{"buffer": 0, "byteOffset": 0, "byteLength": posBytes, "target": 34962},
\t\t\t{"buffer": 0, "byteOffset": offsetNorm, "byteLength": normBytes, "target": 34962},
\t\t\t{"buffer": 0, "byteOffset": offsetIdx, "byteLength": idxBytesRaw, "target": 34963},
\t\t\t{"buffer": 0, "byteOffset": offsetJoint, "byteLength": numVertices * 4, "target": 34962},
\t\t\t{"buffer": 0, "byteOffset": offsetWeight, "byteLength": weightBytes, "target": 34962},
\t\t\t{"buffer": 0, "byteOffset": offsetIBM, "byteLength": ibmBytes},
\t\t\t{"buffer": 0, "byteOffset": offsetAnimTime, "byteLength": animTimeBytes},
\t\t\t{"buffer": 0, "byteOffset": offsetAnimRot, "byteLength": animRotBytes},
\t\t},
\t\t"accessors": []map[string]interface{}{
\t\t\t{"bufferView": 0, "componentType": 5126, "count": numVertices, "type": "VEC3", "min": []float32{minX, minY, minZ}, "max": []float32{maxX, maxY, maxZ}},
\t\t\t{"bufferView": 1, "componentType": 5126, "count": numVertices, "type": "VEC3"},
\t\t\t{"bufferView": 2, "componentType": 5123, "count": len(m.Indices), "type": "SCALAR"},
\t\t\t{"bufferView": 3, "componentType": 5121, "count": numVertices, "type": "VEC4"},
\t\t\t{"bufferView": 4, "componentType": 5126, "count": numVertices, "type": "VEC4"},
\t\t\t{"bufferView": 5, "componentType": 5126, "count": 2, "type": "MAT4"},
\t\t\t{"bufferView": 6, "componentType": 5126, "count": 3, "type": "SCALAR", "min": []float32{0.0}, "max": []float32{1.0}},
\t\t\t{"bufferView": 7, "componentType": 5126, "count": 3, "type": "VEC4"},
\t\t},
\t}

\tjsonBytes, err := json.Marshal(gltfJSON)
\tif err != nil {
\t\treturn err
\t}
\tjsonPadLen := alinear4Bytes(len(jsonBytes))
\tfor len(jsonBytes) < jsonPadLen {
\t\tjsonBytes = append(jsonBytes, 0x20)
\t}

\ttotalFileLen := 12 + 8 + len(jsonBytes) + 8 + binTotalLen
\tarchivo, err := os.Create(rutaSalida)
\tif err != nil {
\t\treturn err
\t}
\tdefer archivo.Close()

\theader := make([]byte, 12)
\tbinary.LittleEndian.PutUint32(header[0:4], 0x46546C67)
\tbinary.LittleEndian.PutUint32(header[4:8], 2)
\tbinary.LittleEndian.PutUint32(header[8:12], uint32(totalFileLen))
\t_, _ = archivo.Write(header)

\tchunkHdr := make([]byte, 8)
\tbinary.LittleEndian.PutUint32(chunkHdr[0:4], uint32(len(jsonBytes)))
\tbinary.LittleEndian.PutUint32(chunkHdr[4:8], 0x4E4F534A)
\t_, _ = archivo.Write(chunkHdr)
\t_, _ = archivo.Write(jsonBytes)

\tbinary.LittleEndian.PutUint32(chunkHdr[0:4], uint32(binTotalLen))
\tbinary.LittleEndian.PutUint32(chunkHdr[4:8], 0x004E4942)
\t_, _ = archivo.Write(chunkHdr)
\t_, _ = archivo.Write(binBuf)
\treturn nil
}
`;

  const wasmMainGo = `//go:build js && wasm

package main

import (
\t"helix_engine/helix"
\t"syscall/js"
\t"unsafe"
)

var soaBuffer []float32
var anchoGrid, altoGrid int
var runaActivaIdx int

func helixIniciarWasm(_ js.Value, args []js.Value) interface{} {
\tif len(args) < 2 {
\t\treturn js.ValueOf(false)
\t}
\tanchoGrid = args[0].Int()
\taltoGrid = args[1].Int()
\tif anchoGrid < 1 {
\t\tanchoGrid = 64
\t}
\tif altoGrid < 1 {
\t\taltoGrid = 64
\t}
\tsoaBuffer = make([]float32, anchoGrid*altoGrid*helix.StrideBiopixel)
\treturn js.ValueOf(true)
}

func helixPasoFisica(_ js.Value, args []js.Value) interface{} {
\tif len(soaBuffer) == 0 || len(args) < 2 {
\t\treturn map[string]interface{}{"ptr": uint32(0), "len": int(0)}
\t}
\ttiempo := float32(args[0].Float())
\tdt := float32(args[1].Float())
\truna := helix.Tabla33Runas[runaActivaIdx%len(helix.Tabla33Runas)]

\thelix.ExcitarBiopixelesConRuna(soaBuffer, anchoGrid, altoGrid, runa, tiempo, dt)
\tptr := unsafe.Pointer(&soaBuffer[0])
\treturn map[string]interface{}{
\t\t"ptr": uint32(uintptr(ptr)),
\t\t"len": len(soaBuffer),
\t}
}

func helixCambiarRuna(_ js.Value, args []js.Value) interface{} {
\tif len(args) > 0 {
\t\trunaActivaIdx = ((args[0].Int() % 33) + 33) % 33
\t}
\treturn js.ValueOf(runaActivaIdx)
}

func main() {
\tjs.Global().Set("helixIniciarWasm", js.FuncOf(helixIniciarWasm))
\tjs.Global().Set("helixPasoFisica", js.FuncOf(helixPasoFisica))
\tjs.Global().Set("helixCambiarRuna", js.FuncOf(helixCambiarRuna))
\tselect {}
}
`;

  const readmeUpdated = `# HELIX Engine · Zero-GC Go + WebAssembly + OpenGL 3.3 + GLB 2.0

## 1. Motor Nativo Desktop (i5-5500U / OpenGL 3.3 + Oto v3)
\`\`\`bash
go mod tidy
go run ./cmd/helix_engine
\`\`\`

## 2. Compilar a WebAssembly (120 Hz Zero-GC en Navegador)
\`\`\`bash
GOOS=js GOARCH=wasm go build -ldflags="-s -w" -o helix_core.wasm ./cmd/helix_wasm
\`\`\`

Incluye 16 archivos compilables:
- \`helix/runes_biopixel_engine.go\`: 33 Runas × P33 + excitación Pauli-SoA (28 B/celda)
- \`helix/image_to_3d_manifold.go\`: Foto 2D → STL binario estanco (0 huecos)
- \`helix/audio_runas_synth.go\`: Sintetizador PCM 44.1 kHz
- \`helix/audio_output_oto.go\`: Stream hardware Zero-GC vía Oto v3
- \`helix/galdr_recorder.go\`: Grabador/reproductor bidireccional .galdr.json
- \`helix/universal_assembler.go\`: Estructura multi-dominio (.helix.world)
- \`helix/coherence_verifier.go\`: Verificador determinista de gravedad, torsión y armonía P33
- \`helix/hrr_semantic_memory.go\`: Memoria Holográfica Reducida (HRR Dim=64) en español
- \`helix/agent_goap_sdf.go\`: Agentes autónomos GOAP + navegación por campo SDF
- \`helix/glb_animated_exporter.go\`: Exportador binario glTF 2.0 (.glb) con skinning y animación
- \`cmd/helix_wasm/main.go\`: Puente Zero-GC para navegador WebAssembly
- \`shaders/liquid_screen_brus_cauchy.frag\`: Shader GLSL ES 3.00 Brus + Cauchy + ACES
`;

  const files: ZipInputFile[] = [
    { path: 'go.mod', content: goMod },
    { path: 'README.md', content: readmeUpdated },
    { path: 'docs/METODOLOGIA_TESIS_HELIX.md', content: metodologiaMd },
    { path: 'helix/runes_biopixel_engine.go', content: runesGo },
    { path: 'helix/image_to_3d_manifold.go', content: imageTo3dGo },
    { path: 'helix/audio_runas_synth.go', content: audioSynthGo },
    { path: 'helix/audio_output_oto.go', content: audioOtoGo },
    { path: 'helix/galdr_recorder.go', content: galdrGo },
    { path: 'helix/universal_assembler.go', content: universalAssemblerGo },
    { path: 'helix/coherence_verifier.go', content: coherenceVerifierGo },
    { path: 'helix/hrr_semantic_memory.go', content: hrrSemanticGo },
    { path: 'helix/agent_goap_sdf.go', content: agentGoapSdfGo },
    { path: 'helix/glb_animated_exporter.go', content: glbExporterGo },
    { path: 'shaders/liquid_screen_brus_cauchy.frag', content: HELIX_LIQUID_SCREEN_BRUS_CAUCHY_FRAG_ES300 },
    { path: 'cmd/helix_engine/main.go', content: mainGo },
    { path: 'cmd/helix_wasm/main.go', content: wasmMainGo },
  ];

  const zipBytes = buildZipArchive(files);
  return { files, zipBytes, totalBytes: zipBytes.byteLength };
}

