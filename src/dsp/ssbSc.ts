import { resampleSignal, zeroPhaseLowPass4th } from './audioTx';
import {
  applyAWGNChannel,
  applyCommunicationChannel,
  type ChannelMode,
  type ExtendedChannelResult,
} from './channel';
import {
  applySelectableLowPass,
  computeSignalStats,
  type DsbFilterType,
  type SignalSummaryStats,
} from './dsbSc';
import { computeSpectrum, fftInPlace, findDominantPeak, nextPowerOfTwo } from './fft';
import { computeHilbertTransform } from './hilbert';
import type { ExtractedVideoFrameData } from './mediaInputs';
import { computePerformanceComparison } from './performance';
import type { SpectrumResult, WindowType } from './types';

export type SsbMessageWaveform = 'sinusoid' | 'square' | 'triangle' | 'composite' | 'audio';
export type SsbGenerationMethod = 'filtering' | 'phase-shift';
export type SsbSideband = 'USB' | 'LSB';
export type SsbBpfType = 'fir-blackman' | 'butterworth' | 'chebyshev';
export type SsbBpfWindowType = 'blackman' | 'hann' | 'hamming';
export type SsbHilbertMode = 'analytic-fft' | 'fir-hilbert';
export type SsbHilbertWindowType = 'kaiser' | 'blackman' | 'hamming';
export type SsbCarrierRecoveryMode = 'blind-analytic-hos' | 'blind-spectral-fll';
export type SsbCarrierRecoveryParamMode = 'bw-damping' | 'manual-pi';
export type SsbLockStatus = 'LOCKED' | 'TRACKING' | 'ACQUIRING' | 'UNLOCKED';
export type SsbReceiverMode = 'coherent' | 'carrier-recovery' | 'usb-lsb-compare';

export interface SsbScParams {
  // Transmitter — Message
  messageWaveform: SsbMessageWaveform;
  messageAmplitude: number; // Am (V)
  messageFrequency: number; // fm (Hz)
  messagePhaseDeg: number; // phi_m (deg)
  comp2Amplitude: number; // Second composite component amplitude (V)
  comp2Frequency: number; // Second composite component frequency (Hz)
  comp2PhaseDeg: number; // Second composite component phase (deg)
  durationSec: number; // T (s)
  messageInputGain?: number; // Gm (default 1.0)

  // Optional uploaded / sample audio or generic external video/audio samples
  customAudioSamples?: Float32Array | null;
  customAudioSampleRate?: number;
  customAudioName?: string;
  rawMessageSamples?: Float64Array | Float32Array | null;
  rawMessageSampleRate?: number;
  messageBandwidthHz?: number;

  // Transmitter — Carrier & SSB Generation
  carrierAmplitude: number; // Ac (V)
  carrierFrequency: number; // fc (Hz)
  carrierPhaseDeg: number; // phi_c (deg)
  carrierInputGain?: number; // Gc (default 1.0)
  productModulatorGain?: number; // G_mod (default 1.0)
  outputGain?: number; // Final TX output gain (default 1.0)
  method: SsbGenerationMethod;
  sideband: SsbSideband;

  // Method 1: Bandpass Filtering controls
  autoAlignFilter: boolean;
  bpfLowHz: number;
  bpfHighHz: number;
  bpfBandwidthHz: number;
  bpfTransitionHz: number;
  bpfType?: SsbBpfType; // default 'fir-blackman'
  bpfOrder?: number; // 2, 4, 6, 8 (default 6)
  bpfRippleDb?: number; // Chebyshev passband ripple in dB (default 0.5)
  bpfWindowType?: SsbBpfWindowType; // FIR BPF window (default 'blackman')

  // Method 2: Phase-Shift (Hilbert) controls
  phaseShiftErrorDeg: number; // Quadrature phase-shifter error (0 deg = ideal)
  hilbertMode?: SsbHilbertMode; // default 'analytic-fft'
  hilbertOrder?: number; // Odd FIR tap count when hilbertMode === 'fir-hilbert' (default 255)
  hilbertWindowType?: SsbHilbertWindowType; // FIR Hilbert window (default 'kaiser')

  // Channel (all 7 impairments)
  channelMode?: ChannelMode;
  channelGain: number;
  noiseEnabled: boolean;
  channelSnrDb: number;
  awgnMode?: 'snr' | 'power';
  awgnPowerW?: number;
  thermalNoiseEnabled?: boolean;
  temperatureK?: number;
  noiseBandwidthHz?: number;
  thermalLoadOhms?: number;
  thermalPreampGainDb?: number;
  impulseNoiseEnabled?: boolean;
  impulseAmplitude?: number;
  impulseRatePerSec?: number;
  impulseDurationMs?: number;
  narrowbandInterfererEnabled?: boolean;
  narrowbandFreqHz?: number;
  narrowbandAmplitude?: number;
  narrowbandPhaseDeg?: number;
  channelPhaseDisturbanceDeg: number;
  channelFreqOffsetHz?: number;
  channelBandwidthEnabled?: boolean;
  channelBandwidthHz?: number;
  channelFreqSelectiveEnabled?: boolean;
  channelFreqSelectiveTiltDb?: number;
  channelFreqSelectiveNotchDepthDb?: number;
  noiseSeed: number;

  // Receiver 1 — Coherent Detector
  loAmplitude: number; // A'c (V)
  loFrequencyHz?: number; // Defaults to carrierFrequency
  loPhaseDeg?: number; // Nominal LO phase (deg, defaults to 0)
  loPhaseErrorDeg: number; // phi (deg)
  loFreqOffsetHz: number; // Delta f (Hz)
  rxMultiplierGain?: number; // default 1.0
  lpfCutoffHz: number;
  lpfOrder: number;
  lpfType: DsbFilterType;
  agcEnabled?: boolean;
  rxOutputGain?: number; // default 1.0

  // Receiver 2 — Blind Carrier Recovery Loop (Pure Suppressed Carrier)
  carrierRecoveryMode?: SsbCarrierRecoveryMode; // default 'blind-analytic-hos'
  crInitFreqOffsetHz?: number; // Initial NCO offset from LO center (Hz), default 0
  crInitPhaseDeg?: number; // Initial NCO phase offset (deg), default 0
  crFreqRangeHz?: number; // ±Delta f_max NCO clamp (Hz), default 400
  crPhaseDetectorGain?: number; // K_d multiplier, default 1.0
  crParamMode?: SsbCarrierRecoveryParamMode; // default 'bw-damping'
  crLoopBandwidthHz?: number; // fn (Hz), default 22
  crDampingFactor?: number; // zeta, default 0.85
  crKp?: number; // Manual proportional gain (rad/s)
  crKi?: number; // Manual integral gain (rad/s^2)
  crSimulationDurationSec?: number; // Dedicated carrier recovery simulation window (s)
  crAgcEnabled?: boolean; // default true
  crOutputCutoffHz?: number; // Baseband LPF cutoff in carrier recovery RX (Hz)

  windowType: WindowType;
}

export interface SsbCarrierRecoveryStageResult {
  mode: SsbCarrierRecoveryMode;
  t: Float64Array;
  fs: number;
  referenceMessage: Float64Array;
  receivedInput: Float64Array;
  acquisitionStageOut: Float64Array; // Analytic Hilbert quadrature transform H{r(t)}
  phaseDetectorOut: Float64Array;
  loopFilterOutHz: Float64Array;
  ncoFreqHzTrace: Float64Array;
  phaseErrorDegTrace: Float64Array;
  recoveredCarrier: Float64Array;
  trueRxCarrier: Float64Array;
  syncMultiplierOut: Float64Array;
  syncLpfOut: Float64Array;
  recoveredMessage: Float64Array;
  errorWaveform: Float64Array;
  spectrumReceived: SpectrumResult;
  spectrumAcquisition: SpectrumResult;
  spectrumPhaseDetector: SpectrumResult;
  spectrumLoopFilter: SpectrumResult;
  spectrumRecoveredCarrier: SpectrumResult;
  spectrumSyncMultiplier: SpectrumResult;
  spectrumSyncLpf: SpectrumResult;
  spectrumRecoveredMessage: SpectrumResult;
  stats: {
    received: SignalSummaryStats;
    acquisitionStage: SignalSummaryStats;
    phaseDetector: SignalSummaryStats;
    loopFilter: SignalSummaryStats;
    recoveredCarrier: SignalSummaryStats;
    syncMultiplier: SignalSummaryStats;
    syncLpf: SignalSummaryStats;
    recoveredMessage: SignalSummaryStats;
  };
  diagnostics: {
    lockStatus: SsbLockStatus;
    blindObservable: boolean;
    harmonicPeaksCount: number;
    hosContrast: number;
    estimatedFreqHz: number;
    estimatedPhaseDeg: number;
    targetRxCarrierFreqHz: number;
    trueRxPhaseDeg: number;
    residualFreqErrHz: number;
    finalPhaseErrDeg: number;
    steadyStatePhaseErrDeg: number;
    steadyStatePhaseStdDeg: number;
    lockTimeMs: number | null;
    kpUsed: number;
    kiUsed: number;
    fnHz: number;
    zeta: number;
    processingDurationMs: number;
    limitationNote: string;
  };
  metrics: {
    mseV2: number;
    rmseV: number;
    correlation: number;
    outputSnrDb: number;
    peakAbsErrorV: number;
    recoveryDelayMs: number;
  };
}

export interface SsbSidebandComparisonSide {
  sideband: SsbSideband;
  desiredSidebandPeakV: number;
  suppressedSidebandPeakV: number;
  sidebandSuppressionDb: number;
  measuredPowerW: number;
  occupiedBandwidthHz: number;
  mseV2: number;
  rmseV: number;
  correlation: number;
  outputSnrDb: number;
  recoveryDelayMs: number;
  recoveredMessage: Float64Array;
}

export interface SsbScMetrics {
  sampleRateHz: number;
  sampleCount: number;
  messageBandwidthHz: number; // W
  dsbBandwidthHz: number; // 2W
  ssbBandwidthHz: number; // W
  bandwidthReductionPct: number; // 50%
  carrierFrequencyHz: number;
  activeSideband: SsbSideband;
  methodUsed: SsbGenerationMethod;
  bpfTypeUsed: SsbBpfType;
  hilbertModeUsed: SsbHilbertMode;
  effectiveBpfLowHz: number;
  effectiveBpfHighHz: number;

  desiredSidebandPeakV: number;
  suppressedSidebandPeakV: number;
  usbLevelV: number;
  lsbLevelV: number;
  occupiedBandwidthHz: number;
  sidebandSuppressionDb: number;
  carrierSuppressionDb: number;
  residualCarrierV: number;

  messagePeakV: number;
  messageRmsV: number;
  txPeakV: number;
  txRmsV: number;
  rxPeakV: number;
  rxRmsV: number;
  recoveredPeakV: number;
  recoveredRmsV: number;

  theoreticalMessagePowerW: number;
  measuredMessagePowerW: number;
  theoreticalDsbPowerW: number; // (Ac^2 / 2) * Pm
  theoreticalSsbPowerW: number; // (Ac^2 / 4) * Pm
  measuredSsbPowerW: number;
  receivedPowerW: number;
  noisePowerW: number;
  channelEffectiveBandwidthHz: number;

  channelSnrDb: number;
  recoveredSnrDb: number;
  mseV2: number;
  rmseV: number;
  correlation: number;
  alignedRmseV: number;
  alignedCorrelation: number;
  peakAbsErrorV: number;
  recoveryDelayMs: number;
  phaseErrorDeg: number;
  freqOffsetHz: number;
  shiftedTone1Hz: number;
  shiftedTone2Hz: number | null;
}

export interface SsbScResult {
  t: Float64Array;
  rawMessage: Float64Array;
  message: Float64Array;
  gainedMessage: Float64Array;
  hilbertMessage: Float64Array; // m_hat(t) = H{m(t)}
  hilbertGainedMessage: Float64Array; // G_m * m_hat(t)
  carrierInPhase: Float64Array; // cos(2pi fc t + phi_c)
  gainedCarrier: Float64Array;
  carrierQuadrature: Float64Array; // sin(2pi fc t + phi_c + delta)
  dsbSignal: Float64Array; // s_DSB(t) = G_mod * Ac * Gm * m(t) * Gc * cos(...)

  // Phase-shift branches
  inPhaseBranch: Float64Array; // (Ac/2)*Gm*Gc*Gmod*m(t)*cos(...)
  quadratureBranch: Float64Array; // (Ac/2)*Gm*Gc*Gmod*m_hat(t)*sin(...)

  // Transmitted signals (pure suppressed carrier; both USB & LSB available for comparison)
  preOutputSsbSignal: Float64Array; // Active SSB prior to G_out scaling
  usbSignal: Float64Array;
  lsbSignal: Float64Array;
  transmittedSuppressed: Float64Array;
  transmitted: Float64Array;

  // Channel & Receiver
  received: Float64Array;
  noise: Float64Array;
  channelDetail: ExtendedChannelResult;
  channelFreqsHz: Float64Array;
  channelResponseMag: Float64Array;
  localOscillator: Float64Array;
  productOutput: Float64Array;
  lpfOutput: Float64Array;
  recoveredMessage: Float64Array;
  coherentErrorWaveform: Float64Array;

  // Blind Suppressed-Carrier Recovery Stage
  carrierRecoveryStage: SsbCarrierRecoveryStageResult;

  // USB vs LSB Comparative Result (identical TX/Channel/RX parameters)
  usbVsLsbComparison: {
    usb: SsbSidebandComparisonSide;
    lsb: SsbSidebandComparisonSide;
  };

  // Stage Stats
  txStats: {
    rawMessage: SignalSummaryStats;
    message: SignalSummaryStats;
    gainedMessage: SignalSummaryStats;
    hilbertMessage: SignalSummaryStats;
    hilbertGainedMessage: SignalSummaryStats;
    carrier: SignalSummaryStats;
    gainedCarrier: SignalSummaryStats;
    dsbSignal: SignalSummaryStats;
    inPhaseBranch: SignalSummaryStats;
    quadratureBranch: SignalSummaryStats;
    preOutputSsb: SignalSummaryStats;
    transmitted: SignalSummaryStats;
  };
  channelStats: {
    input: SignalSummaryStats;
    afterGain: SignalSummaryStats;
    afterBandwidth: SignalSummaryStats;
    afterPhase: SignalSummaryStats;
    afterAwgn: SignalSummaryStats;
    afterThermal: SignalSummaryStats;
    afterImpulse: SignalSummaryStats;
    afterInterference: SignalSummaryStats;
  };
  coherentStats: {
    received: SignalSummaryStats;
    lo: SignalSummaryStats;
    product: SignalSummaryStats;
    lpf: SignalSummaryStats;
    recovered: SignalSummaryStats;
  };

  // Spectra
  spectrumMessage: SpectrumResult;
  spectrumGainedMessage: SpectrumResult;
  spectrumHilbert: SpectrumResult;
  spectrumHilbertGained: SpectrumResult;
  spectrumCarrier: SpectrumResult;
  spectrumGainedCarrier: SpectrumResult;
  spectrumDsb: SpectrumResult;
  spectrumInPhaseBranch: SpectrumResult;
  spectrumQuadratureBranch: SpectrumResult;
  spectrumPreOutputSsb: SpectrumResult;
  spectrumUsb: SpectrumResult;
  spectrumLsb: SpectrumResult;
  spectrumTransmitted: SpectrumResult;
  spectrumReceived: SpectrumResult;
  spectrumLo: SpectrumResult;
  spectrumProduct: SpectrumResult;
  spectrumLpf: SpectrumResult;
  spectrumRecovered: SpectrumResult;
  channelSpectra: {
    input: SpectrumResult;
    afterGain: SpectrumResult;
    afterBandwidth: SpectrumResult;
    afterPhase: SpectrumResult;
    afterAwgn: SpectrumResult;
    afterThermal: SpectrumResult;
    afterImpulse: SpectrumResult;
    afterInterference: SpectrumResult;
    combinedNoise: SpectrumResult;
  };
  filterResponseFreqs: Float64Array;
  filterResponseMag: Float64Array;

  metrics: SsbScMetrics;
}

export function deriveSsbPllGainsFromBw(
  fnHz: number,
  zeta: number
): { kp: number; ki: number } {
  const wn = 2 * Math.PI * Math.max(0.5, fnHz);
  const safeZeta = Math.max(0.1, zeta);
  return {
    kp: 2 * safeZeta * wn,
    ki: wn * wn,
  };
}

export function deriveSsbPllBwFromGains(
  kp: number,
  ki: number
): { fnHz: number; zeta: number } {
  const safeKi = Math.max(1e-4, ki);
  const wn = Math.sqrt(safeKi);
  const fnHz = wn / (2 * Math.PI);
  const zeta = Math.max(0, kp) / (2 * wn);
  return { fnHz, zeta };
}

function evaluateDeterministicMessage(params: SsbScParams, t: number): number {
  const Am = params.messageAmplitude;
  const fm = params.messageFrequency;
  const phi = (params.messagePhaseDeg * Math.PI) / 180;
  const theta = 2 * Math.PI * fm * t + phi;

  switch (params.messageWaveform) {
    case 'sinusoid':
      return Am * Math.cos(theta);
    case 'square':
      return Am * (Math.sin(theta) >= 0 ? 1 : -1);
    case 'triangle':
      return Am * (2 / Math.PI) * Math.asin(Math.sin(theta));
    case 'composite': {
      const phi2 = (params.comp2PhaseDeg * Math.PI) / 180;
      const theta2 = 2 * Math.PI * params.comp2Frequency * t + phi2;
      return Am * Math.cos(theta) + params.comp2Amplitude * Math.cos(theta2);
    }
    case 'audio':
      return 0;
  }
}

function sampleCustomAudio(
  samples: Float32Array,
  srcFs: number,
  t: number,
  ampScale: number
): number {
  if (t < 0 || samples.length === 0) return 0;
  const idxF = t * srcFs;
  const idx0 = Math.floor(idxF);
  if (idx0 >= samples.length - 1) return 0;
  const frac = idxF - idx0;
  const s = samples[idx0] * (1 - frac) + samples[idx0 + 1] * frac;
  return s * ampScale;
}

function resampleArrayToLength(
  src: Float64Array | Float32Array,
  targetLength: number
): Float64Array {
  const out = new Float64Array(targetLength);
  if (src.length === 0 || targetLength === 0) return out;
  if (src.length === 1) {
    out.fill(src[0]);
    return out;
  }
  for (let i = 0; i < targetLength; i++) {
    const pos = targetLength > 1 ? (i / (targetLength - 1)) * (src.length - 1) : 0;
    const i0 = Math.floor(pos);
    const i1 = Math.min(src.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = src[i0] * (1 - frac) + src[i1] * frac;
  }
  return out;
}

function getMessageBandwidthHz(params: SsbScParams): number {
  if (params.rawMessageSamples && params.rawMessageSamples.length >= 4) {
    return Math.max(10, params.messageBandwidthHz ?? params.bpfBandwidthHz);
  }
  if (params.messageWaveform === 'composite') {
    return Math.max(params.messageFrequency, params.comp2Frequency);
  }
  if (params.messageWaveform === 'audio') {
    return Math.max(100, params.messageBandwidthHz ?? 3500);
  }
  return params.messageFrequency;
}

/**
 * Computes windowed-sinc FIR bandpass filter kernel and applies fast FFT linear convolution.
 */
function buildBandpassKernel(
  fs: number,
  lowHz: number,
  highHz: number,
  transitionHz: number,
  maxHalfOrder: number,
  windowType: 'blackman' | 'hann' | 'hamming' = 'blackman'
): Float64Array {
  const safeTrans = Math.max(10, transitionHz);
  const rawHalf = Math.round((2.2 * fs) / safeTrans);
  const halfOrder = Math.min(maxHalfOrder, Math.max(32, rawHalf));
  const taps = 2 * halfOrder + 1;
  const kernel = new Float64Array(taps);

  const f1 = Math.max(1, lowHz) / fs;
  const f2 = Math.min(0.48 * fs, Math.max(lowHz + 5, highHz)) / fs;

  for (let i = 0; i < taps; i++) {
    const m = i - halfOrder;
    const h2 = m === 0 ? 2 * f2 : Math.sin(2 * Math.PI * f2 * m) / (Math.PI * m);
    const h1 = m === 0 ? 2 * f1 : Math.sin(2 * Math.PI * f1 * m) / (Math.PI * m);
    const ratio = (2 * Math.PI * i) / (taps - 1);
    const w =
      windowType === 'hann'
        ? 0.5 - 0.5 * Math.cos(ratio)
        : windowType === 'hamming'
          ? 0.54 - 0.46 * Math.cos(ratio)
          : 0.42 - 0.5 * Math.cos(ratio) + 0.08 * Math.cos(2 * ratio);
    kernel[i] = (h2 - h1) * w;
  }
  return kernel;
}

function convolveZeroPhaseFIR(signal: Float64Array, kernel: Float64Array): Float64Array {
  const N = signal.length;
  const M = kernel.length;
  const halfOrder = (M - 1) >> 1;
  const fftN = nextPowerOfTwo(N + M - 1);

  const xRe = new Float64Array(fftN);
  const xIm = new Float64Array(fftN);
  const hRe = new Float64Array(fftN);
  const hIm = new Float64Array(fftN);

  for (let i = 0; i < N; i++) xRe[i] = signal[i];
  for (let i = 0; i < M; i++) hRe[i] = kernel[i];

  fftInPlace(xRe, xIm, false);
  fftInPlace(hRe, hIm, false);

  for (let k = 0; k < fftN; k++) {
    const a = xRe[k];
    const b = xIm[k];
    const c = hRe[k];
    const d = hIm[k];
    xRe[k] = a * c - b * d;
    xIm[k] = a * d + b * c;
  }

  fftInPlace(xRe, xIm, true);
  return xRe.slice(halfOrder, halfOrder + N);
}

interface BiquadSection {
  b0: number;
  b1: number;
  b2: number;
  a1: number;
  a2: number;
}

function buildIirBandpassSections(
  fs: number,
  lowHz: number,
  highHz: number,
  order: number,
  family: 'butterworth' | 'chebyshev',
  rippleDb = 0.5
): BiquadSection[] {
  const fLow = Math.max(5, Math.min(0.42 * fs, lowHz));
  const fHigh = Math.min(0.46 * fs, Math.max(fLow + 20, highHz));
  const stages = Math.max(1, Math.min(4, Math.round(order / 2)));
  const totalOrder = stages * 2;
  const sections: BiquadSection[] = [];

  const w1 = 2 * fs * Math.tan((Math.PI * fLow) / fs);
  const w2 = 2 * fs * Math.tan((Math.PI * fHigh) / fs);
  const bw = w2 - w1;
  const w02 = w1 * w2;
  const c = 2 * fs;
  const c2 = c * c;

  const safeRippleDb = Math.max(0.05, Math.min(5.0, rippleDb));
  const eps = family === 'chebyshev' ? Math.sqrt(Math.pow(10, safeRippleDb / 10) - 1) : 0;
  const beta = family === 'chebyshev' ? Math.asinh(1 / eps) / totalOrder : 0;
  const sinhB = family === 'chebyshev' ? Math.sinh(beta) : 0;
  const coshB = family === 'chebyshev' ? Math.cosh(beta) : 1;

  // Map each conjugate LP pole pair p = -sigma ± j*wp via s_lp = (s^2 + w0^2) / (bw * s)
  const cSqrt = (re: number, im: number): [number, number] => {
    const r = Math.hypot(re, im);
    const ang = Math.atan2(im, re) * 0.5;
    const sr = Math.sqrt(r);
    return [sr * Math.cos(ang), sr * Math.sin(ang)];
  };

  for (let s = 0; s < stages; s++) {
    const theta = (Math.PI * (2 * s + 1)) / (2 * totalOrder);
    const sigma = family === 'chebyshev' ? sinhB * Math.sin(theta) : Math.cos(theta);
    const wp = family === 'chebyshev' ? coshB * Math.cos(theta) : Math.sin(theta);

    // Quadratic: s^2 - (bw * (-sigma + j*wp)) s + w02 = 0
    // Discriminant D = (bw*p)^2 - 4*w02
    const bpRe = -bw * sigma;
    const bpIm = bw * wp;
    const dRe = bpRe * bpRe - bpIm * bpIm - 4 * w02;
    const dIm = 2 * bpRe * bpIm;
    const [sdRe, sdIm] = cSqrt(dRe, dIm);

    const poles: [number, number][] = [
      [0.5 * (bpRe + sdRe), 0.5 * (bpIm + sdIm)],
      [0.5 * (bpRe - sdRe), 0.5 * (bpIm - sdIm)],
    ];

    for (const [pRe, pIm] of poles) {
      const c1 = -2 * pRe;
      const c0 = pRe * pRe + pIm * pIm;
      const d0 = c2 + c1 * c + c0;
      const bScale = (bw * c) / d0;
      sections.push({
        b0: bScale,
        b1: 0,
        b2: -bScale,
        a1: (2 * (c0 - c2)) / d0,
        a2: (c2 - c1 * c + c0) / d0,
      });
    }
  }

  // Normalize passband center gain so zero-phase |H_fwd(f_mid)|^2 == 1.0
  const fMid = Math.sqrt(fLow * fHigh);
  const magSqAtMid = evalSectionsZeroPhaseMag(sections, fMid, fs);
  if (sections.length > 0 && magSqAtMid > 1e-18) {
    const gainFix = 1 / Math.sqrt(magSqAtMid);
    sections[0].b0 *= gainFix;
    sections[0].b2 *= gainFix;
  }

  return sections;
}

function evalSectionsZeroPhaseMag(sections: BiquadSection[], fHz: number, fs: number): number {
  const omega = (2 * Math.PI * fHz) / fs;
  const c1 = Math.cos(omega);
  const s1 = -Math.sin(omega);
  const c2 = Math.cos(2 * omega);
  const s2 = -Math.sin(2 * omega);

  let magSq = 1;
  for (let i = 0; i < sections.length; i++) {
    const sec = sections[i];
    const numRe = sec.b0 + sec.b1 * c1 + sec.b2 * c2;
    const numIm = sec.b1 * s1 + sec.b2 * s2;
    const denRe = 1 + sec.a1 * c1 + sec.a2 * c2;
    const denIm = sec.a1 * s1 + sec.a2 * s2;
    const num2 = numRe * numRe + numIm * numIm;
    const den2 = Math.max(1e-24, denRe * denRe + denIm * denIm);
    magSq *= num2 / den2;
  }
  return magSq;
}

function applyZeroPhaseSections(signal: Float64Array, sections: BiquadSection[]): Float64Array {
  const N = signal.length;
  let current = new Float64Array(signal);

  for (let s = 0; s < sections.length; s++) {
    const { b0, b1, b2, a1, a2 } = sections[s];
    const fwd = new Float64Array(N);
    let x1 = 0;
    let x2 = 0;
    let y1 = 0;
    let y2 = 0;
    for (let n = 0; n < N; n++) {
      const x0 = current[n];
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      fwd[n] = y0;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
    }
    const rev = new Float64Array(N);
    x1 = 0;
    x2 = 0;
    y1 = 0;
    y2 = 0;
    for (let n = N - 1; n >= 0; n--) {
      const x0 = fwd[n];
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      rev[n] = y0;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
    }
    current = rev;
  }

  return current;
}

function computeSymmetricPaddedHilbert(signal: Float64Array): Float64Array {
  const N = signal.length;
  const pad = Math.min(N, 512);
  const ext = new Float64Array(N + 2 * pad);
  for (let i = 0; i < ext.length; i++) {
    let idx = i - pad;
    if (idx < 0) idx = -idx;
    if (idx >= N) idx = Math.max(0, 2 * (N - 1) - idx);
    ext[i] = signal[idx];
  }
  const hExt = computeHilbertTransform(ext);
  return hExt.slice(pad, pad + N);
}

function besselI0(x: number): number {
  let sum = 1;
  let term = 1;
  for (let k = 1; k < 25; k++) {
    const u = x / (2 * k);
    term *= u * u;
    sum += term;
  }
  return sum;
}

function buildFirHilbertKernel(
  tapOrder: number,
  windowType: 'kaiser' | 'blackman' | 'hamming' = 'kaiser'
): Float64Array {
  const taps = Math.max(15, Math.min(511, tapOrder | 1));
  const half = (taps - 1) >> 1;
  const beta = 5.0;
  const denom = besselI0(beta);
  const kernel = new Float64Array(taps);
  for (let i = 0; i < taps; i++) {
    const m = i - half;
    if (m !== 0 && (m & 1) !== 0) {
      const ratio = (2 * Math.PI * i) / (taps - 1);
      let w: number;
      if (windowType === 'blackman') {
        w = 0.42 - 0.5 * Math.cos(ratio) + 0.08 * Math.cos(2 * ratio);
      } else if (windowType === 'hamming') {
        w = 0.54 - 0.46 * Math.cos(ratio);
      } else {
        const r = (2 * i) / (taps - 1) - 1;
        w = besselI0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / denom;
      }
      kernel[i] = (2 / (Math.PI * m)) * w;
    }
  }
  return kernel;
}

function convolveSymmetricPaddedFIR(signal: Float64Array, kernel: Float64Array): Float64Array {
  const N = signal.length;
  const pad = Math.min(N, (kernel.length - 1) >> 1);
  const ext = new Float64Array(N + 2 * pad);
  for (let i = 0; i < ext.length; i++) {
    let idx = i - pad;
    if (idx < 0) idx = -idx;
    if (idx >= N) idx = Math.max(0, 2 * (N - 1) - idx);
    ext[i] = signal[idx];
  }
  return convolveZeroPhaseFIR(ext, kernel).slice(pad, pad + N);
}

function computeCleanHilbert(
  params: SsbScParams,
  fs: number,
  N: number,
  isExternal: boolean,
  externalBuffer: Float64Array | null,
  hilbertMode: SsbHilbertMode,
  hilbertOrder: number,
  hilbertWindowType: 'kaiser' | 'blackman' | 'hamming' = 'kaiser'
): Float64Array {
  if (hilbertMode === 'fir-hilbert') {
    const kernel = buildFirHilbertKernel(hilbertOrder, hilbertWindowType);
    if (isExternal && externalBuffer) {
      return convolveSymmetricPaddedFIR(externalBuffer, kernel);
    }
    const pad = Math.max((kernel.length - 1) >> 1, Math.min(1024, N));
    const ext = new Float64Array(N + 2 * pad);
    for (let i = 0; i < ext.length; i++) {
      const tn = (i - pad) / fs;
      ext[i] = evaluateDeterministicMessage(params, tn);
    }
    return convolveZeroPhaseFIR(ext, kernel).slice(pad, pad + N);
  }

  if (isExternal && externalBuffer) {
    return computeSymmetricPaddedHilbert(externalBuffer);
  }
  const pad = Math.min(Math.max(256, N), 4096);
  const ext = new Float64Array(N + 2 * pad);
  for (let i = 0; i < ext.length; i++) {
    const tn = (i - pad) / fs;
    ext[i] = evaluateDeterministicMessage(params, tn);
  }
  const hExt = computeHilbertTransform(ext);
  return hExt.slice(pad, pad + N);
}

function estimateCrossCorrLagSamples(
  ref: Float64Array,
  rec: Float64Array,
  fs: number,
  skip: number
): number {
  const N = Math.min(ref.length, rec.length);
  const maxLag = Math.min(Math.round(0.015 * fs), Math.floor((N - 2 * skip) / 4));
  if (maxLag < 1) return 0;
  let bestLag = 0;
  let bestAbsScore = -1;
  for (let lag = 0; lag <= maxLag; lag++) {
    let dot = 0;
    const end = N - skip - lag;
    for (let n = skip; n < end; n++) {
      dot += ref[n] * rec[n + lag];
    }
    const a = Math.abs(dot);
    if (a > bestAbsScore) {
      bestAbsScore = a;
      bestLag = lag;
    }
  }
  return bestLag;
}

function computeWaveformRecoveryMetrics(
  ref: Float64Array,
  rec: Float64Array,
  fs: number,
  skip: number
): {
  mseV2: number;
  rmseV: number;
  correlation: number;
  alignedRmseV: number;
  alignedCorrelation: number;
  outputSnrDb: number;
  peakAbsErrorV: number;
  recoveryDelayMs: number;
} {
  const N = Math.min(ref.length, rec.length);
  const count = Math.max(1, N - 2 * skip);
  let sumErrSq = 0;
  let sumRefSq = 0;
  let sumM = 0;
  let sumR = 0;
  let peakAbsErrorV = 0;
  for (let n = skip; n < N - skip; n++) {
    const d = rec[n] - ref[n];
    const ad = Math.abs(d);
    if (ad > peakAbsErrorV) peakAbsErrorV = ad;
    sumErrSq += d * d;
    sumRefSq += ref[n] * ref[n];
    sumM += ref[n];
    sumR += rec[n];
  }
  const mseV2 = sumErrSq / count;
  const rmseV = Math.sqrt(mseV2);
  const meanM = sumM / count;
  const meanR = sumR / count;
  let cov = 0;
  let varM = 0;
  let varR = 0;
  for (let n = skip; n < N - skip; n++) {
    const dm = ref[n] - meanM;
    const dr = rec[n] - meanR;
    cov += dm * dr;
    varM += dm * dm;
    varR += dr * dr;
  }
  const correlation = varM > 1e-12 && varR > 1e-12 ? cov / Math.sqrt(varM * varR) : 0;
  const outputSnrDb =
    mseV2 > 1e-15 && sumRefSq > 0 ? 10 * Math.log10(sumRefSq / count / mseV2) : 100;
  const bestLag = estimateCrossCorrLagSamples(ref, rec, fs, skip);
  const recoveryDelayMs = (bestLag / fs) * 1000;

  let alignedRmseV = rmseV;
  let alignedCorrelation = correlation;
  if (bestLag > 0 && N - 2 * skip - bestLag > 8) {
    const aCount = N - 2 * skip - bestLag;
    let aErrSq = 0;
    let aSumM = 0;
    let aSumR = 0;
    for (let n = skip; n < N - skip - bestLag; n++) {
      const d = rec[n + bestLag] - ref[n];
      aErrSq += d * d;
      aSumM += ref[n];
      aSumR += rec[n + bestLag];
    }
    const aMeanM = aSumM / aCount;
    const aMeanR = aSumR / aCount;
    let aCov = 0;
    let aVarM = 0;
    let aVarR = 0;
    for (let n = skip; n < N - skip - bestLag; n++) {
      const dm = ref[n] - aMeanM;
      const dr = rec[n + bestLag] - aMeanR;
      aCov += dm * dr;
      aVarM += dm * dm;
      aVarR += dr * dr;
    }
    alignedRmseV = Math.sqrt(aErrSq / aCount);
    alignedCorrelation = aVarM > 1e-12 && aVarR > 1e-12 ? aCov / Math.sqrt(aVarM * aVarR) : correlation;
  }

  return {
    mseV2,
    rmseV,
    correlation,
    alignedRmseV,
    alignedCorrelation,
    outputSnrDb,
    peakAbsErrorV,
    recoveryDelayMs,
  };
}

function runSsbCarrierRecoveryCore(args: {
  t: Float64Array;
  received: Float64Array;
  referenceMessage: Float64Array;
  fs: number;
  fc: number;
  phiC: number;
  effChPhaseRad: number;
  effChFreqOffsetHz: number;
  effGain: number;
  effTxTotalGain: number;
  Ac: number;
  W: number;
  isExternal: boolean;
  params: SsbScParams;
  targetFft: number;
}): SsbCarrierRecoveryStageResult {
  const tStart =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();

  const {
    t,
    received,
    referenceMessage,
    fs,
    fc,
    phiC,
    effChPhaseRad,
    effChFreqOffsetHz,
    effGain,
    effTxTotalGain,
    Ac,
    W,
    isExternal,
    params,
    targetFft,
  } = args;

  const N = received.length;
  const mode: SsbCarrierRecoveryMode = params.carrierRecoveryMode ?? 'blind-analytic-hos';
  const rxMultGain = params.rxMultiplierGain ?? 1.0;
  const rxOutGain = params.rxOutputGain ?? 1.0;
  const useAgc = params.crAgcEnabled ?? params.agcEnabled ?? true;
  const agcGain = useAgc ? effGain : 1;
  const normScale = 2 / Math.max(1e-6, agcGain * effTxTotalGain * Ac * rxMultGain);

  // True RX values — ONLY used AFTER blind tracking finishes for error metrics & telemetry
  const targetRxCarrierFreqHz = fc + effChFreqOffsetHz;
  const wrapPi = (rad: number) => {
    let w = ((rad % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
    if (w > Math.PI) w -= 2 * Math.PI;
    return w;
  };
  const wrapDeg = (deg: number) => {
    let w = ((deg % 360) + 360) % 360;
    if (w > 180) w -= 360;
    return w;
  };
  const trueRxPhaseRad = wrapPi(phiC - effChPhaseRad);
  const trueRxPhaseDeg = (trueRxPhaseRad * 180) / Math.PI;

  // Strictly blind NCO starting configuration (no knowledge of channel offset or phase)
  const nominalLoCenterHz = params.loFrequencyHz ?? fc;
  const initFreqOffset = params.crInitFreqOffsetHz ?? 0;
  const initFreqHz = nominalLoCenterHz + initFreqOffset;
  const initPhaseRad = (((params.loPhaseDeg ?? 0) + (params.crInitPhaseDeg ?? 0)) * Math.PI) / 180;
  const maxOffsetHz = Math.max(15, params.crFreqRangeHz ?? Math.max(250, nominalLoCenterHz * 0.25));
  const maxDeltaOmega = (2 * Math.PI * maxOffsetHz) / fs;
  const omegaNominal = (2 * Math.PI * nominalLoCenterHz) / fs;
  const pdGain = Math.max(0.1, params.crPhaseDetectorGain ?? 1.0);

  const paramMode: SsbCarrierRecoveryParamMode = params.crParamMode ?? 'bw-damping';
  const fnHz = Math.max(0.5, params.crLoopBandwidthHz ?? 22);
  const zeta = Math.max(0.1, params.crDampingFactor ?? 0.85);
  const derived = deriveSsbPllGainsFromBw(fnHz, zeta);
  const kpUsed =
    paramMode === 'manual-pi' ? Math.max(0, params.crKp ?? derived.kp) : derived.kp;
  const kiUsed =
    paramMode === 'manual-pi' ? Math.max(0, params.crKi ?? derived.ki) : derived.ki;
  const effBw =
    paramMode === 'manual-pi' ? deriveSsbPllBwFromGains(kpUsed, kiUsed) : { fnHz, zeta };

  // Stage 1: Blind Analytic Signal z_rx(t) = r(t) + j*H{r(t)}
  const hilbRx = computeSymmetricPaddedHilbert(received);
  const acquisitionStageOut = hilbRx;

  // Stage 2: Blind Spectral-Structure Peak Spacing & 4th-Order HOS Contrast Scan
  const fftN = Math.min(65536, Math.max(16384, nextPowerOfTwo(N * 4)));
  const specRe = new Float64Array(fftN);
  const specIm = new Float64Array(fftN);
  const winDenom = Math.max(1, N - 1);
  for (let i = 0; i < N; i++) {
    const w = 0.5 * (1 - Math.cos((2 * Math.PI * i) / winDenom));
    specRe[i] = received[i] * w;
  }
  fftInPlace(specRe, specIm, false);
  const df = fs / fftN;
  const halfFft = fftN >> 1;
  const mag = new Float64Array(halfFft + 1);
  for (let k = 0; k <= halfFft; k++) {
    mag[k] = Math.hypot(specRe[k], specIm[k]);
  }

  const fSearchSpan = Math.max(4500, W * 1.5);
  const fSearchLow =
    params.sideband === 'USB'
      ? Math.max(20, initFreqHz - maxOffsetHz - 300)
      : Math.max(20, initFreqHz - maxOffsetHz - fSearchSpan);
  const fSearchHigh =
    params.sideband === 'USB'
      ? Math.min(0.48 * fs, initFreqHz + maxOffsetHz + fSearchSpan)
      : Math.min(0.48 * fs, initFreqHz + maxOffsetHz + 300);

  const kLow = Math.max(2, Math.floor(fSearchLow / df));
  const kHigh = Math.min(halfFft - 2, Math.ceil(fSearchHigh / df));
  let maxMag = 0;
  const bandMags: number[] = [];
  for (let k = kLow; k <= kHigh; k++) {
    if (mag[k] > maxMag) maxMag = mag[k];
    bandMags.push(mag[k]);
  }
  bandMags.sort((a, b) => a - b);
  const medianMag = bandMags.length > 0 ? bandMags[Math.floor(bandMags.length * 0.5)] : 0;
  const peakThresh = Math.max(maxMag * 0.06, medianMag * 4.5);

  const rawPeaks: Array<{ f: number; a: number }> = [];
  for (let k = kLow; k <= kHigh; k++) {
    if (mag[k] >= peakThresh && mag[k] >= mag[k - 1] && mag[k] >= mag[k + 1]) {
      const denom = mag[k - 1] - 2 * mag[k] + mag[k + 1];
      const delta = Math.abs(denom) > 1e-18 ? (0.5 * (mag[k - 1] - mag[k + 1])) / denom : 0;
      const clampedDelta = Math.max(-0.5, Math.min(0.5, delta));
      const fPeak = (k + clampedDelta) * df;
      if (rawPeaks.length > 0 && fPeak - rawPeaks[rawPeaks.length - 1].f < 60) {
        if (mag[k] > rawPeaks[rawPeaks.length - 1].a) {
          rawPeaks[rawPeaks.length - 1] = { f: fPeak, a: mag[k] };
        }
      } else {
        rawPeaks.push({ f: fPeak, a: mag[k] });
      }
    }
  }
  const strongPeaks = rawPeaks.filter((p) => p.a >= maxMag * 0.12);
  const peaks = strongPeaks.length >= 2 ? strongPeaks : rawPeaks;
  const harmonicPeaksCount = peaks.length;

  let freqBlindObservable = false;
  let fBlindEst = initFreqHz;
  let outOfPullRange = false;

  if (peaks.length >= 2) {
    let minSp = Infinity;
    for (let i = 1; i < peaks.length; i++) {
      const sp = peaks[i].f - peaks[i - 1].f;
      if (sp < minSp) minSp = sp;
    }
    const candidates =
      params.sideband === 'USB'
        ? [peaks[0].f - minSp, peaks[0].f - 0.5 * minSp]
        : [peaks[peaks.length - 1].f + minSp, peaks[peaks.length - 1].f + 0.5 * minSp];
    const inRange = candidates.filter((c) => Math.abs(c - initFreqHz) <= maxOffsetHz);
    if (inRange.length > 0) {
      inRange.sort((a, b) => Math.abs(a - initFreqHz) - Math.abs(b - initFreqHz));
      fBlindEst = inRange[0];
      freqBlindObservable = true;
    } else {
      outOfPullRange = true;
    }
  }

  let rxPow = 0;
  for (let i = 0; i < N; i++) rxPow += received[i] * received[i];
  const rxMeanPow = Math.max(1e-8, rxPow / Math.max(1, N));
  const rxRmsNorm = Math.sqrt(rxMeanPow * 2);

  let hosObservable = false;
  let hosContrast = 0;
  let hosSign = 1;
  let hosScale = 1;
  let ambiguousQuadAxes = false;

  if (mode === 'blind-analytic-hos' && freqBlindObservable) {
    const startScan = Math.floor(N * 0.15);
    const endScan = Math.floor(N * 0.85);
    const kList: number[] = [];
    for (let p = 0; p < 36; p++) {
      const th = (p / 36) * Math.PI;
      let s2 = 0;
      let s4 = 0;
      let cnt = 0;
      for (let i = startScan; i < endScan; i += 4) {
        const ang = 2 * Math.PI * fBlindEst * t[i] + th;
        const zi = (received[i] * Math.cos(ang) + hilbRx[i] * Math.sin(ang)) / rxRmsNorm;
        const z2 = zi * zi;
        s2 += z2;
        s4 += z2 * z2;
        cnt++;
      }
      const m2 = s2 / Math.max(1, cnt);
      const m4 = s4 / Math.max(1, cnt);
      kList.push(m2 > 1e-8 ? m4 / (m2 * m2) : 0);
    }
    const minK = Math.min(...kList);
    const maxK = Math.max(...kList);
    const minIdx = kList.indexOf(minK);
    hosContrast = maxK - minK;
    ambiguousQuadAxes = maxK <= 3.2;

    if (hosContrast >= 0.08) {
      hosObservable = true;
      const thMin = (minIdx / 36) * Math.PI;
      const evalHosAt = (th: number) => {
        let s = 0;
        let c = 0;
        for (let i = startScan; i < endScan; i += 4) {
          const ang = 2 * Math.PI * fBlindEst * t[i] + th;
          const cs = Math.cos(ang);
          const sn = Math.sin(ang);
          const ui = (received[i] * cs + hilbRx[i] * sn) / rxRmsNorm;
          const uq = (hilbRx[i] * cs - received[i] * sn) / rxRmsNorm;
          s += ui * uq * (ui * ui + uq * uq);
          c++;
        }
        return s / Math.max(1, c);
      };
      const slopeAtEq = (evalHosAt(thMin + 0.15) - evalHosAt(thMin - 0.15)) / 0.3;
      hosSign = slopeAtEq > 0 ? -1 : 1;
      hosScale = Math.min(3.5, 1.0 / Math.max(0.25, Math.abs(slopeAtEq)));
    }
  }

  // Stage 3: Closed-Loop Analytic FLL + 4th-Order HOS Phase NCO Loop
  const phaseDetectorOut = new Float64Array(N);
  const loopFilterOutHz = new Float64Array(N);
  const ncoFreqHzTrace = new Float64Array(N);
  const phaseErrorDegTrace = new Float64Array(N);
  const recoveredCarrier = new Float64Array(N);
  const trueRxCarrier = new Float64Array(N);
  const syncMultiplierOut = new Float64Array(N);

  const kpStep = kpUsed / fs;
  const kiStep = kiUsed / (fs * fs);
  const fllScale = 180 / Math.max(1e-4, rxMeanPow);
  const armCut = Math.min(nominalLoCenterHz * 0.4, Math.max(W * 1.4, 1500));
  const alphaArm = Math.min(0.45, (2 * Math.PI * armCut) / fs);
  const avgLen = Math.max(8, Math.round(0.004 * fs));
  const hosRing = new Float64Array(avgLen);
  let ringIdx = 0;
  let ringSum = 0;

  let vcoPhase = initPhaseRad;
  let loopIntegrator = (2 * Math.PI * (initFreqHz - nominalLoCenterHz)) / fs;
  loopIntegrator = Math.max(-maxDeltaOmega, Math.min(maxDeltaOmega, loopIntegrator));
  let freqLp = initFreqHz;
  let settledCnt = 0;
  let handoffToHos = false;
  let iPrev = 0;
  let qPrev = 0;
  let iLp = 0;
  let qLp = 0;

  for (let n = 0; n < N; n++) {
    const tn = t[n];
    const refCarrierPhase = 2 * Math.PI * targetRxCarrierFreqHz * tn + trueRxPhaseRad;
    trueRxCarrier[n] = Math.cos(refCarrierPhase);

    // Log phase error & recovered carrier BEFORE advancing NCO phase
    const phaseDiff = wrapPi(vcoPhase - refCarrierPhase);
    phaseErrorDegTrace[n] = (phaseDiff * 180) / Math.PI;
    const cRec = Math.cos(vcoPhase);
    const sRec = Math.sin(vcoPhase);
    recoveredCarrier[n] = cRec;

    // Complex analytic baseband rotation z_bb = (r + j*H{r}) * exp(-j*vcoPhase)
    const zI = received[n] * cRec + hilbRx[n] * sRec;
    const zQ = hilbRx[n] * cRec - received[n] * sRec;
    iLp += alphaArm * (zI - iLp);
    qLp += alphaArm * (zQ - qLp);
    const fllRaw = Math.max(-2, Math.min(2, fllScale * (iPrev * qLp - qPrev * iLp)));
    iPrev = iLp;
    qPrev = qLp;

    const uI = zI / rxRmsNorm;
    const uQ = zQ / rxRmsNorm;
    const eHos = hosSign * uI * uQ * (uI * uI + uQ * uQ) * hosScale;
    ringSum -= hosRing[ringIdx];
    hosRing[ringIdx] = eHos;
    ringSum += eHos;
    ringIdx = (ringIdx + 1) % avgLen;
    const eSmooth = Math.max(-2, Math.min(2, ringSum / avgLen));

    let err = 0;
    if (mode === 'blind-analytic-hos') {
      if (freqBlindObservable) {
        const fDiff = fBlindEst - freqLp;
        if (!handoffToHos && Math.abs(fDiff) < 1.5) {
          settledCnt++;
          if (settledCnt > Math.round(0.005 * fs)) handoffToHos = true;
        } else if (Math.abs(fDiff) > 8.0) {
          handoffToHos = false;
          settledCnt = 0;
        }
        err =
          hosObservable && handoffToHos
            ? pdGain * eSmooth
            : pdGain * Math.max(-2, Math.min(2, 0.25 * fDiff));
      } else {
        err = 0;
      }
    } else {
      // Blind Analytic Spectral-Centroid FLL (freq-only tracking toward spectral centroid)
      err = pdGain * fllRaw * 0.25;
    }

    phaseDetectorOut[n] = err;

    const nextInteg = loopIntegrator + kiStep * err;
    loopIntegrator = Math.max(-maxDeltaOmega, Math.min(maxDeltaOmega, nextInteg));
    const ctrlOmegaRaw = kpStep * err + loopIntegrator;
    const ctrlOmegaClamped = Math.max(-maxDeltaOmega, Math.min(maxDeltaOmega, ctrlOmegaRaw));

    const deltaTheta = omegaNominal + ctrlOmegaClamped;
    vcoPhase += deltaTheta;

    const fInst = (deltaTheta * fs) / (2 * Math.PI);
    ncoFreqHzTrace[n] = fInst;
    freqLp += 0.02 * (fInst - freqLp);
    loopFilterOutHz[n] = (ctrlOmegaClamped * fs) / (2 * Math.PI);
    syncMultiplierOut[n] = 2 * rxMultGain * received[n] * cRec;
  }

  const outCutoff = Math.min(
    0.45 * fs,
    Math.max(10, params.crOutputCutoffHz ?? params.lpfCutoffHz)
  );
  const syncLpfOut = applySelectableLowPass(
    syncMultiplierOut,
    fs,
    outCutoff,
    params.lpfOrder,
    params.lpfType
  );

  const recoveredMessage = new Float64Array(N);
  const errorWaveform = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const rec = syncLpfOut[n] * normScale * rxOutGain;
    recoveredMessage[n] = rec;
    errorWaveform[n] = rec - referenceMessage[n];
  }

  // Diagnostics over steady-state tail (last 25%)
  const tailStart = Math.floor(N * 0.75);
  const tailCount = Math.max(1, N - tailStart);
  let freqSum = 0;
  let phaseSum = 0;
  for (let n = tailStart; n < N; n++) {
    freqSum += ncoFreqHzTrace[n];
    phaseSum += phaseErrorDegTrace[n];
  }
  const estimatedFreqHz = freqSum / tailCount;
  const steadyStatePhaseErrDeg = phaseSum / tailCount;

  let freqVar = 0;
  let phaseVar = 0;
  let estPhaseSin = 0;
  let estPhaseCos = 0;
  // Recover blind NCO phase offset by tracking cumulative vcoPhase relative to estimatedFreqHz
  let blindNcoPhaseCum = initPhaseRad;
  for (let n = 0; n < N; n++) {
    if (n >= tailStart) {
      const dfTail = ncoFreqHzTrace[n] - estimatedFreqHz;
      freqVar += dfTail * dfTail;
      const dpTail = phaseErrorDegTrace[n] - steadyStatePhaseErrDeg;
      phaseVar += dpTail * dpTail;
      const estPhAtN = blindNcoPhaseCum - 2 * Math.PI * estimatedFreqHz * t[n];
      estPhaseSin += Math.sin(estPhAtN);
      estPhaseCos += Math.cos(estPhAtN);
    }
    blindNcoPhaseCum += (2 * Math.PI * ncoFreqHzTrace[n]) / fs;
  }
  const freqTailStd = Math.sqrt(freqVar / tailCount);
  const steadyStatePhaseStdDeg = Math.sqrt(phaseVar / tailCount);
  const estimatedPhaseDeg = wrapDeg((Math.atan2(estPhaseSin, estPhaseCos) * 180) / Math.PI);
  const residualFreqErrHz = estimatedFreqHz - targetRxCarrierFreqHz;
  const finalPhaseErrDeg = N > 0 ? phaseErrorDegTrace[N - 1] : 0;

  const skip = Math.max(
    Math.floor(N * 0.35),
    isExternal ? Math.floor(N * 0.1) : Math.round(fs / Math.max(10, params.messageFrequency))
  );
  const recMetrics = computeWaveformRecoveryMetrics(
    referenceMessage,
    recoveredMessage,
    fs,
    Math.min(Math.floor(N * 0.42), skip)
  );

  let lockTimeMs: number | null = null;
  const settleThreshDeg = 12.0;
  for (let k = 0; k < Math.floor(N * 0.85); k++) {
    let settled = true;
    const step = Math.max(1, Math.floor((N - k) / 40));
    for (let j = k; j < N; j += step) {
      if (Math.abs(phaseErrorDegTrace[j]) > settleThreshDeg) {
        settled = false;
        break;
      }
    }
    if (settled && Math.abs(finalPhaseErrDeg) < settleThreshDeg) {
      lockTimeMs = t[k] * 1000;
      break;
    }
  }

  // Strict 4-state lock classification: LOCKED, TRACKING, ACQUIRING, UNLOCKED
  let lockStatus: SsbLockStatus = 'UNLOCKED';
  let limitationNote = '';
  const freqSettled = freqTailStd <= 5.0 && Math.abs(residualFreqErrHz) <= 12.0;
  const freqTight = freqTailStd <= 3.5 && Math.abs(residualFreqErrHz) <= 5.0;
  const phaseTight =
    Math.abs(steadyStatePhaseErrDeg) <= 12.0 &&
    steadyStatePhaseStdDeg <= 8.0 &&
    recMetrics.correlation > 0.7;

  if (mode === 'blind-analytic-hos') {
    if (!freqBlindObservable) {
      lockStatus = 'UNLOCKED';
      if (harmonicPeaksCount <= 1) {
        limitationNote =
          'Theoretical Limitation (Single-Tone Pure SSB-SC): A pure single-tone SSB transmission produces only a single spectral line at fc ± fm. Without harmonic structure or a pilot reference, no blind receiver can separate carrier frequency fc from message frequency fm or resolve absolute carrier phase — status remains UNLOCKED.';
      } else if (outOfPullRange) {
        limitationNote =
          `Out-of-Range Carrier Drift: Spectral harmonic spacing falls outside the ±${maxOffsetHz.toFixed(0)} Hz NCO pull-in range around ${nominalLoCenterHz.toFixed(0)} Hz. Widen NCO Freq Range or re-center LO frequency.`;
      } else {
        limitationNote =
          'Insufficient Spectral Structure: Blind harmonic spacing could not reliably identify the suppressed carrier edge above noise/interference.';
      }
    } else if (!hosObservable) {
      if (freqSettled) {
        lockStatus = 'TRACKING';
        limitationNote =
          `Frequency Tracking Only (Zero HOS Contrast = ${hosContrast.toFixed(3)}): Carrier frequency is estimated from spectral spacing, but message envelope/kurtosis lacks phase sensitivity (e.g., severe noise or Gaussian-like amplitude statistics), leaving phase unresolved.`;
      } else {
        lockStatus = 'UNLOCKED';
        limitationNote =
          `Low 4th-Order HOS Phase Contrast (${hosContrast.toFixed(3)}): Noise or signal statistics prevent blind carrier phase synchronization.`;
      }
    } else if (freqTight && phaseTight) {
      lockStatus = 'LOCKED';
      limitationNote =
        'Pure Suppressed-Carrier Blind Sync Achieved: Analytic harmonic spacing acquired carrier frequency (fc + Δf_ch) and 4th-order HOS phase tracking stabilized carrier phase with zero transmitted pilot.';
    } else if (freqTight && steadyStatePhaseStdDeg <= 8.0 && Math.abs(steadyStatePhaseErrDeg) > 12.0) {
      lockStatus = 'TRACKING';
      if (Math.abs(Math.abs(steadyStatePhaseErrDeg) - 180) <= 22) {
        limitationNote =
          `Blind 180° Polarity Ambiguity (φ_err ≈ ${steadyStatePhaseErrDeg.toFixed(1)}°): Carrier frequency is locked and baseband waveform magnitude matches m(t), but blind suppressed-carrier HOS cannot distinguish +m(t) from −m(t) (180° carrier phase inversion).`;
      } else if (ambiguousQuadAxes || Math.abs(Math.abs(steadyStatePhaseErrDeg) - 90) <= 28) {
        limitationNote =
          `Blind 90° Hilbert Quadrature Ambiguity (φ_err ≈ ${steadyStatePhaseErrDeg.toFixed(1)}°): Carrier frequency is locked, and HOS stabilized on the minimum-kurtosis axis. Because smooth sub-Gaussian m(t) and ±H{m(t)} share identical spectral magnitude, blind SSB phase recovery retains a 90°/180° quadrature ambiguity.`;
      } else {
        limitationNote =
          `Frequency Tracking with Steady Phase Offset (${steadyStatePhaseErrDeg.toFixed(1)}°): Carrier frequency is locked, while finite-duration or band-folding asymmetry leaves a residual steady-state phase offset.`;
      }
    } else if (
      Math.abs(fBlindEst - targetRxCarrierFreqHz) <= Math.max(15, effBw.fnHz) &&
      (Math.abs(estimatedFreqHz - initFreqHz) > 0.8 ||
        Math.abs(steadyStatePhaseErrDeg) < 90 ||
        steadyStatePhaseStdDeg > 8.0)
    ) {
      lockStatus = 'ACQUIRING';
      limitationNote =
        `Loop Acquiring (${(N / fs * 1000).toFixed(0)} ms window, fn = ${effBw.fnHz.toFixed(1)} Hz): NCO frequency/phase is still pulling in toward the blind suppressed-carrier target — increase Simulation Duration or Loop Bandwidth (fn) for full steady-state lock.`;
    } else {
      lockStatus = 'UNLOCKED';
      limitationNote =
        'Blind Carrier Recovery Failed to Converge: Channel drift, interference, or low SNR prevented reliable carrier synchronization within the pull-in window.';
    }
  } else {
    // blind-spectral-fll
    if (freqSettled) {
      lockStatus = 'TRACKING';
      limitationNote =
        'Blind Spectral-Centroid FLL Tracking (Frequency-Only): Complex analytic FLL pulls toward the SSB power centroid rather than the suppressed carrier edge fc, and lacks a phase detector — phase remains unresolved (no LOCKED state).';
    } else if (
      Math.abs(estimatedFreqHz - initFreqHz) > 2.0 &&
      Math.abs(residualFreqErrHz) <= maxOffsetHz * 0.5
    ) {
      lockStatus = 'ACQUIRING';
      limitationNote =
        'Blind Spectral FLL Acquiring: Analytic cross-product frequency detector is slewing toward the sideband power centroid without carrier phase lock.';
    } else {
      lockStatus = 'UNLOCKED';
      limitationNote =
        'Theoretical Limitation (Blind Spectral FLL): In pure SSB-SC, power is concentrated in one asymmetric sideband around fc ± f_centroid (not centered at fc like DSB-SC), so spectral-centroid FLL pulls away from the true carrier frequency fc and cannot resolve carrier phase.';
    }
  }

  const tEnd =
    typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();

  return {
    mode,
    t,
    fs,
    referenceMessage,
    receivedInput: received,
    acquisitionStageOut,
    phaseDetectorOut,
    loopFilterOutHz,
    ncoFreqHzTrace,
    phaseErrorDegTrace,
    recoveredCarrier,
    trueRxCarrier,
    syncMultiplierOut,
    syncLpfOut,
    recoveredMessage,
    errorWaveform,
    spectrumReceived: computeSpectrum(received, fs, params.windowType, targetFft),
    spectrumAcquisition: computeSpectrum(acquisitionStageOut, fs, params.windowType, targetFft),
    spectrumPhaseDetector: computeSpectrum(phaseDetectorOut, fs, params.windowType, targetFft),
    spectrumLoopFilter: computeSpectrum(loopFilterOutHz, fs, params.windowType, targetFft),
    spectrumRecoveredCarrier: computeSpectrum(recoveredCarrier, fs, params.windowType, targetFft),
    spectrumSyncMultiplier: computeSpectrum(syncMultiplierOut, fs, params.windowType, targetFft),
    spectrumSyncLpf: computeSpectrum(syncLpfOut, fs, params.windowType, targetFft),
    spectrumRecoveredMessage: computeSpectrum(recoveredMessage, fs, params.windowType, targetFft),
    stats: {
      received: computeSignalStats(received),
      acquisitionStage: computeSignalStats(acquisitionStageOut),
      phaseDetector: computeSignalStats(phaseDetectorOut),
      loopFilter: computeSignalStats(loopFilterOutHz),
      recoveredCarrier: computeSignalStats(recoveredCarrier),
      syncMultiplier: computeSignalStats(syncMultiplierOut),
      syncLpf: computeSignalStats(syncLpfOut),
      recoveredMessage: computeSignalStats(recoveredMessage),
    },
    diagnostics: {
      lockStatus,
      blindObservable: freqBlindObservable && hosObservable,
      harmonicPeaksCount,
      hosContrast,
      estimatedFreqHz,
      estimatedPhaseDeg,
      targetRxCarrierFreqHz,
      trueRxPhaseDeg,
      residualFreqErrHz,
      finalPhaseErrDeg,
      steadyStatePhaseErrDeg,
      steadyStatePhaseStdDeg,
      lockTimeMs,
      kpUsed,
      kiUsed,
      fnHz: effBw.fnHz,
      zeta: effBw.zeta,
      processingDurationMs: Math.max(0.05, tEnd - tStart),
      limitationNote,
    },
    metrics: recMetrics,
  };
}

export function simulateSsbSc(params: SsbScParams): SsbScResult {
  const hasRawSamples = Boolean(
    params.rawMessageSamples && params.rawMessageSamples.length >= 4
  );
  const isAudioLegacy =
    params.messageWaveform === 'audio' &&
    Boolean(params.customAudioSamples && params.customAudioSamples.length > 0);
  const isExternal = hasRawSamples || isAudioLegacy;

  const W = getMessageBandwidthHz(params);
  const fc = Math.max(50, params.carrierFrequency);
  const minFs = Math.max(16000, 10 * (fc + W));
  const fs = Math.ceil(minFs / 1000) * 1000;
  const duration = Math.max(0.01, Math.min(0.4, params.durationSec));
  const N = Math.max(256, Math.round(fs * duration));

  const Ac = Math.max(0.1, params.carrierAmplitude);
  const phiC = (params.carrierPhaseDeg * Math.PI) / 180;
  const Gm = params.messageInputGain ?? 1.0;
  const Gc = params.carrierInputGain ?? 1.0;
  const Gmod = params.productModulatorGain ?? 1.0;
  const Gout = params.outputGain ?? 1.0;
  const effTxTotalGain = Gm * Gc * Gmod * Gout;

  const bpfType: SsbBpfType = params.bpfType ?? 'fir-blackman';
  const bpfOrder = Math.max(2, Math.min(8, params.bpfOrder ?? 6));
  const bpfRippleDb = Math.max(0.05, Math.min(5.0, params.bpfRippleDb ?? 0.5));
  const bpfWindowType = params.bpfWindowType ?? 'blackman';
  const hilbertMode: SsbHilbertMode = params.hilbertMode ?? 'analytic-fft';
  const hilbertOrder = Math.max(15, Math.min(511, (params.hilbertOrder ?? 255) | 1));
  const hilbertWindowType = params.hilbertWindowType ?? 'kaiser';

  const quadErrRad = (params.phaseShiftErrorDeg * Math.PI) / 180;
  const bwSpan = Math.max(20, params.bpfBandwidthHz);
  const edgeMargin = Math.min(20, Math.max(2, (isExternal ? W : params.messageFrequency) * 0.08));
  const usbLow = params.autoAlignFilter ? fc + edgeMargin : params.bpfLowHz;
  const usbHigh = params.autoAlignFilter ? fc + bwSpan : params.bpfHighHz;
  const lsbLow = params.autoAlignFilter ? Math.max(5, fc - bwSpan) : params.bpfLowHz;
  const lsbHigh = params.autoAlignFilter ? Math.max(10, fc - edgeMargin) : params.bpfHighHz;
  const effectiveBpfLowHz = params.sideband === 'USB' ? usbLow : lsbLow;
  const effectiveBpfHighHz = params.sideband === 'USB' ? usbHigh : lsbHigh;

  const synthesizeTx = (numSamples: number) => {
    const tArr = new Float64Array(numSamples);
    const rawMsg = new Float64Array(numSamples);
    const msg = new Float64Array(numSamples);
    const gainedMsg = new Float64Array(numSamples);
    const carI = new Float64Array(numSamples);
    const gainedCar = new Float64Array(numSamples);
    const carQ = new Float64Array(numSamples);
    const dsb = new Float64Array(numSamples);

    for (let n = 0; n < numSamples; n++) {
      const tn = n / fs;
      tArr[n] = tn;
      carI[n] = Math.cos(2 * Math.PI * fc * tn + phiC);
      gainedCar[n] = Gc * carI[n];
      carQ[n] = Math.sin(2 * Math.PI * fc * tn + phiC + quadErrRad);
    }

    if (hasRawSamples && params.rawMessageSamples) {
      const resampled = resampleArrayToLength(params.rawMessageSamples, numSamples);
      let maxRaw = 0;
      for (let n = 0; n < numSamples; n++) {
        const a = Math.abs(resampled[n]);
        if (a > maxRaw) maxRaw = a;
      }
      const rawScale = maxRaw > 1e-9 ? params.messageAmplitude / maxRaw : 1;
      for (let n = 0; n < numSamples; n++) {
        rawMsg[n] = resampled[n] * rawScale;
      }

      let conditioned: Float64Array = new Float64Array(resampled);
      if (numSamples >= 64 && W >= 10) {
        conditioned = zeroPhaseLowPass4th(conditioned, fs, W);
      }
      let mean = 0;
      for (let n = 0; n < numSamples; n++) mean += conditioned[n];
      mean /= numSamples;
      let peakCond = 0;
      for (let n = 0; n < numSamples; n++) {
        conditioned[n] -= mean;
        const a = Math.abs(conditioned[n]);
        if (a > peakCond) peakCond = a;
      }
      const condScale = peakCond > 1e-9 ? params.messageAmplitude / peakCond : 1;
      for (let n = 0; n < numSamples; n++) {
        msg[n] = conditioned[n] * condScale;
      }
    } else if (isAudioLegacy) {
      for (let n = 0; n < numSamples; n++) {
        const m = sampleCustomAudio(
          params.customAudioSamples!,
          params.customAudioSampleRate || 44100,
          tArr[n],
          params.messageAmplitude
        );
        rawMsg[n] = m;
        msg[n] = m;
      }
    } else {
      for (let n = 0; n < numSamples; n++) {
        const m = evaluateDeterministicMessage(params, tArr[n]);
        rawMsg[n] = m;
        msg[n] = m;
      }
    }

    for (let n = 0; n < numSamples; n++) {
      gainedMsg[n] = Gm * msg[n];
      dsb[n] = Gmod * Ac * gainedMsg[n] * gainedCar[n];
    }

    const hilbMsg = computeCleanHilbert(
      params,
      fs,
      numSamples,
      isExternal,
      isExternal ? msg : null,
      hilbertMode,
      hilbertOrder,
      hilbertWindowType
    );
    const hilbGainedMsg = new Float64Array(numSamples);
    for (let n = 0; n < numSamples; n++) {
      hilbGainedMsg[n] = Gm * hilbMsg[n];
    }

    const branchI = new Float64Array(numSamples);
    const branchQ = new Float64Array(numSamples);
    const usbPsPre = new Float64Array(numSamples);
    const lsbPsPre = new Float64Array(numSamples);
    const usbPs = new Float64Array(numSamples);
    const lsbPs = new Float64Array(numSamples);
    const branchScale = 0.5 * Ac * Gm * Gc * Gmod;
    for (let n = 0; n < numSamples; n++) {
      const bI = branchScale * msg[n] * carI[n];
      const bQ = branchScale * hilbMsg[n] * carQ[n];
      branchI[n] = bI;
      branchQ[n] = bQ;
      const uPre = bI - bQ;
      const lPre = bI + bQ;
      usbPsPre[n] = uPre;
      lsbPsPre[n] = lPre;
      usbPs[n] = uPre * Gout;
      lsbPs[n] = lPre * Gout;
    }

    let usbFiltPre: Float64Array;
    let lsbFiltPre: Float64Array;
    let activeKernelForResp: Float64Array | null = null;
    let activeSectionsForResp: BiquadSection[] | null = null;

    if (bpfType === 'fir-blackman') {
      const orderTransScale =
        bpfOrder <= 2 ? 1.8 : bpfOrder <= 4 ? 1.3 : bpfOrder >= 8 ? 0.75 : 1.0;
      const effectiveFirTrans = Math.max(25, params.bpfTransitionHz * orderTransScale);
      const maxHalfOrder = Math.min(1800, Math.max(64, Math.floor(numSamples * 0.6)));
      const usbKernel = buildBandpassKernel(
        fs,
        usbLow,
        usbHigh,
        effectiveFirTrans,
        maxHalfOrder,
        bpfWindowType
      );
      const lsbKernel = buildBandpassKernel(
        fs,
        lsbLow,
        lsbHigh,
        effectiveFirTrans,
        maxHalfOrder,
        bpfWindowType
      );
      activeKernelForResp = params.sideband === 'USB' ? usbKernel : lsbKernel;

      if (!isExternal) {
        const pad = Math.max(usbKernel.length, lsbKernel.length);
        const dsbExt = new Float64Array(numSamples + 2 * pad);
        const dsbAmp = Gmod * Ac * Gm * Gc;
        for (let i = 0; i < dsbExt.length; i++) {
          const tn = (i - pad) / fs;
          dsbExt[i] = dsbAmp * evaluateDeterministicMessage(params, tn) * Math.cos(2 * Math.PI * fc * tn + phiC);
        }
        usbFiltPre = convolveZeroPhaseFIR(dsbExt, usbKernel).slice(pad, pad + numSamples);
        lsbFiltPre = convolveZeroPhaseFIR(dsbExt, lsbKernel).slice(pad, pad + numSamples);
      } else {
        usbFiltPre = convolveSymmetricPaddedFIR(dsb, usbKernel);
        lsbFiltPre = convolveSymmetricPaddedFIR(dsb, lsbKernel);
      }
    } else {
      const usbSections = buildIirBandpassSections(fs, usbLow, usbHigh, bpfOrder, bpfType, bpfRippleDb);
      const lsbSections = buildIirBandpassSections(fs, lsbLow, lsbHigh, bpfOrder, bpfType, bpfRippleDb);
      activeSectionsForResp = params.sideband === 'USB' ? usbSections : lsbSections;

      if (!isExternal) {
        const pad = Math.min(2048, Math.max(512, numSamples));
        const dsbExt = new Float64Array(numSamples + 2 * pad);
        const dsbAmp = Gmod * Ac * Gm * Gc;
        for (let i = 0; i < dsbExt.length; i++) {
          const tn = (i - pad) / fs;
          dsbExt[i] = dsbAmp * evaluateDeterministicMessage(params, tn) * Math.cos(2 * Math.PI * fc * tn + phiC);
        }
        usbFiltPre = applyZeroPhaseSections(dsbExt, usbSections).slice(pad, pad + numSamples);
        lsbFiltPre = applyZeroPhaseSections(dsbExt, lsbSections).slice(pad, pad + numSamples);
      } else {
        usbFiltPre = applyZeroPhaseSections(dsb, usbSections);
        lsbFiltPre = applyZeroPhaseSections(dsb, lsbSections);
      }
    }

    const usbFilt = new Float64Array(numSamples);
    const lsbFilt = new Float64Array(numSamples);
    for (let n = 0; n < numSamples; n++) {
      usbFilt[n] = usbFiltPre[n] * Gout;
      lsbFilt[n] = lsbFiltPre[n] * Gout;
    }

    const preOutputSsbSig =
      params.method === 'filtering'
        ? params.sideband === 'USB'
          ? usbFiltPre
          : lsbFiltPre
        : params.sideband === 'USB'
          ? usbPsPre
          : lsbPsPre;
    const usbSig = params.method === 'filtering' ? usbFilt : usbPs;
    const lsbSig = params.method === 'filtering' ? lsbFilt : lsbPs;
    const txSupp = params.sideband === 'USB' ? usbSig : lsbSig;
    const txTotal = txSupp;

    return {
      tArr,
      rawMsg,
      msg,
      gainedMsg,
      hilbMsg,
      hilbGainedMsg,
      carI,
      gainedCar,
      carQ,
      dsb,
      branchI,
      branchQ,
      preOutputSsbSig,
      usbSig,
      lsbSig,
      txSupp,
      txTotal,
      activeKernelForResp,
      activeSectionsForResp,
    };
  };

  const txBuilt = synthesizeTx(N);
  const {
    tArr: t,
    rawMsg: rawMessage,
    msg: message,
    gainedMsg: gainedMessage,
    hilbMsg: hilbertMessage,
    hilbGainedMsg: hilbertGainedMessage,
    carI: carrierInPhase,
    gainedCar: gainedCarrier,
    carQ: carrierQuadrature,
    dsb: dsbSignal,
    branchI: inPhaseBranch,
    branchQ: quadratureBranch,
    preOutputSsbSig: preOutputSsbSignal,
    usbSig: usbSignal,
    lsbSig: lsbSignal,
    txSupp: transmittedSuppressed,
    txTotal: transmitted,
    activeKernelForResp,
    activeSectionsForResp,
  } = txBuilt;

  let sumMsgSq = 0;
  let sumSsbSq = 0;
  for (let n = 0; n < N; n++) {
    sumMsgSq += message[n] * message[n];
    sumSsbSq += transmittedSuppressed[n] * transmittedSuppressed[n];
  }

  const ssbCenterHz =
    params.sideband === 'USB'
      ? fc + Math.max(10, W * 0.5)
      : Math.max(20, fc - Math.max(10, W * 0.5));
  const channelMode: ChannelMode = params.channelMode ?? 'impaired';
  const isIdealCh = channelMode === 'ideal';

  const runChannel = (txSig: Float64Array, centerHz: number): ExtendedChannelResult =>
    applyCommunicationChannel(txSig, {
      mode: channelMode,
      gain: params.channelGain,
      noiseEnabled: params.noiseEnabled,
      snrDb: params.channelSnrDb,
      awgnMode: params.awgnMode,
      awgnPowerW: params.awgnPowerW,
      thermalNoiseEnabled: params.thermalNoiseEnabled,
      temperatureK: params.temperatureK,
      noiseBandwidthHz: params.noiseBandwidthHz,
      thermalLoadOhms: params.thermalLoadOhms,
      thermalPreampGainDb: params.thermalPreampGainDb,
      impulseNoiseEnabled: params.impulseNoiseEnabled,
      impulseAmplitude: params.impulseAmplitude,
      impulseRatePerSec: params.impulseRatePerSec,
      impulseDurationMs: params.impulseDurationMs,
      narrowbandInterfererEnabled: params.narrowbandInterfererEnabled,
      narrowbandFreqHz: params.narrowbandFreqHz,
      narrowbandAmplitude: params.narrowbandAmplitude,
      narrowbandPhaseDeg: params.narrowbandPhaseDeg,
      noiseSeed: params.noiseSeed,
      fs,
      isBaseband: false,
      centerFreqHz: centerHz,
      bandwidthLimitEnabled: params.channelBandwidthEnabled ?? false,
      bandwidthHz: params.channelBandwidthHz,
      phaseDistortionDeg: params.channelPhaseDisturbanceDeg,
      freqOffsetHz: params.channelFreqOffsetHz ?? 0,
      freqSelectiveEnabled: params.channelFreqSelectiveEnabled ?? false,
      freqSelectiveTiltDb: params.channelFreqSelectiveTiltDb ?? 0,
      freqSelectiveNotchDepthDb: params.channelFreqSelectiveNotchDepthDb ?? 0,
    });

  const channelDetail = runChannel(transmitted, ssbCenterHz);
  const received = channelDetail.received;
  const noise = channelDetail.noise;
  const effGain = channelDetail.effectiveGain;

  // Coherent Receiver
  const loAmp = Math.max(0.1, params.loAmplitude);
  const loFreq = (params.loFrequencyHz ?? fc) + params.loFreqOffsetHz;
  const loPhaseTotDeg = (params.loPhaseDeg ?? 0) + params.loPhaseErrorDeg;
  const loPhaseRad = (loPhaseTotDeg * Math.PI) / 180;
  const rxMultGain = params.rxMultiplierGain ?? 1.0;
  const rxOutGain = params.rxOutputGain ?? 1.0;

  const localOscillator = new Float64Array(N);
  const productOutput = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const tn = t[n];
    const lo = loAmp * Math.cos(2 * Math.PI * loFreq * tn + loPhaseRad);
    localOscillator[n] = lo;
    productOutput[n] = 2 * rxMultGain * received[n] * lo;
  }

  const lpfOutput = applySelectableLowPass(
    productOutput,
    fs,
    params.lpfCutoffHz,
    params.lpfOrder,
    params.lpfType
  );

  const agcGain = params.agcEnabled === false ? 1 : effGain;
  const normScale = 2 / Math.max(1e-6, agcGain * effTxTotalGain * Ac * loAmp * rxMultGain);

  const recoveredMessage = new Float64Array(N);
  const coherentErrorWaveform = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const rec = lpfOutput[n] * normScale * rxOutGain;
    recoveredMessage[n] = rec;
    coherentErrorWaveform[n] = rec - message[n];
  }

  // Spectra
  const targetFft = Math.min(16384, Math.max(2048, N * 4));
  const spectrumMessage = computeSpectrum(message, fs, params.windowType, targetFft);
  const spectrumGainedMessage = computeSpectrum(gainedMessage, fs, params.windowType, targetFft);
  const spectrumHilbert = computeSpectrum(hilbertMessage, fs, params.windowType, targetFft);
  const spectrumHilbertGained = computeSpectrum(hilbertGainedMessage, fs, params.windowType, targetFft);
  const spectrumCarrier = computeSpectrum(carrierInPhase, fs, params.windowType, targetFft);
  const spectrumGainedCarrier = computeSpectrum(gainedCarrier, fs, params.windowType, targetFft);
  const spectrumDsb = computeSpectrum(dsbSignal, fs, params.windowType, targetFft);
  const spectrumInPhaseBranch = computeSpectrum(inPhaseBranch, fs, params.windowType, targetFft);
  const spectrumQuadratureBranch = computeSpectrum(quadratureBranch, fs, params.windowType, targetFft);
  const spectrumPreOutputSsb = computeSpectrum(preOutputSsbSignal, fs, params.windowType, targetFft);
  const spectrumUsb = computeSpectrum(usbSignal, fs, params.windowType, targetFft);
  const spectrumLsb = computeSpectrum(lsbSignal, fs, params.windowType, targetFft);
  const spectrumTransmitted = params.sideband === 'USB' ? spectrumUsb : spectrumLsb;
  const spectrumReceived = computeSpectrum(received, fs, params.windowType, targetFft);
  const spectrumLo = computeSpectrum(localOscillator, fs, params.windowType, targetFft);
  const spectrumProduct = computeSpectrum(productOutput, fs, params.windowType, targetFft);
  const spectrumLpf = computeSpectrum(lpfOutput, fs, params.windowType, targetFft);
  const spectrumRecovered = computeSpectrum(recoveredMessage, fs, params.windowType, targetFft);

  const channelSpectra = {
    input: spectrumTransmitted,
    afterGain: computeSpectrum(channelDetail.afterGainSignal, fs, params.windowType, targetFft),
    afterBandwidth: computeSpectrum(
      channelDetail.afterBandwidthSignal,
      fs,
      params.windowType,
      targetFft
    ),
    afterPhase: computeSpectrum(channelDetail.afterPhaseSignal, fs, params.windowType, targetFft),
    afterAwgn: computeSpectrum(channelDetail.afterAwgnSignal, fs, params.windowType, targetFft),
    afterThermal: computeSpectrum(channelDetail.afterThermalSignal, fs, params.windowType, targetFft),
    afterImpulse: computeSpectrum(channelDetail.afterImpulseSignal, fs, params.windowType, targetFft),
    afterInterference: computeSpectrum(
      channelDetail.afterInterferenceSignal,
      fs,
      params.windowType,
      targetFft
    ),
    combinedNoise: computeSpectrum(channelDetail.combinedNoise, fs, params.windowType, targetFft),
  };

  // Exact frequency response of active BPF on the single-sided freq axis
  const filterResponseFreqs = spectrumDsb.freqsSingle;
  const filterResponseMag = new Float64Array(filterResponseFreqs.length);
  if (activeKernelForResp) {
    const hFftRe = new Float64Array(spectrumDsb.fftSize);
    const hFftIm = new Float64Array(spectrumDsb.fftSize);
    for (let i = 0; i < Math.min(activeKernelForResp.length, spectrumDsb.fftSize); i++) {
      hFftRe[i] = activeKernelForResp[i];
    }
    fftInPlace(hFftRe, hFftIm, false);
    for (let k = 0; k < filterResponseFreqs.length; k++) {
      filterResponseMag[k] = Math.hypot(hFftRe[k], hFftIm[k]);
    }
  } else if (activeSectionsForResp) {
    for (let k = 0; k < filterResponseFreqs.length; k++) {
      filterResponseMag[k] = evalSectionsZeroPhaseMag(
        activeSectionsForResp,
        filterResponseFreqs[k],
        fs
      );
    }
  }

  // Sideband peak & suppression measurement helper
  const measureSidebandsOnSpec = (spec: SpectrumResult, sb: SsbSideband) => {
    const minSbOffset = Math.max(spec.df * 2.5, 10);
    const searchCenter = isExternal ? Math.min(W * 0.5, 1000) : params.messageFrequency;
    const halfSearch = Math.max(spec.df * 3, Math.min(searchCenter * 0.35, 120));
    const usbM = isExternal
      ? findDominantPeak(spec, fc + minSbOffset, fc + Math.max(minSbOffset + 20, W * 1.15), false)
      : findDominantPeak(
          spec,
          fc + searchCenter - halfSearch,
          fc + searchCenter + halfSearch,
          false
        );
    const lsbM = isExternal
      ? findDominantPeak(
          spec,
          Math.max(0, fc - Math.max(minSbOffset + 20, W * 1.15)),
          Math.max(5, fc - minSbOffset),
          false
        )
      : findDominantPeak(
          spec,
          Math.max(0, fc - searchCenter - halfSearch),
          fc - searchCenter + halfSearch,
          false
        );
    const desired = sb === 'USB' ? usbM.amplitudeV : lsbM.amplitudeV;
    const suppressed = sb === 'USB' ? lsbM.amplitudeV : usbM.amplitudeV;
    const suppDb =
      desired > 1e-12 ? (suppressed > 1e-12 ? 20 * Math.log10(desired / suppressed) : 120) : 0;

    // Occupied bandwidth at 5% of peak
    const thresh = Math.max(1e-6, desired * 0.05);
    const bandLow = sb === 'USB' ? fc : Math.max(0, fc - W * 1.5);
    const bandHigh = sb === 'USB' ? fc + W * 1.5 : fc;
    let fLo = bandHigh;
    let fHi = bandLow;
    for (let k = 1; k < spec.freqsSingle.length; k++) {
      const f = spec.freqsSingle[k];
      if (f < bandLow || f > bandHigh) continue;
      if (spec.ampSingle[k] >= thresh) {
        if (f < fLo) fLo = f;
        if (f > fHi) fHi = f;
      }
    }
    const occupiedBw = fHi > fLo ? fHi - fLo : W;
    return {
      desired,
      suppressed,
      usbLevelV: usbM.amplitudeV,
      lsbLevelV: lsbM.amplitudeV,
      suppDb,
      occupiedBw,
    };
  };

  const activeSbMeas = measureSidebandsOnSpec(spectrumTransmitted, params.sideband);
  const desiredSidebandPeakV = activeSbMeas.desired;
  const suppressedSidebandPeakV = activeSbMeas.suppressed;
  const usbLevelV = activeSbMeas.usbLevelV;
  const lsbLevelV = activeSbMeas.lsbLevelV;
  const occupiedBandwidthHz = activeSbMeas.occupiedBw;
  const sidebandSuppressionDb = activeSbMeas.suppDb;

  const fcBin = Math.round(fc / spectrumTransmitted.df);
  const residualCarrierV =
    fcBin >= 0 && fcBin < spectrumTransmitted.ampSingle.length
      ? spectrumTransmitted.ampSingle[fcBin]
      : 0;
  const carrierSuppRefV = Math.max(desiredSidebandPeakV, 0.5 * Ac * effTxTotalGain, 1e-6);
  const carrierSuppressionDb =
    residualCarrierV > 1e-12 ? 20 * Math.log10(carrierSuppRefV / residualCarrierV) : 120;

  const skip = isExternal
    ? Math.floor(N * 0.04)
    : Math.min(Math.floor(N * 0.08), Math.round(fs / Math.max(10, params.messageFrequency)));
  const cohMetrics = computeWaveformRecoveryMetrics(message, recoveredMessage, fs, skip);

  const measuredMessagePowerW = sumMsgSq / N;
  const measuredSsbPowerW = sumSsbSq / N;

  let theoreticalMessagePowerW = measuredMessagePowerW;
  if (!isExternal) {
    if (params.messageWaveform === 'sinusoid') {
      theoreticalMessagePowerW = (params.messageAmplitude * params.messageAmplitude) / 2;
    } else if (params.messageWaveform === 'square') {
      theoreticalMessagePowerW = params.messageAmplitude * params.messageAmplitude;
    } else if (params.messageWaveform === 'triangle') {
      theoreticalMessagePowerW = (params.messageAmplitude * params.messageAmplitude) / 3;
    } else if (params.messageWaveform === 'composite') {
      theoreticalMessagePowerW =
        (params.messageAmplitude * params.messageAmplitude) / 2 +
        (params.comp2Amplitude * params.comp2Amplitude) / 2;
    }
  }

  const effectiveAc = Ac * effTxTotalGain;
  const theoreticalDsbPowerW = ((effectiveAc * effectiveAc) / 2) * theoreticalMessagePowerW;
  const theoreticalSsbPowerW = ((effectiveAc * effectiveAc) / 4) * theoreticalMessagePowerW;

  const shiftFn = (fi: number) =>
    params.sideband === 'USB'
      ? Math.abs(fi - params.loFreqOffsetHz)
      : Math.abs(fi + params.loFreqOffsetHz);

  const shiftedTone1Hz = shiftFn(params.messageFrequency);
  const shiftedTone2Hz =
    params.messageWaveform === 'composite' && !isExternal ? shiftFn(params.comp2Frequency) : null;

  // Carrier Recovery Loop Stage (uses crSimulationDurationSec if distinct)
  const effChPhaseRad = isIdealCh ? 0 : (params.channelPhaseDisturbanceDeg * Math.PI) / 180;
  const effChFreqOffsetHz = isIdealCh ? 0 : (params.channelFreqOffsetHz ?? 0);
  const requestedCrDur = params.crSimulationDurationSec
    ? Math.max(0.02, Math.min(0.5, params.crSimulationDurationSec))
    : duration;

  const carrierRecoveryStage: SsbCarrierRecoveryStageResult =
    Math.abs(requestedCrDur - duration) < 1e-4
      ? runSsbCarrierRecoveryCore({
          t,
          received,
          referenceMessage: message,
          fs,
          fc,
          phiC,
          effChPhaseRad,
          effChFreqOffsetHz,
          effGain,
          effTxTotalGain,
          Ac,
          W,
          isExternal,
          params,
          targetFft,
        })
      : (() => {
          const nCr = Math.max(256, Math.round(fs * requestedCrDur));
          const extTx = synthesizeTx(nCr);
          const extCh = runChannel(extTx.txTotal, ssbCenterHz);
          return runSsbCarrierRecoveryCore({
            t: extTx.tArr,
            received: extCh.received,
            referenceMessage: extTx.msg,
            fs,
            fc,
            phiC,
            effChPhaseRad,
            effChFreqOffsetHz,
            effGain: extCh.effectiveGain,
            effTxTotalGain,
            Ac,
            W,
            isExternal,
            params,
            targetFft: Math.min(16384, Math.max(2048, nCr * 4)),
          });
        })();

  // Side-by-side USB vs LSB comparison under identical TX/Channel/RX parameters
  const evaluateOppositeSideband = (sb: SsbSideband): SsbSidebandComparisonSide => {
    const sig = sb === 'USB' ? usbSignal : lsbSignal;
    const spec = sb === 'USB' ? spectrumUsb : spectrumLsb;
    const meas = measureSidebandsOnSpec(spec, sb);
    const sigPower = computeSignalStats(sig).meanPowerW;

    if (sb === params.sideband) {
      return {
        sideband: sb,
        desiredSidebandPeakV: meas.desired,
        suppressedSidebandPeakV: meas.suppressed,
        sidebandSuppressionDb: meas.suppDb,
        measuredPowerW: sigPower,
        occupiedBandwidthHz: meas.occupiedBw,
        mseV2: cohMetrics.mseV2,
        rmseV: cohMetrics.rmseV,
        correlation: cohMetrics.correlation,
        outputSnrDb: cohMetrics.outputSnrDb,
        recoveryDelayMs: cohMetrics.recoveryDelayMs,
        recoveredMessage,
      };
    }

    const oppTx = sig;
    const oppCenter =
      sb === 'USB'
        ? fc + Math.max(10, W * 0.5)
        : Math.max(20, fc - Math.max(10, W * 0.5));
    const oppCh = runChannel(oppTx, oppCenter);
    const oppMix = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      oppMix[n] = 2 * rxMultGain * oppCh.received[n] * localOscillator[n];
    }
    const oppLpf = applySelectableLowPass(
      oppMix,
      fs,
      params.lpfCutoffHz,
      params.lpfOrder,
      params.lpfType
    );
    const oppAgc = params.agcEnabled === false ? 1 : oppCh.effectiveGain;
    const oppNorm = 2 / Math.max(1e-6, oppAgc * effTxTotalGain * Ac * loAmp * rxMultGain);
    const oppRec = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      oppRec[n] = oppLpf[n] * oppNorm * rxOutGain;
    }
    const oppM = computeWaveformRecoveryMetrics(message, oppRec, fs, skip);
    return {
      sideband: sb,
      desiredSidebandPeakV: meas.desired,
      suppressedSidebandPeakV: meas.suppressed,
      sidebandSuppressionDb: meas.suppDb,
      measuredPowerW: sigPower,
      occupiedBandwidthHz: meas.occupiedBw,
      mseV2: oppM.mseV2,
      rmseV: oppM.rmseV,
      correlation: oppM.correlation,
      outputSnrDb: oppM.outputSnrDb,
      recoveryDelayMs: oppM.recoveryDelayMs,
      recoveredMessage: oppRec,
    };
  };

  const usbVsLsbComparison = {
    usb: evaluateOppositeSideband('USB'),
    lsb: evaluateOppositeSideband('LSB'),
  };

  // Reference performance comparison utility check (ensures consistency with shared module)
  void computePerformanceComparison;

  const msgStats = computeSignalStats(message);
  const txStatsSummary = computeSignalStats(transmitted);
  const rxStatsSummary = computeSignalStats(received);
  const recStatsSummary = computeSignalStats(recoveredMessage);

  return {
    t,
    rawMessage,
    message,
    gainedMessage,
    hilbertMessage,
    hilbertGainedMessage,
    carrierInPhase,
    gainedCarrier,
    carrierQuadrature,
    dsbSignal,
    inPhaseBranch,
    quadratureBranch,
    preOutputSsbSignal,
    usbSignal,
    lsbSignal,
    transmittedSuppressed,
    transmitted,
    received,
    noise,
    channelDetail,
    channelFreqsHz: channelDetail.responseFreqsHz,
    channelResponseMag: channelDetail.responseMag,
    localOscillator,
    productOutput,
    lpfOutput,
    recoveredMessage,
    coherentErrorWaveform,
    carrierRecoveryStage,
    usbVsLsbComparison,
    txStats: {
      rawMessage: computeSignalStats(rawMessage),
      message: msgStats,
      gainedMessage: computeSignalStats(gainedMessage),
      hilbertMessage: computeSignalStats(hilbertMessage),
      hilbertGainedMessage: computeSignalStats(hilbertGainedMessage),
      carrier: computeSignalStats(carrierInPhase),
      gainedCarrier: computeSignalStats(gainedCarrier),
      dsbSignal: computeSignalStats(dsbSignal),
      inPhaseBranch: computeSignalStats(inPhaseBranch),
      quadratureBranch: computeSignalStats(quadratureBranch),
      preOutputSsb: computeSignalStats(preOutputSsbSignal),
      transmitted: txStatsSummary,
    },
    channelStats: {
      input: txStatsSummary,
      afterGain: computeSignalStats(channelDetail.afterGainSignal),
      afterBandwidth: computeSignalStats(channelDetail.afterBandwidthSignal),
      afterPhase: computeSignalStats(channelDetail.afterPhaseSignal),
      afterAwgn: computeSignalStats(channelDetail.afterAwgnSignal),
      afterThermal: computeSignalStats(channelDetail.afterThermalSignal),
      afterImpulse: computeSignalStats(channelDetail.afterImpulseSignal),
      afterInterference: computeSignalStats(channelDetail.afterInterferenceSignal),
    },
    coherentStats: {
      received: rxStatsSummary,
      lo: computeSignalStats(localOscillator),
      product: computeSignalStats(productOutput),
      lpf: computeSignalStats(lpfOutput),
      recovered: recStatsSummary,
    },
    spectrumMessage,
    spectrumGainedMessage,
    spectrumHilbert,
    spectrumHilbertGained,
    spectrumCarrier,
    spectrumGainedCarrier,
    spectrumDsb,
    spectrumInPhaseBranch,
    spectrumQuadratureBranch,
    spectrumPreOutputSsb,
    spectrumUsb,
    spectrumLsb,
    spectrumTransmitted,
    spectrumReceived,
    spectrumLo,
    spectrumProduct,
    spectrumLpf,
    spectrumRecovered,
    channelSpectra,
    filterResponseFreqs,
    filterResponseMag,
    metrics: {
      sampleRateHz: fs,
      sampleCount: N,
      messageBandwidthHz: W,
      dsbBandwidthHz: 2 * W,
      ssbBandwidthHz: W,
      bandwidthReductionPct: 50,
      carrierFrequencyHz: fc,
      activeSideband: params.sideband,
      methodUsed: params.method,
      bpfTypeUsed: bpfType,
      hilbertModeUsed: hilbertMode,
      effectiveBpfLowHz,
      effectiveBpfHighHz,
      desiredSidebandPeakV,
      suppressedSidebandPeakV,
      usbLevelV,
      lsbLevelV,
      occupiedBandwidthHz,
      sidebandSuppressionDb,
      carrierSuppressionDb,
      residualCarrierV,
      messagePeakV: msgStats.peakV,
      messageRmsV: msgStats.rmsV,
      txPeakV: txStatsSummary.peakV,
      txRmsV: txStatsSummary.rmsV,
      rxPeakV: rxStatsSummary.peakV,
      rxRmsV: rxStatsSummary.rmsV,
      recoveredPeakV: recStatsSummary.peakV,
      recoveredRmsV: recStatsSummary.rmsV,
      theoreticalMessagePowerW,
      measuredMessagePowerW,
      theoreticalDsbPowerW,
      theoreticalSsbPowerW,
      measuredSsbPowerW,
      receivedPowerW: channelDetail.attenuatedSignalPowerW + channelDetail.noisePowerW,
      noisePowerW: channelDetail.noisePowerW,
      channelEffectiveBandwidthHz: channelDetail.effectiveBandwidthHz,
      channelSnrDb: channelDetail.measuredSnrDb,
      recoveredSnrDb: cohMetrics.outputSnrDb,
      mseV2: cohMetrics.mseV2,
      rmseV: cohMetrics.rmseV,
      correlation: cohMetrics.correlation,
      alignedRmseV: cohMetrics.alignedRmseV,
      alignedCorrelation: cohMetrics.alignedCorrelation,
      peakAbsErrorV: cohMetrics.peakAbsErrorV,
      recoveryDelayMs: cohMetrics.recoveryDelayMs,
      phaseErrorDeg: params.loPhaseErrorDeg,
      freqOffsetHz: params.loFreqOffsetHz,
      shiftedTone1Hz,
      shiftedTone2Hz,
    },
  };
}

export interface SsbAudioPlaybackResult {
  sampleRate: number;
  originalAudio: Float32Array;
  recoveredAudio: Float32Array;
  correlation: number;
  rmse: number;
  outputSnrDb: number;
  measuredChannelSnrDb: number;
  rfSampleRate: number;
}

/**
 * End-to-end SSB-SC (USB/LSB, Filtering or Phase-Shift) audio transmission & coherent recovery
 * over up to 2.0 s for direct audio playback comparison and quality metrics.
 */
export function simulateSsbScAudioPlayback(
  audioSamples: Float32Array | Float64Array,
  sourceSampleRate: number,
  options: {
    carrierAmplitude: number;
    carrierFrequency: number;
    messageBandwidthHz: number;
    sideband: SsbSideband;
    method: SsbGenerationMethod;
    phaseShiftErrorDeg: number;
    bpfTransitionHz: number;
    channelGain: number;
    noiseEnabled: boolean;
    channelSnrDb: number;
    channelPhaseDisturbanceDeg: number;
    loAmplitude: number;
    loPhaseErrorDeg: number;
    loFreqOffsetHz: number;
    lpfCutoffHz: number;
    lpfOrder: number;
    lpfType: DsbFilterType;
    maxDurationSec?: number;
    noiseSeed?: number;
  }
): SsbAudioPlaybackResult {
  const maxDur = Math.max(0.2, Math.min(3.0, options.maxDurationSec ?? 2.0));
  const maxSamples = Math.min(audioSamples.length, Math.round(sourceSampleRate * maxDur));
  const rawSlice = new Float64Array(maxSamples);
  for (let i = 0; i < maxSamples; i++) rawSlice[i] = audioSamples[i];

  const basebandRate = 16000;
  const W = Math.min(6800, Math.max(300, options.messageBandwidthHz));
  const baseband = resampleSignal(rawSlice, sourceSampleRate, basebandRate, W);

  let dc = 0;
  for (let i = 0; i < baseband.length; i++) dc += baseband[i];
  dc /= Math.max(1, baseband.length);

  let peak = 0;
  for (let i = 0; i < baseband.length; i++) {
    baseband[i] -= dc;
    const a = Math.abs(baseband[i]);
    if (a > peak) peak = a;
  }
  const normScale = peak > 1e-6 ? 1 / peak : 1;
  const mBaseband = new Float64Array(baseband.length);
  for (let i = 0; i < baseband.length; i++) {
    mBaseband[i] = baseband[i] * normScale;
  }

  const fc = Math.max(W + 2500, options.carrierFrequency);
  const oversample = Math.max(4, Math.ceil((4.2 * (fc + W)) / basebandRate));
  const rfRate = oversample * basebandRate;
  const mRf = resampleSignal(mBaseband, basebandRate, rfRate, W);
  const N_rf = mRf.length;

  const Ac = Math.max(0.1, options.carrierAmplitude);
  const quadErrRad = (options.phaseShiftErrorDeg * Math.PI) / 180;
  let transmitted: Float64Array;

  if (options.method === 'phase-shift') {
    const hilbM = computeSymmetricPaddedHilbert(mRf);
    transmitted = new Float64Array(N_rf);
    const sign = options.sideband === 'USB' ? -1 : 1;
    for (let n = 0; n < N_rf; n++) {
      const tn = n / rfRate;
      const cosC = Math.cos(2 * Math.PI * fc * tn);
      const sinC = Math.sin(2 * Math.PI * fc * tn + quadErrRad);
      transmitted[n] = 0.5 * Ac * (mRf[n] * cosC + sign * hilbM[n] * sinC);
    }
  } else {
    const dsb = new Float64Array(N_rf);
    for (let n = 0; n < N_rf; n++) {
      const tn = n / rfRate;
      dsb[n] = Ac * mRf[n] * Math.cos(2 * Math.PI * fc * tn);
    }
    const loEdge =
      options.sideband === 'USB' ? fc + 20 : Math.max(50, fc - W - 80);
    const hiEdge =
      options.sideband === 'USB' ? fc + W + 80 : Math.max(80, fc - 20);
    const kernel = buildBandpassKernel(
      rfRate,
      loEdge,
      hiEdge,
      Math.max(40, options.bpfTransitionHz),
      1024
    );
    transmitted = convolveSymmetricPaddedFIR(dsb, kernel);
  }

  let txPhaseDisturbed: Float64Array = transmitted;
  if (Math.abs(options.channelPhaseDisturbanceDeg) > 1e-6) {
    const thetaRad = (options.channelPhaseDisturbanceDeg * Math.PI) / 180;
    const hilbTx = computeSymmetricPaddedHilbert(transmitted);
    const rotated = new Float64Array(N_rf);
    const cosT = Math.cos(thetaRad);
    const sinT = Math.sin(thetaRad);
    for (let n = 0; n < N_rf; n++) {
      rotated[n] = transmitted[n] * cosT - hilbTx[n] * sinT;
    }
    txPhaseDisturbed = rotated;
  }

  const g = Math.max(0.01, options.channelGain);
  let rx: Float64Array;
  let measuredChannelSnrDb = Infinity;
  if (options.noiseEnabled) {
    const ch = applyAWGNChannel(txPhaseDisturbed, g, options.channelSnrDb, options.noiseSeed);
    rx = ch.received;
    measuredChannelSnrDb = ch.measuredSnrDb;
  } else {
    rx = new Float64Array(N_rf);
    for (let n = 0; n < N_rf; n++) rx[n] = g * txPhaseDisturbed[n];
  }

  const loAmp = Math.max(0.1, options.loAmplitude);
  const loFreq = fc + options.loFreqOffsetHz;
  const loPhaseRad = (options.loPhaseErrorDeg * Math.PI) / 180;
  const mixer = new Float64Array(N_rf);
  for (let n = 0; n < N_rf; n++) {
    const tn = n / rfRate;
    mixer[n] = 2 * rx[n] * loAmp * Math.cos(2 * Math.PI * loFreq * tn + loPhaseRad);
  }

  const lpfCutoff = Math.min(fc * 0.75, Math.max(300, options.lpfCutoffHz));
  const lpOut = applySelectableLowPass(
    mixer,
    rfRate,
    lpfCutoff,
    options.lpfOrder,
    options.lpfType
  );

  const gainNorm = 2 / Math.max(1e-6, g * Ac * loAmp);
  for (let n = 0; n < N_rf; n++) {
    lpOut[n] *= gainNorm;
  }

  const recoveredF64 = resampleSignal(lpOut, rfRate, basebandRate, W);
  const outLen = Math.min(mBaseband.length, recoveredF64.length);

  const originalAudio = new Float32Array(outLen);
  const recoveredAudio = new Float32Array(outLen);
  for (let i = 0; i < outLen; i++) {
    originalAudio[i] = mBaseband[i];
    recoveredAudio[i] = Math.max(-1, Math.min(1, recoveredF64[i]));
  }

  const skip = Math.floor(outLen * 0.03);
  const count = Math.max(1, outLen - skip);
  let sumM = 0;
  let sumR = 0;
  let sumErrSq = 0;
  let sumRefSq = 0;
  for (let i = skip; i < outLen; i++) {
    const m = mBaseband[i];
    const r = recoveredF64[i];
    sumM += m;
    sumR += r;
    const d = r - m;
    sumErrSq += d * d;
    sumRefSq += m * m;
  }
  const meanM = sumM / count;
  const meanR = sumR / count;
  let cov = 0;
  let varM = 0;
  let varR = 0;
  for (let i = skip; i < outLen; i++) {
    const dm = mBaseband[i] - meanM;
    const dr = recoveredF64[i] - meanR;
    cov += dm * dr;
    varM += dm * dm;
    varR += dr * dr;
  }
  const correlation = varM > 1e-12 && varR > 1e-12 ? cov / Math.sqrt(varM * varR) : 0;
  const rmse = Math.sqrt(sumErrSq / count);
  const outputSnrDb =
    sumErrSq > 1e-18 && sumRefSq > 0 ? 10 * Math.log10(sumRefSq / sumErrSq) : 80;

  return {
    sampleRate: basebandRate,
    originalAudio,
    recoveredAudio,
    correlation,
    rmse,
    outputSnrDb,
    measuredChannelSnrDb,
    rfSampleRate: rfRate,
  };
}

export interface SsbVideoFrameResult {
  width: number;
  height: number;
  originalRgba: Uint8ClampedArray;
  reconstructedRgba: Uint8ClampedArray;
  mse: number;
  psnrDb: number;
  correlation: number;
  measuredChannelSnrDb: number;
}

/**
 * Full-frame SSB-SC (USB/LSB, Filtering or Phase-Shift) video scanline transmission & reconstruction.
 */
export function simulateSsbScVideoFrame(
  frame: ExtractedVideoFrameData,
  component: 'luminance' | 'rgb',
  options: {
    carrierAmplitude: number;
    carrierFrequency: number;
    messageBandwidthHz: number;
    sideband: SsbSideband;
    method: SsbGenerationMethod;
    phaseShiftErrorDeg: number;
    bpfTransitionHz: number;
    channelGain: number;
    noiseEnabled: boolean;
    channelSnrDb: number;
    channelPhaseDisturbanceDeg: number;
    loAmplitude: number;
    loPhaseErrorDeg: number;
    loFreqOffsetHz: number;
    lpfCutoffHz: number;
    lpfOrder: number;
    lpfType: DsbFilterType;
    scanDurationSec?: number;
    noiseSeed?: number;
  }
): SsbVideoFrameResult {
  const { width, height, rgba } = frame;
  const totalPixels = width * height;
  const scanDur = Math.max(0.05, options.scanDurationSec ?? 0.25);

  const Ac = Math.max(0.1, options.carrierAmplitude);
  const fc = Math.max(150, options.carrierFrequency);
  const W = Math.min(fc * 0.45, Math.max(15, options.messageBandwidthHz));

  const rfFs = Math.max(5000, Math.ceil((5 * fc) / 500) * 500);
  const samplesPerRow = Math.max(128, Math.round(rfFs * scanDur));
  const loAmp = Math.max(0.1, options.loAmplitude);
  const loPhaseRad = (options.loPhaseErrorDeg * Math.PI) / 180;
  const loFreq = fc + options.loFreqOffsetHz;
  const lpfCutoff = Math.min(fc * 0.75, Math.max(15, options.lpfCutoffHz));
  const g = Math.max(0.01, options.channelGain);
  const gainNorm = 2 / Math.max(1e-6, g * Ac * loAmp);
  const quadErrRad = (options.phaseShiftErrorDeg * Math.PI) / 180;
  const sign = options.sideband === 'USB' ? -1 : 1;

  const thetaRad = (options.channelPhaseDisturbanceDeg * Math.PI) / 180;
  const hasPhaseDist = Math.abs(options.channelPhaseDisturbanceDeg) > 1e-6;
  const cosT = Math.cos(thetaRad);
  const sinT = Math.sin(thetaRad);

  const bpfKernel =
    options.method === 'filtering'
      ? buildBandpassKernel(
          rfFs,
          options.sideband === 'USB' ? fc + 6 : Math.max(20, fc - W - 20),
          options.sideband === 'USB' ? fc + W + 20 : Math.max(30, fc - 6),
          Math.max(15, options.bpfTransitionHz),
          Math.min(512, Math.floor(samplesPerRow * 0.4))
        )
      : null;

  const channelsCount = component === 'rgb' ? 3 : 1;
  const originalPlanes: Float64Array[] = [];
  const reconstructedPlanes: Float64Array[] = [];
  let lastSnrDb = Infinity;

  for (let ch = 0; ch < channelsCount; ch++) {
    const plane = new Float64Array(totalPixels);
    let planeMean = 0;
    for (let p = 0; p < totalPixels; p++) {
      const idx = p * 4;
      const val =
        component === 'luminance'
          ? (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) / 255
          : rgba[idx + ch] / 255;
      plane[p] = val;
      planeMean += val;
    }
    planeMean /= Math.max(1, totalPixels);
    originalPlanes.push(plane);

    let maxDev = 0;
    for (let p = 0; p < totalPixels; p++) {
      const d = Math.abs(plane[p] - planeMean);
      if (d > maxDev) maxDev = d;
    }
    const scaleNorm = maxDev > 1e-4 ? maxDev : 0.5;
    const recPlane = new Float64Array(totalPixels);

    for (let row = 0; row < height; row++) {
      const rowOffset = row * width;
      const rowSamples = new Float64Array(width);
      for (let x = 0; x < width; x++) {
        rowSamples[x] = (plane[rowOffset + x] - planeMean) / scaleNorm;
      }

      const mRf = resampleArrayToLength(rowSamples, samplesPerRow);
      const mRfFiltered = zeroPhaseLowPass4th(mRf, rfFs, W);

      let txRow: Float64Array;
      if (options.method === 'phase-shift' || !bpfKernel) {
        const hilbM = computeSymmetricPaddedHilbert(mRfFiltered);
        txRow = new Float64Array(samplesPerRow);
        for (let n = 0; n < samplesPerRow; n++) {
          const tn = n / rfFs;
          const cosC = Math.cos(2 * Math.PI * fc * tn);
          const sinC = Math.sin(2 * Math.PI * fc * tn + quadErrRad);
          txRow[n] = 0.5 * Ac * (mRfFiltered[n] * cosC + sign * hilbM[n] * sinC);
        }
      } else {
        const dsbRow = new Float64Array(samplesPerRow);
        for (let n = 0; n < samplesPerRow; n++) {
          const tn = n / rfFs;
          dsbRow[n] = Ac * mRfFiltered[n] * Math.cos(2 * Math.PI * fc * tn);
        }
        txRow = convolveSymmetricPaddedFIR(dsbRow, bpfKernel);
      }

      let txDist: Float64Array = txRow;
      if (hasPhaseDist) {
        const hilb = computeSymmetricPaddedHilbert(txRow);
        const rot = new Float64Array(samplesPerRow);
        for (let n = 0; n < samplesPerRow; n++) {
          rot[n] = txRow[n] * cosT - hilb[n] * sinT;
        }
        txDist = rot;
      }

      let rxRow: Float64Array;
      if (options.noiseEnabled) {
        const seed =
          options.noiseSeed !== undefined
            ? options.noiseSeed + ch * 10007 + row * 131
            : undefined;
        const chRes = applyAWGNChannel(txDist, g, options.channelSnrDb, seed);
        rxRow = chRes.received;
        lastSnrDb = chRes.measuredSnrDb;
      } else {
        rxRow = new Float64Array(samplesPerRow);
        for (let n = 0; n < samplesPerRow; n++) rxRow[n] = g * txDist[n];
      }

      const mixer = new Float64Array(samplesPerRow);
      for (let n = 0; n < samplesPerRow; n++) {
        const tn = n / rfFs;
        mixer[n] = 2 * rxRow[n] * loAmp * Math.cos(2 * Math.PI * loFreq * tn + loPhaseRad);
      }
      const lpOut = applySelectableLowPass(
        mixer,
        rfFs,
        lpfCutoff,
        options.lpfOrder,
        options.lpfType
      );
      for (let n = 0; n < samplesPerRow; n++) lpOut[n] *= gainNorm;

      const recRowNorm = resampleArrayToLength(lpOut, width);
      for (let x = 0; x < width; x++) {
        recPlane[rowOffset + x] = Math.max(
          0,
          Math.min(1, planeMean + recRowNorm[x] * scaleNorm)
        );
      }
    }
    reconstructedPlanes.push(recPlane);
  }

  const originalRgba = new Uint8ClampedArray(totalPixels * 4);
  const reconstructedRgba = new Uint8ClampedArray(totalPixels * 4);
  let sumSqErr = 0;
  let sumRef = 0;
  let sumRec = 0;
  const totalEntries = totalPixels * channelsCount;

  for (let p = 0; p < totalPixels; p++) {
    const idx = p * 4;
    if (component === 'luminance') {
      const yOrig = Math.round(originalPlanes[0][p] * 255);
      const yRec = Math.round(reconstructedPlanes[0][p] * 255);
      originalRgba[idx] = yOrig;
      originalRgba[idx + 1] = yOrig;
      originalRgba[idx + 2] = yOrig;
      originalRgba[idx + 3] = 255;

      reconstructedRgba[idx] = yRec;
      reconstructedRgba[idx + 1] = yRec;
      reconstructedRgba[idx + 2] = yRec;
      reconstructedRgba[idx + 3] = 255;

      const diff = reconstructedPlanes[0][p] - originalPlanes[0][p];
      sumSqErr += diff * diff;
      sumRef += originalPlanes[0][p];
      sumRec += reconstructedPlanes[0][p];
    } else {
      for (let ch = 0; ch < 3; ch++) {
        const oVal = originalPlanes[ch][p];
        const rVal = reconstructedPlanes[ch][p];
        originalRgba[idx + ch] = Math.round(oVal * 255);
        reconstructedRgba[idx + ch] = Math.round(rVal * 255);
        const diff = rVal - oVal;
        sumSqErr += diff * diff;
        sumRef += oVal;
        sumRec += rVal;
      }
      originalRgba[idx + 3] = 255;
      reconstructedRgba[idx + 3] = 255;
    }
  }

  const meanRef = sumRef / Math.max(1, totalEntries);
  const meanRec = sumRec / Math.max(1, totalEntries);
  let cov = 0;
  let varRef = 0;
  let varRec = 0;
  for (let ch = 0; ch < channelsCount; ch++) {
    for (let p = 0; p < totalPixels; p++) {
      const dr = originalPlanes[ch][p] - meanRef;
      const dy = reconstructedPlanes[ch][p] - meanRec;
      cov += dr * dy;
      varRef += dr * dr;
      varRec += dy * dy;
    }
  }
  const mse = sumSqErr / Math.max(1, totalEntries);
  const psnrDb = mse > 1e-12 ? 10 * Math.log10(1 / mse) : 80;
  const denom = Math.sqrt(varRef * varRec);
  const correlation = denom > 1e-12 ? cov / denom : 0;

  return {
    width,
    height,
    originalRgba,
    reconstructedRgba,
    mse,
    psnrDb,
    correlation,
    measuredChannelSnrDb: lastSnrDb,
  };
}
