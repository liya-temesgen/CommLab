import { computeSpectrum } from './fft';
import type {
  AudioChannelChoice,
  ExtractedVideoFrameData,
  ExtractedVideoMetadata,
  MultiChannelAudioData,
  VideoComponentChoice,
  VideoExtractionMode,
} from './mediaInputs';
import { computePerformanceComparison } from './performance';
import {
  applyPrecisionZeroPhaseLpf,
  computeNoiseSafeDerivative,
  type PmEndToEndConfig,
} from './pmEndToEnd';
import type {
  FullAudioSuperhetResult,
  FullVideoSuperhetResult,
  SuperhetVideoFrameResult,
} from './superhetMedia';
import type { SpectrumResult } from './types';
import { createWavBlobFromMono, createWavBlobFromStereo } from './webAudio';

export interface FullAudioPmMetrics {
  originalDurationSec: number;
  recoveredDurationSec: number;
  originalSampleCount: number;
  recoveredSampleCount: number;
  sampleRateHz: number;
  channelsProcessed: number;
  isStereoOutput: boolean;
  pll: {
    mse: number;
    rmse: number;
    correlation: number;
    outputSnrDb: number;
    acquisitionDelayMs: number | null;
    locked: boolean;
    residualFreqErrorHz: number;
  };
  disc: {
    mse: number;
    rmse: number;
    correlation: number;
    outputSnrDb: number;
    recoveryDelayMs: number;
  };
}

export interface FullAudioPmResult {
  pllSuperhetCompat: FullAudioSuperhetResult;
  discSuperhetCompat: FullAudioSuperhetResult;
  pllWavBlob: Blob;
  discWavBlob: Blob;
  pllRecoveredMono: Float32Array;
  discRecoveredMono: Float32Array;
  previewTimeSec: number[];
  previewOrig: number[];
  previewPll: number[];
  previewDisc: number[];
  spectrumOrig: SpectrumResult;
  spectrumPll: SpectrumResult;
  spectrumDisc: SpectrumResult;
  metrics: FullAudioPmMetrics;
}

export interface FullVideoPmResult {
  pllVideoCompat: FullVideoSuperhetResult;
  discVideoCompat: FullVideoSuperhetResult;
  metrics: {
    fileName: string;
    originalDurationSec: number;
    recoveredDurationSec: number;
    originalFrameCount: number;
    processedFrames: number;
    pllAvgPsnrDb: number;
    pllAvgSsim: number;
    pllAvgCorrelation: number;
    discAvgPsnrDb: number;
    discAvgSsim: number;
    discAvgCorrelation: number;
    pllLockedFrames: number;
    hasAudioTrack: boolean;
  };
}

function createRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state |= 0;
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function computeFrameSSIM(
  origRgba: Uint8ClampedArray,
  recRgba: Uint8ClampedArray,
  width: number,
  height: number
): number {
  const N = width * height;
  if (N === 0) return 0;
  let meanX = 0;
  let meanY = 0;
  const x = new Float64Array(N);
  const y = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const idx = i * 4;
    const lx = 0.299 * origRgba[idx] + 0.587 * origRgba[idx + 1] + 0.114 * origRgba[idx + 2];
    const ly = 0.299 * recRgba[idx] + 0.587 * recRgba[idx + 1] + 0.114 * recRgba[idx + 2];
    x[i] = lx;
    y[i] = ly;
    meanX += lx;
    meanY += ly;
  }
  meanX /= N;
  meanY /= N;
  let varX = 0;
  let varY = 0;
  let cov = 0;
  for (let i = 0; i < N; i++) {
    const dx = x[i] - meanX;
    const dy = y[i] - meanY;
    varX += dx * dx;
    varY += dy * dy;
    cov += dx * dy;
  }
  varX /= N;
  varY /= N;
  cov /= N;
  const c1 = 6.5025;
  const c2 = 58.5225;
  const num = (2 * meanX * meanY + c1) * (2 * cov + c2);
  const den = (meanX * meanX + meanY * meanY + c1) * (varX + varY + c2);
  return den > 0 ? Math.max(0, Math.min(1, num / den)) : 0;
}

interface ChunkedComplexPmPassResult {
  pllOut: Float64Array;
  discOut: Float64Array;
  previewTimeSec: number[];
  previewOrig: number[];
  previewTxEnv: number[];
  previewChEnv: number[];
  previewPll: number[];
  previewDisc: number[];
  previewErrPll: number[];
  previewErrDisc: number[];
  pllLocked: boolean;
  pllAcqDelayMs: number | null;
  pllResidualFreqErrHz: number;
  txPowerW: number;
  rxInputPowerW: number;
  noisePowerW: number;
  channelSnrDb: number;
}

async function runChunkedComplexPmPass(
  samples: Float64Array,
  fs: number,
  config: PmEndToEndConfig,
  seedBase: number,
  options?: {
    yieldToUi?: boolean;
    onChunkProgress?: (pct: number) => void;
    abortSignal?: AbortSignal;
    maxCapturePoints?: number;
  }
): Promise<ChunkedComplexPmPassResult> {
  const N = samples.length;
  const dt = 1 / fs;
  const { tx, channel, pll, discriminator } = config;
  const fc = tx.carrierFrequencyHz;
  const Ac = Math.max(0.1, tx.carrierAmplitudeV);
  const kpPm = Math.max(1e-4, tx.kpRadPerV);
  const phiC = (tx.carrierPhaseDeg * Math.PI) / 180;
  const isDirect = tx.method === 'direct';
  const txGain = isDirect ? tx.directOutputGain * tx.directModulatorGain : tx.indirectOutputGain;
  const msgGain = isDirect ? tx.directMessageGain : tx.indirectMessageGain * tx.vcoSensitivityScale;

  // Build instantaneous message phase deviation (supports both Direct PM and Indirect VCO integral)
  const msgScaled = new Float64Array(N);
  for (let i = 0; i < N; i++) msgScaled[i] = samples[i] * msgGain;

  let txPhaseDev: Float64Array;
  if (isDirect) {
    txPhaseDev = new Float64Array(N);
    for (let i = 0; i < N; i++) txPhaseDev[i] = kpPm * msgScaled[i];
  } else {
    const dm = computeNoiseSafeDerivative(
      msgScaled,
      fs,
      tx.differentiatorMode,
      tx.differentiatorSmoothCutoffHz
    );
    txPhaseDev = new Float64Array(N);
    let acc = kpPm * msgScaled[0];
    txPhaseDev[0] = acc;
    for (let i = 1; i < N; i++) {
      const df0 = tx.differentiatorGain * tx.vcoFreqControlGain * (kpPm / (2 * Math.PI)) * dm[i - 1];
      const df1 = tx.differentiatorGain * tx.vcoFreqControlGain * (kpPm / (2 * Math.PI)) * dm[i];
      acc += Math.PI * (df0 + df1) * dt;
      txPhaseDev[i] = acc;
    }
  }

  // Channel setup (complex baseband-equivalent propagation around fc)
  const isImpaired = channel.mode === 'impaired';
  const chGain = isImpaired ? Math.max(0.01, channel.gain) : 1.0;
  const chPhaseRad = isImpaired ? ((channel.phaseDistortionDeg ?? 0) * Math.PI) / 180 : 0;
  const chDriftHz = isImpaired ? (channel.freqOffsetHz ?? 0) : 0;
  const chBwEnabled = isImpaired && Boolean(channel.bandwidthLimitEnabled);
  const chBwHalf = Math.min(0.45 * fs, Math.max(40, (channel.bandwidthHz ?? 6000) * 0.5));

  const txEnvAmp = Ac * txGain;
  const txPowerW = 0.5 * txEnvAmp * txEnvAmp;
  const rxCleanPowerW = chGain * chGain * txPowerW;

  const awgnPow =
    isImpaired && channel.noiseEnabled
      ? channel.awgnMode === 'power'
        ? Math.max(0, channel.awgnPowerW ?? 0.005)
        : rxCleanPowerW / Math.pow(10, channel.snrDb / 10)
      : 0;
  const thermTheoPow =
    1.380649e-23 *
    Math.max(1, channel.temperatureK ?? 290) *
    Math.max(1, channel.noiseBandwidthHz ?? 4000);
  const thermPow =
    isImpaired && channel.thermalNoiseEnabled
      ? thermTheoPow * Math.pow(10, (channel.thermalPreampGainDb ?? 110) / 10)
      : 0;
  const sigmaNoise = Math.sqrt(Math.max(0, awgnPow + thermPow));

  const impEnabled = isImpaired && Boolean(channel.impulseNoiseEnabled);
  const impAmp = channel.impulseAmplitude ?? 1.2;
  const impProb = (channel.impulseRatePerSec ?? 12) / fs;
  const impDurSamples = Math.max(1, Math.round(((channel.impulseDurationMs ?? 1.5) / 1000) * fs));
  let impRemaining = 0;
  let impVal = 0;

  const nbEnabled = isImpaired && Boolean(channel.narrowbandInterfererEnabled);
  const nbAmp = channel.narrowbandAmplitude ?? 0.35;
  const nbDeltaHz = (channel.narrowbandFreqHz ?? fc + 500) - fc;
  const nbPhase0 = ((channel.narrowbandPhaseDeg ?? 0) * Math.PI) / 180;

  // Compute received complex baseband I/Q
  let rxI: Float64Array = new Float64Array(N);
  let rxQ: Float64Array = new Float64Array(N);
  const rng = createRng(seedBase);
  const gaussPair = () => {
    const u1 = Math.max(1e-12, rng());
    const u2 = rng();
    const r = Math.sqrt(-2 * Math.log(u1));
    return [r * Math.cos(2 * Math.PI * u2), r * Math.sin(2 * Math.PI * u2)] as const;
  };

  let rxInPowSum = 0;
  let noisePowSum = 0;
  const maxCapture = options?.maxCapturePoints ?? 1400;
  const stride = Math.max(1, Math.floor(N / maxCapture));
  const previewTimeSec: number[] = [];
  const previewOrig: number[] = [];
  const previewTxEnv: number[] = [];
  const previewChEnv: number[] = [];

  const chunkSize = 16384;
  for (let start = 0; start < N; start += chunkSize) {
    if (options?.abortSignal?.aborted) {
      throw new Error('PM audio processing cancelled.');
    }
    const end = Math.min(N, start + chunkSize);
    for (let i = start; i < end; i++) {
      const ang = phiC + txPhaseDev[i] + chPhaseRad + 2 * Math.PI * chDriftHz * (i * dt);
      let iSig = chGain * txEnvAmp * Math.cos(ang);
      let qSig = chGain * txEnvAmp * Math.sin(ang);

      let nI = 0;
      let nQ = 0;
      if (sigmaNoise > 0) {
        const [g0, g1] = gaussPair();
        nI += sigmaNoise * g0;
        nQ += sigmaNoise * g1;
      }
      if (impEnabled) {
        if (impRemaining > 0) {
          nI += impVal;
          impRemaining--;
        } else if (rng() < impProb) {
          impVal = (rng() < 0.5 ? -1 : 1) * impAmp * (0.65 + 0.35 * rng());
          nI += impVal;
          impRemaining = Math.max(0, impDurSamples - 1);
        }
      }
      if (nbEnabled) {
        const intAng = 2 * Math.PI * nbDeltaHz * (i * dt) + nbPhase0;
        nI += nbAmp * Math.cos(intAng);
        nQ += nbAmp * Math.sin(intAng);
      }

      iSig += nI;
      qSig += nQ;
      rxI[i] = iSig;
      rxQ[i] = qSig;

      rxInPowSum += 0.5 * (iSig * iSig + qSig * qSig);
      noisePowSum += 0.5 * (nI * nI + nQ * nQ);

      if (i % stride === 0) {
        previewTimeSec.push(i * dt);
        previewOrig.push(samples[i]);
        previewTxEnv.push(txEnvAmp);
        previewChEnv.push(Math.hypot(iSig, qSig));
      }
    }

    options?.onChunkProgress?.(Math.round((end / Math.max(1, N)) * 45));
    if (options?.yieldToUi && end < N) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  if (chBwEnabled) {
    rxI = applyPrecisionZeroPhaseLpf(rxI, fs, chBwHalf);
    rxQ = applyPrecisionZeroPhaseLpf(rxQ, fs, chBwHalf);
  }

  // =========================================================================
  // PARALLEL RECEIVER A: COMPLEX BASEBAND TYPE-2 PLL
  // =========================================================================
  const Kd = Math.max(0.05, pll.phaseDetectorGain);
  let kpLoop: number;
  let kiLoop: number;
  if (pll.paramMode === 'bw-damping') {
    const zeta = Math.max(0.2, pll.dampingFactor);
    const bn = Math.max(10, Math.min(0.25 * fs, pll.loopBandwidthHz));
    const wn = (2 * Math.PI * bn) / (zeta + 1 / (4 * zeta));
    kpLoop = (2 * zeta * wn) / (2 * Math.PI * Kd);
    kiLoop = (wn * wn) / (2 * Math.PI * Kd);
  } else {
    kpLoop = Math.max(0, pll.kpGain);
    kiLoop = Math.max(0, pll.kiGain);
  }
  const fInitOffset = pll.linkInitFreqToFc ? 0 : pll.initialFreqHz - fc;
  let thetaNco = ((tx.carrierPhaseDeg + pll.initialPhaseDeg) * Math.PI) / 180;
  let integHz = 0;
  const maxRangeHz = Math.max(10, pll.ncoRangeHz);

  const trackedPhase = new Float64Array(N);
  const absPhiErr = new Float64Array(N);
  const pllFftRms = Math.max(1e-6, chGain * txEnvAmp);

  for (let start = 0; start < N; start += chunkSize) {
    if (options?.abortSignal?.aborted) {
      throw new Error('PM audio processing cancelled.');
    }
    const end = Math.min(N, start + chunkSize);
    for (let i = start; i < end; i++) {
      let iFe = rxI[i];
      let qFe = rxQ[i];
      const mag = Math.hypot(iFe, qFe);
      if (pll.limiterEnabled) {
        const lim = mag > 1e-9 ? Math.tanh((mag / pllFftRms) * 2.2) / mag : 0;
        iFe *= lim;
        qFe *= lim;
      } else {
        const s = 1 / Math.max(1e-6, mag);
        iFe *= s;
        qFe *= s;
      }

      const cosT = Math.cos(thetaNco);
      const sinT = Math.sin(thetaNco);
      // sin(phi_rx - theta_nco) = Im(z_fe * exp(-j*theta_nco))
      const sinErr = Math.max(-1, Math.min(1, qFe * cosT - iFe * sinT));
      const phiErr = Math.asin(sinErr);
      const vd = Kd * sinErr;

      trackedPhase[i] = thetaNco + phiErr;
      absPhiErr[i] = Math.abs(phiErr);

      integHz = Math.max(-maxRangeHz, Math.min(maxRangeHz, integHz + kiLoop * vd * dt));
      const fCtrl = Math.max(-maxRangeHz, Math.min(maxRangeHz, fInitOffset + kpLoop * vd + integHz));
      thetaNco += 2 * Math.PI * fCtrl * dt;
    }

    options?.onChunkProgress?.(45 + Math.round((end / Math.max(1, N)) * 30));
    if (options?.yieldToUi && end < N) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  // Detrend trackedPhase linearly to remove residual carrier freq/phase offset
  const fitStart = Math.min(Math.floor(N * 0.25), Math.round(0.03 * fs));
  const fitCount = Math.max(8, N - fitStart);
  let sumT = 0,
    sumP = 0;
  for (let i = fitStart; i < N; i++) {
    sumT += i * dt;
    sumP += trackedPhase[i];
  }
  const meanT = sumT / fitCount;
  const meanP = sumP / fitCount;
  let numFit = 0,
    denFit = 0;
  for (let i = fitStart; i < N; i++) {
    const dtFit = i * dt - meanT;
    numFit += dtFit * (trackedPhase[i] - meanP);
    denFit += dtFit * dtFit;
  }
  const estOmegaDrift = denFit > 1e-18 ? numFit / denFit : 0;
  const estPhase0 = meanP - estOmegaDrift * meanT;
  const pllRawMsg = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    pllRawMsg[i] = (trackedPhase[i] - (estOmegaDrift * (i * dt) + estPhase0)) / kpPm;
  }
  const pllLpf = applyPrecisionZeroPhaseLpf(
    pllRawMsg,
    fs,
    Math.min(0.45 * fs, Math.max(100, pll.outputLpfCutoffHz))
  );
  const pllOut = new Float64Array(N);
  for (let i = 0; i < N; i++) pllOut[i] = pllLpf[i] * pll.outputGain;

  // =========================================================================
  // PARALLEL RECEIVER B: DIFFERENTIATOR + COMPLEX FM DISCRIMINATOR + INTEGRATOR
  // =========================================================================
  const dI = computeNoiseSafeDerivative(rxI, fs, discriminator.differentiatorMode);
  const dQ = computeNoiseSafeDerivative(rxQ, fs, discriminator.differentiatorMode);
  const freqDevEst = new Float64Array(N);
  let freqSum = 0;
  for (let i = 0; i < N; i++) {
    const magSq = rxI[i] * rxI[i] + rxQ[i] * rxQ[i] + 1e-9;
    const omegaInst = (rxI[i] * dQ[i] - rxQ[i] * dI[i]) / magSq;
    const fEst = (omegaInst / (2 * Math.PI)) * discriminator.discriminatorSensitivity;
    freqDevEst[i] = fEst;
    freqSum += fEst;
  }
  const meanFreqDrift = freqSum / Math.max(1, N);
  const scaledDeriv = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    scaledDeriv[i] = ((2 * Math.PI) / kpPm) * (freqDevEst[i] - meanFreqDrift);
  }

  const discInteg = new Float64Array(N);
  if (discriminator.integratorMode === 'leaky') {
    const decay = Math.exp(-dt / Math.max(0.01, discriminator.integratorTauSec));
    let y = 0;
    for (let i = 0; i < N; i++) {
      y = y * decay + scaledDeriv[i] * dt;
      discInteg[i] = y;
    }
  } else {
    let acc = 0;
    for (let i = 1; i < N; i++) {
      acc += 0.5 * (scaledDeriv[i - 1] + scaledDeriv[i]) * dt;
      discInteg[i] = acc;
    }
  }

  let discDetrended = discInteg;
  if (discriminator.dcRestorationEnabled) {
    let sT = 0,
      sY = 0;
    for (let i = 0; i < N; i++) {
      sT += i * dt;
      sY += discInteg[i];
    }
    const mT = sT / Math.max(1, N);
    const mY = sY / Math.max(1, N);
    let nL = 0,
      dL = 0;
    for (let i = 0; i < N; i++) {
      const dx = i * dt - mT;
      nL += dx * (discInteg[i] - mY);
      dL += dx * dx;
    }
    const sl = dL > 1e-18 ? nL / dL : 0;
    const ic = mY - sl * mT;
    const lin = new Float64Array(N);
    for (let i = 0; i < N; i++) lin[i] = discInteg[i] - (sl * (i * dt) + ic);
    const trend = applyPrecisionZeroPhaseLpf(
      lin,
      fs,
      Math.max(0.1, Math.min(25, discriminator.dcCutoffHz))
    );
    discDetrended = new Float64Array(N);
    let meanHpf = 0;
    for (let i = 0; i < N; i++) {
      discDetrended[i] = lin[i] - trend[i];
      meanHpf += discDetrended[i];
    }
    meanHpf /= Math.max(1, N);
    for (let i = 0; i < N; i++) discDetrended[i] -= meanHpf;
  }

  const discLpf = applyPrecisionZeroPhaseLpf(
    discDetrended,
    fs,
    Math.min(0.45 * fs, Math.max(100, discriminator.outputLpfCutoffHz))
  );
  const discOut = new Float64Array(N);
  for (let i = 0; i < N; i++) discOut[i] = discLpf[i] * discriminator.outputGain;

  options?.onChunkProgress?.(100);

  const previewPll: number[] = [];
  const previewDisc: number[] = [];
  const previewErrPll: number[] = [];
  const previewErrDisc: number[] = [];
  for (let i = 0; i < N; i += stride) {
    previewPll.push(pllOut[i]);
    previewDisc.push(discOut[i]);
    previewErrPll.push(pllOut[i] - samples[i]);
    previewErrDisc.push(discOut[i] - samples[i]);
  }

  const noisePowerW = noisePowSum / Math.max(1, N);
  const rxInputPowerW = rxInPowSum / Math.max(1, N);
  const channelSnrDb =
    noisePowerW > 1e-18 && rxCleanPowerW > 0
      ? 10 * Math.log10(rxCleanPowerW / noisePowerW)
      : Infinity;

  const holdSamples = Math.max(4, Math.round(0.004 * fs));
  let lockIdx: number | null = null;
  let consecutive = 0;
  for (let i = 0; i < N; i++) {
    if (absPhiErr[i] < 0.35) {
      consecutive++;
      if (consecutive >= holdSamples) {
        lockIdx = i - holdSamples + 1;
        break;
      }
    } else {
      consecutive = 0;
    }
  }
  const estDriftHz = estOmegaDrift / (2 * Math.PI);
  const residualFreqErrHz = Math.abs(chDriftHz - estDriftHz);

  return {
    pllOut,
    discOut,
    previewTimeSec,
    previewOrig,
    previewTxEnv,
    previewChEnv,
    previewPll,
    previewDisc,
    previewErrPll,
    previewErrDisc,
    pllLocked: residualFreqErrHz < Math.max(8, fc * 0.02),
    pllAcqDelayMs: lockIdx !== null ? (lockIdx / fs) * 1000 : null,
    pllResidualFreqErrHz: residualFreqErrHz,
    txPowerW,
    rxInputPowerW,
    noisePowerW,
    channelSnrDb,
  };
}

export async function processFullAudioPm(
  audioData: MultiChannelAudioData,
  audioChannel: AudioChannelChoice,
  preserveStereo: boolean,
  config: PmEndToEndConfig,
  options?: {
    yieldToUi?: boolean;
    onProgress?: (pct: number, detail: string) => void;
    abortSignal?: AbortSignal;
  }
): Promise<FullAudioPmResult> {
  const fs = audioData.sampleRate;
  const isStereo = preserveStereo && audioData.channels >= 2;
  const primarySrc =
    audioChannel === 'left'
      ? audioData.left
      : audioChannel === 'right'
        ? audioData.right
        : audioData.mono;
  const primary = Float64Array.from(primarySrc);
  const N = primary.length;

  options?.onProgress?.(4, `Processing full PM audio (${(N / fs).toFixed(2)} s)…`);
  const resL = await runChunkedComplexPmPass(primary, fs, config, config.channel.noiseSeed ?? 42, {
    yieldToUi: options?.yieldToUi,
    abortSignal: options?.abortSignal,
    onChunkProgress: (p) =>
      options?.onProgress?.(
        4 + Math.round(p * (isStereo ? 0.45 : 0.92)),
        isStereo ? 'PM Left channel TX → Channel → PLL & Discriminator RX' : 'PM Audio TX → Channel → Receivers'
      ),
  });

  let pllR = resL.pllOut;
  let discR = resL.discOut;
  if (isStereo) {
    const rightSrc = Float64Array.from(audioData.right);
    const resR = await runChunkedComplexPmPass(
      rightSrc,
      fs,
      config,
      (config.channel.noiseSeed ?? 42) + 997,
      {
        yieldToUi: options?.yieldToUi,
        abortSignal: options?.abortSignal,
        onChunkProgress: (p) =>
          options?.onProgress?.(50 + Math.round(p * 0.46), 'PM Right channel TX → Channel → Receivers'),
      }
    );
    pllR = resR.pllOut;
    discR = resR.discOut;
  }

  const pllMono32 = new Float32Array(N);
  const discMono32 = new Float32Array(N);
  const pllR32 = new Float32Array(N);
  const discR32 = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    pllMono32[i] = isStereo ? 0.5 * (resL.pllOut[i] + pllR[i]) : resL.pllOut[i];
    discMono32[i] = isStereo ? 0.5 * (resL.discOut[i] + discR[i]) : resL.discOut[i];
    if (isStereo) {
      pllR32[i] = pllR[i];
      discR32[i] = discR[i];
    }
  }

  const pllWavBlob = isStereo
    ? createWavBlobFromStereo(Float32Array.from(resL.pllOut), pllR32, fs)
    : createWavBlobFromMono(pllMono32, fs);

  const discWavBlob = isStereo
    ? createWavBlobFromStereo(Float32Array.from(resL.discOut), discR32, fs)
    : createWavBlobFromMono(discMono32, fs);

  const perfPll = computePerformanceComparison(primary, resL.pllOut, 0.02);
  const perfDisc = computePerformanceComparison(primary, resL.discOut, 0.02);

  const specLen = Math.min(N, 8192);
  const specOrig = computeSpectrum(primary.subarray(0, specLen), fs, 'hann', 4096);
  const specPll = computeSpectrum(resL.pllOut.subarray(0, specLen), fs, 'hann', 4096);
  const specDisc = computeSpectrum(resL.discOut.subarray(0, specLen), fs, 'hann', 4096);

  const meanAbs = (arr: Float64Array) => {
    let s = 0;
    for (let i = 0; i < arr.length; i++) s += Math.abs(arr[i]);
    return s / Math.max(1, arr.length);
  };

  const dur = N / fs;
  const baseMetrics = {
    fileName: audioData.fileName,
    originalDurationSec: dur,
    recoveredDurationSec: dur,
    originalSampleCount: N,
    recoveredSampleCount: N,
    originalSampleRate: fs,
    recoveredSampleRate: fs,
    processingSampleRate: fs,
    channelsProcessed: isStereo ? 2 : 1,
    isStereoOutput: isStereo,
    txPowerW: resL.txPowerW,
    rxInputPowerW: resL.rxInputPowerW,
    noisePowerW: resL.noisePowerW,
    channelSnrDb: resL.channelSnrDb,
    rxOutputPowerW: 0,
    conversionGainDb: 0,
    cascadedNoiseFigureDb: 0,
    rfImageRejectionDb: 0,
    ifAdjacentRejectionDb: 0,
  };

  const pllSuperhetCompat: FullAudioSuperhetResult = {
    recoveredLeft: Float32Array.from(resL.pllOut),
    recoveredRight: isStereo ? pllR32 : null,
    recoveredWavBlob: pllWavBlob,
    previewTimeSec: resL.previewTimeSec,
    previewOrig: resL.previewOrig,
    previewTxEnv: resL.previewTxEnv,
    previewChEnv: resL.previewChEnv,
    previewRec: resL.previewPll,
    previewErr: resL.previewErrPll,
    spectrumOrig: specOrig,
    spectrumRec: specPll,
    metrics: {
      ...baseMetrics,
      rxOutputPowerW: perfPll.recStats.avgPowerW,
      mse: perfPll.mse,
      rmse: perfPll.rmse,
      outputSnrDb: perfPll.outputSnrDb,
      correlation: perfPll.correlation,
      peakAbsError: perfPll.peakError,
      meanAbsError: meanAbs(perfPll.errorSignal),
    },
  };

  const discSuperhetCompat: FullAudioSuperhetResult = {
    recoveredLeft: Float32Array.from(resL.discOut),
    recoveredRight: isStereo ? discR32 : null,
    recoveredWavBlob: discWavBlob,
    previewTimeSec: resL.previewTimeSec,
    previewOrig: resL.previewOrig,
    previewTxEnv: resL.previewTxEnv,
    previewChEnv: resL.previewChEnv,
    previewRec: resL.previewDisc,
    previewErr: resL.previewErrDisc,
    spectrumOrig: specOrig,
    spectrumRec: specDisc,
    metrics: {
      ...baseMetrics,
      rxOutputPowerW: perfDisc.recStats.avgPowerW,
      mse: perfDisc.mse,
      rmse: perfDisc.rmse,
      outputSnrDb: perfDisc.outputSnrDb,
      correlation: perfDisc.correlation,
      peakAbsError: perfDisc.peakError,
      meanAbsError: meanAbs(perfDisc.errorSignal),
    },
  };

  const discDelayMs = 1000 / Math.max(20, config.discriminator.outputLpfCutoffHz);
  options?.onProgress?.(100, 'Complete PM audio link ready');

  return {
    pllSuperhetCompat,
    discSuperhetCompat,
    pllWavBlob,
    discWavBlob,
    pllRecoveredMono: pllMono32,
    discRecoveredMono: discMono32,
    previewTimeSec: resL.previewTimeSec,
    previewOrig: resL.previewOrig,
    previewPll: resL.previewPll,
    previewDisc: resL.previewDisc,
    spectrumOrig: specOrig,
    spectrumPll: specPll,
    spectrumDisc: specDisc,
    metrics: {
      originalDurationSec: dur,
      recoveredDurationSec: dur,
      originalSampleCount: N,
      recoveredSampleCount: N,
      sampleRateHz: fs,
      channelsProcessed: isStereo ? 2 : 1,
      isStereoOutput: isStereo,
      pll: {
        mse: perfPll.mse,
        rmse: perfPll.rmse,
        correlation: perfPll.correlation,
        outputSnrDb: perfPll.outputSnrDb,
        acquisitionDelayMs: resL.pllAcqDelayMs,
        locked: resL.pllLocked,
        residualFreqErrorHz: resL.pllResidualFreqErrHz,
      },
      disc: {
        mse: perfDisc.mse,
        rmse: perfDisc.rmse,
        correlation: perfDisc.correlation,
        outputSnrDb: perfDisc.outputSnrDb,
        recoveryDelayMs: discDelayMs,
      },
    },
  };
}

export function processVideoPlanePmSynchronously(
  planeNorm01: Float64Array,
  config: PmEndToEndConfig,
  seed: number
): {
  pll01: Float64Array;
  disc01: Float64Array;
  txEnv: Float64Array;
  chEnv: Float64Array;
  pllLocked: boolean;
} {
  const N = planeNorm01.length;
  const fs = 10000;
  const dt = 1 / fs;
  const { tx, channel, pll, discriminator } = config;
  const Ac = Math.max(0.1, tx.carrierAmplitudeV);
  const kpPm = Math.max(0.1, tx.kpRadPerV);
  const isDirect = tx.method === 'direct';
  const txGain = isDirect ? tx.directOutputGain * tx.directModulatorGain : tx.indirectOutputGain;
  const msgGain = isDirect ? tx.directMessageGain : tx.indirectMessageGain * tx.vcoSensitivityScale;

  // Map pixel [0..1] to bipolar [-1..1] message so zero-mean & DC-restoration behave faithfully
  const meanOrig = (() => {
    let s = 0;
    for (let i = 0; i < N; i++) s += planeNorm01[i];
    return s / Math.max(1, N);
  })();
  const msg = new Float64Array(N);
  for (let i = 0; i < N; i++) msg[i] = (planeNorm01[i] - meanOrig) * 2 * msgGain;

  const isImpaired = channel.mode === 'impaired';
  const chGain = isImpaired ? Math.max(0.01, channel.gain) : 1.0;
  const chDriftHz = isImpaired ? (channel.freqOffsetHz ?? 0) : 0;
  const txEnvAmp = Ac * txGain;
  const rxCleanPowerW = 0.5 * Math.pow(chGain * txEnvAmp, 2);

  const awgnPow =
    isImpaired && channel.noiseEnabled
      ? channel.awgnMode === 'power'
        ? Math.max(0, channel.awgnPowerW ?? 0.005)
        : rxCleanPowerW / Math.pow(10, channel.snrDb / 10)
      : 0;
  const sigma = Math.sqrt(Math.max(0, awgnPow));
  const rng = createRng(seed);

  let rxI: Float64Array = new Float64Array(N);
  let rxQ: Float64Array = new Float64Array(N);
  const txEnv = new Float64Array(N);
  const chEnv = new Float64Array(N);

  for (let i = 0; i < N; i++) {
    const ang = kpPm * msg[i] + 2 * Math.PI * chDriftHz * (i * dt);
    let iS = chGain * txEnvAmp * Math.cos(ang);
    let qS = chGain * txEnvAmp * Math.sin(ang);
    if (sigma > 0) {
      const u1 = Math.max(1e-12, rng());
      const u2 = rng();
      const mag = sigma * Math.sqrt(-2 * Math.log(u1));
      iS += mag * Math.cos(2 * Math.PI * u2);
      qS += mag * Math.sin(2 * Math.PI * u2);
    }
    rxI[i] = iS;
    rxQ[i] = qS;
    txEnv[i] = txEnvAmp;
    chEnv[i] = Math.hypot(iS, qS);
  }

  if (isImpaired && channel.bandwidthLimitEnabled) {
    const bwHalf = Math.min(0.45 * fs, Math.max(40, (channel.bandwidthHz ?? 3000) * 0.5));
    rxI = applyPrecisionZeroPhaseLpf(rxI, fs, bwHalf);
    rxQ = applyPrecisionZeroPhaseLpf(rxQ, fs, bwHalf);
  }

  // PLL recovery
  const Kd = Math.max(0.05, pll.phaseDetectorGain);
  const zeta = Math.max(0.4, pll.dampingFactor);
  const bn = Math.max(400, Math.min(0.2 * fs, pll.loopBandwidthHz * 8));
  const wn = (2 * Math.PI * bn) / (zeta + 1 / (4 * zeta));
  const kpLoop = (2 * zeta * wn) / (2 * Math.PI * Kd);
  const kiLoop = (wn * wn) / (2 * Math.PI * Kd);

  let theta = 0;
  let integHz = 0;
  const tracked = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const mag = Math.max(1e-6, Math.hypot(rxI[i], rxQ[i]));
    const iFe = rxI[i] / mag;
    const qFe = rxQ[i] / mag;
    const sinErr = Math.max(-1, Math.min(1, qFe * Math.cos(theta) - iFe * Math.sin(theta)));
    const phiErr = Math.asin(sinErr);
    tracked[i] = theta + phiErr;
    const vd = Kd * sinErr;
    integHz = Math.max(-1500, Math.min(1500, integHz + kiLoop * vd * dt));
    const fCtrl = Math.max(-1500, Math.min(1500, kpLoop * vd + integHz));
    theta += 2 * Math.PI * fCtrl * dt;
  }

  const slopeOmega = 2 * Math.PI * chDriftHz;
  const pll01 = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const estMsg = (tracked[i] - slopeOmega * (i * dt)) / (kpPm * msgGain);
    pll01[i] = Math.max(0, Math.min(1, estMsg * 0.5 + meanOrig));
  }

  // Discriminator recovery (exact discrete complex phase-difference discriminator -> integrator -> DC restore)
  const dOmega = new Float64Array(N);
  let meanOm = 0;
  for (let i = 1; i < N; i++) {
    const cross = rxI[i - 1] * rxQ[i] - rxQ[i - 1] * rxI[i];
    const dot = rxI[i - 1] * rxI[i] + rxQ[i - 1] * rxQ[i];
    const dPhi = Math.atan2(cross, dot);
    const estDeriv = dPhi / (dt * kpPm * msgGain);
    dOmega[i] = estDeriv;
    meanOm += estDeriv;
  }
  meanOm /= Math.max(1, N - 1);
  const discInteg = new Float64Array(N);
  let acc = 0;
  for (let i = 1; i < N; i++) {
    acc += (dOmega[i] - meanOm) * dt;
    discInteg[i] = acc;
  }
  let meanDisc = 0;
  for (let i = 0; i < N; i++) meanDisc += discInteg[i];
  meanDisc /= Math.max(1, N);
  const disc01 = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    disc01[i] = Math.max(0, Math.min(1, (discInteg[i] - meanDisc) * 0.5 + meanOrig));
  }

  return {
    pll01,
    disc01,
    txEnv,
    chEnv,
    pllLocked: Math.abs(chDriftHz) < 1200,
  };
}

export function buildPmVideoFrameResult(
  frame: ExtractedVideoFrameData,
  recNorm: Float64Array[],
  txEnvArr: Float64Array,
  chEnvArr: Float64Array,
  component: VideoComponentChoice,
  scanMode: VideoExtractionMode,
  scanPosition?: number
): SuperhetVideoFrameResult {
  const w = frame.width;
  const h = frame.height;
  const pixCount = w * h;
  const orig = frame.rgba;
  const recRgba = new Uint8ClampedArray(orig.length);
  const errRgba = new Uint8ClampedArray(orig.length);

  const mapIndex = (p: number) => {
    if (scanMode === 'vertical') {
      const col = Math.floor(p / h);
      const row = p % h;
      return row * w + col;
    }
    return p;
  };

  if (component === 'rgb') {
    for (let p = 0; p < pixCount; p++) {
      const idx = mapIndex(p) * 4;
      recRgba[idx] = Math.round(recNorm[0][p] * 255);
      recRgba[idx + 1] = Math.round(recNorm[1][p] * 255);
      recRgba[idx + 2] = Math.round(recNorm[2][p] * 255);
      recRgba[idx + 3] = 255;
    }
  } else {
    for (let p = 0; p < pixCount; p++) {
      const idx = mapIndex(p) * 4;
      const v = Math.round(recNorm[0][p] * 255);
      recRgba[idx] = component === 'green' || component === 'blue' ? 0 : v;
      recRgba[idx + 1] = component === 'red' || component === 'blue' ? 0 : v;
      recRgba[idx + 2] = component === 'red' || component === 'green' ? 0 : v;
      recRgba[idx + 3] = 255;
    }
  }

  let sqErr = 0;
  let absErr = 0;
  let sumA = 0;
  let sumB = 0;
  const origScalar = new Float64Array(pixCount);
  const recScalar = new Float64Array(pixCount);

  for (let p = 0; p < pixCount; p++) {
    const idx = p * 4;
    const oVal =
      component === 'rgb'
        ? (orig[idx] + orig[idx + 1] + orig[idx + 2]) / 3
        : component === 'red'
          ? orig[idx]
          : component === 'green'
            ? orig[idx + 1]
            : component === 'blue'
              ? orig[idx + 2]
              : 0.299 * orig[idx] + 0.587 * orig[idx + 1] + 0.114 * orig[idx + 2];
    const rVal =
      component === 'rgb'
        ? (recRgba[idx] + recRgba[idx + 1] + recRgba[idx + 2]) / 3
        : component === 'red'
          ? recRgba[idx]
          : component === 'green'
            ? recRgba[idx + 1]
            : component === 'blue'
              ? recRgba[idx + 2]
              : recRgba[idx];
    origScalar[p] = oVal;
    recScalar[p] = rVal;
    sumA += oVal;
    sumB += rVal;

    const d = rVal - oVal;
    sqErr += d * d;
    absErr += Math.abs(d);
    const vis = Math.min(255, Math.abs(d) * 3);
    errRgba[idx] = vis;
    errRgba[idx + 1] = Math.round(vis * 0.3);
    errRgba[idx + 2] = 0;
    errRgba[idx + 3] = 255;
  }

  const mse = sqErr / Math.max(1, pixCount);
  const rmse = Math.sqrt(mse);
  const psnrDb = mse > 1e-6 ? 10 * Math.log10((255 * 255) / mse) : 60;
  const ssim = computeFrameSSIM(orig, recRgba, w, h);

  const meanA = sumA / Math.max(1, pixCount);
  const meanB = sumB / Math.max(1, pixCount);
  let cov = 0,
    varA = 0,
    varB = 0;
  for (let p = 0; p < pixCount; p++) {
    const da = origScalar[p] - meanA;
    const db = recScalar[p] - meanB;
    cov += da * db;
    varA += da * da;
    varB += db * db;
  }
  const correlation = Math.sqrt(varA * varB) > 1e-9 ? cov / Math.sqrt(varA * varB) : 0;

  const isVert = scanMode === 'vertical';
  const lineLen = isVert ? h : w;
  const pos = Math.max(
    0,
    Math.min((isVert ? w : h) - 1, scanPosition ?? Math.floor((isVert ? w : h) / 2))
  );
  const scanOrig: number[] = new Array(lineLen);
  const scanTxEnv: number[] = new Array(lineLen);
  const scanChEnv: number[] = new Array(lineLen);
  const scanRec: number[] = new Array(lineLen);
  const scanErr: number[] = new Array(lineLen);
  for (let k = 0; k < lineLen; k++) {
    const pIdx = isVert ? pos * h + k : pos * w + k;
    const px = isVert ? pos : k;
    const py = isVert ? k : pos;
    const flatPix = py * w + px;
    scanOrig[k] = origScalar[flatPix] / 255;
    scanRec[k] = recScalar[flatPix] / 255;
    scanErr[k] = scanRec[k] - scanOrig[k];
    scanTxEnv[k] = txEnvArr[pIdx] ?? 0;
    scanChEnv[k] = chEnvArr[pIdx] ?? 0;
  }

  return {
    index: frame.index,
    timestampSec: frame.timestampSec,
    width: w,
    height: h,
    reconstructedRgba: recRgba,
    errorRgba: errRgba,
    mse,
    rmse,
    psnrDb,
    ssim,
    correlation,
    meanAbsError: absErr / Math.max(1, pixCount),
    scanOrig,
    scanTxEnv,
    scanChEnv,
    scanRec,
    scanErr,
  };
}

export async function processFullVideoPm(
  frames: ExtractedVideoFrameData[],
  videoMeta: ExtractedVideoMetadata,
  config: PmEndToEndConfig,
  options?: {
    scanMode?: VideoExtractionMode;
    component?: VideoComponentChoice;
    scanPosition?: number;
    videoAudio?: MultiChannelAudioData | null;
    yieldToUi?: boolean;
    onProgress?: (pct: number, detail: string) => void;
    abortSignal?: AbortSignal;
  }
): Promise<FullVideoPmResult> {
  const scanMode = options?.scanMode ?? 'horizontal';
  const component = options?.component ?? 'luminance';
  const pllFrames: SuperhetVideoFrameResult[] = [];
  const discFrames: SuperhetVideoFrameResult[] = [];

  let pllPsnr = 0,
    pllSsim = 0,
    pllCorr = 0,
    pllMse = 0,
    pllRmse = 0,
    pllMae = 0;
  let discPsnr = 0,
    discSsim = 0,
    discCorr = 0,
    discMse = 0,
    discRmse = 0,
    discMae = 0;
  let pllLockedFrames = 0;

  const total = frames.length;
  for (let fIdx = 0; fIdx < total; fIdx++) {
    if (options?.abortSignal?.aborted) {
      throw new Error('PM video reconstruction cancelled.');
    }

    const frame = frames[fIdx];
    const w = frame.width;
    const h = frame.height;
    const pixCount = w * h;
    const orig = frame.rgba;
    const seed = (config.channel.noiseSeed ?? 5150) + fIdx * 41;

    const mapIndex = (p: number) => {
      if (scanMode === 'vertical') {
        const col = Math.floor(p / h);
        const row = p % h;
        return row * w + col;
      }
      return p;
    };

    if (component === 'rgb') {
      const planes = [new Float64Array(pixCount), new Float64Array(pixCount), new Float64Array(pixCount)];
      for (let p = 0; p < pixCount; p++) {
        const idx = mapIndex(p) * 4;
        planes[0][p] = orig[idx] / 255;
        planes[1][p] = orig[idx + 1] / 255;
        planes[2][p] = orig[idx + 2] / 255;
      }
      const r0 = processVideoPlanePmSynchronously(planes[0], config, seed);
      const r1 = processVideoPlanePmSynchronously(planes[1], config, seed + 1);
      const r2 = processVideoPlanePmSynchronously(planes[2], config, seed + 2);
      if (r0.pllLocked) pllLockedFrames++;

      const pf = buildPmVideoFrameResult(frame, [r0.pll01, r1.pll01, r2.pll01], r0.txEnv, r0.chEnv, component, scanMode, options?.scanPosition);
      const df = buildPmVideoFrameResult(frame, [r0.disc01, r1.disc01, r2.disc01], r0.txEnv, r0.chEnv, component, scanMode, options?.scanPosition);
      pllFrames.push(pf);
      discFrames.push(df);
      pllPsnr += pf.psnrDb;
      pllSsim += pf.ssim;
      pllCorr += pf.correlation;
      pllMse += pf.mse;
      pllRmse += pf.rmse;
      pllMae += pf.meanAbsError;
      discPsnr += df.psnrDb;
      discSsim += df.ssim;
      discCorr += df.correlation;
      discMse += df.mse;
      discRmse += df.rmse;
      discMae += df.meanAbsError;
    } else {
      const plane = new Float64Array(pixCount);
      for (let p = 0; p < pixCount; p++) {
        const idx = mapIndex(p) * 4;
        plane[p] =
          component === 'red'
            ? orig[idx] / 255
            : component === 'green'
              ? orig[idx + 1] / 255
              : component === 'blue'
                ? orig[idx + 2] / 255
                : (0.299 * orig[idx] + 0.587 * orig[idx + 1] + 0.114 * orig[idx + 2]) / 255;
      }
      const res = processVideoPlanePmSynchronously(plane, config, seed);
      if (res.pllLocked) pllLockedFrames++;
      const pf = buildPmVideoFrameResult(frame, [res.pll01], res.txEnv, res.chEnv, component, scanMode, options?.scanPosition);
      const df = buildPmVideoFrameResult(frame, [res.disc01], res.txEnv, res.chEnv, component, scanMode, options?.scanPosition);
      pllFrames.push(pf);
      discFrames.push(df);
      pllPsnr += pf.psnrDb;
      pllSsim += pf.ssim;
      pllCorr += pf.correlation;
      pllMse += pf.mse;
      pllRmse += pf.rmse;
      pllMae += pf.meanAbsError;
      discPsnr += df.psnrDb;
      discSsim += df.ssim;
      discCorr += df.correlation;
      discMse += df.mse;
      discRmse += df.rmse;
      discMae += df.meanAbsError;
    }

    const pct = Math.round(((fIdx + 1) / Math.max(1, total)) * (options?.videoAudio ? 75 : 100));
    options?.onProgress?.(pct, `Reconstructing PM frame ${fIdx + 1}/${total}`);
    if (options?.yieldToUi && fIdx < total - 1) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  let audioRes: FullAudioPmResult | null = null;
  if (options?.videoAudio) {
    const audioConfig: PmEndToEndConfig = {
      ...config,
      pll: {
        ...config.pll,
        outputLpfCutoffHz: Math.max(1500, config.pll.outputLpfCutoffHz),
      },
      discriminator: {
        ...config.discriminator,
        outputLpfCutoffHz: Math.max(1500, config.discriminator.outputLpfCutoffHz),
      },
    };
    audioRes = await processFullAudioPm(
      options.videoAudio,
      'mono',
      options.videoAudio.channels >= 2,
      audioConfig,
      {
        yieldToUi: options.yieldToUi,
        abortSignal: options.abortSignal,
        onProgress: (p, msg) =>
          options.onProgress?.(75 + Math.round(p * 0.25), `Video Audio: ${msg}`),
      }
    );
  }

  const count = Math.max(1, total);
  const fpsOrig = videoMeta.targetFps ?? total / Math.max(1e-6, videoMeta.durationSec);
  const lastTs = pllFrames.length > 1 ? pllFrames[pllFrames.length - 1].timestampSec : 0;
  const frameStep = pllFrames.length > 1 ? lastTs / (pllFrames.length - 1) : videoMeta.durationSec;
  const recDur = Math.max(videoMeta.durationSec, lastTs + frameStep);

  const buildCompat = (
    frList: SuperhetVideoFrameResult[],
    audioCompat: FullAudioSuperhetResult | null,
    psnrSum: number,
    ssimSum: number,
    corrSum: number,
    mseSum: number,
    rmseSum: number,
    maeSum: number
  ): FullVideoSuperhetResult => ({
    frames: frList,
    audioResult: audioCompat,
    metrics: {
      fileName: videoMeta.fileName,
      originalDurationSec: videoMeta.durationSec,
      recoveredDurationSec: recDur,
      originalFrameCount: total,
      recoveredFrameCount: frList.length,
      originalFps: fpsOrig,
      recoveredFps: frList.length / Math.max(1e-6, recDur),
      originalResolution: `${videoMeta.extractWidth}×${videoMeta.extractHeight}`,
      recoveredResolution: `${videoMeta.extractWidth}×${videoMeta.extractHeight}`,
      processedFrames: frList.length,
      droppedFrames: 0,
      duplicatedFrames: 0,
      avgMse: mseSum / count,
      avgRmse: rmseSum / count,
      avgPsnrDb: psnrSum / count,
      avgSsim: ssimSum / count,
      avgCorrelation: corrSum / count,
      avgAbsError: maeSum / count,
      hasAudioTrack: Boolean(audioCompat),
      audioDurationSec: audioCompat ? audioCompat.metrics.recoveredDurationSec : null,
      avDurationDiffMs: audioCompat
        ? Math.abs(audioCompat.metrics.recoveredDurationSec - recDur) * 1000
        : null,
      cascadedNoiseFigureDb: 0,
    },
  });

  return {
    pllVideoCompat: buildCompat(
      pllFrames,
      audioRes?.pllSuperhetCompat ?? null,
      pllPsnr,
      pllSsim,
      pllCorr,
      pllMse,
      pllRmse,
      pllMae
    ),
    discVideoCompat: buildCompat(
      discFrames,
      audioRes?.discSuperhetCompat ?? null,
      discPsnr,
      discSsim,
      discCorr,
      discMse,
      discRmse,
      discMae
    ),
    metrics: {
      fileName: videoMeta.fileName,
      originalDurationSec: videoMeta.durationSec,
      recoveredDurationSec: recDur,
      originalFrameCount: total,
      processedFrames: pllFrames.length,
      pllAvgPsnrDb: pllPsnr / count,
      pllAvgSsim: pllSsim / count,
      pllAvgCorrelation: pllCorr / count,
      discAvgPsnrDb: discPsnr / count,
      discAvgSsim: discSsim / count,
      discAvgCorrelation: discCorr / count,
      pllLockedFrames,
      hasAudioTrack: Boolean(audioRes),
    },
  };
}
