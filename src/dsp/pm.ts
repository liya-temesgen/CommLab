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

export type PmMessageWaveform = AngleMessageWaveform;
export type PmControlMode = 'direct' | 'target-beta' | 'target-deltaf';

export interface PmSolvedParameters {
  kp: number;
  betaP: number;
  deltaFpHz: number;
}

/**
 * Resolves consistent PM parameters for Mode A (Direct kp control)
 * or Mode B (Target modulation index beta_p or target peak frequency deviation Delta f_p).
 */
export function solvePmParameters(input: {
  mode: PmControlMode;
  messageAmplitude: number;
  messageFrequency: number;
  kp: number;
  targetBetaP: number;
  targetDeltaFpHz: number;
}): PmSolvedParameters {
  const Am = Math.max(1e-4, Math.abs(input.messageAmplitude));
  const fm = Math.max(1e-4, Math.abs(input.messageFrequency));

  if (input.mode === 'target-beta') {
    const betaP = Math.max(0.01, input.targetBetaP);
    const kp = betaP / Am;
    return { kp, betaP, deltaFpHz: betaP * fm };
  }
  if (input.mode === 'target-deltaf') {
    const deltaFpHz = Math.max(0.5, input.targetDeltaFpHz);
    const kp = deltaFpHz / (Am * fm);
    return { kp, betaP: kp * Am, deltaFpHz };
  }
  const kp = Math.max(0.01, input.kp);
  const betaP = kp * Am;
  return { kp, betaP, deltaFpHz: betaP * fm };
}

export interface PmParams {
  // Transmitter — Message
  messageWaveform: PmMessageWaveform;
  messageAmplitude: number; // Am (V)
  messageFrequency: number; // fm (Hz)
  messagePhaseDeg: number; // phi_m (deg)
  comp2Amplitude: number;
  comp2Frequency: number;
  comp2PhaseDeg: number;
  durationSec: number; // T (s)
  smoothSquare: boolean; // Band-limited square approximation for derivative stability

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
  kp: number; // Phase sensitivity (rad/V)

  // Channel
  channelMode?: ChannelMode;
  channelGain: number; // Linear gain (0.1 .. 1.5)
  noiseEnabled: boolean;
  channelSnrDb: number; // Target SNR (dB)
  channelPhaseDisturbanceDeg: number; // Static/perturbation phase shift (deg)
  channelFreqOffsetHz: number; // Carrier frequency offset Delta f (Hz)
  channelBandwidthEnabled?: boolean;
  channelBandwidthHz?: number;
  channelFreqSelectiveEnabled?: boolean;
  channelFreqSelectiveTiltDb?: number;
  channelFreqSelectiveNotchDepthDb?: number;
  noiseSeed: number;

  // Receiver — Limiter & PLL
  limiterEnabled: boolean;
  pllBandwidthHz: number; // Loop natural bandwidth fn (Hz)
  pllLoopGain: number; // Loop gain multiplier (0.2 .. 3.0)
  pllTrackingRangeHz: number; // Max pull-in/tracking frequency offset (Hz)
  lpfCutoffHz: number; // Post-detection message LPF cutoff (Hz)

  windowType: WindowType;
}

export interface PmMetrics {
  sampleRateHz: number;
  sampleCount: number;
  messageBandwidthHz: number; // W
  carrierAmplitudeV: number;
  carrierFrequencyHz: number;
  kpRadPerV: number;
  peakPhaseDeviationRad: number; // Delta phi = kp * max|m(t)|
  peakFrequencyDeviationHz: number; // Delta f = (kp/2pi) * max|dm/dt|
  pmModulationIndex: number; // beta_p = kp * Am (or peakPhaseDeviationRad for general)
  isNarrowband: boolean; // beta_p < 0.3
  carsonBandwidthHz: number; // 2 * (Delta f + W)
  measuredBandwidthHz: number;
  besselSignificantSidebandPairs: number;
  constantEnvelopeVariationPct: number; // Before channel noise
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
  phaseEstimationErrorRadRms: number;
  freqIntCorrelation: number;
  freqIntRmseV: number;
  pllLocked: boolean;
  pllSteadyStatePhaseErrDeg: number;
  freqDevNumericalRmseHz: number;
  freqDevNumericalMaxErrHz: number;
  phaseMsgCorrelation: number;
  freqDerivCorrelation: number;
  messageDerivPhaseDiffDeg: number;
}

export interface PmSimulationResult {
  t: Float64Array;
  message: Float64Array;
  messageDerivative: Float64Array;
  carrier: Float64Array;
  pmSignal: Float64Array;
  narrowbandApprox: Float64Array;
  instPhaseRad: Float64Array;
  phaseDeviationRad: Float64Array;
  instFreqHz: Float64Array;
  freqDeviationHz: Float64Array;
  numericalFreqDeviationHz: Float64Array;
  numericalInstFreqHz: Float64Array;
  freqDeviationErrorHz: Float64Array;

  // Channel
  noise: Float64Array;
  received: Float64Array;
  limitedSignal: Float64Array;
  channelFreqsHz: Float64Array;
  channelResponseMag: Float64Array;

  // Receiver — PLL stages
  pllPhaseDetectorOut: Float64Array;
  pllLoopFilterOut: Float64Array;
  pllTrackedCarrier: Float64Array;
  pllTrackedPhaseDevRad: Float64Array;
  recoveredPhaseDiffRateHz: Float64Array; // Differentiation of recovered phase
  recoveredMessagePll: Float64Array;

  // Receiver — Alternative Frequency Detector + Integrator
  freqDetectorHz: Float64Array;
  recoveredMessageFreqIntRaw: Float64Array;
  recoveredMessageFreqInt: Float64Array;

  // Spectra & Bessel
  spectrumMessage: SpectrumResult;
  spectrumPm: SpectrumResult;
  spectrumReceived: SpectrumResult;
  spectrumNarrowbandApprox: SpectrumResult;
  spectrumRecovered: SpectrumResult;
  besselRows: BesselSidebandRow[];

  metrics: PmMetrics;
}

export interface PmAudioPlaybackResult {
  sampleRate: number;
  originalAudio: Float64Array;
  recoveredAudio: Float64Array;
  correlation: number;
  outputSnrDb: number;
  rmse: number;
  peakPhaseDeviationRad: number;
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

function unwrapPhaseArray(wrapped: Float64Array): Float64Array {
  const N = wrapped.length;
  const out = new Float64Array(N);
  if (N === 0) return out;
  out[0] = wrapped[0];
  let offset = 0;
  for (let i = 1; i < N; i++) {
    const diff = wrapped[i] - wrapped[i - 1];
    if (diff > Math.PI) offset -= 2 * Math.PI;
    else if (diff < -Math.PI) offset += 2 * Math.PI;
    out[i] = wrapped[i] + offset;
  }
  return out;
}

function measureEnvelopeVariationPct(signal: Float64Array): number {
  const N = signal.length;
  if (N < 16) return 0;
  const hilb = computeHilbertTransform(signal);
  // Ignore 5% edges due to FFT finite-window Hilbert edge effect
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

/**
 * Hard/soft amplitude limiter followed by carrier-band restoration so zero-crossings
 * and instantaneous phase remain intact while envelope fluctuations are compressed.
 */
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
 * Runs a complete Phase Modulation (PM) transmitter, AWGN channel, and PLL + Discriminator+Integrator receiver.
 */
export function simulatePm(params: PmParams): PmSimulationResult {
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
    smoothSquare: params.smoothSquare,
  };

  const W = getAngleMessageBandwidthHz(
    spec,
    params.rawMessageSamples,
    params.messageBandwidthHz
  );
  const fc = Math.max(100, params.carrierFrequency);
  const estDeltaF = hasCustomAudio
    ? Math.max(50, params.kp * params.messageAmplitude * W)
    : params.kp * params.messageAmplitude * Math.max(W, params.messageFrequency);
  const carsonEst = 2 * (estDeltaF + W);

  // Sample fast enough to resolve fc + upper sidebands and keep PLL discrete dynamics accurate
  const minFs = Math.max(
    12000,
    Math.ceil(16 * fc),
    Math.ceil(6 * (fc + Math.max(carsonEst, 2 * W)))
  );
  const fs = Math.min(180000, minFs);
  const duration = Math.max(0.02, Math.min(0.6, params.durationSec));
  const N = Math.max(256, Math.round(fs * duration));
  const dt = 1 / fs;

  const t = new Float64Array(N);
  const message = new Float64Array(N);
  const messageDerivative = new Float64Array(N);

  for (let n = 0; n < N; n++) {
    t[n] = n * dt;
  }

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
    for (let n = 0; n < N; n++) {
      message[n] = cond[n];
    }
    for (let n = 0; n < N; n++) {
      if (n === 0) messageDerivative[n] = (message[1] - message[0]) / dt;
      else if (n === N - 1) messageDerivative[n] = (message[N - 1] - message[N - 2]) / dt;
      else messageDerivative[n] = (message[n + 1] - message[n - 1]) / (2 * dt);
    }
  } else {
    for (let n = 0; n < N; n++) {
      const { m, dmdt } = evaluateAngleMessageWithDerivative(spec, t[n]);
      message[n] = m;
      messageDerivative[n] = dmdt;
    }
    if (params.messageWaveform === 'square' && !params.smoothSquare) {
      // Finite-difference spikes show physical impulse behavior at discontinuities
      for (let n = 1; n < N - 1; n++) {
        messageDerivative[n] = (message[n + 1] - message[n - 1]) / (2 * dt);
      }
    }
  }

  const Ac = Math.max(0.1, params.carrierAmplitude);
  const phiC = (params.carrierPhaseDeg * Math.PI) / 180;
  const kp = params.kp;

  const carrier = new Float64Array(N);
  const pmSignal = new Float64Array(N);
  const narrowbandApprox = new Float64Array(N);
  const instPhaseRad = new Float64Array(N);
  const phaseDeviationRad = new Float64Array(N);
  const instFreqHz = new Float64Array(N);
  const freqDeviationHz = new Float64Array(N);
  const numericalFreqDeviationHz = new Float64Array(N);
  const numericalInstFreqHz = new Float64Array(N);
  const freqDeviationErrorHz = new Float64Array(N);

  let maxAbsM = 0;
  let maxAbsDmdt = 0;
  for (let n = 0; n < N; n++) {
    const tn = t[n];
    const m = message[n];
    const dmdt = messageDerivative[n];
    const wcT = 2 * Math.PI * fc * tn + phiC;
    const phiDev = kp * m;
    const fDev = (kp / (2 * Math.PI)) * dmdt;

    carrier[n] = Ac * Math.cos(wcT);
    pmSignal[n] = Ac * Math.cos(wcT + phiDev);
    narrowbandApprox[n] = Ac * Math.cos(wcT) - Ac * phiDev * Math.sin(wcT);

    phaseDeviationRad[n] = phiDev;
    instPhaseRad[n] = wcT + phiDev;
    freqDeviationHz[n] = fDev;
    instFreqHz[n] = fc + fDev;

    if (Math.abs(m) > maxAbsM) maxAbsM = Math.abs(m);
    if (Math.abs(dmdt) > maxAbsDmdt) maxAbsDmdt = Math.abs(dmdt);
  }

  // Numerical differentiation of instantaneous phase psi(t) to verify fi(t) = (1/2pi)*dpsi/dt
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
    numericalInstFreqHz[n] = fc + numFDev;
    const err = numFDev - freqDeviationHz[n];
    freqDeviationErrorHz[n] = err;
    if (n >= 1 && n <= N - 2) {
      errSumSqNum += err * err;
      freqDevNumericalMaxErrHz = Math.max(freqDevNumericalMaxErrHz, Math.abs(err));
      numCnt++;
    }
  }
  const freqDevNumericalRmseHz = Math.sqrt(errSumSqNum / Math.max(1, numCnt));
  const phaseMsgCorrelation = computeCorrelation(phaseDeviationRad, message);
  const freqDerivCorrelation = computeCorrelation(freqDeviationHz, messageDerivative);
  const msgDerivCorr = Math.max(-1, Math.min(1, computeCorrelation(message, messageDerivative)));
  const messageDerivPhaseDiffDeg = (Math.acos(msgDerivCorr) * 180) / Math.PI;

  // Channel: ideal bypass or carrier freq offset + phase disturbance + gain + BW limit + freq-selective + AWGN
  const chMode: ChannelMode = params.channelMode ?? 'impaired';
  const chOffsetHz = chMode === 'ideal' ? 0 : params.channelFreqOffsetHz;
  const chPhaseDistRad =
    chMode === 'ideal' ? 0 : (params.channelPhaseDisturbanceDeg * Math.PI) / 180;
  const txWithChannelPhase = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const wcT = 2 * Math.PI * (fc + chOffsetHz) * t[n] + phiC + chPhaseDistRad;
    txWithChannelPhase[n] = Ac * Math.cos(wcT + phaseDeviationRad[n]);
  }

  const chResult = applyCommunicationChannel(txWithChannelPhase, {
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

  // Receiver Stage 1: Limiter / Normalization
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

  // Receiver Stage 2A: Real-Time Sample-by-Sample Type-2 PLL Phase-Tracking Loop
  const pllPhaseDetectorOut = new Float64Array(N);
  const pllLoopFilterOut = new Float64Array(N);
  const pllTrackedCarrier = new Float64Array(N);
  const pllTrackedPhaseDevRad = new Float64Array(N);

  const wn = 2 * Math.PI * Math.max(10, params.pllBandwidthHz);
  const zeta = 0.707;
  const loopGain = Math.max(0.1, params.pllLoopGain);
  const kpLoop = 2 * zeta * wn * loopGain;
  const kiLoop = wn * wn * loopGain;
  const maxTrackRadPerSec = 2 * Math.PI * Math.max(10, params.pllTrackingRangeHz);

  // Analytic quadrature pair (I + jQ) cancels the 2*fc image inside the phase detector
  // without introducing IIR pre-filter lag inside the closed PLL loop.
  const hilbLim = computeHilbertTransform(limitedSignal);

  // Initial VCO phase aligned to nominal carrier + initial signal phase
  let vcoPhase = phiC + chPhaseDistRad + phaseDeviationRad[0];
  let freqIntegratorRadPerSec = 0;
  let maxAbsPhaseErr = 0;
  let errSumSq = 0;
  let errCount = 0;

  for (let n = 0; n < N; n++) {
    const cosVco = Math.cos(vcoPhase);
    const sinVco = Math.sin(vcoPhase);
    pllTrackedCarrier[n] = cosVco;

    // Quadrature phase detector: Q*cos(vco) - I*sin(vco) = A_lim * sin(psi_in - vcoPhase) + n_perp
    const filteredPd = hilbLim[n] * cosVco - limitedSignal[n] * sinVco;
    pllPhaseDetectorOut[n] = filteredPd;

    // PI Loop Filter
    freqIntegratorRadPerSec += kiLoop * filteredPd * dt;
    freqIntegratorRadPerSec = Math.max(
      -maxTrackRadPerSec,
      Math.min(maxTrackRadPerSec, freqIntegratorRadPerSec)
    );
    const vcoFreqOffsetRadPerSec = Math.max(
      -maxTrackRadPerSec * 1.25,
      Math.min(maxTrackRadPerSec * 1.25, kpLoop * filteredPd + freqIntegratorRadPerSec)
    );
    pllLoopFilterOut[n] = vcoFreqOffsetRadPerSec / (2 * Math.PI); // in Hz deviation

    // Tracked phase deviation relative to nominal receiver carrier 2*pi*fc*t + phiC
    const nominalRefPhase = 2 * Math.PI * fc * t[n] + phiC;
    pllTrackedPhaseDevRad[n] = vcoPhase - nominalRefPhase;

    if (n > Math.floor(N * 0.1)) {
      const truePhi = phaseDeviationRad[n] + chPhaseDistRad + 2 * Math.PI * chOffsetHz * t[n];
      const err = pllTrackedPhaseDevRad[n] - truePhi;
      errSumSq += err * err;
      errCount++;
      if (Math.abs(err) > maxAbsPhaseErr) maxAbsPhaseErr = Math.abs(err);
    }

    vcoPhase += (2 * Math.PI * fc + vcoFreqOffsetRadPerSec) * dt;
  }

  // Remove constant carrier phase offset estimate (average over window) for m_hat recovery
  // Note: If channelFreqOffsetHz != 0 and PLL tracks it, tracked phase has a linear ramp 2*pi*df*t
  const phaseForDemod = new Float64Array(N);
  let meanTrackedPhase = 0;
  for (let n = 0; n < N; n++) meanTrackedPhase += pllTrackedPhaseDevRad[n];
  meanTrackedPhase /= N;
  for (let n = 0; n < N; n++) {
    phaseForDemod[n] = pllTrackedPhaseDevRad[n] - meanTrackedPhase;
  }

  const lpfCut = Math.min(fs * 0.42, Math.max(15, params.lpfCutoffHz));
  const smoothedPhase = zeroPhaseLowPass4th(phaseForDemod, fs, lpfCut);

  const recoveredMessagePll = new Float64Array(N);
  const recoveredPhaseDiffRateHz = new Float64Array(N);
  const invKp = Math.abs(kp) > 1e-9 ? 1 / kp : 1;

  for (let n = 0; n < N; n++) {
    recoveredMessagePll[n] = smoothedPhase[n] * invKp;
    if (n === 0) recoveredPhaseDiffRateHz[n] = (smoothedPhase[1] - smoothedPhase[0]) / (2 * Math.PI * dt);
    else if (n === N - 1) recoveredPhaseDiffRateHz[n] = (smoothedPhase[N - 1] - smoothedPhase[N - 2]) / (2 * Math.PI * dt);
    else recoveredPhaseDiffRateHz[n] = (smoothedPhase[n + 1] - smoothedPhase[n - 1]) / (4 * Math.PI * dt);
  }

  // Receiver Stage 2B: Alternative PM Demodulation via Frequency Detection + Integration
  const rawPhaseWrap = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    rawPhaseWrap[n] = Math.atan2(hilbLim[n], limitedSignal[n]);
  }
  const unwrappedAnalytic = unwrapPhaseArray(rawPhaseWrap);
  const freqDetectorHz = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const dphi =
      n === 0
        ? unwrappedAnalytic[1] - unwrappedAnalytic[0]
        : n === N - 1
          ? unwrappedAnalytic[N - 1] - unwrappedAnalytic[N - 2]
          : 0.5 * (unwrappedAnalytic[n + 1] - unwrappedAnalytic[n - 1]);
    const instF = dphi / (2 * Math.PI * dt);
    freqDetectorHz[n] = instF - fc;
  }
  const freqDevFiltered = zeroPhaseLowPass4th(freqDetectorHz, fs, lpfCut);
  const recoveredMessageFreqIntRaw = new Float64Array(N);
  const recoveredMessageFreqInt = new Float64Array(N);
  let intVal = message[0] * kp;
  recoveredMessageFreqIntRaw[0] = intVal * invKp;
  for (let n = 1; n < N; n++) {
    intVal += Math.PI * (freqDevFiltered[n - 1] + freqDevFiltered[n]) * dt;
    recoveredMessageFreqIntRaw[n] = intVal * invKp;
  }
  // Remove DC offset for clean overlay comparison (demonstrating drift vs AC coupling)
  let meanFreqInt = 0;
  for (let n = 0; n < N; n++) meanFreqInt += recoveredMessageFreqIntRaw[n];
  meanFreqInt /= N;
  let meanMsg = 0;
  for (let n = 0; n < N; n++) meanMsg += message[n];
  meanMsg /= N;
  for (let n = 0; n < N; n++) {
    recoveredMessageFreqInt[n] = recoveredMessageFreqIntRaw[n] - meanFreqInt + meanMsg;
  }

  // Ignore small edge transients (3%) when computing fidelity metrics
  const m0 = Math.floor(N * 0.03);
  const m1 = Math.ceil(N * 0.97);
  let mseSum = 0;
  let msgPowSum = 0;
  let fiMseSum = 0;
  let count = 0;
  for (let n = m0; n < m1; n++) {
    const ePll = recoveredMessagePll[n] - message[n];
    const eFi = recoveredMessageFreqInt[n] - message[n];
    mseSum += ePll * ePll;
    fiMseSum += eFi * eFi;
    msgPowSum += message[n] * message[n];
    count++;
  }
  const mseV2 = mseSum / Math.max(1, count);
  const rmseV = Math.sqrt(mseV2);
  const freqIntRmseV = Math.sqrt(fiMseSum / Math.max(1, count));
  const msgPow = msgPowSum / Math.max(1, count);
  const recoveredSnrDb =
    mseV2 > 1e-12 ? Math.min(110, 10 * Math.log10(Math.max(1e-12, msgPow) / mseV2)) : 110;
  const correlation = computeCorrelation(
    message.subarray(m0, m1),
    recoveredMessagePll.subarray(m0, m1)
  );
  const freqIntCorrelation = computeCorrelation(
    message.subarray(m0, m1),
    recoveredMessageFreqInt.subarray(m0, m1)
  );

  const phaseEstimationErrorRadRms = Math.sqrt(errSumSq / Math.max(1, errCount));
  const pllLocked =
    Math.abs(chOffsetHz) <= params.pllTrackingRangeHz * 1.02 &&
    phaseEstimationErrorRadRms < 1.1;

  // Spectra & Bessel table
  const minFft = Math.max(4096, N);
  const spectrumMessage = computeSpectrum(message, fs, params.windowType, minFft);
  const spectrumPm = computeSpectrum(pmSignal, fs, params.windowType, minFft);
  const spectrumReceived = computeSpectrum(received, fs, params.windowType, minFft);
  const spectrumNarrowbandApprox = computeSpectrum(
    narrowbandApprox,
    fs,
    params.windowType,
    minFft
  );
  const spectrumRecovered = computeSpectrum(
    recoveredMessagePll,
    fs,
    params.windowType,
    minFft
  );

  const peakPhaseDeviationRad = kp * maxAbsM;
  const peakFrequencyDeviationHz = (kp / (2 * Math.PI)) * maxAbsDmdt;
  const betaP =
    !hasCustomAudio &&
    (params.messageWaveform === 'sine' || params.messageWaveform === 'cosine')
      ? kp * params.messageAmplitude
      : peakPhaseDeviationRad;

  const besselInfo = buildBesselSpectrumTable(Ac, fc, W, betaP);
  const carsonBandwidthHz = 2 * (peakFrequencyDeviationHz + W);
  const measuredBw = measureAngleOccupiedBandwidth(spectrumPm, fc, 0.025);

  const constantEnvelopeVariationPct = measureEnvelopeVariationPct(pmSignal);
  const envelopeBeforeLimiterVarPct = measureEnvelopeVariationPct(received);
  const envelopeAfterLimiterVarPct = measureEnvelopeVariationPct(limitedSignal);

  return {
    t,
    message,
    messageDerivative,
    carrier,
    pmSignal,
    narrowbandApprox,
    instPhaseRad,
    phaseDeviationRad,
    instFreqHz,
    freqDeviationHz,
    numericalFreqDeviationHz,
    numericalInstFreqHz,
    freqDeviationErrorHz,
    noise,
    received,
    limitedSignal,
    channelFreqsHz: chResult.responseFreqsHz,
    channelResponseMag: chResult.responseMag,
    pllPhaseDetectorOut,
    pllLoopFilterOut,
    pllTrackedCarrier,
    pllTrackedPhaseDevRad,
    recoveredPhaseDiffRateHz,
    recoveredMessagePll,
    freqDetectorHz,
    recoveredMessageFreqIntRaw,
    recoveredMessageFreqInt,
    spectrumMessage,
    spectrumPm,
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
      kpRadPerV: kp,
      peakPhaseDeviationRad,
      peakFrequencyDeviationHz,
      pmModulationIndex: betaP,
      isNarrowband: betaP < 0.3,
      carsonBandwidthHz,
      measuredBandwidthHz: measuredBw.bandwidthHz,
      besselSignificantSidebandPairs: besselInfo.significantSidebandPairs,
      constantEnvelopeVariationPct,
      envelopeBeforeLimiterVarPct,
      envelopeAfterLimiterVarPct,
      transmittedPowerW: chResult.transmittedPowerW,
      receivedPowerW: chResult.attenuatedSignalPowerW + chResult.noisePowerW,
      noisePowerW: chResult.noisePowerW,
      channelEffectiveBandwidthHz: chResult.effectiveBandwidthHz,
      measuredChannelSnrDb: chResult.measuredSnrDb,
      recoveredSnrDb,
      mseV2,
      rmseV,
      correlation,
      phaseEstimationErrorRadRms,
      freqIntCorrelation,
      freqIntRmseV,
      pllLocked,
      pllSteadyStatePhaseErrDeg: (phaseEstimationErrorRadRms * 180) / Math.PI,
      freqDevNumericalRmseHz,
      freqDevNumericalMaxErrHz,
      phaseMsgCorrelation,
      freqDerivCorrelation,
      messageDerivPhaseDiffDeg,
    },
  };
}

/**
 * Full-clip PM Audio Transmission & Reconstruction (up to 2.0 s) for Web Audio playback.
 */
export function simulatePmAudioPlayback(
  audioSamples: Float32Array,
  audioSampleRate: number,
  options: {
    kp: number;
    carrierAmplitude: number;
    carrierFrequency: number;
    messageBandwidthHz: number;
    channelGain: number;
    noiseEnabled: boolean;
    channelSnrDb: number;
    channelPhaseDisturbanceDeg: number;
    channelFreqOffsetHz: number;
    limiterEnabled: boolean;
    pllBandwidthHz: number;
    pllLoopGain: number;
    pllTrackingRangeHz: number;
    lpfCutoffHz: number;
    maxDurationSec?: number;
    noiseSeed?: number;
  }
): PmAudioPlaybackResult {
  const maxSec = Math.min(2.0, options.maxDurationSec ?? 1.5);
  const clipCount = Math.min(audioSamples.length, Math.max(256, Math.round(audioSampleRate * maxSec)));
  const clip = new Float64Array(clipCount);
  let maxAbs = 0;
  for (let i = 0; i < clipCount; i++) {
    clip[i] = audioSamples[i];
    if (Math.abs(clip[i]) > maxAbs) maxAbs = Math.abs(clip[i]);
  }
  const scale = maxAbs > 1e-9 ? 1 / maxAbs : 1;
  for (let i = 0; i < clipCount; i++) clip[i] *= scale;

  // Resample to RF processing rate (>= 48 kHz and >= 6 * fc)
  const W = Math.max(300, options.messageBandwidthHz);
  const fc = Math.max(4000, options.carrierFrequency);
  const rfFs = Math.max(audioSampleRate, Math.ceil(6 * (fc + W * 2)));
  const durationSec = clipCount / audioSampleRate;
  const rfN = Math.max(512, Math.round(rfFs * durationSec));
  const dt = 1 / rfFs;

  const resampled = resampleArray(clip, rfN);
  const msg = zeroPhaseLowPass4th(resampled, rfFs, Math.min(rfFs * 0.4, W));
  let msgMax = 0;
  let dmdtMax = 0;
  for (let n = 0; n < rfN; n++) {
    if (Math.abs(msg[n]) > msgMax) msgMax = Math.abs(msg[n]);
    if (n > 0) {
      const d = Math.abs((msg[n] - msg[n - 1]) / dt);
      if (d > dmdtMax) dmdtMax = d;
    }
  }

  const kp = options.kp;
  const Ac = Math.max(0.1, options.carrierAmplitude);
  const chPhi = (options.channelPhaseDisturbanceDeg * Math.PI) / 180;
  const tx = new Float64Array(rfN);
  for (let n = 0; n < rfN; n++) {
    const tn = n * dt;
    tx[n] = Ac * Math.cos(2 * Math.PI * (fc + options.channelFreqOffsetHz) * tn + chPhi + kp * msg[n]);
  }

  const rx = options.noiseEnabled
    ? applyAWGNChannel(tx, options.channelGain, options.channelSnrDb, options.noiseSeed ?? 901).received
    : (() => {
        const out = new Float64Array(rfN);
        const g = Math.max(0.01, options.channelGain);
        for (let n = 0; n < rfN; n++) out[n] = g * tx[n];
        return out;
      })();

  const lim = options.limiterEnabled ? applyAmplitudeLimiter(rx, rfFs, fc) : rx;

  // Type-2 PLL demodulator across the full clip
  const wn = 2 * Math.PI * Math.max(50, options.pllBandwidthHz);
  const kpLoop = 2 * 0.707 * wn * Math.max(0.2, options.pllLoopGain);
  const kiLoop = wn * wn * Math.max(0.2, options.pllLoopGain);
  const maxTrack = 2 * Math.PI * Math.max(50, options.pllTrackingRangeHz);

  const hilbAudioLim = computeHilbertTransform(lim);
  let vcoPhase = chPhi + kp * msg[0];
  let freqInt = 0;

  const trackedPhaseDev = new Float64Array(rfN);
  for (let n = 0; n < rfN; n++) {
    const fPd = hilbAudioLim[n] * Math.cos(vcoPhase) - lim[n] * Math.sin(vcoPhase);

    freqInt = Math.max(-maxTrack, Math.min(maxTrack, freqInt + kiLoop * fPd * dt));
    const vcoOffset = Math.max(-maxTrack * 1.2, Math.min(maxTrack * 1.2, kpLoop * fPd + freqInt));
    trackedPhaseDev[n] = vcoPhase - 2 * Math.PI * fc * (n * dt);
    vcoPhase += (2 * Math.PI * fc + vcoOffset) * dt;
  }

  let meanP = 0;
  for (let n = 0; n < rfN; n++) meanP += trackedPhaseDev[n];
  meanP /= rfN;
  for (let n = 0; n < rfN; n++) trackedPhaseDev[n] = (trackedPhaseDev[n] - meanP) / Math.max(1e-6, kp);

  const lpfRec = zeroPhaseLowPass4th(
    trackedPhaseDev,
    rfFs,
    Math.min(rfFs * 0.42, Math.max(200, options.lpfCutoffHz))
  );

  const origDown = resampleArray(msg, clipCount);
  const recDown = resampleArray(lpfRec, clipCount);

  // Normalize audio amplitude cleanly to original RMS for fair listening & RMSE comparison
  let origSq = 0;
  let recSq = 0;
  for (let i = 0; i < clipCount; i++) {
    origSq += origDown[i] * origDown[i];
    recSq += recDown[i] * recDown[i];
  }
  const origRms = Math.sqrt(origSq / clipCount);
  const recRms = Math.sqrt(recSq / clipCount);
  const recGain = recRms > 1e-9 && origRms > 1e-9 ? origRms / recRms : 1;
  // Preserve sign correlation if inverted
  const rawCorr = computeCorrelation(origDown, recDown);
  const signedGain = rawCorr < 0 ? -recGain : recGain;

  let errSq = 0;
  for (let i = 0; i < clipCount; i++) {
    recDown[i] = Math.max(-1, Math.min(1, recDown[i] * signedGain));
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
    peakPhaseDeviationRad: kp * msgMax,
    peakFreqDeviationHz: (kp / (2 * Math.PI)) * dmdtMax,
  };
}

export interface PmVideoFrameResult {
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
 * Full-frame Phase Modulation (PM) video scanline transmission & PLL reconstruction.
 */
export function simulatePmVideoFrame(
  frame: ExtractedVideoFrameData,
  component: 'luminance' | 'rgb',
  options: {
    kp: number;
    carrierAmplitude: number;
    carrierFrequency: number;
    messageBandwidthHz: number;
    channelGain: number;
    noiseEnabled: boolean;
    channelSnrDb: number;
    channelPhaseDisturbanceDeg: number;
    channelFreqOffsetHz: number;
    limiterEnabled: boolean;
    pllBandwidthHz: number;
    pllLoopGain: number;
    pllTrackingRangeHz: number;
    lpfCutoffHz: number;
    scanDurationSec?: number;
    noiseSeed?: number;
  }
): PmVideoFrameResult {
  const { width, height, rgba } = frame;
  const totalPixels = width * height;
  const scanDur = Math.max(0.05, Math.min(0.25, options.scanDurationSec ?? 0.1));

  const Ac = Math.max(0.1, options.carrierAmplitude);
  const fc = Math.max(400, options.carrierFrequency);
  const W = Math.min(fc * 0.45, Math.max(20, options.messageBandwidthHz));
  const rfFs = Math.max(4800, Math.min(20000, Math.ceil((6 * (fc + W * 2)) / 200) * 200));
  const samplesPerRow = Math.max(128, Math.round(rfFs * scanDur));
  const dt = 1 / rfFs;
  const kp = options.kp;
  const chPhi = (options.channelPhaseDisturbanceDeg * Math.PI) / 180;
  const chOffset = options.channelFreqOffsetHz;
  const g = Math.max(0.01, options.channelGain);
  const lpfCut = Math.min(rfFs * 0.42, Math.max(25, options.lpfCutoffHz));

  const wn = 2 * Math.PI * Math.max(30, options.pllBandwidthHz);
  const loopGain = Math.max(0.2, options.pllLoopGain);
  const kpLoop = 2 * 0.707 * wn * loopGain;
  const kiLoop = wn * wn * loopGain;
  const maxTrack = 2 * Math.PI * Math.max(40, options.pllTrackingRangeHz);
  const invKp = Math.abs(kp) > 1e-6 ? 1 / kp : 1;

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
      for (let n = 0; n < samplesPerRow; n++) {
        const tn = n * dt;
        txRow[n] = Ac * Math.cos(2 * Math.PI * (fc + chOffset) * tn + chPhi + kp * mCond[n]);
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

      const hilbLim = computeHilbertTransform(lim);
      let vcoPhase = chPhi + kp * mCond[0];
      let freqInt = 0;
      const trackedDev = new Float64Array(samplesPerRow);
      for (let n = 0; n < samplesPerRow; n++) {
        const pd = hilbLim[n] * Math.cos(vcoPhase) - lim[n] * Math.sin(vcoPhase);
        freqInt = Math.max(-maxTrack, Math.min(maxTrack, freqInt + kiLoop * pd * dt));
        const vcoOffset = Math.max(-maxTrack * 1.2, Math.min(maxTrack * 1.2, kpLoop * pd + freqInt));
        trackedDev[n] = vcoPhase - 2 * Math.PI * fc * (n * dt);
        vcoPhase += (2 * Math.PI * fc + vcoOffset) * dt;
      }
      let meanP = 0;
      for (let n = 0; n < samplesPerRow; n++) meanP += trackedDev[n];
      meanP /= samplesPerRow;
      for (let n = 0; n < samplesPerRow; n++) trackedDev[n] = (trackedDev[n] - meanP) * invKp;

      const recRf = zeroPhaseLowPass4th(trackedDev, rfFs, lpfCut);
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
