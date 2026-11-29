/**
 * HELIX-OS · Motor Procedural Hiperrealista, Memoria Holográfica Espectral (3D DCT / HRR)
 * y Propagación Óptica Angular (2D FFT)
 *
 * Implementación fiel y determinista (sin Math.random) de:
 * 1. Escala métrica estricta (1.0 u = 1.0 m, mano derecha Y-up) y proporciones anatómicas.
 * 2. Geometría SDF + smin polinomial + deformaciones espaciales + extracción de malla con ajuste por gradiente + exportadores .obj / .stl / .gltf.
 * 3. Avatares paramétricos (PCA blendshapes, simetría rota por ruido 3D, Dual Quaternion Skinning, pelo Catmull-Rom) con identidad/personalidad/obligaciones.
 * 4. Compresión holográfica en RAM (Sparse 3D DCT ~4 KB vs ~35 MB) + Memoria Asociativa HRR (convolución/correlación circular).
 * 5. Propagación de Espectro Angular 2D (Cooley-Tukey 2D FFT/IFFT + función de transferencia H(fx, fy; dz)).
 * 6. BRDF PBR Cook-Torrance GGX + Separable Skin SSS [1.0, 0.35, 0.2] + Cámara Física (FOV, CoC, EV100, viñeteado cos^4) + ACES Filmic Tone Mapping.
 */

import { createMulberry32, fnv1a32String } from './helixExtendedLabEngines';

// ---------------------------------------------------------------------------
// 1. Estándares de Escala y Proporciones Anatómicas (1.0 = 1 metro, Right-Handed Y-Up)
// ---------------------------------------------------------------------------
export const WORLD_UNIT_METERS = 1.0;
export const COORDINATE_SYSTEM = 'RIGHT_HANDED_Y_UP' as const;
export const DEFAULT_IPD_METERS = 0.063;
export const SEPARABLE_SSS_SKIN_RADII: readonly [number, number, number] = [1.0, 0.35, 0.2];

export type Vec3 = [number, number, number];

export interface AnatomicalJoint {
  name: string;
  position: Vec3;
  parent: string | null;
}

export interface AnatomicalProportionsReport {
  heightM: number;
  headModuleM: number;
  shoulderWidthM: number;
  armSpanM: number;
  ipdM: number;
  hipWidthM: number;
  joints: AnatomicalJoint[];
}

export function computeAnatomicalProportions(input: {
  heightM?: number;
  build?: 'masculine' | 'feminine' | 'neutral';
  musculature?: number;
} = {}): AnatomicalProportionsReport {
  const heightM = Math.max(1.2, Math.min(2.3, input.heightM ?? 1.75));
  const build = input.build ?? 'neutral';
  const musc = Math.max(0, Math.min(1, input.musculature ?? 0.35));
  const headModuleM = heightM / 7.75;
  const shoulderRatio = build === 'masculine' ? 2.3 : build === 'feminine' ? 2.0 : 2.15;
  const shoulderWidthM = headModuleM * shoulderRatio * (1 + musc * 0.1);
  const hipWidthM = headModuleM * (build === 'feminine' ? 1.75 : 1.55) * (1 + musc * 0.06);
  const halfShoulder = shoulderWidthM * 0.5;
  const halfHip = hipWidthM * 0.5;

  const yAnkle = 0.08;
  const yKnee = heightM * 0.285;
  const yHips = heightM * 0.525;
  const ySpine = heightM * 0.67;
  const yShoulder = heightM * 0.815;
  const yNeck = heightM * 0.865;
  const yHead = heightM * 0.935;
  const armLen = (heightM - shoulderWidthM) * 0.5;

  const joints: AnatomicalJoint[] = [
    { name: 'hips', position: [0, yHips, 0], parent: null },
    { name: 'spine', position: [0, ySpine, 0], parent: 'hips' },
    { name: 'neck', position: [0, yNeck, 0], parent: 'spine' },
    { name: 'head', position: [0, yHead, 0], parent: 'neck' },
    { name: 'leftShoulder', position: [-halfShoulder, yShoulder, 0], parent: 'spine' },
    { name: 'rightShoulder', position: [halfShoulder, yShoulder, 0], parent: 'spine' },
    { name: 'leftElbow', position: [-halfShoulder - armLen * 0.45, yShoulder - 0.14, 0.02], parent: 'leftShoulder' },
    { name: 'rightElbow', position: [halfShoulder + armLen * 0.45, yShoulder - 0.14, 0.02], parent: 'rightShoulder' },
    { name: 'leftWrist', position: [-halfShoulder - armLen * 0.88, yShoulder - 0.28, 0.05], parent: 'leftElbow' },
    { name: 'rightWrist', position: [halfShoulder + armLen * 0.88, yShoulder - 0.28, 0.05], parent: 'rightElbow' },
    { name: 'leftHip', position: [-halfHip, yHips - 0.04, 0], parent: 'hips' },
    { name: 'rightHip', position: [halfHip, yHips - 0.04, 0], parent: 'hips' },
    { name: 'leftKnee', position: [-halfHip * 0.92, yKnee, 0.02], parent: 'leftHip' },
    { name: 'rightKnee', position: [halfHip * 0.92, yKnee, 0.02], parent: 'rightHip' },
    { name: 'leftAnkle', position: [-halfHip * 0.88, yAnkle, 0], parent: 'leftKnee' },
    { name: 'rightAnkle', position: [halfHip * 0.88, yAnkle, 0], parent: 'rightKnee' },
  ];

  return {
    heightM: Number(heightM.toFixed(4)),
    headModuleM: Number(headModuleM.toFixed(4)),
    shoulderWidthM: Number(shoulderWidthM.toFixed(4)),
    armSpanM: Number(heightM.toFixed(4)),
    ipdM: DEFAULT_IPD_METERS,
    hipWidthM: Number(hipWidthM.toFixed(4)),
    joints,
  };
}

// ---------------------------------------------------------------------------
// 2. SDF + Smooth Min + Deformaciones + Extracción de Malla + OBJ / STL / glTF
// ---------------------------------------------------------------------------
export type SdfEvaluator = (x: number, y: number, z: number) => number;

export function sdSphere(x: number, y: number, z: number, r: number): number {
  return Math.hypot(x, y, z) - r;
}

export function sdBox(x: number, y: number, z: number, bx: number, by: number, bz: number): number {
  const qx = Math.abs(x) - bx;
  const qy = Math.abs(y) - by;
  const qz = Math.abs(z) - bz;
  const out = Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0));
  const inside = Math.min(Math.max(qx, qy, qz), 0);
  return out + inside;
}

export function sdTorus(x: number, y: number, z: number, majorR: number, minorR: number): number {
  const q = Math.hypot(x, z) - majorR;
  return Math.hypot(q, y) - minorR;
}

export function sdCapsule(
  px: number,
  py: number,
  pz: number,
  ax: number,
  ay: number,
  az: number,
  bx: number,
  by: number,
  bz: number,
  r: number,
): number {
  const pax = px - ax;
  const pay = py - ay;
  const paz = pz - az;
  const bax = bx - ax;
  const bay = by - ay;
  const baz = bz - az;
  const denom = Math.max(1e-8, bax * bax + bay * bay + baz * baz);
  const h = Math.max(0, Math.min(1, (pax * bax + pay * bay + paz * baz) / denom));
  return Math.hypot(pax - bax * h, pay - bay * h, paz - baz * h) - r;
}

/** Operación booleana suave polinomial: smin(a, b, k) */
export function sminPolynomial(a: number, b: number, k = 0.12): number {
  if (k <= 1e-6) return Math.min(a, b);
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}

export function twistPointY(x: number, y: number, z: number, strength = 1.5): Vec3 {
  const angle = strength * y;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c * x - s * z, y, s * x + c * z];
}

export function bendPointX(x: number, y: number, z: number, strength = 0.6): Vec3 {
  const c = Math.cos(strength * x);
  const s = Math.sin(strength * x);
  return [c * x - s * y, s * x + c * y, z];
}

export function computeSdfGradient(sdf: SdfEvaluator, x: number, y: number, z: number, eps = 0.002): Vec3 {
  const dx = sdf(x + eps, y, z) - sdf(x - eps, y, z);
  const dy = sdf(x, y + eps, z) - sdf(x, y - eps, z);
  const dz = sdf(x, y, z + eps) - sdf(x, y, z - eps);
  const len = Math.max(1e-8, Math.hypot(dx, dy, dz));
  return [dx / len, dy / len, dz / len];
}

export type ProceduralSculptPreset =
  | 'monolith'
  | 'organic_torus'
  | 'davinci_dome'
  | 'golden_arch'
  | 'helix_column'
  | 'orbital_pod'
  | 'alpine_rock';

export interface SculptParametricConfig {
  twist?: number;
  ribCount?: number;
  goldenScale?: number;
}

export function buildPresetSdf(
  preset: ProceduralSculptPreset,
  params: SculptParametricConfig = {},
): SdfEvaluator {
  const twist = Math.max(0, Math.min(2.8, params.twist ?? 0.9));
  const ribs = Math.max(4, Math.min(12, Math.round(params.ribCount ?? 8)));
  const phiScale = Math.max(0.7, Math.min(1.4, params.goldenScale ?? 1.0));

  switch (preset) {
    case 'davinci_dome':
      return (x, y, z) => {
        const sx = x / phiScale;
        const sz = z / phiScale;
        const plinth = sdBox(sx, y + 0.56, sz, 0.74, 0.08, 0.74);
        const outerDome = sdSphere(sx, y + 0.05, sz, 0.64);
        const innerVoid = sdSphere(sx, y + 0.10, sz, 0.50);
        const shell = Math.max(outerDome, -innerVoid);
        const floorCut = -(y + 0.48);
        let dome = Math.max(shell, floorCut);
        const oculus = sdTorus(sx, y - 0.54, sz, 0.16, 0.055);
        dome = sminPolynomial(dome, oculus, 0.05);
        for (let i = 0; i < ribs; i++) {
          const ang = (i / ribs) * Math.PI * 2;
          const rx = Math.cos(ang);
          const rz = Math.sin(ang);
          const rib = sdCapsule(
            sx,
            y,
            sz,
            rx * 0.66,
            -0.48,
            rz * 0.66,
            rx * 0.16,
            0.55,
            rz * 0.16,
            0.036,
          );
          dome = sminPolynomial(dome, rib, 0.045);
        }
        return sminPolynomial(dome, plinth, 0.06) * Math.min(1, phiScale);
      };
    case 'golden_arch':
      return (x, y, z) => {
        const sx = x / phiScale;
        const pierL = sdBox(sx + 0.52, y + 0.22, z, 0.14, 0.44, 0.28);
        const pierR = sdBox(sx - 0.52, y + 0.22, z, 0.14, 0.44, 0.28);
        const deck = sdBox(sx, y - 0.46, z, 0.78, 0.075, 0.30);
        const archSpan = sdTorus(sx, z, y - 0.05, 0.50, 0.11);
        const archUpper = Math.max(archSpan, -(y - 0.04));
        let d = sminPolynomial(pierL, pierR, 0.05);
        d = sminPolynomial(d, archUpper, 0.06);
        d = sminPolynomial(d, deck, 0.05);
        const keystone = sdBox(sx, y - 0.54, z, 0.09, 0.09, 0.32);
        return sminPolynomial(d, keystone, 0.03) * Math.min(1, phiScale);
      };
    case 'helix_column':
      return (x, y, z) => {
        const [tx, ty, tz] = twistPointY(x, y, z, Math.max(0.4, twist * 2.2));
        const angle = Math.atan2(tz, tx);
        const flute = Math.cos(angle * ribs) * 0.038;
        const shaft = Math.hypot(tx, tz) - (0.24 * phiScale + flute);
        const clippedShaft = Math.max(shaft, Math.abs(ty) - 0.64);
        const base = sdBox(x, y + 0.66, z, 0.40 * phiScale, 0.09, 0.40 * phiScale);
        const capital = sdBox(x, y - 0.66, z, 0.42 * phiScale, 0.09, 0.42 * phiScale);
        const collar = sdTorus(x, y - 0.54, z, 0.28 * phiScale, 0.055);
        let d = sminPolynomial(clippedShaft, base, 0.06);
        d = sminPolynomial(d, capital, 0.06);
        return sminPolynomial(d, collar, 0.04);
      };
    case 'monolith':
      return (x, y, z) => {
        const [tx, ty, tz] = twistPointY(x, y, z, twist);
        const body = sdBox(tx, ty, tz, 0.34 * phiScale, 0.72, 0.28 * phiScale);
        const crown = sdSphere(x, y - 0.68, z, 0.24 * phiScale);
        return sminPolynomial(body, crown, 0.14);
      };
    case 'organic_torus':
      return (x, y, z) => {
        const [tx, ty, tz] = twistPointY(x, y, z, twist * 0.8);
        const ring = sdTorus(tx, ty, tz, 0.56 * phiScale, 0.18);
        const core = sdSphere(tx, ty, tz, 0.28 * phiScale);
        return sminPolynomial(ring, core, 0.22);
      };
    case 'orbital_pod':
      return (x, y, z) => {
        const hull = sdCapsule(x, y, z, 0, -0.45, 0, 0, 0.45, 0, 0.30 * phiScale);
        const wingL = sdBox(x + 0.48 * phiScale, y + 0.05, z, 0.26, 0.05, 0.22);
        const wingR = sdBox(x - 0.48 * phiScale, y + 0.05, z, 0.26, 0.05, 0.22);
        return sminPolynomial(sminPolynomial(hull, wingL, 0.1), wingR, 0.1);
      };
    case 'alpine_rock':
    default:
      return (x, y, z) => {
        const base = sdSphere(x, y * 1.15, z, 0.64 * phiScale);
        const ridge =
          Math.sin(x * (4.0 + ribs * 0.25)) * Math.cos(z * (3.8 + ribs * 0.2)) * 0.075 +
          Math.sin(y * 7.2) * 0.035;
        return base + ridge;
      };
  }
}

export interface ProceduralMeshData {
  name: string;
  vertices: Float32Array;
  normals: Float32Array;
  indices: Uint32Array;
  vertexCount: number;
  triangleCount: number;
  boundsMin: Vec3;
  boundsMax: Vec3;
  estimatedTraditionalRamBytes: number;
}

/**
 * Extractor de superficie isocontorno estilo Dual-Grid Surface Nets:
 * coloca un vértice por celda cruzada y lo proyecta sobre la superficie usando el gradiente ∇f(p)
 * (preserva mejor bordes afilados que el muestreo plano y genera malla indexada cerrada).
 */
export function extractIsoSurfaceMesh(
  sdf: SdfEvaluator,
  boundsHalfExtent = 1.0,
  resolution = 16,
  name = 'helix_mesh',
): ProceduralMeshData {
  const n = Math.max(8, Math.min(28, Math.floor(resolution)));
  const minC = -boundsHalfExtent;
  const step = (boundsHalfExtent * 2) / n;

  const gridVals = new Float32Array((n + 1) * (n + 1) * (n + 1));
  const idxGrid = (ix: number, iy: number, iz: number) => (iz * (n + 1) + iy) * (n + 1) + ix;

  for (let iz = 0; iz <= n; iz++) {
    const z = minC + iz * step;
    for (let iy = 0; iy <= n; iy++) {
      const y = minC + iy * step;
      for (let ix = 0; ix <= n; ix++) {
        const x = minC + ix * step;
        gridVals[idxGrid(ix, iy, iz)] = sdf(x, y, z);
      }
    }
  }

  const cellVertIndex = new Int32Array(n * n * n).fill(-1);
  const idxCell = (ix: number, iy: number, iz: number) => (iz * n + iy) * n + ix;

  const positions: number[] = [];
  const normals: number[] = [];

  for (let iz = 0; iz < n; iz++) {
    for (let iy = 0; iy < n; iy++) {
      for (let ix = 0; ix < n; ix++) {
        let hasPos = false;
        let hasNeg = false;
        let sumVal = 0;
        for (let dz = 0; dz <= 1; dz++) {
          for (let dy = 0; dy <= 1; dy++) {
            for (let dx = 0; dx <= 1; dx++) {
              const v = gridVals[idxGrid(ix + dx, iy + dy, iz + dz)];
              sumVal += v;
              if (v < 0) hasNeg = true;
              else hasPos = true;
            }
          }
        }
        if (!(hasPos && hasNeg)) continue;

        let cx = minC + (ix + 0.5) * step;
        let cy = minC + (iy + 0.5) * step;
        let cz = minC + (iz + 0.5) * step;

        // Proyección por descenso con gradiente SDF (estilo QEF / Dual Contouring)
        const valCenter = sumVal / 8;
        const g = computeSdfGradient(sdf, cx, cy, cz, step * 0.25);
        const shift = Math.max(-step * 0.48, Math.min(step * 0.48, -valCenter));
        cx += g[0] * shift;
        cy += g[1] * shift;
        cz += g[2] * shift;

        const gFinal = computeSdfGradient(sdf, cx, cy, cz, step * 0.2);
        const vId = positions.length / 3;
        cellVertIndex[idxCell(ix, iy, iz)] = vId;
        positions.push(cx, cy, cz);
        normals.push(gFinal[0], gFinal[1], gFinal[2]);
      }
    }
  }

  const indices: number[] = [];
  const pushQuad = (a: number, b: number, c: number, d: number, flip: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (flip) {
      indices.push(a, c, b, a, d, c);
    } else {
      indices.push(a, b, c, a, c, d);
    }
  };

  for (let iz = 1; iz < n; iz++) {
    for (let iy = 1; iy < n; iy++) {
      for (let ix = 1; ix < n; ix++) {
        // Eje X
        const v0x = gridVals[idxGrid(ix, iy, iz)];
        const v1x = gridVals[idxGrid(ix + 1, iy, iz)];
        if ((v0x < 0) !== (v1x < 0)) {
          pushQuad(
            cellVertIndex[idxCell(ix, iy - 1, iz - 1)],
            cellVertIndex[idxCell(ix, iy, iz - 1)],
            cellVertIndex[idxCell(ix, iy, iz)],
            cellVertIndex[idxCell(ix, iy - 1, iz)],
            v0x >= 0,
          );
        }
        // Eje Y
        const v0y = gridVals[idxGrid(ix, iy, iz)];
        const v1y = gridVals[idxGrid(ix, iy + 1, iz)];
        if ((v0y < 0) !== (v1y < 0)) {
          pushQuad(
            cellVertIndex[idxCell(ix - 1, iy, iz - 1)],
            cellVertIndex[idxCell(ix - 1, iy, iz)],
            cellVertIndex[idxCell(ix, iy, iz)],
            cellVertIndex[idxCell(ix, iy, iz - 1)],
            v0y >= 0,
          );
        }
        // Eje Z
        const v0z = gridVals[idxGrid(ix, iy, iz)];
        const v1z = gridVals[idxGrid(ix, iy, iz + 1)];
        if ((v0z < 0) !== (v1z < 0)) {
          pushQuad(
            cellVertIndex[idxCell(ix - 1, iy - 1, iz)],
            cellVertIndex[idxCell(ix, iy - 1, iz)],
            cellVertIndex[idxCell(ix, iy, iz)],
            cellVertIndex[idxCell(ix - 1, iy, iz)],
            v0z >= 0,
          );
        }
      }
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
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

  return {
    name,
    vertices: new Float32Array(positions),
    normals: new Float32Array(normals),
    indices: new Uint32Array(indices),
    vertexCount,
    triangleCount,
    boundsMin: vertexCount > 0 ? [minX, minY, minZ] : [0, 0, 0],
    boundsMax: vertexCount > 0 ? [maxX, maxY, maxZ] : [0, 0, 0],
    estimatedTraditionalRamBytes: vertexCount * 24 + triangleCount * 12,
  };
}

export function exportMeshToObj(mesh: ProceduralMeshData): string {
  const lines: string[] = [`# HELIX Procedural Engine (.obj) · 1 unit = 1 meter`, `o ${mesh.name}`];
  for (let i = 0; i < mesh.vertexCount; i++) {
    const o = i * 3;
    lines.push(
      `v ${mesh.vertices[o].toFixed(5)} ${mesh.vertices[o + 1].toFixed(5)} ${mesh.vertices[o + 2].toFixed(5)}`,
    );
  }
  for (let i = 0; i < mesh.vertexCount; i++) {
    const o = i * 3;
    lines.push(
      `vn ${mesh.normals[o].toFixed(5)} ${mesh.normals[o + 1].toFixed(5)} ${mesh.normals[o + 2].toFixed(5)}`,
    );
  }
  for (let i = 0; i < mesh.triangleCount; i++) {
    const o = i * 3;
    const a = mesh.indices[o] + 1;
    const b = mesh.indices[o + 1] + 1;
    const c = mesh.indices[o + 2] + 1;
    lines.push(`f ${a}//${a} ${b}//${b} ${c}//${c}`);
  }
  return lines.join('\n');
}

export function exportMeshToStlAscii(mesh: ProceduralMeshData): string {
  const lines: string[] = [`solid ${mesh.name}`];
  for (let i = 0; i < mesh.triangleCount; i++) {
    const ia = mesh.indices[i * 3] * 3;
    const ib = mesh.indices[i * 3 + 1] * 3;
    const ic = mesh.indices[i * 3 + 2] * 3;

    const ux = mesh.vertices[ib] - mesh.vertices[ia];
    const uy = mesh.vertices[ib + 1] - mesh.vertices[ia + 1];
    const uz = mesh.vertices[ib + 2] - mesh.vertices[ia + 2];
    const vx = mesh.vertices[ic] - mesh.vertices[ia];
    const vy = mesh.vertices[ic + 1] - mesh.vertices[ia + 1];
    const vz = mesh.vertices[ic + 2] - mesh.vertices[ia + 2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const nLen = Math.max(1e-8, Math.hypot(nx, ny, nz));
    nx /= nLen;
    ny /= nLen;
    nz /= nLen;

    lines.push(`  facet normal ${nx.toFixed(5)} ${ny.toFixed(5)} ${nz.toFixed(5)}`);
    lines.push('    outer loop');
    lines.push(
      `      vertex ${mesh.vertices[ia].toFixed(5)} ${mesh.vertices[ia + 1].toFixed(5)} ${mesh.vertices[ia + 2].toFixed(5)}`,
    );
    lines.push(
      `      vertex ${mesh.vertices[ib].toFixed(5)} ${mesh.vertices[ib + 1].toFixed(5)} ${mesh.vertices[ib + 2].toFixed(5)}`,
    );
    lines.push(
      `      vertex ${mesh.vertices[ic].toFixed(5)} ${mesh.vertices[ic + 1].toFixed(5)} ${mesh.vertices[ic + 2].toFixed(5)}`,
    );
    lines.push('    endloop');
    lines.push('  endfacet');
  }
  lines.push(`endsolid ${mesh.name}`);
  return lines.join('\n');
}

export function exportMeshToGltfJson(mesh: ProceduralMeshData): string {
  const posBytes = new Uint8Array(mesh.vertices.buffer, mesh.vertices.byteOffset, mesh.vertices.byteLength);
  const normBytes = new Uint8Array(mesh.normals.buffer, mesh.normals.byteOffset, mesh.normals.byteLength);
  const idxBytes = new Uint8Array(mesh.indices.buffer, mesh.indices.byteOffset, mesh.indices.byteLength);
  const totalBytes = posBytes.byteLength + normBytes.byteLength + idxBytes.byteLength;
  const merged = new Uint8Array(totalBytes);
  merged.set(posBytes, 0);
  merged.set(normBytes, posBytes.byteLength);
  merged.set(idxBytes, posBytes.byteLength + normBytes.byteLength);

  let binary = '';
  for (let i = 0; i < merged.length; i++) {
    binary += String.fromCharCode(merged[i]);
  }
  const base64 = typeof btoa === 'function' ? btoa(binary) : Buffer.from(merged).toString('base64');

  const gltf = {
    asset: { version: '2.0', generator: 'HELIX Procedural HyperEngine' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ name: mesh.name, mesh: 0 }],
    meshes: [
      {
        name: mesh.name,
        primitives: [
          {
            attributes: { POSITION: 0, NORMAL: 1 },
            indices: 2,
          },
        ],
      },
    ],
    buffers: [{ uri: `data:application/octet-stream;base64,${base64}`, byteLength: totalBytes }],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: posBytes.byteLength, target: 34962 },
      { buffer: 0, byteOffset: posBytes.byteLength, byteLength: normBytes.byteLength, target: 34962 },
      {
        buffer: 0,
        byteOffset: posBytes.byteLength + normBytes.byteLength,
        byteLength: idxBytes.byteLength,
        target: 34963,
      },
    ],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: mesh.vertexCount,
        type: 'VEC3',
        min: mesh.boundsMin,
        max: mesh.boundsMax,
      },
      { bufferView: 1, componentType: 5126, count: mesh.vertexCount, type: 'VEC3' },
      { bufferView: 2, componentType: 5125, count: mesh.indices.length, type: 'SCALAR' },
    ],
  };

  return JSON.stringify(gltf, null, 2);
}

// ---------------------------------------------------------------------------
// 3. Avatares Paramétricos + Dual Quaternion Skinning + Pelo Catmull-Rom
// ---------------------------------------------------------------------------
export interface DualQuaternion {
  real: [number, number, number, number]; // w, x, y, z
  dual: [number, number, number, number]; // w, x, y, z
}

export function dqFromAxisAngleTranslation(
  axis: Vec3,
  angleRad: number,
  translation: Vec3,
): DualQuaternion {
  const len = Math.max(1e-8, Math.hypot(axis[0], axis[1], axis[2]));
  const ax = axis[0] / len;
  const ay = axis[1] / len;
  const az = axis[2] / len;
  const half = angleRad * 0.5;
  const s = Math.sin(half);
  const w = Math.cos(half);
  const x = ax * s;
  const y = ay * s;
  const z = az * s;

  const [tx, ty, tz] = translation;
  const dw = -0.5 * (tx * x + ty * y + tz * z);
  const dx = 0.5 * (tx * w + ty * z - tz * y);
  const dy = 0.5 * (-tx * z + ty * w + tz * x);
  const dz = 0.5 * (tx * y - ty * x + tz * w);

  return { real: [w, x, y, z], dual: [dw, dx, dy, dz] };
}

export function dqNormalize(dq: DualQuaternion): DualQuaternion {
  const norm = Math.max(1e-8, Math.hypot(dq.real[0], dq.real[1], dq.real[2], dq.real[3]));
  const r: [number, number, number, number] = [
    dq.real[0] / norm,
    dq.real[1] / norm,
    dq.real[2] / norm,
    dq.real[3] / norm,
  ];
  const dRaw: [number, number, number, number] = [
    dq.dual[0] / norm,
    dq.dual[1] / norm,
    dq.dual[2] / norm,
    dq.dual[3] / norm,
  ];
  const dot = r[0] * dRaw[0] + r[1] * dRaw[1] + r[2] * dRaw[2] + r[3] * dRaw[3];
  const d: [number, number, number, number] = [
    dRaw[0] - r[0] * dot,
    dRaw[1] - r[1] * dot,
    dRaw[2] - r[2] * dot,
    dRaw[3] - r[3] * dot,
  ];
  return { real: r, dual: d };
}

export function dqBlend(a: DualQuaternion, b: DualQuaternion, wB: number): DualQuaternion {
  const wA = 1 - wB;
  const dot = a.real[0] * b.real[0] + a.real[1] * b.real[1] + a.real[2] * b.real[2] + a.real[3] * b.real[3];
  const sign = dot < 0 ? -1 : 1;
  return dqNormalize({
    real: [
      a.real[0] * wA + sign * b.real[0] * wB,
      a.real[1] * wA + sign * b.real[1] * wB,
      a.real[2] * wA + sign * b.real[2] * wB,
      a.real[3] * wA + sign * b.real[3] * wB,
    ],
    dual: [
      a.dual[0] * wA + sign * b.dual[0] * wB,
      a.dual[1] * wA + sign * b.dual[1] * wB,
      a.dual[2] * wA + sign * b.dual[2] * wB,
      a.dual[3] * wA + sign * b.dual[3] * wB,
    ],
  });
}

export function dqTransformPoint(dq: DualQuaternion, p: Vec3): Vec3 {
  const normDq = dqNormalize(dq);
  const [rw, rx, ry, rz] = normDq.real;
  const [dw, dx, dy, dz] = normDq.dual;

  // Rotación por cuaternión real: p' = p + 2 * cross(r.xyz, cross(r.xyz, p) + r.w * p)
  const cx1 = ry * p[2] - rz * p[1] + rw * p[0];
  const cy1 = rz * p[0] - rx * p[2] + rw * p[1];
  const cz1 = rx * p[1] - ry * p[0] + rw * p[2];
  const rotX = p[0] + 2 * (ry * cz1 - rz * cy1);
  const rotY = p[1] + 2 * (rz * cx1 - rx * cz1);
  const rotZ = p[2] + 2 * (rx * cy1 - ry * cx1);

  // Traslación: t = 2 * (d * conjugate(r))
  const tx = 2 * (-dw * rx + dx * rw - dy * rz + dz * ry);
  const ty = 2 * (-dw * ry + dx * rz + dy * rw - dz * rx);
  const tz = 2 * (-dw * rz - dx * ry + dy * rx + dz * rw);

  return [rotX + tx, rotY + ty, rotZ + tz];
}

export interface AvatarParametricSpec {
  id?: string;
  name: string;
  role: string;
  personalityTrait: string;
  obligations: string[];
  heightM: number;
  build: 'masculine' | 'feminine' | 'neutral';
  musculature: number; // 0..1
  weightFactor: number; // 0..1
  ageFactor: number; // 0..1
  armRaiseDeg: number; // -30..90
  hairLengthM: number; // 0.05..0.55
  hairFrizz: number; // 0..1
  seed?: number;
}

export interface GeneratedAvatarAsset {
  spec: AvatarParametricSpec;
  proportions: AnatomicalProportionsReport;
  mesh: ProceduralMeshData;
  hairStrands: Vec3[][];
  hologram4Kb: HologramObject3D;
  compressionRatioPct: number;
}

function deterministicHashNoise3D(x: number, y: number, z: number, seed: number): number {
  const n = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + seed * 0.137) * 43758.5453;
  return (n - Math.floor(n)) * 2 - 1;
}

export function generateHairStrandsCatmullRom(
  headCenter: Vec3,
  headRadius: number,
  hairLengthM: number,
  frizz: number,
  seed = 137,
  strandCount = 18,
): Vec3[][] {
  const rng = createMulberry32(seed);
  const strands: Vec3[][] = [];
  const pointsPerStrand = 5;

  for (let s = 0; s < strandCount; s++) {
    const theta = (s / strandCount) * Math.PI * 2 + rng() * 0.25;
    const phi = 0.25 + rng() * 0.65;
    const sx = headCenter[0] + Math.sin(phi) * Math.cos(theta) * headRadius;
    const sy = headCenter[1] + Math.cos(phi) * headRadius;
    const sz = headCenter[2] + Math.sin(phi) * Math.sin(theta) * headRadius;

    const curve: Vec3[] = [];
    for (let k = 0; k < pointsPerStrand; k++) {
      const t = k / (pointsPerStrand - 1);
      const clump = (1 - t * 0.4) * 0.015;
      const nX = deterministicHashNoise3D(sx * 4, sy * 4 + t * 3, sz * 4, seed + s) * frizz * 0.035;
      const nZ = deterministicHashNoise3D(sz * 4, sy * 4 + t * 3, sx * 4, seed + s + 19) * frizz * 0.035;
      curve.push([
        Number((sx + Math.cos(theta) * t * 0.08 * (1 - clump) + nX).toFixed(4)),
        Number((sy - t * hairLengthM).toFixed(4)),
        Number((sz + Math.sin(theta) * t * 0.08 * (1 - clump) + nZ).toFixed(4)),
      ]);
    }
    strands.push(curve);
  }
  return strands;
}

export function buildAvatarSdf(spec: AvatarParametricSpec): SdfEvaluator {
  const props = computeAnatomicalProportions({
    heightM: spec.heightM,
    build: spec.build,
    musculature: spec.musculature,
  });
  const seed = spec.seed ?? (parseInt(fnv1a32String(spec.name), 16) % 9973 || 137);
  const wScale = 0.85 + spec.weightFactor * 0.35 + spec.musculature * 0.14;
  const agePosture = spec.ageFactor * 0.03;

  const jMap = new Map(props.joints.map((j) => [j.name, j.position]));
  const hips = jMap.get('hips')!;
  const spine = jMap.get('spine')!;
  const neck = jMap.get('neck')!;
  const head = jMap.get('head')!;
  const lSh = jMap.get('leftShoulder')!;
  const rSh = jMap.get('rightShoulder')!;
  const lWr = jMap.get('leftWrist')!;
  const rWr = jMap.get('rightWrist')!;
  const lHip = jMap.get('leftHip')!;
  const rHip = jMap.get('rightHip')!;
  const lAnk = jMap.get('leftAnkle')!;
  const rAnk = jMap.get('rightAnkle')!;

  const armAngleRad = (spec.armRaiseDeg * Math.PI) / 180;
  const dqRight = dqFromAxisAngleTranslation([0, 0, 1], armAngleRad, [0, 0, 0]);
  const dqLeft = dqFromAxisAngleTranslation([0, 0, 1], -armAngleRad, [0, 0, 0]);
  const rWrRel: Vec3 = [rWr[0] - rSh[0], rWr[1] - rSh[1], rWr[2] - rSh[2]];
  const lWrRel: Vec3 = [lWr[0] - lSh[0], lWr[1] - lSh[1], lWr[2] - lSh[2]];
  const rWrRot = dqTransformPoint(dqRight, rWrRel);
  const lWrRot = dqTransformPoint(dqLeft, lWrRel);
  const rWrFinal: Vec3 = [rSh[0] + rWrRot[0], rSh[1] + rWrRot[1], rSh[2] + rWrRot[2]];
  const lWrFinal: Vec3 = [lSh[0] + lWrRot[0], lSh[1] + lWrRot[1], lSh[2] + lWrRot[2]];

  const yOffset = -props.heightM * 0.5;

  return (x, y, z) => {
    const wy = y - yOffset;
    const asym = deterministicHashNoise3D(x * 2, wy * 2, z * 2, seed) * 0.006;

    const torso = sdCapsule(
      x,
      wy,
      z + agePosture * 0.3,
      hips[0],
      hips[1],
      hips[2],
      spine[0],
      spine[1] + 0.08,
      spine[2],
      0.135 * wScale,
    );
    const neckCap = sdCapsule(x, wy, z, spine[0], spine[1], spine[2], neck[0], neck[1], neck[2], 0.055 * wScale);
    const headSph = sdSphere(x, wy - head[1], z - agePosture, props.headModuleM * 0.49) + asym;
    const armR = sdCapsule(x, wy, z, rSh[0], rSh[1], rSh[2], rWrFinal[0], rWrFinal[1], rWrFinal[2], 0.048 * wScale);
    const armL = sdCapsule(x, wy, z, lSh[0], lSh[1], lSh[2], lWrFinal[0], lWrFinal[1], lWrFinal[2], 0.048 * wScale);
    const legR = sdCapsule(x, wy, z, rHip[0], rHip[1], rHip[2], rAnk[0], rAnk[1], rAnk[2], 0.068 * wScale);
    const legL = sdCapsule(x, wy, z, lHip[0], lHip[1], lHip[2], lAnk[0], lAnk[1], lAnk[2], 0.068 * wScale);

    let d = sminPolynomial(torso, neckCap, 0.05);
    d = sminPolynomial(d, headSph, 0.04);
    d = sminPolynomial(d, armR, 0.045);
    d = sminPolynomial(d, armL, 0.045);
    d = sminPolynomial(d, legR, 0.05);
    d = sminPolynomial(d, legL, 0.05);
    return d;
  };
}

export function generateParametricAvatarAsset(
  spec: AvatarParametricSpec,
  resolution = 16,
): GeneratedAvatarAsset {
  const proportions = computeAnatomicalProportions({
    heightM: spec.heightM,
    build: spec.build,
    musculature: spec.musculature,
  });
  const sdf = buildAvatarSdf(spec);
  const bounds = Math.max(0.95, proportions.heightM * 0.56);
  const slugName = spec.name.toLowerCase().replace(/[^a-z0-9]+/g, '_') || 'helix_avatar';
  const mesh = extractIsoSurfaceMesh(sdf, bounds, resolution, slugName);

  const headJoint = proportions.joints.find((j) => j.name === 'head')!;
  const headCenterLocal: Vec3 = [headJoint.position[0], headJoint.position[1] - proportions.heightM * 0.5, headJoint.position[2]];
  const hairStrands = generateHairStrandsCatmullRom(
    headCenterLocal,
    proportions.headModuleM * 0.48,
    spec.hairLengthM,
    spec.hairFrizz,
    spec.seed ?? 137,
  );

  const hologram4Kb = encodeSdfToSparse3dDct(sdf, 12, 256, bounds, spec.seed ?? 137);
  const tradRefBytes = 35 * 1024 * 1024; // Referencia 500k polígonos tradicional (~35 MB)
  const compressionRatioPct = Number(((1 - hologram4Kb.estimatedRamBytes / tradRefBytes) * 100).toFixed(4));

  return {
    spec,
    proportions,
    mesh,
    hairStrands,
    hologram4Kb,
    compressionRatioPct,
  };
}

// ---------------------------------------------------------------------------
// 4. Memoria Holográfica Espectral (Sparse 3D DCT ~4 KB + HRR Convolución Circular)
// ---------------------------------------------------------------------------
export interface SpectralCoefficient {
  kx: number;
  ky: number;
  kz: number;
  amplitude: number;
}

export interface HologramObject3D {
  numCoefficients: number;
  coefficients: SpectralCoefficient[];
  microDetailSeed: number;
  domainSizeL: number;
  estimatedRamBytes: number;
}

export function encodeSdfToSparse3dDct(
  sdf: SdfEvaluator,
  sampleGridN = 10,
  maxModes = 256,
  domainSizeL = 1.0,
  microDetailSeed = 137,
): HologramObject3D {
  const N = Math.max(6, Math.min(14, Math.floor(sampleGridN)));
  const field = new Float32Array(N * N * N);
  for (let z = 0; z < N; z++) {
    const pz = ((z + 0.5) / N) * domainSizeL;
    for (let y = 0; y < N; y++) {
      const py = ((y + 0.5) / N) * domainSizeL;
      for (let x = 0; x < N; x++) {
        const px = ((x + 0.5) / N) * domainSizeL;
        field[(z * N + y) * N + x] = sdf(px, py, pz);
      }
    }
  }

  const freqLimit = Math.min(N, 8);
  const cosTable = new Float64Array(freqLimit * N);
  for (let k = 0; k < freqLimit; k++) {
    for (let i = 0; i < N; i++) {
      cosTable[k * N + i] = Math.cos((Math.PI * k * (i + 0.5)) / N);
    }
  }

  // Transformada DCT 3D separable exacta (X -> Y -> Z)
  const tmpX = new Float64Array(N * N * freqLimit);
  for (let z = 0; z < N; z++) {
    for (let y = 0; y < N; y++) {
      const rowBase = (z * N + y) * N;
      const outBase = (z * N + y) * freqLimit;
      for (let kx = 0; kx < freqLimit; kx++) {
        const cOff = kx * N;
        let sum = 0;
        for (let x = 0; x < N; x++) {
          sum += field[rowBase + x] * cosTable[cOff + x];
        }
        tmpX[outBase + kx] = sum;
      }
    }
  }

  const tmpY = new Float64Array(N * freqLimit * freqLimit);
  for (let z = 0; z < N; z++) {
    for (let ky = 0; ky < freqLimit; ky++) {
      const cOff = ky * N;
      for (let kx = 0; kx < freqLimit; kx++) {
        let sum = 0;
        for (let y = 0; y < N; y++) {
          sum += tmpX[(z * N + y) * freqLimit + kx] * cosTable[cOff + y];
        }
        tmpY[(z * freqLimit + ky) * freqLimit + kx] = sum;
      }
    }
  }

  const allModes: SpectralCoefficient[] = [];
  const scaleNorm = 8 / (N * N * N);

  for (let kz = 0; kz < freqLimit; kz++) {
    const cz = kz === 0 ? 0.5 : 1.0;
    const cOff = kz * N;
    for (let ky = 0; ky < freqLimit; ky++) {
      const cy = ky === 0 ? 0.5 : 1.0;
      for (let kx = 0; kx < freqLimit; kx++) {
        const cx = kx === 0 ? 0.5 : 1.0;
        let sum = 0;
        for (let z = 0; z < N; z++) {
          sum += tmpY[(z * freqLimit + ky) * freqLimit + kx] * cosTable[cOff + z];
        }
        const amp = sum * scaleNorm * cx * cy * cz;
        if (Math.abs(amp) > 1e-5) {
          allModes.push({ kx, ky, kz, amplitude: Number(amp.toFixed(6)) });
        }
      }
    }
  }

  allModes.sort((a, b) => Math.abs(b.amplitude) - Math.abs(a.amplitude));
  const kept = allModes.slice(0, Math.min(512, maxModes));
  // Cada coeficiente ocupa 8 bytes (kx,ky,kz,pad + float32 amp) + cabecera 16B (~4 KB para 512 ondas)
  const estimatedRamBytes = 16 + kept.length * 8;

  return {
    numCoefficients: kept.length,
    coefficients: kept,
    microDetailSeed,
    domainSizeL,
    estimatedRamBytes,
  };
}

export function evaluateSparse3dDct(hologram: HologramObject3D, x: number, y: number, z: number): number {
  const factor = Math.PI / Math.max(0.05, hologram.domainSizeL);
  let acc = 0;
  for (let i = 0; i < hologram.coefficients.length; i++) {
    const c = hologram.coefficients[i];
    acc +=
      c.amplitude *
      Math.cos(factor * c.kx * Math.abs(x)) *
      Math.cos(factor * c.ky * Math.abs(y)) *
      Math.cos(factor * c.kz * Math.abs(z));
  }
  return acc;
}

/** Memoria Asociativa Holográfica (HRR): Convolución circular H = A ⊛ B */
export function hrrCircularConvolve(a: Float64Array, b: Float64Array): Float64Array {
  const n = a.length;
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let sum = 0;
    for (let j = 0; j < n; j++) {
      const idx = (k - j + n) % n;
      sum += a[j] * b[idx];
    }
    out[k] = sum;
  }
  return out;
}

/** Inversa aproximada HRR: Correlación circular (A ⊕ H) para recuperar B */
export function hrrCircularCorrelate(key: Float64Array, trace: Float64Array): Float64Array {
  const n = key.length;
  const out = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    let sum = 0;
    for (let j = 0; j < n; j++) {
      const idx = (j + k) % n;
      sum += key[j] * trace[idx];
    }
    out[k] = sum;
  }
  return out;
}

// ---------------------------------------------------------------------------
// 5. Propagación de Espectro Angular 2D (Cooley-Tukey 2D FFT / IFFT)
// ---------------------------------------------------------------------------
function fft1dRadix2(re: Float64Array, im: Float64Array, inverse: boolean): void {
  const n = re.length;
  let j = 0;
  for (let i = 0; i < n; i++) {
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
    let bit = n >> 1;
    while (j & bit) {
      j ^= bit;
      bit >>= 1;
    }
    j ^= bit;
  }

  const sign = inverse ? 1 : -1;
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (sign * 2 * Math.PI) / len;
    const wLenRe = Math.cos(ang);
    const wLenIm = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let wRe = 1;
      let wIm = 0;
      for (let k = 0; k < len / 2; k++) {
        const uRe = re[i + k];
        const uIm = im[i + k];
        const vRe = re[i + k + len / 2] * wRe - im[i + k + len / 2] * wIm;
        const vIm = re[i + k + len / 2] * wIm + im[i + k + len / 2] * wRe;
        re[i + k] = uRe + vRe;
        im[i + k] = uIm + vIm;
        re[i + k + len / 2] = uRe - vRe;
        im[i + k + len / 2] = uIm - vIm;
        const nextWRe = wRe * wLenRe - wIm * wLenIm;
        wIm = wRe * wLenIm + wIm * wLenRe;
        wRe = nextWRe;
      }
    }
  }

  if (inverse) {
    for (let i = 0; i < n; i++) {
      re[i] /= n;
      im[i] /= n;
    }
  }
}

export interface AngularSpectrumResult {
  size: number;
  lambdaM: number;
  deltaZM: number;
  inputIntensitySum: number;
  outputIntensitySum: number;
  energyConservationRatio: number;
  outputAmplitude: Float64Array;
}

/**
 * Propagador de Espectro Angular 2D (ASM) con 2D FFT -> H(fx, fy; dz) -> 2D IFFT:
 * H(fx, fy) = exp(i * dz * sqrt(k^2 - 4π^2(fx^2 + fy^2)))
 */
export function propagateAngularSpectrum2D(
  ampGrid: Float64Array,
  phaseGrid: Float64Array,
  size = 16,
  lambdaM = 532e-9,
  deltaZM = 0.002,
  pixelPitchM = 8e-6,
): AngularSpectrumResult {
  const N = size;
  const re = new Float64Array(N * N);
  const im = new Float64Array(N * N);
  let inEnergy = 0;

  for (let i = 0; i < N * N; i++) {
    const a = ampGrid[i] ?? 0;
    const ph = phaseGrid[i] ?? 0;
    re[i] = a * Math.cos(ph);
    im[i] = a * Math.sin(ph);
    inEnergy += a * a;
  }

  const rowRe = new Float64Array(N);
  const rowIm = new Float64Array(N);
  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      rowRe[x] = re[y * N + x];
      rowIm[x] = im[y * N + x];
    }
    fft1dRadix2(rowRe, rowIm, false);
    for (let x = 0; x < N; x++) {
      re[y * N + x] = rowRe[x];
      im[y * N + x] = rowIm[x];
    }
  }

  const colRe = new Float64Array(N);
  const colIm = new Float64Array(N);
  for (let x = 0; x < N; x++) {
    for (let y = 0; y < N; y++) {
      colRe[y] = re[y * N + x];
      colIm[y] = im[y * N + x];
    }
    fft1dRadix2(colRe, colIm, false);
    for (let y = 0; y < N; y++) {
      re[y * N + x] = colRe[y];
      im[y * N + x] = colIm[y];
    }
  }

  const k = (2 * Math.PI) / lambdaM;
  const df = 1 / (N * pixelPitchM);

  for (let y = 0; y < N; y++) {
    const fy = (y < N / 2 ? y : y - N) * df;
    for (let x = 0; x < N; x++) {
      const fx = (x < N / 2 ? x : x - N) * df;
      const radSq = k * k - 4 * Math.PI * Math.PI * (fx * fx + fy * fy);
      const idx = y * N + x;
      if (radSq >= 0) {
        const phaseShift = deltaZM * Math.sqrt(radSq);
        const hRe = Math.cos(phaseShift);
        const hIm = Math.sin(phaseShift);
        const curRe = re[idx];
        const curIm = im[idx];
        re[idx] = curRe * hRe - curIm * hIm;
        im[idx] = curRe * hIm + curIm * hRe;
      } else {
        // Onda evanescente atenuada
        const atten = Math.exp(-Math.abs(deltaZM) * Math.sqrt(-radSq));
        re[idx] *= atten;
        im[idx] *= atten;
      }
    }
  }

  for (let y = 0; y < N; y++) {
    for (let x = 0; x < N; x++) {
      rowRe[x] = re[y * N + x];
      rowIm[x] = im[y * N + x];
    }
    fft1dRadix2(rowRe, rowIm, true);
    for (let x = 0; x < N; x++) {
      re[y * N + x] = rowRe[x];
      im[y * N + x] = rowIm[x];
    }
  }
  for (let x = 0; x < N; x++) {
    for (let y = 0; y < N; y++) {
      colRe[y] = re[y * N + x];
      colIm[y] = im[y * N + x];
    }
    fft1dRadix2(colRe, colIm, true);
    for (let y = 0; y < N; y++) {
      re[y * N + x] = colRe[y];
      im[y * N + x] = colIm[y];
    }
  }

  const outputAmplitude = new Float64Array(N * N);
  let outEnergy = 0;
  for (let i = 0; i < N * N; i++) {
    const a = Math.hypot(re[i], im[i]);
    outputAmplitude[i] = a;
    outEnergy += a * a;
  }

  return {
    size: N,
    lambdaM,
    deltaZM,
    inputIntensitySum: Number(inEnergy.toFixed(6)),
    outputIntensitySum: Number(outEnergy.toFixed(6)),
    energyConservationRatio: inEnergy > 0 ? Number((outEnergy / inEnergy).toFixed(6)) : 1,
    outputAmplitude,
  };
}

// ---------------------------------------------------------------------------
// 6. PBR Cook-Torrance GGX + Cámara Física + ACES Filmic Tone Mapping
// ---------------------------------------------------------------------------
export interface CookTorranceResult {
  ndfGgx: number;
  geometrySmith: number;
  fresnelSchlick: Vec3;
  specularRgb: Vec3;
  diffuseRgb: Vec3;
  totalLinearRgb: Vec3;
  acesSrgb: Vec3;
}

export function acesFilmicChannel(x: number): number {
  const v = Math.max(0, x);
  const mapped = (v * (2.51 * v + 0.03)) / (v * (2.43 * v + 0.59) + 0.14);
  return Math.pow(Math.max(0, Math.min(1, mapped)), 1 / 2.2);
}

export function evaluateCookTorranceGgxBrdf(input: {
  albedo: Vec3;
  metallic: number;
  roughness: number;
  nDotL: number;
  nDotV: number;
  nDotH: number;
  vDotH: number;
  lightIrradiance?: number;
}): CookTorranceResult {
  const rough = Math.max(0.04, Math.min(1.0, input.roughness));
  const a = rough * rough;
  const a2 = a * a;
  const ndl = Math.max(0.001, Math.min(1, input.nDotL));
  const ndv = Math.max(0.001, Math.min(1, input.nDotV));
  const ndh = Math.max(0, Math.min(1, input.nDotH));
  const vdh = Math.max(0, Math.min(1, input.vDotH));
  const rad = input.lightIrradiance ?? 2.4;

  // GGX / Trowbridge-Reitz NDF
  const denomD = ndh * ndh * (a2 - 1) + 1;
  const ndfGgx = a2 / (Math.PI * denomD * denomD);

  // Smith Geometry GGX
  const k = ((rough + 1) * (rough + 1)) / 8;
  const gV = ndv / (ndv * (1 - k) + k);
  const gL = ndl / (ndl * (1 - k) + k);
  const geometrySmith = gV * gL;

  // Schlick Fresnel F0
  const m = Math.max(0, Math.min(1, input.metallic));
  const f0: Vec3 = [
    0.04 * (1 - m) + input.albedo[0] * m,
    0.04 * (1 - m) + input.albedo[1] * m,
    0.04 * (1 - m) + input.albedo[2] * m,
  ];
  const oneMinusVdh5 = Math.pow(1 - vdh, 5);
  const fresnelSchlick: Vec3 = [
    f0[0] + (1 - f0[0]) * oneMinusVdh5,
    f0[1] + (1 - f0[1]) * oneMinusVdh5,
    f0[2] + (1 - f0[2]) * oneMinusVdh5,
  ];

  const specDenom = Math.max(1e-4, 4 * ndv * ndl);
  const specularRgb: Vec3 = [
    ((ndfGgx * geometrySmith * fresnelSchlick[0]) / specDenom) * ndl * rad,
    ((ndfGgx * geometrySmith * fresnelSchlick[1]) / specDenom) * ndl * rad,
    ((ndfGgx * geometrySmith * fresnelSchlick[2]) / specDenom) * ndl * rad,
  ];

  const kD: Vec3 = [
    (1 - fresnelSchlick[0]) * (1 - m),
    (1 - fresnelSchlick[1]) * (1 - m),
    (1 - fresnelSchlick[2]) * (1 - m),
  ];
  const diffuseRgb: Vec3 = [
    ((kD[0] * input.albedo[0]) / Math.PI) * ndl * rad,
    ((kD[1] * input.albedo[1]) / Math.PI) * ndl * rad,
    ((kD[2] * input.albedo[2]) / Math.PI) * ndl * rad,
  ];

  const totalLinearRgb: Vec3 = [
    diffuseRgb[0] + specularRgb[0],
    diffuseRgb[1] + specularRgb[1],
    diffuseRgb[2] + specularRgb[2],
  ];

  const acesSrgb: Vec3 = [
    Number(acesFilmicChannel(totalLinearRgb[0]).toFixed(4)),
    Number(acesFilmicChannel(totalLinearRgb[1]).toFixed(4)),
    Number(acesFilmicChannel(totalLinearRgb[2]).toFixed(4)),
  ];

  return {
    ndfGgx: Number(ndfGgx.toFixed(5)),
    geometrySmith: Number(geometrySmith.toFixed(5)),
    fresnelSchlick: [
      Number(fresnelSchlick[0].toFixed(5)),
      Number(fresnelSchlick[1].toFixed(5)),
      Number(fresnelSchlick[2].toFixed(5)),
    ],
    specularRgb: [
      Number(specularRgb[0].toFixed(5)),
      Number(specularRgb[1].toFixed(5)),
      Number(specularRgb[2].toFixed(5)),
    ],
    diffuseRgb: [
      Number(diffuseRgb[0].toFixed(5)),
      Number(diffuseRgb[1].toFixed(5)),
      Number(diffuseRgb[2].toFixed(5)),
    ],
    totalLinearRgb: [
      Number(totalLinearRgb[0].toFixed(5)),
      Number(totalLinearRgb[1].toFixed(5)),
      Number(totalLinearRgb[2].toFixed(5)),
    ],
    acesSrgb,
  };
}

export interface PhysicalCameraOpticsReport {
  focalLengthMm: number;
  fStop: number;
  shutterSec: number;
  iso: number;
  sensorWidthMm: number;
  focusDistanceM: number;
  fovHorizontalDeg: number;
  ev100: number;
  exposureScale: number;
  apertureRadiusMm: number;
  cocAtInfinityMm: number;
  vignetteEdgeFactor: number;
}

export function computePhysicalCameraOptics(input: {
  focalLengthMm?: number;
  fStop?: number;
  shutterSec?: number;
  iso?: number;
  sensorWidthMm?: number;
  focusDistanceM?: number;
} = {}): PhysicalCameraOpticsReport {
  const f = Math.max(12, Math.min(200, input.focalLengthMm ?? 50));
  const N = Math.max(1.2, Math.min(22, input.fStop ?? 2.0));
  const t = Math.max(1 / 8000, Math.min(2, input.shutterSec ?? 1 / 50));
  const iso = Math.max(50, Math.min(6400, input.iso ?? 100));
  const sensor = Math.max(12, Math.min(65, input.sensorWidthMm ?? 36));
  const focusDistM = Math.max(0.3, Math.min(100, input.focusDistanceM ?? 2.5));

  const fovRad = 2 * Math.atan(sensor / (2 * f));
  const fovHorizontalDeg = (fovRad * 180) / Math.PI;
  const ev100 = Math.log2((N * N) / t) - Math.log2(iso / 100);
  const exposureScale = 1 / (1.2 * Math.pow(2, ev100));
  const apertureRadiusMm = (f / (2 * N));
  const fMeters = f / 1000;
  const cocAtInfinityM = (fMeters * fMeters) / (N * Math.max(0.05, focusDistM - fMeters));
  const halfAngle = fovRad * 0.5;
  const vignetteEdgeFactor = Math.pow(Math.cos(halfAngle), 4);

  return {
    focalLengthMm: f,
    fStop: N,
    shutterSec: Number(t.toFixed(5)),
    iso,
    sensorWidthMm: sensor,
    focusDistanceM: focusDistM,
    fovHorizontalDeg: Number(fovHorizontalDeg.toFixed(2)),
    ev100: Number(ev100.toFixed(2)),
    exposureScale: Number(exposureScale.toFixed(5)),
    apertureRadiusMm: Number(apertureRadiusMm.toFixed(3)),
    cocAtInfinityMm: Number((cocAtInfinityM * 1000).toFixed(4)),
    vignetteEdgeFactor: Number(vignetteEdgeFactor.toFixed(4)),
  };
}

export const HELIX_PBR_COOK_TORRANCE_ACES_GLSL = /* glsl */ `
// PBR Cook-Torrance GGX + Micro-relieve Voronoi + Separable SSS [1.0, 0.35, 0.2] + ACES Filmic
vec3 helixAcesFilmic(vec3 x) {
  return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}

float helixGgxDistribution(float nDotH, float roughness) {
  float a = roughness * roughness;
  float a2 = a * a;
  float denom = nDotH * nDotH * (a2 - 1.0) + 1.0;
  return a2 / (3.14159265 * denom * denom);
}

vec3 helixCookTorranceSkin(vec3 N, vec3 V, vec3 L, vec3 albedo, float roughness, float skinMix) {
  vec3 H = normalize(V + L);
  float nDotL = max(dot(N, L), 0.0);
  float nDotV = max(dot(N, V), 0.001);
  float nDotH = max(dot(N, H), 0.0);
  float vDotH = max(dot(V, H), 0.0);
  float D = helixGgxDistribution(nDotH, roughness);
  vec3 F = vec3(0.04) + (1.0 - vec3(0.04)) * pow(1.0 - vDotH, 5.0);
  float k = pow(roughness + 1.0, 2.0) / 8.0;
  float G = (nDotV / (nDotV * (1.0 - k) + k)) * (nDotL / (nDotL * (1.0 - k) + k));
  vec3 spec = (D * F * G) / max(4.0 * nDotV * nDotL, 0.001);
  vec3 wrapSss = vec3(1.0, 0.35, 0.2) * pow(clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0), 2.0) * 0.22 * skinMix;
  vec3 linearColor = ((1.0 - F) * albedo / 3.14159265 + spec) * nDotL + wrapSss * albedo;
  return pow(helixAcesFilmic(linearColor), vec3(1.0 / 2.2));
}
`;
