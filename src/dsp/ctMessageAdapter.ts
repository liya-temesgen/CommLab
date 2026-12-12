import { applyCommunicationChannel, type ChannelMode } from './channel';
import { zeroPhaseLowPass4th } from './audioTx';
import {
  evaluateCTSignal,
  formatCTEquation,
  type CTSignalParams,
  type CTSignalType,
} from './continuousTime';
import { computeSpectrum } from './fft';
import { computeHilbertTransform } from './hilbert';
import {
  getAudioChannelArray,
  type AudioChannelChoice,
  type ExtractedVideoFrameData,
  type MultiChannelAudioData,
} from './mediaInputs';
import type { SpectrumResult } from './types';

export const ALL_CT_WAVEFORMS: { id: CTSignalType; label: string }[] = [
  { id: 'cosine', label: 'Cosine' },
  { id: 'sine', label: 'Sine' },
  { id: 'square', label: 'Square' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'sawtooth', label: 'Sawtooth' },
  { id: 'rect', label: 'Rect Pulse' },
  { id: 'exponential', label: 'Exponential' },
  { id: 'step', label: 'Unit Step' },
  { id: 'impulse', label: 'Impulse' },
  { id: 'ramp', label: 'Ramp' },
  { id: 'composite', label: 'Composite' },
  { id: 'expression', label: 'Expression' },
];

export interface CtMessageConfig {
  signalType: CTSignalType;
  amplitude: number;
  frequencyHz: number;
  phaseDeg: number;
  timeShiftSec: number;
  dcOffset: number;
  expRate: number;
  causalExponential: boolean;
  pulseWidthSec: number;
  impulseWidthSec: number;
  comp2Amplitude: number;
  comp2FrequencyHz: number;
  comp2PhaseDeg: number;
  expressionText?: string;
  samplingRateHz?: number;
}

export const DEFAULT_CT_MESSAGE_CONFIG: CtMessageConfig = {
  signalType: 'cosine',
  amplitude: 1.0,
  frequencyHz: 25,
  phaseDeg: 0,
  timeShiftSec: 0,
  dcOffset: 0,
  expRate: -4.0,
  causalExponential: true,
  pulseWidthSec: 0.08,
  impulseWidthSec: 0.012,
  comp2Amplitude: 0.5,
  comp2FrequencyHz: 50,
  comp2PhaseDeg: 0,
  expressionText: 'A * sin(2 * pi * f * t) + 0.4 * cos(6 * pi * f * t)',
};

export function toCTSignalParams(
  cfg: CtMessageConfig,
  durationSec: number,
  maxFreqHz = 200
): CTSignalParams {
  return {
    signalType: cfg.signalType,
    amplitude: cfg.amplitude,
    frequencyHz: cfg.frequencyHz,
    phaseDeg: cfg.phaseDeg,
    timeShiftSec: cfg.timeShiftSec,
    dcOffset: cfg.dcOffset,
    expRate: cfg.expRate,
    causalExponential: cfg.causalExponential,
    durationSec,
    impulseWidthSec: cfg.impulseWidthSec,
    pulseWidthSec: cfg.pulseWidthSec,
    comp1: {
      enabled: true,
      type: 'cosine',
      amplitude: cfg.amplitude,
      frequencyHz: cfg.frequencyHz,
      phaseDeg: cfg.phaseDeg,
      timeShiftSec: 0,
      expRate: cfg.expRate,
    },
    comp2: {
      enabled: true,
      type: 'cosine',
      amplitude: cfg.comp2Amplitude,
      frequencyHz: cfg.comp2FrequencyHz,
      phaseDeg: cfg.comp2PhaseDeg,
      timeShiftSec: 0,
      expRate: cfg.expRate,
    },
    comp3: {
      enabled: false,
      type: 'sine',
      amplitude: 0,
      frequencyHz: cfg.frequencyHz * 2,
      phaseDeg: 0,
      timeShiftSec: 0,
      expRate: cfg.expRate,
    },
    expressionText: cfg.expressionText,
    samplingRateHz: cfg.samplingRateHz,
    maxFreqHz,
  };
}

/**
 * Evaluates a Continuous-Time waveform over [0, durationSec] by centering aperiodic
 * transitions (step, exponential, impulse, rect, ramp) at durationSec / 2 unless shifted.
 */
export function evaluateCtMessageOnInterval(
  cfg: CtMessageConfig,
  tFromZero: number,
  durationSec: number
): number {
  const ctParams = toCTSignalParams(cfg, durationSec);
  const isPeriodic =
    cfg.signalType === 'sine' ||
    cfg.signalType === 'cosine' ||
    cfg.signalType === 'square' ||
    cfg.signalType === 'triangle' ||
    cfg.signalType === 'sawtooth' ||
    cfg.signalType === 'composite' ||
    cfg.signalType === 'expression';

  const tEval = isPeriodic ? tFromZero : tFromZero - durationSec * 0.5;
  return evaluateCTSignal(ctParams, tEval);
}

export function formatCtMessageEquation(cfg: CtMessageConfig): string {
  return formatCTEquation(toCTSignalParams(cfg, 1.0));
}

export function estimateCtMessageBandwidthHz(cfg: CtMessageConfig): number {
  switch (cfg.signalType) {
    case 'sine':
    case 'cosine':
      return Math.max(5, cfg.frequencyHz);
    case 'composite':
      return Math.max(5, cfg.frequencyHz, cfg.comp2FrequencyHz);
    case 'square':
    case 'triangle':
    case 'sawtooth':
      return Math.max(10, cfg.frequencyHz * 5);
    case 'rect':
      return Math.max(15, 2 / Math.max(0.01, cfg.pulseWidthSec));
    case 'impulse':
      return Math.max(20, 1.5 / Math.max(0.004, cfg.impulseWidthSec));
    case 'exponential':
      return Math.max(15, Math.abs(cfg.expRate) * 2.5);
    case 'step':
    case 'ramp':
    case 'expression':
      return Math.max(20, cfg.frequencyHz * 2.5);
  }
}

export function generateCtMessageSamples(
  cfg: CtMessageConfig,
  sampleRate: number,
  durationSec: number,
  options?: { zeroMean?: boolean; targetPeak?: number }
): {
  samples: Float64Array;
  t: Float64Array;
  equation: string;
  bandwidthHz: number;
} {
  const N = Math.max(32, Math.round(sampleRate * durationSec));
  const t = new Float64Array(N);
  const samples = new Float64Array(N);

  for (let n = 0; n < N; n++) {
    const tn = n / sampleRate;
    t[n] = tn;
    samples[n] = evaluateCtMessageOnInterval(cfg, tn, durationSec);
  }

  if (options?.zeroMean) {
    let mean = 0;
    for (let n = 0; n < N; n++) mean += samples[n];
    mean /= N;
    for (let n = 0; n < N; n++) samples[n] -= mean;
  }

  if (options?.targetPeak !== undefined && options.targetPeak > 0) {
    let peak = 0;
    for (let n = 0; n < N; n++) {
      const a = Math.abs(samples[n]);
      if (a > peak) peak = a;
    }
    if (peak > 1e-9) {
      const scale = options.targetPeak / peak;
      for (let n = 0; n < N; n++) samples[n] *= scale;
    }
  }

  return {
    samples,
    t,
    equation: formatCtMessageEquation(cfg),
    bandwidthHz: estimateCtMessageBandwidthHz(cfg),
  };
}

/**
 * Generates an audible multi-second continuous-time audio buffer for Audio Transmission Lab.
 * Aperiodic transients (pulse, impulse, exponential, step, ramp) repeat softly at a
 * rhythmic 2 Hz frame rate so users can inspect and hear them clearly through the channel.
 */
export function generateCtAudioBuffer(
  cfg: CtMessageConfig,
  sampleRate = 16000,
  durationSec = 1.6
): { samples: Float32Array; sampleRate: number; equation: string } {
  const N = Math.max(256, Math.round(sampleRate * durationSec));
  const raw = new Float64Array(N);

  const isPeriodic =
    cfg.signalType === 'sine' ||
    cfg.signalType === 'cosine' ||
    cfg.signalType === 'square' ||
    cfg.signalType === 'triangle' ||
    cfg.signalType === 'sawtooth' ||
    cfg.signalType === 'composite';

  // Ensure aperiodic pulses have short audio-scale widths inside a 0.5 s repetition cycle
  const audioPeriod = 0.5;
  const ctParams = toCTSignalParams(
    {
      ...cfg,
      pulseWidthSec: Math.min(0.18, Math.max(0.01, cfg.pulseWidthSec)),
      impulseWidthSec: Math.min(0.03, Math.max(0.004, cfg.impulseWidthSec)),
      expRate: Math.abs(cfg.expRate) < 3 ? -8 : cfg.expRate,
    },
    audioPeriod
  );

  for (let n = 0; n < N; n++) {
    const t = n / sampleRate;
    // Soft click-free edge fade (10 ms)
    const fadeIn = Math.min(1, t / 0.01);
    const fadeOut = Math.min(1, Math.max(0, (durationSec - t) / 0.01));
    const env = fadeIn * fadeOut;

    if (isPeriodic) {
      raw[n] = evaluateCTSignal(ctParams, t) * env;
    } else {
      const localT = (t % audioPeriod) - audioPeriod * 0.35;
      // Modulate slowly or gate onto audible carrier burst for step/rect/exp/ramp/impulse
      const baseVal = evaluateCTSignal(ctParams, localT);
      const toneCarrier = Math.sin(2 * Math.PI * Math.max(120, cfg.frequencyHz) * t);
      raw[n] = baseVal * (0.35 + 0.65 * toneCarrier) * env;
    }
  }

  let mean = 0;
  for (let n = 0; n < N; n++) mean += raw[n];
  mean /= N;
  let peak = 0;
  for (let n = 0; n < N; n++) {
    raw[n] -= mean;
    const a = Math.abs(raw[n]);
    if (a > peak) peak = a;
  }
  const scale = peak > 1e-9 ? 0.85 / peak : 1;
  const out = new Float32Array(N);
  for (let n = 0; n < N; n++) {
    out[n] = raw[n] * scale;
  }

  return {
    samples: out,
    sampleRate,
    equation: formatCtMessageEquation(cfg),
  };
}

/**
 * Generates deterministic 2D RGBA video frames from any Continuous-Time signal x(u),
 * mapping spatial scanlines u in [0, 1] + temporal phase drift across frames into
 * high-contrast video frames ready for analog scanline modulation.
 */
export function generateCtVideoFrames(
  cfg: CtMessageConfig,
  width = 128,
  height = 96,
  frameCount = 10,
  colorMode: 'grayscale' | 'rgb' = 'rgb'
): ExtractedVideoFrameData[] {
  const frames: ExtractedVideoFrameData[] = [];
  const evalDur = 1.0;

  // Map high-Hz configs cleanly into spatial cycles across the frame width [2..16 cycles]
  const spatialFreq =
    cfg.frequencyHz > 20 ? Math.max(2, Math.min(12, cfg.frequencyHz / 40)) : Math.max(1, cfg.frequencyHz);
  const mappedCfg: CtMessageConfig = {
    ...cfg,
    frequencyHz: spatialFreq,
    comp2FrequencyHz:
      cfg.comp2FrequencyHz > 20
        ? Math.max(3, Math.min(18, cfg.comp2FrequencyHz / 40))
        : Math.max(1, cfg.comp2FrequencyHz),
    pulseWidthSec: Math.min(0.45, Math.max(0.08, cfg.pulseWidthSec)),
    impulseWidthSec: Math.min(0.12, Math.max(0.025, cfg.impulseWidthSec)),
  };

  for (let f = 0; f < frameCount; f++) {
    const p = frameCount > 1 ? f / (frameCount - 1) : 0;
    const rgba = new Uint8ClampedArray(width * height * 4);
    const shiftedCfg: CtMessageConfig = {
      ...mappedCfg,
      phaseDeg: mappedCfg.phaseDeg + p * 180,
      timeShiftSec: mappedCfg.timeShiftSec + (p - 0.5) * 0.25,
    };

    const rowSignal = new Float64Array(width);
    let minVal = Infinity;
    let maxVal = -Infinity;
    for (let x = 0; x < width; x++) {
      const u = x / Math.max(1, width - 1);
      const val = evaluateCtMessageOnInterval(shiftedCfg, u * evalDur, evalDur);
      rowSignal[x] = val;
      if (val < minVal) minVal = val;
      if (val > maxVal) maxVal = val;
    }
    const span = maxVal - minVal > 1e-6 ? maxVal - minVal : 1;

    for (let y = 0; y < height; y++) {
      const v = y / Math.max(1, height - 1);
      // Top half displays crisp horizontal continuous-time luminance bar pattern;
      // bottom half draws a bright oscillographic waveform trace against dark grid
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const normX = (rowSignal[x] - minVal) / span; // [0..1]

        let r: number;
        let g: number;
        let b: number;

        if (y < height * 0.52) {
          const lum = 0.12 + 0.82 * normX;
          if (colorMode === 'grayscale') {
            const c = Math.round(lum * 255);
            r = c;
            g = c;
            b = c;
          } else {
            const band = Math.floor((y / (height * 0.52)) * 3);
            r = Math.round((band === 0 ? 0.95 : 0.45) * lum * 255);
            g = Math.round((band === 1 ? 0.95 : 0.65) * lum * 255);
            b = Math.round((band === 2 ? 0.98 : 0.85) * lum * 255);
          }
        } else {
          const traceY = height * (0.9 - 0.3 * normX);
          const dist = Math.abs(y - traceY);
          const onCurve = dist <= 1.8;
          const underCurve = y >= traceY;
          if (onCurve) {
            r = colorMode === 'grayscale' ? 245 : 56;
            g = colorMode === 'grayscale' ? 245 : 189;
            b = 248;
          } else if (underCurve) {
            r = 28;
            g = 52;
            b = 88;
          } else {
            r = 15;
            g = 23;
            b = 42;
          }
        }

        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      }
    }

    frames.push({
      index: f,
      timestampSec: f * 0.2,
      width,
      height,
      rgba,
    });
  }

  return frames;
}

export type CtLinkModulationMode = 'direct' | 'am' | 'dsb-sc' | 'ssb-usb';

export interface CtTransmissionStageOptions {
  modulationMode: CtLinkModulationMode;
  carrierFrequencyHz: number;
  carrierAmplitude: number;
  modulationIndex: number;
  channelMode?: ChannelMode;
  channelGain: number;
  noiseEnabled: boolean;
  channelSnrDb: number;
  channelBandwidthEnabled?: boolean;
  channelBandwidthHz?: number;
  channelPhaseDisturbanceDeg?: number;
  channelFreqSelectiveEnabled?: boolean;
  channelFreqSelectiveTiltDb?: number;
  channelFreqSelectiveNotchDepthDb?: number;
  agcEnabled: boolean;
  rxLpfCutoffHz: number;
  noiseSeed?: number;
}

export interface CtTransmissionStageResult {
  t: number[];
  basebandTx: number[];
  modulatedTx: number[];
  receivedChannel: number[];
  noise: number[];
  recoveredRx: number[];
  errorWaveform: number[];
  channelFreqsHz: number[];
  channelResponseMag: number[];
  spectrumOrig: SpectrumResult;
  spectrumTx: SpectrumResult;
  spectrumRx: SpectrumResult;
  spectrumRec: SpectrumResult;
  measuredChannelSnrDb: number;
  outputSnrDb: number;
  mse: number;
  rmse: number;
  correlation: number;
  txPowerW: number;
  rxPowerW: number;
  noisePowerW: number;
  estimatedBandwidthHz: number;
  channelEffectiveBandwidthHz: number;
  fsUsedHz: number;
}

/**
 * Simulates Concept 3 (Transmitter -> Communication Channel -> Receiver) and Concept 4
 * (Performance Measurements) for ANY Continuous-Time, Audio, or Video signal inside Lab 1.
 */
export function simulateCtTransmissionStage(
  tInput: number[],
  xInput: number[],
  opts: CtTransmissionStageOptions
): CtTransmissionStageResult {
  const M = Math.min(tInput.length, xInput.length);
  if (M < 8) {
    const emptySpec = computeSpectrum(new Float64Array(64), 100, 'hann', 64);
    return {
      t: [0],
      basebandTx: [0],
      modulatedTx: [0],
      receivedChannel: [0],
      noise: [0],
      recoveredRx: [0],
      errorWaveform: [0],
      channelFreqsHz: [0, 50],
      channelResponseMag: [1, 1],
      spectrumOrig: emptySpec,
      spectrumTx: emptySpec,
      spectrumRx: emptySpec,
      spectrumRec: emptySpec,
      measuredChannelSnrDb: Infinity,
      outputSnrDb: 0,
      mse: 0,
      rmse: 0,
      correlation: 1,
      txPowerW: 0,
      rxPowerW: 0,
      noisePowerW: 0,
      estimatedBandwidthHz: 0,
      channelEffectiveBandwidthHz: Infinity,
      fsUsedHz: 1,
    };
  }

  const t0 = tInput[0];
  const span = Math.max(1e-4, tInput[M - 1] - t0);

  // Choose an internal oversampled grid sufficient for carrier frequency without aliasing
  const fc = Math.max(20, opts.carrierFrequencyHz);
  const targetN =
    opts.modulationMode === 'direct'
      ? M
      : Math.min(8192, Math.max(M, Math.ceil(span * Math.max(8 * fc, 800))));
  const fs = (targetN - 1) / span;

  const tGrid = new Array<number>(targetN);
  const baseband = new Float64Array(targetN);
  for (let i = 0; i < targetN; i++) {
    const pos = targetN > 1 ? (i / (targetN - 1)) * (M - 1) : 0;
    const i0 = Math.floor(pos);
    const i1 = Math.min(M - 1, i0 + 1);
    const frac = pos - i0;
    tGrid[i] = t0 + (pos / Math.max(1, M - 1)) * span;
    baseband[i] = xInput[i0] * (1 - frac) + xInput[i1] * frac;
  }

  let peakAbs = 0;
  let meanBase = 0;
  for (let i = 0; i < targetN; i++) {
    meanBase += baseband[i];
    const a = Math.abs(baseband[i]);
    if (a > peakAbs) peakAbs = a;
  }
  meanBase /= targetN;

  // For RF modes, normalize excursion around DC/zero cleanly while keeping reference scale
  let maxDev = 0;
  for (let i = 0; i < targetN; i++) {
    const a = Math.abs(baseband[i] - (opts.modulationMode === 'am' ? meanBase : 0));
    if (a > maxDev) maxDev = a;
  }
  const normBase = maxDev > 1e-6 ? maxDev : 1;

  const Ac = Math.max(0.1, opts.carrierAmplitude);
  const mu = Math.max(0.05, Math.min(1.5, opts.modulationIndex));
  const tx = new Float64Array(targetN);

  if (opts.modulationMode === 'direct') {
    for (let i = 0; i < targetN; i++) tx[i] = baseband[i];
  } else if (opts.modulationMode === 'am') {
    for (let i = 0; i < targetN; i++) {
      const mNorm = (baseband[i] - meanBase) / normBase;
      tx[i] = Ac * (1 + mu * mNorm) * Math.cos(2 * Math.PI * fc * (tGrid[i] - t0));
    }
  } else if (opts.modulationMode === 'dsb-sc') {
    for (let i = 0; i < targetN; i++) {
      tx[i] = Ac * baseband[i] * Math.cos(2 * Math.PI * fc * (tGrid[i] - t0));
    }
  } else {
    // SSB-USB via zero-mean Hilbert transform
    const acPart = new Float64Array(targetN);
    for (let i = 0; i < targetN; i++) acPart[i] = baseband[i];
    const hilb = computeHilbertTransform(acPart);
    for (let i = 0; i < targetN; i++) {
      const th = 2 * Math.PI * fc * (tGrid[i] - t0);
      tx[i] = 0.5 * Ac * (acPart[i] * Math.cos(th) - hilb[i] * Math.sin(th));
    }
  }

  // Full Communication Channel: ideal bypass or gain + BW limit + phase distortion + freq-selective + AWGN
  const chMode: ChannelMode = opts.channelMode ?? 'impaired';
  const ch = applyCommunicationChannel(tx, {
    mode: chMode,
    gain: opts.channelGain,
    noiseEnabled: opts.noiseEnabled,
    snrDb: opts.channelSnrDb,
    noiseSeed: opts.noiseSeed ?? 77,
    fs,
    isBaseband: opts.modulationMode === 'direct',
    centerFreqHz:
      opts.modulationMode === 'ssb-usb'
        ? fc + opts.rxLpfCutoffHz * 0.5
        : fc,
    bandwidthLimitEnabled: opts.channelBandwidthEnabled ?? false,
    bandwidthHz: opts.channelBandwidthHz,
    phaseDistortionDeg: opts.channelPhaseDisturbanceDeg ?? 0,
    freqSelectiveEnabled: opts.channelFreqSelectiveEnabled ?? false,
    freqSelectiveTiltDb: opts.channelFreqSelectiveTiltDb ?? 0,
    freqSelectiveNotchDepthDb: opts.channelFreqSelectiveNotchDepthDb ?? 0,
  });
  const rx = ch.received;
  const noise = ch.noise;
  const g = ch.effectiveGain;

  // Receiver
  const agcFactor = opts.agcEnabled ? 1 / g : 1;
  const safeCutoff = Math.min(0.42 * fs, Math.max(1, opts.rxLpfCutoffHz));
  let recovered: Float64Array;

  if (opts.modulationMode === 'direct') {
    const scaled = new Float64Array(targetN);
    for (let i = 0; i < targetN; i++) scaled[i] = rx[i] * agcFactor;
    recovered =
      chMode === 'ideal' && !opts.noiseEnabled
        ? scaled
        : zeroPhaseLowPass4th(scaled, fs, safeCutoff);
  } else if (opts.modulationMode === 'am') {
    const mixer = new Float64Array(targetN);
    for (let i = 0; i < targetN; i++) {
      mixer[i] = rx[i] * 2 * Math.cos(2 * Math.PI * fc * (tGrid[i] - t0));
    }
    const lpf = zeroPhaseLowPass4th(mixer, fs, Math.min(fc * 0.7, safeCutoff));
    recovered = new Float64Array(targetN);
    for (let i = 0; i < targetN; i++) {
      const mnRec = (lpf[i] * agcFactor) / Ac - 1;
      recovered[i] = meanBase + (mnRec / mu) * normBase;
    }
  } else {
    const mixer = new Float64Array(targetN);
    const scale =
      opts.modulationMode === 'ssb-usb'
        ? 2 / (Ac * (opts.agcEnabled ? g : 1))
        : 1 / (Ac * (opts.agcEnabled ? g : 1));
    for (let i = 0; i < targetN; i++) {
      mixer[i] = rx[i] * 2 * Math.cos(2 * Math.PI * fc * (tGrid[i] - t0));
    }
    const lpf = zeroPhaseLowPass4th(mixer, fs, Math.min(fc * 0.7, safeCutoff));
    recovered = new Float64Array(targetN);
    for (let i = 0; i < targetN; i++) {
      recovered[i] = lpf[i] * scale;
    }
  }

  // Downsample back to display grid M if oversampled
  const decBase = new Array<number>(M);
  const decTx = new Array<number>(M);
  const decRx = new Array<number>(M);
  const decNoise = new Array<number>(M);
  const decRec = new Array<number>(M);
  const errorWaveform = new Array<number>(M);

  for (let i = 0; i < M; i++) {
    const srcIdx = M > 1 ? Math.round((i / (M - 1)) * (targetN - 1)) : 0;
    decBase[i] = xInput[i];
    decTx[i] = tx[srcIdx];
    decRx[i] = rx[srcIdx];
    decNoise[i] = noise[srcIdx];
    decRec[i] = recovered[srcIdx];
    errorWaveform[i] = decRec[i] - decBase[i];
  }

  // Spectra for channel & performance views
  const minFft = Math.min(8192, Math.max(1024, targetN * 2));
  const spectrumOrig = computeSpectrum(baseband, fs, 'hann', minFft);
  const spectrumTx = computeSpectrum(tx, fs, 'hann', minFft);
  const spectrumRx = computeSpectrum(rx, fs, 'hann', minFft);
  const spectrumRec = computeSpectrum(recovered, fs, 'hann', minFft);

  // Compute Performance Metrics over full oversampled signal (avoiding edge 3% filter transient)
  const skip = chMode === 'ideal' ? 0 : Math.floor(targetN * 0.03);
  const count = Math.max(1, targetN - 2 * skip);
  let sumErrSq = 0;
  let sumRefSq = 0;
  let sumRef = 0;
  let sumRec = 0;
  for (let i = skip; i < targetN - skip; i++) {
    const r = baseband[i];
    const y = recovered[i];
    const d = y - r;
    sumErrSq += d * d;
    sumRefSq += r * r;
    sumRef += r;
    sumRec += y;
  }
  const mse = sumErrSq / count;
  const rmse = Math.sqrt(mse);
  const meanR = sumRef / count;
  const meanY = sumRec / count;
  let cov = 0;
  let varR = 0;
  let varY = 0;
  for (let i = skip; i < targetN - skip; i++) {
    const dr = baseband[i] - meanR;
    const dy = recovered[i] - meanY;
    cov += dr * dy;
    varR += dr * dr;
    varY += dy * dy;
  }
  const correlation =
    varR > 1e-12 && varY > 1e-12 ? cov / Math.sqrt(varR * varY) : 0;
  const outputSnrDb =
    mse > 1e-15 && sumRefSq > 0
      ? Math.min(120, 10 * Math.log10(sumRefSq / count / mse))
      : 100;

  const estimatedBandwidthHz =
    opts.modulationMode === 'am' || opts.modulationMode === 'dsb-sc'
      ? 2 * opts.rxLpfCutoffHz
      : opts.rxLpfCutoffHz;

  return {
    t: tInput.slice(0, M),
    basebandTx: decBase,
    modulatedTx: decTx,
    receivedChannel: decRx,
    noise: decNoise,
    recoveredRx: decRec,
    errorWaveform,
    channelFreqsHz: Array.from(ch.responseFreqsHz),
    channelResponseMag: Array.from(ch.responseMag),
    spectrumOrig,
    spectrumTx,
    spectrumRx,
    spectrumRec,
    measuredChannelSnrDb: ch.measuredSnrDb,
    outputSnrDb,
    mse,
    rmse,
    correlation,
    txPowerW: ch.transmittedPowerW,
    rxPowerW: ch.attenuatedSignalPowerW,
    noisePowerW: ch.noisePowerW,
    estimatedBandwidthHz,
    channelEffectiveBandwidthHz: ch.effectiveBandwidthHz,
    fsUsedHz: fs,
  };
}

/**
 * Converts a decoded MultiChannelAudioData buffer into animated 2D RGBA video frames
 * showing sliding time-domain waveform & baseband energy bars so uploaded audio files
 * can be visually transmitted through the Video Scanline channel alongside their audio track.
 */
export function generateAudioRasterFrames(
  audio: MultiChannelAudioData,
  channel: AudioChannelChoice = 'mono',
  width = 112,
  height = 84,
  frameCount = 12,
  colorMode: 'grayscale' | 'rgb' = 'rgb'
): ExtractedVideoFrameData[] {
  const src = getAudioChannelArray(audio, channel);
  const totalLen = Math.max(64, src.length);
  const frames: ExtractedVideoFrameData[] = [];
  const winLen = Math.min(totalLen, Math.max(256, Math.round(audio.sampleRate * 0.04)));

  // Find global peak for clean contrast scaling
  let peak = 0;
  for (let i = 0; i < totalLen; i++) {
    const a = Math.abs(src[i]);
    if (a > peak) peak = a;
  }
  const invPeak = peak > 1e-6 ? 1 / peak : 1;

  for (let f = 0; f < frameCount; f++) {
    const p = frameCount > 1 ? f / (frameCount - 1) : 0;
    const startIdx = Math.min(totalLen - winLen, Math.floor(p * Math.max(0, totalLen - winLen)));
    const rgba = new Uint8ClampedArray(width * height * 4);

    // Sample `width` columns from current sliding audio window
    const colVal = new Float64Array(width);
    for (let x = 0; x < width; x++) {
      const idx = startIdx + Math.min(winLen - 1, Math.floor((x / Math.max(1, width - 1)) * (winLen - 1)));
      colVal[x] = Math.max(-1, Math.min(1, src[idx] * invPeak));
    }

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        const norm = 0.5 + 0.48 * colVal[x]; // [0.02..0.98]

        let r: number;
        let g: number;
        let b: number;

        if (y < height * 0.42) {
          // Top strip: intensity-modulated audio bars
          const lum = 0.1 + 0.85 * Math.abs(colVal[x]);
          if (colorMode === 'grayscale') {
            const c = Math.round(lum * 255);
            r = c;
            g = c;
            b = c;
          } else {
            r = Math.round((0.2 + 0.8 * norm) * lum * 255);
            g = Math.round((0.35 + 0.65 * Math.abs(colVal[x])) * 240);
            b = Math.round((0.9 - 0.5 * norm) * 235);
          }
        } else {
          // Bottom oscillographic trace
          const traceY = height * (0.71 - 0.24 * colVal[x]);
          const dist = Math.abs(y - traceY);
          const centerY = height * 0.71;
          const onLine = dist <= 1.6;
          const inFill =
            (y >= Math.min(traceY, centerY) && y <= Math.max(traceY, centerY));

          if (onLine) {
            r = colorMode === 'grayscale' ? 245 : 74;
            g = colorMode === 'grayscale' ? 245 : 222;
            b = colorMode === 'grayscale' ? 245 : 128;
          } else if (inFill) {
            r = 24;
            g = 68;
            b = 72;
          } else {
            r = 15;
            g = 23;
            b = 42;
          }
        }

        rgba[idx] = r;
        rgba[idx + 1] = g;
        rgba[idx + 2] = b;
        rgba[idx + 3] = 255;
      }
    }

    frames.push({
      index: f,
      timestampSec: p * Math.max(0.2, audio.durationSec),
      width,
      height,
      rgba,
    });
  }

  return frames;
}
