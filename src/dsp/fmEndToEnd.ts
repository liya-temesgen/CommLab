import {
  besselJ,
  computeCorrelation,
  type BesselSidebandRow,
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

export type FmClassicWaveform =
  | 'cosine'
  | 'sine'
  | 'composite'
  | 'square'
  | 'triangle'
  | 'sawtooth';

export type FmTxMethod = 'direct-vco' | 'armstrong';
export type FmRxMode = 'pll' | 'discriminator' | 'comparison';
export type FmDiscType = 'phase-diff' | 'diff-envelope' | 'quadrature';
export type FmPllParamMode = 'bw-damping' | 'pi-gains';
export type FmFilterType = 'fir-blackman' | 'butterworth';
export type FmRegime = 'NBFM' | 'Transition' | 'WBFM';

export interface FmSignalStats {
  peakV: number;
  rmsV: number;
  meanPowerW: number;
}

export interface FmMessageConfig {
  sourceMode: 'classic' | 'ct';
  waveform: FmClassicWaveform;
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

export interface FmTransmitterConfig {
  method: FmTxMethod;
  carrierAmplitudeV: number;
  carrierFrequencyHz: number;
  carrierPhaseDeg: number;
  kfHzPerV: number;
  // Direct VCO-Based FM
  directMessageGain: number;
  linkVcoCenterToFc: boolean;
  vcoCenterFreqHz: number;
  vcoSensitivityScale: number;
  vcoFreqRangeHz: number;
  directOutputGain: number;
  // Indirect Armstrong FM
  armstrongInitialCarrierHz: number;
  armstrongInitialAmpV: number;
  armstrongMessageGain: number;
  armstrongIntegratorGain: number;
  armstrongLinkToKf: boolean;
  armstrongInitialBeta: number;
  armstrongNumStages: 1 | 2 | 3;
  armstrongStage1Factor: number;
  armstrongStage2Factor: number;
  armstrongStage3Factor: number;
  armstrongLinkFinalToFc: boolean;
  armstrongFinalCarrierHz: number;
  armstrongOutputGain: number;
  windowType: WindowType;
}

export type FmChannelConfig = ChannelConfig & {
  mode: ChannelMode;
  gain: number;
  noiseEnabled: boolean;
  snrDb: number;
  narrowbandFreqHz: number;
  narrowbandAmplitude: number;
  narrowbandPhaseDeg: number;
};

export interface FmPllConfig {
  limiterEnabled: boolean;
  linkInitFreqToFc: boolean;
  initialFreqHz: number;
  initialPhaseDeg: number;
  phaseDetectorGain: number;
  paramMode: FmPllParamMode;
  loopBandwidthHz: number;
  dampingFactor: number;
  kpGain: number;
  kiGain: number;
  ncoRangeHz: number;
  pdLpfCutoffHz: number;
  outputLpfCutoffHz: number;
  dcRestorationEnabled: boolean;
  dcCutoffHz: number;
  outputGain: number;
  acquisitionWindowMs: number;
}

export interface FmDiscriminatorConfig {
  type: FmDiscType;
  limiterEnabled: boolean;
  bandpassBandwidthHz: number;
  differentiatorGain: number;
  discriminatorSensitivity: number;
  lpfType: FmFilterType;
  lpfOrder: number;
  outputLpfCutoffHz: number;
  dcRestorationEnabled: boolean;
  dcCutoffHz: number;
  outputGain: number;
}

export interface FmEndToEndConfig {
  message: FmMessageConfig;
  tx: FmTransmitterConfig;
  channel: FmChannelConfig;
  pll: FmPllConfig;
  discriminator: FmDiscriminatorConfig;
}

export interface FmAnalysisStageResult {
  t: Float64Array;
  fs: number;
  durationSec: number;
  message: Float64Array;
  messageIntegral: Float64Array;
  carrierPhaseWrappedRad: Float64Array;
  carrierPhaseUnwrappedRad: Float64Array;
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
  kfHzPerV: number;
  maxFreqDeviationHz: number;
  minInstFreqHz: number;
  maxInstFreqHz: number;
  maxPhaseDeviationRad: number;
  isSingleTone: boolean;
  modulationIndexBeta: number;
  deviationRatioD: number;
  carsonBandwidthHz: number;
  regime: FmRegime;
  spectra: {
    message: SpectrumResult;
  };
}

export interface ArmstrongMultiplierStageSnapshot {
  stageIndex: number;
  label: string;
  factor: number;
  cumulativeFactor: number;
  carrierFreqHz: number;
  peakFreqDevHz: number;
  modulationIndexBeta: number;
  waveform: Float64Array;
  spectrum: SpectrumResult;
  stats: FmSignalStats;
  aliasedNote?: string;
}

export interface FmTransmitterStageResult {
  t: Float64Array;
  fs: number;
  method: FmTxMethod;
  rawMessage: Float64Array;
  carrier: Float64Array;
  // Direct VCO FM
  directMessageAfterGain: Float64Array;
  directFreqControlHz: Float64Array;
  directInstFreqHz: Float64Array;
  directPhaseAccumRad: Float64Array;
  directModulatorCore: Float64Array;
  directFmOutput: Float64Array;
  // Indirect Armstrong FM
  armstrongMessageAfterGain: Float64Array;
  armstrongIntegratedMessage: Float64Array;
  armstrongCarrierI: Float64Array;
  armstrongCarrierQ: Float64Array;
  armstrongProductModOut: Float64Array;
  armstrongNbFmSignal: Float64Array;
  armstrongMultiplierStages: ArmstrongMultiplierStageSnapshot[];
  armstrongFinalFmOutput: Float64Array;
  armstrongTotalMultiplier: number;
  armstrongInitialBeta: number;
  armstrongInitialDevHz: number;
  armstrongMultipliedBeta: number;
  armstrongMultipliedDevHz: number;
  armstrongFinalCarrierHz: number;
  // Active TX output
  transmitted: Float64Array;
  activeInstFreqHz: Float64Array;
  activePhaseDevRad: Float64Array;
  betaF: number;
  deviationRatioD: number;
  regime: FmRegime;
  peakFreqDevHz: number;
  carsonBandwidthHz: number;
  envelopeVariationPct: number;
  directVsIndirectCorrelation: number;
  directVsIndirectMaxDiffV: number;
  besselRows: BesselSidebandRow[];
  besselSignificantPairs: number;
  spectra: {
    rawMessage: SpectrumResult;
    carrier: SpectrumResult;
    directModulatorCore: SpectrumResult;
    directFmOutput: SpectrumResult;
    armstrongIntegrated: SpectrumResult;
    armstrongProductModOut: SpectrumResult;
    armstrongNbFmSignal: SpectrumResult;
    armstrongFinalFmOutput: SpectrumResult;
    transmitted: SpectrumResult;
  };
  stats: {
    rawMessage: FmSignalStats;
    carrier: FmSignalStats;
    directMessageAfterGain: FmSignalStats;
    directFreqControlHz: FmSignalStats;
    directModulatorCore: FmSignalStats;
    directFmOutput: FmSignalStats;
    armstrongMessageAfterGain: FmSignalStats;
    armstrongIntegrated: FmSignalStats;
    armstrongProductModOut: FmSignalStats;
    armstrongNbFmSignal: FmSignalStats;
    armstrongFinalFmOutput: FmSignalStats;
    transmitted: FmSignalStats;
  };
}

export interface FmChannelStageResult {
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
    input: FmSignalStats;
    afterGain: FmSignalStats;
    afterBandwidth: FmSignalStats;
    afterPhase: FmSignalStats;
    afterAwgn: FmSignalStats;
    afterThermal: FmSignalStats;
    afterImpulse: FmSignalStats;
    afterInterference: FmSignalStats;
    finalOutput: FmSignalStats;
  };
}

export interface FmPllReceiverStageResult {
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
  estimatedInstFreqHz: Float64Array;
  estimatedFreqDevHz: Float64Array;
  scaledBeforeDc: Float64Array;
  recoveredMessage: Float64Array;
  errorWaveform: Float64Array;
  spectra: {
    receivedInput: SpectrumResult;
    frontEndSignal: SpectrumResult;
    localOscillator: SpectrumResult;
    phaseDetectorOut: SpectrumResult;
    estimatedFreqDevHz: SpectrumResult;
    recoveredMessage: SpectrumResult;
  };
  stats: {
    receivedInput: FmSignalStats;
    frontEndSignal: FmSignalStats;
    localOscillator: FmSignalStats;
    phaseDetectorOut: FmSignalStats;
    estimatedFreqDevHz: FmSignalStats;
    recoveredMessage: FmSignalStats;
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

export interface FmDiscReceiverStageResult {
  t: Float64Array;
  fs: number;
  type: FmDiscType;
  receivedInput: Float64Array;
  bandpassInput: Float64Array;
  intermediateSignal: Float64Array;
  estimatedInstFreqHz: Float64Array;
  estimatedFreqDevHz: Float64Array;
  filteredFreqDevHz: Float64Array;
  dcRestoredMessage: Float64Array;
  recoveredMessage: Float64Array;
  errorWaveform: Float64Array;
  spectra: {
    receivedInput: SpectrumResult;
    bandpassInput: SpectrumResult;
    intermediateSignal: SpectrumResult;
    estimatedFreqDevHz: SpectrumResult;
    filteredFreqDevHz: SpectrumResult;
    recoveredMessage: SpectrumResult;
  };
  stats: {
    receivedInput: FmSignalStats;
    bandpassInput: FmSignalStats;
    intermediateSignal: FmSignalStats;
    estimatedFreqDevHz: FmSignalStats;
    filteredFreqDevHz: FmSignalStats;
    recoveredMessage: FmSignalStats;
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

export function createDefaultFmEndToEndConfig(): FmEndToEndConfig {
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
      customSampleRateHz: 24000,
      ctConfig: {
        ...DEFAULT_CT_MESSAGE_CONFIG,
        signalType: 'cosine',
        amplitude: 1.5,
        frequencyHz: 25,
      },
      rawSamples: null,
    },
    tx: {
      method: 'direct-vco',
      carrierAmplitudeV: 2.0,
      carrierFrequencyHz: 800,
      carrierPhaseDeg: 0,
      kfHzPerV: 60,
      directMessageGain: 1.0,
      linkVcoCenterToFc: true,
      vcoCenterFreqHz: 800,
      vcoSensitivityScale: 1.0,
      vcoFreqRangeHz: 1500,
      directOutputGain: 1.0,
      armstrongInitialCarrierHz: 200,
      armstrongInitialAmpV: 2.0,
      armstrongMessageGain: 1.0,
      armstrongIntegratorGain: 1.0,
      armstrongLinkToKf: true,
      armstrongInitialBeta: 0.18,
      armstrongNumStages: 2,
      armstrongStage1Factor: 4,
      armstrongStage2Factor: 5,
      armstrongStage3Factor: 2,
      armstrongLinkFinalToFc: true,
      armstrongFinalCarrierHz: 800,
      armstrongOutputGain: 1.0,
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
      noiseBandwidthHz: 1000,
      thermalLoadOhms: 50,
      thermalPreampGainDb: 110,
      impulseNoiseEnabled: false,
      impulseAmplitude: 1.2,
      impulseRatePerSec: 15,
      impulseDurationMs: 1.5,
      narrowbandInterfererEnabled: false,
      narrowbandFreqHz: 880,
      narrowbandAmplitude: 0.35,
      narrowbandPhaseDeg: 0,
      bandwidthLimitEnabled: false,
      bandwidthHz: 1400,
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
      initialFreqHz: 800,
      initialPhaseDeg: 0,
      phaseDetectorGain: 1.0,
      paramMode: 'bw-damping',
      loopBandwidthHz: 180,
      dampingFactor: 0.85,
      kpGain: 900,
      kiGain: 450000,
      ncoRangeHz: 450,
      pdLpfCutoffHz: 550,
      outputLpfCutoffHz: 180,
      dcRestorationEnabled: true,
      dcCutoffHz: 1.5,
      outputGain: 1.0,
      acquisitionWindowMs: 25,
    },
    discriminator: {
      type: 'phase-diff',
      limiterEnabled: true,
      bandpassBandwidthHz: 1200,
      differentiatorGain: 1.0,
      discriminatorSensitivity: 1.0,
      lpfType: 'fir-blackman',
      lpfOrder: 4,
      outputLpfCutoffHz: 180,
      dcRestorationEnabled: true,
      dcCutoffHz: 1.5,
      outputGain: 1.0,
    },
  };
}

// =========================================================================
// SHARED SIGNAL UTILITIES
// =========================================================================

export function computeFmSignalStats(arr: Float64Array): FmSignalStats {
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
  const twoPi = 2 * Math.PI;
  let x = (rad + Math.PI) % twoPi;
  if (x < 0) x += twoPi;
  return x - Math.PI;
}

function wrapTo180(deg: number): number {
  let x = (deg + 180) % 360;
  if (x < 0) x += 360;
  return x - 180;
}

function specFftSize(N: number): number {
  return Math.max(2048, Math.min(32768, nextPowerOfTwo(Math.max(512, N * 2))));
}

function designBiquad(
  fs: number,
  cutoffHz: number,
  q = Math.SQRT1_2
): { b0: number; b1: number; b2: number; a1: number; a2: number } {
  const fc = Math.max(5, Math.min(0.47 * fs, cutoffHz));
  const w0 = (2 * Math.PI * fc) / fs;
  const cosW = Math.cos(w0);
  const sinW = Math.sin(w0);
  const alpha = sinW / (2 * q);
  const a0 = 1 + alpha;
  return {
    b0: (1 - cosW) / (2 * a0),
    b1: (1 - cosW) / a0,
    b2: (1 - cosW) / (2 * a0),
    a1: (-2 * cosW) / a0,
    a2: (1 - alpha) / a0,
  };
}

function applyZeroPhaseButterworthOrder(
  signal: Float64Array,
  fs: number,
  cutoffHz: number,
  order: number
): Float64Array {
  const N = signal.length;
  if (N < 4) return new Float64Array(signal);
  const stages = Math.max(1, Math.round(order / 2));
  let cur = new Float64Array(signal);
  for (let s = 0; s < stages; s++) {
    const bq = designBiquad(fs, cutoffHz, Math.SQRT1_2);
    const fwd = new Float64Array(N);
    let x1 = cur[0],
      x2 = cur[0],
      y1 = cur[0],
      y2 = cur[0];
    for (let i = 0; i < N; i++) {
      const x = cur[i];
      const y = bq.b0 * x + bq.b1 * x1 + bq.b2 * x2 - bq.a1 * y1 - bq.a2 * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      fwd[i] = y;
    }
    const rev = new Float64Array(N);
    x1 = fwd[N - 1];
    x2 = fwd[N - 1];
    y1 = fwd[N - 1];
    y2 = fwd[N - 1];
    for (let i = N - 1; i >= 0; i--) {
      const x = fwd[i];
      const y = bq.b0 * x + bq.b1 * x1 + bq.b2 * x2 - bq.a1 * y1 - bq.a2 * y2;
      x2 = x1;
      x1 = x;
      y2 = y1;
      y1 = y;
      rev[i] = y;
    }
    cur = rev;
  }
  return cur;
}

export function applyPrecisionZeroPhaseLpf(
  signal: Float64Array,
  fs: number,
  cutoffHz: number,
  filterType: FmFilterType = 'fir-blackman',
  order = 4
): Float64Array {
  const N = signal.length;
  if (N < 8) return new Float64Array(signal);
  const fc = Math.max(2, Math.min(0.48 * fs, cutoffHz));
  if (filterType === 'butterworth') {
    return applyZeroPhaseButterworthOrder(signal, fs, fc, order);
  }
  const fftN = nextPowerOfTwo(N * 2);
  const re = new Float64Array(fftN);
  const im = new Float64Array(fftN);
  // Symmetric reflection padding eliminates FFT edge jumps at t=0 and t=T
  re.set(signal);
  const padRight = Math.min(N, Math.floor((fftN - N) / 2));
  for (let k = 0; k < padRight; k++) {
    re[N + k] = signal[N - 1 - k];
  }
  const padLeft = Math.min(N, fftN - N - padRight);
  for (let k = 0; k < padLeft; k++) {
    re[fftN - 1 - k] = signal[k];
  }
  fftInPlace(re, im, false);
  const df = fs / fftN;
  const trans = Math.max(df * 2, fc * (0.04 + 0.14 / Math.max(2, order)));
  for (let k = 0; k <= fftN / 2; k++) {
    const f = k * df;
    let g = 1;
    if (f > fc + trans) {
      g = 0;
    } else if (f > fc - trans) {
      const u = (f - (fc - trans)) / (2 * trans);
      g = 0.5 * (1 + Math.cos(Math.PI * u));
    }
    re[k] *= g;
    im[k] *= g;
    if (k > 0 && k < fftN / 2) {
      re[fftN - k] *= g;
      im[fftN - k] *= g;
    }
  }
  fftInPlace(re, im, true);
  return re.slice(0, N);
}

export function applyZeroPhaseBandpass(
  signal: Float64Array,
  fs: number,
  centerHz: number,
  bwHz: number
): Float64Array {
  const N = signal.length;
  if (N < 8) return new Float64Array(signal);
  const half = Math.max(20, bwHz * 0.5);
  const fLow = Math.max(2, centerHz - half);
  const fHigh = Math.min(0.48 * fs, centerHz + half);
  const fftN = nextPowerOfTwo(N * 2);
  const re = new Float64Array(fftN);
  const im = new Float64Array(fftN);
  re.set(signal);
  const padRight = Math.min(N, Math.floor((fftN - N) / 2));
  for (let k = 0; k < padRight; k++) {
    re[N + k] = signal[N - 1 - k];
  }
  const padLeft = Math.min(N, fftN - N - padRight);
  for (let k = 0; k < padLeft; k++) {
    re[fftN - 1 - k] = signal[k];
  }
  fftInPlace(re, im, false);
  const df = fs / fftN;
  const trans = Math.max(df * 2, half * 0.15);
  for (let k = 0; k <= fftN / 2; k++) {
    const f = k * df;
    let g = 1;
    if (f < fLow - trans || f > fHigh + trans) {
      g = 0;
    } else if (f < fLow + trans) {
      const u = (f - (fLow - trans)) / (2 * trans);
      g = 0.5 * (1 - Math.cos(Math.PI * u));
    } else if (f > fHigh - trans) {
      const u = (f - (fHigh - trans)) / (2 * trans);
      g = 0.5 * (1 + Math.cos(Math.PI * u));
    }
    re[k] *= g;
    im[k] *= g;
    if (k > 0 && k < fftN / 2) {
      re[fftN - k] *= g;
      im[fftN - k] *= g;
    }
  }
  fftInPlace(re, im, true);
  return re.slice(0, N);
}

export function computeNoiseSafeDerivative(
  signal: Float64Array,
  fs: number
): Float64Array {
  const N = signal.length;
  const out = new Float64Array(N);
  if (N < 2) return out;
  out[0] = (-3 * signal[0] + 4 * signal[1] - (signal[2] ?? signal[1])) * 0.5 * fs;
  if (N > 2) {
    out[1] = (signal[2] - signal[0]) * 0.5 * fs;
    for (let i = 2; i < N - 2; i++) {
      out[i] = (-signal[i + 2] + 8 * signal[i + 1] - 8 * signal[i - 1] + signal[i - 2]) * (fs / 12);
    }
    out[N - 2] = (signal[N - 1] - signal[N - 3]) * 0.5 * fs;
    out[N - 1] = (3 * signal[N - 1] - 4 * signal[N - 2] + signal[N - 3]) * 0.5 * fs;
  } else {
    out[1] = (signal[1] - signal[0]) * fs;
  }
  return out;
}

function classifyFmRegime(betaF: number): FmRegime {
  if (betaF < 0.35) return 'NBFM';
  if (betaF <= 1.0) return 'Transition';
  return 'WBFM';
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
  cfg: FmMessageConfig,
  t: Float64Array,
  fs: number
): { message: Float64Array; bandwidthHz: number; isSingleTone: boolean } {
  const N = t.length;
  const msg = new Float64Array(N);
  const A = cfg.amplitudeV;
  const f = cfg.frequencyHz;
  const phi = (cfg.phaseDeg * Math.PI) / 180;
  const dc = cfg.dcOffsetV;
  const w = 2 * Math.PI * f;

  if (cfg.waveform === 'cosine') {
    for (let i = 0; i < N; i++) msg[i] = A * Math.cos(w * t[i] + phi) + dc;
    return { message: msg, bandwidthHz: f, isSingleTone: Math.abs(dc) < 1e-6 };
  }
  if (cfg.waveform === 'sine') {
    for (let i = 0; i < N; i++) msg[i] = A * Math.sin(w * t[i] + phi) + dc;
    return { message: msg, bandwidthHz: f, isSingleTone: Math.abs(dc) < 1e-6 };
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
    return { message: msg, bandwidthHz: Math.max(f, cfg.comp2FrequencyHz), isSingleTone: false };
  }
  if (cfg.waveform === 'triangle') {
    for (let i = 0; i < N; i++) {
      const cyc = (f * t[i] + phi / (2 * Math.PI)) % 1;
      const p = cyc < 0 ? cyc + 1 : cyc;
      const tri = p < 0.25 ? 4 * p : p < 0.75 ? 2 - 4 * p : 4 * p - 4;
      msg[i] = A * tri + dc;
    }
    return { message: msg, bandwidthHz: f * 3, isSingleTone: false };
  }
  if (cfg.waveform === 'sawtooth') {
    for (let i = 0; i < N; i++) {
      const cyc = (f * t[i] + phi / (2 * Math.PI)) % 1;
      const p = cyc < 0 ? cyc + 1 : cyc;
      msg[i] = A * (2 * p - 1) + dc;
    }
    return { message: msg, bandwidthHz: f * 5, isSingleTone: false };
  }

  // square
  if (cfg.smoothSquare) {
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
    return { message: msg, bandwidthHz: Math.min(0.35 * fs, f * 9), isSingleTone: false };
  }
  for (let i = 0; i < N; i++) {
    const s = Math.sin(w * t[i] + phi);
    msg[i] = (s >= 0 ? A : -A) + dc;
  }
  return { message: msg, bandwidthHz: Math.min(0.35 * fs, f * 7), isSingleTone: false };
}

function unwrapAnalyticPhase(signal: Float64Array): Float64Array {
  const N = signal.length;
  const hilb = computeHilbertTransform(signal);
  const phase = new Float64Array(N);
  if (N === 0) return phase;
  let prev = Math.atan2(hilb[0], signal[0]);
  phase[0] = prev;
  for (let i = 1; i < N; i++) {
    const cur = Math.atan2(hilb[i], signal[i]);
    let dp = cur - prev;
    while (dp > Math.PI) dp -= 2 * Math.PI;
    while (dp < -Math.PI) dp += 2 * Math.PI;
    phase[i] = phase[i - 1] + dp;
    prev = cur;
  }
  return phase;
}

// =========================================================================
// STAGE 1: MESSAGE INPUT AND ANALYSIS
// =========================================================================

export function runFmAnalysisStage(config: FmEndToEndConfig): FmAnalysisStageResult {
  const mCfg = config.message;
  const fc = config.tx.carrierFrequencyHz;
  const phiCRad = (config.tx.carrierPhaseDeg * Math.PI) / 180;
  const kf = config.tx.kfHzPerV;

  const hasRaw = Boolean(mCfg.rawSamples && mCfg.rawSamples.length > 4);
  const dur = Math.max(0.02, mCfg.durationSec);

  // Accommodate Armstrong multiplier passband harmonics cleanly when active
  const armNTotal =
    config.tx.method === 'armstrong'
      ? Math.max(1, config.tx.armstrongStage1Factor) *
        (config.tx.armstrongNumStages >= 2 ? Math.max(1, config.tx.armstrongStage2Factor) : 1) *
        (config.tx.armstrongNumStages >= 3 ? Math.max(1, config.tx.armstrongStage3Factor) : 1)
      : 1;
  const armTopFc =
    config.tx.method === 'armstrong'
      ? config.tx.armstrongInitialCarrierHz * armNTotal
      : fc;

  let fs: number;
  if (mCfg.samplingMode === 'custom') {
    fs = Math.max(Math.ceil(fc * 5.5), Math.min(120000, mCfg.customSampleRateHz));
  } else if (hasRaw && mCfg.rawSampleRateHz) {
    fs = Math.max(mCfg.rawSampleRateHz, Math.ceil(fc * 5.5));
  } else {
    const fMaxMsg =
      mCfg.sourceMode === 'ct'
        ? mCfg.ctConfig.frequencyHz
        : Math.max(mCfg.frequencyHz, mCfg.waveform === 'composite' ? mCfg.comp2FrequencyHz : 0);
    const armFsFloor = config.tx.method === 'armstrong' ? Math.min(48000, Math.ceil(armTopFc * 3)) : 0;
    fs = Math.max(16000, Math.ceil(fc * 20), Math.ceil(fMaxMsg * 60), armFsFloor);
  }

  const N = Math.max(128, Math.round(dur * fs));
  const actualDur = N / fs;
  const t = new Float64Array(N);
  for (let i = 0; i < N; i++) t[i] = i / fs;

  let message: Float64Array;
  let messageBandwidthHz: number;
  let messageFrequencyHz: number;
  let isSingleTone = false;

  if (hasRaw && mCfg.rawSamples) {
    const raw = mCfg.rawSamples;
    const rawF64 = Float64Array.from(raw);
    const resampled =
      mCfg.rawSampleRateHz && Math.abs(mCfg.rawSampleRateHz - fs) < 1 && raw.length === N
        ? rawF64
        : resampleLinear(rawF64, N);

    const bw = Math.min(0.42 * fs, Math.max(20, mCfg.messageBandwidthHz ?? 1800));
    const filtered = applyPrecisionZeroPhaseLpf(resampled, fs, bw);

    let peak = 0;
    for (let i = 0; i < N; i++) peak = Math.max(peak, Math.abs(filtered[i]));
    const gain = mCfg.audioGain ?? 1.0;
    const normScale = mCfg.audioNormalize !== false && peak > 1e-6 ? 1.0 / peak : 1.0;
    message = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      message[i] = filtered[i] * normScale * gain;
    }
    messageBandwidthHz = bw;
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
    messageFrequencyHz = Math.max(1, bestFreq);
    isSingleTone = false;
  } else if (mCfg.sourceMode === 'ct') {
    const ctGen = generateCtMessageSamples(mCfg.ctConfig, fs, actualDur);
    message = ctGen.samples.length === N ? ctGen.samples : resampleLinear(ctGen.samples, N);
    messageBandwidthHz = ctGen.bandwidthHz;
    messageFrequencyHz = Math.max(1, mCfg.ctConfig.frequencyHz);
    isSingleTone =
      (mCfg.ctConfig.signalType === 'cosine' || mCfg.ctConfig.signalType === 'sine') &&
      Math.abs(mCfg.ctConfig.dcOffset) < 1e-6;
  } else {
    const classic = generateClassicWaveform(mCfg, t, fs);
    message = classic.message;
    messageBandwidthHz = classic.bandwidthHz;
    messageFrequencyHz = Math.max(1, mCfg.frequencyHz);
    isSingleTone = classic.isSingleTone;
  }

  // Trapezoidal integral int_0^t m(tau) d tau
  const dt = 1 / fs;
  const messageIntegral = new Float64Array(N);
  for (let i = 1; i < N; i++) {
    messageIntegral[i] = messageIntegral[i - 1] + 0.5 * (message[i - 1] + message[i]) * dt;
  }

  const carrierPhaseWrappedRad = new Float64Array(N);
  const carrierPhaseUnwrappedRad = new Float64Array(N);
  const phaseDeviationRad = new Float64Array(N);
  const instantaneousPhaseWrappedRad = new Float64Array(N);
  const instantaneousPhaseUnwrappedRad = new Float64Array(N);
  const freqDeviationHz = new Float64Array(N);
  const instantaneousFreqHz = new Float64Array(N);

  let peakAmp = 0;
  let sumSq = 0;
  let maxFreqDev = 0;
  let maxPhaseDev = 0;
  let minFi = Infinity;
  let maxFi = -Infinity;

  for (let i = 0; i < N; i++) {
    const m = message[i];
    peakAmp = Math.max(peakAmp, Math.abs(m));
    sumSq += m * m;

    const carrierRamp = 2 * Math.PI * fc * t[i] + phiCRad;
    const phiDev = 2 * Math.PI * kf * messageIntegral[i];
    const thetaInst = carrierRamp + phiDev;
    const df = kf * m;
    const fi = fc + df;

    carrierPhaseUnwrappedRad[i] = carrierRamp;
    carrierPhaseWrappedRad[i] = wrapToPi(carrierRamp);
    phaseDeviationRad[i] = phiDev;
    instantaneousPhaseUnwrappedRad[i] = thetaInst;
    instantaneousPhaseWrappedRad[i] = wrapToPi(thetaInst);
    freqDeviationHz[i] = df;
    instantaneousFreqHz[i] = fi;

    maxFreqDev = Math.max(maxFreqDev, Math.abs(df));
    maxPhaseDev = Math.max(maxPhaseDev, Math.abs(phiDev));
    minFi = Math.min(minFi, fi);
    maxFi = Math.max(maxFi, fi);
  }

  const modulationIndexBeta = maxFreqDev / Math.max(1e-6, messageFrequencyHz);
  const deviationRatioD = maxFreqDev / Math.max(1e-6, messageBandwidthHz);
  const carsonBandwidthHz = 2 * (maxFreqDev + messageBandwidthHz);

  return {
    t,
    fs,
    durationSec: actualDur,
    message,
    messageIntegral,
    carrierPhaseWrappedRad,
    carrierPhaseUnwrappedRad,
    phaseDeviationRad,
    instantaneousPhaseWrappedRad,
    instantaneousPhaseUnwrappedRad,
    freqDeviationHz,
    instantaneousFreqHz,
    messageAmplitudeV: peakAmp,
    messageRmsV: Math.sqrt(sumSq / N),
    messageFrequencyHz,
    messageBandwidthHz,
    carrierFrequencyHz: fc,
    kfHzPerV: kf,
    maxFreqDeviationHz: maxFreqDev,
    minInstFreqHz: minFi,
    maxInstFreqHz: maxFi,
    maxPhaseDeviationRad: maxPhaseDev,
    isSingleTone,
    modulationIndexBeta,
    deviationRatioD,
    carsonBandwidthHz,
    regime: classifyFmRegime(isSingleTone ? modulationIndexBeta : deviationRatioD),
    spectra: {
      message: computeSpectrum(message, fs, config.tx.windowType, specFftSize(N)),
    },
  };
}

// =========================================================================
// STAGE 2: FM TRANSMITTER (DIRECT VCO-BASED ∥ INDIRECT ARMSTRONG)
// =========================================================================

export function runFmTransmitterStage(
  config: FmEndToEndConfig,
  analysis: FmAnalysisStageResult
): FmTransmitterStageResult {
  const { t, fs, message: rawMessage } = analysis;
  const N = t.length;
  const dt = 1 / fs;
  const tx = config.tx;
  const Ac = Math.max(0.1, tx.carrierAmplitudeV);
  const fc = tx.carrierFrequencyHz;
  const phiC = (tx.carrierPhaseDeg * Math.PI) / 180;
  const kf = tx.kfHzPerV;
  const fftN = specFftSize(N);
  const wType = tx.windowType;

  // Reference Carrier
  const carrier = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    carrier[i] = Ac * Math.cos(2 * Math.PI * fc * t[i] + phiC);
  }

  // -------------------------------------------------------------------------
  // PATH A: DIRECT FM GENERATION (VCO-BASED)
  // -------------------------------------------------------------------------
  const directMessageAfterGain = new Float64Array(N);
  const directFreqControlHz = new Float64Array(N);
  const directInstFreqHz = new Float64Array(N);
  const directPhaseAccumRad = new Float64Array(N);
  const directModulatorCore = new Float64Array(N);
  const directFmOutput = new Float64Array(N);

  const vcoCenter = tx.linkVcoCenterToFc ? fc : tx.vcoCenterFreqHz;
  const maxVcoRange = Math.max(10, tx.vcoFreqRangeHz);
  let thetaVco = phiC;

  for (let i = 0; i < N; i++) {
    const mg = rawMessage[i] * tx.directMessageGain;
    directMessageAfterGain[i] = mg;
    const rawDf = kf * tx.vcoSensitivityScale * mg;
    const dfClamped = Math.max(-maxVcoRange, Math.min(maxVcoRange, rawDf));
    directFreqControlHz[i] = dfClamped;
    const fi = vcoCenter + dfClamped;
    directInstFreqHz[i] = fi;

    if (i > 0) {
      thetaVco += Math.PI * (directInstFreqHz[i - 1] + fi) * dt;
    }
    directPhaseAccumRad[i] = thetaVco;
    const core = Ac * Math.cos(thetaVco);
    directModulatorCore[i] = core;
    directFmOutput[i] = core * tx.directOutputGain;
  }

  // -------------------------------------------------------------------------
  // PATH B: INDIRECT FM GENERATION (ARMSTRONG METHOD)
  // Integrator -> Quadrature NBFM Modulator -> N Frequency Multipliers -> Mixer
  // -------------------------------------------------------------------------
  const nStages = tx.armstrongNumStages;
  const f1 = Math.max(1, Math.round(tx.armstrongStage1Factor));
  const f2 = nStages >= 2 ? Math.max(1, Math.round(tx.armstrongStage2Factor)) : 1;
  const f3 = nStages >= 3 ? Math.max(1, Math.round(tx.armstrongStage3Factor)) : 1;
  const totalMultiplier = f1 * f2 * f3;

  const armstrongMessageAfterGain = new Float64Array(N);
  const armstrongIntegratedMessage = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    armstrongMessageAfterGain[i] = rawMessage[i] * tx.armstrongMessageGain;
    if (i > 0) {
      armstrongIntegratedMessage[i] =
        armstrongIntegratedMessage[i - 1] +
        0.5 * (armstrongMessageAfterGain[i - 1] + armstrongMessageAfterGain[i]) * dt * tx.armstrongIntegratorGain;
    }
  }

  const fc0 = Math.max(40, tx.armstrongInitialCarrierHz);
  const Ac0 = Math.max(0.1, tx.armstrongInitialAmpV);
  const fmRef = Math.max(1, analysis.messageFrequencyHz);
  const AmRef = Math.max(0.05, analysis.messageAmplitudeV);

  // Target sensitivity on NBFM stage:
  // If linked to kf, each multiplier scales deltaF up by totalMultiplier -> kf_nb = kf / totalMultiplier
  // If manual, user's initial narrowband beta0 directly determines kf_nb = (beta0 * fmRef) / AmRef
  const kfNb = tx.armstrongLinkToKf
    ? kf / totalMultiplier
    : (Math.max(0.005, tx.armstrongInitialBeta) * fmRef) / AmRef;

  const armstrongCarrierI = new Float64Array(N);
  const armstrongCarrierQ = new Float64Array(N);
  const armstrongProductModOut = new Float64Array(N);
  const armstrongNbFmRaw = new Float64Array(N);
  const armstrongNbFmSignal = new Float64Array(N);

  const phi0 = phiC / totalMultiplier;
  let peakThetaNb = 0;

  for (let i = 0; i < N; i++) {
    const thetaNb = 2 * Math.PI * kfNb * armstrongIntegratedMessage[i];
    peakThetaNb = Math.max(peakThetaNb, Math.abs(thetaNb));

    const cAngle = 2 * Math.PI * fc0 * t[i] + phi0;
    const ci = Ac0 * Math.cos(cAngle);
    const cq = Ac0 * Math.sin(cAngle);
    const prod = thetaNb * cq;
    const nbRaw = ci - prod;

    armstrongCarrierI[i] = ci;
    armstrongCarrierQ[i] = cq;
    armstrongProductModOut[i] = prod;
    armstrongNbFmRaw[i] = nbRaw;
  }

  // Ideal amplitude limiter on NBFM output removes residual O(beta^2) AM term sqrt(1 + thetaNb^2)
  for (let i = 0; i < N; i++) {
    const instEnv = Math.hypot(Ac0, Ac0 * 2 * Math.PI * kfNb * armstrongIntegratedMessage[i]);
    armstrongNbFmSignal[i] = instEnv > 1e-9 ? (armstrongNbFmRaw[i] / instEnv) * Ac0 : armstrongNbFmRaw[i];
  }

  const armstrongInitialDevHz = kfNb * AmRef * tx.armstrongMessageGain * tx.armstrongIntegratorGain;
  const armstrongInitialBeta = armstrongInitialDevHz / fmRef;

  // Unwrap actual Hilbert phase of the real NBFM signal, then apply each multiplier stage
  const nbPhaseUnwrapped = unwrapAnalyticPhase(armstrongNbFmSignal);
  let prevPhase = nbPhaseUnwrapped;
  let curFc = fc0;
  let curDev = armstrongInitialDevHz;
  let curBeta = armstrongInitialBeta;
  let cumFactor = 1;

  const stageFactors = [f1, ...(nStages >= 2 ? [f2] : []), ...(nStages >= 3 ? [f3] : [])];
  const armstrongMultiplierStages: ArmstrongMultiplierStageSnapshot[] = [];

  for (let s = 0; s < stageFactors.length; s++) {
    const factor = stageFactors[s];
    cumFactor *= factor;
    curFc *= factor;
    curDev *= factor;
    curBeta *= factor;

    const nextPhase = new Float64Array(N);
    const stageWave = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const p = prevPhase[i] * factor;
      nextPhase[i] = p;
      stageWave[i] = Ac * Math.cos(p);
    }
    prevPhase = nextPhase;

    const aliasedNote =
      curFc >= fs * 0.45
        ? `Stage fc=${curFc.toFixed(0)} Hz exceeds Nyquist (${(fs * 0.5).toFixed(0)} Hz); phase tracked analytically for final mixer down-conversion.`
        : undefined;

    armstrongMultiplierStages.push({
      stageIndex: s + 1,
      label: `Multiplier Stage ${s + 1} (×${factor})`,
      factor,
      cumulativeFactor: cumFactor,
      carrierFreqHz: curFc,
      peakFreqDevHz: curDev,
      modulationIndexBeta: curBeta,
      waveform: stageWave,
      spectrum: computeSpectrum(stageWave, fs, wType, fftN),
      stats: computeFmSignalStats(stageWave),
      aliasedNote,
    });
  }

  // Final Carrier Frequency Adjustment (Mixer + BPF):
  // Translates multiplied carrier curFc -> armstrongFinalCarrierHz while preserving phase deviation & Δf
  const armstrongFinalCarrierHz = tx.armstrongLinkFinalToFc ? fc : tx.armstrongFinalCarrierHz;
  const armstrongFinalFmOutput = new Float64Array(N);
  const armstrongPhaseDevRad = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const multPhaseDev = prevPhase[i] - (2 * Math.PI * curFc * t[i] + phi0 * cumFactor);
    armstrongPhaseDevRad[i] = multPhaseDev;
    const finalTheta = 2 * Math.PI * armstrongFinalCarrierHz * t[i] + phiC + multPhaseDev;
    armstrongFinalFmOutput[i] = Ac * Math.cos(finalTheta) * tx.armstrongOutputGain;
  }

  const armstrongMultipliedBeta = curBeta;
  const armstrongMultipliedDevHz = curDev;

  // Select active transmitter output
  const isDirect = tx.method === 'direct-vco';
  const transmitted = isDirect ? directFmOutput : armstrongFinalFmOutput;

  // Active inst freq & phase deviation
  const activeInstFreqHz = new Float64Array(N);
  const activePhaseDevRad = new Float64Array(N);
  if (isDirect) {
    for (let i = 0; i < N; i++) {
      activeInstFreqHz[i] = directInstFreqHz[i];
      activePhaseDevRad[i] = directPhaseAccumRad[i] - (2 * Math.PI * vcoCenter * t[i] + phiC);
    }
  } else {
    const armDf = computeNoiseSafeDerivative(armstrongPhaseDevRad, fs);
    for (let i = 0; i < N; i++) {
      activePhaseDevRad[i] = armstrongPhaseDevRad[i];
      activeInstFreqHz[i] = armstrongFinalCarrierHz + armDf[i] / (2 * Math.PI);
    }
  }

  // Envelope flatness of transmitted FM signal
  const txHilb = computeHilbertTransform(transmitted);
  const envArr = new Float64Array(N);
  let envMean = 0;
  for (let i = 0; i < N; i++) {
    const e = Math.hypot(transmitted[i], txHilb[i]);
    envArr[i] = e;
    envMean += e;
  }
  const trim = Math.max(4, Math.floor(N * 0.05));
  let trimMean = 0;
  for (let i = trim; i < N - trim; i++) trimMean += envArr[i];
  trimMean /= Math.max(1, N - 2 * trim);
  let trimVarSq = 0;
  for (let i = trim; i < N - trim; i++) {
    const d = envArr[i] - trimMean;
    trimVarSq += d * d;
  }
  const envelopeVariationPct =
    trimMean > 1e-9 ? (Math.sqrt(trimVarSq / Math.max(1, N - 2 * trim)) / trimMean) * 100 : 0;

  // Direct vs Indirect equivalence metrics
  const directVsIndirectCorrelation = computeCorrelation(directFmOutput, armstrongFinalFmOutput);
  let directVsIndirectMaxDiffV = 0;
  for (let i = trim; i < N - trim; i++) {
    directVsIndirectMaxDiffV = Math.max(
      directVsIndirectMaxDiffV,
      Math.abs(directFmOutput[i] - armstrongFinalFmOutput[i])
    );
  }

  // Active peak deviation & modulation index
  let peakFreqDevHz = 0;
  const activeFcRef = isDirect ? vcoCenter : armstrongFinalCarrierHz;
  for (let i = trim; i < N - trim; i++) {
    peakFreqDevHz = Math.max(peakFreqDevHz, Math.abs(activeInstFreqHz[i] - activeFcRef));
  }
  if (!isDirect) {
    peakFreqDevHz = armstrongMultipliedDevHz;
  }
  const betaF = peakFreqDevHz / Math.max(1e-6, analysis.messageFrequencyHz);
  const deviationRatioD = peakFreqDevHz / Math.max(1e-6, analysis.messageBandwidthHz);
  const carsonBandwidthHz = 2 * (peakFreqDevHz + analysis.messageBandwidthHz);

  // Bessel sideband distribution
  const maxOrder = Math.max(10, Math.min(28, Math.ceil(betaF) + 6));
  const besselRows: BesselSidebandRow[] = [];
  let besselSignificantPairs = 0;
  const outScale = isDirect ? tx.directOutputGain : tx.armstrongOutputGain;
  for (let n = 0; n <= maxOrder; n++) {
    const jn = besselJ(n, betaF);
    const absJn = Math.abs(jn);
    const sig = absJn >= 0.01;
    if (n > 0 && sig) besselSignificantPairs = n;
    besselRows.push({
      order: n,
      lowerFreqHz: activeFcRef - n * analysis.messageFrequencyHz,
      upperFreqHz: activeFcRef + n * analysis.messageFrequencyHz,
      besselCoeff: jn,
      absCoeff: absJn,
      carrierOrSidebandVoltageV: Ac * outScale * absJn,
      relativeAmplitudePct: absJn * 100,
      isSignificant: sig,
    });
  }

  const sDirectCore = computeSpectrum(directModulatorCore, fs, wType, fftN);
  const sDirectOut = computeSpectrum(directFmOutput, fs, wType, fftN);
  const sArmOut = computeSpectrum(armstrongFinalFmOutput, fs, wType, fftN);

  return {
    t,
    fs,
    method: tx.method,
    rawMessage,
    carrier,
    directMessageAfterGain,
    directFreqControlHz,
    directInstFreqHz,
    directPhaseAccumRad,
    directModulatorCore,
    directFmOutput,
    armstrongMessageAfterGain,
    armstrongIntegratedMessage,
    armstrongCarrierI,
    armstrongCarrierQ,
    armstrongProductModOut,
    armstrongNbFmSignal,
    armstrongMultiplierStages,
    armstrongFinalFmOutput,
    armstrongTotalMultiplier: totalMultiplier,
    armstrongInitialBeta,
    armstrongInitialDevHz,
    armstrongMultipliedBeta,
    armstrongMultipliedDevHz,
    armstrongFinalCarrierHz,
    transmitted,
    activeInstFreqHz,
    activePhaseDevRad,
    betaF,
    deviationRatioD,
    regime: classifyFmRegime(analysis.isSingleTone ? betaF : deviationRatioD),
    peakFreqDevHz,
    carsonBandwidthHz,
    envelopeVariationPct,
    directVsIndirectCorrelation,
    directVsIndirectMaxDiffV,
    besselRows,
    besselSignificantPairs,
    spectra: {
      rawMessage: analysis.spectra.message,
      carrier: computeSpectrum(carrier, fs, wType, fftN),
      directModulatorCore: sDirectCore,
      directFmOutput: sDirectOut,
      armstrongIntegrated: computeSpectrum(armstrongIntegratedMessage, fs, wType, fftN),
      armstrongProductModOut: computeSpectrum(armstrongProductModOut, fs, wType, fftN),
      armstrongNbFmSignal: computeSpectrum(armstrongNbFmSignal, fs, wType, fftN),
      armstrongFinalFmOutput: sArmOut,
      transmitted: isDirect ? sDirectOut : sArmOut,
    },
    stats: {
      rawMessage: computeFmSignalStats(rawMessage),
      carrier: computeFmSignalStats(carrier),
      directMessageAfterGain: computeFmSignalStats(directMessageAfterGain),
      directFreqControlHz: computeFmSignalStats(directFreqControlHz),
      directModulatorCore: computeFmSignalStats(directModulatorCore),
      directFmOutput: computeFmSignalStats(directFmOutput),
      armstrongMessageAfterGain: computeFmSignalStats(armstrongMessageAfterGain),
      armstrongIntegrated: computeFmSignalStats(armstrongIntegratedMessage),
      armstrongProductModOut: computeFmSignalStats(armstrongProductModOut),
      armstrongNbFmSignal: computeFmSignalStats(armstrongNbFmSignal),
      armstrongFinalFmOutput: computeFmSignalStats(armstrongFinalFmOutput),
      transmitted: computeFmSignalStats(transmitted),
    },
  };
}

// =========================================================================
// STAGE 3: COMMUNICATION CHANNEL (Reuses Shared Multi-Impairment Engine)
// =========================================================================

export function runFmChannelStage(
  config: FmEndToEndConfig,
  tx: FmTransmitterStageResult
): FmChannelStageResult {
  const { t, fs, transmitted } = tx;
  const ch = config.channel;
  const centerFc =
    tx.method === 'direct-vco'
      ? config.tx.linkVcoCenterToFc
        ? config.tx.carrierFrequencyHz
        : config.tx.vcoCenterFreqHz
      : tx.armstrongFinalCarrierHz;

  const rawChannel = applyCommunicationChannel(transmitted, {
    ...ch,
    fs,
    isBaseband: false,
    centerFreqHz: centerFc,
  });

  const fftN = specFftSize(t.length);
  const wType = config.tx.windowType;
  const sFinal = computeSpectrum(rawChannel.received, fs, wType, fftN);

  return {
    mode: rawChannel.mode,
    t,
    fs,
    inputSignal: transmitted,
    rawChannel,
    finalOutput: rawChannel.received,
    channelFreqOffsetHz: rawChannel.mode === 'ideal' ? 0 : (ch.freqOffsetHz ?? 0),
    spectra: {
      input: tx.spectra.transmitted,
      afterGain: computeSpectrum(rawChannel.afterGainSignal, fs, wType, fftN),
      afterBandwidth: computeSpectrum(rawChannel.afterBandwidthSignal, fs, wType, fftN),
      afterPhase: computeSpectrum(rawChannel.afterPhaseSignal, fs, wType, fftN),
      afterAwgn: computeSpectrum(rawChannel.afterAwgnSignal, fs, wType, fftN),
      afterThermal: computeSpectrum(rawChannel.afterThermalSignal, fs, wType, fftN),
      afterImpulse: computeSpectrum(rawChannel.afterImpulseSignal, fs, wType, fftN),
      afterInterference: computeSpectrum(rawChannel.afterInterferenceSignal, fs, wType, fftN),
      finalOutput: sFinal,
    },
    stats: {
      input: tx.stats.transmitted,
      afterGain: computeFmSignalStats(rawChannel.afterGainSignal),
      afterBandwidth: computeFmSignalStats(rawChannel.afterBandwidthSignal),
      afterPhase: computeFmSignalStats(rawChannel.afterPhaseSignal),
      afterAwgn: computeFmSignalStats(rawChannel.afterAwgnSignal),
      afterThermal: computeFmSignalStats(rawChannel.afterThermalSignal),
      afterImpulse: computeFmSignalStats(rawChannel.afterImpulseSignal),
      afterInterference: computeFmSignalStats(rawChannel.afterInterferenceSignal),
      finalOutput: computeFmSignalStats(rawChannel.received),
    },
  };
}

// =========================================================================
// STAGE 4A: PLL-BASED FM DEMODULATOR
// Tracks instantaneous frequency via feedback NCO; message recovered from loop filter control
// =========================================================================

export function runFmPllReceiverStage(
  config: FmEndToEndConfig,
  analysis: FmAnalysisStageResult,
  channel: FmChannelStageResult
): FmPllReceiverStageResult {
  const { t, fs } = channel;
  const N = t.length;
  const dt = 1 / fs;
  const pllCfg = config.pll;
  const fc =
    config.tx.method === 'direct-vco'
      ? config.tx.linkVcoCenterToFc
        ? config.tx.carrierFrequencyHz
        : config.tx.vcoCenterFreqHz
      : config.tx.armstrongLinkFinalToFc
        ? config.tx.carrierFrequencyHz
        : config.tx.armstrongFinalCarrierHz;
  const kfEff = Math.max(
    0.1,
    config.tx.kfHzPerV *
      (config.tx.method === 'direct-vco'
        ? config.tx.directMessageGain * config.tx.vcoSensitivityScale
        : config.tx.armstrongMessageGain * config.tx.armstrongIntegratorGain)
  );
  const rxIn = channel.finalOutput;

  // Front-end bandpass filter + optional hard limiter
  const bpfBw = Math.min(0.85 * fs, Math.max(analysis.carsonBandwidthHz * 1.4, fc * 0.75, 300));
  const bp = applyZeroPhaseBandpass(rxIn, fs, fc, bpfBw);
  const bpStats = computeFmSignalStats(bp);
  const rmsScale = Math.max(1e-6, bpStats.rmsV * Math.SQRT2);

  const frontEndSignal = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const norm = bp[i] / rmsScale;
    frontEndSignal[i] = pllCfg.limiterEnabled ? Math.tanh(norm * 2.2) : norm;
  }
  const feStats = computeFmSignalStats(frontEndSignal);
  const feAmp = Math.max(1e-6, feStats.rmsV * Math.SQRT2);

  const pdCutoff = Math.min(0.42 * fs, Math.max(40, pllCfg.pdLpfCutoffHz));
  const pdBq = designBiquad(fs, pdCutoff, Math.SQRT1_2);

  const fInit = pllCfg.linkInitFreqToFc ? fc : pllCfg.initialFreqHz;
  const Kd = Math.max(0.05, pllCfg.phaseDetectorGain);
  let kpLoop: number;
  let kiLoop: number;
  if (pllCfg.paramMode === 'bw-damping') {
    const zeta = Math.max(0.2, pllCfg.dampingFactor);
    const maxStableBn = Math.max(20, Math.min(pdCutoff * 0.45, fc * 0.35));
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
  const maxOffsetHz = Math.max(10, pllCfg.ncoRangeHz);

  const localOscillator = new Float64Array(N);
  const phaseDetectorOut = new Float64Array(N);
  const phaseErrorRad = new Float64Array(N);
  const loopFilterOutHz = new Float64Array(N);
  const ncoFreqHzTrace = new Float64Array(N);
  const ncoPhaseRadTrace = new Float64Array(N);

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

    integHz = Math.max(-maxOffsetHz, Math.min(maxOffsetHz, integHz + kiLoop * vd * dt));
    const lfOut = Math.max(-maxOffsetHz, Math.min(maxOffsetHz, kpLoop * vd + integHz));
    loopFilterOutHz[i] = lfOut;
    const fNco = Math.max(10, fInit + lfOut);
    ncoFreqHzTrace[i] = fNco;

    thetaNco += 2 * Math.PI * fNco * dt;
  }

  // Post-acquisition steady window
  const acqIdx = Math.min(
    Math.max(1, Math.floor(N * 0.45)),
    Math.round((pllCfg.acquisitionWindowMs / 1000) * fs)
  );
  const fitStart = acqIdx;
  const fitLen = Math.max(8, N - fitStart);

  // Estimate actual carrier frequency from steady-state NCO frequency trace (tracks channel drift!)
  let ncoFreqSum = 0;
  let phaseErrSqSum = 0;
  for (let i = fitStart; i < N; i++) {
    ncoFreqSum += ncoFreqHzTrace[i];
    phaseErrSqSum += phaseErrorRad[i] * phaseErrorRad[i];
  }
  const estimatedCarrierFreqHz = ncoFreqSum / fitLen;
  const steadyRmsPhaseErrRad = Math.sqrt(phaseErrSqSum / fitLen);
  const residualPhaseErrorDeg = (steadyRmsPhaseErrRad * 180) / Math.PI;
  const estimatedPhaseDeg = wrapTo180(
    ((ncoPhaseRadTrace[fitStart] - 2 * Math.PI * estimatedCarrierFreqHz * t[fitStart]) * 180) / Math.PI
  );

  // Instantaneous frequency & frequency deviation estimates from loop filter / NCO
  // Filter NCO delta relative to estimated carrier so DC offset never drops at signal boundaries
  const ncoDeltaRaw = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    ncoDeltaRaw[i] = ncoFreqHzTrace[i] - estimatedCarrierFreqHz;
  }
  const ncoDeltaFilt = applyPrecisionZeroPhaseLpf(
    ncoDeltaRaw,
    fs,
    Math.min(0.45 * fs, Math.max(20, pllCfg.outputLpfCutoffHz))
  );
  const estimatedInstFreqHz = new Float64Array(N);
  const estimatedFreqDevHz = new Float64Array(N);
  const scaledBeforeDc = new Float64Array(N);
  const hasExplicitDc = Math.abs(config.message.dcOffsetV) >= 1e-6;
  const refCenterHz =
    pllCfg.dcRestorationEnabled && !hasExplicitDc ? estimatedCarrierFreqHz : fc;
  for (let i = 0; i < N; i++) {
    const fi = ncoDeltaFilt[i] + estimatedCarrierFreqHz;
    estimatedInstFreqHz[i] = fi;
    const df = fi - refCenterHz;
    estimatedFreqDevHz[i] = df;
    scaledBeforeDc[i] = df / kfEff;
  }

  let recoveredPreGain: Float64Array = new Float64Array(scaledBeforeDc);
  if (pllCfg.dcRestorationEnabled && !hasExplicitDc) {
    // Only remove ultra-low frequency drift if signal duration exceeds ~2 periods of dcCutoffHz
    const effDcCutoff = Math.min(pllCfg.dcCutoffHz, 0.25 / Math.max(0.05, analysis.durationSec));
    if (effDcCutoff >= 0.35) {
      const lowTrend = applyPrecisionZeroPhaseLpf(recoveredPreGain, fs, effDcCutoff);
      const outDc = new Float64Array(N);
      let meanSteady = 0;
      for (let i = fitStart; i < N; i++) meanSteady += recoveredPreGain[i] - lowTrend[i];
      meanSteady /= fitLen;
      for (let i = 0; i < N; i++) outDc[i] = recoveredPreGain[i] - lowTrend[i] - meanSteady;
      recoveredPreGain = outDc;
    }
  }

  const recoveredMessage = new Float64Array(N);
  const errorWaveform = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    recoveredMessage[i] = recoveredPreGain[i] * pllCfg.outputGain;
    errorWaveform[i] = recoveredMessage[i] - analysis.message[i];
  }

  const targetRxFreqHz = fc + channel.channelFreqOffsetHz;
  const residualFreqErrorHz = Math.abs(estimatedCarrierFreqHz - targetRxFreqHz);

  const perfFull = computePerformanceComparison(analysis.message, recoveredMessage);
  const perfSteady = computePerformanceComparison(
    analysis.message.subarray(fitStart),
    recoveredMessage.subarray(fitStart)
  );

  // Detect lock acquisition time
  const holdSamples = Math.max(4, Math.round(0.004 * fs));
  let lockIdx: number | null = null;
  let consecutive = 0;
  for (let i = 0; i < N; i++) {
    if (Math.abs(phaseErrorRad[i]) < 0.45) {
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
    residualFreqErrorHz < Math.max(8.0, targetRxFreqHz * 0.03) &&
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
    estimatedInstFreqHz,
    estimatedFreqDevHz,
    scaledBeforeDc,
    recoveredMessage,
    errorWaveform,
    spectra: {
      receivedInput: channel.spectra.finalOutput,
      frontEndSignal: computeSpectrum(frontEndSignal, fs, wType, fftN),
      localOscillator: computeSpectrum(localOscillator, fs, wType, fftN),
      phaseDetectorOut: computeSpectrum(phaseDetectorOut, fs, wType, fftN),
      estimatedFreqDevHz: computeSpectrum(estimatedFreqDevHz, fs, wType, fftN),
      recoveredMessage: computeSpectrum(recoveredMessage, fs, wType, fftN),
    },
    stats: {
      receivedInput: channel.stats.finalOutput,
      frontEndSignal: feStats,
      localOscillator: computeFmSignalStats(localOscillator),
      phaseDetectorOut: computeFmSignalStats(phaseDetectorOut),
      estimatedFreqDevHz: computeFmSignalStats(estimatedFreqDevHz),
      recoveredMessage: computeFmSignalStats(recoveredMessage),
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
// STAGE 4B: FM DISCRIMINATOR
// Supports:
//   1. 'phase-diff': Complex analytic phase-difference f_i[n] = (fs/2pi)*arg(z[n]*conj(z[n-1]))
//   2. 'diff-envelope': Differentiator + Envelope detector
//   3. 'quadrature': Quadrature delay-line discriminator
// =========================================================================

export function runFmDiscReceiverStage(
  config: FmEndToEndConfig,
  analysis: FmAnalysisStageResult,
  channel: FmChannelStageResult
): FmDiscReceiverStageResult {
  const { t, fs } = channel;
  const N = t.length;
  const dCfg = config.discriminator;
  const fc =
    config.tx.method === 'direct-vco'
      ? config.tx.linkVcoCenterToFc
        ? config.tx.carrierFrequencyHz
        : config.tx.vcoCenterFreqHz
      : config.tx.armstrongLinkFinalToFc
        ? config.tx.carrierFrequencyHz
        : config.tx.armstrongFinalCarrierHz;
  const kfEff = Math.max(
    0.1,
    config.tx.kfHzPerV *
      (config.tx.method === 'direct-vco'
        ? config.tx.directMessageGain * config.tx.vcoSensitivityScale
        : config.tx.armstrongMessageGain * config.tx.armstrongIntegratorGain)
  );
  const rxIn = channel.finalOutput;

  // 1. Pre-discriminator bandpass + optional limiter + post-limiter zonal BPF (removes odd limiter harmonics)
  const bpfBw = Math.min(0.85 * fs, Math.max(dCfg.bandpassBandwidthHz, analysis.carsonBandwidthHz * 1.25, 250));
  const bp = applyZeroPhaseBandpass(rxIn, fs, fc, bpfBw);
  const bpStats = computeFmSignalStats(bp);
  const rmsScale = Math.max(1e-6, bpStats.rmsV * Math.SQRT2);
  const limitedRaw = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const norm = bp[i] / rmsScale;
    limitedRaw[i] = dCfg.limiterEnabled ? Math.tanh(norm * 2.2) : norm;
  }
  const bandpassInput = dCfg.limiterEnabled
    ? applyZeroPhaseBandpass(limitedRaw, fs, fc, bpfBw)
    : limitedRaw;

  const intermediateSignal = new Float64Array(N);
  const estimatedInstFreqHz = new Float64Array(N);

  if (dCfg.type === 'diff-envelope') {
    // Differentiator + Envelope Detector
    const diffSig = computeNoiseSafeDerivative(bandpassInput, fs);
    const diffHilb = computeHilbertTransform(diffSig);
    const feHilb = computeHilbertTransform(bandpassInput);
    for (let i = 0; i < N; i++) {
      const scaledDiff = diffSig[i] * dCfg.differentiatorGain;
      intermediateSignal[i] = scaledDiff;
      const envDiff = Math.hypot(scaledDiff, diffHilb[i] * dCfg.differentiatorGain);
      const envSig = Math.max(0.05, Math.hypot(bandpassInput[i], feHilb[i]));
      estimatedInstFreqHz[i] = envDiff / Math.max(1e-6, 2 * Math.PI * envSig * dCfg.differentiatorGain);
    }
  } else if (dCfg.type === 'quadrature') {
    // Quadrature Delay-Line Discriminator (Hilbert analytic quadrature with calibrated delay dN samples)
    const hilb = computeHilbertTransform(bandpassInput);
    const maxSafeFreq = Math.min(0.42 * fs, fc + bpfBw * 0.55);
    const maxSafeDelay = Math.max(1, Math.floor((0.42 * fs) / Math.max(40, maxSafeFreq)));
    const delaySamples = Math.max(1, Math.min(maxSafeDelay, Math.round(fs / (4 * Math.max(40, fc)))));
    const tauSec = delaySamples / fs;
    const trimQ = Math.min(delaySamples, Math.max(1, N - 1));
    for (let i = 0; i < N; i++) {
      const prevIdx = Math.max(0, i - trimQ);
      const reA = bandpassInput[i];
      const imA = hilb[i];
      const reB = bandpassInput[prevIdx];
      const imB = hilb[prevIdx];
      // Im{ z[n] * conj(z[n - delay]) } approximates |z|^2 sin(2*pi*f_i*tau)
      const cross = imA * reB - reA * imB;
      const dot = reA * reB + imA * imB;
      intermediateSignal[i] = cross;
      const dTheta = Math.atan2(cross, dot);
      const positiveDTheta = dTheta < 0 ? dTheta + 2 * Math.PI : dTheta;
      estimatedInstFreqHz[i] = i >= trimQ ? positiveDTheta / (2 * Math.PI * tauSec) : fc;
    }
    for (let i = 0; i < trimQ; i++) estimatedInstFreqHz[i] = estimatedInstFreqHz[trimQ] ?? fc;
  } else {
    // 'phase-diff': Exact complex analytic phase-difference discriminator
    // f_i[n] = (fs / 2*pi) * arg(z[n] * conj(z[n-1]))
    const hilb = computeHilbertTransform(bandpassInput);
    for (let i = 1; i < N; i++) {
      const reCur = bandpassInput[i];
      const imCur = hilb[i];
      const rePrev = bandpassInput[i - 1];
      const imPrev = hilb[i - 1];
      const dot = reCur * rePrev + imCur * imPrev;
      const cross = imCur * rePrev - reCur * imPrev;
      const dTheta = Math.atan2(cross, dot);
      intermediateSignal[i] = dTheta;
      estimatedInstFreqHz[i] = (fs / (2 * Math.PI)) * dTheta;
    }
    intermediateSignal[0] = intermediateSignal[1] ?? 0;
    estimatedInstFreqHz[0] = estimatedInstFreqHz[1] ?? fc;
  }

  // Estimate center carrier across clean span
  const trim = Math.max(2, Math.floor(N * 0.015));
  let freqSum = 0;
  for (let i = trim; i < N - trim; i++) freqSum += estimatedInstFreqHz[i];
  const estimatedCarrierFreqHz = freqSum / Math.max(1, N - 2 * trim);

  // Extract frequency deviation relative to fc (or tracked carrier when AC-coupled DC restoration enabled)
  const hasExplicitDc = Math.abs(config.message.dcOffsetV) >= 1e-6;
  const refCarrierHz =
    dCfg.dcRestorationEnabled && !hasExplicitDc ? estimatedCarrierFreqHz : fc;
  const estimatedFreqDevHz = new Float64Array(N);
  let peakDetectedFreqDevHz = 0;
  for (let i = 0; i < N; i++) {
    const df = (estimatedInstFreqHz[i] - refCarrierHz) * dCfg.discriminatorSensitivity;
    estimatedFreqDevHz[i] = df;
    peakDetectedFreqDevHz = Math.max(peakDetectedFreqDevHz, Math.abs(df));
  }

  // Low-pass filter extracted deviation
  const filteredFreqDevHz = applyPrecisionZeroPhaseLpf(
    estimatedFreqDevHz,
    fs,
    dCfg.outputLpfCutoffHz,
    dCfg.lpfType,
    dCfg.lpfOrder
  );

  // Scale by 1 / kf and apply optional DC restoration
  let dcRestoredMessage: Float64Array = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    dcRestoredMessage[i] = filteredFreqDevHz[i] / kfEff;
  }
  if (dCfg.dcRestorationEnabled && !hasExplicitDc) {
    const effDcCutoff = Math.min(dCfg.dcCutoffHz, 0.25 / Math.max(0.05, analysis.durationSec));
    if (effDcCutoff >= 0.35) {
      const lowTrend = applyPrecisionZeroPhaseLpf(dcRestoredMessage, fs, effDcCutoff);
      const outDc = new Float64Array(N);
      let meanInterior = 0;
      for (let i = trim; i < N - trim; i++) meanInterior += dcRestoredMessage[i] - lowTrend[i];
      meanInterior /= Math.max(1, N - 2 * trim);
      for (let i = 0; i < N; i++) outDc[i] = dcRestoredMessage[i] - lowTrend[i] - meanInterior;
      dcRestoredMessage = outDc;
    }
  }

  const recoveredMessage = new Float64Array(N);
  const errorWaveform = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    recoveredMessage[i] = dcRestoredMessage[i] * dCfg.outputGain;
    errorWaveform[i] = recoveredMessage[i] - analysis.message[i];
  }

  const perf = computePerformanceComparison(analysis.message, recoveredMessage);
  const fftN = specFftSize(N);
  const wType = config.tx.windowType;

  return {
    t,
    fs,
    type: dCfg.type,
    receivedInput: rxIn,
    bandpassInput,
    intermediateSignal,
    estimatedInstFreqHz,
    estimatedFreqDevHz,
    filteredFreqDevHz,
    dcRestoredMessage,
    recoveredMessage,
    errorWaveform,
    spectra: {
      receivedInput: channel.spectra.finalOutput,
      bandpassInput: computeSpectrum(bandpassInput, fs, wType, fftN),
      intermediateSignal: computeSpectrum(intermediateSignal, fs, wType, fftN),
      estimatedFreqDevHz: computeSpectrum(estimatedFreqDevHz, fs, wType, fftN),
      filteredFreqDevHz: computeSpectrum(filteredFreqDevHz, fs, wType, fftN),
      recoveredMessage: computeSpectrum(recoveredMessage, fs, wType, fftN),
    },
    stats: {
      receivedInput: channel.stats.finalOutput,
      bandpassInput: computeFmSignalStats(bandpassInput),
      intermediateSignal: computeFmSignalStats(intermediateSignal),
      estimatedFreqDevHz: computeFmSignalStats(estimatedFreqDevHz),
      filteredFreqDevHz: computeFmSignalStats(filteredFreqDevHz),
      recoveredMessage: computeFmSignalStats(recoveredMessage),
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

export function runFmEndToEndPipeline(config: FmEndToEndConfig) {
  const analysis = runFmAnalysisStage(config);
  const tx = runFmTransmitterStage(config, analysis);
  const channel = runFmChannelStage(config, tx);
  const pll = runFmPllReceiverStage(config, analysis, channel);
  const disc = runFmDiscReceiverStage(config, analysis, channel);
  return { analysis, tx, channel, pll, disc };
}
