import { besselJ, buildBesselSpectrumTable, type BesselSidebandRow } from './angleMod';
import { resampleSignal, zeroPhaseLowPass4th } from './audioTx';
import { applyAWGNChannel } from './channel';
import { fftInPlace, computeSpectrum, nextPowerOfTwo } from './fft';
import { computeHilbertTransform } from './hilbert';
import { computePerformanceComparison } from './performance';
import type {
  BlockStageData,
  ComparisonCarrierConfig,
  ComparisonChannelConfig,
  ComparisonSchemeParams,
  ModulationSchemeId,
  SchemeDiagnostics,
  SharedMessageOutput,
  TechniqueComparisonResult,
} from './modulationComparison';
import { SCHEME_META } from './modulationComparison';
import type { SpectrumResult } from './types';

export type ReceiverArchitectureMode = 'direct' | 'superheterodyne';
export type SuperhetTuningMode = 'high-side' | 'low-side' | 'manual';

export interface CompareSuperhetConfig {
  tuningMode: SuperhetTuningMode;
  ifTargetFreqHz: number; // IF Filter center frequency f_IF,filter
  loFreqHz: number; // Local Oscillator frequency f_LO
  rfBandwidthHz: number; // RF Preselector bandwidth
  ifBandwidthHz: number; // IF Bandpass Filter bandwidth
  rfGainDb: number; // RF Amplifier gain (dB)
  ifGainDb: number; // IF Amplifier gain (dB)
}

export interface SuperhetFrequencyPlan {
  rfCarrierHz: number;
  loFreqHz: number;
  ifTargetFreqHz: number;
  ifActualFreqHz: number; // |f_LO - f_c|
  sumFreqHz: number; // f_LO + f_c
  imageFreqHz: number;
  ifMistuneHz: number; // |f_IF_actual - f_IF_target|
  ifPassbandGainLin: number;
  highSideInjection: boolean;
}

export function createDefaultCompareSuperhetConfig(
  fc: number,
  isAudio: boolean
): CompareSuperhetConfig {
  if (isAudio) {
    const ifFreq = 4800;
    return {
      tuningMode: 'high-side',
      ifTargetFreqHz: ifFreq,
      loFreqHz: fc + ifFreq,
      rfBandwidthHz: 7500,
      ifBandwidthHz: 5800,
      rfGainDb: 12,
      ifGainDb: 14,
    };
  }
  const ifFreq = Math.max(200, Math.round(fc * 0.45));
  return {
    tuningMode: 'high-side',
    ifTargetFreqHz: ifFreq,
    loFreqHz: fc + ifFreq,
    rfBandwidthHz: Math.max(280, Math.round(fc * 0.45)),
    ifBandwidthHz: Math.max(220, Math.round(fc * 0.35)),
    rfGainDb: 12,
    ifGainDb: 14,
  };
}

export function resolveEffectiveLoHz(
  fc: number,
  cfg: CompareSuperhetConfig
): number {
  if (cfg.tuningMode === 'high-side') {
    return fc + cfg.ifTargetFreqHz;
  }
  if (cfg.tuningMode === 'low-side') {
    return Math.max(50, fc - cfg.ifTargetFreqHz);
  }
  return Math.max(50, cfg.loFreqHz);
}

export function computeSuperhetFrequencyPlan(
  fc: number,
  cfg: CompareSuperhetConfig
): SuperhetFrequencyPlan {
  const loFreqHz = resolveEffectiveLoHz(fc, cfg);
  const ifActualFreqHz = Math.abs(loFreqHz - fc);
  const sumFreqHz = loFreqHz + fc;
  const highSideInjection = loFreqHz >= fc;
  const imageFreqHz = highSideInjection
    ? loFreqHz + ifActualFreqHz
    : Math.max(10, loFreqHz - ifActualFreqHz);
  const ifMistuneHz = Math.abs(ifActualFreqHz - cfg.ifTargetFreqHz);
  const ratio = ifMistuneHz / Math.max(10, cfg.ifBandwidthHz * 0.5);
  const ifPassbandGainLin = 1 / Math.sqrt(1 + Math.pow(ratio, 10));

  return {
    rfCarrierHz: fc,
    loFreqHz,
    ifTargetFreqHz: cfg.ifTargetFreqHz,
    ifActualFreqHz,
    sumFreqHz,
    imageFreqHz,
    ifMistuneHz,
    ifPassbandGainLin,
    highSideInjection,
  };
}

function evalButterworthBandpass(
  fAbs: number,
  centerHz: number,
  bwHz: number,
  order: number,
  gainLin = 1
): number {
  const halfBw = Math.max(10, bwHz * 0.5);
  const ratio = Math.abs(fAbs - centerHz) / halfBw;
  const n = Math.max(2, Math.min(8, Math.round(order)));
  return gainLin / Math.sqrt(1 + Math.pow(ratio, 2 * n));
}

function applyButterworthBandpassFFT(
  signal: Float64Array,
  fs: number,
  centerHz: number,
  bwHz: number,
  order: number,
  gainLin = 1
): Float64Array {
  const N = signal.length;
  const fftN = Math.max(128, nextPowerOfTwo(N));
  const halfN = fftN >> 1;
  const df = fs / fftN;

  const re = new Float64Array(fftN);
  const im = new Float64Array(fftN);
  for (let i = 0; i < N; i++) re[i] = signal[i];

  fftInPlace(re, im, false);

  const g0 = evalButterworthBandpass(0, centerHz, bwHz, order, gainLin);
  re[0] *= g0;
  im[0] *= g0;

  const gNyq = evalButterworthBandpass(halfN * df, centerHz, bwHz, order, gainLin);
  re[halfN] *= gNyq;
  im[halfN] *= gNyq;

  for (let k = 1; k < halfN; k++) {
    const g = evalButterworthBandpass(k * df, centerHz, bwHz, order, gainLin);
    re[k] *= g;
    im[k] *= g;
    const kn = fftN - k;
    re[kn] *= g;
    im[kn] *= g;
  }

  fftInPlace(re, im, true);
  return re.slice(0, N);
}

function decimateIndices(length: number, maxPoints = 1400): number[] {
  if (length <= maxPoints) {
    const out = new Array<number>(length);
    for (let i = 0; i < length; i++) out[i] = i;
    return out;
  }
  const out = new Array<number>(maxPoints);
  const step = (length - 1) / (maxPoints - 1);
  for (let i = 0; i < maxPoints; i++) {
    out[i] = Math.round(i * step);
  }
  return out;
}

function formatStatsParams(arr: ArrayLike<number>, unit: string): { label: string; value: string }[] {
  let peak = 0;
  let sumSq = 0;
  for (let i = 0; i < arr.length; i++) {
    const v = arr[i];
    if (Math.abs(v) > peak) peak = Math.abs(v);
    sumSq += v * v;
  }
  const rms = arr.length > 0 ? Math.sqrt(sumSq / arr.length) : 0;
  const power = arr.length > 0 ? sumSq / arr.length : 0;
  return [
    { label: 'Peak', value: `${peak.toFixed(3)} ${unit}` },
    { label: 'RMS', value: `${rms.toFixed(3)} ${unit}` },
    { label: 'Avg Power', value: `${power.toFixed(4)} ${unit === 'V' ? 'W' : `${unit}²`}` },
  ];
}

function resampleArrayLinear(src: ArrayLike<number>, targetLen: number): Float64Array {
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

function applyEmphasisBackwardEuler(
  signal: Float64Array,
  fs: number,
  cutoffHz: number,
  mode: 'pre' | 'de'
): Float64Array {
  const N = signal.length;
  const out = new Float64Array(N);
  if (N < 4) return new Float64Array(signal);
  const fPe = Math.max(2, cutoffHz);
  const alpha = 1 / ((2 * Math.PI * fPe) / Math.max(100, fs));
  if (mode === 'pre') {
    const prevSlope = signal[1] - signal[0];
    const mPrev0 = signal[0] - prevSlope;
    out[0] = signal[0] + alpha * (signal[0] - mPrev0);
    for (let n = 1; n < N; n++) {
      out[n] = signal[n] + alpha * (signal[n] - signal[n - 1]);
    }
  } else {
    let prev = signal[0];
    out[0] = prev;
    const invDenom = 1 / (1 + alpha);
    for (let n = 1; n < N; n++) {
      prev = (signal[n] + alpha * prev) * invDenom;
      out[n] = prev;
    }
  }
  return out;
}

function measureOccupiedBandwidthAroundCenter(
  spec: SpectrumResult,
  centerHz: number,
  spanHz: number
): number {
  const lo = Math.max(0, centerHz - spanHz);
  const hi = centerHz + spanHz;
  let peak = 0;
  for (let k = 1; k < spec.freqsSingle.length; k++) {
    const f = spec.freqsSingle[k];
    if (f >= lo && f <= hi && spec.ampSingle[k] > peak) {
      peak = spec.ampSingle[k];
    }
  }
  if (peak < 1e-9) return 0;
  const thresh = peak * 0.025;
  let fMin = centerHz;
  let fMax = centerHz;
  for (let k = 1; k < spec.freqsSingle.length; k++) {
    const f = spec.freqsSingle[k];
    if (f < lo || f > hi) continue;
    if (spec.ampSingle[k] >= thresh) {
      if (f < fMin) fMin = f;
      if (f > fMax) fMax = f;
    }
  }
  return Math.max(0, fMax - fMin);
}

function wrapToPi(rad: number): number {
  let x = (rad + Math.PI) % (2 * Math.PI);
  if (x < 0) x += 2 * Math.PI;
  return x - Math.PI;
}

function toAudioFloat32(
  arr: Float64Array,
  srcFs: number,
  targetFs: number,
  W: number
): Float32Array {
  const safeCut = Math.min(targetFs * 0.44, Math.max(40, W * 1.15));
  const rs =
    Math.abs(srcFs - targetFs) < 1
      ? arr
      : resampleSignal(arr, srcFs, targetFs, safeCut);
  const out = new Float32Array(rs.length);
  for (let i = 0; i < rs.length; i++) out[i] = rs[i];
  return out;
}

function applyBandpassLimiter(
  signal: Float64Array,
  fs: number,
  centerHz: number,
  passBwHz: number
): Float64Array {
  let rmsSq = 0;
  for (let i = 0; i < signal.length; i++) rmsSq += signal[i] * signal[i];
  const rms = Math.sqrt(rmsSq / Math.max(1, signal.length));
  const clip = Math.max(0.02, rms * 0.45);
  const clipped = new Float64Array(signal.length);
  for (let i = 0; i < signal.length; i++) {
    clipped[i] = Math.tanh(signal[i] / clip);
  }
  const zonal = applyButterworthBandpassFFT(clipped, fs, centerHz, Math.max(60, passBwHz), 4, 1);
  // Normalize RMS back to 1/sqrt(2)
  let zSq = 0;
  for (let i = 0; i < zonal.length; i++) zSq += zonal[i] * zonal[i];
  const zRms = Math.sqrt(zSq / Math.max(1, zonal.length));
  const norm = zRms > 1e-9 ? Math.SQRT1_2 / zRms : 1;
  for (let i = 0; i < zonal.length; i++) zonal[i] *= norm;
  return zonal;
}

interface CoreSuperhetPassResult {
  fs: number;
  t: Float64Array;
  message: Float64Array;
  modInput: Float64Array;
  txSignal: Float64Array;
  chRx: Float64Array;
  rfAmpOut: Float64Array;
  loSignal: Float64Array;
  mixerOut: Float64Array;
  ifFilterOut: Float64Array;
  ifAmpOut: Float64Array;
  demodStageOut: Float64Array;
  recovered: Float64Array;
  channelSnrDb: number;
  txPowerW: number;
  rxPowerW: number;
  noisePowerW: number;
  plan: SuperhetFrequencyPlan;
  detUsedLabel: string;
  detEquation: string;
  pllLocked: boolean;
  pllTrackErrRad: number;
  peakFreqDevHz: number;
  peakPhaseDevRad: number;
  beta: number;
  theoreticalBwHz: number;
  rxLpfCutoffHz: number;
}

function runCoreSuperhetWindow(
  baseSamples: Float64Array,
  baseFs: number,
  carrier: ComparisonCarrierConfig,
  schemeId: ModulationSchemeId,
  schemeParams: ComparisonSchemeParams,
  channel: ComparisonChannelConfig,
  superhet: CompareSuperhetConfig,
  W: number,
  seedOffset = 0
): CoreSuperhetPassResult {
  const Ac = Math.max(0.2, carrier.carrierAmplitude);
  const fc = Math.max(250, carrier.carrierFrequencyHz);
  const plan = computeSuperhetFrequencyPlan(fc, superhet);

  // Pick alias-free simulation sample rate resolving f_sum = f_LO + fc + Carson/sideband BW
  let estMaxSignalBw = W * 1.6;
  let AmEff = 0;
  for (let i = 0; i < baseSamples.length; i++) {
    if (Math.abs(baseSamples[i]) > AmEff) AmEff = Math.abs(baseSamples[i]);
  }
  if (AmEff < 1e-6) AmEff = 1.0;

  if (schemeId === 'fm') {
    estMaxSignalBw = schemeParams.fm.kf * AmEff + W;
  } else if (schemeId === 'pm') {
    estMaxSignalBw = schemeParams.pm.kp * AmEff * W + W;
  }

  const reqFs = Math.max(
    16000,
    4.2 * (plan.sumFreqHz + Math.max(W * 2, estMaxSignalBw)),
    10 * (fc + W)
  );
  const fs = Math.min(200000, Math.ceil(reqFs / 1000) * 1000);
  const durationSec = Math.max(0.02, baseSamples.length / Math.max(100, baseFs));
  const N = Math.max(128, Math.round(fs * durationSec));
  const dt = 1 / fs;

  const t = new Float64Array(N);
  for (let i = 0; i < N; i++) t[i] = i * dt;

  // Resample baseband waveform onto alias-free RF simulation grid
  const rawMsg = resampleArrayLinear(baseSamples, N);
  const safeCondCut = Math.min(fs * 0.42, fc * 0.44, Math.max(W <= 250 ? W * 2.5 : W * 1.15, 110));
  const message = zeroPhaseLowPass4th(rawMsg, fs, safeCondCut);

  let meanMsg = 0;
  for (let i = 0; i < N; i++) meanMsg += message[i];
  meanMsg /= N;
  for (let i = 0; i < N; i++) message[i] -= meanMsg;

  let peakMsg = 0;
  for (let i = 0; i < N; i++) {
    if (Math.abs(message[i]) > peakMsg) peakMsg = Math.abs(message[i]);
  }
  if (peakMsg < 1e-6) peakMsg = AmEff;

  // Optional FM Pre-Emphasis before VCO
  const preEmphOn = schemeId === 'fm' && Boolean(schemeParams.fm.preEmphasisEnabled);
  const deEmphOn = schemeId === 'fm' && Boolean(schemeParams.fm.deEmphasisEnabled);
  const emphCutHz = Math.max(
    5,
    Math.min(Math.max(200, W * 0.9), schemeParams.fm.emphasisCutoffHz ?? Math.max(12, Math.round(W * 0.55)))
  );
  const modInput = preEmphOn
    ? applyEmphasisBackwardEuler(message, fs, emphCutHz, 'pre')
    : message;

  // -------------------------------------------------------------------------
  // TRANSMITTER (AT f_c)
  // -------------------------------------------------------------------------
  const txSignal = new Float64Array(N);
  let theoreticalBwHz = 2 * W;
  let beta = 1;
  let peakFreqDevHz = 0;
  let peakPhaseDevRad = 0;

  if (schemeId === 'am') {
    const mu = Math.max(0.1, Math.min(1.8, schemeParams.am.modulationIndex));
    for (let i = 0; i < N; i++) {
      txSignal[i] = Ac * (1 + mu * (modInput[i] / peakMsg)) * Math.cos(2 * Math.PI * fc * t[i]);
    }
    theoreticalBwHz = 2 * W;
    beta = mu;
  } else if (schemeId === 'dsb') {
    for (let i = 0; i < N; i++) {
      txSignal[i] = Ac * modInput[i] * Math.cos(2 * Math.PI * fc * t[i]);
    }
    theoreticalBwHz = 2 * W;
  } else if (schemeId === 'ssb') {
    const mHat = computeHilbertTransform(modInput);
    const sign = schemeParams.ssb.sideband === 'USB' ? -1 : 1;
    for (let i = 0; i < N; i++) {
      const wcT = 2 * Math.PI * fc * t[i];
      txSignal[i] = 0.5 * Ac * (modInput[i] * Math.cos(wcT) + sign * mHat[i] * Math.sin(wcT));
    }
    theoreticalBwHz = W;
  } else if (schemeId === 'fm') {
    const kf = Math.max(5, schemeParams.fm.kf);
    let phase = 0;
    let maxDev = 0;
    for (let i = 0; i < N; i++) {
      if (i > 0) phase += 2 * Math.PI * kf * 0.5 * (modInput[i - 1] + modInput[i]) * dt;
      txSignal[i] = Ac * Math.cos(2 * Math.PI * fc * t[i] + phase);
      const fd = Math.abs(kf * modInput[i]);
      if (fd > maxDev) maxDev = fd;
      if (Math.abs(phase) > peakPhaseDevRad) peakPhaseDevRad = Math.abs(phase);
    }
    peakFreqDevHz = maxDev;
    beta = peakFreqDevHz / Math.max(1, W);
    theoreticalBwHz = 2 * (peakFreqDevHz + W);
  } else {
    const kp = Math.max(0.1, schemeParams.pm.kp);
    let maxD = 0;
    for (let i = 0; i < N; i++) {
      const phiDev = kp * modInput[i];
      if (Math.abs(phiDev) > peakPhaseDevRad) peakPhaseDevRad = Math.abs(phiDev);
      txSignal[i] = Ac * Math.cos(2 * Math.PI * fc * t[i] + phiDev);
      const dm =
        i === 0
          ? (modInput[1] - modInput[0]) / dt
          : i === N - 1
            ? (modInput[N - 1] - modInput[N - 2]) / dt
            : (modInput[i + 1] - modInput[i - 1]) / (2 * dt);
      const fDev = Math.abs((kp / (2 * Math.PI)) * dm);
      if (fDev > maxD) maxD = fDev;
    }
    peakFreqDevHz = maxD;
    beta = peakPhaseDevRad;
    theoreticalBwHz = 2 * (peakFreqDevHz + W);
  }

  // -------------------------------------------------------------------------
  // AWGN CHANNEL
  // -------------------------------------------------------------------------
  let chRx: Float64Array;
  let channelSnrDb = Infinity;
  let rxPowerW = 0;
  let noisePowerW = 0;
  let txPowerW = 0;
  for (let i = 0; i < N; i++) txPowerW += txSignal[i] * txSignal[i];
  txPowerW /= N;

  if (channel.noiseEnabled) {
    const awgn = applyAWGNChannel(txSignal, channel.channelGain, channel.snrDb, channel.noiseSeed + seedOffset);
    chRx = awgn.received;
    channelSnrDb = awgn.measuredSnrDb;
    noisePowerW = awgn.noisePowerW;
    rxPowerW = awgn.attenuatedSignalPowerW + awgn.noisePowerW;
  } else {
    chRx = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      chRx[i] = txSignal[i] * channel.channelGain;
      rxPowerW += chRx[i] * chRx[i];
    }
    rxPowerW /= N;
  }

  // -------------------------------------------------------------------------
  // SUPERHETERODYNE FRONT-END:
  // Antenna -> RF Amplifier -> Mixer + Local Oscillator -> IF Filter/Amplifier
  // -------------------------------------------------------------------------
  const rfGainLin = Math.pow(10, superhet.rfGainDb / 20);
  const ifGainLin = Math.pow(10, superhet.ifGainDb / 20);
  const rfBwEff = Math.max(superhet.rfBandwidthHz, Math.min(fc * 0.85, theoreticalBwHz * 1.15));
  const rfAmpOut = applyButterworthBandpassFFT(chRx, fs, fc, rfBwEff, 4, rfGainLin);

  const loSignal = new Float64Array(N);
  const mixerOut = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const lo = Math.cos(2 * Math.PI * plan.loFreqHz * t[i]);
    loSignal[i] = lo;
    mixerOut[i] = 2 * rfAmpOut[i] * lo;
  }

  const ifFilterOut = applyButterworthBandpassFFT(
    mixerOut,
    fs,
    plan.ifTargetFreqHz,
    Math.max(40, superhet.ifBandwidthHz),
    5,
    1.0
  );
  const ifAmpOut = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    ifAmpOut[i] = ifFilterOut[i] * ifGainLin;
  }

  // AGC normalize nominal front-end gain back to Ac carrier scale (without masking IF detuning)
  const agcNorm = 1 / Math.max(1e-4, Math.max(0.05, channel.channelGain) * rfGainLin * ifGainLin);
  const ifDemodIn = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    ifDemodIn[i] = ifAmpOut[i] * agcNorm;
  }

  // -------------------------------------------------------------------------
  // EXISTING SCHEME DEMODULATOR OPERATING AT f_IF = |f_LO - f_c| + LPF
  // -------------------------------------------------------------------------
  const fIfDemod = Math.max(25, plan.ifActualFreqHz);
  const rxLpfCutoffHz = Math.min(
    Math.max(15, fIfDemod * 0.7),
    fc * 0.65,
    Math.max(W <= 250 ? W * 2.4 : W * 1.15, 100)
  );
  const sidebandSign = plan.highSideInjection ? -1 : 1;

  let demodStageOut: Float64Array = new Float64Array(N);
  let recovered: Float64Array = new Float64Array(N);
  let detUsedLabel = '';
  let detEquation = '';
  let pllLocked = true;
  let pllTrackErrRad = 0;

  if (schemeId === 'am') {
    const mu = Math.max(0.1, Math.min(1.8, schemeParams.am.modulationIndex));
    const useCoherent = schemeParams.am.demodulator === 'coherent';
    if (useCoherent) {
      detUsedLabel = 'Coherent Product Detector (@ f_IF) + LPF';
      const loPhiRad = ((schemeParams.am.loPhaseErrorDeg ?? 0) * Math.PI) / 180;
      const loFoff = schemeParams.am.loFreqOffsetHz ?? 0;
      detEquation = `y_det(t) = 2·v_IF(t)·cos(2π(f_IF + ${loFoff.toFixed(0)})t + ${(schemeParams.am.loPhaseErrorDeg ?? 0).toFixed(0)}°)`;
      const mixProd = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        mixProd[i] = ifDemodIn[i] * 2 * Math.cos(2 * Math.PI * (fIfDemod + loFoff) * t[i] + loPhiRad);
      }
      demodStageOut = mixProd;
      const lpf = zeroPhaseLowPass4th(mixProd, fs, rxLpfCutoffHz);
      let lpfMean = 0;
      for (let i = 0; i < N; i++) lpfMean += lpf[i];
      lpfMean /= N;
      const scale = peakMsg / Math.max(1e-6, Ac * mu);
      for (let i = 0; i < N; i++) recovered[i] = (lpf[i] - lpfMean) * scale;
    } else {
      const useAutoTau = schemeParams.am.envelopeTauAuto !== false;
      const tauNoClipMs =
        (1000 * Math.sqrt(Math.max(0.08, 1 - Math.min(0.92, mu) ** 2))) /
        (2 * Math.PI * Math.max(0.2, mu) * Math.max(10, W));
      const autoTauMs = Math.max(
        0.04,
        Math.min(tauNoClipMs * 0.72, (1.8 * 1000) / Math.max(50, fIfDemod))
      );
      const tauMs = useAutoTau
        ? autoTauMs
        : Math.max(0.08, Math.min(35, schemeParams.am.envelopeTauMs ?? autoTauMs));
      const decay = Math.exp(-dt / (tauMs / 1000));
      detUsedLabel = 'Diode + RC Envelope Detector (@ f_IF) + LPF';
      detEquation = `v_c[n] = |v_IF[n]| ≥ v_c[n-1] ? v_rect : v_c[n-1]·e^(-Δt/τ), τ=${tauMs.toFixed(2)} ms`;
      const envRaw = new Float64Array(N);
      envRaw[0] = useAutoTau ? Math.abs(ifDemodIn[0]) : Math.max(0, ifDemodIn[0]);
      for (let i = 1; i < N; i++) {
        const vr = useAutoTau ? Math.abs(ifDemodIn[i]) : Math.max(0, ifDemodIn[i]);
        envRaw[i] = vr >= envRaw[i - 1] ? vr : envRaw[i - 1] * decay;
      }
      demodStageOut = envRaw;
      let envMean = 0;
      for (let i = 0; i < N; i++) envMean += envRaw[i];
      envMean /= N;
      const envAc = new Float64Array(N);
      for (let i = 0; i < N; i++) envAc[i] = envRaw[i] - envMean;
      const lpf = zeroPhaseLowPass4th(envAc, fs, rxLpfCutoffHz);
      const scale = peakMsg / Math.max(1e-6, Ac * mu);
      for (let i = 0; i < N; i++) recovered[i] = lpf[i] * scale;
    }
  } else if (schemeId === 'dsb' || schemeId === 'ssb') {
    const phiDeg =
      schemeId === 'dsb'
        ? schemeParams.dsb.loPhaseErrorDeg
        : (schemeParams.ssb.loPhaseErrorDeg ?? 0);
    const dfHz =
      schemeId === 'dsb'
        ? (schemeParams.dsb.loFreqOffsetHz ?? 0)
        : (schemeParams.ssb.loFreqOffsetHz ?? 0);
    const phiRad = (phiDeg * Math.PI) / 180;
    const multGain = schemeId === 'ssb' ? 4 / Math.max(1e-6, Ac) : 2 / Math.max(1e-6, Ac);
    detUsedLabel =
      schemeId === 'dsb'
        ? 'Coherent Product Detector (@ f_IF) + LPF'
        : `Coherent Product Detector (${schemeParams.ssb.sideband} @ f_IF) + LPF`;
    detEquation = `y_det(t) = ${schemeId === 'ssb' ? '4' : '2'}·v_IF(t)·cos(2π(f_IF + ${dfHz.toFixed(1)})t + ${phiDeg.toFixed(0)}°) / Ac`;
    const prod = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      prod[i] = ifDemodIn[i] * multGain * Math.cos(2 * Math.PI * (fIfDemod + dfHz) * t[i] + phiRad);
    }
    demodStageOut = prod;
    recovered = zeroPhaseLowPass4th(prod, fs, rxLpfCutoffHz);
  } else if (schemeId === 'fm') {
    const kf = Math.max(5, schemeParams.fm.kf);
    const limited =
      schemeParams.fm.limiterEnabled !== false
        ? applyBandpassLimiter(ifDemodIn, fs, fIfDemod, Math.max(80, superhet.ifBandwidthHz * 1.15))
        : (() => {
            let sSq = 0;
            for (let i = 0; i < N; i++) sSq += ifDemodIn[i] * ifDemodIn[i];
            const rms = Math.sqrt(sSq / N);
            const g = rms > 1e-9 ? Math.SQRT1_2 / rms : 1;
            const out = new Float64Array(N);
            for (let i = 0; i < N; i++) out[i] = ifDemodIn[i] * g;
            return out;
          })();

    if (schemeParams.fm.detector === 'pll' || schemeParams.fm.detector === 'quadrature') {
      detUsedLabel =
        schemeParams.fm.detector === 'pll'
          ? 'Limiter + PLL FM Demodulator (@ f_IF) + LPF'
          : 'Limiter + Quadrature FM Detector (@ f_IF) + LPF';
      const autoBw = Math.min(fIfDemod * 0.65, Math.max(120, W * 3.8));
      const autoTrack = Math.max(250, peakFreqDevHz * 2.5);
      const pllBw =
        schemeParams.fm.pllBandwidthAuto !== false
          ? autoBw
          : Math.max(20, Math.min(fIfDemod * 0.7, schemeParams.fm.pllBandwidthHz ?? autoBw));
      const pllTrack =
        schemeParams.fm.pllTrackingRangeAuto !== false
          ? autoTrack
          : Math.max(30, Math.min(Math.max(1200, fc * 0.6), schemeParams.fm.pllTrackingRangeHz ?? autoTrack));

      const wn = 2 * Math.PI * Math.max(15, pllBw);
      const kpLoop = 2 * 0.707 * wn * 1.3;
      const kiLoop = wn * wn * 1.3;
      const maxTrackRad = 2 * Math.PI * pllTrack;
      const hilbLim = computeHilbertTransform(limited);
      const outHz = new Float64Array(N);

      let vcoPhase = 0;
      let freqInt = 0;
      let errSq = 0;
      let errCnt = 0;
      for (let i = 0; i < N; i++) {
        const cosV = Math.cos(vcoPhase);
        const sinV = Math.sin(vcoPhase);
        const pd = hilbLim[i] * cosV - limited[i] * sinV;
        freqInt = Math.max(-maxTrackRad, Math.min(maxTrackRad, freqInt + kiLoop * pd * dt));
        const offsetRad = Math.max(
          -maxTrackRad * 1.25,
          Math.min(maxTrackRad * 1.25, kpLoop * pd + freqInt)
        );
        outHz[i] = (sidebandSign * offsetRad) / (2 * Math.PI);
        if (i > Math.floor(N * 0.1)) {
          const inPhase = Math.atan2(hilbLim[i], limited[i]);
          const err = wrapToPi(inPhase - wrapToPi(vcoPhase));
          errSq += err * err;
          errCnt++;
        }
        vcoPhase += (2 * Math.PI * fIfDemod + offsetRad) * dt;
      }
      pllTrackErrRad = Math.sqrt(errSq / Math.max(1, errCnt));
      pllLocked = pllTrackErrRad < 0.9 && plan.ifPassbandGainLin > 0.2;
      detEquation = `PLL @ f_IF=${fIfDemod.toFixed(0)} Hz: Δf_vco = ${sidebandSign > 0 ? '+' : '−'}(kp·e + ki∫e dt)/(2π)`;
      demodStageOut = outHz;
      const rawDemod = new Float64Array(N);
      for (let i = 0; i < N; i++) rawDemod[i] = outHz[i] / kf;
      const lpfOut = zeroPhaseLowPass4th(rawDemod, fs, rxLpfCutoffHz);
      recovered = deEmphOn ? applyEmphasisBackwardEuler(lpfOut, fs, emphCutHz, 'de') : lpfOut;
    } else {
      detUsedLabel =
        schemeParams.fm.detector === 'balanced'
          ? 'Limiter + Balanced Discriminator (@ f_IF) + LPF'
          : 'Limiter + Slope Detector (@ f_IF) + LPF';
      // Analytic instantaneous frequency discriminator around f_IF
      const hilbLim = computeHilbertTransform(limited);
      const phase = new Float64Array(N);
      for (let i = 0; i < N; i++) phase[i] = Math.atan2(hilbLim[i], limited[i]);
      for (let i = 1; i < N; i++) {
        let d = phase[i] - phase[i - 1];
        while (d > Math.PI) d -= 2 * Math.PI;
        while (d < -Math.PI) d += 2 * Math.PI;
        phase[i] = phase[i - 1] + d;
      }
      const instDevHz = new Float64Array(N);
      for (let i = 0; i < N; i++) {
        const dphi =
          i === 0
            ? (phase[1] - phase[0]) / dt
            : i === N - 1
              ? (phase[N - 1] - phase[N - 2]) / dt
              : (phase[i + 1] - phase[i - 1]) / (2 * dt);
        instDevHz[i] = (sidebandSign * (dphi / (2 * Math.PI) - fIfDemod)) / kf;
      }
      detEquation = `f_dev(t) = ${sidebandSign > 0 ? '+' : '−'}[(1/2π)dφ_IF/dt − f_IF] / kf`;
      demodStageOut = instDevHz;
      const lpfOut = zeroPhaseLowPass4th(instDevHz, fs, rxLpfCutoffHz);
      recovered = deEmphOn ? applyEmphasisBackwardEuler(lpfOut, fs, emphCutHz, 'de') : lpfOut;
    }
  } else {
    // PM: Amplitude Limiter + Type-2 PLL Phase Detector (@ f_IF) + LPF
    const kp = Math.max(0.1, schemeParams.pm.kp);
    const limited =
      schemeParams.pm.limiterEnabled !== false
        ? applyBandpassLimiter(ifDemodIn, fs, fIfDemod, Math.max(80, superhet.ifBandwidthHz * 1.15))
        : (() => {
            let sSq = 0;
            for (let i = 0; i < N; i++) sSq += ifDemodIn[i] * ifDemodIn[i];
            const rms = Math.sqrt(sSq / N);
            const g = rms > 1e-9 ? Math.SQRT1_2 / rms : 1;
            const out = new Float64Array(N);
            for (let i = 0; i < N; i++) out[i] = ifDemodIn[i] * g;
            return out;
          })();

    const autoBw = Math.min(fIfDemod * 0.65, Math.max(120, W * 4.0));
    const autoTrack = Math.max(250, kp * peakMsg * W * 2.5);
    const pllBw =
      schemeParams.pm.pllBandwidthAuto !== false
        ? autoBw
        : Math.max(20, Math.min(fIfDemod * 0.7, schemeParams.pm.pllBandwidthHz ?? autoBw));
    const pllTrack =
      schemeParams.pm.pllTrackingRangeAuto !== false
        ? autoTrack
        : Math.max(30, Math.min(Math.max(1200, fc * 0.6), schemeParams.pm.pllTrackingRangeHz ?? autoTrack));

    const wn = 2 * Math.PI * Math.max(15, pllBw);
    const kpLoop = 2 * 0.707 * wn * 1.3;
    const kiLoop = wn * wn * 1.3;
    const maxTrackRad = 2 * Math.PI * pllTrack;
    const hilbLim = computeHilbertTransform(limited);
    const trackedPhase = new Float64Array(N);

    // Align initial VCO phase cleanly to incoming IF analytic phase
    let vcoPhase = Math.atan2(hilbLim[0], limited[0]);
    let freqInt = 0;
    let errSq = 0;
    let errCnt = 0;

    for (let i = 0; i < N; i++) {
      const cosV = Math.cos(vcoPhase);
      const sinV = Math.sin(vcoPhase);
      const pd = hilbLim[i] * cosV - limited[i] * sinV;
      freqInt = Math.max(-maxTrackRad, Math.min(maxTrackRad, freqInt + kiLoop * pd * dt));
      const offsetRad = Math.max(
        -maxTrackRad * 1.25,
        Math.min(maxTrackRad * 1.25, kpLoop * pd + freqInt)
      );
      trackedPhase[i] = sidebandSign * (vcoPhase - 2 * Math.PI * fIfDemod * t[i]);
      if (i > Math.floor(N * 0.1)) {
        const inPhase = Math.atan2(hilbLim[i], limited[i]);
        const err = wrapToPi(inPhase - wrapToPi(vcoPhase));
        errSq += err * err;
        errCnt++;
      }
      vcoPhase += (2 * Math.PI * fIfDemod + offsetRad) * dt;
    }

    pllTrackErrRad = Math.sqrt(errSq / Math.max(1, errCnt));
    pllLocked = pllTrackErrRad < 1.1 && plan.ifPassbandGainLin > 0.2;

    let meanPhi = 0;
    for (let i = 0; i < N; i++) meanPhi += trackedPhase[i];
    meanPhi /= N;

    const phaseErrRad = ((schemeParams.pm.phaseEstimationErrorDeg ?? 0) * Math.PI) / 180;
    const invKp = 1 / kp;
    const rawRec = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const zeroPhi = trackedPhase[i] - meanPhi;
      rawRec[i] =
        Math.abs(phaseErrRad) > 1e-6
          ? wrapToPi(zeroPhi + phaseErrRad) * invKp
          : zeroPhi * invKp;
    }

    detUsedLabel =
      schemeParams.pm.demodulator === 'freq-int'
        ? 'Limiter + IF Discriminator + Integrator (@ f_IF)'
        : 'Limiter + Type-2 PLL Phase Detector (@ f_IF) + LPF';
    detEquation = `m̂(t) = ${sidebandSign > 0 ? '+' : '−'}(θ_PLL(t) − 2πf_IF t) / kp`;
    demodStageOut = trackedPhase;
    recovered = zeroPhaseLowPass4th(rawRec, fs, rxLpfCutoffHz);
  }

  return {
    fs,
    t,
    message,
    modInput,
    txSignal,
    chRx,
    rfAmpOut,
    loSignal,
    mixerOut,
    ifFilterOut,
    ifAmpOut,
    demodStageOut,
    recovered,
    channelSnrDb,
    txPowerW,
    rxPowerW,
    noisePowerW,
    plan,
    detUsedLabel,
    detEquation,
    pllLocked,
    pllTrackErrRad,
    peakFreqDevHz,
    peakPhaseDevRad,
    beta,
    theoreticalBwHz,
    rxLpfCutoffHz,
  };
}

export function runSchemeSuperheterodyneResult(input: {
  sharedMessage: SharedMessageOutput;
  schemeId: ModulationSchemeId;
  carrier: ComparisonCarrierConfig;
  schemeParams: ComparisonSchemeParams;
  channel: ComparisonChannelConfig;
  superhet: CompareSuperhetConfig;
  includeFullRecovered?: boolean;
}): TechniqueComparisonResult {
  const { sharedMessage, schemeId, carrier, schemeParams, channel, superhet, includeFullRecovered } =
    input;
  const W = sharedMessage.bandwidthHz;
  const pass = runCoreSuperhetWindow(
    sharedMessage.samples,
    sharedMessage.fs,
    carrier,
    schemeId,
    schemeParams,
    channel,
    superhet,
    W,
    0
  );

  const perf = computePerformanceComparison(pass.message, pass.recovered, 0.05);
  const idxs = decimateIndices(pass.t.length, 1400);
  const fftN = Math.min(8192, Math.max(2048, nextPowerOfTwo(pass.t.length)));

  const specMod = computeSpectrum(pass.txSignal, pass.fs, 'hann', fftN);
  const specRx = computeSpectrum(pass.chRx, pass.fs, 'hann', fftN);
  const specRfAmp = computeSpectrum(pass.rfAmpOut, pass.fs, 'hann', fftN);
  const specLo = computeSpectrum(pass.loSignal, pass.fs, 'hann', fftN);
  const specMixer = computeSpectrum(pass.mixerOut, pass.fs, 'hann', fftN);
  const specIf = computeSpectrum(pass.ifAmpOut, pass.fs, 'hann', fftN);
  const specDet = computeSpectrum(pass.demodStageOut, pass.fs, 'hann', fftN);
  const specRec = computeSpectrum(pass.recovered, pass.fs, 'hann', fftN);

  const meta = SCHEME_META[schemeId];
  const snrGainDb =
    channel.noiseEnabled && Number.isFinite(pass.channelSnrDb)
      ? perf.outputSnrDb - pass.channelSnrDb
      : null;

  const rfCenterFocus = {
    minHz: Math.max(0, pass.plan.rfCarrierHz - Math.max(W * 2.5, pass.theoreticalBwHz * 1.1)),
    maxHz: pass.plan.rfCarrierHz + Math.max(W * 2.5, pass.theoreticalBwHz * 1.1),
  };
  const ifCenterFocus = {
    minHz: Math.max(0, pass.plan.ifActualFreqHz - Math.max(W * 2.2, pass.theoreticalBwHz * 0.9)),
    maxHz: Math.max(pass.plan.ifTargetFreqHz, pass.plan.ifActualFreqHz) + Math.max(W * 2.2, pass.theoreticalBwHz * 0.9),
  };
  const mixerFocus = {
    minHz: 0,
    maxHz: Math.min(pass.fs * 0.48, pass.plan.sumFreqHz + Math.max(W * 2, 250)),
  };
  const basebandFocus = {
    minHz: 0,
    maxHz: Math.max(180, W * 2.6),
  };

  const recoveredAudio = includeFullRecovered
    ? toAudioFloat32(pass.recovered, pass.fs, sharedMessage.fs, W)
    : undefined;
  const origAudio = includeFullRecovered
    ? toAudioFloat32(pass.message, pass.fs, sharedMessage.fs, W)
    : undefined;

  const stages: BlockStageData[] = [
    {
      id: 'msg-gen',
      title: 'Message Generator',
      shortLabel: 'Message m(t)',
      category: 'generator',
      equation: sharedMessage.equationText,
      purpose: 'Generates the baseband signal m(t) applied simultaneously to all active modulators.',
      signalLabel: 'm(t)',
      signalUnit: 'V',
      values: idxs.map((i) => pass.message[i]),
      params: [
        ...formatStatsParams(pass.message, 'V'),
        { label: 'Bandwidth W', value: `${W.toFixed(0)} Hz` },
      ],
      frequencies: [{ label: 'Baseband W', value: `${W.toFixed(0)} Hz` }],
      spectrum: sharedMessage.spectrum,
      spectrumFocusHz: basebandFocus,
      playableAudio: origAudio,
      playableSampleRate: includeFullRecovered ? sharedMessage.fs : undefined,
    },
    {
      id: `${schemeId}-tx`,
      title: `${meta.shortName} Transmitter`,
      shortLabel: 'RF TX s(t)',
      category: 'transmitter',
      equation: meta.equation,
      purpose: `Translates baseband information onto the RF carrier fc = ${pass.plan.rfCarrierHz.toFixed(0)} Hz prior to channel transmission.`,
      signalLabel: 's_RF(t)',
      signalUnit: 'V',
      values: idxs.map((i) => pass.txSignal[i]),
      params: [
        ...formatStatsParams(pass.txSignal, 'V'),
        { label: 'Carrier fc', value: `${pass.plan.rfCarrierHz.toFixed(0)} Hz` },
      ],
      frequencies: [{ label: 'RF Carrier fc', value: `${pass.plan.rfCarrierHz.toFixed(0)} Hz` }],
      spectrum: specMod,
      spectrumFocusHz: rfCenterFocus,
    },
    {
      id: 'awgn-ch',
      title: 'Antenna / AWGN Channel',
      shortLabel: 'Antenna r(t)',
      category: 'channel',
      equation: `r_ant(t) = ${channel.channelGain.toFixed(2)}·s_RF(t) + n(t)`,
      purpose: 'Signal arriving at the receiver antenna after channel gain/attenuation and calibrated AWGN.',
      signalLabel: 'r_ant(t)',
      signalUnit: 'V',
      values: idxs.map((i) => pass.chRx[i]),
      params: [
        ...formatStatsParams(pass.chRx, 'V'),
        {
          label: 'Channel SNR',
          value: channel.noiseEnabled && Number.isFinite(pass.channelSnrDb)
            ? `${pass.channelSnrDb.toFixed(1)} dB`
            : 'Clean',
        },
      ],
      frequencies: [{ label: 'RF Input fc', value: `${pass.plan.rfCarrierHz.toFixed(0)} Hz` }],
      spectrum: specRx,
      spectrumFocusHz: rfCenterFocus,
    },
    {
      id: 'sh-rf-amp',
      title: 'RF Preselector & Amplifier',
      shortLabel: 'RF Amp',
      category: 'receiver',
      equation: `v_RF(t) = G_RF · BPF_RF{r_ant(t)}, fc = ${pass.plan.rfCarrierHz.toFixed(0)} Hz`,
      purpose: 'Selects the target RF band around fc, attenuates image/out-of-band noise, and amplifies the weak antenna signal before mixing.',
      signalLabel: 'v_RF(t)',
      signalUnit: 'V',
      values: idxs.map((i) => pass.rfAmpOut[i]),
      params: [
        ...formatStatsParams(pass.rfAmpOut, 'V'),
        { label: 'RF Gain', value: `+${superhet.rfGainDb.toFixed(1)} dB` },
        { label: 'RF BW', value: `${superhet.rfBandwidthHz.toFixed(0)} Hz` },
      ],
      frequencies: [
        { label: 'RF Center fc', value: `${pass.plan.rfCarrierHz.toFixed(0)} Hz` },
        { label: 'Image f_img', value: `${pass.plan.imageFreqHz.toFixed(0)} Hz` },
      ],
      spectrum: specRfAmp,
      spectrumFocusHz: rfCenterFocus,
    },
    {
      id: 'sh-lo',
      title: 'Superhet Local Oscillator',
      shortLabel: 'Local Osc f_LO',
      category: 'receiver',
      equation: `v_LO(t) = cos(2π·${pass.plan.loFreqHz.toFixed(0)}t)`,
      purpose: `Generates a pure sinusoidal mixing carrier at f_LO so the mixer translates fc down to f_IF = |f_LO − fc| = ${pass.plan.ifActualFreqHz.toFixed(0)} Hz.`,
      signalLabel: 'v_LO(t)',
      signalUnit: 'V',
      values: idxs.map((i) => pass.loSignal[i]),
      params: [
        ...formatStatsParams(pass.loSignal, 'V'),
        { label: 'Injection', value: pass.plan.highSideInjection ? 'High-Side' : 'Low-Side' },
      ],
      frequencies: [
        { label: 'f_LO', value: `${pass.plan.loFreqHz.toFixed(0)} Hz` },
        { label: 'Result f_IF', value: `${pass.plan.ifActualFreqHz.toFixed(0)} Hz` },
      ],
      spectrum: specLo,
      spectrumFocusHz: mixerFocus,
    },
    {
      id: 'sh-mixer',
      title: 'RF Frequency Mixer',
      shortLabel: 'Mixer v_mix(t)',
      category: 'receiver',
      equation: `v_mix(t) = 2·v_RF(t)·cos(2π·f_LO t) → components at f_IF = |f_LO−fc| & f_sum = f_LO+fc`,
      purpose: 'Multiplies the amplified RF waveform by the Local Oscillator to translate the carrier frequency from fc to the constant Intermediate Frequency f_IF (plus sum component f_LO+fc).',
      signalLabel: 'v_mix(t)',
      signalUnit: 'V',
      values: idxs.map((i) => pass.mixerOut[i]),
      params: [
        ...formatStatsParams(pass.mixerOut, 'V'),
        { label: 'f_IF = |f_LO−fc|', value: `${pass.plan.ifActualFreqHz.toFixed(0)} Hz` },
        { label: 'Sum f_LO+fc', value: `${pass.plan.sumFreqHz.toFixed(0)} Hz` },
      ],
      frequencies: [
        { label: 'Diff f_IF', value: `${pass.plan.ifActualFreqHz.toFixed(0)} Hz` },
        { label: 'Sum f_LO+fc', value: `${pass.plan.sumFreqHz.toFixed(0)} Hz` },
      ],
      spectrum: specMixer,
      spectrumFocusHz: mixerFocus,
    },
    {
      id: 'sh-if-strip',
      title: 'IF Filter & Amplifier',
      shortLabel: 'IF Signal v_IF(t)',
      category: 'receiver',
      equation: `v_IF(t) = G_IF · BPF_IF{v_mix(t)} @ f_IF,filt = ${pass.plan.ifTargetFreqHz.toFixed(0)} Hz`,
      purpose: 'Sharply isolates the difference IF sidebands at f_IF while rejecting the mixer sum product (f_LO + fc) and adjacent-band noise prior to demodulation.',
      signalLabel: 'v_IF(t)',
      signalUnit: 'V',
      values: idxs.map((i) => pass.ifAmpOut[i]),
      params: [
        ...formatStatsParams(pass.ifAmpOut, 'V'),
        { label: 'IF Center', value: `${pass.plan.ifTargetFreqHz.toFixed(0)} Hz` },
        { label: 'IF Gain / BW', value: `+${superhet.ifGainDb.toFixed(0)} dB / ${superhet.ifBandwidthHz.toFixed(0)} Hz` },
      ],
      frequencies: [
        { label: 'IF Actual', value: `${pass.plan.ifActualFreqHz.toFixed(0)} Hz` },
        { label: 'IF Filter', value: `${pass.plan.ifTargetFreqHz.toFixed(0)} Hz` },
      ],
      spectrum: specIf,
      spectrumFocusHz: ifCenterFocus,
    },
    {
      id: 'sh-demod',
      title: pass.detUsedLabel.replace(' + LPF', ''),
      shortLabel: `${schemeId.toUpperCase()} Demod @ f_IF`,
      category: 'demodulator',
      equation: pass.detEquation,
      purpose: `Runs the ${meta.shortName} scheme's native demodulator directly on the amplified IF carrier centered at f_IF = ${pass.plan.ifActualFreqHz.toFixed(0)} Hz.`,
      signalLabel: schemeId === 'fm' ? 'Δf_IF(t)' : 'y_det(t)',
      signalUnit: schemeId === 'fm' ? 'Hz' : 'V',
      values: idxs.map((i) => pass.demodStageOut[i]),
      params: [
        ...formatStatsParams(pass.demodStageOut, schemeId === 'fm' ? 'Hz' : 'V'),
        ...(schemeId === 'fm' || schemeId === 'pm'
          ? [{ label: 'PLL Lock', value: pass.pllLocked ? 'Locked' : 'Unlocked' }]
          : []),
      ],
      frequencies: [
        { label: 'Demod Center f_IF', value: `${pass.plan.ifActualFreqHz.toFixed(0)} Hz` },
        { label: 'Baseband W', value: `${W.toFixed(0)} Hz` },
      ],
      spectrum: specDet,
      spectrumFocusHz: basebandFocus,
    },
    {
      id: 'recovered-out',
      title: 'Baseband LPF & Recovered Output',
      shortLabel: 'Output m̂(t)',
      category: 'output',
      equation: `m̂(t) = LPF{y_det(t)}, f_c,LPF = ${pass.rxLpfCutoffHz.toFixed(0)} Hz`,
      purpose: 'Removes residual 2·f_IF mixing products and out-of-band noise above W to recover the original message m̂(t).',
      signalLabel: 'm̂(t)',
      signalUnit: 'V',
      values: idxs.map((i) => pass.recovered[i]),
      params: [
        { label: 'Output SNR', value: `${perf.outputSnrDb.toFixed(1)} dB` },
        {
          label: 'SNR Gain',
          value:
            snrGainDb !== null
              ? `${snrGainDb >= 0 ? '+' : ''}${snrGainDb.toFixed(1)} dB`
              : 'Clean Ch.',
        },
        { label: 'Theory BW', value: `${pass.theoreticalBwHz.toFixed(0)} Hz` },
      ],
      frequencies: [
        { label: 'LPF Cutoff', value: `${pass.rxLpfCutoffHz.toFixed(0)} Hz` },
        { label: 'Message W', value: `${W.toFixed(0)} Hz` },
      ],
      spectrum: specRec,
      spectrumFocusHz: basebandFocus,
      playableAudio: recoveredAudio,
      playableSampleRate: includeFullRecovered ? sharedMessage.fs : undefined,
    },
  ];

  const measBw = measureOccupiedBandwidthAroundCenter(
    specMod,
    pass.plan.rfCarrierHz,
    Math.max(pass.theoreticalBwHz * 0.9, W * 2, 160)
  );

  const besselRows: BesselSidebandRow[] | undefined =
    schemeId === 'fm' || schemeId === 'pm'
      ? buildBesselSpectrumTable(
          carrier.carrierAmplitude,
          carrier.carrierFrequencyHz,
          Math.max(10, W * 0.5),
          pass.beta,
          6
        ).rows
      : undefined;

  const diagnostics: SchemeDiagnostics = {
    fftSize: specMod.fftSize,
    fftDfHz: specMod.df,
    bandwidthThresholdPct: 2.5,
    bandwidthExplanation: `Superheterodyne path @ f_LO=${pass.plan.loFreqHz.toFixed(0)} Hz → f_IF=|f_LO−fc|=${pass.plan.ifActualFreqHz.toFixed(0)} Hz (IF filter @ ${pass.plan.ifTargetFreqHz.toFixed(0)} Hz).`,
    carrierPeakV: carrier.carrierAmplitude * Math.abs(besselJ(0, pass.beta)),
    usbPeakV: carrier.carrierAmplitude * Math.abs(besselJ(1, pass.beta)),
    lsbPeakV: carrier.carrierAmplitude * Math.abs(besselJ(1, pass.beta)),
    beta: pass.beta,
    peakFreqDevHz: pass.peakFreqDevHz,
    peakPhaseDevRad: pass.peakPhaseDevRad,
    pllLocked: pass.pllLocked,
    pllTrackingErrorRadRms: pass.pllTrackErrRad,
    besselRows,
    superhetPlan: pass.plan,
  };

  let statusNote = `Superhet f_IF = ${pass.plan.ifActualFreqHz.toFixed(0)} Hz (|${pass.plan.loFreqHz.toFixed(0)}−${pass.plan.rfCarrierHz.toFixed(0)}|)`;
  if (pass.plan.ifMistuneHz > superhet.ifBandwidthHz * 0.45) {
    statusNote = `IF Mistuned: |f_LO−fc|=${pass.plan.ifActualFreqHz.toFixed(0)} Hz outside IF filter (${pass.plan.ifTargetFreqHz.toFixed(0)} Hz)`;
  }

  return {
    id: schemeId,
    name: meta.name,
    shortName: meta.shortName,
    color: meta.color,
    equation: meta.equation,
    demodulatorUsed: `Superhet → ${pass.detUsedLabel}`,
    modulationDetail: `f_IF=${pass.plan.ifActualFreqHz.toFixed(0)} Hz · f_LO=${pass.plan.loFreqHz.toFixed(0)} Hz`,
    statusNote,
    tMs: idxs.map((i) => pass.t[i] * 1000),
    referenceMessage: idxs.map((i) => pass.message[i]),
    modulated: idxs.map((i) => pass.txSignal[i]),
    received: idxs.map((i) => pass.chRx[i]),
    recovered: idxs.map((i) => pass.recovered[i]),
    error: idxs.map((i) => perf.errorSignal[i]),
    recoveredAudio,
    recoveredAudioRate: includeFullRecovered ? sharedMessage.fs : undefined,
    stages,
    diagnostics,
    spectrumMod: specMod,
    spectrumRx: specRx,
    spectrumRec: specRec,
    metrics: {
      channelSnrDb: pass.channelSnrDb,
      outputSnrDb: perf.outputSnrDb,
      snrGainDb,
      mse: perf.mse,
      rmse: perf.rmse,
      correlation: perf.correlation,
      theoreticalBandwidthHz: pass.theoreticalBwHz,
      measuredBandwidthHz: measBw,
      transmittedPowerW: pass.txPowerW,
      receivedPowerW: pass.rxPowerW,
      noisePowerW: pass.noisePowerW,
      powerEfficiencyNote:
        schemeId === 'am'
          ? 'AM Envelope + IF'
          : schemeId === 'fm' || schemeId === 'pm'
            ? 'Constant envelope'
            : '100% sidebands',
      modulationMetricLabel: `Superhet f_IF=${pass.plan.ifActualFreqHz.toFixed(0)} Hz`,
    },
  };
}

/**
 * Processes an arbitrarily long audio segment (from 0.4 s up to the entire uploaded audio file)
 * in overlap-discard real DSP chunks across either Direct or Superheterodyne receivers, returning
 * complete lossless recoveredAudio PCM samples covering 100% of the selected segment plus true
 * full-segment metrics (Output SNR, MSE, RMSE, Correlation).
 */
export function processLongAudioSegmentCompare(input: {
  fullSamples: Float64Array;
  sampleRate: number;
  W: number;
  schemeId: ModulationSchemeId;
  carrier: ComparisonCarrierConfig;
  schemeParams: ComparisonSchemeParams;
  channel: ComparisonChannelConfig;
  receiverArchitecture: ReceiverArchitectureMode;
  superhet: CompareSuperhetConfig;
}): {
  recoveredAudio: Float32Array;
  outputSnrDb: number;
  mse: number;
  rmse: number;
  correlation: number;
  channelSnrDb: number;
  txPowerW: number;
  rxPowerW: number;
  noisePowerW: number;
  tMsFull: number[];
  refFull: number[];
  recFull: number[];
  errFull: number[];
} {
  const {
    fullSamples,
    sampleRate,
    W,
    schemeId,
    carrier,
    schemeParams,
    channel,
    receiverArchitecture,
    superhet,
  } = input;

  const totalLen = fullSamples.length;
  const chunkCoreLen = Math.max(256, Math.round(0.28 * sampleRate)); // 0.28 s core chunks
  const padLen = Math.round(0.025 * sampleRate); // 25 ms overlap-discard margin on each boundary
  const outF32 = new Float32Array(totalLen);

  // Use superheterodyne front-end or matched direct IF bypass (high bypass filter)
  const effectiveSh: CompareSuperhetConfig =
    receiverArchitecture === 'superheterodyne'
      ? superhet
      : {
          tuningMode: 'high-side',
          ifTargetFreqHz: carrier.carrierFrequencyHz,
          loFreqHz: 0,
          rfBandwidthHz: carrier.carrierFrequencyHz * 1.5,
          ifBandwidthHz: carrier.carrierFrequencyHz * 1.5,
          rfGainDb: 0,
          ifGainDb: 0,
        };

  let sumRef = 0;
  let sumRec = 0;
  let sumSqErr = 0;
  let sumSqRef = 0;
  let txPwrAcc = 0;
  let rxPwrAcc = 0;
  let noisePwrAcc = 0;
  let chunkCount = 0;

  // Store evenly decimated points spanning the entire selected audio duration
  const maxPlotPts = 1400;
  const plotStep = Math.max(1, Math.ceil(totalLen / (maxPlotPts - 1)));
  const tMsFull: number[] = [];
  const refFull: number[] = [];
  const recFull: number[] = [];
  const errFull: number[] = [];

  // Process direct receiver cleanly using runCoreDirectChunk helper when receiverArchitecture === 'direct'
  for (let start = 0; start < totalLen; start += chunkCoreLen) {
    const end = Math.min(totalLen, start + chunkCoreLen);
    const padStart = Math.max(0, start - padLen);
    const padEnd = Math.min(totalLen, end + padLen);
    const chunkSlice = fullSamples.subarray(padStart, padEnd);

    let chunkRecBaseFs: Float64Array;
    if (receiverArchitecture === 'superheterodyne') {
      const pass = runCoreSuperhetWindow(
        chunkSlice,
        sampleRate,
        carrier,
        schemeId,
        schemeParams,
        channel,
        effectiveSh,
        W,
        chunkCount * 131
      );
      chunkRecBaseFs = resampleSignal(
        pass.recovered,
        pass.fs,
        sampleRate,
        Math.min(sampleRate * 0.44, Math.max(60, W * 1.15))
      );
      txPwrAcc += pass.txPowerW;
      rxPwrAcc += pass.rxPowerW;
      noisePwrAcc += pass.noisePowerW;
    } else {
      const pass = runCoreDirectChunk(
        chunkSlice,
        sampleRate,
        carrier,
        schemeId,
        schemeParams,
        channel,
        W,
        chunkCount * 131
      );
      chunkRecBaseFs = resampleSignal(
        pass.recovered,
        pass.fs,
        sampleRate,
        Math.min(sampleRate * 0.44, Math.max(60, W * 1.15))
      );
      txPwrAcc += pass.txPowerW;
      rxPwrAcc += pass.rxPowerW;
      noisePwrAcc += pass.noisePowerW;
    }

    const trimLeft = start - padStart;
    const coreLen = end - start;
    for (let i = 0; i < coreLen; i++) {
      const rIdx = Math.min(chunkRecBaseFs.length - 1, trimLeft + i);
      const val = chunkRecBaseFs[rIdx];
      const orig = fullSamples[start + i];
      const absIdx = start + i;
      outF32[absIdx] = val;

      sumRef += orig;
      sumRec += val;
      const err = val - orig;
      sumSqErr += err * err;
      sumSqRef += orig * orig;

      const isFinalSample = absIdx === totalLen - 1;
      if ((absIdx % plotStep === 0 || isFinalSample) && tMsFull.length < maxPlotPts) {
        tMsFull.push((absIdx / sampleRate) * 1000);
        refFull.push(orig);
        recFull.push(val);
        errFull.push(err);
      }
    }
    chunkCount++;
  }

  const N = Math.max(1, totalLen);
  const meanRef = sumRef / N;
  const meanRec = sumRec / N;
  let cov = 0;
  let varRef = 0;
  let varRec = 0;
  for (let i = 0; i < totalLen; i++) {
    const dr = fullSamples[i] - meanRef;
    const dy = outF32[i] - meanRec;
    cov += dr * dy;
    varRef += dr * dr;
    varRec += dy * dy;
  }
  const denom = Math.sqrt(varRef * varRec);
  const correlation = denom > 1e-12 ? cov / denom : 0;
  const mse = sumSqErr / N;
  const rmse = Math.sqrt(mse);
  const outputSnrDb =
    mse > 1e-14 && sumSqRef > 0
      ? Math.min(80, 10 * Math.log10(sumSqRef / Math.max(1e-14, sumSqErr)))
      : 80;

  const avgTx = txPwrAcc / Math.max(1, chunkCount);
  const avgNoise = noisePwrAcc / Math.max(1, chunkCount);
  const avgRx = rxPwrAcc / Math.max(1, chunkCount);
  const channelSnrDb =
    channel.noiseEnabled && avgNoise > 1e-15
      ? 10 * Math.log10(Math.max(1e-15, avgRx - avgNoise) / avgNoise)
      : Infinity;

  return {
    recoveredAudio: outF32,
    outputSnrDb,
    mse,
    rmse,
    correlation,
    channelSnrDb,
    txPowerW: avgTx,
    rxPowerW: avgRx,
    noisePowerW: avgNoise,
    tMsFull,
    refFull,
    recFull,
    errFull,
  };
}

function runCoreDirectChunk(
  baseSamples: Float64Array,
  baseFs: number,
  carrier: ComparisonCarrierConfig,
  schemeId: ModulationSchemeId,
  schemeParams: ComparisonSchemeParams,
  channel: ComparisonChannelConfig,
  W: number,
  seedOffset = 0
): {
  fs: number;
  recovered: Float64Array;
  txPowerW: number;
  rxPowerW: number;
  noisePowerW: number;
} {
  const Ac = Math.max(0.2, carrier.carrierAmplitude);
  const fc = Math.max(250, carrier.carrierFrequencyHz);
  let AmEff = 0;
  for (let i = 0; i < baseSamples.length; i++) {
    if (Math.abs(baseSamples[i]) > AmEff) AmEff = Math.abs(baseSamples[i]);
  }
  if (AmEff < 1e-6) AmEff = 1.0;

  const fs = Math.min(160000, Math.max(16000, Math.ceil((6 * (fc + W * 2)) / 1000) * 1000));
  const dur = Math.max(0.02, baseSamples.length / Math.max(100, baseFs));
  const N = Math.max(128, Math.round(fs * dur));
  const dt = 1 / fs;
  const t = new Float64Array(N);
  for (let i = 0; i < N; i++) t[i] = i * dt;

  const message = zeroPhaseLowPass4th(resampleArrayLinear(baseSamples, N), fs, Math.min(fc * 0.44, W * 1.15));
  let peakMsg = 0;
  for (let i = 0; i < N; i++) if (Math.abs(message[i]) > peakMsg) peakMsg = Math.abs(message[i]);
  if (peakMsg < 1e-6) peakMsg = AmEff;

  const txSignal = new Float64Array(N);
  if (schemeId === 'am') {
    const mu = Math.max(0.1, Math.min(1.8, schemeParams.am.modulationIndex));
    for (let i = 0; i < N; i++) txSignal[i] = Ac * (1 + mu * (message[i] / peakMsg)) * Math.cos(2 * Math.PI * fc * t[i]);
  } else if (schemeId === 'dsb') {
    for (let i = 0; i < N; i++) txSignal[i] = Ac * message[i] * Math.cos(2 * Math.PI * fc * t[i]);
  } else if (schemeId === 'ssb') {
    const mHat = computeHilbertTransform(message);
    const sign = schemeParams.ssb.sideband === 'USB' ? -1 : 1;
    for (let i = 0; i < N; i++) {
      const w = 2 * Math.PI * fc * t[i];
      txSignal[i] = 0.5 * Ac * (message[i] * Math.cos(w) + sign * mHat[i] * Math.sin(w));
    }
  } else if (schemeId === 'fm') {
    const kf = Math.max(5, schemeParams.fm.kf);
    let phase = 0;
    for (let i = 0; i < N; i++) {
      if (i > 0) phase += 2 * Math.PI * kf * 0.5 * (message[i - 1] + message[i]) * dt;
      txSignal[i] = Ac * Math.cos(2 * Math.PI * fc * t[i] + phase);
    }
  } else {
    const kp = Math.max(0.1, schemeParams.pm.kp);
    for (let i = 0; i < N; i++) txSignal[i] = Ac * Math.cos(2 * Math.PI * fc * t[i] + kp * message[i]);
  }

  let txPowerW = 0;
  for (let i = 0; i < N; i++) txPowerW += txSignal[i] * txSignal[i];
  txPowerW /= N;

  let chRx: Float64Array;
  let rxPowerW = 0;
  let noisePowerW = 0;
  if (channel.noiseEnabled) {
    const awgn = applyAWGNChannel(txSignal, channel.channelGain, channel.snrDb, channel.noiseSeed + seedOffset);
    chRx = awgn.received;
    rxPowerW = awgn.attenuatedSignalPowerW + awgn.noisePowerW;
    noisePowerW = awgn.noisePowerW;
  } else {
    chRx = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      chRx[i] = txSignal[i] * channel.channelGain;
      rxPowerW += chRx[i] * chRx[i];
    }
    rxPowerW /= N;
  }

  const agcScale = 1 / Math.max(0.05, channel.channelGain);
  const rxNorm = new Float64Array(N);
  for (let i = 0; i < N; i++) rxNorm[i] = chRx[i] * agcScale;
  const lpfCut = Math.min(fc * 0.65, Math.max(W * 1.15, 100));
  const recovered = new Float64Array(N);

  if (schemeId === 'am') {
    const mu = Math.max(0.1, Math.min(1.8, schemeParams.am.modulationIndex));
    if (schemeParams.am.demodulator === 'coherent') {
      const mix = new Float64Array(N);
      const phiRad = ((schemeParams.am.loPhaseErrorDeg ?? 0) * Math.PI) / 180;
      const df = schemeParams.am.loFreqOffsetHz ?? 0;
      for (let i = 0; i < N; i++) mix[i] = rxNorm[i] * 2 * Math.cos(2 * Math.PI * (fc + df) * t[i] + phiRad);
      const lpf = zeroPhaseLowPass4th(mix, fs, lpfCut);
      let mean = 0;
      for (let i = 0; i < N; i++) mean += lpf[i];
      mean /= N;
      const sc = peakMsg / Math.max(1e-6, Ac * mu);
      for (let i = 0; i < N; i++) recovered[i] = (lpf[i] - mean) * sc;
    } else {
      const useAutoTau = schemeParams.am.envelopeTauAuto !== false;
      const tauNoClipMs =
        (1000 * Math.sqrt(Math.max(0.08, 1 - Math.min(0.92, mu) ** 2))) /
        (2 * Math.PI * Math.max(0.2, mu) * Math.max(10, W));
      const autoTauMs = Math.max(
        0.04,
        Math.min(tauNoClipMs * 0.72, (1.8 * 1000) / Math.max(50, fc))
      );
      const tauMs = useAutoTau
        ? autoTauMs
        : Math.max(0.08, Math.min(35, schemeParams.am.envelopeTauMs ?? autoTauMs));
      const decay = Math.exp(-dt / (tauMs / 1000));
      const env = new Float64Array(N);
      env[0] = useAutoTau ? Math.abs(rxNorm[0]) : Math.max(0, rxNorm[0]);
      for (let i = 1; i < N; i++) {
        const vr = useAutoTau ? Math.abs(rxNorm[i]) : Math.max(0, rxNorm[i]);
        env[i] = vr >= env[i - 1] ? vr : env[i - 1] * decay;
      }
      let mean = 0;
      for (let i = 0; i < N; i++) mean += env[i];
      mean /= N;
      const ac = new Float64Array(N);
      for (let i = 0; i < N; i++) ac[i] = env[i] - mean;
      const lpf = zeroPhaseLowPass4th(ac, fs, lpfCut);
      const sc = peakMsg / Math.max(1e-6, Ac * mu);
      for (let i = 0; i < N; i++) recovered[i] = lpf[i] * sc;
    }
  } else if (schemeId === 'dsb' || schemeId === 'ssb') {
    const phiDeg = schemeId === 'dsb' ? schemeParams.dsb.loPhaseErrorDeg : (schemeParams.ssb.loPhaseErrorDeg ?? 0);
    const dfHz = schemeId === 'dsb' ? (schemeParams.dsb.loFreqOffsetHz ?? 0) : (schemeParams.ssb.loFreqOffsetHz ?? 0);
    const phiRad = (phiDeg * Math.PI) / 180;
    const mult = schemeId === 'ssb' ? 4 / Math.max(1e-6, Ac) : 2 / Math.max(1e-6, Ac);
    const mix = new Float64Array(N);
    for (let i = 0; i < N; i++) mix[i] = rxNorm[i] * mult * Math.cos(2 * Math.PI * (fc + dfHz) * t[i] + phiRad);
    const lpf = zeroPhaseLowPass4th(mix, fs, lpfCut);
    recovered.set(lpf);
  } else if (schemeId === 'fm') {
    const kf = Math.max(5, schemeParams.fm.kf);
    const lim = schemeParams.fm.limiterEnabled !== false
      ? applyBandpassLimiter(rxNorm, fs, fc, Math.max(150, W * 3 + kf * peakMsg * 2))
      : rxNorm;
    const hilb = computeHilbertTransform(lim);
    const wn = 2 * Math.PI * Math.min(fc * 0.45, Math.max(180, W * 4));
    const kpL = 2 * 0.707 * wn * 1.3;
    const kiL = wn * wn * 1.3;
    const maxTrack = 2 * Math.PI * Math.max(320, kf * peakMsg * 2.5);
    const demod = new Float64Array(N);
    let vco = 0;
    let fInt = 0;
    for (let i = 0; i < N; i++) {
      const pd = hilb[i] * Math.cos(vco) - lim[i] * Math.sin(vco);
      fInt = Math.max(-maxTrack, Math.min(maxTrack, fInt + kiL * pd * dt));
      const off = Math.max(-maxTrack * 1.25, Math.min(maxTrack * 1.25, kpL * pd + fInt));
      demod[i] = off / (2 * Math.PI * kf);
      vco += (2 * Math.PI * fc + off) * dt;
    }
    recovered.set(zeroPhaseLowPass4th(demod, fs, lpfCut));
  } else {
    const kp = Math.max(0.1, schemeParams.pm.kp);
    const lim = schemeParams.pm.limiterEnabled !== false
      ? applyBandpassLimiter(rxNorm, fs, fc, Math.max(150, W * 3 + kp * peakMsg * W * 2))
      : rxNorm;
    const hilb = computeHilbertTransform(lim);
    const wn = 2 * Math.PI * Math.min(fc * 0.45, Math.max(180, W * 4));
    const kpL = 2 * 0.707 * wn * 1.3;
    const kiL = wn * wn * 1.3;
    const maxTrack = 2 * Math.PI * Math.max(300, kp * peakMsg * W * 2.5);
    const raw = new Float64Array(N);
    let vco = Math.atan2(hilb[0], lim[0]);
    let fInt = 0;
    for (let i = 0; i < N; i++) {
      const pd = hilb[i] * Math.cos(vco) - lim[i] * Math.sin(vco);
      fInt = Math.max(-maxTrack, Math.min(maxTrack, fInt + kiL * pd * dt));
      const off = Math.max(-maxTrack * 1.25, Math.min(maxTrack * 1.25, kpL * pd + fInt));
      raw[i] = vco - 2 * Math.PI * fc * t[i];
      vco += (2 * Math.PI * fc + off) * dt;
    }
    let mPhi = 0;
    for (let i = 0; i < N; i++) mPhi += raw[i];
    mPhi /= N;
    for (let i = 0; i < N; i++) raw[i] = (raw[i] - mPhi) / kp;
    recovered.set(zeroPhaseLowPass4th(raw, fs, lpfCut));
  }

  return { fs, recovered, txPowerW, rxPowerW, noisePowerW };
}
