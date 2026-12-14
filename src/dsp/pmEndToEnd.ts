import {
  besselJ,
  computeCorrelation,
} from './angleMod';
import {
  applyCommunicationChannel,
  type ChannelConfig,
  type ChannelMode,
  type ExtendedChannelResult,
} from './channel';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
  type CtMessageConfig,
} from './ctMessageAdapter';
import { computeSpectrum, fftInPlace, nextPowerOfTwo } from './fft';
import { computeHilbertTransform } from './hilbert';
import { computePerformanceComparison } from './performance';
import type { SpectrumResult, WindowType } from './types';

export type PmClassicWaveform =
  | 'cosine'
  | 'sine'
  | 'composite'
  | 'square'
  | 'triangle'
  | 'sawtooth';

export type PmTxMethod = 'direct' | 'indirect';
export type PmRxMode = 'pll' | 'discriminator' | 'comparison';
export type PmDiffMode = 'central-diff' | 'backward-diff' | 'bandlimited-diff';
export type PmPllParamMode = 'bw-damping' | 'pi-gains';
export type PmIntegratorMode = 'trapezoidal' | 'leaky';
export type PmRegime = 'NBPM' | 'Transition' | 'WBPM';

export interface SignalSummaryStats {
  peakV: number;
  rmsV: number;
  meanPowerW: number;
}

export interface PmMessageConfig {
  sourceMode: 'classic' | 'ct';
  waveform: PmClassicWaveform;
  amplitudeV: number;
  frequencyHz: number;
  phaseDeg: number;
  dcOffsetV: number;
  comp2AmplitudeV: number;
  comp2FrequencyHz: number;
  comp2PhaseDeg: number;
  smoothSquare: boolean;
  durationSec: number;
  samplingMode: 'auto' | 'custom';
  customSampleRateHz: number;
  ctConfig: CtMessageConfig;
  rawSamples?: Float64Array | Float32Array | null;
  rawSampleRateHz?: number;
  messageBandwidthHz?: number;
  audioGain?: number;
  audioNormalize?: boolean;
}

export interface PmTransmitterConfig {
  method: PmTxMethod;
  carrierAmplitudeV: number;
  carrierFrequencyHz: number;
  carrierPhaseDeg: number;
  kpRadPerV: number;
  // Direct PM gains
  directMessageGain: number;
  directModulatorGain: number;
  directOutputGain: number;
  // Indirect VCO-Based PM gains
  indirectMessageGain: number;
  differentiatorMode: PmDiffMode;
  differentiatorSmoothCutoffHz: number;
  differentiatorGain: number;
  linkVcoCenterToFc: boolean;
  vcoCenterFreqHz: number;
  vcoSensitivityScale: number;
  vcoInitialPhaseDeg: number;
  vcoFreqControlGain: number;
  indirectOutputGain: number;
  windowType: WindowType;
}

export type PmChannelConfig = ChannelConfig & {
  mode: ChannelMode;
  gain: number;
  noiseEnabled: boolean;
  snrDb: number;
  narrowbandFreqHz: number;
  narrowbandAmplitude: number;
  narrowbandPhaseDeg: number;
};

export interface PmPllConfig {
  limiterEnabled: boolean;
  linkInitFreqToFc: boolean;
  initialFreqHz: number;
  initialPhaseDeg: number;
  phaseDetectorGain: number;
  paramMode: PmPllParamMode;
  loopBandwidthHz: number;
  dampingFactor: number;
  kpGain: number;
  kiGain: number;
  ncoRangeHz: number;
  pdLpfCutoffHz: number;
  outputLpfCutoffHz: number;
  outputGain: number;
  acquisitionWindowMs: number;
}

export interface PmDiscriminatorConfig {
  discriminatorBandwidthHz: number;
  differentiatorMode: PmDiffMode;
  differentiatorGain: number;
  discriminatorSensitivity: number;
  envelopeLpfCutoffHz: number;
  integratorMode: PmIntegratorMode;
  integratorTauSec: number;
  dcRestorationEnabled: boolean;
  dcCutoffHz: number;
  outputLpfCutoffHz: number;
  outputGain: number;
}

export interface PmEndToEndConfig {
  message: PmMessageConfig;
  tx: PmTransmitterConfig;
  channel: PmChannelConfig;
  pll: PmPllConfig;
  discriminator: PmDiscriminatorConfig;
}

export interface PmBesselRow {
  order: number;
  jn: number;
  amplitudeV: number;
  lowerFreqHz: number;
  upperFreqHz: number;
}

export interface PmAnalysisStageResult {
  t: Float64Array;
  fs: number;
  durationSec: number;
  message: Float64Array;
  messageDerivative: Float64Array;
  phaseContributionRad: Float64Array;
  phaseDeviationRad: Float64Array;
  instantaneousPhaseWrappedRad: Float64Array;
  instantaneousPhaseUnwrappedRad: Float64Array;
  freqDeviationHz: Float64Array;
  instantaneousFreqHz: Float64Array;
  messageAmplitudeV: number;
  messageRmsV: number;
  messageFrequencyHz: number;
  messageBandwidthHz: number;
  carrierFrequencyHz: number;
  maxPhaseDeviationRad: number;
  maxFreqDeviationHz: number;
  modulationIndexBetaP: number;
  carsonBandwidthHz: number;
  regime: PmRegime;
  spectra: {
    message: SpectrumResult;
  };
}

export interface PmTransmitterStageResult {
  t: Float64Array;
  fs: number;
  method: PmTxMethod;
  rawMessage: Float64Array;
  carrier: Float64Array;
  // Direct PM
  directMessageAfterGain: Float64Array;
  directPhaseDeviation: Float64Array;
  directModulatorCore: Float64Array;
  directPmOutput: Float64Array;
  // Indirect VCO PM
  indirectMessageAfterGain: Float64Array;
  indirectDifferentiatorOut: Float64Array;
  indirectVcoFreqControlHz: Float64Array;
  indirectPmOutput: Float64Array;
  // Selected TX output
  transmitted: Float64Array;
  activePhaseDeviation: Float64Array;
  activeInstFreqHz: Float64Array;
  betaP: number;
  regime: PmRegime;
  peakPhaseDevRad: number;
  peakFreqDevHz: number;
  carsonBandwidthHz: number;
  envelopeVariationPct: number;
  directVsIndirectMaxDiffV: number;
  directVsIndirectCorrelation: number;
  besselCarrierAmpV: number;
  besselRows: PmBesselRow[];
  spectra: {
    rawMessage: SpectrumResult;
    carrier: SpectrumResult;
    directMessageAfterGain: SpectrumResult;
    directModulatorCore: SpectrumResult;
    directPmOutput: SpectrumResult;
    indirectPmOutput: SpectrumResult;
    transmitted: SpectrumResult;
  };
  stats: {
    rawMessage: SignalSummaryStats;
    carrier: SignalSummaryStats;
    directMessageAfterGain: SignalSummaryStats;
    directPhaseDeviation: SignalSummaryStats;
    directModulatorCore: SignalSummaryStats;
    directPmOutput: SignalSummaryStats;
    indirectMessageAfterGain: SignalSummaryStats;
    indirectDifferentiatorOut: SignalSummaryStats;
    indirectVcoFreqControlHz: SignalSummaryStats;
    indirectPmOutput: SignalSummaryStats;
    transmitted: SignalSummaryStats;
  };
}

export interface PmChannelStageResult {
  mode: ChannelMode;
  t: Float64Array;
  fs: number;
  inputSignal: Float64Array;
  rawChannel: ExtendedChannelResult;
  finalOutput: Float64Array;
  channelFreqOffsetHz: number;
  spectra: {
    input: SpectrumResult;
    afterGain: SpectrumResult;
    afterBandwidth: SpectrumResult;
    afterPhase: SpectrumResult;
    afterAwgn: SpectrumResult;
    afterThermal: SpectrumResult;
    afterImpulse: SpectrumResult;
    afterInterference: SpectrumResult;
    finalOutput: SpectrumResult;
  };
  stats: {
    input: SignalSummaryStats;
    afterGain: SignalSummaryStats;
    afterBandwidth: SignalSummaryStats;
    afterPhase: SignalSummaryStats;
    afterAwgn: SignalSummaryStats;
    afterThermal: SignalSummaryStats;
    afterImpulse: SignalSummaryStats;
    afterInterference: SignalSummaryStats;
    finalOutput: SignalSummaryStats;
  };
}

export interface PmPllReceiverStageResult {
  t: Float64Array;
  fs: number;
  receivedInput: Float64Array;
  frontEndSignal: Float64Array;
  localOscillator: Float64Array;
  phaseDetectorOut: Float64Array;
  phaseErrorRad: Float64Array;
  loopFilterOutHz: Float64Array;
  ncoFreqHzTrace: Float64Array;
  ncoPhaseRadTrace: Float64Array;
  recoveredPhaseDevRad: Float64Array;
  recoveredMessage: Float64Array;
  errorWaveform: Float64Array;
  spectra: {
    receivedInput: SpectrumResult;
    frontEndSignal: SpectrumResult;
    localOscillator: SpectrumResult;
    phaseDetectorOut: SpectrumResult;
    recoveredPhaseDevRad: SpectrumResult;
    recoveredMessage: SpectrumResult;
  };
  stats: {
    receivedInput: SignalSummaryStats;
    frontEndSignal: SignalSummaryStats;
    localOscillator: SignalSummaryStats;
    phaseDetectorOut: SignalSummaryStats;
    recoveredPhaseDevRad: SignalSummaryStats;
    recoveredMessage: SignalSummaryStats;
  };
  telemetry: {
    locked: boolean;
    lockStatusLabel: 'Locked' | 'Acquiring' | 'Unlocked';
    estimatedCarrierFreqHz: number;
    targetRxFreqHz: number;
    estimatedPhaseDeg: number;
    residualFreqErrorHz: number;
    residualPhaseErrorDeg: number;
    acquisitionTimeMs: number | null;
    initialNcoFreqHz: number;
    kpUsedHzPerRad: number;
    kiUsedHzPerRadSec: number;
  };
  metrics: {
    mse: number;
    rmse: number;
    correlation: number;
    outputSnrDb: number;
    steadyMse: number;
    steadyRmse: number;
    steadyCorrelation: number;
    steadyOutputSnrDb: number;
    recoveryDelayMs: number | null;
  };
}

export interface PmDiscReceiverStageResult {
  t: Float64Array;
  fs: number;
  receivedInput: Float64Array;
  bandpassInput: Float64Array;
  differentiatorOut: Float64Array;
  fmDiscriminatorFreqDevHz: Float64Array;
  scalingStageOut: Float64Array;
  integratorOut: Float64Array;
  dcRestoredOut: Float64Array;
  recoveredMessage: Float64Array;
  errorWaveform: Float64Array;
  spectra: {
    receivedInput: SpectrumResult;
    bandpassInput: SpectrumResult;
    differentiatorOut: SpectrumResult;
    fmDiscriminatorFreqDevHz: SpectrumResult;
    integratorOut: SpectrumResult;
    recoveredMessage: SpectrumResult;
  };
  stats: {
    receivedInput: SignalSummaryStats;
    bandpassInput: SignalSummaryStats;
    differentiatorOut: SignalSummaryStats;
    fmDiscriminatorFreqDevHz: SignalSummaryStats;
    scalingStageOut: SignalSummaryStats;
    integratorOut: SignalSummaryStats;
    recoveredMessage: SignalSummaryStats;
  };
  metrics: {
    mse: number;
    rmse: number;
    correlation: number;
    outputSnrDb: number;
    estimatedCarrierFreqHz: number;
    peakDetectedFreqDevHz: number;
    recoveryDelayMs: number;
  };
}

export function createDefaultPmEndToEndConfig(): PmEndToEndConfig {
  return {
    message: {
      sourceMode: 'classic',
      waveform: 'cosine',
      amplitudeV: 1.5,
      frequencyHz: 25,
      phaseDeg: 0,
      dcOffsetV: 0,
      comp2AmplitudeV: 0.75,
      comp2FrequencyHz: 60,
      comp2PhaseDeg: 0,
      smoothSquare: true,
      durationSec: 0.16,
      samplingMode: 'auto',
      customSampleRateHz: 12000,
      ctConfig: {
        ...DEFAULT_CT_MESSAGE_CONFIG,
        signalType: 'cosine',
        amplitude: 1.5,
        frequencyHz: 25,
      },
      rawSamples: null,
    },
    tx: {
      method: 'direct',
      carrierAmplitudeV: 2.0,
      carrierFrequencyHz: 600,
      carrierPhaseDeg: 0,
      kpRadPerV: 1.2,
      directMessageGain: 1.0,
      directModulatorGain: 1.0,
      directOutputGain: 1.0,
      indirectMessageGain: 1.0,
      differentiatorMode: 'central-diff',
      differentiatorSmoothCutoffHz: 240,
      differentiatorGain: 1.0,
      linkVcoCenterToFc: true,
      vcoCenterFreqHz: 600,
      vcoSensitivityScale: 1.0,
      vcoInitialPhaseDeg: 0,
      vcoFreqControlGain: 1.0,
      indirectOutputGain: 1.0,
      windowType: 'hann',
    },
    channel: {
      mode: 'impaired',
      gain: 1.0,
      noiseEnabled: false,
      snrDb: 28,
      awgnMode: 'snr',
      awgnPowerW: 0.01,
      thermalNoiseEnabled: false,
      temperatureK: 290,
      noiseBandwidthHz: 800,
      thermalLoadOhms: 50,
      thermalPreampGainDb: 110,
      impulseNoiseEnabled: false,
      impulseAmplitude: 1.2,
      impulseRatePerSec: 15,
      impulseDurationMs: 1.5,
      narrowbandInterfererEnabled: false,
      narrowbandFreqHz: 650,
      narrowbandAmplitude: 0.35,
      narrowbandPhaseDeg: 0,
      bandwidthLimitEnabled: false,
      bandwidthHz: 1000,
      phaseDistortionDeg: 0,
      freqOffsetHz: 0,
      freqSelectiveEnabled: false,
      freqSelectiveTiltDb: 0,
      freqSelectiveNotchDepthDb: 0,
      noiseSeed: 42,
    },
    pll: {
      limiterEnabled: true,
      linkInitFreqToFc: true,
      initialFreqHz: 600,
      initialPhaseDeg: 0,
      phaseDetectorGain: 1.0,
      paramMode: 'bw-damping',
      loopBandwidthHz: 110,
      dampingFactor: 0.85,
      kpGain: 600,
      kiGain: 180000,
      ncoRangeHz: 200,
      pdLpfCutoffHz: 320,
      outputLpfCutoffHz: 180,
      outputGain: 1.0,
      acquisitionWindowMs: 25,
    },
    discriminator: {
      discriminatorBandwidthHz: 900,
      differentiatorMode: 'central-diff',
      differentiatorGain: 1.0,
      discriminatorSensitivity: 1.0,
      envelopeLpfCutoffHz: 220,
      integratorMode: 'trapezoidal',
      integratorTauSec: 0.15,
      dcRestorationEnabled: true,
      dcCutoffHz: 1.5,
      outputLpfCutoffHz: 180,
      outputGain: 1.0,
    },
  };
}

// =========================================================================
// SHARED SIGNAL UTILITIES
// =========================================================================

export function computeSignalStats(arr: Float64Array): SignalSummaryStats {
  const N = arr.length;
  if (N === 0) return { peakV: 0, rmsV: 0, meanPowerW: 0 };
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < N; i++) {
    const v = arr[i];
    const a = Math.abs(v);
    if (a > peak) peak = a;
    sumSq += v * v;
  }
  const meanPowerW = sumSq / N;
  return { peakV: peak, rmsV: Math.sqrt(meanPowerW), meanPowerW };
}

function wrapToPi(rad: number): number {
  let r = (rad + Math.PI) % (2 * Math.PI);
  if (r < 0) r += 2 * Math.PI;
  return r - Math.PI;
}

function wrapTo180(deg: number): number {
  let d = (deg + 180) % 360;
  if (d < 0) d += 360;
  return d - 180;
}

function specFftSize(len: number): number {
  return Math.min(32768, Math.max(512, nextPowerOfTwo(Math.max(len, 512))));
}

interface Biquad {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function designBiquad(fs: number, cutoffHz: number, q: number): Biquad {
  const fc = Math.min(0.46 * fs, Math.max(1e-5 * fs, cutoffHz));
  const w0 = (2 * Math.PI * fc) / fs;
  const cosW0 = Math.cos(w0);
  const sinW0 = Math.sin(w0);
  const alpha = sinW0 / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 - cosW0) / (2 * a0),
    b1: (1 - cosW0) / a0,
    b2: (1 - cosW0) / (2 * a0),
    a1: (-2 * cosW0) / a0,
    a2: (1 - alpha) / a0,
  };
}

function runBiquad(buf: Float64Array, bq: Biquad) {
  let x1 = buf[0] ?? 0;
  let x2 = x1;
  let y1 = x1;
  let y2 = x1;
  const { b0, b1, b2, a1, a2 } = bq;
  for (let i = 0; i < buf.length; i++) {
    const x0 = buf[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    buf[i] = y0;
    x2 = x1;
    x1 = x0;
    y2 = y1;
    y1 = y0;
  }
}

/**
 * Precision 4th-order zero-phase Butterworth LPF supporting very low cutoffs
 * (>= 1e-5 * fs) so DC-restoration high-pass subtraction preserves 20-30 Hz tones.
 */
export function applyPrecisionZeroPhaseLpf(
  signal: Float64Array,
  fs: number,
  cutoffHz: number
): Float64Array {
  const N = signal.length;
  if (N < 8) return new Float64Array(signal);
  const fc = Math.min(0.46 * fs, Math.max(1e-5 * fs, cutoffHz));
  const pad = Math.min(N - 1, Math.max(32, Math.round((1.5 * fs) / Math.max(1, fc))));
  const padded = new Float64Array(N + 2 * pad);
  const s0 = signal[0];
  const sN = signal[N - 1];
  for (let i = 0; i < pad; i++) {
    padded[i] = 2 * s0 - signal[pad - i];
  }
  padded.set(signal, pad);
  for (let i = 0; i < pad; i++) {
    padded[pad + N + i] = 2 * sN - signal[N - 2 - i];
  }

  const c1 = designBiquad(fs, fc, 0.5411961);
  const c2 = designBiquad(fs, fc, 1.306563);
  runBiquad(padded, c1);
  runBiquad(padded, c2);
  padded.reverse();
  runBiquad(padded, c1);
  runBiquad(padded, c2);
  padded.reverse();
  return padded.slice(pad, pad + N);
}

/**
 * Zero-phase FFT Butterworth passband filter around centerFreqHz.
 */
export function applyZeroPhaseBandpass(
  signal: Float64Array,
  fs: number,
  centerFreqHz: number,
  bandwidthHz: number
): Float64Array {
  const N = signal.length;
  if (N < 8) return new Float64Array(signal);
  const fftN = nextPowerOfTwo(N);
  const re = new Float64Array(fftN);
  const im = new Float64Array(fftN);
  re.set(signal);
  fftInPlace(re, im, false);
  const df = fs / fftN;
  const halfBw = Math.max(10, bandwidthHz * 0.5);
  const evalMag = (fAbs: number) => 1 / Math.sqrt(1 + Math.pow(Math.abs(fAbs - centerFreqHz) / halfBw, 8));

  re[0] *= evalMag(0);
  im[0] *= evalMag(0);
  const halfN = fftN >> 1;
  re[halfN] *= evalMag(halfN * df);
  im[halfN] *= evalMag(halfN * df);
  for (let k = 1; k < halfN; k++) {
    const m = evalMag(k * df);
    re[k] *= m;
    im[k] *= m;
    re[fftN - k] *= m;
    im[fftN - k] *= m;
  }
  fftInPlace(re, im, true);
  return re.slice(0, N);
}

export function computeNoiseSafeDerivative(
  signal: Float64Array,
  fs: number,
  mode: PmDiffMode = 'central-diff',
  smoothCutoffHz?: number
): Float64Array {
  const N = signal.length;
  const out = new Float64Array(N);
  if (N < 2) return out;

  const src =
    mode === 'bandlimited-diff' && smoothCutoffHz && smoothCutoffHz < 0.45 * fs
      ? applyPrecisionZeroPhaseLpf(signal, fs, smoothCutoffHz)
      : signal;

  if (mode === 'backward-diff') {
    out[0] = (src[1] - src[0]) * fs;
    for (let i = 1; i < N; i++) {
      out[i] = (src[i] - src[i - 1]) * fs;
    }
    return out;
  }

  // 4th-order interior central difference, 2nd-order at edges
  out[0] = (-3 * src[0] + 4 * src[1] - (src[2] ?? src[1])) * 0.5 * fs;
  if (N > 2) {
    out[1] = (src[2] - src[0]) * 0.5 * fs;
    for (let i = 2; i < N - 2; i++) {
      out[i] = (-src[i + 2] + 8 * src[i + 1] - 8 * src[i - 1] + src[i - 2]) * (fs / 12);
    }
    out[N - 2] = (src[N - 1] - src[N - 3]) * 0.5 * fs;
    out[N - 1] = (3 * src[N - 1] - 4 * src[N - 2] + src[N - 3]) * 0.5 * fs;
  } else {
    out[1] = (src[1] - src[0]) * fs;
  }
  return out;
}

function classifyPmRegime(betaP: number): PmRegime {
  if (betaP < 0.3) return 'NBPM';
  if (betaP < 1.0) return 'Transition';
  return 'WBPM';
}

function resampleLinear(src: ArrayLike<number>, targetLen: number): Float64Array {
  const srcLen = src.length;
  const out = new Float64Array(targetLen);
  if (srcLen === 0 || targetLen === 0) return out;
  if (srcLen === 1) {
    out.fill(src[0]);
    return out;
  }
  const scale = (srcLen - 1) / Math.max(1, targetLen - 1);
  for (let i = 0; i < targetLen; i++) {
    const pos = i * scale;
    const idx0 = Math.floor(pos);
    const idx1 = Math.min(srcLen - 1, idx0 + 1);
    const frac = pos - idx0;
    out[i] = src[idx0] * (1 - frac) + src[idx1] * frac;
  }
  return out;
}

function generateClassicWaveform(
  cfg: PmMessageConfig,
  t: Float64Array,
  fs: number
): { message: Float64Array; bandwidthHz: number } {
  const N = t.length;
  const msg = new Float64Array(N);
  const A = cfg.amplitudeV;
  const f = cfg.frequencyHz;
  const phi = (cfg.phaseDeg * Math.PI) / 180;
  const dc = cfg.dcOffsetV;
  const w = 2 * Math.PI * f;

  if (cfg.waveform === 'cosine') {
    for (let i = 0; i < N; i++) msg[i] = A * Math.cos(w * t[i] + phi) + dc;
    return { message: msg, bandwidthHz: f };
  }
  if (cfg.waveform === 'sine') {
    for (let i = 0; i < N; i++) msg[i] = A * Math.sin(w * t[i] + phi) + dc;
    return { message: msg, bandwidthHz: f };
  }
  if (cfg.waveform === 'composite') {
    const phi2 = (cfg.comp2PhaseDeg * Math.PI) / 180;
    const w2 = 2 * Math.PI * cfg.comp2FrequencyHz;
    for (let i = 0; i < N; i++) {
      msg[i] =
        A * Math.cos(w * t[i] + phi) +
        cfg.comp2AmplitudeV * Math.cos(w2 * t[i] + phi2) +
        dc;
    }
    return { message: msg, bandwidthHz: Math.max(f, cfg.comp2FrequencyHz) };
  }
  if (cfg.waveform === 'triangle') {
    for (let i = 0; i < N; i++) {
      const cyc = (f * t[i] + phi / (2 * Math.PI)) % 1;
      const p = cyc < 0 ? cyc + 1 : cyc;
      const tri = p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
      msg[i] = A * tri + dc;
    }
    return { message: msg, bandwidthHz: f * 3 };
  }
  if (cfg.waveform === 'sawtooth') {
    for (let i = 0; i < N; i++) {
      const cyc = (f * t[i] + phi / (2 * Math.PI)) % 1;
      const p = cyc < 0 ? cyc + 1 : cyc;
      msg[i] = A * (2 * p - 1) + dc;
    }
    return { message: msg, bandwidthHz: f * 5 };
  }

  // square
  if (cfg.smoothSquare) {
    // 5-harmonic band-limited Fourier approximation normalized to peak Am
    for (let i = 0; i < N; i++) {
      const th = w * t[i] + phi;
      const val =
        (4 / Math.PI) *
        (Math.sin(th) +
          Math.sin(3 * th) / 3 +
          Math.sin(5 * th) / 5 +
          Math.sin(7 * th) / 7 +
          Math.sin(9 * th) / 9);
      msg[i] = A * Math.max(-1.15, Math.min(1.15, val)) * 0.92 + dc;
    }
    return { message: msg, bandwidthHz: Math.min(0.35 * fs, f * 9) };
  }
  for (let i = 0; i < N; i++) {
    const s = Math.sin(w * t[i] + phi);
    msg[i] = (s >= 0 ? A : -A) + dc;
  }
  return { message: msg, bandwidthHz: Math.min(0.35 * fs, f * 7) };
}

// =========================================================================
// STAGE 1: MESSAGE INPUT AND ANALYSIS
// =========================================================================

export function runPmAnalysisStage(config: PmEndToEndConfig): PmAnalysisStageResult {
  const mCfg = config.message;
  const fc = config.tx.carrierFrequencyHz;
  const phiCRad = (config.tx.carrierPhaseDeg * Math.PI) / 180;
  const kp = config.tx.kpRadPerV;

  const hasRaw = Boolean(mCfg.rawSamples && mCfg.rawSamples.length > 4);
  const dur = Math.max(0.02, mCfg.durationSec);

  let fs: number;
  if (mCfg.samplingMode === 'custom') {
    fs = Math.max(fc * 4, Math.min(96000, mCfg.customSampleRateHz));
  } else if (hasRaw && mCfg.rawSampleRateHz) {
    fs = Math.max(mCfg.rawSampleRateHz, Math.ceil(fc * 4));
  } else {
    const fMaxMsg =
      mCfg.sourceMode === 'ct'
        ? mCfg.ctConfig.frequencyHz
        : Math.max(mCfg.frequencyHz, mCfg.waveform === 'composite' ? mCfg.comp2FrequencyHz : 0);
    fs = Math.max(12000, Math.ceil(fc * 20), Math.ceil(fMaxMsg * 60));
  }

  const N = Math.max(128, Math.round(dur * fs));
  const actualDur = N / fs;
  const t = new Float64Array(N);
  for (let i = 0; i < N; i++) t[i] = i / fs;

  let message: Float64Array;
  let messageBandwidthHz: number;
  let messageFrequencyHz: number;

  if (hasRaw && mCfg.rawSamples) {
    const raw = mCfg.rawSamples;
    const rawF64 = Float64Array.from(raw);
    const resampled =
      mCfg.rawSampleRateHz && Math.abs(mCfg.rawSampleRateHz - fs) < 1 && raw.length === N
        ? rawF64
        : resampleLinear(rawF64, N);

    const bw = Math.min(0.42 * fs, Math.max(20, mCfg.messageBandwidthHz ?? 1800));
    const filtered = applyPrecisionZeroPhaseLpf(resampled, fs, bw);

    // Optional normalization / gain for audio/video inputs
    let peak = 0;
    for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(filtered[i]));
    const gain = mCfg.audioGain ?? 1.0;
    const normScale = mCfg.audioNormalize !== false && peak > 1e-6 ? 1.0 / peak : 1.0;
    message = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      message[i] = filtered[i] * normScale * gain;
    }
    messageBandwidthHz = bw;
    // Estimate dominant frequency from spectrum
    const rawSpec = computeSpectrum(message, fs, config.tx.windowType, specFftSize(N));
    let bestAmp = -1;
    let bestFreq = 25;
    for (let k = 1; k < rawSpec.freqsSingle.length; k++) {
      if (rawSpec.freqsSingle[k] > bw * 1.2) break;
      if (rawSpec.ampSingle[k] > bestAmp) {
        bestAmp = rawSpec.ampSingle[k];
        bestFreq = rawSpec.freqsSingle[k];
      }
    }
    messageFrequencyHz = bestFreq;
  } else if (mCfg.sourceMode === 'ct') {
    const ctGen = generateCtMessageSamples(mCfg.ctConfig, fs, actualDur);
    message = ctGen.samples.length === N ? ctGen.samples : resampleLinear(ctGen.samples, N);
    messageBandwidthHz = Math.max(1, ctGen.bandwidthHz);
    messageFrequencyHz = Math.max(1, mCfg.ctConfig.frequencyHz);
  } else {
    const gen = generateClassicWaveform(mCfg, t, fs);
    message = gen.message;
    messageBandwidthHz = Math.max(1, gen.bandwidthHz);
    messageFrequencyHz = Math.max(1, mCfg.frequencyHz);
  }

  // Smooth derivative if raw or non-sinusoidal sharp discontinuities
  const smoothDiffCutoff = Math.min(0.4 * fs, Math.max(messageBandwidthHz * 3, 400));
  const diffMode: PmDiffMode =
    hasRaw || mCfg.waveform === 'square' || mCfg.waveform === 'sawtooth'
      ? 'bandlimited-diff'
      : 'central-diff';
  const messageDerivative = computeNoiseSafeDerivative(message, fs, diffMode, smoothDiffCutoff);

  const phaseContributionRad = new Float64Array(N);
  const phaseDeviationRad = new Float64Array(N);
  const instantaneousPhaseUnwrappedRad = new Float64Array(N);
  const instantaneousPhaseWrappedRad = new Float64Array(N);
  const freqDeviationHz = new Float64Array(N);
  const instantaneousFreqHz = new Float64Array(N);

  let peakMsg = 0;
  let sumMsg = 0;
  let sumSq = 0;
  let maxPhaseDev = 0;
  let maxFreqDev = 0;

  for (let i = 0; i < N; i++) {
    const m = message[i];
    sumMsg += m;
    sumSq += m * m;
    peakMsg = Math.max(peakMsg, Math.abs(m));

    const phiM = kp * m;
    phaseContributionRad[i] = phiM;
    phaseDeviationRad[i] = phiM;
    maxPhaseDev = Math.max(maxPhaseDev, Math.abs(phiM));

    const phiI = 2 * Math.PI * fc * t[i] + phiCRad + phiM;
    instantaneousPhaseUnwrappedRad[i] = phiI;
    instantaneousPhaseWrappedRad[i] = wrapToPi(phiI);

    const df = (kp / (2 * Math.PI)) * messageDerivative[i];
    freqDeviationHz[i] = df;
    instantaneousFreqHz[i] = fc + df;
    maxFreqDev = Math.max(maxFreqDev, Math.abs(df));
  }

  const meanMsg = sumMsg / N;
  let peakAcMsg = 0;
  for (let i = 0; i < N; i++) {
    peakAcMsg = Math.max(peakAcMsg, Math.abs(message[i] - meanMsg));
  }
  const betaP =
    !hasRaw && mCfg.sourceMode === 'classic' && (mCfg.waveform === 'cosine' || mCfg.waveform === 'sine')
      ? Math.abs(kp * mCfg.amplitudeV)
      : Math.abs(kp * peakAcMsg);
  const carsonBandwidthHz = 2 * (maxFreqDev + messageBandwidthHz);
  const msgSpec = computeSpectrum(message, fs, config.tx.windowType, specFftSize(N));

  return {
    t,
    fs,
    durationSec: actualDur,
    message,
    messageDerivative,
    phaseContributionRad,
    phaseDeviationRad,
    instantaneousPhaseWrappedRad,
    instantaneousPhaseUnwrappedRad,
    freqDeviationHz,
    instantaneousFreqHz,
    messageAmplitudeV: peakMsg,
    messageRmsV: Math.sqrt(sumSq / N),
    messageFrequencyHz,
    messageBandwidthHz,
    carrierFrequencyHz: fc,
    maxPhaseDeviationRad: maxPhaseDev,
    maxFreqDeviationHz: maxFreqDev,
    modulationIndexBetaP: betaP,
    carsonBandwidthHz,
    regime: classifyPmRegime(betaP),
    spectra: {
      message: msgSpec,
    },
  };
}

// =========================================================================
// STAGE 2: PM TRANSMITTER (Direct PM || Indirect VCO-Based PM)
// =========================================================================

export function runPmTransmitterStage(
  config: PmEndToEndConfig,
  analysis: PmAnalysisStageResult
): PmTransmitterStageResult {
  const { t, fs, message: rawMessage } = analysis;
  const N = t.length;
  const dt = 1 / fs;
  const txCfg = config.tx;
  const Ac = txCfg.carrierAmplitudeV;
  const fc = txCfg.carrierFrequencyHz;
  const phiCRad = (txCfg.carrierPhaseDeg * Math.PI) / 180;
  const kp = txCfg.kpRadPerV;

  const carrier = new Float64Array(N);
  const directMessageAfterGain = new Float64Array(N);
  const directPhaseDeviation = new Float64Array(N);
  const directModulatorCore = new Float64Array(N);
  const directPmOutput = new Float64Array(N);

  const indirectMessageAfterGain = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const wc = 2 * Math.PI * fc * t[i] + phiCRad;
    carrier[i] = Ac * Math.cos(wc);

    const mg = txCfg.directMessageGain * rawMessage[i];
    directMessageAfterGain[i] = mg;
    const dPhi = kp * mg;
    directPhaseDeviation[i] = dPhi;
    const core = txCfg.directModulatorGain * Ac * Math.cos(wc + dPhi);
    directModulatorCore[i] = core;
    directPmOutput[i] = txCfg.directOutputGain * core;

    indirectMessageAfterGain[i] = txCfg.indirectMessageGain * rawMessage[i];
  }

  // Indirect VCO-Based PM: Differentiator -> VCO Frequency Control -> Phase Accumulator -> Cosine
  const diffRaw = computeNoiseSafeDerivative(
    indirectMessageAfterGain,
    fs,
    txCfg.differentiatorMode,
    txCfg.differentiatorSmoothCutoffHz
  );
  const indirectDifferentiatorOut = new Float64Array(N);
  const indirectVcoFreqControlHz = new Float64Array(N);
  const indirectPmOutput = new Float64Array(N);
  const indirectInstFreqHz = new Float64Array(N);
  const indirectPhaseDeviation = new Float64Array(N);

  const vcoFc = txCfg.linkVcoCenterToFc ? fc : txCfg.vcoCenterFreqHz;
  const phiVco0Rad = phiCRad + (txCfg.vcoInitialPhaseDeg * Math.PI) / 180;

  for (let i = 0; i < N; i++) {
    const d = txCfg.differentiatorGain * diffRaw[i];
    indirectDifferentiatorOut[i] = d;
    const dfVco = txCfg.vcoFreqControlGain * txCfg.vcoSensitivityScale * (kp / (2 * Math.PI)) * d;
    indirectVcoFreqControlHz[i] = dfVco;
    indirectInstFreqHz[i] = vcoFc + dfVco;
  }

  // Initialize VCO phase with initial message phase offset kp * m_vco(0)
  let phiAcc = phiVco0Rad + kp * txCfg.vcoSensitivityScale * indirectMessageAfterGain[0];
  indirectPhaseDeviation[0] = phiAcc - phiVco0Rad;
  indirectPmOutput[0] = txCfg.indirectOutputGain * Ac * Math.cos(phiAcc);
  for (let i = 1; i < N; i++) {
    const dfAvg = 0.5 * (indirectVcoFreqControlHz[i - 1] + indirectVcoFreqControlHz[i]);
    phiAcc += 2 * Math.PI * (vcoFc + dfAvg) * dt;
    indirectPhaseDeviation[i] = phiAcc - (2 * Math.PI * vcoFc * t[i] + phiVco0Rad);
    indirectPmOutput[i] = txCfg.indirectOutputGain * Ac * Math.cos(phiAcc);
  }

  const isDirect = txCfg.method === 'direct';
  const transmitted = isDirect ? directPmOutput : indirectPmOutput;
  const activePhaseDeviation = isDirect ? directPhaseDeviation : indirectPhaseDeviation;
  const activeInstFreqHz = isDirect
    ? (() => {
        const arr = new Float64Array(N);
        const dm = computeNoiseSafeDerivative(directMessageAfterGain, fs, 'central-diff');
        for (let i = 0; i < N; i++) arr[i] = fc + (kp / (2 * Math.PI)) * dm[i];
        return arr;
      })()
    : indirectInstFreqHz;

  let peakPhaseDevRad = 0;
  let peakFreqDevHz = 0;
  for (let i = 0; i < N; i++) {
    peakPhaseDevRad = Math.max(peakPhaseDevRad, Math.abs(activePhaseDeviation[i]));
    peakFreqDevHz = Math.max(peakFreqDevHz, Math.abs(activeInstFreqHz[i] - (isDirect ? fc : vcoFc)));
  }

  const betaP =
    analysis.modulationIndexBetaP *
    (isDirect ? txCfg.directMessageGain : txCfg.indirectMessageGain * txCfg.vcoSensitivityScale);
  const carsonBandwidthHz = 2 * (peakFreqDevHz + analysis.messageBandwidthHz);

  // Envelope variation check via Hilbert analytic envelope
  const hilb = computeHilbertTransform(transmitted);
  let envSum = 0;
  const envs = new Float64Array(N);
  const trim = Math.max(4, Math.floor(N * 0.05));
  for (let i = trim; i < N - trim; i++) {
    const e = Math.hypot(transmitted[i], hilb[i]);
    envs[i] = e;
    envSum += e;
  }
  const envCount = Math.max(1, N - 2 * trim);
  const envMean = envSum / envCount;
  let envVarSq = 0;
  for (let i = trim; i < N - trim; i++) {
    const d = envs[i] - envMean;
    envVarSq += d * d;
  }
  const envelopeVariationPct =
    envMean > 1e-9 ? (Math.sqrt(envVarSq / envCount) / envMean) * 100 : 0;

  let directVsIndirectMaxDiffV = 0;
  for (let i = 0; i < N; i++) {
    directVsIndirectMaxDiffV = Math.max(
      directVsIndirectMaxDiffV,
      Math.abs(directPmOutput[i] - indirectPmOutput[i])
    );
  }
  const directVsIndirectCorrelation = computeCorrelation(directPmOutput, indirectPmOutput);

  const fm = Math.max(1, analysis.messageFrequencyHz);
  const maxOrder = Math.min(18, Math.max(6, Math.ceil(betaP + 5)));
  const besselRows: PmBesselRow[] = [];
  for (let n = 0; n <= maxOrder; n++) {
    const jn = besselJ(n, betaP);
    besselRows.push({
      order: n,
      jn,
      amplitudeV: Ac * Math.abs(jn),
      lowerFreqHz: fc - n * fm,
      upperFreqHz: fc + n * fm,
    });
  }
  const besselCarrierAmpV = besselRows[0]?.amplitudeV ?? Ac;

  const fftN = specFftSize(N);
  const wType = txCfg.windowType;

  return {
    t,
    fs,
    method: txCfg.method,
    rawMessage,
    carrier,
    directMessageAfterGain,
    directPhaseDeviation,
    directModulatorCore,
    directPmOutput,
    indirectMessageAfterGain,
    indirectDifferentiatorOut,
    indirectVcoFreqControlHz,
    indirectPmOutput,
    transmitted,
    activePhaseDeviation,
    activeInstFreqHz,
    betaP,
    regime: classifyPmRegime(betaP),
    peakPhaseDevRad,
    peakFreqDevHz,
    carsonBandwidthHz,
    envelopeVariationPct,
    directVsIndirectMaxDiffV,
    directVsIndirectCorrelation,
    besselCarrierAmpV,
    besselRows,
    spectra: {
      rawMessage: analysis.spectra.message,
      carrier: computeSpectrum(carrier, fs, wType, fftN),
      directMessageAfterGain: computeSpectrum(directMessageAfterGain, fs, wType, fftN),
      directModulatorCore: computeSpectrum(directModulatorCore, fs, wType, fftN),
      directPmOutput: computeSpectrum(directPmOutput, fs, wType, fftN),
      indirectPmOutput: computeSpectrum(indirectPmOutput, fs, wType, fftN),
      transmitted: computeSpectrum(transmitted, fs, wType, fftN),
    },
    stats: {
      rawMessage: computeSignalStats(rawMessage),
      carrier: computeSignalStats(carrier),
      directMessageAfterGain: computeSignalStats(directMessageAfterGain),
      directPhaseDeviation: computeSignalStats(directPhaseDeviation),
      directModulatorCore: computeSignalStats(directModulatorCore),
      directPmOutput: computeSignalStats(directPmOutput),
      indirectMessageAfterGain: computeSignalStats(indirectMessageAfterGain),
      indirectDifferentiatorOut: computeSignalStats(indirectDifferentiatorOut),
      indirectVcoFreqControlHz: computeSignalStats(indirectVcoFreqControlHz),
      indirectPmOutput: computeSignalStats(indirectPmOutput),
      transmitted: computeSignalStats(transmitted),
    },
  };
}

// =========================================================================
// STAGE 3: COMMUNICATION CHANNEL
// =========================================================================

export function runPmChannelStage(
  config: PmEndToEndConfig,
  tx: PmTransmitterStageResult
): PmChannelStageResult {
  const { t, fs, transmitted } = tx;
  const fc = config.tx.carrierFrequencyHz;
  const rawChannel = applyCommunicationChannel(transmitted, {
    ...config.channel,
    fs,
    centerFreqHz: fc,
    isBaseband: false,
  });

  const fftN = specFftSize(t.length);
  const wType = config.tx.windowType;
  const chFreqOffsetHz =
    rawChannel.mode === 'ideal' ? 0 : (config.channel.freqOffsetHz ?? 0);

  return {
    mode: rawChannel.mode,
    t,
    fs,
    inputSignal: transmitted,
    rawChannel,
    finalOutput: rawChannel.received,
    channelFreqOffsetHz: chFreqOffsetHz,
    spectra: {
      input: tx.spectra.transmitted,
      afterGain: computeSpectrum(rawChannel.afterGainSignal, fs, wType, fftN),
      afterBandwidth: computeSpectrum(rawChannel.afterBandwidthSignal, fs, wType, fftN),
      afterPhase: computeSpectrum(rawChannel.afterPhaseSignal, fs, wType, fftN),
      afterAwgn: computeSpectrum(rawChannel.afterAwgnSignal, fs, wType, fftN),
      afterThermal: computeSpectrum(rawChannel.afterThermalSignal, fs, wType, fftN),
      afterImpulse: computeSpectrum(rawChannel.afterImpulseSignal, fs, wType, fftN),
      afterInterference: computeSpectrum(rawChannel.afterInterferenceSignal, fs, wType, fftN),
      finalOutput: computeSpectrum(rawChannel.received, fs, wType, fftN),
    },
    stats: {
      input: tx.stats.transmitted,
      afterGain: computeSignalStats(rawChannel.afterGainSignal),
      afterBandwidth: computeSignalStats(rawChannel.afterBandwidthSignal),
      afterPhase: computeSignalStats(rawChannel.afterPhaseSignal),
      afterAwgn: computeSignalStats(rawChannel.afterAwgnSignal),
      afterThermal: computeSignalStats(rawChannel.afterThermalSignal),
      afterImpulse: computeSignalStats(rawChannel.afterImpulseSignal),
      afterInterference: computeSignalStats(rawChannel.afterInterferenceSignal),
      finalOutput: computeSignalStats(rawChannel.received),
    },
  };
}

// =========================================================================
// STAGE 4A: CLOSED-LOOP TYPE-2 PLL PHASE DEMODULATOR
// =========================================================================

export function runPmPllReceiverStage(
  config: PmEndToEndConfig,
  analysis: PmAnalysisStageResult,
  channel: PmChannelStageResult
): PmPllReceiverStageResult {
  const { t, fs } = channel;
  const N = t.length;
  const dt = 1 / fs;
  const pllCfg = config.pll;
  const fc = config.tx.carrierFrequencyHz;
  const kpPm = Math.max(1e-4, config.tx.kpRadPerV);
  const rxIn = channel.finalOutput;

  // Front-end passband BPF + RMS normalization / limiter
  const bpfBw = Math.min(0.45 * fs, Math.max(analysis.carsonBandwidthHz * 1.4, fc * 0.75, 250));
  const bp = applyZeroPhaseBandpass(rxIn, fs, fc, bpfBw);
  const bpStats = computeSignalStats(bp);
  const rmsScale = Math.max(1e-6, bpStats.rmsV * Math.SQRT2);

  const frontEndSignal = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const norm = bp[i] / rmsScale;
    frontEndSignal[i] = pllCfg.limiterEnabled ? Math.tanh(norm * 2.2) : norm;
  }
  const feStats = computeSignalStats(frontEndSignal);
  const feAmp = Math.max(1e-6, feStats.rmsV * Math.SQRT2);

  // 2nd-order PD lowpass filter to suppress 2*fc double-frequency component
  const pdCutoff = Math.min(0.42 * fs, Math.max(40, pllCfg.pdLpfCutoffHz));
  const pdBq = designBiquad(fs, pdCutoff, Math.SQRT1_2);

  const fInit = pllCfg.linkInitFreqToFc ? fc : pllCfg.initialFreqHz;
  const Kd = Math.max(0.05, pllCfg.phaseDetectorGain);
  let kpLoop: number;
  let kiLoop: number;
  if (pllCfg.paramMode === 'bw-damping') {
    const zeta = Math.max(0.2, pllCfg.dampingFactor);
    const maxStableBn = Math.max(20, Math.min(pdCutoff * 0.35, fc * 0.28));
    const bn = Math.max(5, Math.min(pllCfg.loopBandwidthHz, maxStableBn));
    const wn = (2 * Math.PI * bn) / (zeta + 1 / (4 * zeta));
    kpLoop = (2 * zeta * wn) / (2 * Math.PI * Kd);
    kiLoop = (wn * wn) / (2 * Math.PI * Kd);
  } else {
    kpLoop = Math.max(0, pllCfg.kpGain);
    kiLoop = Math.max(0, pllCfg.kiGain);
  }
  let pdX1 = 0,
    pdX2 = 0,
    pdY1 = 0,
    pdY2 = 0;

  let thetaNco = (pllCfg.initialPhaseDeg * Math.PI) / 180;
  let integHz = 0;
  const maxOffsetHz = Math.max(5, pllCfg.ncoRangeHz);

  const localOscillator = new Float64Array(N);
  const phaseDetectorOut = new Float64Array(N);
  const phaseErrorRad = new Float64Array(N);
  const loopFilterOutHz = new Float64Array(N);
  const ncoFreqHzTrace = new Float64Array(N);
  const ncoPhaseRadTrace = new Float64Array(N);
  const totalTrackedPhase = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    localOscillator[i] = Math.cos(thetaNco);
    const loQuad = -Math.sin(thetaNco);
    const pdRaw = (2 / feAmp) * frontEndSignal[i] * loQuad;
    const pdFilt =
      pdBq.b0 * pdRaw +
      pdBq.b1 * pdX1 +
      pdBq.b2 * pdX2 -
      pdBq.a1 * pdY1 -
      pdBq.a2 * pdY2;
    pdX2 = pdX1;
    pdX1 = pdRaw;
    pdY2 = pdY1;
    pdY1 = pdFilt;

    const clampedSin = Math.max(-1, Math.min(1, pdFilt));
    const phiErr = Math.asin(clampedSin);
    const vd = Kd * pdFilt;

    phaseDetectorOut[i] = vd;
    phaseErrorRad[i] = phiErr;
    ncoPhaseRadTrace[i] = thetaNco;
    totalTrackedPhase[i] = thetaNco + phiErr;

    integHz = Math.max(-maxOffsetHz, Math.min(maxOffsetHz, integHz + kiLoop * vd * dt));
    const lfOut = Math.max(-maxOffsetHz, Math.min(maxOffsetHz, kpLoop * vd + integHz));
    loopFilterOutHz[i] = lfOut;
    const fNco = Math.max(10, fInit + lfOut);
    ncoFreqHzTrace[i] = fNco;

    thetaNco += 2 * Math.PI * fNco * dt;
  }

  // Autonomous linear regression on totalTrackedPhase over post-acquisition window
  const acqIdx = Math.min(
    Math.max(1, Math.floor(N * 0.45)),
    Math.round((pllCfg.acquisitionWindowMs / 1000) * fs)
  );
  const fitStart = acqIdx;
  const fitLen = Math.max(8, N - fitStart);
  let sumT = 0,
    sumP = 0;
  for (let i = fitStart; i < N; i++) {
    sumT += t[i];
    sumP += totalTrackedPhase[i];
  }
  const meanT = sumT / fitLen;
  const meanP = sumP / fitLen;
  let num = 0,
    den = 0;
  for (let i = fitStart; i < N; i++) {
    const dtFit = t[i] - meanT;
    num += dtFit * (totalTrackedPhase[i] - meanP);
    den += dtFit * dtFit;
  }
  const slopeRadPerSec = den > 1e-18 ? num / den : 2 * Math.PI * fInit;
  const interceptRad = meanP - slopeRadPerSec * meanT;
  const estimatedCarrierFreqHz = slopeRadPerSec / (2 * Math.PI);
  const estimatedPhaseDeg = wrapTo180((interceptRad * 180) / Math.PI);

  const rawPhaseDev = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    rawPhaseDev[i] = totalTrackedPhase[i] - (slopeRadPerSec * t[i] + interceptRad);
  }

  const msgScaleRaw = new Float64Array(N);
  for (let i = 0; i < N; i++) msgScaleRaw[i] = rawPhaseDev[i] / kpPm;
  const postFiltered = applyPrecisionZeroPhaseLpf(
    msgScaleRaw,
    fs,
    Math.min(0.45 * fs, Math.max(20, pllCfg.outputLpfCutoffHz))
  );
  const recoveredMessage = new Float64Array(N);
  const recoveredPhaseDevRad = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    recoveredMessage[i] = postFiltered[i] * pllCfg.outputGain;
    recoveredPhaseDevRad[i] = postFiltered[i] * kpPm;
  }

  // Error waveform & steady-state lock analysis
  const errorWaveform = new Float64Array(N);
  for (let i = 0; i < N; i++) errorWaveform[i] = recoveredMessage[i] - analysis.message[i];

  const targetRxFreqHz = fc + channel.channelFreqOffsetHz;
  const residualFreqErrorHz = Math.abs(estimatedCarrierFreqHz - targetRxFreqHz);
  let sumErrSqSteady = 0;
  for (let i = fitStart; i < N; i++) {
    sumErrSqSteady += phaseErrorRad[i] * phaseErrorRad[i];
  }
  const steadyRmsPhaseErrRad = Math.sqrt(sumErrSqSteady / fitLen);
  const residualPhaseErrorDeg = (steadyRmsPhaseErrRad * 180) / Math.PI;

  const perfFull = computePerformanceComparison(analysis.message, recoveredMessage);
  const perfSteady = computePerformanceComparison(
    analysis.message.subarray(fitStart),
    recoveredMessage.subarray(fitStart)
  );

  // Detect lock acquisition time (first index where smoothed residual phase error < 0.35 rad for 4 ms)
  const holdSamples = Math.max(4, Math.round(0.004 * fs));
  let lockIdx: number | null = null;
  let consecutive = 0;
  for (let i = 0; i < N; i++) {
    if (Math.abs(phaseErrorRad[i]) < 0.35) {
      consecutive++;
      if (consecutive >= holdSamples) {
        lockIdx = i - holdSamples + 1;
        break;
      }
    } else {
      consecutive = 0;
    }
  }

  const locked =
    residualFreqErrorHz < Math.max(6.0, targetRxFreqHz * 0.025) &&
    perfSteady.correlation > 0.85;
  const lockStatusLabel: 'Locked' | 'Acquiring' | 'Unlocked' = locked
    ? 'Locked'
    : lockIdx !== null
      ? 'Acquiring'
      : 'Unlocked';

  const fftN = specFftSize(N);
  const wType = config.tx.windowType;

  return {
    t,
    fs,
    receivedInput: rxIn,
    frontEndSignal,
    localOscillator,
    phaseDetectorOut,
    phaseErrorRad,
    loopFilterOutHz,
    ncoFreqHzTrace,
    ncoPhaseRadTrace,
    recoveredPhaseDevRad,
    recoveredMessage,
    errorWaveform,
    spectra: {
      receivedInput: channel.spectra.finalOutput,
      frontEndSignal: computeSpectrum(frontEndSignal, fs, wType, fftN),
      localOscillator: computeSpectrum(localOscillator, fs, wType, fftN),
      phaseDetectorOut: computeSpectrum(phaseDetectorOut, fs, wType, fftN),
      recoveredPhaseDevRad: computeSpectrum(recoveredPhaseDevRad, fs, wType, fftN),
      recoveredMessage: computeSpectrum(recoveredMessage, fs, wType, fftN),
    },
    stats: {
      receivedInput: channel.stats.finalOutput,
      frontEndSignal: feStats,
      localOscillator: computeSignalStats(localOscillator),
      phaseDetectorOut: computeSignalStats(phaseDetectorOut),
      recoveredPhaseDevRad: computeSignalStats(recoveredPhaseDevRad),
      recoveredMessage: computeSignalStats(recoveredMessage),
    },
    telemetry: {
      locked,
      lockStatusLabel,
      estimatedCarrierFreqHz,
      targetRxFreqHz,
      estimatedPhaseDeg,
      residualFreqErrorHz,
      residualPhaseErrorDeg,
      acquisitionTimeMs: lockIdx !== null ? (lockIdx / fs) * 1000 : null,
      initialNcoFreqHz: fInit,
      kpUsedHzPerRad: kpLoop,
      kiUsedHzPerRadSec: kiLoop,
    },
    metrics: {
      mse: perfFull.mse,
      rmse: perfFull.rmse,
      correlation: perfFull.correlation,
      outputSnrDb: perfFull.outputSnrDb,
      steadyMse: perfSteady.mse,
      steadyRmse: perfSteady.rmse,
      steadyCorrelation: perfSteady.correlation,
      steadyOutputSnrDb: perfSteady.outputSnrDb,
      recoveryDelayMs: lockIdx !== null ? (lockIdx / fs) * 1000 : null,
    },
  };
}

// =========================================================================
// STAGE 4B: DIFFERENTIATOR + FM DISCRIMINATOR + INTEGRATOR + DC RESTORATION
// =========================================================================

export function runPmDiscReceiverStage(
  config: PmEndToEndConfig,
  analysis: PmAnalysisStageResult,
  channel: PmChannelStageResult
): PmDiscReceiverStageResult {
  const { t, fs } = channel;
  const N = t.length;
  const dt = 1 / fs;
  const dCfg = config.discriminator;
  const fc = config.tx.carrierFrequencyHz;
  const kpPm = Math.max(1e-4, config.tx.kpRadPerV);
  const rxIn = channel.finalOutput;

  // 1. Passband filter & smooth RMS amplitude normalization
  const bpRaw = applyZeroPhaseBandpass(
    rxIn,
    fs,
    fc + channel.channelFreqOffsetHz * 0.5,
    Math.min(0.46 * fs, Math.max(dCfg.discriminatorBandwidthHz, 120))
  );
  const bpStats = computeSignalStats(bpRaw);
  const ampScale = Math.max(1e-6, bpStats.rmsV * Math.SQRT2);
  const bandpassInput = new Float64Array(N);
  for (let i = 0; i < N; i++) bandpassInput[i] = bpRaw[i] / ampScale;

  // 2. RF Signal Differentiator
  const diffRaw = computeNoiseSafeDerivative(
    bandpassInput,
    fs,
    dCfg.differentiatorMode,
    Math.min(0.45 * fs, Math.max(fc * 2.5, 1200))
  );
  const differentiatorOut = new Float64Array(N);
  for (let i = 0; i < N; i++) differentiatorOut[i] = dCfg.differentiatorGain * diffRaw[i];

  // 3. FM Slope Envelope Detector -> Inst. Frequency Estimate -> Deviation around detected fc
  const diffHilb = computeHilbertTransform(differentiatorOut);
  const rawEnv = new Float64Array(N);
  const denomFreq = Math.max(1e-6, 2 * Math.PI * dCfg.differentiatorGain);
  for (let i = 0; i < N; i++) {
    rawEnv[i] = Math.hypot(differentiatorOut[i], diffHilb[i]) / denomFreq;
  }
  const instFreqEst = applyPrecisionZeroPhaseLpf(
    rawEnv,
    fs,
    Math.min(0.45 * fs, Math.max(20, dCfg.envelopeLpfCutoffHz))
  );

  // Estimate center carrier frequency over interior samples to avoid boundary taper
  const trim = Math.max(2, Math.floor(N * 0.04));
  let freqSum = 0;
  for (let i = trim; i < N - trim; i++) freqSum += instFreqEst[i];
  const estimatedCarrierFreqHz = freqSum / Math.max(1, N - 2 * trim);

  const fmDiscriminatorFreqDevHz = new Float64Array(N);
  const scalingStageOut = new Float64Array(N);
  let peakDetectedFreqDevHz = 0;
  for (let i = 0; i < N; i++) {
    const df = (instFreqEst[i] - estimatedCarrierFreqHz) * dCfg.discriminatorSensitivity;
    fmDiscriminatorFreqDevHz[i] = df;
    peakDetectedFreqDevHz = Math.max(peakDetectedFreqDevHz, Math.abs(df));
    scalingStageOut[i] = ((2 * Math.PI) / kpPm) * df;
  }

  // 4. Integrator Stage (Trapezoidal or Leaky RC)
  const integratorOut = new Float64Array(N);
  if (dCfg.integratorMode === 'leaky') {
    const tau = Math.max(0.005, dCfg.integratorTauSec);
    const decay = Math.exp(-dt / tau);
    let y = 0;
    for (let i = 0; i < N; i++) {
      y = y * decay + scalingStageOut[i] * dt;
      integratorOut[i] = y;
    }
  } else {
    let acc = 0;
    integratorOut[0] = 0;
    for (let i = 1; i < N; i++) {
      acc += 0.5 * (scalingStageOut[i - 1] + scalingStageOut[i]) * dt;
      integratorOut[i] = acc;
    }
  }

  // 5. DC Restoration (Linear detrend + zero-phase precision HPF + mean centering)
  let dcRestoredOut = new Float64Array(integratorOut);
  if (dCfg.dcRestorationEnabled) {
    // Linear detrend removes cumulative slope drift from any residual fc estimation bias
    let sumT = 0,
      sumY = 0;
    for (let i = 0; i < N; i++) {
      sumT += t[i];
      sumY += dcRestoredOut[i];
    }
    const meanT = sumT / N;
    const meanY = sumY / N;
    let num = 0,
      den = 0;
    for (let i = 0; i < N; i++) {
      const dtFit = t[i] - meanT;
      num += dtFit * (dcRestoredOut[i] - meanY);
      den += dtFit * dtFit;
    }
    const slope = den > 1e-18 ? num / den : 0;
    const intercept = meanY - slope * meanT;
    const detrended = new Float64Array(N);
    for (let i = 0; i < N; i++) detrended[i] = dcRestoredOut[i] - (slope * t[i] + intercept);

    const lowTrend = applyPrecisionZeroPhaseLpf(
      detrended,
      fs,
      Math.max(0.1, Math.min(25, dCfg.dcCutoffHz))
    );
    const hpf = new Float64Array(N);
    let hpfMean = 0;
    for (let i = 0; i < N; i++) {
      hpf[i] = detrended[i] - lowTrend[i];
      hpfMean += hpf[i];
    }
    hpfMean /= N;
    for (let i = 0; i < N; i++) hpf[i] -= hpfMean;
    dcRestoredOut = hpf;
  }

  // 6. Post-Detection Baseband LPF & Output Gain
  const lpfOut = applyPrecisionZeroPhaseLpf(
    dcRestoredOut,
    fs,
    Math.min(0.45 * fs, Math.max(20, dCfg.outputLpfCutoffHz))
  );
  const recoveredMessage = new Float64Array(N);
  const errorWaveform = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    recoveredMessage[i] = lpfOut[i] * dCfg.outputGain;
    errorWaveform[i] = recoveredMessage[i] - analysis.message[i];
  }

  const perf = computePerformanceComparison(analysis.message, recoveredMessage);
  const fftN = specFftSize(N);
  const wType = config.tx.windowType;

  return {
    t,
    fs,
    receivedInput: rxIn,
    bandpassInput,
    differentiatorOut,
    fmDiscriminatorFreqDevHz,
    scalingStageOut,
    integratorOut,
    dcRestoredOut,
    recoveredMessage,
    errorWaveform,
    spectra: {
      receivedInput: channel.spectra.finalOutput,
      bandpassInput: computeSpectrum(bandpassInput, fs, wType, fftN),
      differentiatorOut: computeSpectrum(differentiatorOut, fs, wType, fftN),
      fmDiscriminatorFreqDevHz: computeSpectrum(fmDiscriminatorFreqDevHz, fs, wType, fftN),
      integratorOut: computeSpectrum(integratorOut, fs, wType, fftN),
      recoveredMessage: computeSpectrum(recoveredMessage, fs, wType, fftN),
    },
    stats: {
      receivedInput: channel.stats.finalOutput,
      bandpassInput: computeSignalStats(bandpassInput),
      differentiatorOut: computeSignalStats(differentiatorOut),
      fmDiscriminatorFreqDevHz: computeSignalStats(fmDiscriminatorFreqDevHz),
      scalingStageOut: computeSignalStats(scalingStageOut),
      integratorOut: computeSignalStats(integratorOut),
      recoveredMessage: computeSignalStats(recoveredMessage),
    },
    metrics: {
      mse: perf.mse,
      rmse: perf.rmse,
      correlation: perf.correlation,
      outputSnrDb: perf.outputSnrDb,
      estimatedCarrierFreqHz,
      peakDetectedFreqDevHz,
      recoveryDelayMs: 1000 / Math.max(20, dCfg.outputLpfCutoffHz),
    },
  };
}

export function runPmEndToEndPipeline(config: PmEndToEndConfig) {
  const analysis = runPmAnalysisStage(config);
  const tx = runPmTransmitterStage(config, analysis);
  const channel = runPmChannelStage(config, tx);
  const pll = runPmPllReceiverStage(config, analysis, channel);
  const disc = runPmDiscReceiverStage(config, analysis, channel);
  return { analysis, tx, channel, pll, disc };
}
