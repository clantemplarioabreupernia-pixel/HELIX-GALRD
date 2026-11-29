import { ProceduralMeshData } from './helixProceduralHyperEngine';

export interface GlbExportOptions {
  baseColorRgba?: [number, number, number, number];
  metallic?: number;
  roughness?: number;
  includeSkeletonAnim?: boolean;
  materialName?: string;
}

function alignTo4(n: number): number {
  return (n + 3) & ~3;
}

/**
 * Empaqueta cualquier malla procedural HELIX en un contenedor binario estricto
 * glTF 2.0 (.glb) compatible con Roblox Studio, Unreal Engine 5, Blender y Khronos Validator.
 * Incluye bounds exactos [min, max] en POSITION, material PBR, skinning de 2 huesos
 * (JOINTS_0 / WEIGHTS_0 / inverseBindMatrices) y pista de animación armónica.
 */
export function exportMeshToGlbBinary(
  mesh: ProceduralMeshData,
  options: GlbExportOptions = {},
): Uint8Array {
  const vertexCount = Math.max(0, mesh.vertexCount);
  const indexCount = mesh.indices.length;

  const baseColor = options.baseColorRgba ?? [0.78, 0.62, 0.34, 1.0];
  const metallic = Math.max(0, Math.min(1, options.metallic ?? 0.35));
  const roughness = Math.max(0.04, Math.min(1, options.roughness ?? 0.42));
  const includeSkinAnim = options.includeSkeletonAnim !== false && vertexCount > 0;
  const materialName = options.materialName || 'Material_Helix_PBR';

  // Calcular bounds min/max exactos (obligatorio por especificación glTF 2.0 para POSITION)
  let minX = Infinity;
  let minY = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < vertexCount; i++) {
    const o = i * 3;
    const x = mesh.vertices[o];
    const y = mesh.vertices[o + 1];
    const z = mesh.vertices[o + 2];
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (z < minZ) minZ = z;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
    if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) {
    minX = 0;
    minY = 0;
    minZ = 0;
    maxX = 0;
    maxY = 0;
    maxZ = 0;
  }

  const posBytesLen = vertexCount * 3 * 4;
  const normBytesLen = vertexCount * 3 * 4;
  const useUint32Indices = vertexCount > 65535;
  const idxBytesRaw = indexCount * (useUint32Indices ? 4 : 2);
  const idxBytesAligned = alignTo4(idxBytesRaw);

  const jointsBytesAligned = includeSkinAnim ? alignTo4(vertexCount * 4) : 0; // VEC4 UNSIGNED_BYTE
  const weightsBytesAligned = includeSkinAnim ? vertexCount * 4 * 4 : 0; // VEC4 FLOAT
  const ibmBytesLen = includeSkinAnim ? 2 * 16 * 4 : 0; // 2 matrices 4x4 FLOAT
  const animTimesBytesLen = includeSkinAnim ? 3 * 4 : 0; // 3 keyframes FLOAT
  const animRotsBytesLen = includeSkinAnim ? 3 * 4 * 4 : 0; // 3 quaternions VEC4 FLOAT

  const offsetPos = 0;
  const offsetNorm = offsetPos + posBytesLen;
  const offsetIdx = offsetNorm + normBytesLen;
  const offsetJoints = offsetIdx + idxBytesAligned;
  const offsetWeights = offsetJoints + jointsBytesAligned;
  const offsetIbm = offsetWeights + weightsBytesAligned;
  const offsetAnimTime = offsetIbm + ibmBytesLen;
  const offsetAnimRot = offsetAnimTime + animTimesBytesLen;
  const binTotalLen = alignTo4(offsetAnimRot + animRotsBytesLen);

  const binBuf = new Uint8Array(binTotalLen);
  const binView = new DataView(binBuf.buffer);

  // 1. POSITION + NORMAL (little-endian)
  for (let i = 0; i < vertexCount * 3; i++) {
    binView.setFloat32(offsetPos + i * 4, mesh.vertices[i] ?? 0, true);
    binView.setFloat32(offsetNorm + i * 4, mesh.normals[i] ?? 0, true);
  }

  // 2. INDICES (UINT16 o UINT32 según cantidad de vértices)
  for (let i = 0; i < indexCount; i++) {
    const idxVal = mesh.indices[i] ?? 0;
    if (useUint32Indices) {
      binView.setUint32(offsetIdx + i * 4, idxVal, true);
    } else {
      binView.setUint16(offsetIdx + i * 2, idxVal, true);
    }
  }

  // 3. JOINTS_0, WEIGHTS_0, InverseBindMatrices & Animation Keyframes
  const heightSpan = Math.max(1e-4, maxY - minY);
  if (includeSkinAnim) {
    for (let i = 0; i < vertexCount; i++) {
      const jOff = offsetJoints + i * 4;
      binBuf[jOff] = 0;
      binBuf[jOff + 1] = 1;
      binBuf[jOff + 2] = 0;
      binBuf[jOff + 3] = 0;

      const py = mesh.vertices[i * 3 + 1];
      const t = Math.max(0, Math.min(1, (py - minY) / heightSpan));
      const w1 = t * 0.75;
      const w0 = 1.0 - w1;
      const wOff = offsetWeights + i * 16;
      binView.setFloat32(wOff, w0, true);
      binView.setFloat32(wOff + 4, w1, true);
      binView.setFloat32(wOff + 8, 0, true);
      binView.setFloat32(wOff + 12, 0, true);
    }

    // Matrices inversas de enlace (2 huesos: raíz en [0,0,0], superior desplazado -0.8*heightSpan en Y)
    const upperOffsetY = -(minY + heightSpan * 0.55);
    const mat0 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const mat1 = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, upperOffsetY, 0, 1];
    for (let m = 0; m < 16; m++) {
      binView.setFloat32(offsetIbm + m * 4, mat0[m], true);
      binView.setFloat32(offsetIbm + 64 + m * 4, mat1[m], true);
    }

    // Keyframes de rotación armónica suave sobre el nodo superior
    const times = [0.0, 0.5, 1.0];
    for (let k = 0; k < 3; k++) {
      binView.setFloat32(offsetAnimTime + k * 4, times[k], true);
    }
    const halfAngle = 0.08;
    const sinA = Math.sin(halfAngle);
    const cosA = Math.cos(halfAngle);
    const quats = [
      0, 0, 0, 1,
      0, sinA, 0, cosA,
      0, 0, 0, 1,
    ];
    for (let q = 0; q < quats.length; q++) {
      binView.setFloat32(offsetAnimRot + q * 4, quats[q], true);
    }
  }

  const bufferViews: Array<Record<string, unknown>> = [
    { buffer: 0, byteOffset: offsetPos, byteLength: posBytesLen, target: 34962 },
    { buffer: 0, byteOffset: offsetNorm, byteLength: normBytesLen, target: 34962 },
    { buffer: 0, byteOffset: offsetIdx, byteLength: idxBytesRaw, target: 34963 },
  ];

  const accessors: Array<Record<string, unknown>> = [
    {
      bufferView: 0,
      componentType: 5126,
      count: vertexCount,
      type: 'VEC3',
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    },
    {
      bufferView: 1,
      componentType: 5126,
      count: vertexCount,
      type: 'VEC3',
    },
    {
      bufferView: 2,
      componentType: useUint32Indices ? 5125 : 5123,
      count: indexCount,
      type: 'SCALAR',
    },
  ];

  const attributes: Record<string, number> = {
    POSITION: 0,
    NORMAL: 1,
  };

  if (includeSkinAnim) {
    bufferViews.push(
      { buffer: 0, byteOffset: offsetJoints, byteLength: vertexCount * 4, target: 34962 },
      { buffer: 0, byteOffset: offsetWeights, byteLength: weightsBytesAligned, target: 34962 },
      { buffer: 0, byteOffset: offsetIbm, byteLength: ibmBytesLen },
      { buffer: 0, byteOffset: offsetAnimTime, byteLength: animTimesBytesLen },
      { buffer: 0, byteOffset: offsetAnimRot, byteLength: animRotsBytesLen },
    );
    accessors.push(
      { bufferView: 3, componentType: 5121, count: vertexCount, type: 'VEC4' },
      { bufferView: 4, componentType: 5126, count: vertexCount, type: 'VEC4' },
      { bufferView: 5, componentType: 5126, count: 2, type: 'MAT4' },
      { bufferView: 6, componentType: 5126, count: 3, type: 'SCALAR', min: [0.0], max: [1.0] },
      { bufferView: 7, componentType: 5126, count: 3, type: 'VEC4' },
    );
    attributes.JOINTS_0 = 3;
    attributes.WEIGHTS_0 = 4;
  }

  const jointTopY = Number((minY + heightSpan * 0.55).toFixed(4));
  const gltfJson: Record<string, unknown> = {
    asset: {
      version: '2.0',
      generator: 'HELIX Universal Procedural Engine (.glb)',
    },
    scene: 0,
    scenes: [{ nodes: includeSkinAnim ? [0, 1] : [0] }],
    nodes: includeSkinAnim
      ? [
          { name: mesh.name || 'HelixMesh', mesh: 0, skin: 0 },
          { name: 'Hueso_Raiz', children: [2] },
          { name: 'Hueso_Superior', translation: [0.0, jointTopY, 0.0] },
        ]
      : [{ name: mesh.name || 'HelixMesh', mesh: 0 }],
    materials: [
      {
        name: materialName,
        pbrMetallicRoughness: {
          baseColorFactor: baseColor,
          metallicFactor: metallic,
          roughnessFactor: roughness,
        },
      },
    ],
    meshes: [
      {
        name: mesh.name || 'HelixMesh',
        primitives: [
          {
            attributes,
            indices: 2,
            material: 0,
          },
        ],
      },
    ],
    buffers: [{ byteLength: binTotalLen }],
    bufferViews,
    accessors,
  };

  if (includeSkinAnim) {
    gltfJson.skins = [
      {
        inverseBindMatrices: 5,
        joints: [1, 2],
        skeleton: 1,
      },
    ];
    gltfJson.animations = [
      {
        name: 'Helix_Harmonic_Motion',
        channels: [
          {
            sampler: 0,
            target: { node: 2, path: 'rotation' },
          },
        ],
        samplers: [
          {
            input: 6,
            interpolation: 'LINEAR',
            output: 7,
          },
        ],
      },
    ];
  }

  const encoder = new TextEncoder();
  const rawJsonBytes = encoder.encode(JSON.stringify(gltfJson));
  const paddedJsonLen = alignTo4(rawJsonBytes.length);
  const jsonChunkBytes = new Uint8Array(paddedJsonLen);
  jsonChunkBytes.set(rawJsonBytes, 0);
  for (let i = rawJsonBytes.length; i < paddedJsonLen; i++) {
    jsonChunkBytes[i] = 0x20; // padding obligatorio con espacios ASCII
  }

  const totalGlbLen = 12 + 8 + paddedJsonLen + 8 + binTotalLen;
  const glb = new Uint8Array(totalGlbLen);
  const view = new DataView(glb.buffer);

  // Header GLB (12 bytes)
  view.setUint32(0, 0x46546c67, true); // 'glTF'
  view.setUint32(4, 2, true); // version 2
  view.setUint32(8, totalGlbLen, true);

  // Chunk 0: JSON (0x4E4F534A)
  view.setUint32(12, paddedJsonLen, true);
  view.setUint32(16, 0x4e4f534a, true);
  glb.set(jsonChunkBytes, 20);

  // Chunk 1: BIN (0x004E4942)
  const binChunkOffset = 20 + paddedJsonLen;
  view.setUint32(binChunkOffset, binTotalLen, true);
  view.setUint32(binChunkOffset + 4, 0x004e4942, true);
  glb.set(binBuf, binChunkOffset + 8);

  return glb;
}
