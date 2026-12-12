import { resampleSignal, zeroPhaseLowPass4th } from './audioTx';
import { applyAWGNChannel, applyCommunicationChannel, type ChannelMode } from './channel';
import { computeSpectrum, findDominantPeak } from './fft';
import { computeHilbertTransform } from './hilbert';
import type { ExtractedVideoFrameData } from './mediaInputs';
import type { SpectrumResult, WindowType } from './types';

export type DsbMessageWaveform = 'sinusoid' | 'square' | 'triangle' | 'composite';
export type DsbFilterType = 'butterworth' | 'fir-blackman';

export interface DsbScParams {
  // Transmitter — Message
  messageWaveform: DsbMessageWaveform;
  messageAmplitude: number; // Am (V)
  messageFrequency: number; // fm (Hz)
  messagePhaseDeg: number; // phi_m (deg)
  comp2Amplitude: number; // Second composite component amplitude (V)
  comp2Frequency: number; // Second composite component frequency (Hz)
  comp2PhaseDeg: number; // Second composite component phase (deg)
  durationSec: number; // T (s)

  // Optional external audio/video numerical message input
  rawMessageSamples?: Float64Array | Float32Array | null;
  rawMessageSampleRate?: number;
  messageBandwidthHz?: number;

  // Transmitter — Carrier
  carrierAmplitude: number; // Ac (V)
  carrierFrequency: number; // fc (Hz)
  carrierPhaseDeg: number; // phi_c (deg)

  // Channel
  channelMode?: ChannelMode; // Ideal vs. impaired physical channel
  channelGain: number; // g (linear)
  noiseEnabled: boolean;
  channelSnrDb: number; // Target SNR (dB)
  channelPhaseDisturbanceDeg: number; // Channel carrier phase perturbation (deg)
  channelBandwidthEnabled?: boolean;
  channelBandwidthHz?: number;
  channelFreqSelectiveEnabled?: boolean;
  channelFreqSelectiveTiltDb?: number;
  channelFreqSelectiveNotchDepthDb?: number;
  noiseSeed: number;

  // Receiver — Local Oscillator & LPF
  loAmplitude: number; // A'c (V)
  loPhaseErrorDeg: number; // phi (deg)
  loFreqOffsetHz: number; // Delta f (Hz)
  lpfCutoffHz: number; // LPF cutoff frequency (Hz)
  lpfOrder: number; // Filter order (2, 4, 6, 8)
  lpfType: DsbFilterType;
  agcEnabled?: boolean;

  // Carrier Recovery Demo Settings
  costasInitPhaseDeg: number;
  costasLoopGain: number;
  squaringPhaseFlip180: boolean;

  windowType: WindowType;
}

export interface DsbScMetrics {
  sampleRateHz: number;
  sampleCount: number;
  messageBandwidthHz: number; // W
  transmittedBandwidthHz: number; // 2W
  measuredBandwidthHz: number;
  carrierFrequencyHz: number;
  usbRangeHz: [number, number];
  lsbRangeHz: [number, number];
  measuredUsbPeakV: number;
  measuredLsbPeakV: number;
  residualCarrierV: number;
  carrierSuppressionDb: number;
  theoreticalMessagePowerW: number;
  measuredMessagePowerW: number;
  theoreticalTxPowerW: number; // (Ac^2 / 2) * Pm
  measuredTxPowerW: number;
  receivedPowerW: number;
  noisePowerW: number;
  channelEffectiveBandwidthHz: number;
  channelSnrDb: number;
  recoveredSnrDb: number;
  mseV2: number;
  rmseV: number;
  correlation: number;
  recoveryAmplitudeErrorV: number;
  recoveryAmplitudeErrorPct: number;
  theoreticalPhaseScale: number; // cos(phi)
  squaringRecoveredFreqHz: number;
  costasFinalPhaseErrDeg: number;
}

export interface DsbScResult {
  t: Float64Array;
  rawMessage: Float64Array;
  message: Float64Array;
  carrier: Float64Array;
  transmitted: Float64Array; // s(t) = Ac * m(t) * cos(2pi fc t + phi_c)
  received: Float64Array; // r(t)
  noise: Float64Array;
  channelFreqsHz: Float64Array;
  channelResponseMag: Float64Array;
  localOscillator: Float64Array; // c_LO(t)
  productOutput: Float64Array; // 2 * r(t) * c_LO(t)
  lpfOutput: Float64Array; // Unnormalized LPF output: ~ Ac*A'c*g*m(t)*cos(2pi df t + phi)
  recoveredMessage: Float64Array; // Gain-normalized recovered m_hat(t) for direct comparison with m(t)

  // Spectra (double-sided & single-sided)
  spectrumMessage: SpectrumResult;
  spectrumTransmitted: SpectrumResult;
  spectrumReceived: SpectrumResult;
  spectrumRecovered: SpectrumResult;

  // Squaring-Loop Carrier Recovery
  squaredSignal: Float64Array; // r^2(t)
  spectrumSquared: SpectrumResult;
  squaringBpf2fc: Float64Array;
  squaringRecoveredCarrier: Float64Array;
  squaringRecoveredCarrierFlipped: Float64Array;

  // Costas-Loop Carrier Recovery
  costasInPhase: Float64Array;
  costasQuadrature: Float64Array;
  costasPhaseDetector: Float64Array;
  costasPhaseErrorDegTrace: Float64Array;
  costasRecoveredCarrier: Float64Array;

  metrics: DsbScMetrics;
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

export function evaluateDsbMessage(params: DsbScParams, t: number): number {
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
  }
}

function getMessageBandwidthHz(params: DsbScParams): number {
  if (params.rawMessageSamples && params.rawMessageSamples.length >= 4) {
    return Math.max(10, params.messageBandwidthHz ?? params.messageFrequency);
  }
  if (params.messageWaveform === 'composite') {
    return Math.max(params.messageFrequency, params.comp2Frequency);
  }
  return params.messageFrequency;
}

/**
 * Butterworth 2nd-order biquad cascade (zero-phase forward-backward or causal).
 * Using cascaded causal 2nd-order sections so filter order (2, 4, 6, 8) yields
 * genuine roll-off differences and realistic group behavior, with pre-settled padding
 * to avoid start-of-window zero-state spikes.
 */
function butterworthLowPass(
  signal: Float64Array,
  fs: number,
  cutoffHz: number,
  order: number
): Float64Array {
  const N = signal.length;
  const fc = Math.min(0.45 * fs, Math.max(5, cutoffHz));
  const stages = Math.max(1, Math.min(4, Math.round(order / 2)));
  const totalOrder = stages * 2;
  const K = Math.tan((Math.PI * fc) / fs);
  const K2 = K * K;

  let current = new Float64Array(signal);
  for (let s = 0; s < stages; s++) {
    const angle = (Math.PI * (2 * s + 1)) / (2 * totalOrder);
    const poleCos = Math.cos(angle);
    const norm = 1 / (1 + 2 * poleCos * K + K2);
    const b0 = K2 * norm;
    const b1 = 2 * b0;
    const b2 = b0;
    const a1 = 2 * (K2 - 1) * norm;
    const a2 = (1 - 2 * poleCos * K + K2) * norm;

    // Forward pass initialized at steady state of sample 0
    const fwd = new Float64Array(N);
    let x1 = current[0];
    let x2 = current[0];
    let y1 = current[0];
    let y2 = current[0];
    for (let n = 0; n < N; n++) {
      const x0 = current[n];
      const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
      fwd[n] = y0;
      x2 = x1;
      x1 = x0;
      y2 = y1;
      y1 = y0;
    }

    // Reverse pass for zero-phase distortionless recovery (total order = 2*totalOrder roll-off)
    const rev = new Float64Array(N);
    x1 = fwd[N - 1];
    x2 = fwd[N - 1];
    y1 = fwd[N - 1];
    y2 = fwd[N - 1];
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

function firBlackmanLowPass(
  signal: Float64Array,
  fs: number,
  cutoffHz: number,
  order: number
): Float64Array {
  const N = signal.length;
  const normFc = Math.min(0.45, Math.max(0.001, cutoffHz / fs));
  // Scale tap count with selected filter order (2..8 -> 25..145 half-order)
  const orderScale = Math.max(1, order / 2);
  const halfOrder = Math.min(
    Math.max(16, Math.round((1.4 * orderScale) / Math.max(0.015, normFc))),
    Math.max(24, Math.floor(N / 3))
  );
  const taps = 2 * halfOrder + 1;
  const kernel = new Float64Array(taps);

  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const m = i - halfOrder;
    const sinc = m === 0 ? 2 * normFc : Math.sin(2 * Math.PI * normFc * m) / (Math.PI * m);
    const w =
      0.42 -
      0.5 * Math.cos((2 * Math.PI * i) / (taps - 1)) +
      0.08 * Math.cos((4 * Math.PI * i) / (taps - 1));
    kernel[i] = sinc * w;
    sum += kernel[i];
  }
  for (let i = 0; i < taps; i++) kernel[i] /= sum;

  const out = new Float64Array(N);
  const reflect = (idx: number) => {
    if (N <= 1) return 0;
    let i = idx;
    while (i < 0 || i >= N) {
      if (i < 0) i = -i;
      if (i >= N) i = 2 * (N - 1) - i;
    }
    return i;
  };
  for (let n = 0; n < N; n++) {
    let acc = 0;
    for (let k = -halfOrder; k <= halfOrder; k++) {
      acc += signal[reflect(n - k)] * kernel[k + halfOrder];
    }
    out[n] = acc;
  }
  return out;
}

export function applySelectableLowPass(
  signal: Float64Array,
  fs: number,
  cutoffHz: number,
  order: number,
  type: DsbFilterType
): Float64Array {
  if (type === 'fir-blackman') {
    return firBlackmanLowPass(signal, fs, cutoffHz, order);
  }
  return butterworthLowPass(signal, fs, cutoffHz, order);
}

function bandPassFIR(
  signal: Float64Array,
  fs: number,
  lowHz: number,
  highHz: number
): Float64Array {
  const N = signal.length;
  const f1 = Math.max(1, lowHz) / fs;
  const f2 = Math.min(0.48 * fs, Math.max(lowHz + 2, highHz)) / fs;
  const halfOrder = Math.min(180, Math.max(32, Math.floor(N / 4)));
  const taps = 2 * halfOrder + 1;
  const kernel = new Float64Array(taps);

  for (let i = 0; i < taps; i++) {
    const m = i - halfOrder;
    const h2 = m === 0 ? 2 * f2 : Math.sin(2 * Math.PI * f2 * m) / (Math.PI * m);
    const h1 = m === 0 ? 2 * f1 : Math.sin(2 * Math.PI * f1 * m) / (Math.PI * m);
    const w = 0.54 - 0.46 * Math.cos((2 * Math.PI * i) / (taps - 1));
    kernel[i] = (h2 - h1) * w;
  }

  const out = new Float64Array(N);
  const reflect = (idx: number) => {
    if (N <= 1) return 0;
    let i = idx;
    while (i < 0 || i >= N) {
      if (i < 0) i = -i;
      if (i >= N) i = 2 * (N - 1) - i;
    }
    return i;
  };
  for (let n = 0; n < N; n++) {
    let acc = 0;
    for (let k = -halfOrder; k <= halfOrder; k++) {
      acc += signal[reflect(n - k)] * kernel[k + halfOrder];
    }
    out[n] = acc;
  }
  return out;
}

export function simulateDsbSc(params: DsbScParams): DsbScResult {
  const hasCustomMessage = Boolean(
    params.rawMessageSamples && params.rawMessageSamples.length >= 4
  );
  const W = getMessageBandwidthHz(params);
  const fc = Math.max(20, params.carrierFrequency);
  // Choose internal fs high enough so 2*fc (for squaring loop!) is well below Nyquist
  const fs = Math.max(12000, Math.ceil((12 * (fc + W)) / 1000) * 1000);
  const duration = Math.max(0.01, Math.min(0.5, params.durationSec));
  const N = Math.max(128, Math.round(fs * duration));

  const Ac = Math.max(0.1, params.carrierAmplitude);
  const phiC = (params.carrierPhaseDeg * Math.PI) / 180;

  const t = new Float64Array(N);
  const rawMessage = new Float64Array(N);
  let message = new Float64Array(N);
  const carrier = new Float64Array(N);
  const transmitted = new Float64Array(N);

  for (let n = 0; n < N; n++) {
    t[n] = n / fs;
  }

  if (hasCustomMessage && params.rawMessageSamples) {
    const resampled =
      params.rawMessageSampleRate && params.rawMessageSampleRate > 20
        ? resampleArrayToLength(params.rawMessageSamples, N)
        : resampleArrayToLength(params.rawMessageSamples, N);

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
  } else {
    for (let n = 0; n < N; n++) {
      const m = evaluateDsbMessage(params, t[n]);
      rawMessage[n] = m;
      message[n] = m;
    }
  }

  let sumMsgSq = 0;
  let sumTxSq = 0;
  for (let n = 0; n < N; n++) {
    const tn = t[n];
    const m = message[n];
    const c = Ac * Math.cos(2 * Math.PI * fc * tn + phiC);
    const s = m * c; // Ac * m(t) * cos(2*pi*fc*t + phi_c)
    carrier[n] = c;
    transmitted[n] = s;
    sumMsgSq += m * m;
    sumTxSq += s * s;
  }

  // Full Communication Channel: ideal bypass or gain + BW limit + phase distortion + freq selectivity + AWGN
  const channelOut = applyCommunicationChannel(transmitted, {
    mode: params.channelMode ?? 'impaired',
    gain: params.channelGain,
    noiseEnabled: params.noiseEnabled,
    snrDb: params.channelSnrDb,
    noiseSeed: params.noiseSeed,
    fs,
    isBaseband: false,
    centerFreqHz: fc,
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

  // Local Oscillator: c_LO(t) = A'c cos(2pi(fc + df)t + phi)
  const loAmp = Math.max(0.1, params.loAmplitude);
  const loFreq = fc + params.loFreqOffsetHz;
  const loPhaseRad = (params.loPhaseErrorDeg * Math.PI) / 180;

  const localOscillator = new Float64Array(N);
  const productOutput = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const tn = t[n];
    const lo = loAmp * Math.cos(2 * Math.PI * loFreq * tn + loPhaseRad);
    localOscillator[n] = lo;
    // Multiplier y_mix(t) = 2 * r(t) * c_LO(t)
    productOutput[n] = 2 * received[n] * lo;
  }

  // Low-Pass Filter
  const lpfOutput = applySelectableLowPass(
    productOutput,
    fs,
    params.lpfCutoffHz,
    params.lpfOrder,
    params.lpfType
  );

  // Gain-normalized recovered message m_hat(t) for direct comparison with m(t)
  const agcGain = params.agcEnabled === false ? 1 : effGain;
  const gainNorm = Math.max(1e-6, agcGain * Ac * loAmp);
  const recoveredMessage = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    recoveredMessage[n] = lpfOutput[n] / gainNorm;
  }

  // Spectra (zero-padded for sharp frequency reading)
  const targetFft = Math.min(16384, Math.max(2048, N * 4));
  const spectrumMessage = computeSpectrum(message, fs, params.windowType, targetFft);
  const spectrumTransmitted = computeSpectrum(transmitted, fs, params.windowType, targetFft);
  const spectrumReceived = computeSpectrum(received, fs, params.windowType, targetFft);
  const spectrumRecovered = computeSpectrum(recoveredMessage, fs, params.windowType, targetFft);

  // Spectral measurements on transmitted DSB-SC
  const searchHalf = Math.max(spectrumTransmitted.df * 3, Math.min(W * 0.35, 30));
  const carrierPeak = findDominantPeak(
    spectrumTransmitted,
    Math.max(0, fc - searchHalf * 0.4),
    fc + searchHalf * 0.4,
    false
  );
  // Residual carrier bin specifically closest to fc
  const fcBin = Math.round(fc / spectrumTransmitted.df);
  const residualCarrierV =
    fcBin >= 0 && fcBin < spectrumTransmitted.ampSingle.length
      ? spectrumTransmitted.ampSingle[fcBin]
      : carrierPeak.amplitudeV;

  const sidebandMinOffset = Math.max(spectrumTransmitted.df * 2.5, 10);
  const usbPeak = hasCustomMessage
    ? findDominantPeak(
        spectrumTransmitted,
        fc + sidebandMinOffset,
        fc + Math.max(sidebandMinOffset + 10, W * 1.15),
        false
      )
    : findDominantPeak(
        spectrumTransmitted,
        fc + params.messageFrequency - searchHalf,
        fc + params.messageFrequency + searchHalf,
        false
      );
  const lsbPeak = hasCustomMessage
    ? findDominantPeak(
        spectrumTransmitted,
        Math.max(0, fc - Math.max(sidebandMinOffset + 10, W * 1.15)),
        Math.max(5, fc - sidebandMinOffset),
        false
      )
    : findDominantPeak(
        spectrumTransmitted,
        Math.max(0, fc - params.messageFrequency - searchHalf),
        fc - params.messageFrequency + searchHalf,
        false
      );

  const sidebandRef = Math.max(usbPeak.amplitudeV, lsbPeak.amplitudeV, 1e-9);
  const carrierSuppressionDb =
    residualCarrierV > 1e-12 ? 20 * Math.log10(sidebandRef / residualCarrierV) : 120;

  // Measured DSB-SC occupied bandwidth (> 2% of peak within [fc - 1.5W, fc + 1.5W])
  const thresh = sidebandRef * 0.02;
  const bwLo = Math.max(0, fc - W * 1.6);
  const bwHi = fc + W * 1.6;
  let fMin = fc;
  let fMax = fc;
  for (let k = 1; k < spectrumTransmitted.freqsSingle.length; k++) {
    const f = spectrumTransmitted.freqsSingle[k];
    if (f < bwLo || f > bwHi) continue;
    if (spectrumTransmitted.ampSingle[k] >= thresh) {
      if (f < fMin) fMin = f;
      if (f > fMax) fMax = f;
    }
  }
  const measuredBandwidthHz = Math.max(0, fMax - fMin);

  // Squaring-Loop Carrier Recovery Demo
  const squaredSignal = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    squaredSignal[n] = received[n] * received[n];
  }
  const spectrumSquared = computeSpectrum(squaredSignal, fs, params.windowType, targetFft);
  const sqBpfWidth = Math.max(15, Math.min(fc * 0.25, W * 0.6));
  const squaringBpf2fc = bandPassFIR(squaredSignal, fs, 2 * fc - sqBpfWidth, 2 * fc + sqBpfWidth);

  // Extract unwrapped phase of 2*fc tone and divide by 2
  const hilb2fc = computeHilbertTransform(squaringBpf2fc);
  const squaringRecoveredCarrier = new Float64Array(N);
  const squaringRecoveredCarrierFlipped = new Float64Array(N);
  let prevPhi2 = Math.atan2(hilb2fc[0], squaringBpf2fc[0]);
  let unwrapped2 = prevPhi2;
  for (let n = 0; n < N; n++) {
    const phi2 = Math.atan2(hilb2fc[n], squaringBpf2fc[n]);
    let dPhi = phi2 - prevPhi2;
    while (dPhi > Math.PI) dPhi -= 2 * Math.PI;
    while (dPhi < -Math.PI) dPhi += 2 * Math.PI;
    unwrapped2 += dPhi;
    prevPhi2 = phi2;

    const halfPhi = unwrapped2 / 2;
    const cRec = Math.cos(halfPhi);
    squaringRecoveredCarrier[n] = params.squaringPhaseFlip180 ? -cRec : cRec;
    squaringRecoveredCarrierFlipped[n] = -cRec;
  }
  const sqPeak2fc = findDominantPeak(
    spectrumSquared,
    Math.max(10, 2 * fc - sqBpfWidth),
    2 * fc + sqBpfWidth,
    false
  );
  const squaringRecoveredFreqHz = sqPeak2fc.frequencyHz / 2;

  // Costas-Loop Carrier Recovery Demo
  const costasInPhase = new Float64Array(N);
  const costasQuadrature = new Float64Array(N);
  const costasPhaseDetector = new Float64Array(N);
  const costasPhaseErrorDegTrace = new Float64Array(N);
  const costasRecoveredCarrier = new Float64Array(N);

  const armCutoff = Math.min(fc * 0.35, Math.max(W * 2.5, 80));
  const armAlpha = Math.min(0.55, (2 * Math.PI * armCutoff) / fs);
  let iArm1 = 0;
  let iArm2 = 0;
  let qArm1 = 0;
  let qArm2 = 0;
  let vcoPhase = phiC + (params.costasInitPhaseDeg * Math.PI) / 180;
  let loopIntegrator = 0;

  const prx = Math.max(1e-6, channelOut.attenuatedSignalPowerW);
  const wn = 2 * Math.PI * 6 * Math.max(0.2, params.costasLoopGain);
  const zeta = 0.9;
  const kp = (2 * zeta * wn) / (2 * prx * fs);
  const ki = (wn * wn) / (2 * prx * fs * fs);
  const omega0 = (2 * Math.PI * fc) / fs;

  for (let n = 0; n < N; n++) {
    const refCarrierPhase = 2 * Math.PI * fc * t[n] + phiC;

    let phaseDiff = ((vcoPhase - refCarrierPhase) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
    if (phaseDiff > Math.PI) phaseDiff -= 2 * Math.PI;
    costasPhaseErrorDegTrace[n] = (phaseDiff * 180) / Math.PI;

    const cI = Math.cos(vcoPhase);
    const cQ = -Math.sin(vcoPhase);
    costasRecoveredCarrier[n] = cI;

    const mixI = 2 * received[n] * cI;
    const mixQ = 2 * received[n] * cQ;
    iArm1 += armAlpha * (mixI - iArm1);
    iArm2 += armAlpha * (iArm1 - iArm2);
    qArm1 += armAlpha * (mixQ - qArm1);
    qArm2 += armAlpha * (qArm1 - qArm2);

    const err = iArm2 * qArm2;
    loopIntegrator += ki * err;
    const deltaTheta = omega0 + kp * err + loopIntegrator;
    vcoPhase += deltaTheta;

    costasInPhase[n] = iArm2 / Math.max(1e-6, params.channelGain * Ac);
    costasQuadrature[n] = qArm2 / Math.max(1e-6, params.channelGain * Ac);
    costasPhaseDetector[n] = err;
  }

  // Quality & Error Metrics comparing original m(t) vs gain-normalized recoveredMessage
  const skip = hasCustomMessage
    ? Math.floor(N * 0.04)
    : Math.min(Math.floor(N * 0.08), Math.round(fs / Math.max(1, params.messageFrequency)));
  const count = Math.max(1, N - 2 * skip);
  let sumErrSq = 0;
  let sumM = 0;
  let sumR = 0;
  let peakRef = 0;
  let peakRec = 0;

  for (let n = skip; n < N - skip; n++) {
    const m = message[n];
    const r = recoveredMessage[n];
    const d = r - m;
    sumErrSq += d * d;
    sumM += m;
    sumR += r;
    if (Math.abs(m) > peakRef) peakRef = Math.abs(m);
    if (Math.abs(r) > peakRec) peakRec = Math.abs(r);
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
  const measuredTxPowerW = sumTxSq / N;
  let theoreticalMessagePowerW = measuredMessagePowerW;
  if (!hasCustomMessage) {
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
  const theoreticalTxPowerW = ((Ac * Ac) / 2) * theoreticalMessagePowerW;

  const recoveredSnrDb =
    mseV2 > 1e-15 && measuredMessagePowerW > 0
      ? 10 * Math.log10(measuredMessagePowerW / mseV2)
      : 100;

  const recoveryAmplitudeErrorV = Math.abs(peakRec - peakRef);
  const recoveryAmplitudeErrorPct = peakRef > 1e-9 ? (recoveryAmplitudeErrorV / peakRef) * 100 : 0;

  return {
    t,
    rawMessage,
    message,
    carrier,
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
    spectrumTransmitted,
    spectrumReceived,
    spectrumRecovered,
    squaredSignal,
    spectrumSquared,
    squaringBpf2fc,
    squaringRecoveredCarrier,
    squaringRecoveredCarrierFlipped,
    costasInPhase,
    costasQuadrature,
    costasPhaseDetector,
    costasPhaseErrorDegTrace,
    costasRecoveredCarrier,
    metrics: {
      sampleRateHz: fs,
      sampleCount: N,
      messageBandwidthHz: W,
      transmittedBandwidthHz: 2 * W,
      measuredBandwidthHz,
      carrierFrequencyHz: fc,
      usbRangeHz: [fc, fc + W],
      lsbRangeHz: [Math.max(0, fc - W), fc],
      measuredUsbPeakV: usbPeak.amplitudeV,
      measuredLsbPeakV: lsbPeak.amplitudeV,
      residualCarrierV,
      carrierSuppressionDb,
      theoreticalMessagePowerW,
      measuredMessagePowerW,
      theoreticalTxPowerW,
      measuredTxPowerW,
      receivedPowerW: channelOut.attenuatedSignalPowerW + channelOut.noisePowerW,
      noisePowerW: channelOut.noisePowerW,
      channelEffectiveBandwidthHz: channelOut.effectiveBandwidthHz,
      channelSnrDb: channelOut.measuredSnrDb,
      recoveredSnrDb,
      mseV2,
      rmseV,
      correlation,
      recoveryAmplitudeErrorV,
      recoveryAmplitudeErrorPct,
      theoreticalPhaseScale: Math.cos(loPhaseRad),
      squaringRecoveredFreqHz,
      costasFinalPhaseErrDeg: costasPhaseErrorDegTrace[N - 1],
    },
  };
}

export interface DsbAudioPlaybackResult {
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
 * End-to-end DSB-SC audio transmission & coherent recovery over up to 2.0 s
 * for direct listening and SNR/MSE comparison.
 */
export function simulateDsbScAudioPlayback(
  audioSamples: Float32Array | Float64Array,
  sourceSampleRate: number,
  options: {
    carrierAmplitude: number;
    carrierFrequency: number;
    messageBandwidthHz: number;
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
): DsbAudioPlaybackResult {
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

  // Scale carrier into an RF band suited to baseband audio while keeping oversampling reasonable
  const fc = Math.max(W + 2500, options.carrierFrequency);
  const oversample = Math.max(4, Math.ceil((4.2 * (fc + W)) / basebandRate));
  const rfRate = oversample * basebandRate;
  const mRf = resampleSignal(mBaseband, basebandRate, rfRate, W);
  const N_rf = mRf.length;

  const Ac = Math.max(0.1, options.carrierAmplitude);
  const transmitted = new Float64Array(N_rf);
  for (let n = 0; n < N_rf; n++) {
    const tn = n / rfRate;
    transmitted[n] = Ac * mRf[n] * Math.cos(2 * Math.PI * fc * tn);
  }

  let txPhaseDisturbed: Float64Array = transmitted;
  if (Math.abs(options.channelPhaseDisturbanceDeg) > 1e-6) {
    const thetaRad = (options.channelPhaseDisturbanceDeg * Math.PI) / 180;
    const hilbTx = computeHilbertTransform(transmitted);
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

  const gainNorm = Math.max(1e-6, g * Ac * loAmp);
  for (let n = 0; n < N_rf; n++) {
    lpOut[n] /= gainNorm;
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

export interface DsbVideoFrameResult {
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
 * Full-frame DSB-SC video scanline transmission and coherent reconstruction.
 * Each frame row is zero-meaned, modulated with DSB-SC s(t) = Ac*m(t)*cos(2pi*fc*t),
 * passed through gain + phase disturbance + AWGN, and coherently demodulated.
 */
export function simulateDsbScVideoFrame(
  frame: ExtractedVideoFrameData,
  component: 'luminance' | 'rgb',
  options: {
    carrierAmplitude: number;
    carrierFrequency: number;
    messageBandwidthHz: number;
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
): DsbVideoFrameResult {
  const { width, height, rgba } = frame;
  const totalPixels = width * height;
  const scanDur = Math.max(0.05, options.scanDurationSec ?? 0.25);

  const Ac = Math.max(0.1, options.carrierAmplitude);
  const fc = Math.max(100, options.carrierFrequency);
  const W = Math.min(fc * 0.45, Math.max(15, options.messageBandwidthHz));

  const rfFs = Math.max(4000, Math.ceil((5 * fc) / 500) * 500);
  const samplesPerRow = Math.max(128, Math.round(rfFs * scanDur));
  const loAmp = Math.max(0.1, options.loAmplitude);
  const loPhaseRad = (options.loPhaseErrorDeg * Math.PI) / 180;
  const loFreq = fc + options.loFreqOffsetHz;
  const lpfCutoff = Math.min(fc * 0.75, Math.max(15, options.lpfCutoffHz));
  const g = Math.max(0.01, options.channelGain);
  const gainNorm = Math.max(1e-6, g * Ac * loAmp);
  const thetaRad = (options.channelPhaseDisturbanceDeg * Math.PI) / 180;
  const hasPhaseDist = Math.abs(options.channelPhaseDisturbanceDeg) > 1e-6;
  const cosT = Math.cos(thetaRad);
  const sinT = Math.sin(thetaRad);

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

      const txRow = new Float64Array(samplesPerRow);
      for (let n = 0; n < samplesPerRow; n++) {
        const tn = n / rfFs;
        txRow[n] = Ac * mRfFiltered[n] * Math.cos(2 * Math.PI * fc * tn);
      }

      let txDist: Float64Array = txRow;
      if (hasPhaseDist) {
        const hilb = computeHilbertTransform(txRow);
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
      for (let n = 0; n < samplesPerRow; n++) lpOut[n] /= gainNorm;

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

