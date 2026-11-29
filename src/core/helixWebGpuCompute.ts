/**
 * HELIX-OS · Motor GPU Paralelo WebGPU WGSL Compute + Fallback Vectorizado Float32Array
 * Ejecuta integración simpléctica de partículas biopíxel con vórtice Curl + amortiguamiento Kelvin-Voigt.
 * Informa con total transparencia si corrió en GPU WGSL real o en CPU Float32Array.
 */

import { createMulberry32 } from './helixExtendedLabEngines';

export const HELIX_BIOPIXEL_WGSL_COMPUTE = /* wgsl */ `
struct Params {
  count : u32,
  dt : f32,
  curlGain : f32,
  viscosityEta : f32,
};

struct Particle {
  posX : f32,
  posY : f32,
  velX : f32,
  velY : f32,
  stress : f32,
  energy : f32,
  pad0 : f32,
  pad1 : f32,
};

@group(0) @binding(0) var<uniform> params : Params;
@group(0) @binding(1) var<storage, read_write> particles : array<Particle>;

@compute @workgroup_size(64)
fn main(@builtin(global_invocation_id) gid : vec3<u32>) {
  let idx = gid.x;
  if (idx >= params.count) {
    return;
  }
  var p = particles[idx];
  let r2 = p.posX * p.posX + p.posY * p.posY + 0.04;
  let invR = inverseSqrt(r2);
  let fx = (-p.posY * params.curlGain) * invR - p.posX * 0.45;
  let fy = (p.posX * params.curlGain) * invR - p.posY * 0.45;

  let damp = max(0.0, 1.0 - params.viscosityEta * params.dt);
  p.velX = (p.velX + fx * params.dt) * damp;
  p.velY = (p.velY + fy * params.dt) * damp;
  p.posX = p.posX + p.velX * params.dt;
  p.posY = p.posY + p.velY * params.dt;
  p.stress = abs(fx) + abs(fy);
  p.energy = 0.5 * (p.velX * p.velX + p.velY * p.velY);

  particles[idx] = p;
}
`;

export interface WebGpuCapabilityProbe {
  supported: boolean;
  adapterLabel: string;
  reason: string;
  maxWorkgroupSize: number;
}

export interface ParallelComputeStepReport {
  executionBackend: 'WEBGPU_WGSL_COMPUTE' | 'CPU_FLOAT32_FALLBACK';
  adapterLabel: string;
  particleCount: number;
  workgroupsDispatched: number;
  substeps: number;
  durationMs: number;
  totalKineticEnergy: number;
  meanStress: number;
  maxSpeed: number;
  samplePositions: { x: number; y: number; stress: number }[];
}

interface GpuLikeBuffer {
  destroy(): void;
  getMappedRange(): ArrayBuffer;
  unmap(): void;
  mapAsync(mode: number): Promise<void>;
}

interface GpuLikeDevice {
  createShaderModule(desc: { code: string }): unknown;
  createBuffer(desc: { size: number; usage: number; mappedAtCreation?: boolean }): GpuLikeBuffer;
  createComputePipeline(desc: unknown): { getBindGroupLayout(idx: number): unknown };
  createBindGroup(desc: unknown): unknown;
  createCommandEncoder(): {
    beginComputePass(): {
      setPipeline(p: unknown): void;
      setBindGroup(idx: number, bg: unknown): void;
      dispatchWorkgroups(x: number): void;
      end(): void;
    };
    copyBufferToBuffer(src: GpuLikeBuffer, sOff: number, dst: GpuLikeBuffer, dOff: number, size: number): void;
    finish(): unknown;
  };
  queue: {
    writeBuffer(buf: GpuLikeBuffer, offset: number, data: ArrayBufferView): void;
    submit(cmds: unknown[]): void;
  };
  destroy(): void;
}

interface NavigatorWithGpu {
  gpu?: {
    requestAdapter(): Promise<{
      name?: string;
      info?: { architecture?: string; vendor?: string; description?: string };
      limits?: { maxComputeWorkgroupSizeX?: number };
      requestDevice(): Promise<GpuLikeDevice>;
    } | null>;
  };
}

export async function probeWebGpuCapability(): Promise<WebGpuCapabilityProbe> {
  if (typeof navigator === 'undefined') {
    return {
      supported: false,
      adapterLabel: 'Node.js / Headless',
      reason: 'Sin navegador gráfico; ejecutando respaldo SIMD Float32Array.',
      maxWorkgroupSize: 0,
    };
  }
  const nav = navigator as unknown as NavigatorWithGpu;
  if (!nav.gpu) {
    return {
      supported: false,
      adapterLabel: 'Navegador sin navigator.gpu',
      reason: 'WebGPU no habilitado en este contexto; usando respaldo CPU Float32Array.',
      maxWorkgroupSize: 0,
    };
  }
  try {
    const adapter = await nav.gpu.requestAdapter();
    if (!adapter) {
      return {
        supported: false,
        adapterLabel: 'Sin adaptador GPU disponible',
        reason: 'El runtime sandbox bloqueó el adaptador WebGPU; usando respaldo CPU Float32Array.',
        maxWorkgroupSize: 0,
      };
    }
    const label =
      adapter.info?.description ||
      adapter.info?.vendor ||
      adapter.name ||
      'Adaptador WebGPU activo';
    return {
      supported: true,
      adapterLabel: label,
      reason: 'WGSL Compute Shaders listos.',
      maxWorkgroupSize: adapter.limits?.maxComputeWorkgroupSizeX ?? 256,
    };
  } catch (err) {
    return {
      supported: false,
      adapterLabel: 'WebGPU bloqueado',
      reason: err instanceof Error ? err.message : 'Error inicializando WebGPU.',
      maxWorkgroupSize: 0,
    };
  }
}

export function stepParallelParticleComputeCpu(params: {
  particleCount: number;
  curlGain: number;
  viscosityEta: number;
  dtSec: number;
  substeps?: number;
  seed?: number;
}): ParallelComputeStepReport {
  const t0 = performance.now();
  const count = Math.max(64, Math.min(32768, Math.floor(params.particleCount)));
  const substeps = Math.max(1, Math.min(20, Math.floor(params.substeps ?? 4)));
  const dt = Math.max(0.001, Math.min(0.05, params.dtSec));
  const curlGain = params.curlGain;
  const damp = Math.max(0, 1 - params.viscosityEta * dt);

  const rng = createMulberry32(params.seed ?? 137);
  const stride = 8; // posX, posY, velX, velY, stress, energy, pad0, pad1
  const data = new Float32Array(count * stride);

  for (let i = 0; i < count; i++) {
    const off = i * stride;
    const angle = rng() * Math.PI * 2;
    const rad = 0.25 + rng() * 1.4;
    data[off + 0] = Math.cos(angle) * rad;
    data[off + 1] = Math.sin(angle) * rad;
    data[off + 2] = -Math.sin(angle) * 0.25;
    data[off + 3] = Math.cos(angle) * 0.25;
  }

  for (let s = 0; s < substeps; s++) {
    for (let i = 0; i < count; i++) {
      const off = i * stride;
      const px = data[off + 0];
      const py = data[off + 1];
      const r2 = px * px + py * py + 0.04;
      const invR = 1 / Math.sqrt(r2);
      const fx = (-py * curlGain) * invR - px * 0.45;
      const fy = (px * curlGain) * invR - py * 0.45;

      const vx = (data[off + 2] + fx * dt) * damp;
      const vy = (data[off + 3] + fy * dt) * damp;
      data[off + 2] = vx;
      data[off + 3] = vy;
      data[off + 0] = px + vx * dt;
      data[off + 1] = py + vy * dt;
      data[off + 4] = Math.abs(fx) + Math.abs(fy);
      data[off + 5] = 0.5 * (vx * vx + vy * vy);
    }
  }

  let totalEnergy = 0;
  let sumStress = 0;
  let maxSpeed = 0;
  const samplePositions: { x: number; y: number; stress: number }[] = [];
  for (let i = 0; i < count; i++) {
    const off = i * stride;
    totalEnergy += data[off + 5];
    sumStress += data[off + 4];
    const spd = Math.hypot(data[off + 2], data[off + 3]);
    if (spd > maxSpeed) maxSpeed = spd;
    if (i < 48) {
      samplePositions.push({
        x: Number(data[off + 0].toFixed(3)),
        y: Number(data[off + 1].toFixed(3)),
        stress: Number(data[off + 4].toFixed(3)),
      });
    }
  }

  return {
    executionBackend: 'CPU_FLOAT32_FALLBACK',
    adapterLabel: 'Float32Array Vectorizado (Host)',
    particleCount: count,
    workgroupsDispatched: Math.ceil(count / 64),
    substeps,
    durationMs: Number((performance.now() - t0).toFixed(3)),
    totalKineticEnergy: Number(totalEnergy.toFixed(4)),
    meanStress: Number((sumStress / count).toFixed(4)),
    maxSpeed: Number(maxSpeed.toFixed(4)),
    samplePositions,
  };
}

export async function runParallelBiopixelComputeStep(params: {
  particleCount: number;
  curlGain: number;
  viscosityEta: number;
  dtSec: number;
  substeps?: number;
  seed?: number;
}): Promise<ParallelComputeStepReport> {
  const probe = await probeWebGpuCapability();
  if (!probe.supported || typeof navigator === 'undefined') {
    return stepParallelParticleComputeCpu(params);
  }

  const nav = navigator as unknown as NavigatorWithGpu;
  const count = Math.max(64, Math.min(32768, Math.floor(params.particleCount)));
  const substeps = Math.max(1, Math.min(20, Math.floor(params.substeps ?? 4)));
  const dt = Math.max(0.001, Math.min(0.05, params.dtSec));
  const workgroups = Math.ceil(count / 64);

  try {
    const t0 = performance.now();
    const adapter = await nav.gpu?.requestAdapter();
    if (!adapter) return stepParallelParticleComputeCpu(params);
    const device = await adapter.requestDevice();

    const rng = createMulberry32(params.seed ?? 137);
    const stride = 8;
    const initArr = new Float32Array(count * stride);
    for (let i = 0; i < count; i++) {
      const off = i * stride;
      const angle = rng() * Math.PI * 2;
      const rad = 0.25 + rng() * 1.4;
      initArr[off + 0] = Math.cos(angle) * rad;
      initArr[off + 1] = Math.sin(angle) * rad;
      initArr[off + 2] = -Math.sin(angle) * 0.25;
      initArr[off + 3] = Math.cos(angle) * 0.25;
    }

    // GPUBufferUsage flags: UNIFORM=0x40, STORAGE=0x80, COPY_SRC=0x04, COPY_DST=0x08, MAP_READ=0x01
    const uniformBuf = device.createBuffer({ size: 16, usage: 0x40 | 0x08 });
    const uView = new ArrayBuffer(16);
    new Uint32Array(uView, 0, 1)[0] = count;
    new Float32Array(uView, 4, 3).set([dt, params.curlGain, params.viscosityEta]);
    device.queue.writeBuffer(uniformBuf, 0, new Uint8Array(uView));

    const storageBuf = device.createBuffer({
      size: initArr.byteLength,
      usage: 0x80 | 0x04 | 0x08,
    });
    device.queue.writeBuffer(storageBuf, 0, initArr);

    const readBuf = device.createBuffer({
      size: initArr.byteLength,
      usage: 0x01 | 0x08,
    });

    const shaderModule = device.createShaderModule({ code: HELIX_BIOPIXEL_WGSL_COMPUTE });
    const pipeline = device.createComputePipeline({
      layout: 'auto',
      compute: { module: shaderModule, entryPoint: 'main' },
    });
    const bindGroup = device.createBindGroup({
      layout: pipeline.getBindGroupLayout(0),
      entries: [
        { binding: 0, resource: { buffer: uniformBuf } },
        { binding: 1, resource: { buffer: storageBuf } },
      ],
    });

    const encoder = device.createCommandEncoder();
    for (let s = 0; s < substeps; s++) {
      const pass = encoder.beginComputePass();
      pass.setPipeline(pipeline);
      pass.setBindGroup(0, bindGroup);
      pass.dispatchWorkgroups(workgroups);
      pass.end();
    }
    encoder.copyBufferToBuffer(storageBuf, 0, readBuf, 0, initArr.byteLength);
    device.queue.submit([encoder.finish()]);

    await readBuf.mapAsync(0x01);
    const outArr = new Float32Array(readBuf.getMappedRange().slice(0));
    readBuf.unmap();
    uniformBuf.destroy();
    storageBuf.destroy();
    readBuf.destroy();
    device.destroy();

    let totalEnergy = 0;
    let sumStress = 0;
    let maxSpeed = 0;
    const samplePositions: { x: number; y: number; stress: number }[] = [];
    for (let i = 0; i < count; i++) {
      const off = i * stride;
      totalEnergy += outArr[off + 5];
      sumStress += outArr[off + 4];
      const spd = Math.hypot(outArr[off + 2], outArr[off + 3]);
      if (spd > maxSpeed) maxSpeed = spd;
      if (i < 48) {
        samplePositions.push({
          x: Number(outArr[off + 0].toFixed(3)),
          y: Number(outArr[off + 1].toFixed(3)),
          stress: Number(outArr[off + 4].toFixed(3)),
        });
      }
    }

    return {
      executionBackend: 'WEBGPU_WGSL_COMPUTE',
      adapterLabel: probe.adapterLabel,
      particleCount: count,
      workgroupsDispatched: workgroups,
      substeps,
      durationMs: Number((performance.now() - t0).toFixed(3)),
      totalKineticEnergy: Number(totalEnergy.toFixed(4)),
      meanStress: Number((sumStress / count).toFixed(4)),
      maxSpeed: Number(maxSpeed.toFixed(4)),
      samplePositions,
    };
  } catch {
    return stepParallelParticleComputeCpu(params);
  }
}
