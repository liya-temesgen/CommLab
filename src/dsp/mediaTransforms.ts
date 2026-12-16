import { computeSpectrum, fftInPlace, nextPowerOfTwo } from './fft';
import { computeHilbertTransform } from './hilbert';
import {
  getAudioChannelArray,
  type AudioChannelChoice,
  type ExtractedVideoFrameData,
  type ExtractedVideoMetadata,
  type MultiChannelAudioData,
  type VideoComponentChoice,
} from './mediaInputs';
import { computeFrameSSIM } from './superhetMedia';
import type { SpectrumResult } from './types';
import { createWavBlobFromMono, createWavBlobFromStereo } from './webAudio';

export interface PeriodicAudioSegmentResult {
  segment: Float64Array;
  t: number[];
  sampleRate: number;
  sampleCount: number;
  startSec: number;
  periodSec: number;
  segmentDurationSec: number;
  estimatedFundamentalHz: number;
  segmentFundamentalHz: number;
  hasReliableF0: boolean;
  correlationPeak: number;
  detectedPitchHz: number | null;
  detectedPitchPeriodSec: number | null;
  selectionMode: 'cycles' | 'duration';
  numCyclesExtracted: number;
  periodicExtensionNote: string;
}

export interface ExtractAudioSegmentOptions {
  durationSecOverride?: number;
  selectionMode?: 'cycles' | 'duration';
}

function estimateLocalAutocorrPitch(
  src: Float32Array,
  startIdx: number,
  fs: number
): {
  hasReliableF0: boolean;
  bestLag: number;
  bestCorr: number;
  rms: number;
} {
  const totalSamples = src.length;
  const minLag = Math.max(8, Math.floor(fs / 1200));
  const maxLag = Math.min(
    Math.floor(fs / 60),
    Math.floor((totalSamples - startIdx) * 0.45)
  );
  const winLen = Math.min(totalSamples - startIdx - maxLag, Math.round(fs * 0.03));
  const fallbackLag = Math.max(minLag, Math.min(Math.max(minLag, maxLag), Math.round(fs / 220)));

  if (winLen <= 32 || maxLag <= minLag) {
    return { hasReliableF0: false, bestLag: fallbackLag, bestCorr: 0, rms: 0 };
  }

  let sqSum = 0;
  for (let i = 0; i < winLen; i++) {
    const v = src[startIdx + i];
    sqSum += v * v;
  }
  const rms = Math.sqrt(sqSum / winLen);
  if (rms < 0.0025) {
    return { hasReliableF0: false, bestLag: fallbackLag, bestCorr: 0, rms };
  }

  const corrs = new Float64Array(maxLag + 1);
  let globalMaxCorr = -Infinity;
  let globalMaxLag = fallbackLag;

  for (let lag = minLag; lag <= maxLag; lag++) {
    let num = 0;
    let e0 = 0;
    let e1 = 0;
    for (let i = 0; i < winLen; i++) {
      const a = src[startIdx + i];
      const b = src[startIdx + i + lag];
      num += a * b;
      e0 += a * a;
      e1 += b * b;
    }
    const den = Math.sqrt(e0 * e1);
    const corr = den > 1e-12 ? num / den : 0;
    corrs[lag] = corr;
    if (corr > globalMaxCorr) {
      globalMaxCorr = corr;
      globalMaxLag = lag;
    }
  }

  const RELIABLE_CORR_THRESHOLD = 0.65;
  if (globalMaxCorr < RELIABLE_CORR_THRESHOLD) {
    return {
      hasReliableF0: false,
      bestLag: fallbackLag,
      bestCorr: Math.max(0, globalMaxCorr),
      rms,
    };
  }

  // Pick the earliest strong local peak (>= 94% of global max and >= 0.65)
  // so subharmonics (2*T0, 4*T0) do not masquerade as the fundamental period.
  const peakAccept = Math.max(RELIABLE_CORR_THRESHOLD, 0.94 * globalMaxCorr);
  let chosenLag = globalMaxLag;
  for (let lag = minLag + 1; lag < globalMaxLag; lag++) {
    if (
      corrs[lag] >= peakAccept &&
      corrs[lag] >= corrs[lag - 1] &&
      corrs[lag] >= corrs[lag + 1]
    ) {
      chosenLag = lag;
      break;
    }
  }

  return {
    hasReliableF0: true,
    bestLag: chosenLag,
    bestCorr: corrs[chosenLag],
    rms,
  };
}

/**
 * Extracts a finite audio segment starting near `startSec` (clamped strictly inside the
 * available audio duration) for Fourier Series periodic-extension analysis.
 * Only reports a reliable fundamental f0 when autocorrelation confirms strong local periodicity;
 * otherwise allows direct duration selection without fabricating a cycle count or f0.
 */
export function extractPeriodicAudioSegment(
  audio: MultiChannelAudioData,
  channel: AudioChannelChoice,
  startSec = 0,
  targetCycles = 1,
  options?: ExtractAudioSegmentOptions
): PeriodicAudioSegmentResult {
  const src = getAudioChannelArray(audio, channel);
  const fs = Math.max(1000, audio.sampleRate);
  const totalSamples = src.length;
  const minSegSamples = Math.min(totalSamples, Math.max(16, Math.round(0.004 * fs)));

  const maxStartSec = Math.max(0, (totalSamples - minSegSamples) / fs);
  const clampedStartSec = Math.max(0, Math.min(maxStartSec, startSec));
  const startIdx = Math.min(
    Math.max(0, totalSamples - minSegSamples),
    Math.floor(clampedStartSec * fs)
  );

  const pitch = estimateLocalAutocorrPitch(src, startIdx, fs);
  const availSamples = Math.max(1, totalSamples - startIdx);
  const cycles = Math.max(1, Math.min(6, Math.round(targetCycles)));

  const useCycles =
    pitch.hasReliableF0 &&
    options?.selectionMode !== 'duration' &&
    options?.durationSecOverride === undefined;

  let segLen: number;
  let selectionMode: 'cycles' | 'duration';
  if (useCycles) {
    segLen = Math.min(availSamples, Math.max(minSegSamples, pitch.bestLag * cycles));
    selectionMode = 'cycles';
  } else {
    const reqDurationSec = Math.max(0.004, options?.durationSecOverride ?? 0.025);
    const reqSamples = Math.round(reqDurationSec * fs);
    segLen = Math.min(availSamples, Math.max(minSegSamples, reqSamples));
    selectionMode = 'duration';
  }

  const segment = new Float64Array(segLen);
  const t: number[] = new Array(segLen);
  const actualStartSec = startIdx / fs;
  for (let i = 0; i < segLen; i++) {
    segment[i] = src[startIdx + i];
    t[i] = actualStartSec + i / fs;
  }

  const segmentDurationSec = segLen / fs;
  const segmentFundamentalHz = 1 / Math.max(1e-6, segmentDurationSec);
  const detectedPitchPeriodSec = pitch.hasReliableF0 ? pitch.bestLag / fs : null;
  const detectedPitchHz =
    detectedPitchPeriodSec !== null ? 1 / Math.max(1e-6, detectedPitchPeriodSec) : null;

  // Backward-compatible fundamental fields:
  // If reliable pitch is detected, periodSec = T_pitch and estimatedFundamentalHz = 1/T_pitch;
  // otherwise periodSec = segmentDurationSec and estimatedFundamentalHz = 0 (unreliable).
  const periodSec = detectedPitchPeriodSec ?? segmentDurationSec;
  const estimatedFundamentalHz = detectedPitchHz ?? 0;

  return {
    segment,
    t,
    sampleRate: fs,
    sampleCount: segLen,
    startSec: actualStartSec,
    periodSec,
    segmentDurationSec,
    estimatedFundamentalHz,
    segmentFundamentalHz,
    hasReliableF0: pitch.hasReliableF0,
    correlationPeak: pitch.bestCorr,
    detectedPitchHz,
    detectedPitchPeriodSec,
    selectionMode,
    numCyclesExtracted:
      detectedPitchPeriodSec !== null ? segmentDurationSec / detectedPitchPeriodSec : 1,
    periodicExtensionNote:
      'Fourier Series analysis of this non-periodic input is performed on a selected finite segment using periodic extension. The original input is not assumed to be periodic.',
  };
}

/**
 * Automatically locates a clean, active finite audio segment (maximizing signal energy and
 * local stationarity/periodicity while avoiding fade-in/fade-out edges).
 */
export function findBestAudioSegmentStart(
  audio: MultiChannelAudioData,
  channel: AudioChannelChoice,
  preferredDurationSec = 0.025
): {
  startSec: number;
  durationSec: number;
  hasReliableF0: boolean;
  detectedPitchHz: number | null;
} {
  const src = getAudioChannelArray(audio, channel);
  const fs = Math.max(1000, audio.sampleRate);
  const dur = Math.max(0.01, audio.durationSec);
  const segDur = Math.max(0.005, Math.min(dur * 0.5, preferredDurationSec));
  const minStart = Math.min(dur * 0.05, Math.max(0, dur - segDur));
  const maxStart = Math.max(minStart, dur - segDur - Math.min(0.03, dur * 0.05));

  const steps = 28;
  let bestScore = -1;
  let bestStart = minStart;
  let bestHasF0 = false;
  let bestPitchHz: number | null = null;

  for (let k = 0; k <= steps; k++) {
    const candStart = minStart + ((maxStart - minStart) * k) / Math.max(1, steps);
    const startIdx = Math.min(Math.max(0, src.length - 64), Math.floor(candStart * fs));
    const p = estimateLocalAutocorrPitch(src, startIdx, fs);
    const score = p.rms * (p.hasReliableF0 ? 1.0 + p.bestCorr : 0.4 + 0.3 * p.bestCorr);
    if (score > bestScore) {
      bestScore = score;
      bestStart = candStart;
      bestHasF0 = p.hasReliableF0;
      bestPitchHz = p.hasReliableF0 ? fs / Math.max(1, p.bestLag) : null;
    }
  }

  return {
    startSec: Number(bestStart.toFixed(3)),
    durationSec: segDur,
    hasReliableF0: bestHasF0,
    detectedPitchHz: bestPitchHz,
  };
}

export function extractDownsampledAudioPreview(
  audio: MultiChannelAudioData,
  channel: AudioChannelChoice,
  maxPoints = 1400
): { t: number[]; y: number[] } {
  const src = getAudioChannelArray(audio, channel);
  const fs = Math.max(1000, audio.sampleRate);
  const N = src.length;
  if (N === 0) return { t: [], y: [] };
  if (N <= maxPoints) {
    const t = new Array<number>(N);
    const y = new Array<number>(N);
    for (let i = 0; i < N; i++) {
      t[i] = i / fs;
      y[i] = src[i];
    }
    return { t, y };
  }
  const t = new Array<number>(maxPoints);
  const y = new Array<number>(maxPoints);
  const step = (N - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    const idx = Math.round(i * step);
    t[i] = idx / fs;
    y[i] = src[idx];
  }
  return { t, y };
}

export type AudioSpectralFilterMode = 'none' | 'lowpass' | 'highpass' | 'bandpass' | 'notch';

export interface AudioCTFTTransformOptions {
  filterMode?: AudioSpectralFilterMode;
  cutoffLowHz?: number;
  cutoffHighHz?: number;
  preserveStereo?: boolean;
  yieldToUi?: boolean;
  onProgress?: (pct: number, detail: string) => void;
  abortSignal?: AbortSignal;
}

export interface AudioCTFTTransformResult {
  sampleRate: number;
  durationSec: number;
  sampleCount: number;
  fftSize: number;
  frequencyResolutionHz: number;
  bandwidthBeforeHz: number;
  bandwidthAfterHz: number;
  originalWavBlob: Blob;
  reconstructedWavBlob: Blob;
  previewTimeSec: number[];
  previewOrig: number[];
  previewRec: number[];
  previewErr: number[];
  spectrumBefore: SpectrumResult;
  spectrumAfter: SpectrumResult;
  rmse: number;
  snrDb: number;
  correlation: number;
  fftCtftRelationNote: string;
}

function evalAudioMask(
  freqAbs: number,
  mode: AudioSpectralFilterMode,
  lowHz: number,
  highHz: number
): number {
  if (mode === 'none') return 1;
  const safeLow = Math.max(20, lowHz);
  const safeHigh = Math.max(safeLow + 50, highHz);
  // Smooth raised-cosine edge over 8% transition band to avoid ringing
  if (mode === 'lowpass') {
    const bw = Math.max(20, safeLow * 0.08);
    if (freqAbs <= safeLow - bw) return 1;
    if (freqAbs >= safeLow + bw) return 0;
    return 0.5 * (1 + Math.cos((Math.PI * (freqAbs - (safeLow - bw))) / (2 * bw)));
  }
  if (mode === 'highpass') {
    const bw = Math.max(20, safeLow * 0.08);
    if (freqAbs >= safeLow + bw) return 1;
    if (freqAbs <= safeLow - bw) return 0;
    return 0.5 * (1 - Math.cos((Math.PI * (freqAbs - (safeLow - bw))) / (2 * bw)));
  }
  if (mode === 'bandpass') {
    return (
      evalAudioMask(freqAbs, 'highpass', safeLow, safeHigh) *
      evalAudioMask(freqAbs, 'lowpass', safeHigh, safeHigh)
    );
  }
  // Notch rejects [safeLow, safeHigh]
  const inPass =
    evalAudioMask(freqAbs, 'highpass', safeLow, safeHigh) *
    evalAudioMask(freqAbs, 'lowpass', safeHigh, safeHigh);
  return 1 - inPass;
}

async function runOverlapAddSpectralIFFT(
  samples: Float32Array,
  fs: number,
  mode: AudioSpectralFilterMode,
  lowHz: number,
  highHz: number,
  options?: {
    yieldToUi?: boolean;
    onProgress?: (pct: number) => void;
    abortSignal?: AbortSignal;
  }
): Promise<Float32Array> {
  const N = samples.length;
  const out = new Float32Array(N);
  if (N === 0) return out;

  const fftSize = 4096;
  const hop = fftSize >> 1; // 50% overlap Hann COLA = exact 1.0 unity reconstruction
  const hann = new Float64Array(fftSize);
  for (let i = 0; i < fftSize; i++) {
    hann[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / fftSize));
  }

  const mask = new Float64Array(fftSize);
  for (let k = 0; k <= fftSize >> 1; k++) {
    const m = evalAudioMask((k * fs) / fftSize, mode, lowHz, highHz);
    mask[k] = m;
    if (k > 0 && k < fftSize >> 1) mask[fftSize - k] = m;
  }

  const acc = new Float64Array(N + fftSize);
  const weightSum = new Float64Array(N + fftSize);
  const re = new Float64Array(fftSize);
  const im = new Float64Array(fftSize);

  const totalHops = Math.max(1, Math.ceil(N / hop) + 1);
  let hopIdx = 0;

  for (let start = -hop; start < N; start += hop) {
    if (options?.abortSignal?.aborted) {
      throw new Error('Audio CTFT/IFFT processing cancelled.');
    }
    re.fill(0);
    im.fill(0);
    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      if (idx >= 0 && idx < N) {
        re[i] = samples[idx] * hann[i];
      }
    }

    fftInPlace(re, im, false);
    for (let k = 0; k < fftSize; k++) {
      re[k] *= mask[k];
      im[k] *= mask[k];
    }
    fftInPlace(re, im, true);

    for (let i = 0; i < fftSize; i++) {
      const idx = start + i;
      if (idx >= 0 && idx < N) {
        acc[idx] += re[i];
        weightSum[idx] += hann[i];
      }
    }

    hopIdx++;
    if (options?.onProgress && (hopIdx % 16 === 0 || start + hop >= N)) {
      options.onProgress(Math.min(100, Math.round((hopIdx / totalHops) * 100)));
    }
    if (options?.yieldToUi && hopIdx % 24 === 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  for (let i = 0; i < N; i++) {
    const w = weightSum[i];
    out[i] = w > 1e-6 ? Math.max(-1, Math.min(1, acc[i] / w)) : 0;
  }
  return out;
}

function estimate99PctBandwidth(spec: SpectrumResult): number {
  let totalE = 0;
  for (let k = 0; k < spec.ampSingle.length; k++) {
    totalE += spec.ampSingle[k] * spec.ampSingle[k];
  }
  if (totalE <= 1e-18) return 0;
  let acc = 0;
  for (let k = 0; k < spec.ampSingle.length; k++) {
    acc += spec.ampSingle[k] * spec.ampSingle[k];
    if (acc >= 0.99 * totalE) return spec.freqsSingle[k];
  }
  return spec.freqsSingle[spec.freqsSingle.length - 1] ?? 0;
}

function computeArrayFidelity(orig: Float32Array, rec: Float32Array) {
  const N = Math.min(orig.length, rec.length);
  let sumO = 0;
  let sumR = 0;
  let sqErr = 0;
  let sqOrig = 0;
  for (let i = 0; i < N; i++) {
    sumO += orig[i];
    sumR += rec[i];
    const e = rec[i] - orig[i];
    sqErr += e * e;
    sqOrig += orig[i] * orig[i];
  }
  const meanO = sumO / Math.max(1, N);
  const meanR = sumR / Math.max(1, N);
  let cov = 0;
  let varO = 0;
  let varR = 0;
  for (let i = 0; i < N; i++) {
    const doV = orig[i] - meanO;
    const drV = rec[i] - meanR;
    cov += doV * drV;
    varO += doV * doV;
    varR += drV * drV;
  }
  const rmse = Math.sqrt(sqErr / Math.max(1, N));
  const snrDb = sqErr > 1e-16 && sqOrig > 0 ? 10 * Math.log10(sqOrig / sqErr) : 96;
  const denom = Math.sqrt(varO * varR);
  const correlation = denom > 1e-12 ? cov / denom : 1;
  return { rmse, snrDb, correlation };
}

/**
 * Full-duration Audio CTFT + Inverse FFT transform (zero truncation, preserves sample rate & duration).
 */
export async function processFullAudioCTFT(
  audio: MultiChannelAudioData,
  channel: AudioChannelChoice,
  options: AudioCTFTTransformOptions = {}
): Promise<AudioCTFTTransformResult> {
  const fs = Math.max(1000, audio.sampleRate);
  const filterMode = options.filterMode ?? 'none';
  const lowHz = options.cutoffLowHz ?? 1800;
  const highHz = options.cutoffHighHz ?? 4500;
  const doStereo = Boolean(options.preserveStereo) && audio.channels >= 2;
  const primary = getAudioChannelArray(audio, channel);

  options.onProgress?.(5, 'Computing forward FFT & inverse CTFT synthesis');
  const recPrimary = await runOverlapAddSpectralIFFT(
    doStereo ? audio.left : primary,
    fs,
    filterMode,
    lowHz,
    highHz,
    {
      yieldToUi: options.yieldToUi,
      abortSignal: options.abortSignal,
      onProgress: (p) =>
        options.onProgress?.(
          5 + Math.round(p * (doStereo ? 0.42 : 0.85)),
          `CTFT/IFFT pass (${p}%)`
        ),
    }
  );

  let recRight: Float32Array | null = null;
  if (doStereo) {
    recRight = await runOverlapAddSpectralIFFT(
      audio.right,
      fs,
      filterMode,
      lowHz,
      highHz,
      {
        yieldToUi: options.yieldToUi,
        abortSignal: options.abortSignal,
        onProgress: (p) =>
          options.onProgress?.(47 + Math.round(p * 0.42), `Right channel CTFT/IFFT (${p}%)`),
      }
    );
  }

  options.onProgress?.(92, 'Encoding original & IFFT reconstructed WAV files');
  const origPrimary = doStereo ? audio.left : primary;
  const originalWavBlob =
    doStereo && audio.channels >= 2
      ? createWavBlobFromStereo(audio.left, audio.right, fs)
      : createWavBlobFromMono(origPrimary, fs);
  const reconstructedWavBlob =
    doStereo && recRight
      ? createWavBlobFromStereo(recPrimary, recRight, fs)
      : createWavBlobFromMono(recPrimary, fs);

  const specLen = Math.min(origPrimary.length, 16384);
  const fftSize = Math.min(16384, Math.max(2048, nextPowerOfTwo(specLen)));
  const spectrumBefore = computeSpectrum(Float64Array.from(origPrimary.subarray(0, specLen)), fs, 'hann', fftSize);
  const spectrumAfter = computeSpectrum(Float64Array.from(recPrimary.subarray(0, specLen)), fs, 'hann', fftSize);

  const maxPts = 1800;
  const stride = Math.max(1, Math.floor(origPrimary.length / maxPts));
  const previewTimeSec: number[] = [];
  const previewOrig: number[] = [];
  const previewRec: number[] = [];
  const previewErr: number[] = [];
  for (let i = 0; i < origPrimary.length && previewTimeSec.length < maxPts; i += stride) {
    previewTimeSec.push(i / fs);
    previewOrig.push(origPrimary[i]);
    previewRec.push(recPrimary[i]);
    previewErr.push(recPrimary[i] - origPrimary[i]);
  }

  const fidelity = computeArrayFidelity(origPrimary, recPrimary);
  options.onProgress?.(100, 'Full audio CTFT/IFFT complete');

  return {
    sampleRate: fs,
    durationSec: origPrimary.length / fs,
    sampleCount: origPrimary.length,
    fftSize: 4096,
    frequencyResolutionHz: fs / 4096,
    bandwidthBeforeHz: estimate99PctBandwidth(spectrumBefore),
    bandwidthAfterHz: estimate99PctBandwidth(spectrumAfter),
    originalWavBlob,
    reconstructedWavBlob,
    previewTimeSec,
    previewOrig,
    previewRec,
    previewErr,
    spectrumBefore,
    spectrumAfter,
    rmse: fidelity.rmse,
    snrDb: fidelity.snrDb,
    correlation: fidelity.correlation,
    fftCtftRelationNote:
      `Continuous-Time Fourier Transform approximated numerically via windowed FFT bins X_CTFT(k·Δf) ≈ Δt · X_FFT[k] with Δt = ${(
        1000 / fs
      ).toFixed(4)} ms, fs = ${fs} Hz, and Δf = fs/N_FFT = ${(fs / 4096).toFixed(2)} Hz.`,
  };
}

export type AudioHilbertProcessedMode = 'inverse-hilbert' | 'envelope-am' | 'ssb-shift';

export interface AudioHilbertTransformOptions {
  processedMode?: AudioHilbertProcessedMode;
  ssbShiftHz?: number;
  preserveStereo?: boolean;
  yieldToUi?: boolean;
  onProgress?: (pct: number, detail: string) => void;
  abortSignal?: AbortSignal;
}

export interface AudioHilbertTransformResult {
  sampleRate: number;
  durationSec: number;
  sampleCount: number;
  originalWavBlob: Blob;
  hilbertWavBlob: Blob;
  reconstructedWavBlob: Blob;
  previewTimeSec: number[];
  previewOrig: number[];
  previewHilbert: number[];
  previewEnvelope: number[];
  previewRec: number[];
  previewInstPhaseDeg: number[];
  previewInstFreqHz: number[];
  spectrumOrig: SpectrumResult;
  spectrumHilbert: SpectrumResult;
  spectrumRec: SpectrumResult;
  rmseReconstruction: number;
  snrReconstructionDb: number;
  correlationReconstruction: number;
  quadratureOrthogonality: number;
}

async function computeFullHilbertBuffer(
  src: Float32Array,
  options?: {
    yieldToUi?: boolean;
    onProgress?: (pct: number) => void;
    abortSignal?: AbortSignal;
  }
): Promise<Float32Array> {
  const N = src.length;
  const out = new Float32Array(N);
  const CHUNK = 16384;
  const PAD = 1024;
  const totalChunks = Math.max(1, Math.ceil(N / CHUNK));

  for (let c = 0; c < totalChunks; c++) {
    if (options?.abortSignal?.aborted) {
      throw new Error('Audio Hilbert Transform cancelled.');
    }
    const start = c * CHUNK;
    const end = Math.min(N, start + CHUNK);
    const len = end - start;
    const padL = Math.min(PAD, start);
    const padR = Math.min(PAD, N - end);
    const slice = src.subarray(start - padL, end + padR);
    const f64 = new Float64Array(slice.length);
    for (let i = 0; i < slice.length; i++) f64[i] = slice[i];
    const h = computeHilbertTransform(f64);
    for (let i = 0; i < len; i++) {
      out[start + i] = Math.max(-1, Math.min(1, h[padL + i]));
    }
    options?.onProgress?.(Math.round(((c + 1) / totalChunks) * 100));
    if (options?.yieldToUi && c < totalChunks - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  return out;
}

/**
 * Full-duration Audio Hilbert Transform & Analytic Signal engine producing 3 playable WAVs:
 * 1) Original audio x(t)
 * 2) Hilbert-transformed audio H{x(t)}
 * 3) Reconstructed/processed audio (-H{H{x(t)}}, Analytic Envelope, or SSB Frequency Shift)
 */
export async function processFullAudioHilbert(
  audio: MultiChannelAudioData,
  channel: AudioChannelChoice,
  options: AudioHilbertTransformOptions = {}
): Promise<AudioHilbertTransformResult> {
  const fs = Math.max(1000, audio.sampleRate);
  const processedMode = options.processedMode ?? 'inverse-hilbert';
  const ssbShiftHz = options.ssbShiftHz ?? 350;
  const doStereo = Boolean(options.preserveStereo) && audio.channels >= 2;
  const origPrimary = doStereo ? audio.left : getAudioChannelArray(audio, channel);
  const N = origPrimary.length;

  options.onProgress?.(5, 'Computing forward Hilbert transform H{x(t)}');
  const hilbL = await computeFullHilbertBuffer(origPrimary, {
    yieldToUi: options.yieldToUi,
    abortSignal: options.abortSignal,
    onProgress: (p) => options.onProgress?.(5 + Math.round(p * 0.35), `H{x(t)} (${p}%)`),
  });

  let hilbR: Float32Array | null = null;
  if (doStereo) {
    hilbR = await computeFullHilbertBuffer(audio.right, {
      yieldToUi: options.yieldToUi,
      abortSignal: options.abortSignal,
      onProgress: (p) =>
        options.onProgress?.(40 + Math.round(p * 0.2), `Right channel H{x(t)} (${p}%)`),
    });
  }

  const buildProcessed = async (
    orig: Float32Array,
    hilb: Float32Array,
    pctOffset: number
  ): Promise<Float32Array> => {
    const out = new Float32Array(orig.length);
    if (processedMode === 'inverse-hilbert') {
      const h2 = await computeFullHilbertBuffer(hilb, {
        yieldToUi: options.yieldToUi,
        abortSignal: options.abortSignal,
        onProgress: (p) =>
          options.onProgress?.(pctOffset + Math.round(p * 0.25), `Inverse Hilbert (${p}%)`),
      });
      for (let i = 0; i < orig.length; i++) {
        out[i] = Math.max(-1, Math.min(1, -h2[i]));
      }
    } else if (processedMode === 'envelope-am') {
      for (let i = 0; i < orig.length; i++) {
        out[i] = Math.max(-1, Math.min(1, Math.hypot(orig[i], hilb[i])));
      }
    } else {
      // Analytic SSB shift: Re{ (x(t) + j H{x(t)}) e^{j 2 pi f_shift t} }
      for (let i = 0; i < orig.length; i++) {
        const ang = 2 * Math.PI * ssbShiftHz * (i / fs);
        const val = orig[i] * Math.cos(ang) - hilb[i] * Math.sin(ang);
        out[i] = Math.max(-1, Math.min(1, val));
      }
    }
    return out;
  };

  const recL = await buildProcessed(origPrimary, hilbL, 60);
  const recR = doStereo && hilbR ? await buildProcessed(audio.right, hilbR, 80) : null;

  options.onProgress?.(92, 'Encoding Original, Hilbert & Reconstructed WAV files');
  const originalWavBlob =
    doStereo && audio.channels >= 2
      ? createWavBlobFromStereo(audio.left, audio.right, fs)
      : createWavBlobFromMono(origPrimary, fs);
  const hilbertWavBlob =
    doStereo && hilbR
      ? createWavBlobFromStereo(hilbL, hilbR, fs)
      : createWavBlobFromMono(hilbL, fs);
  const reconstructedWavBlob =
    doStereo && recR
      ? createWavBlobFromStereo(recL, recR, fs)
      : createWavBlobFromMono(recL, fs);

  const specLen = Math.min(N, 16384);
  const fftN = Math.min(16384, Math.max(2048, nextPowerOfTwo(specLen)));
  const spectrumOrig = computeSpectrum(Float64Array.from(origPrimary.subarray(0, specLen)), fs, 'hann', fftN);
  const spectrumHilbert = computeSpectrum(Float64Array.from(hilbL.subarray(0, specLen)), fs, 'hann', fftN);
  const spectrumRec = computeSpectrum(Float64Array.from(recL.subarray(0, specLen)), fs, 'hann', fftN);

  // Waveform & instantaneous analytic previews
  const maxPts = 1600;
  const stride = Math.max(1, Math.floor(N / maxPts));
  const previewTimeSec: number[] = [];
  const previewOrig: number[] = [];
  const previewHilbert: number[] = [];
  const previewEnvelope: number[] = [];
  const previewRec: number[] = [];
  const previewPhaseRad: number[] = [];

  for (let i = 0; i < N && previewTimeSec.length < maxPts; i += stride) {
    const xi = origPrimary[i];
    const hi = hilbL[i];
    previewTimeSec.push(i / fs);
    previewOrig.push(xi);
    previewHilbert.push(hi);
    previewEnvelope.push(Math.hypot(xi, hi));
    previewRec.push(recL[i]);
    previewPhaseRad.push(Math.atan2(hi, xi));
  }

  // Unwrap phase and estimate local instantaneous frequency across preview
  const unwrapped = new Float64Array(previewPhaseRad.length);
  if (previewPhaseRad.length > 0) {
    unwrapped[0] = previewPhaseRad[0];
    for (let i = 1; i < previewPhaseRad.length; i++) {
      let d = previewPhaseRad[i] - previewPhaseRad[i - 1];
      while (d > Math.PI) d -= 2 * Math.PI;
      while (d < -Math.PI) d += 2 * Math.PI;
      unwrapped[i] = unwrapped[i - 1] + d;
    }
  }
  const previewInstPhaseDeg = Array.from(unwrapped, (r) => (r * 180) / Math.PI);
  const previewInstFreqHz = new Array<number>(previewPhaseRad.length).fill(0);
  for (let i = 1; i < previewPhaseRad.length - 1; i++) {
    const dtPrev = previewTimeSec[i + 1] - previewTimeSec[i - 1];
    previewInstFreqHz[i] =
      previewEnvelope[i] > 1e-4 && dtPrev > 0
        ? (unwrapped[i + 1] - unwrapped[i - 1]) / (2 * Math.PI * dtPrev)
        : 0;
  }

  let dot = 0;
  let normX = 0;
  let normH = 0;
  for (let i = 0; i < N; i++) {
    dot += origPrimary[i] * hilbL[i];
    normX += origPrimary[i] * origPrimary[i];
    normH += hilbL[i] * hilbL[i];
  }
  const quadratureOrthogonality =
    normX > 1e-12 && normH > 1e-12 ? dot / Math.sqrt(normX * normH) : 0;

  const fidelity = computeArrayFidelity(origPrimary, recL);
  options.onProgress?.(100, 'Full audio Hilbert transform complete');

  return {
    sampleRate: fs,
    durationSec: N / fs,
    sampleCount: N,
    originalWavBlob,
    hilbertWavBlob,
    reconstructedWavBlob,
    previewTimeSec,
    previewOrig,
    previewHilbert,
    previewEnvelope,
    previewRec,
    previewInstPhaseDeg,
    previewInstFreqHz,
    spectrumOrig,
    spectrumHilbert,
    spectrumRec,
    rmseReconstruction: fidelity.rmse,
    snrReconstructionDb: fidelity.snrDb,
    correlationReconstruction: fidelity.correlation,
    quadratureOrthogonality,
  };
}

// =========================================================================
// FULL-SEQUENCE VIDEO 2D-CTFT/IFFT & HILBERT TRANSFORMS
// =========================================================================

export interface VideoCTFTFrameResult {
  index: number;
  timestampSec: number;
  width: number;
  height: number;
  spectrumRgba: Uint8ClampedArray;
  reconstructedRgba: Uint8ClampedArray;
  mse: number;
  rmse: number;
  psnrDb: number;
  ssim: number;
}

export interface FullVideoCTFTResult {
  frames: VideoCTFTFrameResult[];
  durationSec: number;
  frameCount: number;
  avgPsnrDb: number;
  avgSsim: number;
  avgRmse: number;
  resolution: string;
}

function transformPlane2DFFT(
  plane: Float64Array,
  width: number,
  height: number,
  filterType: 'none' | 'lowpass' | 'highpass',
  cutoffFraction: number
): { reconstructed: Float64Array; shiftedLogMag: Float64Array; fftW: number; fftH: number } {
  const fftW = nextPowerOfTwo(width);
  const fftH = nextPowerOfTwo(height);
  const gridRe = new Float64Array(fftW * fftH);
  const gridIm = new Float64Array(fftW * fftH);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      gridRe[y * fftW + x] = plane[y * width + x];
    }
  }

  // Row 1D FFTs
  const rowRe = new Float64Array(fftW);
  const rowIm = new Float64Array(fftW);
  for (let y = 0; y < height; y++) {
    const off = y * fftW;
    rowRe.set(gridRe.subarray(off, off + fftW));
    rowIm.fill(0);
    fftInPlace(rowRe, rowIm, false);
    gridRe.set(rowRe, off);
    gridIm.set(rowIm, off);
  }

  // Column 1D FFTs
  const colRe = new Float64Array(fftH);
  const colIm = new Float64Array(fftH);
  for (let x = 0; x < fftW; x++) {
    for (let y = 0; y < fftH; y++) {
      colRe[y] = gridRe[y * fftW + x];
      colIm[y] = gridIm[y * fftW + x];
    }
    fftInPlace(colRe, colIm, false);
    for (let y = 0; y < fftH; y++) {
      gridRe[y * fftW + x] = colRe[y];
      gridIm[y * fftW + x] = colIm[y];
    }
  }

  // Build shifted log magnitude & apply 2D frequency mask
  const shiftedLogMag = new Float64Array(width * height);
  const halfW = fftW >> 1;
  const halfH = fftH >> 1;
  const maxR = Math.hypot(halfW, halfH);
  const cutR = Math.max(0.03, Math.min(1.0, cutoffFraction)) * maxR;

  let maxLog = 1e-6;
  const rawLog = new Float64Array(fftW * fftH);
  for (let y = 0; y < fftH; y++) {
    const fy = y <= halfH ? y : y - fftH;
    for (let x = 0; x < fftW; x++) {
      const fx = x <= halfW ? x : x - fftW;
      const idx = y * fftW + x;
      const mag = Math.hypot(gridRe[idx], gridIm[idx]);
      const lv = Math.log1p(mag);
      rawLog[idx] = lv;
      if (lv > maxLog) maxLog = lv;

      if (filterType !== 'none') {
        const dist = Math.hypot(fx, fy);
        let gain = 1;
        if (filterType === 'lowpass') {
          gain = 1 / Math.sqrt(1 + Math.pow(dist / Math.max(1, cutR), 6));
        } else {
          // Highpass preserves DC slightly? No, sharp Butterworth HPF (keep small DC visibility optional or pure HPF)
          gain =
            dist < 1e-6
              ? 0.05
              : 1 / Math.sqrt(1 + Math.pow(Math.max(1, cutR) / dist, 6));
        }
        gridRe[idx] *= gain;
        gridIm[idx] *= gain;
      }
    }
  }

  // Resample shifted FFT log magnitude into width x height preview buffer
  for (let py = 0; py < height; py++) {
    const sy = Math.floor((py / height) * fftH);
    const srcY = (sy + halfH) % fftH;
    for (let px = 0; px < width; px++) {
      const sx = Math.floor((px / width) * fftW);
      const srcX = (sx + halfW) % fftW;
      shiftedLogMag[py * width + px] = rawLog[srcY * fftW + srcX] / maxLog;
    }
  }

  // Inverse Column FFTs
  for (let x = 0; x < fftW; x++) {
    for (let y = 0; y < fftH; y++) {
      colRe[y] = gridRe[y * fftW + x];
      colIm[y] = gridIm[y * fftW + x];
    }
    fftInPlace(colRe, colIm, true);
    for (let y = 0; y < fftH; y++) {
      gridRe[y * fftW + x] = colRe[y];
      gridIm[y * fftW + x] = colIm[y];
    }
  }

  // Inverse Row FFTs
  const reconstructed = new Float64Array(width * height);
  for (let y = 0; y < height; y++) {
    const off = y * fftW;
    rowRe.set(gridRe.subarray(off, off + fftW));
    rowIm.set(gridIm.subarray(off, off + fftW));
    fftInPlace(rowRe, rowIm, true);
    for (let x = 0; x < width; x++) {
      reconstructed[y * width + x] = Math.max(0, Math.min(1, rowRe[x]));
    }
  }

  return { reconstructed, shiftedLogMag, fftW, fftH };
}

/**
 * Full-sequence Video 2D CTFT/FFT + 2D IFFT transform preserving every frame's index & timestamp.
 */
export async function processFullVideoCTFT(
  frames: ExtractedVideoFrameData[],
  meta: ExtractedVideoMetadata,
  options: {
    component?: VideoComponentChoice;
    filterType?: 'none' | 'lowpass' | 'highpass';
    cutoffFraction?: number;
    yieldToUi?: boolean;
    onProgress?: (pct: number, detail: string) => void;
    abortSignal?: AbortSignal;
  } = {}
): Promise<FullVideoCTFTResult> {
  const component = options.component ?? 'luminance';
  const filterType = options.filterType ?? 'none';
  const cutoffFraction = options.cutoffFraction ?? 0.45;
  const outFrames: VideoCTFTFrameResult[] = [];
  let sumPsnr = 0;
  let sumSsim = 0;
  let sumRmse = 0;

  for (let f = 0; f < frames.length; f++) {
    if (options.abortSignal?.aborted) {
      throw new Error('Video 2D CTFT/IFFT processing cancelled.');
    }
    const fr = frames[f];
    const { width: w, height: h, rgba } = fr;
    const pixCount = w * h;
    const recRgba = new Uint8ClampedArray(pixCount * 4);
    const specRgba = new Uint8ClampedArray(pixCount * 4);

    let sqErr = 0;
    const chCount = component === 'rgb' ? 3 : 1;

    if (component === 'rgb') {
      const planes = [new Float64Array(pixCount), new Float64Array(pixCount), new Float64Array(pixCount)];
      for (let p = 0; p < pixCount; p++) {
        planes[0][p] = rgba[p * 4] / 255;
        planes[1][p] = rgba[p * 4 + 1] / 255;
        planes[2][p] = rgba[p * 4 + 2] / 255;
      }
      const res = planes.map((pl) => transformPlane2DFFT(pl, w, h, filterType, cutoffFraction));
      for (let p = 0; p < pixCount; p++) {
        const idx = p * 4;
        for (let c = 0; c < 3; c++) {
          const rVal = res[c].reconstructed[p];
          const u8 = Math.round(rVal * 255);
          recRgba[idx + c] = u8;
          const d = u8 - rgba[idx + c];
          sqErr += d * d;
        }
        recRgba[idx + 3] = 255;

        const lumSpec =
          (0.299 * res[0].shiftedLogMag[p] +
            0.587 * res[1].shiftedLogMag[p] +
            0.114 * res[2].shiftedLogMag[p]) *
          255;
        const sU8 = Math.round(Math.min(255, lumSpec));
        specRgba[idx] = Math.min(255, Math.round(sU8 * 0.45));
        specRgba[idx + 1] = Math.min(255, Math.round(sU8 * 0.85));
        specRgba[idx + 2] = sU8;
        specRgba[idx + 3] = 255;
      }
    } else {
      const plane = new Float64Array(pixCount);
      for (let p = 0; p < pixCount; p++) {
        const idx = p * 4;
        if (component === 'red') plane[p] = rgba[idx] / 255;
        else if (component === 'green') plane[p] = rgba[idx + 1] / 255;
        else if (component === 'blue') plane[p] = rgba[idx + 2] / 255;
        else plane[p] = (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) / 255;
      }
      const res = transformPlane2DFFT(plane, w, h, filterType, cutoffFraction);
      for (let p = 0; p < pixCount; p++) {
        const idx = p * 4;
        const u8 = Math.round(res.reconstructed[p] * 255);
        const origU8 = Math.round(plane[p] * 255);
        const d = u8 - origU8;
        sqErr += d * d;

        if (component === 'red') {
          recRgba[idx] = u8;
        } else if (component === 'green') {
          recRgba[idx + 1] = u8;
        } else if (component === 'blue') {
          recRgba[idx + 2] = u8;
        } else {
          recRgba[idx] = u8;
          recRgba[idx + 1] = u8;
          recRgba[idx + 2] = u8;
        }
        recRgba[idx + 3] = 255;

        const sU8 = Math.round(Math.min(255, res.shiftedLogMag[p] * 255));
        specRgba[idx] = Math.min(255, Math.round(sU8 * 0.55));
        specRgba[idx + 1] = Math.min(255, Math.round(sU8 * 0.85));
        specRgba[idx + 2] = sU8;
        specRgba[idx + 3] = 255;
      }
    }

    const mse = sqErr / Math.max(1, pixCount * chCount);
    const rmse = Math.sqrt(mse);
    const psnrDb = mse > 1e-6 ? 10 * Math.log10((255 * 255) / mse) : 60;
    const ssim = computeFrameSSIM(rgba, recRgba, w, h);

    outFrames.push({
      index: fr.index,
      timestampSec: fr.timestampSec,
      width: w,
      height: h,
      spectrumRgba: specRgba,
      reconstructedRgba: recRgba,
      mse,
      rmse,
      psnrDb,
      ssim,
    });

    sumPsnr += psnrDb;
    sumSsim += ssim;
    sumRmse += rmse;
    options.onProgress?.(
      Math.round(((f + 1) / Math.max(1, frames.length)) * 100),
      `2D FFT/IFFT frame ${f + 1}/${frames.length}`
    );
    if (options.yieldToUi && f % 2 === 1 && f < frames.length - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  const cnt = Math.max(1, outFrames.length);
  return {
    frames: outFrames,
    durationSec: meta.durationSec,
    frameCount: outFrames.length,
    avgPsnrDb: sumPsnr / cnt,
    avgSsim: sumSsim / cnt,
    avgRmse: sumRmse / cnt,
    resolution: `${meta.extractWidth}×${meta.extractHeight}`,
  };
}

export interface VideoHilbertFrameResult {
  index: number;
  timestampSec: number;
  width: number;
  height: number;
  hilbertVisualRgba: Uint8ClampedArray;
  envelopeVisualRgba: Uint8ClampedArray;
  reconstructedRgba: Uint8ClampedArray;
  mse: number;
  rmse: number;
  psnrDb: number;
  ssim: number;
  scanOrig: number[];
  scanHilbert: number[];
  scanEnvelope: number[];
  scanRec: number[];
}

export interface FullVideoHilbertResult {
  frames: VideoHilbertFrameResult[];
  durationSec: number;
  frameCount: number;
  avgPsnrDb: number;
  avgSsim: number;
  avgRmse: number;
  resolution: string;
}

function hilbertProcessPlane(
  plane: Float64Array,
  width: number,
  height: number
): { hilbCentered: Float64Array; envelope: Float64Array; reconstructed: Float64Array } {
  const pixCount = width * height;
  const hilbCentered = new Float64Array(pixCount);
  const envelope = new Float64Array(pixCount);
  const reconstructed = new Float64Array(pixCount);
  const fftLen = nextPowerOfTwo(width);
  const halfN = fftLen >> 1;

  const fullHilbert = (input: Float64Array): Float64Array => {
    const re = new Float64Array(fftLen);
    const im = new Float64Array(fftLen);
    re.set(input.subarray(0, Math.min(input.length, fftLen)));
    fftInPlace(re, im, false);
    for (let k = 1; k < halfN; k++) {
      re[k] *= 2;
      im[k] *= 2;
    }
    for (let k = halfN + 1; k < fftLen; k++) {
      re[k] = 0;
      im[k] = 0;
    }
    fftInPlace(re, im, true);
    return im;
  };

  for (let y = 0; y < height; y++) {
    const off = y * width;
    let mean = 0;
    for (let x = 0; x < width; x++) {
      mean += plane[off + x];
    }
    mean /= Math.max(1, width);
    const ac = new Float64Array(width);
    for (let x = 0; x < width; x++) ac[x] = plane[off + x] - mean;

    const hFull = fullHilbert(ac);
    const h2Full = fullHilbert(hFull);
    for (let x = 0; x < width; x++) {
      const p = off + x;
      hilbCentered[p] = hFull[x];
      envelope[p] = Math.min(1, mean + Math.hypot(ac[x], hFull[x]));
      // Exact inverse Hilbert identity: H{H{x}} = -(x - mean) => x = mean - H{H{x}}
      reconstructed[p] = Math.max(0, Math.min(1, mean - h2Full[x]));
    }
  }

  return { hilbCentered, envelope, reconstructed };
}

/**
 * Full-sequence Video Hilbert Transform & Inverse Reconstruction preserving frame order & timestamps.
 */
export async function processFullVideoHilbert(
  frames: ExtractedVideoFrameData[],
  meta: ExtractedVideoMetadata,
  options: {
    component?: VideoComponentChoice;
    scanRow?: number;
    yieldToUi?: boolean;
    onProgress?: (pct: number, detail: string) => void;
    abortSignal?: AbortSignal;
  } = {}
): Promise<FullVideoHilbertResult> {
  const component = options.component ?? 'luminance';
  const outFrames: VideoHilbertFrameResult[] = [];
  let sumPsnr = 0;
  let sumSsim = 0;
  let sumRmse = 0;

  for (let f = 0; f < frames.length; f++) {
    if (options.abortSignal?.aborted) {
      throw new Error('Video Hilbert processing cancelled.');
    }
    const fr = frames[f];
    const { width: w, height: h, rgba } = fr;
    const pixCount = w * h;
    const hilbertVisualRgba = new Uint8ClampedArray(pixCount * 4);
    const envelopeVisualRgba = new Uint8ClampedArray(pixCount * 4);
    const reconstructedRgba = new Uint8ClampedArray(pixCount * 4);

    let sqErr = 0;
    const chCount = component === 'rgb' ? 3 : 1;
    const rowIdx = Math.max(0, Math.min(h - 1, options.scanRow ?? Math.floor(h / 2)));

    const scanOrig: number[] = new Array(w).fill(0);
    const scanHilbert: number[] = new Array(w).fill(0);
    const scanEnvelope: number[] = new Array(w).fill(0);
    const scanRec: number[] = new Array(w).fill(0);

    if (component === 'rgb') {
      const planes = [new Float64Array(pixCount), new Float64Array(pixCount), new Float64Array(pixCount)];
      for (let p = 0; p < pixCount; p++) {
        planes[0][p] = rgba[p * 4] / 255;
        planes[1][p] = rgba[p * 4 + 1] / 255;
        planes[2][p] = rgba[p * 4 + 2] / 255;
      }
      const res = planes.map((pl) => hilbertProcessPlane(pl, w, h));
      for (let p = 0; p < pixCount; p++) {
        const idx = p * 4;
        for (let c = 0; c < 3; c++) {
          const recU8 = Math.round(res[c].reconstructed[p] * 255);
          const envU8 = Math.round(res[c].envelope[p] * 255);
          const hVis = Math.max(0, Math.min(255, Math.round((res[c].hilbCentered[p] + 0.5) * 255)));
          reconstructedRgba[idx + c] = recU8;
          envelopeVisualRgba[idx + c] = envU8;
          hilbertVisualRgba[idx + c] = hVis;
          const d = recU8 - rgba[idx + c];
          sqErr += d * d;
        }
        reconstructedRgba[idx + 3] = 255;
        envelopeVisualRgba[idx + 3] = 255;
        hilbertVisualRgba[idx + 3] = 255;
      }
      for (let x = 0; x < w; x++) {
        const p = rowIdx * w + x;
        scanOrig[x] = 0.299 * planes[0][p] + 0.587 * planes[1][p] + 0.114 * planes[2][p];
        scanHilbert[x] =
          0.299 * res[0].hilbCentered[p] +
          0.587 * res[1].hilbCentered[p] +
          0.114 * res[2].hilbCentered[p];
        scanEnvelope[x] =
          0.299 * res[0].envelope[p] +
          0.587 * res[1].envelope[p] +
          0.114 * res[2].envelope[p];
        scanRec[x] =
          0.299 * res[0].reconstructed[p] +
          0.587 * res[1].reconstructed[p] +
          0.114 * res[2].reconstructed[p];
      }
    } else {
      const plane = new Float64Array(pixCount);
      for (let p = 0; p < pixCount; p++) {
        const idx = p * 4;
        if (component === 'red') plane[p] = rgba[idx] / 255;
        else if (component === 'green') plane[p] = rgba[idx + 1] / 255;
        else if (component === 'blue') plane[p] = rgba[idx + 2] / 255;
        else plane[p] = (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) / 255;
      }
      const res = hilbertProcessPlane(plane, w, h);
      for (let p = 0; p < pixCount; p++) {
        const idx = p * 4;
        const recU8 = Math.round(res.reconstructed[p] * 255);
        const origU8 = Math.round(plane[p] * 255);
        const d = recU8 - origU8;
        sqErr += d * d;

        const envU8 = Math.round(res.envelope[p] * 255);
        const hMagU8 = Math.max(0, Math.min(255, Math.round((res.hilbCentered[p] + 0.5) * 255)));

        if (component === 'red') {
          reconstructedRgba[idx] = recU8;
          envelopeVisualRgba[idx] = envU8;
        } else if (component === 'green') {
          reconstructedRgba[idx + 1] = recU8;
          envelopeVisualRgba[idx + 1] = envU8;
        } else if (component === 'blue') {
          reconstructedRgba[idx + 2] = recU8;
          envelopeVisualRgba[idx + 2] = envU8;
        } else {
          reconstructedRgba[idx] = recU8;
          reconstructedRgba[idx + 1] = recU8;
          reconstructedRgba[idx + 2] = recU8;
          envelopeVisualRgba[idx] = envU8;
          envelopeVisualRgba[idx + 1] = envU8;
          envelopeVisualRgba[idx + 2] = envU8;
        }
        reconstructedRgba[idx + 3] = 255;
        envelopeVisualRgba[idx + 3] = 255;

        // Signed-color visualization for Hilbert quadrature response
        const pos = Math.max(0, res.hilbCentered[p]);
        const neg = Math.max(0, -res.hilbCentered[p]);
        hilbertVisualRgba[idx] = Math.min(255, Math.round(neg * 420));
        hilbertVisualRgba[idx + 1] = Math.min(255, Math.round((pos + neg) * 180));
        hilbertVisualRgba[idx + 2] = Math.min(255, Math.round(pos * 420));
        if (pos === 0 && neg === 0) {
          hilbertVisualRgba[idx] = hMagU8;
          hilbertVisualRgba[idx + 1] = hMagU8;
          hilbertVisualRgba[idx + 2] = hMagU8;
        }
        hilbertVisualRgba[idx + 3] = 255;
      }

      for (let x = 0; x < w; x++) {
        const p = rowIdx * w + x;
        scanOrig[x] = plane[p];
        scanHilbert[x] = res.hilbCentered[p];
        scanEnvelope[x] = res.envelope[p];
        scanRec[x] = res.reconstructed[p];
      }
    }

    const mse = sqErr / Math.max(1, pixCount * chCount);
    const rmse = Math.sqrt(mse);
    const psnrDb = mse > 1e-6 ? 10 * Math.log10((255 * 255) / mse) : 60;
    const ssim = computeFrameSSIM(rgba, reconstructedRgba, w, h);

    outFrames.push({
      index: fr.index,
      timestampSec: fr.timestampSec,
      width: w,
      height: h,
      hilbertVisualRgba,
      envelopeVisualRgba,
      reconstructedRgba,
      mse,
      rmse,
      psnrDb,
      ssim,
      scanOrig,
      scanHilbert,
      scanEnvelope,
      scanRec,
    });

    sumPsnr += psnrDb;
    sumSsim += ssim;
    sumRmse += rmse;
    options.onProgress?.(
      Math.round(((f + 1) / Math.max(1, frames.length)) * 100),
      `Hilbert frame ${f + 1}/${frames.length}`
    );
    if (options.yieldToUi && f % 4 === 3 && f < frames.length - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  const cnt = Math.max(1, outFrames.length);
  return {
    frames: outFrames,
    durationSec: meta.durationSec,
    frameCount: outFrames.length,
    avgPsnrDb: sumPsnr / cnt,
    avgSsim: sumSsim / cnt,
    avgRmse: sumRmse / cnt,
    resolution: `${meta.extractWidth}×${meta.extractHeight}`,
  };
}
