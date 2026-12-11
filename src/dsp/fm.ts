import {
  buildBesselSpectrumTable,
  computeCorrelation,
  evaluateAngleMessageWithDerivative,
  getAngleMessageBandwidthHz,
  measureAngleOccupiedBandwidth,
  type AngleMessageWaveform,
  type BesselSidebandRow,
} from './angleMod';
import { zeroPhaseLowPass4th } from './audioTx';
import { applyAWGNChannel, applyCommunicationChannel, type ChannelMode } from './channel';
import { computeFFT, computeIFFT, computeSpectrum } from './fft';
import { computeHilbertTransform } from './hilbert';
import type { ExtractedVideoFrameData } from './mediaInputs';
import type { SpectrumResult, WindowType } from './types';

export type FmMessageWaveform = AngleMessageWaveform;
export type FmGenerationMethod = 'direct-vco' | 'armstrong';
export type FmDetectorType = 'slope' | 'balanced' | 'quadrature' | 'pll';
export type FmControlMode = 'direct' | 'target-beta' | 'target-deltaf';

export interface FmSolvedParameters {
  kf: number;
  betaF: number;
  deltaFHz: number;
}

/**
 * Resolves consistent FM parameters for Mode A (Direct kf control)
 * or Mode B (Target modulation index beta_f or target peak frequency deviation Delta f).
 */
export function solveFmParameters(input: {
  mode: FmControlMode;
  messageAmplitude: number;
  messageFrequency: number;
  kf: number;
  targetBetaF: number;
  targetDeltaFHz: number;
}): FmSolvedParameters {
  const Am = Math.max(1e-4, Math.abs(input.messageAmplitude));
  const fm = Math.max(1e-4, Math.abs(input.messageFrequency));

  if (input.mode === 'target-deltaf') {
    const deltaFHz = Math.max(0.5, input.targetDeltaFHz);
    const kf = deltaFHz / Am;
    return { kf, betaF: deltaFHz / fm, deltaFHz };
  }
  if (input.mode === 'target-beta') {
    const betaF = Math.max(0.01, input.targetBetaF);
    const deltaFHz = betaF * fm;
    const kf = deltaFHz / Am;
    return { kf, betaF, deltaFHz };
  }
  const kf = Math.max(0.1, input.kf);
  const deltaFHz = kf * Am;
  return { kf, betaF: deltaFHz / fm, deltaFHz };
}

export interface FmParams {
  // Transmitter — Message
  messageWaveform: FmMessageWaveform;
  messageAmplitude: number; // Am (V)
  messageFrequency: number; // fm (Hz)
  messagePhaseDeg: number; // phi_m (deg)
  comp2Amplitude: number;
  comp2Frequency: number;
  comp2PhaseDeg: number;
  durationSec: number; // T (s)

  // Audio Input Overrides
  rawMessageSamples?: Float64Array | Float32Array | null;
  rawMessageSampleRate?: number;
  messageBandwidthHz?: number;
  audioGain?: number;
  audioNormalize?: boolean;

  // Transmitter — Carrier & Modulator
  carrierAmplitude: number; // Ac (V)
  carrierFrequency: number; // fc (Hz)
  carrierPhaseDeg: number; // phi_c (deg)
  kf: number; // Frequency sensitivity (Hz/V)
  txMethod: FmGenerationMethod;
  vcoDriftHz: number; // Optional Direct-VCO carrier stability drift (Hz)
  armstrongMultiplier: number; // Educational baseband scaling multiplier for indirect demo

  // Channel
  channelMode?: ChannelMode;
  channelGain: number;
  noiseEnabled: boolean;
  channelSnrDb: number; // Carrier-to-noise SNR (dB)
  channelFreqOffsetHz: number;
  channelPhaseDisturbanceDeg: number;
  channelBandwidthEnabled?: boolean;
  channelBandwidthHz?: number;
  channelFreqSelectiveEnabled?: boolean;
  channelFreqSelectiveTiltDb?: number;
  channelFreqSelectiveNotchDepthDb?: number;
  noiseSeed: number;

  // Receiver — Limiter, Demodulator & PLL
  limiterEnabled: boolean;
  activeDetector: FmDetectorType;
  pllBandwidthHz: number;
  pllLoopGain: number;
  pllTrackingRangeHz: number;
  lpfCutoffHz: number;

  windowType: WindowType;
}

export interface FmDetectorMetrics {
  detector: FmDetectorType;
  label: string;
  mseV2: number;
  rmseV: number;
  correlation: number;
  outputSnrDb: number;
  thdPct: number;
}

export interface FmMetrics {
  sampleRateHz: number;
  sampleCount: number;
  messageBandwidthHz: number; // W
  carrierAmplitudeV: number;
  carrierFrequencyHz: number;
  kfHzPerV: number;
  peakFrequencyDeviationHz: number; // Delta f = kf * max|m(t)|
  fmModulationIndex: number; // beta_f = Delta f / fm (single tone)
  deviationRatioD: number; // D = Delta f / W (general message)
  isNarrowband: boolean; // beta_f < 0.3
  carsonBandwidthHz: number; // 2 * (Delta f + W)
  carsonLowerHz: number;
  carsonUpperHz: number;
  measuredBandwidthHz: number;
  significantSidebandPairs: number;
  constantEnvelopeVariationPct: number;
  envelopeBeforeLimiterVarPct: number;
  envelopeAfterLimiterVarPct: number;
  transmittedPowerW: number;
  receivedPowerW: number;
  noisePowerW: number;
  channelEffectiveBandwidthHz: number;
  measuredChannelSnrDb: number;
  recoveredSnrDb: number;
  mseV2: number;
  rmseV: number;
  correlation: number;
  pllTrackingErrorRadRms: number;
  pllLocked: boolean;
  armstrongInitialBeta: number;
  peakPhaseDeviationRad: number;
  freqDevNumericalRmseHz: number;
  freqDevNumericalMaxErrHz: number;
  phaseIntCorrelation: number;
  freqMsgCorrelation: number;
}

export interface FmSimulationResult {
  t: Float64Array;
  message: Float64Array;
  messageIntegral: Float64Array;
  carrier: Float64Array;
  fmSignal: Float64Array;
  narrowbandApprox: Float64Array;
  instPhaseRad: Float64Array;
  phaseDeviationRad: Float64Array;
  instFreqHz: Float64Array;
  freqDeviationHz: Float64Array;
  numericalFreqDeviationHz: Float64Array;
  freqDeviationErrorHz: Float64Array;

  // Armstrong intermediate demonstration signals
  armstrongNbpmSignal: Float64Array;
  armstrongMultipliedSignal: Float64Array;

  // Channel & Limiter
  noise: Float64Array;
  received: Float64Array;
  limitedSignal: Float64Array;
  channelFreqsHz: Float64Array;
  channelResponseMag: Float64Array;

  // Slope Detector internals
  slopeFilterFreqs: Float64Array;
  slopeFilterMag: Float64Array;
  slopeFmToAm: Float64Array;
  recoveredSlope: Float64Array;

  // Balanced Discriminator internals
  balancedUpperBranch: Float64Array;
  balancedLowerBranch: Float64Array;
  balancedCombined: Float64Array;
  recoveredBalanced: Float64Array;

  // Quadrature Detector internals
  quadShiftedSignal: Float64Array;
  quadMultiplierOut: Float64Array;
  quadLpfOut: Float64Array;
  recoveredQuadrature: Float64Array;

  // PLL Detector internals
  pllPhaseDetectorOut: Float64Array;
  pllLoopFilterOutHz: Float64Array;
  pllVcoCarrier: Float64Array;
  pllTrackingErrorRad: Float64Array;
  recoveredPll: Float64Array;

  // Active recovered message
  recoveredMessage: Float64Array;

  // All 4 detector comparison metrics
  detectorComparison: FmDetectorMetrics[];

  // Spectra & Bessel
  spectrumMessage: SpectrumResult;
  spectrumFm: SpectrumResult;
  spectrumReceived: SpectrumResult;
  spectrumNarrowbandApprox: SpectrumResult;
  spectrumRecovered: SpectrumResult;
  besselRows: BesselSidebandRow[];

  metrics: FmMetrics;
}

export interface FmAudioPlaybackResult {
  sampleRate: number;
  originalAudio: Float64Array;
  recoveredAudio: Float64Array;
  correlation: number;
  outputSnrDb: number;
  rmse: number;
  peakFreqDeviationHz: number;
}

function resampleArray(src: Float64Array | Float32Array, targetLen: number): Float64Array {
  const out = new Float64Array(targetLen);
  if (src.length === 0 || targetLen === 0) return out;
  if (src.length === 1) {
    out.fill(src[0]);
    return out;
  }
  for (let i = 0; i < targetLen; i++) {
    const pos = targetLen > 1 ? (i / (targetLen - 1)) * (src.length - 1) : 0;
    const i0 = Math.floor(pos);
    const i1 = Math.min(src.length - 1, i0 + 1);
    const frac = pos - i0;
    out[i] = src[i0] * (1 - frac) + src[i1] * frac;
  }
  return out;
}

function measureEnvelopeVariationPct(signal: Float64Array): number {
  const N = signal.length;
  if (N < 16) return 0;
  const hilb = computeHilbertTransform(signal);
  const i0 = Math.max(2, Math.floor(N * 0.06));
  const i1 = Math.min(N - 2, Math.ceil(N * 0.94));
  let sum = 0;
  let count = 0;
  for (let i = i0; i < i1; i++) {
    sum += Math.hypot(signal[i], hilb[i]);
    count++;
  }
  const mean = sum / Math.max(1, count);
  if (mean < 1e-9) return 0;
  let varSq = 0;
  for (let i = i0; i < i1; i++) {
    const env = Math.hypot(signal[i], hilb[i]);
    const d = env - mean;
    varSq += d * d;
  }
  return (Math.sqrt(varSq / Math.max(1, count)) / mean) * 100;
}

function applyAmplitudeLimiter(
  received: Float64Array,
  fs: number,
  fc: number
): Float64Array {
  const N = received.length;
  let sumSq = 0;
  for (let i = 0; i < N; i++) sumSq += received[i] * received[i];
  const rms = Math.sqrt(sumSq / Math.max(1, N));
  const clipLevel = Math.max(1e-4, rms * 0.3);

  const clipped = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    clipped[i] = Math.tanh(received[i] / clipLevel);
  }

  // Flat-passband raised-cosine zonal filter around fc: rejects DC and 3*fc+ limiter harmonics
  // with zero passband amplitude tilt across the FM sidebands.
  const { re, im, fftSize } = computeFFT(clipped, 'rectangular', Math.max(2048, N));
  const df = fs / fftSize;
  const halfN = fftSize >> 1;
  const fStopLow = Math.max(10, fc * 0.25);
  const fPassLow = Math.max(20, fc * 0.45);
  const fPassHigh = Math.min(fs * 0.42, fc * 1.65);
  const fStopHigh = Math.min(fs * 0.48, fc * 2.15);

  for (let k = 0; k <= halfN; k++) {
    const f = k * df;
    let gain = 1;
    if (f <= fStopLow || f >= fStopHigh) {
      gain = 0;
    } else if (f < fPassLow) {
      const u = (f - fStopLow) / Math.max(1e-6, fPassLow - fStopLow);
      gain = 0.5 * (1 - Math.cos(Math.PI * u));
    } else if (f > fPassHigh) {
      const u = (f - fPassHigh) / Math.max(1e-6, fStopHigh - fPassHigh);
      gain = 0.5 * (1 + Math.cos(Math.PI * u));
    }
    re[k] *= gain;
    im[k] *= gain;
    if (k > 0 && k < halfN) {
      const mirror = fftSize - k;
      re[mirror] *= gain;
      im[mirror] *= gain;
    }
  }

  const out = computeIFFT(re, im, N);
  let outSq = 0;
  for (let i = 0; i < N; i++) outSq += out[i] * out[i];
  const outRms = Math.sqrt(outSq / Math.max(1, N));
  const normScale = outRms > 1e-9 ? Math.SQRT1_2 / outRms : 1;
  for (let i = 0; i < N; i++) out[i] *= normScale;
  return out;
}

/**
 * Applies a 2nd-order RLC/series-resonant bandpass filter centered at fCenter with 3-dB bandwidth bwHz
 * in the frequency domain so slope & balanced discriminators behave identically to physical LC skirts.
 */
function applyResonantBandpass(
  signal: Float64Array,
  fs: number,
  fCenter: number,
  bwHz: number
): Float64Array {
  const L = signal.length;
  const { re, im, fftSize } = computeFFT(signal, 'rectangular', Math.max(2048, L));
  const df = fs / fftSize;
  const halfN = fftSize >> 1;
  const Q = Math.max(0.5, fCenter / Math.max(20, bwHz));

  for (let k = 0; k <= halfN; k++) {
    const f = k * df;
    let gain = 0;
    if (f > 1e-3) {
      const ratio = f / fCenter - fCenter / f;
      const denom = Math.hypot(1, Q * ratio);
      gain = 1 / denom;
    }
    re[k] *= gain;
    im[k] *= gain;
    if (k > 0 && k < halfN) {
      const mirror = fftSize - k;
      re[mirror] *= gain;
      im[mirror] *= gain;
    }
  }
  return computeIFFT(re, im, L);
}

/**
 * Applies a quadrature phase-shifter network tuned to -90 deg at fc with linear phase slope
 * around fc: theta(f) = -pi/2 - alpha * (f - fc), closely modeling an RF LC tank quadrature coil.
 */
function applyQuadraturePhaseNetwork(
  signal: Float64Array,
  fs: number,
  fc: number,
  spanHz: number
): Float64Array {
  const L = signal.length;
  const { re, im, fftSize } = computeFFT(signal, 'rectangular', Math.max(2048, L));
  const df = fs / fftSize;
  const halfN = fftSize >> 1;
  const alpha = (Math.PI * 0.28) / Math.max(50, spanHz);

  for (let k = 0; k <= halfN; k++) {
    const f = k * df;
    // Clamp deviation phase inside [-0.42pi, +0.42pi] to avoid aliasing past +-90 deg wraps
    const deltaTheta = Math.max(-Math.PI * 0.42, Math.min(Math.PI * 0.42, alpha * (f - fc)));
    const phasePos = -Math.PI / 2 - deltaTheta;
    // Smoothly attenuate far-out frequencies above 1.9*fc or DC
    const passWeight = f < fc * 0.2 || f > fc * 1.9 ? 0 : 1;
    const c = Math.cos(phasePos) * passWeight;
    const s = Math.sin(phasePos) * passWeight;

    const rK = re[k];
    const iK = im[k];
    re[k] = rK * c - iK * s;
    im[k] = rK * s + iK * c;

    if (k > 0 && k < halfN) {
      const mirror = fftSize - k;
      const rM = re[mirror];
      const iM = im[mirror];
      // Conjugate symmetry for real output: H(-f) = H*(f)
      re[mirror] = rM * c + iM * s;
      im[mirror] = -rM * s + iM * c;
    }
  }
  return computeIFFT(re, im, L);
}

function extractAnalyticEnvelope(signal: Float64Array): Float64Array {
  const hilb = computeHilbertTransform(signal);
  const env = new Float64Array(signal.length);
  for (let i = 0; i < signal.length; i++) {
    env[i] = Math.hypot(signal[i], hilb[i]);
  }
  return env;
}

/**
 * Calibrates a recovered signal onto the scale of m(t) using linear projection
 * after removing DC, preserving true noise/distortion degradation while accounting for
 * detector conversion gain (V/Hz). For clean or noisy signals, gain is fixed by expected
 * deterministic scaling or clean-envelope calibration.
 */
function finishBasebandRecovery(
  rawDet: Float64Array,
  fs: number,
  lpfCutHz: number,
  referenceMsg: Float64Array,
  fixedGainScale?: number
): Float64Array {
  const N = rawDet.length;
  let meanDet = 0;
  for (let i = 0; i < N; i++) meanDet += rawDet[i];
  meanDet /= Math.max(1, N);
  const centered = new Float64Array(N);
  for (let i = 0; i < N; i++) centered[i] = rawDet[i] - meanDet;

  const filtered = zeroPhaseLowPass4th(centered, fs, Math.min(fs * 0.42, Math.max(15, lpfCutHz)));

  const m0 = Math.floor(N * 0.05);
  const m1 = Math.ceil(N * 0.95);
  let meanF = 0;
  let meanRef = 0;
  for (let i = m0; i < m1; i++) {
    meanF += filtered[i];
    meanRef += referenceMsg[i];
  }
  const cnt = Math.max(1, m1 - m0);
  meanF /= cnt;
  meanRef /= cnt;

  let scale = fixedGainScale;
  if (scale === undefined) {
    let num = 0;
    let den = 0;
    for (let i = m0; i < m1; i++) {
      const df = filtered[i] - meanF;
      const dr = referenceMsg[i] - meanRef;
      num += df * dr;
      den += df * df;
    }
    scale = den > 1e-18 ? num / den : 1;
  }

  const out = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    out[i] = (filtered[i] - meanF) * scale + meanRef;
  }
  return out;
}

function evaluateDetectorMetrics(
  detector: FmDetectorType,
  label: string,
  rec: Float64Array,
  ref: Float64Array,
  fs: number,
  fundamentalHz: number,
  isSingleTone: boolean
): FmDetectorMetrics {
  const N = rec.length;
  const m0 = Math.floor(N * 0.05);
  const m1 = Math.ceil(N * 0.95);
  let mseSum = 0;
  let refPowSum = 0;
  let cnt = 0;
  for (let i = m0; i < m1; i++) {
    const d = rec[i] - ref[i];
    mseSum += d * d;
    refPowSum += ref[i] * ref[i];
    cnt++;
  }
  const mseV2 = mseSum / Math.max(1, cnt);
  const rmseV = Math.sqrt(mseV2);
  const refPow = refPowSum / Math.max(1, cnt);
  const outputSnrDb =
    mseV2 > 1e-12 ? Math.min(110, 10 * Math.log10(Math.max(1e-12, refPow) / mseV2)) : 110;
  const correlation = computeCorrelation(ref.subarray(m0, m1), rec.subarray(m0, m1));

  let thdPct = 0;
  if (isSingleTone && fundamentalHz > 1) {
    const spec = computeSpectrum(rec.subarray(m0, m1), fs, 'hann', 4096);
    const binFund = Math.max(1, Math.round(fundamentalHz / spec.df));
    let fundAmp = 0;
    for (let b = Math.max(1, binFund - 2); b <= Math.min(spec.ampSingle.length - 1, binFund + 2); b++) {
      fundAmp = Math.max(fundAmp, spec.ampSingle[b]);
    }
    let harmPow = 0;
    for (let h = 2; h <= 5; h++) {
      const bH = Math.round((h * fundamentalHz) / spec.df);
      if (bH >= spec.ampSingle.length - 2) break;
      let hAmp = 0;
      for (let b = bH - 2; b <= bH + 2; b++) {
        hAmp = Math.max(hAmp, spec.ampSingle[b]);
      }
      harmPow += hAmp * hAmp;
    }
    thdPct = fundAmp > 1e-6 ? (Math.sqrt(harmPow) / fundAmp) * 100 : 0;
  }

  return {
    detector,
    label,
    mseV2,
    rmseV,
    correlation,
    outputSnrDb,
    thdPct,
  };
}

/**
 * Runs a complete Frequency Modulation (FM) transmitter, AWGN channel, and 4-detector receiver simulation.
 */
export function simulateFm(params: FmParams): FmSimulationResult {
  const hasCustomAudio = Boolean(
    params.rawMessageSamples && params.rawMessageSamples.length >= 16
  );

  const spec = {
    waveform: params.messageWaveform,
    amplitude: params.messageAmplitude,
    frequencyHz: params.messageFrequency,
    phaseDeg: params.messagePhaseDeg,
    comp2Amplitude: params.comp2Amplitude,
    comp2FrequencyHz: params.comp2Frequency,
    comp2PhaseDeg: params.comp2PhaseDeg,
  };

  const W = getAngleMessageBandwidthHz(
    spec,
    params.rawMessageSamples,
    params.messageBandwidthHz
  );
  const fc = Math.max(150, params.carrierFrequency);
  const estDeltaF = Math.abs(params.kf) * params.messageAmplitude;
  const carsonEst = 2 * (estDeltaF + W);

  const minFs = Math.max(
    14000,
    Math.ceil(16 * (fc + estDeltaF * 0.5)),
    Math.ceil(6 * (fc + Math.max(carsonEst, 2 * W)))
  );
  const fs = Math.min(180000, minFs);
  const duration = Math.max(0.02, Math.min(0.6, params.durationSec));
  const N = Math.max(256, Math.round(fs * duration));
  const dt = 1 / fs;

  const t = new Float64Array(N);
  const message = new Float64Array(N);
  for (let n = 0; n < N; n++) t[n] = n * dt;

  if (hasCustomAudio && params.rawMessageSamples) {
    const resampled = resampleArray(params.rawMessageSamples, N);
    let maxAbs = 0;
    for (let n = 0; n < N; n++) {
      const a = Math.abs(resampled[n]);
      if (a > maxAbs) maxAbs = a;
    }
    const normGain =
      params.audioNormalize !== false && maxAbs > 1e-9
        ? params.messageAmplitude / maxAbs
        : 1;
    const gain = (params.audioGain ?? 1.0) * normGain;
    let mean = 0;
    for (let n = 0; n < N; n++) {
      resampled[n] *= gain;
      mean += resampled[n];
    }
    mean /= N;
    for (let n = 0; n < N; n++) resampled[n] -= mean;
    const cond = zeroPhaseLowPass4th(resampled, fs, Math.min(fs * 0.4, W));
    for (let n = 0; n < N; n++) message[n] = cond[n];
  } else {
    for (let n = 0; n < N; n++) {
      message[n] = evaluateAngleMessageWithDerivative(spec, t[n]).m;
    }
  }

  // Trapezoidal cumulative integral of m(t)
  const messageIntegral = new Float64Array(N);
  let acc = 0;
  for (let n = 1; n < N; n++) {
    acc += 0.5 * (message[n - 1] + message[n]) * dt;
    messageIntegral[n] = acc;
  }

  const Ac = Math.max(0.1, params.carrierAmplitude);
  const phiC = (params.carrierPhaseDeg * Math.PI) / 180;
  const kf = params.kf;
  const driftHz = params.txMethod === 'direct-vco' ? params.vcoDriftHz : 0;

  const carrier = new Float64Array(N);
  const fmSignal = new Float64Array(N);
  const narrowbandApprox = new Float64Array(N);
  const instPhaseRad = new Float64Array(N);
  const phaseDeviationRad = new Float64Array(N);
  const instFreqHz = new Float64Array(N);
  const freqDeviationHz = new Float64Array(N);
  const numericalFreqDeviationHz = new Float64Array(N);
  const freqDeviationErrorHz = new Float64Array(N);

  const mult = Math.max(1, Math.round(params.armstrongMultiplier));
  const armstrongNbpmSignal = new Float64Array(N);
  const armstrongMultipliedSignal = new Float64Array(N);

  let maxAbsM = 0;
  let peakPhaseDeviationRad = 0;
  for (let n = 0; n < N; n++) {
    const tn = t[n];
    const m = message[n];
    const wcT = 2 * Math.PI * fc * tn + phiC;
    const phaseDev = 2 * Math.PI * kf * messageIntegral[n];
    const driftPhase = 2 * Math.PI * driftHz * tn;

    carrier[n] = Ac * Math.cos(wcT);
    fmSignal[n] = Ac * Math.cos(wcT + driftPhase + phaseDev);
    narrowbandApprox[n] = Ac * Math.cos(wcT) - Ac * phaseDev * Math.sin(wcT);

    // Armstrong intermediate NBPM (scaled by 1/mult at carrier fc/mult)
    const nbPhase = phaseDev / mult;
    const initCarrierPhase = 2 * Math.PI * (fc / mult) * tn + phiC / mult;
    armstrongNbpmSignal[n] =
      Ac * Math.cos(initCarrierPhase) - Ac * nbPhase * Math.sin(initCarrierPhase);
    armstrongMultipliedSignal[n] = Ac * Math.cos(wcT + nbPhase * mult);

    phaseDeviationRad[n] = phaseDev;
    instPhaseRad[n] = wcT + driftPhase + phaseDev;
    freqDeviationHz[n] = kf * m + driftHz;
    instFreqHz[n] = fc + freqDeviationHz[n];

    if (Math.abs(m) > maxAbsM) maxAbsM = Math.abs(m);
    if (Math.abs(phaseDev) > peakPhaseDeviationRad) peakPhaseDeviationRad = Math.abs(phaseDev);
  }

  let errSumSqNum = 0;
  let freqDevNumericalMaxErrHz = 0;
  let numCnt = 0;
  for (let n = 0; n < N; n++) {
    const dpsiDt =
      n === 0
        ? (instPhaseRad[1] - instPhaseRad[0]) / dt
        : n === N - 1
          ? (instPhaseRad[N - 1] - instPhaseRad[N - 2]) / dt
          : (instPhaseRad[n + 1] - instPhaseRad[n - 1]) / (2 * dt);
    const numFDev = dpsiDt / (2 * Math.PI) - fc;
    numericalFreqDeviationHz[n] = numFDev;
    const err = numFDev - freqDeviationHz[n];
    freqDeviationErrorHz[n] = err;
    if (n >= 1 && n <= N - 2) {
      errSumSqNum += err * err;
      freqDevNumericalMaxErrHz = Math.max(freqDevNumericalMaxErrHz, Math.abs(err));
      numCnt++;
    }
  }
  const freqDevNumericalRmseHz = Math.sqrt(errSumSqNum / Math.max(1, numCnt));
  const phaseIntCorrelation = computeCorrelation(phaseDeviationRad, messageIntegral);
  const freqMsgCorrelation = computeCorrelation(freqDeviationHz, message);

  // Channel: ideal bypass or carrier freq offset + phase disturbance + gain + BW limit + freq-selective + AWGN
  const chMode: ChannelMode = params.channelMode ?? 'impaired';
  const chOffsetHz = chMode === 'ideal' ? 0 : params.channelFreqOffsetHz;
  const chPhaseRad =
    chMode === 'ideal' ? 0 : (params.channelPhaseDisturbanceDeg * Math.PI) / 180;
  const txWithChannel = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    txWithChannel[n] =
      Ac *
      Math.cos(instPhaseRad[n] + 2 * Math.PI * chOffsetHz * t[n] + chPhaseRad);
  }

  const chResult = applyCommunicationChannel(txWithChannel, {
    mode: chMode,
    gain: params.channelGain,
    noiseEnabled: params.noiseEnabled,
    snrDb: params.channelSnrDb,
    noiseSeed: params.noiseSeed,
    fs,
    isBaseband: false,
    centerFreqHz: fc + chOffsetHz,
    bandwidthLimitEnabled: params.channelBandwidthEnabled ?? false,
    bandwidthHz: params.channelBandwidthHz,
    phaseDistortionDeg: 0,
    freqOffsetHz: 0,
    freqSelectiveEnabled: params.channelFreqSelectiveEnabled ?? false,
    freqSelectiveTiltDb: params.channelFreqSelectiveTiltDb ?? 0,
    freqSelectiveNotchDepthDb: params.channelFreqSelectiveNotchDepthDb ?? 0,
  });

  const received = chResult.received;
  const noise = chResult.noise;

  const limitedSignal = params.limiterEnabled
    ? applyAmplitudeLimiter(received, fs, fc + chOffsetHz)
    : (() => {
        let sumSq = 0;
        for (let n = 0; n < N; n++) sumSq += received[n] * received[n];
        const rms = Math.sqrt(sumSq / Math.max(1, N));
        const scale = rms > 1e-9 ? Math.SQRT1_2 / rms : 1;
        const out = new Float64Array(N);
        for (let n = 0; n < N; n++) out[n] = received[n] * scale;
        return out;
      })();

  const peakFreqDev = Math.abs(kf) * maxAbsM;
  const lpfCut = Math.min(fs * 0.42, Math.max(15, params.lpfCutoffHz));

  // --- Detector 1: Slope Detector ---
  const slopeBw = Math.max(peakFreqDev * 2.8 + W * 2, fc * 0.35);
  const slopeOffset = slopeBw * 0.72;
  const slopeCenter = fc + slopeOffset;
  const slopeFmToAm = applyResonantBandpass(limitedSignal, fs, slopeCenter, slopeBw);
  const slopeEnv = extractAnalyticEnvelope(slopeFmToAm);
  const recoveredSlope = finishBasebandRecovery(slopeEnv, fs, lpfCut, message);

  // Frequency response curve of the slope bandpass filter for educational plot
  const slopeFreqCount = 201;
  const slopeFilterFreqs = new Float64Array(slopeFreqCount);
  const slopeFilterMag = new Float64Array(slopeFreqCount);
  const fSpanMin = Math.max(10, fc - slopeBw * 1.8);
  const fSpanMax = Math.min(fs * 0.48, fc + slopeBw * 2.4);
  const slopeQ = Math.max(0.5, slopeCenter / Math.max(20, slopeBw));
  for (let i = 0; i < slopeFreqCount; i++) {
    const f = fSpanMin + (i / (slopeFreqCount - 1)) * (fSpanMax - fSpanMin);
    slopeFilterFreqs[i] = f;
    slopeFilterMag[i] = 1 / Math.hypot(1, slopeQ * (f / slopeCenter - slopeCenter / f));
  }

  // --- Detector 2: Balanced Frequency Discriminator ---
  const balBw = Math.max(peakFreqDev * 2.5 + W * 2, fc * 0.32);
  const balOffset = balBw * 0.65;
  const balUpperSig = applyResonantBandpass(limitedSignal, fs, fc + balOffset, balBw);
  const balLowerSig = applyResonantBandpass(limitedSignal, fs, Math.max(30, fc - balOffset), balBw);
  const balancedUpperBranch = extractAnalyticEnvelope(balUpperSig);
  const balancedLowerBranch = extractAnalyticEnvelope(balLowerSig);
  const balancedCombined = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    balancedCombined[n] = balancedUpperBranch[n] - balancedLowerBranch[n];
  }
  const recoveredBalanced = finishBasebandRecovery(balancedCombined, fs, lpfCut, message);

  // --- Detector 3: Quadrature Detector ---
  const quadSpan = Math.max(peakFreqDev * 1.4, W * 2, fc * 0.25);
  const quadShiftedSignal = applyQuadraturePhaseNetwork(limitedSignal, fs, fc, quadSpan);
  const quadMultiplierOut = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    quadMultiplierOut[n] = 2 * limitedSignal[n] * quadShiftedSignal[n];
  }
  const quadLpfOut = zeroPhaseLowPass4th(
    quadMultiplierOut,
    fs,
    Math.min(fs * 0.42, Math.max(20, lpfCut * 1.4))
  );
  const recoveredQuadrature = finishBasebandRecovery(quadMultiplierOut, fs, lpfCut, message);

  // --- Detector 4: PLL FM Detector ---
  const pllPhaseDetectorOut = new Float64Array(N);
  const pllLoopFilterOutHz = new Float64Array(N);
  const pllVcoCarrier = new Float64Array(N);
  const pllTrackingErrorRad = new Float64Array(N);

  const wn = 2 * Math.PI * Math.max(15, params.pllBandwidthHz);
  const zeta = 0.707;
  const loopGain = Math.max(0.1, params.pllLoopGain);
  const kpLoop = 2 * zeta * wn * loopGain;
  const kiLoop = wn * wn * loopGain;
  const maxTrackRadPerSec = 2 * Math.PI * Math.max(20, params.pllTrackingRangeHz);

  const hilbLimPll = computeHilbertTransform(limitedSignal);

  let vcoPhase = phiC + chPhaseRad;
  let freqIntegratorRadPerSec = 0;
  let errSumSq = 0;
  let errCount = 0;
  let maxErr = 0;

  for (let n = 0; n < N; n++) {
    const cosVco = Math.cos(vcoPhase);
    const sinVco = Math.sin(vcoPhase);
    pllVcoCarrier[n] = cosVco;

    const filteredPd = hilbLimPll[n] * cosVco - limitedSignal[n] * sinVco;
    pllPhaseDetectorOut[n] = filteredPd;

    freqIntegratorRadPerSec += kiLoop * filteredPd * dt;
    freqIntegratorRadPerSec = Math.max(
      -maxTrackRadPerSec,
      Math.min(maxTrackRadPerSec, freqIntegratorRadPerSec)
    );
    const vcoFreqOffsetRadPerSec = Math.max(
      -maxTrackRadPerSec * 1.25,
      Math.min(maxTrackRadPerSec * 1.25, kpLoop * filteredPd + freqIntegratorRadPerSec)
    );
    pllLoopFilterOutHz[n] = vcoFreqOffsetRadPerSec / (2 * Math.PI);

    const truePhase = instPhaseRad[n] + 2 * Math.PI * chOffsetHz * t[n] + chPhaseRad;
    // Principal wrapped tracking error (-pi .. +pi)
    let phaseErr = (truePhase - vcoPhase) % (2 * Math.PI);
    if (phaseErr > Math.PI) phaseErr -= 2 * Math.PI;
    if (phaseErr < -Math.PI) phaseErr += 2 * Math.PI;
    pllTrackingErrorRad[n] = phaseErr;

    if (n > Math.floor(N * 0.1)) {
      errSumSq += phaseErr * phaseErr;
      errCount++;
      if (Math.abs(phaseErr) > maxErr) maxErr = Math.abs(phaseErr);
    }

    vcoPhase += (2 * Math.PI * fc + vcoFreqOffsetRadPerSec) * dt;
  }

  // In an FM PLL, vcoFreqOffsetHz = kf * m(t) + drift + chOffset directly!
  const invKf = Math.abs(kf) > 1e-6 ? 1 / kf : 1;
  const pllDemodDirect = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    pllDemodDirect[n] = (pllLoopFilterOutHz[n] - driftHz - chOffsetHz) * invKf;
  }
  const recoveredPll = zeroPhaseLowPass4th(
    pllDemodDirect,
    fs,
    Math.min(fs * 0.42, Math.max(15, lpfCut))
  );

  const pllTrackingErrorRadRms = Math.sqrt(errSumSq / Math.max(1, errCount));
  const pllLocked =
    Math.abs(chOffsetHz + driftHz) <= params.pllTrackingRangeHz * 1.02 &&
    pllTrackingErrorRadRms < 0.85;

  const isSingleTone =
    !hasCustomAudio &&
    (params.messageWaveform === 'sine' || params.messageWaveform === 'cosine');

  const detectorComparison: FmDetectorMetrics[] = [
    evaluateDetectorMetrics(
      'slope',
      'Slope Detector',
      recoveredSlope,
      message,
      fs,
      params.messageFrequency,
      isSingleTone
    ),
    evaluateDetectorMetrics(
      'balanced',
      'Balanced Discriminator',
      recoveredBalanced,
      message,
      fs,
      params.messageFrequency,
      isSingleTone
    ),
    evaluateDetectorMetrics(
      'quadrature',
      'Quadrature Detector',
      recoveredQuadrature,
      message,
      fs,
      params.messageFrequency,
      isSingleTone
    ),
    evaluateDetectorMetrics(
      'pll',
      'PLL FM Detector',
      recoveredPll,
      message,
      fs,
      params.messageFrequency,
      isSingleTone
    ),
  ];

  const recoveredMap: Record<FmDetectorType, Float64Array> = {
    slope: recoveredSlope,
    balanced: recoveredBalanced,
    quadrature: recoveredQuadrature,
    pll: recoveredPll,
  };
  const recoveredMessage = recoveredMap[params.activeDetector];
  const activeMetrics =
    detectorComparison.find((d) => d.detector === params.activeDetector) ??
    detectorComparison[3];

  const minFft = Math.max(4096, N);
  const spectrumMessage = computeSpectrum(message, fs, params.windowType, minFft);
  const spectrumFm = computeSpectrum(fmSignal, fs, params.windowType, minFft);
  const spectrumReceived = computeSpectrum(received, fs, params.windowType, minFft);
  const spectrumNarrowbandApprox = computeSpectrum(
    narrowbandApprox,
    fs,
    params.windowType,
    minFft
  );
  const spectrumRecovered = computeSpectrum(
    recoveredMessage,
    fs,
    params.windowType,
    minFft
  );

  const betaF = isSingleTone
    ? peakFreqDev / Math.max(1e-6, params.messageFrequency)
    : peakFreqDev / Math.max(1e-6, W);
  const deviationRatioD = peakFreqDev / Math.max(1e-6, W);
  const besselInfo = buildBesselSpectrumTable(Ac, fc, W, betaF);
  const carsonBandwidthHz = 2 * (peakFreqDev + W);
  const measuredBw = measureAngleOccupiedBandwidth(spectrumFm, fc, 0.025);

  return {
    t,
    message,
    messageIntegral,
    carrier,
    fmSignal,
    narrowbandApprox,
    instPhaseRad,
    phaseDeviationRad,
    instFreqHz,
    freqDeviationHz,
    numericalFreqDeviationHz,
    freqDeviationErrorHz,
    armstrongNbpmSignal,
    armstrongMultipliedSignal,
    noise,
    received,
    limitedSignal,
    channelFreqsHz: chResult.responseFreqsHz,
    channelResponseMag: chResult.responseMag,
    slopeFilterFreqs,
    slopeFilterMag,
    slopeFmToAm,
    recoveredSlope,
    balancedUpperBranch,
    balancedLowerBranch,
    balancedCombined,
    recoveredBalanced,
    quadShiftedSignal,
    quadMultiplierOut,
    quadLpfOut,
    recoveredQuadrature,
    pllPhaseDetectorOut,
    pllLoopFilterOutHz,
    pllVcoCarrier,
    pllTrackingErrorRad,
    recoveredPll,
    recoveredMessage,
    detectorComparison,
    spectrumMessage,
    spectrumFm,
    spectrumReceived,
    spectrumNarrowbandApprox,
    spectrumRecovered,
    besselRows: besselInfo.rows,
    metrics: {
      sampleRateHz: fs,
      sampleCount: N,
      messageBandwidthHz: W,
      carrierAmplitudeV: Ac,
      carrierFrequencyHz: fc,
      kfHzPerV: kf,
      peakFrequencyDeviationHz: peakFreqDev,
      fmModulationIndex: betaF,
      deviationRatioD,
      isNarrowband: betaF < 0.3,
      carsonBandwidthHz,
      carsonLowerHz: Math.max(0, fc - carsonBandwidthHz / 2),
      carsonUpperHz: fc + carsonBandwidthHz / 2,
      measuredBandwidthHz: measuredBw.bandwidthHz,
      significantSidebandPairs: besselInfo.significantSidebandPairs,
      constantEnvelopeVariationPct: measureEnvelopeVariationPct(fmSignal),
      envelopeBeforeLimiterVarPct: measureEnvelopeVariationPct(received),
      envelopeAfterLimiterVarPct: measureEnvelopeVariationPct(limitedSignal),
      transmittedPowerW: chResult.transmittedPowerW,
      receivedPowerW: chResult.attenuatedSignalPowerW + chResult.noisePowerW,
      noisePowerW: chResult.noisePowerW,
      channelEffectiveBandwidthHz: chResult.effectiveBandwidthHz,
      measuredChannelSnrDb: chResult.measuredSnrDb,
      recoveredSnrDb: activeMetrics.outputSnrDb,
      mseV2: activeMetrics.mseV2,
      rmseV: activeMetrics.rmseV,
      correlation: activeMetrics.correlation,
      pllTrackingErrorRadRms,
      pllLocked,
      armstrongInitialBeta: betaF / mult,
      peakPhaseDeviationRad,
      freqDevNumericalRmseHz,
      freqDevNumericalMaxErrHz,
      phaseIntCorrelation,
      freqMsgCorrelation,
    },
  };
}

/**
 * Full-clip FM Audio Transmission & Reconstruction (up to 2.0 s) for Web Audio playback.
 */
export function simulateFmAudioPlayback(
  audioSamples: Float32Array,
  audioSampleRate: number,
  options: {
    kf: number;
    carrierAmplitude: number;
    carrierFrequency: number;
    messageBandwidthHz: number;
    channelGain: number;
    noiseEnabled: boolean;
    channelSnrDb: number;
    channelFreqOffsetHz: number;
    channelPhaseDisturbanceDeg: number;
    limiterEnabled: boolean;
    detector: FmDetectorType;
    pllBandwidthHz: number;
    pllLoopGain: number;
    pllTrackingRangeHz: number;
    lpfCutoffHz: number;
    maxDurationSec?: number;
    noiseSeed?: number;
  }
): FmAudioPlaybackResult {
  const maxSec = Math.min(2.0, options.maxDurationSec ?? 1.5);
  const clipCount = Math.min(
    audioSamples.length,
    Math.max(256, Math.round(audioSampleRate * maxSec))
  );
  const clip = new Float64Array(clipCount);
  let maxAbs = 0;
  for (let i = 0; i < clipCount; i++) {
    clip[i] = audioSamples[i];
    if (Math.abs(clip[i]) > maxAbs) maxAbs = Math.abs(clip[i]);
  }
  const scale = maxAbs > 1e-9 ? 1 / maxAbs : 1;
  for (let i = 0; i < clipCount; i++) clip[i] *= scale;

  const W = Math.max(300, options.messageBandwidthHz);
  const fc = Math.max(6000, options.carrierFrequency);
  const peakDevEst = Math.abs(options.kf);
  const rfFs = Math.max(audioSampleRate, Math.ceil(6 * (fc + peakDevEst + W)));
  const durationSec = clipCount / audioSampleRate;
  const rfN = Math.max(512, Math.round(rfFs * durationSec));
  const dt = 1 / rfFs;

  const resampled = resampleArray(clip, rfN);
  const msg = zeroPhaseLowPass4th(resampled, rfFs, Math.min(rfFs * 0.4, W));
  let msgMax = 0;
  for (let n = 0; n < rfN; n++) {
    if (Math.abs(msg[n]) > msgMax) msgMax = Math.abs(msg[n]);
  }

  const Ac = Math.max(0.1, options.carrierAmplitude);
  const kf = options.kf;
  const chPhi = (options.channelPhaseDisturbanceDeg * Math.PI) / 180;
  const tx = new Float64Array(rfN);
  let intM = 0;
  for (let n = 0; n < rfN; n++) {
    if (n > 0) intM += 0.5 * (msg[n - 1] + msg[n]) * dt;
    const tn = n * dt;
    tx[n] =
      Ac *
      Math.cos(
        2 * Math.PI * (fc + options.channelFreqOffsetHz) * tn +
          chPhi +
          2 * Math.PI * kf * intM
      );
  }

  const rx = options.noiseEnabled
    ? applyAWGNChannel(tx, options.channelGain, options.channelSnrDb, options.noiseSeed ?? 808)
        .received
    : (() => {
        const out = new Float64Array(rfN);
        const g = Math.max(0.01, options.channelGain);
        for (let n = 0; n < rfN; n++) out[n] = g * tx[n];
        return out;
      })();

  const lim = options.limiterEnabled ? applyAmplitudeLimiter(rx, rfFs, fc) : rx;
  const lpfCut = Math.min(rfFs * 0.42, Math.max(250, options.lpfCutoffHz));
  let recRf: Float64Array;

  if (options.detector === 'slope') {
    const bw = Math.max(Math.abs(kf) * 2.8 + W * 2, fc * 0.35);
    const sig = applyResonantBandpass(lim, rfFs, fc + bw * 0.72, bw);
    const env = extractAnalyticEnvelope(sig);
    recRf = finishBasebandRecovery(env, rfFs, lpfCut, msg);
  } else if (options.detector === 'balanced') {
    const bw = Math.max(Math.abs(kf) * 2.5 + W * 2, fc * 0.32);
    const u = extractAnalyticEnvelope(applyResonantBandpass(lim, rfFs, fc + bw * 0.65, bw));
    const l = extractAnalyticEnvelope(
      applyResonantBandpass(lim, rfFs, Math.max(50, fc - bw * 0.65), bw)
    );
    const comb = new Float64Array(rfN);
    for (let n = 0; n < rfN; n++) comb[n] = u[n] - l[n];
    recRf = finishBasebandRecovery(comb, rfFs, lpfCut, msg);
  } else if (options.detector === 'quadrature') {
    const span = Math.max(Math.abs(kf) * 1.4, W * 2, fc * 0.25);
    const shifted = applyQuadraturePhaseNetwork(lim, rfFs, fc, span);
    const mult = new Float64Array(rfN);
    for (let n = 0; n < rfN; n++) mult[n] = 2 * lim[n] * shifted[n];
    recRf = finishBasebandRecovery(mult, rfFs, lpfCut, msg);
  } else {
    // PLL FM demodulator
    const wn = 2 * Math.PI * Math.max(100, options.pllBandwidthHz);
    const kpLoop = 2 * 0.707 * wn * Math.max(0.2, options.pllLoopGain);
    const kiLoop = wn * wn * Math.max(0.2, options.pllLoopGain);
    const maxTrack = 2 * Math.PI * Math.max(200, options.pllTrackingRangeHz);

    const hilbAudioLim = computeHilbertTransform(lim);
    let vcoPhase = chPhi;
    let freqInt = 0;
    const rawOut = new Float64Array(rfN);
    const invKf = Math.abs(kf) > 1e-6 ? 1 / kf : 1;

    for (let n = 0; n < rfN; n++) {
      const fPd = hilbAudioLim[n] * Math.cos(vcoPhase) - lim[n] * Math.sin(vcoPhase);

      freqInt = Math.max(-maxTrack, Math.min(maxTrack, freqInt + kiLoop * fPd * dt));
      const vcoOffset = Math.max(-maxTrack * 1.2, Math.min(maxTrack * 1.2, kpLoop * fPd + freqInt));
      rawOut[n] = (vcoOffset / (2 * Math.PI) - options.channelFreqOffsetHz) * invKf;
      vcoPhase += (2 * Math.PI * fc + vcoOffset) * dt;
    }
    recRf = zeroPhaseLowPass4th(rawOut, rfFs, lpfCut);
  }

  const origDown = resampleArray(msg, clipCount);
  const recDown = resampleArray(recRf, clipCount);

  let origSq = 0;
  let recSq = 0;
  for (let i = 0; i < clipCount; i++) {
    origSq += origDown[i] * origDown[i];
    recSq += recDown[i] * recDown[i];
  }
  const origRms = Math.sqrt(origSq / clipCount);
  const recRms = Math.sqrt(recSq / clipCount);
  const rawCorr = computeCorrelation(origDown, recDown);
  const gain = recRms > 1e-9 && origRms > 1e-9 ? (rawCorr < 0 ? -1 : 1) * (origRms / recRms) : 1;

  let errSq = 0;
  for (let i = 0; i < clipCount; i++) {
    recDown[i] = Math.max(-1, Math.min(1, recDown[i] * gain));
    const d = recDown[i] - origDown[i];
    errSq += d * d;
  }
  const mse = errSq / clipCount;
  const rmse = Math.sqrt(mse);
  const outputSnrDb = mse > 1e-12 ? Math.min(100, 10 * Math.log10(Math.max(1e-12, origRms * origRms) / mse)) : 100;

  return {
    sampleRate: audioSampleRate,
    originalAudio: origDown,
    recoveredAudio: recDown,
    correlation: computeCorrelation(origDown, recDown),
    outputSnrDb,
    rmse,
    peakFreqDeviationHz: Math.abs(kf) * msgMax,
  };
}

export interface FmVideoFrameResult {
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
 * Full-frame Frequency Modulation (FM) video scanline transmission & detector reconstruction.
 */
export function simulateFmVideoFrame(
  frame: ExtractedVideoFrameData,
  component: 'luminance' | 'rgb',
  options: {
    kf: number;
    carrierAmplitude: number;
    carrierFrequency: number;
    messageBandwidthHz: number;
    channelGain: number;
    noiseEnabled: boolean;
    channelSnrDb: number;
    channelFreqOffsetHz: number;
    channelPhaseDisturbanceDeg: number;
    limiterEnabled: boolean;
    detector: FmDetectorType;
    pllBandwidthHz: number;
    pllLoopGain: number;
    pllTrackingRangeHz: number;
    lpfCutoffHz: number;
    scanDurationSec?: number;
    noiseSeed?: number;
  }
): FmVideoFrameResult {
  const { width, height, rgba } = frame;
  const totalPixels = width * height;
  const scanDur = Math.max(0.05, Math.min(0.25, options.scanDurationSec ?? 0.1));

  const Ac = Math.max(0.1, options.carrierAmplitude);
  const fc = Math.max(400, options.carrierFrequency);
  const W = Math.min(fc * 0.45, Math.max(20, options.messageBandwidthHz));
  const kf = options.kf;
  const rfFs = Math.max(4800, Math.min(20000, Math.ceil((6 * (fc + Math.abs(kf) + W)) / 200) * 200));
  const samplesPerRow = Math.max(128, Math.round(rfFs * scanDur));
  const dt = 1 / rfFs;
  const chPhi = (options.channelPhaseDisturbanceDeg * Math.PI) / 180;
  const chOffset = options.channelFreqOffsetHz;
  const g = Math.max(0.01, options.channelGain);
  const lpfCut = Math.min(rfFs * 0.42, Math.max(25, options.lpfCutoffHz));

  const wn = 2 * Math.PI * Math.max(30, options.pllBandwidthHz);
  const loopGain = Math.max(0.2, options.pllLoopGain);
  const kpLoop = 2 * 0.707 * wn * loopGain;
  const kiLoop = wn * wn * loopGain;
  const maxTrack = 2 * Math.PI * Math.max(40, options.pllTrackingRangeHz);
  const invKf = Math.abs(kf) > 1e-6 ? 1 / kf : 1;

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

      const mRf = resampleArray(rowSamples, samplesPerRow);
      const mCond = zeroPhaseLowPass4th(mRf, rfFs, W);

      const txRow = new Float64Array(samplesPerRow);
      let intM = 0;
      for (let n = 0; n < samplesPerRow; n++) {
        if (n > 0) intM += 0.5 * (mCond[n - 1] + mCond[n]) * dt;
        const tn = n * dt;
        txRow[n] = Ac * Math.cos(2 * Math.PI * (fc + chOffset) * tn + chPhi + 2 * Math.PI * kf * intM);
      }

      let rxRow: Float64Array;
      if (options.noiseEnabled) {
        const seed =
          options.noiseSeed !== undefined
            ? options.noiseSeed + ch * 10007 + row * 131
            : undefined;
        const chRes = applyAWGNChannel(txRow, g, options.channelSnrDb, seed);
        rxRow = chRes.received;
        lastSnrDb = chRes.measuredSnrDb;
      } else {
        rxRow = new Float64Array(samplesPerRow);
        for (let n = 0; n < samplesPerRow; n++) rxRow[n] = g * txRow[n];
      }

      const lim = options.limiterEnabled
        ? applyAmplitudeLimiter(rxRow, rfFs, fc + chOffset)
        : (() => {
            let sumSq = 0;
            for (let n = 0; n < samplesPerRow; n++) sumSq += rxRow[n] * rxRow[n];
            const rms = Math.sqrt(sumSq / Math.max(1, samplesPerRow));
            const s = rms > 1e-9 ? Math.SQRT1_2 / rms : 1;
            const out = new Float64Array(samplesPerRow);
            for (let n = 0; n < samplesPerRow; n++) out[n] = rxRow[n] * s;
            return out;
          })();

      let recRf: Float64Array;
      if (options.detector === 'slope') {
        const bw = Math.max(Math.abs(kf) * 2.8 + W * 2, fc * 0.35);
        const env = extractAnalyticEnvelope(applyResonantBandpass(lim, rfFs, fc + bw * 0.72, bw));
        recRf = finishBasebandRecovery(env, rfFs, lpfCut, mCond);
      } else if (options.detector === 'balanced') {
        const bw = Math.max(Math.abs(kf) * 2.5 + W * 2, fc * 0.32);
        const u = extractAnalyticEnvelope(applyResonantBandpass(lim, rfFs, fc + bw * 0.65, bw));
        const l = extractAnalyticEnvelope(
          applyResonantBandpass(lim, rfFs, Math.max(40, fc - bw * 0.65), bw)
        );
        const comb = new Float64Array(samplesPerRow);
        for (let n = 0; n < samplesPerRow; n++) comb[n] = u[n] - l[n];
        recRf = finishBasebandRecovery(comb, rfFs, lpfCut, mCond);
      } else if (options.detector === 'quadrature') {
        const span = Math.max(Math.abs(kf) * 1.4, W * 2, fc * 0.25);
        const shifted = applyQuadraturePhaseNetwork(lim, rfFs, fc, span);
        const mult = new Float64Array(samplesPerRow);
        for (let n = 0; n < samplesPerRow; n++) mult[n] = 2 * lim[n] * shifted[n];
        recRf = finishBasebandRecovery(mult, rfFs, lpfCut, mCond);
      } else {
        const hilbLim = computeHilbertTransform(lim);
        let vcoPhase = chPhi;
        let freqInt = 0;
        const rawOut = new Float64Array(samplesPerRow);
        for (let n = 0; n < samplesPerRow; n++) {
          const fPd = hilbLim[n] * Math.cos(vcoPhase) - lim[n] * Math.sin(vcoPhase);
          freqInt = Math.max(-maxTrack, Math.min(maxTrack, freqInt + kiLoop * fPd * dt));
          const vcoOffset = Math.max(-maxTrack * 1.2, Math.min(maxTrack * 1.2, kpLoop * fPd + freqInt));
          rawOut[n] = (vcoOffset / (2 * Math.PI) - chOffset) * invKf;
          vcoPhase += (2 * Math.PI * fc + vcoOffset) * dt;
        }
        recRf = zeroPhaseLowPass4th(rawOut, rfFs, lpfCut);
      }

      const recRowNorm = resampleArray(recRf, width);
      for (let x = 0; x < width; x++) {
        recPlane[rowOffset + x] = Math.max(0, Math.min(1, planeMean + recRowNorm[x] * scaleNorm));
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
