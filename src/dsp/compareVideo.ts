import { zeroPhaseLowPass4th } from './audioTx';
import { applyAWGNChannel } from './channel';
import { computeHilbertTransform } from './hilbert';
import {
  generateSyntheticVideoFrames,
  type ExtractedVideoFrameData,
  type ExtractedVideoMetadata,
} from './mediaInputs';
import type {
  ComparisonChannelConfig,
  ComparisonSchemeParams,
  ModulationSchemeId,
} from './modulationComparison';

export type VideoQualityPreset = 'fast' | 'balanced' | 'high' | 'ultra';
export type VideoFpsOption = 'original' | '24' | '15' | '10';

export const VIDEO_QUALITY_WIDTHS: Record<VideoQualityPreset, number> = {
  fast: 64,
  balanced: 96,
  high: 128,
  ultra: 160,
};

export interface FullColorVideoMetadata extends ExtractedVideoMetadata {
  detectedFps: number;
  extractedFps: number;
  fpsOption: VideoFpsOption;
  qualityPreset: VideoQualityPreset;
  isSynthetic: boolean;
}

export interface SchemeFrameMetrics {
  psnrDb: number;
  mse: number; // 8-bit RGB scale [0..65025]
  rmse: number; // 8-bit RGB scale [0..255]
  ssim: number; // [0..1]
  outputSnrDb: number;
  correlation: number;
  channelSnrDb: number;
  rRmse: number;
  gRmse: number;
  bRmse: number;
}

export interface SchemeVideoFrameOutput {
  frameIndex: number;
  timestampSec: number;
  rgba: Uint8ClampedArray;
  metrics: SchemeFrameMetrics;
}

export interface SchemeVideoResult {
  schemeId: ModulationSchemeId;
  frames: SchemeVideoFrameOutput[];
  avgPsnrDb: number;
  minPsnrDb: number;
  maxPsnrDb: number;
  avgMse: number;
  avgRmse: number;
  avgSsim: number;
  avgOutputSnrDb: number;
  avgCorrelation: number;
  demodulatorLabel: string;
}

export interface FullColorVideoTransmissionResult {
  width: number;
  height: number;
  fps: number;
  durationSec: number;
  frameCount: number;
  schemes: Record<ModulationSchemeId, SchemeVideoResult>;
  processingMs: number;
}

export interface VideoProcessingProgress {
  phase: 'extracting' | 'transmitting';
  pct: number;
  currentFrame: number;
  totalFrames: number;
  activeScheme?: ModulationSchemeId;
  detail: string;
}

const ALL_COMPARE_SCHEMES: ModulationSchemeId[] = ['am', 'dsb', 'ssb', 'fm', 'pm'];
const STANDARD_FPS_LIST = [23.976, 24, 25, 29.97, 30, 50, 60];

function snapToStandardFps(rawFps: number): number {
  if (!Number.isFinite(rawFps) || rawFps < 4 || rawFps > 120) return 24;
  for (const std of STANDARD_FPS_LIST) {
    if (Math.abs(rawFps - std) / std < 0.035) {
      return std;
    }
  }
  return Math.round(rawFps * 10) / 10;
}

/**
 * Probes an HTML5 <video> element for its actual presentation frame rate using
 * requestVideoFrameCallback when available, falling back cleanly to 24 fps.
 */
async function probeVideoFrameRate(video: HTMLVideoElement, durationSec: number): Promise<number> {
  const rvfc = (
    video as unknown as {
      requestVideoFrameCallback?: (
        cb: (now: number, meta: { mediaTime: number }) => void
      ) => number;
      cancelVideoFrameCallback?: (id: number) => void;
    }
  ).requestVideoFrameCallback;

  if (typeof rvfc !== 'function' || durationSec < 0.2) {
    return 24;
  }

  return await new Promise<number>((resolve) => {
    const mediaTimes: number[] = [];
    let handleId: number | null = null;
    let settled = false;

    const finish = (fps: number) => {
      if (settled) return;
      settled = true;
      window.clearTimeout(timer);
      const cancelFn = (
        video as unknown as { cancelVideoFrameCallback?: (id: number) => void }
      ).cancelVideoFrameCallback;
      if (handleId !== null && typeof cancelFn === 'function') {
        try {
          cancelFn.call(video, handleId);
        } catch {
          // ignore
        }
      }
      try {
        video.pause();
        video.currentTime = 0;
      } catch {
        // ignore
      }
      resolve(fps);
    };

    const timer = window.setTimeout(() => {
      if (mediaTimes.length >= 2) {
        const deltas: number[] = [];
        for (let i = 1; i < mediaTimes.length; i++) {
          const dt = mediaTimes[i] - mediaTimes[i - 1];
          if (dt > 0.004 && dt < 0.25) deltas.push(dt);
        }
        if (deltas.length > 0) {
          deltas.sort((a, b) => a - b);
          const medDt = deltas[Math.floor(deltas.length / 2)];
          finish(snapToStandardFps(1 / medDt));
          return;
        }
      }
      finish(24);
    }, 360);

    const onFrame = (_now: number, meta: { mediaTime: number }) => {
      if (settled) return;
      if (Number.isFinite(meta.mediaTime)) {
        if (mediaTimes.length === 0 || meta.mediaTime > mediaTimes[mediaTimes.length - 1] + 0.002) {
          mediaTimes.push(meta.mediaTime);
        }
      }
      if (mediaTimes.length >= 7) {
        const deltas: number[] = [];
        for (let i = 1; i < mediaTimes.length; i++) {
          const dt = mediaTimes[i] - mediaTimes[i - 1];
          if (dt > 0.004 && dt < 0.25) deltas.push(dt);
        }
        if (deltas.length > 0) {
          deltas.sort((a, b) => a - b);
          const medDt = deltas[Math.floor(deltas.length / 2)];
          finish(snapToStandardFps(1 / medDt));
          return;
        }
      }
      handleId = rvfc.call(video, onFrame);
    };

    try {
      video.currentTime = 0;
      handleId = rvfc.call(video, onFrame);
      void video.play().catch(() => finish(24));
    } catch {
      finish(24);
    }
  });
}

/**
 * Extracts ALL frames across the entire uploaded video at its detected (or chosen) frame rate,
 * preserving full RGB colors, aspect ratio, and full duration without silent frame skipping.
 */
export async function extractCompareFullColorVideoFrames(
  videoUrl: string,
  fileName: string,
  options?: {
    qualityPreset?: VideoQualityPreset;
    fpsOption?: VideoFpsOption;
    fileSizeBytes?: number;
    mimeType?: string;
    onProgress?: (pct: number, detail: string) => void;
    abortSignal?: AbortSignal;
  }
): Promise<{ metadata: FullColorVideoMetadata; frames: ExtractedVideoFrameData[] }> {
  const qualityPreset: VideoQualityPreset = options?.qualityPreset ?? 'balanced';
  const fpsOption: VideoFpsOption = options?.fpsOption ?? 'original';
  const targetWidth = VIDEO_QUALITY_WIDTHS[qualityPreset];

  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(
        new Error(
          `Unable to load video "${fileName}". Ensure it is a browser-supported MP4, WebM, or MOV file.`
        )
      );
    };
    const cleanup = () => {
      video.removeEventListener('loadeddata', onLoaded);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadeddata', onLoaded);
    video.addEventListener('error', onErr);
  });

  const durationSec = video.duration;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`Invalid video duration in "${fileName}".`);
  }

  const nativeWidth = video.videoWidth || 320;
  const nativeHeight = video.videoHeight || 240;
  const aspect = nativeHeight / Math.max(1, nativeWidth);
  const extractWidth = Math.max(48, Math.min(240, targetWidth));
  const extractHeight = Math.max(24, Math.round(extractWidth * aspect));

  options?.onProgress?.(2, 'Detecting frame rate & dimensions...');
  const detectedFps = await probeVideoFrameRate(video, durationSec);

  let targetFps: number;
  if (fpsOption === 'original') {
    // Preserve native FPS up to 30 fps (or up to 60 fps for short <= 4s clips)
    targetFps = detectedFps <= 30 ? detectedFps : durationSec <= 4 ? detectedFps : 30;
  } else {
    targetFps = Math.min(detectedFps, Number(fpsOption));
  }
  targetFps = Math.max(2, targetFps);

  const frameCount = Math.max(2, Math.round(durationSec * targetFps));
  const maxMemoryMb = 480;
  const estMb = (frameCount * extractWidth * extractHeight * 4 * 6) / (1024 * 1024);
  if (estMb > maxMemoryMb) {
    throw new Error(
      `Video requires ~${estMb.toFixed(0)} MB across 6 streams (${frameCount} frames at ${extractWidth}×${extractHeight}). Select a lower Processing Resolution or Frame Rate preset, or trim a shorter segment.`
    );
  }

  const canvas = document.createElement('canvas');
  canvas.width = extractWidth;
  canvas.height = extractHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D Canvas context is unavailable.');

  const frames: ExtractedVideoFrameData[] = [];
  const maxSeekTs = Math.max(0.001, durationSec - 0.004);

  for (let i = 0; i < frameCount; i++) {
    if (options?.abortSignal?.aborted) {
      throw new Error('Video extraction cancelled.');
    }
    const ts = frameCount > 1 ? Math.min(maxSeekTs, (i / frameCount) * durationSec) : 0;

    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        video.removeEventListener('seeked', onSeeked);
        window.clearTimeout(timer);
        resolve();
      };
      const onSeeked = () => finish();
      const timer = window.setTimeout(finish, 450);
      video.addEventListener('seeked', onSeeked);
      video.currentTime = ts;
    });

    ctx.drawImage(video, 0, 0, extractWidth, extractHeight);
    const imgData = ctx.getImageData(0, 0, extractWidth, extractHeight);
    frames.push({
      index: i,
      timestampSec: ts,
      width: extractWidth,
      height: extractHeight,
      rgba: new Uint8ClampedArray(imgData.data),
    });

    if (options?.onProgress && (i % 2 === 0 || i === frameCount - 1)) {
      const pct = Math.max(3, Math.round(((i + 1) / frameCount) * 100));
      options.onProgress(pct, `Extracting frame ${i + 1}/${frameCount} (${targetFps.toFixed(1)} fps)`);
    }
  }

  return {
    metadata: {
      fileName,
      durationSec,
      nativeWidth,
      nativeHeight,
      extractWidth,
      extractHeight,
      frameCount: frames.length,
      aspectRatio: nativeWidth / Math.max(1, nativeHeight),
      targetFps: frames.length / Math.max(1e-6, durationSec),
      detectedFps,
      extractedFps: frames.length / Math.max(1e-6, durationSec),
      fpsOption,
      qualityPreset,
      fileSizeBytes: options?.fileSizeBytes,
      mimeType: options?.mimeType,
      isSynthetic: false,
    },
    frames,
  };
}

/**
 * Generates a full-color synthetic test video matching the chosen resolution & FPS.
 */
export function generateFullColorTestVideo(
  qualityPreset: VideoQualityPreset = 'balanced',
  fpsOption: VideoFpsOption = 'original',
  durationSec = 3.0
): { metadata: FullColorVideoMetadata; frames: ExtractedVideoFrameData[] } {
  const width = VIDEO_QUALITY_WIDTHS[qualityPreset];
  const height = Math.max(24, Math.round((width * 9) / 16));
  const fps = fpsOption === 'original' ? 24 : Number(fpsOption);
  const frameCount = Math.max(4, Math.round(durationSec * fps));
  const { metadata, frames } = generateSyntheticVideoFrames(width, height, frameCount, durationSec);

  return {
    metadata: {
      ...metadata,
      detectedFps: 24,
      extractedFps: frameCount / durationSec,
      fpsOption,
      qualityPreset,
      isSynthetic: true,
    },
    frames,
  };
}

// Cache calibrated RC droop gain by tauSamp so AM envelope detection never depends on image mean
const rcDroopGainCache = new Map<number, number>();

function getAmEnvelopeRcGain(tauSamp: number): number {
  const key = Math.round(tauSamp * 100);
  const cached = rcDroopGainCache.get(key);
  if (cached !== undefined) return cached;

  const testLen = 128;
  const decay = Math.exp(-1 / tauSamp);
  const envRaw = new Float64Array(testLen);
  let vc = 1.0;
  for (let n = 0; n < testLen; n++) {
    // cos(2*pi*0.25*n) = [1, 0, -1, 0]
    const m4 = n & 3;
    const carrier = m4 === 0 ? 1 : m4 === 2 ? -1 : 0;
    const rect = carrier > 0 ? carrier : 0;
    vc = rect >= vc ? rect : vc * decay;
    envRaw[n] = vc;
  }
  const lpf = zeroPhaseLowPass4th(envRaw, 1.0, 0.21);
  let sum = 0;
  const start = 32;
  const end = 96;
  for (let n = start; n < end; n++) sum += lpf[n];
  const meanEnv = sum / (end - start);
  const gain = meanEnv > 1e-6 ? 1.0 / meanEnv : 1.0;
  rcDroopGainCache.set(key, gain);
  return gain;
}

// Cache Hilbert transforms per frame-channel buffer to accelerate parameter/SNR sweeps
const hilbertCache = new WeakMap<Float64Array, Float64Array>();

function getCachedHilbert(mAcPix: Float64Array): Float64Array {
  const hit = hilbertCache.get(mAcPix);
  if (hit) return hit;
  const h = computeHilbertTransform(mAcPix);
  hilbertCache.set(mAcPix, h);
  return h;
}

/**
 * Transmits a single 1D normalized channel [0..1] (length P = width*height) through
 * the selected modulation scheme, AWGN channel, and receiver demodulator, returning
 * the recovered channel values [0..1].
 */
export function transmitColorChannelThroughScheme(
  cNorm: Float64Array,
  schemeId: ModulationSchemeId,
  schemeParams: ComparisonSchemeParams,
  channel: ComparisonChannelConfig,
  seed: number,
  precomputedMac?: Float64Array
): {
  recovered: Float64Array;
  channelSnrDb: number;
} {
  const L = cNorm.length;
  const os = 4; // 4x RF oversampling => fcNorm = 0.25 cycles/sample (exact [1,0,-1,0] carrier)
  const N = L * os;
  const fcNorm = 0.25;

  const mAcPix = precomputedMac ?? new Float64Array(L);
  if (!precomputedMac) {
    for (let i = 0; i < L; i++) {
      mAcPix[i] = (cNorm[i] - 0.5) * 2;
    }
  }

  // Fast linear upsample by 4x
  const mRf = new Float64Array(N);
  for (let i = 0; i < L; i++) {
    const v0 = mAcPix[i];
    const v1 = i + 1 < L ? mAcPix[i + 1] : v0;
    const base = i * 4;
    mRf[base] = v0;
    mRf[base + 1] = 0.75 * v0 + 0.25 * v1;
    mRf[base + 2] = 0.5 * (v0 + v1);
    mRf[base + 3] = 0.25 * v0 + 0.75 * v1;
  }

  const transmitted = new Float64Array(N);

  if (schemeId === 'am') {
    const mu = Math.max(0.15, Math.min(1.8, schemeParams.am.modulationIndex));
    for (let n = 0; n < N; n++) {
      const m4 = n & 3;
      if (m4 === 0) transmitted[n] = 1 + mu * mRf[n];
      else if (m4 === 2) transmitted[n] = -(1 + mu * mRf[n]);
      // m4 === 1 or 3 => cos(n*pi/2) === 0
    }
  } else if (schemeId === 'dsb') {
    for (let n = 0; n < N; n++) {
      const m4 = n & 3;
      if (m4 === 0) transmitted[n] = mRf[n];
      else if (m4 === 2) transmitted[n] = -mRf[n];
    }
  } else if (schemeId === 'ssb') {
    const mHatPix = getCachedHilbert(mAcPix);
    const sign = schemeParams.ssb.sideband === 'USB' ? -1 : 1;
    for (let i = 0; i < L; i++) {
      const m0 = mAcPix[i];
      const m1 = i + 1 < L ? mAcPix[i + 1] : m0;
      const h0 = mHatPix[i];
      const h1 = i + 1 < L ? mHatPix[i + 1] : h0;
      const base = i * 4;
      // n mod 4 = 0: cos=1, sin=0
      transmitted[base] = m0;
      // n mod 4 = 1: cos=0, sin=1
      transmitted[base + 1] = sign * (0.75 * h0 + 0.25 * h1);
      // n mod 4 = 2: cos=-1, sin=0
      transmitted[base + 2] = -0.5 * (m0 + m1);
      // n mod 4 = 3: cos=0, sin=-1
      transmitted[base + 3] = -sign * (0.25 * h0 + 0.75 * h1);
    }
  } else if (schemeId === 'fm') {
    const kfNorm = Math.min(0.11, Math.max(0.012, (schemeParams.fm.kf / 120) * 0.055));
    const twoPiKf = 2 * Math.PI * kfNorm;
    let phase = 0;
    for (let n = 0; n < N; n++) {
      phase += twoPiKf * mRf[n];
      const m4 = n & 3;
      if (m4 === 0) transmitted[n] = Math.cos(phase);
      else if (m4 === 1) transmitted[n] = -Math.sin(phase);
      else if (m4 === 2) transmitted[n] = -Math.cos(phase);
      else transmitted[n] = Math.sin(phase);
    }
  } else {
    // PM: s(t) = cos(2*pi*fc*n + kp * m(t))
    const kp = Math.max(0.2, Math.min(2.95, schemeParams.pm.kp));
    for (let n = 0; n < N; n++) {
      const ph = kp * mRf[n];
      const m4 = n & 3;
      if (m4 === 0) transmitted[n] = Math.cos(ph);
      else if (m4 === 1) transmitted[n] = -Math.sin(ph);
      else if (m4 === 2) transmitted[n] = -Math.cos(ph);
      else transmitted[n] = Math.sin(ph);
    }
  }

  // AWGN Channel
  let r: Float64Array;
  let channelSnrDb = Infinity;
  if (channel.noiseEnabled) {
    const ch = applyAWGNChannel(transmitted, channel.channelGain, channel.snrDb, seed);
    r = ch.received;
    channelSnrDb = ch.measuredSnrDb;
  } else {
    const g = Math.max(0.01, channel.channelGain);
    r = new Float64Array(N);
    for (let n = 0; n < N; n++) r[n] = transmitted[n] * g;
  }

  const agc = Math.max(0.05, channel.channelGain);
  let demodRf: Float64Array;

  if (schemeId === 'am') {
    const mu = Math.max(0.15, Math.min(1.8, schemeParams.am.modulationIndex));
    if (schemeParams.am.demodulator === 'coherent') {
      const phiRad = ((schemeParams.am.loPhaseErrorDeg ?? 0) * Math.PI) / 180;
      const dfNorm = ((schemeParams.am.loFreqOffsetHz ?? 0) / 1000) * 0.004;
      const mixer = new Float64Array(N);
      const stepW = 2 * Math.PI * (fcNorm + dfNorm);
      const cosStep = Math.cos(stepW);
      const sinStep = Math.sin(stepW);
      let c = Math.cos(phiRad);
      let s = Math.sin(phiRad);
      for (let n = 0; n < N; n++) {
        mixer[n] = r[n] * 2 * c;
        const cNext = c * cosStep - s * sinStep;
        const sNext = s * cosStep + c * sinStep;
        c = cNext;
        s = sNext;
      }
      const lpf = zeroPhaseLowPass4th(mixer, 1.0, 0.19);
      demodRf = new Float64Array(N);
      for (let n = 0; n < N; n++) {
        const mRec = (lpf[n] / agc - 1) / mu;
        demodRf[n] = mRec * 0.5 + 0.5;
      }
    } else {
      const autoTau = 3.8;
      const tauSamp =
        schemeParams.am.envelopeTauAuto !== false
          ? autoTau
          : Math.max(1.0, Math.min(48, (schemeParams.am.envelopeTauMs ?? 3.2) * 1.4));
      const decay = Math.exp(-1 / tauSamp);
      const envRaw = new Float64Array(N);
      let vc = Math.max(0, r[0]);
      for (let n = 0; n < N; n++) {
        const rect = r[n] > 0 ? r[n] : 0;
        vc = rect >= vc ? rect : vc * decay;
        envRaw[n] = vc;
      }
      const envLpf = zeroPhaseLowPass4th(envRaw, 1.0, 0.21);
      const rcGain = getAmEnvelopeRcGain(tauSamp);
      const invAgcMu = rcGain / (agc * mu);
      const invMu = 1 / mu;
      demodRf = new Float64Array(N);
      for (let n = 0; n < N; n++) {
        const mRec = envLpf[n] * invAgcMu - invMu;
        demodRf[n] = mRec * 0.5 + 0.5;
      }
    }
  } else if (schemeId === 'dsb' || schemeId === 'ssb') {
    const phiErr =
      schemeId === 'dsb'
        ? schemeParams.dsb.loPhaseErrorDeg
        : (schemeParams.ssb.loPhaseErrorDeg ?? 0);
    const freqOff =
      schemeId === 'dsb'
        ? (schemeParams.dsb.loFreqOffsetHz ?? 0)
        : (schemeParams.ssb.loFreqOffsetHz ?? 0);
    const phiRad = (phiErr * Math.PI) / 180;
    const dfNorm = (freqOff / 1000) * 0.004;
    const mixer = new Float64Array(N);

    if (phiRad === 0 && dfNorm === 0) {
      for (let n = 0; n < N; n++) {
        const m4 = n & 3;
        if (m4 === 0) mixer[n] = r[n] * 2;
        else if (m4 === 2) mixer[n] = -r[n] * 2;
      }
    } else {
      const stepW = 2 * Math.PI * (fcNorm + dfNorm);
      const cosStep = Math.cos(stepW);
      const sinStep = Math.sin(stepW);
      let c = Math.cos(phiRad);
      let s = Math.sin(phiRad);
      for (let n = 0; n < N; n++) {
        mixer[n] = r[n] * 2 * c;
        const cNext = c * cosStep - s * sinStep;
        const sNext = s * cosStep + c * sinStep;
        c = cNext;
        s = sNext;
      }
    }
    const lpf = zeroPhaseLowPass4th(mixer, 1.0, 0.2);
    demodRf = new Float64Array(N);
    const invAgc = 0.5 / agc;
    for (let n = 0; n < N; n++) {
      demodRf[n] = lpf[n] * invAgc + 0.5;
    }
  } else if (schemeId === 'fm') {
    const limited = new Float64Array(N);
    const invAgc = 1 / agc;
    if (schemeParams.fm.limiterEnabled !== false) {
      // Soft bandpass-equivalent ceiling: distortion-free for clean unit carrier, clamps low-SNR spikes > 1.2
      for (let n = 0; n < N; n++) {
        const x = r[n] * invAgc;
        const ax = Math.abs(x);
        limited[n] =
          ax <= 1.2 ? x : (x >= 0 ? 1 : -1) * (1.2 + 0.35 * Math.tanh((ax - 1.2) / 0.35));
      }
    } else {
      for (let n = 0; n < N; n++) limited[n] = r[n] * invAgc;
    }

    const iMix = new Float64Array(N);
    const qMix = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      const m4 = n & 3;
      const v = limited[n];
      if (m4 === 0) {
        iMix[n] = v;
      } else if (m4 === 1) {
        qMix[n] = -v;
      } else if (m4 === 2) {
        iMix[n] = -v;
      } else {
        qMix[n] = v;
      }
    }
    const iBase = zeroPhaseLowPass4th(iMix, 1.0, 0.22);
    const qBase = zeroPhaseLowPass4th(qMix, 1.0, 0.22);
    const kfNorm = Math.min(0.11, Math.max(0.012, (schemeParams.fm.kf / 120) * 0.055));
    const invTwoPiKf = 1 / (2 * Math.PI * kfNorm);
    const freqInst = new Float64Array(N);
    for (let n = 1; n < N; n++) {
      const re = iBase[n] * iBase[n - 1] + qBase[n] * qBase[n - 1];
      const im = qBase[n] * iBase[n - 1] - iBase[n] * qBase[n - 1];
      const dPhi = Math.atan2(im, re);
      freqInst[n] = dPhi * invTwoPiKf * 0.5 + 0.5;
    }
    freqInst[0] = freqInst[1] ?? 0.5;
    demodRf = zeroPhaseLowPass4th(freqInst, 1.0, 0.2);
  } else {
    // PM
    const limited = new Float64Array(N);
    const invAgc = 1 / agc;
    if (schemeParams.pm.limiterEnabled !== false) {
      for (let n = 0; n < N; n++) {
        const x = r[n] * invAgc;
        const ax = Math.abs(x);
        limited[n] =
          ax <= 1.2 ? x : (x >= 0 ? 1 : -1) * (1.2 + 0.35 * Math.tanh((ax - 1.2) / 0.35));
      }
    } else {
      for (let n = 0; n < N; n++) limited[n] = r[n] * invAgc;
    }
    const phiErrRad = ((schemeParams.pm.phaseEstimationErrorDeg ?? 0) * Math.PI) / 180;
    const dfNorm = ((schemeParams.pm.freqOffsetHz ?? 0) / 1000) * 0.002;
    const iMix = new Float64Array(N);
    const qMix = new Float64Array(N);

    if (phiErrRad === 0 && dfNorm === 0) {
      for (let n = 0; n < N; n++) {
        const m4 = n & 3;
        const v = limited[n];
        if (m4 === 0) iMix[n] = v;
        else if (m4 === 1) qMix[n] = -v;
        else if (m4 === 2) iMix[n] = -v;
        else qMix[n] = v;
      }
    } else {
      const stepW = 2 * Math.PI * (fcNorm + dfNorm);
      const cosStep = Math.cos(stepW);
      const sinStep = Math.sin(stepW);
      let c = Math.cos(-phiErrRad);
      let s = Math.sin(-phiErrRad);
      for (let n = 0; n < N; n++) {
        const v = limited[n];
        iMix[n] = v * c;
        qMix[n] = -v * s;
        const cNext = c * cosStep - s * sinStep;
        const sNext = s * cosStep + c * sinStep;
        c = cNext;
        s = sNext;
      }
    }

    const iBase = zeroPhaseLowPass4th(iMix, 1.0, 0.22);
    const qBase = zeroPhaseLowPass4th(qMix, 1.0, 0.22);
    const kp = Math.max(0.2, Math.min(2.95, schemeParams.pm.kp));
    const invKpHalf = 0.5 / kp;
    const phaseOut = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      const theta = Math.atan2(qBase[n], iBase[n]);
      phaseOut[n] = theta * invKpHalf + 0.5;
    }
    demodRf = zeroPhaseLowPass4th(phaseOut, 1.0, 0.21);
  }

  const recovered = new Float64Array(L);
  for (let i = 0; i < L; i++) {
    const v = demodRf[i * os];
    recovered[i] = v < 0 ? 0 : v > 1 ? 1 : v;
  }

  return {
    recovered,
    channelSnrDb,
  };
}

/**
 * Computes windowed 8×8 SSIM (Wang et al. 2004) over luminance of two RGBA buffers.
 */
function computeFrameSsim(
  origRgba: Uint8ClampedArray,
  reconRgba: Uint8ClampedArray,
  width: number,
  height: number
): number {
  const C1 = 6.5025; // (0.01 * 255)^2
  const C2 = 58.5225; // (0.03 * 255)^2

  const win = Math.min(8, width, height);
  if (win < 2) return 1;
  const stride = Math.max(2, Math.floor(win / 2));

  let ssimSum = 0;
  let winCount = 0;

  for (let y0 = 0; y0 + win <= height; y0 += stride) {
    for (let x0 = 0; x0 + win <= width; x0 += stride) {
      const n = win * win;
      let sumX = 0;
      let sumY = 0;
      let sumX2 = 0;
      let sumY2 = 0;
      let sumXY = 0;

      for (let dy = 0; dy < win; dy++) {
        const rowOff = (y0 + dy) * width;
        for (let dx = 0; dx < win; dx++) {
          const idx = (rowOff + x0 + dx) * 4;
          const xLum = 0.299 * origRgba[idx] + 0.587 * origRgba[idx + 1] + 0.114 * origRgba[idx + 2];
          const yLum = 0.299 * reconRgba[idx] + 0.587 * reconRgba[idx + 1] + 0.114 * reconRgba[idx + 2];
          sumX += xLum;
          sumY += yLum;
          sumX2 += xLum * xLum;
          sumY2 += yLum * yLum;
          sumXY += xLum * yLum;
        }
      }

      const muX = sumX / n;
      const muY = sumY / n;
      const varX = Math.max(0, sumX2 / n - muX * muX);
      const varY = Math.max(0, sumY2 / n - muY * muY);
      const covXY = sumXY / n - muX * muY;

      const num = (2 * muX * muY + C1) * (2 * covXY + C2);
      const den = (muX * muX + muY * muY + C1) * (varX + varY + C2);
      ssimSum += den > 1e-9 ? num / den : 1;
      winCount++;
    }
  }

  return winCount > 0 ? Math.max(0, Math.min(1, ssimSum / winCount)) : 1;
}

/**
 * Computes PSNR, MSE (8-bit RGB), RMSE (8-bit RGB), SSIM, Output SNR, and correlation
 * comparing original and reconstructed full-color RGBA frames.
 */
export function computeColorFrameMetrics(
  origRgba: Uint8ClampedArray,
  reconRgba: Uint8ClampedArray,
  width: number,
  height: number,
  channelSnrDb: number
): SchemeFrameMetrics {
  const pixelCount = width * height;
  let sqErrR = 0;
  let sqErrG = 0;
  let sqErrB = 0;
  let sumSigSq = 0;
  let sumA = 0;
  let sumB = 0;

  for (let p = 0; p < pixelCount; p++) {
    const idx = p * 4;
    const oR = origRgba[idx];
    const oG = origRgba[idx + 1];
    const oB = origRgba[idx + 2];
    const rR = reconRgba[idx];
    const rG = reconRgba[idx + 1];
    const rB = reconRgba[idx + 2];

    const dR = rR - oR;
    const dG = rG - oG;
    const dB = rB - oB;
    sqErrR += dR * dR;
    sqErrG += dG * dG;
    sqErrB += dB * dB;

    const acR = oR - 127.5;
    const acG = oG - 127.5;
    const acB = oB - 127.5;
    sumSigSq += acR * acR + acG * acG + acB * acB;

    sumA += oR + oG + oB;
    sumB += rR + rG + rB;
  }

  const totalComp = Math.max(1, pixelCount * 3);
  const totalSqErr = sqErrR + sqErrG + sqErrB;
  const mse = totalSqErr / totalComp;
  const rmse = Math.sqrt(mse);
  const psnrDb = mse > 1e-4 ? Math.min(65, 10 * Math.log10((255 * 255) / mse)) : 65;

  const outputSnrDb =
    totalSqErr > 1e-6 && sumSigSq > 1e-4
      ? Math.min(60, 10 * Math.log10(sumSigSq / totalSqErr))
      : 60;

  const meanA = sumA / totalComp;
  const meanB = sumB / totalComp;
  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (let p = 0; p < pixelCount; p++) {
    const idx = p * 4;
    for (let c = 0; c < 3; c++) {
      const da = origRgba[idx + c] - meanA;
      const db = reconRgba[idx + c] - meanB;
      cov += da * db;
      varA += da * da;
      varB += db * db;
    }
  }
  const denom = Math.sqrt(varA * varB);
  const correlation = denom > 1e-9 ? cov / denom : 0;

  const ssim = computeFrameSsim(origRgba, reconRgba, width, height);

  return {
    psnrDb,
    mse,
    rmse,
    ssim,
    outputSnrDb,
    correlation,
    channelSnrDb,
    rRmse: Math.sqrt(sqErrR / Math.max(1, pixelCount)),
    gRmse: Math.sqrt(sqErrG / Math.max(1, pixelCount)),
    bRmse: Math.sqrt(sqErrB / Math.max(1, pixelCount)),
  };
}

/**
 * Generates an on-demand 3x amplified RGB pixel error heatmap for frame inspection.
 */
export function buildFrameErrorHeatmapRgba(
  origRgba: Uint8ClampedArray,
  reconRgba: Uint8ClampedArray,
  gain = 3
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(origRgba.length);
  for (let i = 0; i < origRgba.length; i += 4) {
    const eR = Math.abs(reconRgba[i] - origRgba[i]);
    const eG = Math.abs(reconRgba[i + 1] - origRgba[i + 1]);
    const eB = Math.abs(reconRgba[i + 2] - origRgba[i + 2]);
    const eAvg = (eR + eG + eB) / 3;
    const vis = Math.min(255, Math.round(eAvg * gain));
    // Hot thermal palette: black -> deep orange -> bright yellow-white
    out[i] = Math.min(255, Math.round(vis * 1.35));
    out[i + 1] = Math.min(255, Math.round(Math.max(0, vis - 60) * 1.15));
    out[i + 2] = Math.min(255, Math.round(Math.max(0, vis - 170) * 2.5));
    out[i + 3] = 255;
  }
  return out;
}

function getDemodulatorLabel(
  schemeId: ModulationSchemeId,
  schemeParams: ComparisonSchemeParams
): string {
  switch (schemeId) {
    case 'am':
      return schemeParams.am.demodulator === 'coherent'
        ? 'Coherent Sync Detector'
        : 'Diode + RC Envelope';
    case 'dsb':
      return 'Coherent Product Detector';
    case 'ssb':
      return `${schemeParams.ssb.sideband} Coherent Detector`;
    case 'fm':
      return 'Limiter + Quadrature Disc.';
    case 'pm':
      return 'Limiter + I/Q Phase Demod.';
  }
}

function yieldToMainThread(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

// Per-frame RGB extraction cache so changing SNR/modulation params does not re-allocate RGB arrays
const frameRgbCache = new WeakMap<
  ExtractedVideoFrameData,
  {
    rNorm: Float64Array;
    gNorm: Float64Array;
    bNorm: Float64Array;
    rMac: Float64Array;
    gMac: Float64Array;
    bMac: Float64Array;
  }
>();

function getFrameRgbChannels(frame: ExtractedVideoFrameData) {
  const hit = frameRgbCache.get(frame);
  if (hit) return hit;

  const P = frame.width * frame.height;
  const rNorm = new Float64Array(P);
  const gNorm = new Float64Array(P);
  const bNorm = new Float64Array(P);
  const rMac = new Float64Array(P);
  const gMac = new Float64Array(P);
  const bMac = new Float64Array(P);

  const { rgba } = frame;
  for (let p = 0; p < P; p++) {
    const idx = p * 4;
    const rn = rgba[idx] / 255;
    const gn = rgba[idx + 1] / 255;
    const bn = rgba[idx + 2] / 255;
    rNorm[p] = rn;
    gNorm[p] = gn;
    bNorm[p] = bn;
    rMac[p] = (rn - 0.5) * 2;
    gMac[p] = (gn - 0.5) * 2;
    bMac[p] = (bn - 0.5) * 2;
  }

  const entry = { rNorm, gNorm, bNorm, rMac, gMac, bMac };
  frameRgbCache.set(frame, entry);
  return entry;
}

/**
 * Reconstructs one full-color RGB frame across all 5 modulation schemes synchronously.
 * Useful for unit/integration tests and single-frame inspection.
 */
export function reconstructFullColorFrameAcrossAllSchemes(
  frame: ExtractedVideoFrameData,
  schemeParams: ComparisonSchemeParams,
  channel: ComparisonChannelConfig,
  schemes: ModulationSchemeId[] = ALL_COMPARE_SCHEMES
): Record<ModulationSchemeId, SchemeVideoFrameOutput> {
  const { width, height, rgba } = frame;
  const P = width * height;
  const { rNorm, gNorm, bNorm, rMac, gMac, bMac } = getFrameRgbChannels(frame);

  const out = {} as Record<ModulationSchemeId, SchemeVideoFrameOutput>;

  for (let sIdx = 0; sIdx < schemes.length; sIdx++) {
    const schemeId = schemes[sIdx];
    const baseSeed = channel.noiseSeed + frame.index * 101 + sIdx * 37;

    const txR = transmitColorChannelThroughScheme(rNorm, schemeId, schemeParams, channel, baseSeed + 1009, rMac);
    const txG = transmitColorChannelThroughScheme(gNorm, schemeId, schemeParams, channel, baseSeed + 2017, gMac);
    const txB = transmitColorChannelThroughScheme(bNorm, schemeId, schemeParams, channel, baseSeed + 3023, bMac);

    const reconRgba = new Uint8ClampedArray(P * 4);
    for (let p = 0; p < P; p++) {
      const idx = p * 4;
      reconRgba[idx] = Math.round(txR.recovered[p] * 255);
      reconRgba[idx + 1] = Math.round(txG.recovered[p] * 255);
      reconRgba[idx + 2] = Math.round(txB.recovered[p] * 255);
      reconRgba[idx + 3] = 255;
    }

    const avgChSnr =
      Number.isFinite(txR.channelSnrDb) && Number.isFinite(txG.channelSnrDb) && Number.isFinite(txB.channelSnrDb)
        ? (txR.channelSnrDb + txG.channelSnrDb + txB.channelSnrDb) / 3
        : Infinity;

    const metrics = computeColorFrameMetrics(rgba, reconRgba, width, height, avgChSnr);
    out[schemeId] = {
      frameIndex: frame.index,
      timestampSec: frame.timestampSec,
      rgba: reconRgba,
      metrics,
    };
  }

  return out;
}

/**
 * Processes ALL frames of the selected video across all 5 modulation schemes (AM, DSB-SC, SSB-SC, FM, PM)
 * asynchronously in chunked non-blocking batches, reporting live progress and supporting cancellation.
 */
export async function processFullColorVideoAcrossSchemes(
  frames: ExtractedVideoFrameData[],
  fps: number,
  durationSec: number,
  schemeParams: ComparisonSchemeParams,
  channel: ComparisonChannelConfig,
  options?: {
    schemes?: ModulationSchemeId[];
    onProgress?: (progress: VideoProcessingProgress) => void;
    abortSignal?: AbortSignal;
    yieldEveryFrames?: number;
  }
): Promise<FullColorVideoTransmissionResult> {
  if (frames.length === 0) {
    throw new Error('No video frames available for transmission.');
  }

  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const schemes = options?.schemes ?? ALL_COMPARE_SCHEMES;
  const yieldStep = options?.yieldEveryFrames ?? 2;
  const totalFrames = frames.length;
  const { width, height } = frames[0];

  const schemeFrames: Record<ModulationSchemeId, SchemeVideoFrameOutput[]> = {
    am: [],
    dsb: [],
    ssb: [],
    fm: [],
    pm: [],
  };

  for (let fIdx = 0; fIdx < totalFrames; fIdx++) {
    if (options?.abortSignal?.aborted) {
      throw new Error('Video transmission cancelled.');
    }

    const frame = frames[fIdx];
    const perScheme = reconstructFullColorFrameAcrossAllSchemes(
      frame,
      schemeParams,
      channel,
      schemes
    );

    for (const schemeId of schemes) {
      schemeFrames[schemeId].push(perScheme[schemeId]);
    }

    if (options?.onProgress && (fIdx % yieldStep === 0 || fIdx === totalFrames - 1)) {
      const pct = Math.round(((fIdx + 1) / totalFrames) * 100);
      options.onProgress({
        phase: 'transmitting',
        pct,
        currentFrame: fIdx + 1,
        totalFrames,
        detail: `Transmitting RGB frames through AM, DSB-SC, SSB-SC, FM & PM (${fIdx + 1}/${totalFrames})`,
      });
    }

    if (typeof window !== 'undefined' && fIdx + 1 < totalFrames && (fIdx + 1) % yieldStep === 0) {
      await yieldToMainThread();
    }
  }

  const schemeResults = {} as Record<ModulationSchemeId, SchemeVideoResult>;
  for (const schemeId of schemes) {
    const list = schemeFrames[schemeId];
    let sumPsnr = 0;
    let minPsnr = Infinity;
    let maxPsnr = -Infinity;
    let sumMse = 0;
    let sumRmse = 0;
    let sumSsim = 0;
    let sumOutSnr = 0;
    let sumCorr = 0;

    for (const item of list) {
      sumPsnr += item.metrics.psnrDb;
      if (item.metrics.psnrDb < minPsnr) minPsnr = item.metrics.psnrDb;
      if (item.metrics.psnrDb > maxPsnr) maxPsnr = item.metrics.psnrDb;
      sumMse += item.metrics.mse;
      sumRmse += item.metrics.rmse;
      sumSsim += item.metrics.ssim;
      sumOutSnr += item.metrics.outputSnrDb;
      sumCorr += item.metrics.correlation;
    }

    const n = Math.max(1, list.length);
    schemeResults[schemeId] = {
      schemeId,
      frames: list,
      avgPsnrDb: sumPsnr / n,
      minPsnrDb: Number.isFinite(minPsnr) ? minPsnr : 0,
      maxPsnrDb: Number.isFinite(maxPsnr) ? maxPsnr : 0,
      avgMse: sumMse / n,
      avgRmse: sumRmse / n,
      avgSsim: sumSsim / n,
      avgOutputSnrDb: sumOutSnr / n,
      avgCorrelation: sumCorr / n,
      demodulatorLabel: getDemodulatorLabel(schemeId, schemeParams),
    };
  }

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();

  return {
    width,
    height,
    fps,
    durationSec,
    frameCount: totalFrames,
    schemes: schemeResults,
    processingMs: Math.max(1, t1 - t0),
  };
}
