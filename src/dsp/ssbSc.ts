import { resampleSignal, zeroPhaseLowPass4th } from './audioTx';
import { applyAWGNChannel, applyCommunicationChannel, type ChannelMode } from './channel';
import { applySelectableLowPass, type DsbFilterType } from './dsbSc';
import { computeSpectrum, fftInPlace, findDominantPeak, nextPowerOfTwo } from './fft';
import { computeHilbertTransform } from './hilbert';
import type { ExtractedVideoFrameData } from './mediaInputs';
import type { SpectrumResult, WindowType } from './types';

export type SsbMessageWaveform = 'sinusoid' | 'square' | 'triangle' | 'composite' | 'audio';
export type SsbGenerationMethod = 'filtering' | 'phase-shift';
export type SsbSideband = 'USB' | 'LSB';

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
  method: SsbGenerationMethod;
  sideband: SsbSideband;

  // Method 1: Bandpass Filtering controls
  autoAlignFilter: boolean;
  bpfLowHz: number;
  bpfHighHz: number;
  bpfBandwidthHz: number;
  bpfTransitionHz: number;

  // Method 2: Phase-Shift (Hilbert) imperfection
  phaseShiftErrorDeg: number; // Quadrature phase-shifter error (0 deg = ideal)

  // Channel
  channelMode?: ChannelMode;
  channelGain: number;
  noiseEnabled: boolean;
  channelSnrDb: number;
  channelPhaseDisturbanceDeg: number;
  channelBandwidthEnabled?: boolean;
  channelBandwidthHz?: number;
  channelFreqSelectiveEnabled?: boolean;
  channelFreqSelectiveTiltDb?: number;
  channelFreqSelectiveNotchDepthDb?: number;
  noiseSeed: number;

  // Receiver
  loAmplitude: number; // A'c (V)
  loPhaseErrorDeg: number; // phi (deg)
  loFreqOffsetHz: number; // Delta f (Hz)
  lpfCutoffHz: number;
  lpfOrder: number;
  lpfType: DsbFilterType;
  agcEnabled?: boolean;

  windowType: WindowType;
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
  effectiveBpfLowHz: number;
  effectiveBpfHighHz: number;

  desiredSidebandPeakV: number;
  suppressedSidebandPeakV: number;
  sidebandSuppressionDb: number;
  residualCarrierV: number;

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
  phaseErrorDeg: number;
  freqOffsetHz: number;
  shiftedTone1Hz: number;
  shiftedTone2Hz: number | null;
}

export interface SsbScResult {
  t: Float64Array;
  rawMessage: Float64Array;
  message: Float64Array;
  hilbertMessage: Float64Array; // m_hat(t) = H{m(t)}
  carrierInPhase: Float64Array; // cos(2pi fc t + phi_c)
  carrierQuadrature: Float64Array; // sin(2pi fc t + phi_c + delta)
  dsbSignal: Float64Array; // s_DSB(t) = Ac * m(t) * cos(...)

  // Phase-shift branches
  inPhaseBranch: Float64Array; // (Ac/2)*m(t)*cos(...)
  quadratureBranch: Float64Array; // (Ac/2)*m_hat(t)*sin(...)

  // Transmitted signals (both USB & LSB available for comparison + active transmitted)
  usbSignal: Float64Array;
  lsbSignal: Float64Array;
  transmitted: Float64Array;

  // Channel & Receiver
  received: Float64Array;
  noise: Float64Array;
  channelFreqsHz: Float64Array;
  channelResponseMag: Float64Array;
  localOscillator: Float64Array;
  productOutput: Float64Array;
  lpfOutput: Float64Array; // ~ (Ac/2)*[m(t)cos(phi) +/- m_hat(t)sin(phi)] (scaled by g*A'c)
  recoveredMessage: Float64Array; // Gain-normalized recovered m_hat(t)

  // Spectra
  spectrumMessage: SpectrumResult;
  spectrumDsb: SpectrumResult;
  spectrumUsb: SpectrumResult;
  spectrumLsb: SpectrumResult;
  spectrumTransmitted: SpectrumResult;
  spectrumReceived: SpectrumResult;
  spectrumRecovered: SpectrumResult;
  filterResponseFreqs: Float64Array;
  filterResponseMag: Float64Array;

  metrics: SsbScMetrics;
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
 * Returns both the filtered signal (same length as input) and the exact kernel for frequency response display.
 */
function buildBandpassKernel(
  fs: number,
  lowHz: number,
  highHz: number,
  transitionHz: number,
  maxHalfOrder: number
): Float64Array {
  const safeTrans = Math.max(10, transitionHz);
  // Blackman transition width ~ 5.5 * fs / M => halfOrder ~ 2.75 * fs / trans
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
    // Blackman window (>70 dB stopband attenuation)
    const w =
      0.42 -
      0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)) +
      0.08 * Math.cos((4 * Math.PI * i) / (taps - 1));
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
  // Zero-phase slice compensating for FIR group delay = halfOrder
  return xRe.slice(halfOrder, halfOrder + N);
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

/**
 * Wide-domain Hilbert transform on continuous/padded message to avoid edge ringing
 * on non-integer-cycle signals.
 */
function computeCleanHilbert(
  params: SsbScParams,
  fs: number,
  N: number,
  isExternal: boolean,
  externalBuffer: Float64Array | null
): Float64Array {
  if (isExternal && externalBuffer) {
    return computeSymmetricPaddedHilbert(externalBuffer);
  }
  // Pad 1x on each side with exact deterministic message evaluation
  const pad = Math.min(Math.max(256, N), 4096);
  const ext = new Float64Array(N + 2 * pad);
  for (let i = 0; i < ext.length; i++) {
    const tn = (i - pad) / fs;
    ext[i] = evaluateDeterministicMessage(params, tn);
  }
  const hExt = computeHilbertTransform(ext);
  return hExt.slice(pad, pad + N);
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
  // Choose fs >= 10 * (fc + W) cleanly so RF carrier and upper sideband are comfortably below Nyquist
  const minFs = Math.max(16000, 10 * (fc + W));
  const fs = Math.ceil(minFs / 1000) * 1000;
  const duration = Math.max(0.01, Math.min(0.4, params.durationSec));
  const N = Math.max(256, Math.round(fs * duration));

  const Ac = Math.max(0.1, params.carrierAmplitude);
  const phiC = (params.carrierPhaseDeg * Math.PI) / 180;

  const t = new Float64Array(N);
  const rawMessage = new Float64Array(N);
  let message = new Float64Array(N);
  const carrierInPhase = new Float64Array(N);
  const carrierQuadrature = new Float64Array(N);
  const dsbSignal = new Float64Array(N);

  const quadErrRad = (params.phaseShiftErrorDeg * Math.PI) / 180;

  for (let n = 0; n < N; n++) {
    const tn = n / fs;
    t[n] = tn;
    carrierInPhase[n] = Math.cos(2 * Math.PI * fc * tn + phiC);
    carrierQuadrature[n] = Math.sin(2 * Math.PI * fc * tn + phiC + quadErrRad);
  }

  if (hasRawSamples && params.rawMessageSamples) {
    const resampled = resampleArrayToLength(params.rawMessageSamples, N);
    let maxRaw = 0;
    for (let n = 0; n < N; n++) {
      const a = Math.abs(resampled[n]);
      if (a > maxRaw) maxRaw = a;
    }
    const rawScale = maxRaw > 1e-9 ? params.messageAmplitude / maxRaw : 1;
    for (let n = 0; n < N; n++) {
      rawMessage[n] = resampled[n] * rawScale;
    }

    let conditioned: Float64Array = new Float64Array(resampled);
    if (N >= 64 && W >= 10) {
      conditioned = zeroPhaseLowPass4th(conditioned, fs, W);
    }
    let mean = 0;
    for (let n = 0; n < N; n++) mean += conditioned[n];
    mean /= N;
    let peakCond = 0;
    for (let n = 0; n < N; n++) {
      conditioned[n] -= mean;
      const a = Math.abs(conditioned[n]);
      if (a > peakCond) peakCond = a;
    }
    const condScale = peakCond > 1e-9 ? params.messageAmplitude / peakCond : 1;
    for (let n = 0; n < N; n++) {
      message[n] = conditioned[n] * condScale;
    }
  } else if (isAudioLegacy) {
    for (let n = 0; n < N; n++) {
      const m = sampleCustomAudio(
        params.customAudioSamples!,
        params.customAudioSampleRate || 44100,
        t[n],
        params.messageAmplitude
      );
      rawMessage[n] = m;
      message[n] = m;
    }
  } else {
    for (let n = 0; n < N; n++) {
      const m = evaluateDeterministicMessage(params, t[n]);
      rawMessage[n] = m;
      message[n] = m;
    }
  }

  let sumMsgSq = 0;
  for (let n = 0; n < N; n++) {
    const m = message[n];
    dsbSignal[n] = Ac * m * carrierInPhase[n];
    sumMsgSq += m * m;
  }

  // Hilbert transform of m(t)
  const hilbertMessage = computeCleanHilbert(
    params,
    fs,
    N,
    isExternal,
    isExternal ? message : null
  );

  // Method 2: Phase-Shift branches & signals
  const inPhaseBranch = new Float64Array(N);
  const quadratureBranch = new Float64Array(N);
  const usbPhaseShift = new Float64Array(N);
  const lsbPhaseShift = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const bI = 0.5 * Ac * message[n] * carrierInPhase[n];
    const bQ = 0.5 * Ac * hilbertMessage[n] * carrierQuadrature[n];
    inPhaseBranch[n] = bI;
    quadratureBranch[n] = bQ;
    usbPhaseShift[n] = bI - bQ;
    lsbPhaseShift[n] = bI + bQ;
  }

  // Method 1: Bandpass Filtering signals
  const bwSpan = Math.max(20, params.bpfBandwidthHz);
  const edgeMargin = Math.min(20, Math.max(2, (isExternal ? W : params.messageFrequency) * 0.08));
  const usbLow = params.autoAlignFilter ? fc + edgeMargin : params.bpfLowHz;
  const usbHigh = params.autoAlignFilter ? fc + bwSpan : params.bpfHighHz;

  const lsbLow = params.autoAlignFilter ? Math.max(5, fc - bwSpan) : params.bpfLowHz;
  const lsbHigh = params.autoAlignFilter ? Math.max(10, fc - edgeMargin) : params.bpfHighHz;

  const effectiveBpfLowHz = params.sideband === 'USB' ? usbLow : lsbLow;
  const effectiveBpfHighHz = params.sideband === 'USB' ? usbHigh : lsbHigh;

  const maxHalfOrder = Math.min(1800, Math.max(64, Math.floor(N * 0.6)));
  const usbKernel = buildBandpassKernel(fs, usbLow, usbHigh, params.bpfTransitionHz, maxHalfOrder);
  const lsbKernel = buildBandpassKernel(fs, lsbLow, lsbHigh, params.bpfTransitionHz, maxHalfOrder);

  // Steady-state pad for deterministic & external signals so filtering has no start/end edge truncation
  let usbFiltered: Float64Array;
  let lsbFiltered: Float64Array;
  if (!isExternal) {
    const pad = Math.max(usbKernel.length, lsbKernel.length);
    const dsbExt = new Float64Array(N + 2 * pad);
    for (let i = 0; i < dsbExt.length; i++) {
      const tn = (i - pad) / fs;
      dsbExt[i] = Ac * evaluateDeterministicMessage(params, tn) * Math.cos(2 * Math.PI * fc * tn + phiC);
    }
    usbFiltered = convolveZeroPhaseFIR(dsbExt, usbKernel).slice(pad, pad + N);
    lsbFiltered = convolveZeroPhaseFIR(dsbExt, lsbKernel).slice(pad, pad + N);
  } else {
    usbFiltered = convolveSymmetricPaddedFIR(dsbSignal, usbKernel);
    lsbFiltered = convolveSymmetricPaddedFIR(dsbSignal, lsbKernel);
  }

  const usbSignal = params.method === 'filtering' ? usbFiltered : usbPhaseShift;
  const lsbSignal = params.method === 'filtering' ? lsbFiltered : lsbPhaseShift;
  const transmitted = params.sideband === 'USB' ? usbSignal : lsbSignal;

  let sumSsbSq = 0;
  for (let n = 0; n < N; n++) sumSsbSq += transmitted[n] * transmitted[n];

  // Channel: ideal bypass or gain + BW limit + phase distortion + freq selectivity + AWGN
  const ssbCenterHz =
    params.sideband === 'USB'
      ? fc + Math.max(10, W * 0.5)
      : Math.max(20, fc - Math.max(10, W * 0.5));
  const channelOut = applyCommunicationChannel(transmitted, {
    mode: params.channelMode ?? 'impaired',
    gain: params.channelGain,
    noiseEnabled: params.noiseEnabled,
    snrDb: params.channelSnrDb,
    noiseSeed: params.noiseSeed,
    fs,
    isBaseband: false,
    centerFreqHz: ssbCenterHz,
    bandwidthLimitEnabled: params.channelBandwidthEnabled ?? false,
    bandwidthHz: params.channelBandwidthHz,
    phaseDistortionDeg: params.channelPhaseDisturbanceDeg,
    freqSelectiveEnabled: params.channelFreqSelectiveEnabled ?? false,
    freqSelectiveTiltDb: params.channelFreqSelectiveTiltDb ?? 0,
    freqSelectiveNotchDepthDb: params.channelFreqSelectiveNotchDepthDb ?? 0,
  });
  const received = channelOut.received;
  const noise = channelOut.noise;
  const effGain = channelOut.effectiveGain;

  // Coherent Receiver
  const loAmp = Math.max(0.1, params.loAmplitude);
  const loFreq = fc + params.loFreqOffsetHz;
  const loPhaseRad = (params.loPhaseErrorDeg * Math.PI) / 180;

  const localOscillator = new Float64Array(N);
  const productOutput = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const tn = t[n];
    const lo = loAmp * Math.cos(2 * Math.PI * loFreq * tn + loPhaseRad);
    localOscillator[n] = lo;
    productOutput[n] = 2 * received[n] * lo;
  }

  const lpfOutput = applySelectableLowPass(
    productOutput,
    fs,
    params.lpfCutoffHz,
    params.lpfOrder,
    params.lpfType
  );

  // Gain normalization: since LPF output has amplitude (Ac/2)*A'c*g, normalize by 2 / (g*Ac*A'c)
  const agcGain = params.agcEnabled === false ? 1 : effGain;
  const normScale = 2 / Math.max(1e-6, agcGain * Ac * loAmp);
  const recoveredMessage = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    recoveredMessage[n] = lpfOutput[n] * normScale;
  }

  // Spectra
  const targetFft = Math.min(16384, Math.max(2048, N * 4));
  const spectrumMessage = computeSpectrum(message, fs, params.windowType, targetFft);
  const spectrumDsb = computeSpectrum(dsbSignal, fs, params.windowType, targetFft);
  const spectrumUsb = computeSpectrum(usbSignal, fs, params.windowType, targetFft);
  const spectrumLsb = computeSpectrum(lsbSignal, fs, params.windowType, targetFft);
  const spectrumTransmitted = params.sideband === 'USB' ? spectrumUsb : spectrumLsb;
  const spectrumReceived = computeSpectrum(received, fs, params.windowType, targetFft);
  const spectrumRecovered = computeSpectrum(recoveredMessage, fs, params.windowType, targetFft);

  // Compute exact frequency response of active bandpass filter on the same single-sided freq axis
  const activeKernel = params.sideband === 'USB' ? usbKernel : lsbKernel;
  const hFftRe = new Float64Array(spectrumDsb.fftSize);
  const hFftIm = new Float64Array(spectrumDsb.fftSize);
  for (let i = 0; i < Math.min(activeKernel.length, spectrumDsb.fftSize); i++) {
    hFftRe[i] = activeKernel[i];
  }
  fftInPlace(hFftRe, hFftIm, false);
  const filterResponseFreqs = spectrumDsb.freqsSingle;
  const filterResponseMag = new Float64Array(filterResponseFreqs.length);
  for (let k = 0; k < filterResponseFreqs.length; k++) {
    filterResponseMag[k] = Math.hypot(hFftRe[k], hFftIm[k]);
  }

  // Measure sidebands & suppression ratio on the active transmitted SSB spectrum
  const minSbOffset = Math.max(spectrumTransmitted.df * 2.5, 10);
  const searchCenter = isExternal ? Math.min(W * 0.5, 1000) : params.messageFrequency;
  const halfSearch = Math.max(spectrumTransmitted.df * 3, Math.min(searchCenter * 0.35, 120));
  const usbMeasure = isExternal
    ? findDominantPeak(
        spectrumTransmitted,
        fc + minSbOffset,
        fc + Math.max(minSbOffset + 20, W * 1.15),
        false
      )
    : findDominantPeak(
        spectrumTransmitted,
        fc + searchCenter - halfSearch,
        fc + searchCenter + halfSearch,
        false
      );
  const lsbMeasure = isExternal
    ? findDominantPeak(
        spectrumTransmitted,
        Math.max(0, fc - Math.max(minSbOffset + 20, W * 1.15)),
        Math.max(5, fc - minSbOffset),
        false
      )
    : findDominantPeak(
        spectrumTransmitted,
        Math.max(0, fc - searchCenter - halfSearch),
        fc - searchCenter + halfSearch,
        false
      );

  const desiredSidebandPeakV =
    params.sideband === 'USB' ? usbMeasure.amplitudeV : lsbMeasure.amplitudeV;
  const suppressedSidebandPeakV =
    params.sideband === 'USB' ? lsbMeasure.amplitudeV : usbMeasure.amplitudeV;
  const sidebandSuppressionDb =
    desiredSidebandPeakV > 1e-12
      ? suppressedSidebandPeakV > 1e-12
        ? 20 * Math.log10(desiredSidebandPeakV / suppressedSidebandPeakV)
        : 120
      : 0;

  const fcBin = Math.round(fc / spectrumTransmitted.df);
  const residualCarrierV =
    fcBin >= 0 && fcBin < spectrumTransmitted.ampSingle.length
      ? spectrumTransmitted.ampSingle[fcBin]
      : 0;

  // Quality metrics comparing original m(t) vs recoveredMessage
  const skip = isExternal
    ? Math.floor(N * 0.04)
    : Math.min(Math.floor(N * 0.08), Math.round(fs / Math.max(10, params.messageFrequency)));
  const count = Math.max(1, N - 2 * skip);
  let sumErrSq = 0;
  let sumM = 0;
  let sumR = 0;
  for (let n = skip; n < N - skip; n++) {
    const d = recoveredMessage[n] - message[n];
    sumErrSq += d * d;
    sumM += message[n];
    sumR += recoveredMessage[n];
  }
  const mseV2 = sumErrSq / count;
  const rmseV = Math.sqrt(mseV2);
  const meanM = sumM / count;
  const meanR = sumR / count;
  let cov = 0;
  let varM = 0;
  let varR = 0;
  for (let n = skip; n < N - skip; n++) {
    const dm = message[n] - meanM;
    const dr = recoveredMessage[n] - meanR;
    cov += dm * dr;
    varM += dm * dm;
    varR += dr * dr;
  }
  const correlation = varM > 1e-12 && varR > 1e-12 ? cov / Math.sqrt(varM * varR) : 0;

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

  const theoreticalDsbPowerW = ((Ac * Ac) / 2) * theoreticalMessagePowerW;
  const theoreticalSsbPowerW = ((Ac * Ac) / 4) * theoreticalMessagePowerW;

  const recoveredSnrDb =
    mseV2 > 1e-15 && measuredMessagePowerW > 0
      ? 10 * Math.log10(measuredMessagePowerW / mseV2)
      : 100;

  // Theoretical frequency shifts under LO offset df:
  const shiftFn = (fi: number) =>
    params.sideband === 'USB'
      ? Math.abs(fi - params.loFreqOffsetHz)
      : Math.abs(fi + params.loFreqOffsetHz);

  const shiftedTone1Hz = shiftFn(params.messageFrequency);
  const shiftedTone2Hz =
    params.messageWaveform === 'composite' && !isExternal ? shiftFn(params.comp2Frequency) : null;

  return {
    t,
    rawMessage,
    message,
    hilbertMessage,
    carrierInPhase,
    carrierQuadrature,
    dsbSignal,
    inPhaseBranch,
    quadratureBranch,
    usbSignal,
    lsbSignal,
    transmitted,
    received,
    noise,
    channelFreqsHz: channelOut.responseFreqsHz,
    channelResponseMag: channelOut.responseMag,
    localOscillator,
    productOutput,
    lpfOutput,
    recoveredMessage,
    spectrumMessage,
    spectrumDsb,
    spectrumUsb,
    spectrumLsb,
    spectrumTransmitted,
    spectrumReceived,
    spectrumRecovered,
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
      effectiveBpfLowHz,
      effectiveBpfHighHz,
      desiredSidebandPeakV,
      suppressedSidebandPeakV,
      sidebandSuppressionDb,
      residualCarrierV,
      theoreticalMessagePowerW,
      measuredMessagePowerW,
      theoreticalDsbPowerW,
      theoreticalSsbPowerW,
      measuredSsbPowerW,
      receivedPowerW: channelOut.attenuatedSignalPowerW + channelOut.noisePowerW,
      noisePowerW: channelOut.noisePowerW,
      channelEffectiveBandwidthHz: channelOut.effectiveBandwidthHz,
      channelSnrDb: channelOut.measuredSnrDb,
      recoveredSnrDb,
      mseV2,
      rmseV,
      correlation,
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
 * Precomputes the bandpass FIR kernel once outside the row loop for smooth interactive rendering.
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

  // Precompute BPF kernel once outside row loop for Filtering SSB mode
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

