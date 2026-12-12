import { zeroPhaseLowPass4th, resampleSignal } from './audioTx';
import { applyAWGNChannel } from './channel';
import { computeHilbertTransform } from './hilbert';
import type {
  ExtractedVideoFrameData,
  ExtractedVideoMetadata,
  MultiChannelAudioData,
  AudioChannelChoice,
} from './mediaInputs';
import { getAudioChannelArray, extractFullVideoFrames } from './mediaInputs';
import { createWavBlobFromMono, createWavBlobFromStereo } from './webAudio';
import type {
  ComparisonChannelConfig,
  ComparisonSchemeParams,
  ModulationSchemeId,
} from './modulationComparison';

export type CompareAudioChannelMode = 'stereo' | AudioChannelChoice;

export interface PreparedAudioSegment {
  samples: Float64Array;
  sampleRate: number;
  durationSec: number;
  actualStartSec: number;
  actualEndSec: number;
  bandwidthHz: number;
  channelMode: CompareAudioChannelMode;
  stereoLeftSamples?: Float64Array;
  stereoRightSamples?: Float64Array;
  label: string;
  equationText: string;
}

/**
 * Decodes WAV, MP3, AAC/M4A, OGG, FLAC, and WebM/MP4 audio files or microphone captures
 * into multi-channel PCM Float32Arrays using Web Audio API, always releasing the AudioContext.
 */
export async function decodeCompareAudioFile(file: File): Promise<MultiChannelAudioData> {
  if (!file || file.size === 0) {
    throw new Error('Selected audio file is empty (0 bytes).');
  }
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is not supported in this browser.');
  }

  const ctx = new AudioCtx();
  try {
    const arrayBuf = await file.arrayBuffer();
    let decoded: AudioBuffer;
    try {
      decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    } catch {
      throw new Error(
        `Could not decode "${file.name}". Ensure it is a valid WAV, MP3, M4A/AAC, OGG, FLAC, or WebM audio file.`
      );
    }

    if (!decoded || decoded.length === 0 || decoded.sampleRate <= 0) {
      throw new Error(`Decoded audio "${file.name}" contains no playable samples.`);
    }

    const left = new Float32Array(decoded.getChannelData(0));
    const channels = decoded.numberOfChannels;
    const right =
      channels > 1 ? new Float32Array(decoded.getChannelData(1)) : new Float32Array(left);
    const mono = new Float32Array(decoded.length);
    if (channels > 1) {
      for (let i = 0; i < decoded.length; i++) {
        mono[i] = 0.5 * (left[i] + right[i]);
      }
    } else {
      mono.set(left);
    }

    return {
      fileName: file.name,
      sampleRate: decoded.sampleRate,
      durationSec: decoded.length / decoded.sampleRate,
      channels,
      left,
      right,
      mono,
    };
  } finally {
    await ctx.close().catch(() => {
      // ignore close errors
    });
  }
}

/**
 * Builds an exact PCM WAV Blob from the decoded audio for the selected channel mode
 * and [startSec, startSec + durationSec] segment so playback always honors channel choice
 * and seeks accurately across all container formats (WAV, MP3, AAC/M4A, WebM, OGG).
 */
export function buildAudioSegmentWavBlob(
  audio: MultiChannelAudioData,
  channelChoice: CompareAudioChannelMode,
  startSec: number,
  durationSec: number
): Blob {
  const fs = Math.max(4000, audio.sampleRate);
  const clampedStart = Math.max(0, Math.min(Math.max(0, audio.durationSec - 0.04), startSec));
  const clampedDur = Math.max(
    0.04,
    Math.min(Math.max(0.04, audio.durationSec - clampedStart), durationSec)
  );
  const i0 = Math.max(0, Math.min(audio.mono.length - 1, Math.floor(clampedStart * fs)));
  const i1 = Math.min(
    audio.mono.length,
    Math.max(i0 + 1, Math.round((clampedStart + clampedDur) * fs))
  );

  if (channelChoice === 'stereo' && audio.channels > 1) {
    const lSlice = audio.left.subarray(i0, i1);
    const rSlice = audio.right.subarray(i0, i1);
    return createWavBlobFromStereo(lSlice, rSlice, fs);
  }
  const resolvedChoice: AudioChannelChoice =
    channelChoice === 'stereo' ? 'mono' : channelChoice;
  const src = getAudioChannelArray(audio, resolvedChoice);
  return createWavBlobFromMono(src.subarray(i0, i1), fs);
}

function normalizeZeroMean(arr: Float64Array): { mean: number; maxAbs: number } {
  let mean = 0;
  for (let i = 0; i < arr.length; i++) mean += arr[i];
  mean /= Math.max(1, arr.length);
  let maxAbs = 0;
  for (let i = 0; i < arr.length; i++) {
    arr[i] -= mean;
    const a = Math.abs(arr[i]);
    if (a > maxAbs) maxAbs = a;
  }
  return { mean, maxAbs };
}

/**
 * Extracts a playable, band-limited baseband segment from decoded audio (or mic recording),
 * anti-aliasing cleanly to workingFs so all 5 modulation techniques run fast and accurately.
 * Preserves Stereo (L+R), Mono, Left, or Right channel selection.
 */
export function prepareAudioSegmentForComparison(
  audio: MultiChannelAudioData,
  channelChoice: CompareAudioChannelMode,
  startSec: number,
  segmentDurSec: number,
  bandwidthHz: number,
  workingFs = 12000
): PreparedAudioSegment {
  const srcFs = Math.max(4000, audio.sampleRate);
  const clampedStart = Math.max(0, Math.min(Math.max(0, audio.durationSec - 0.04), startSec));
  const clampedDur = Math.max(
    0.04,
    Math.min(Math.max(0.04, audio.durationSec - clampedStart), segmentDurSec)
  );
  const safeW = Math.min(workingFs * 0.42, Math.max(200, bandwidthHz));

  const i0 = Math.max(0, Math.min(audio.mono.length - 8, Math.floor(clampedStart * srcFs)));
  const i1 = Math.min(
    audio.mono.length,
    Math.max(i0 + 16, Math.round((clampedStart + clampedDur) * srcFs))
  );

  if (channelChoice === 'stereo' && audio.channels > 1) {
    const rawL = new Float64Array(i1 - i0);
    const rawR = new Float64Array(i1 - i0);
    for (let i = 0; i < rawL.length; i++) {
      rawL[i] = audio.left[i0 + i];
      rawR[i] = audio.right[i0 + i];
    }
    const resL = resampleSignal(rawL, srcFs, workingFs, safeW);
    const resR = resampleSignal(rawR, srcFs, workingFs, safeW);
    const { maxAbs: maxL } = normalizeZeroMean(resL);
    const { maxAbs: maxR } = normalizeZeroMean(resR);
    const sharedPeak = Math.max(maxL, maxR);
    if (sharedPeak > 1e-4) {
      const scale = 1.0 / sharedPeak;
      for (let i = 0; i < resL.length; i++) {
        resL[i] *= scale;
        resR[i] *= scale;
      }
    }
    const mid = new Float64Array(resL.length);
    for (let i = 0; i < mid.length; i++) {
      mid[i] = 0.5 * (resL[i] + resR[i]);
    }
    return {
      samples: mid,
      sampleRate: workingFs,
      durationSec: mid.length / workingFs,
      actualStartSec: clampedStart,
      actualEndSec: clampedStart + clampedDur,
      bandwidthHz: safeW,
      channelMode: 'stereo',
      stereoLeftSamples: resL,
      stereoRightSamples: resR,
      label: `${audio.fileName} [STEREO, ${clampedStart.toFixed(2)}–${(clampedStart + clampedDur).toFixed(2)} s]`,
      equationText: `m(t) = 0.5·[L(t)+R(t)] Stereo [${clampedStart.toFixed(2)}–${(clampedStart + clampedDur).toFixed(2)} s, W=${safeW.toFixed(0)} Hz]`,
    };
  }

  const resolvedChoice: AudioChannelChoice =
    channelChoice === 'stereo' ? 'mono' : channelChoice;
  const src = getAudioChannelArray(audio, resolvedChoice);
  const sliceF64 = new Float64Array(i1 - i0);
  for (let i = 0; i < sliceF64.length; i++) {
    sliceF64[i] = src[i0 + i];
  }

  const resampled = resampleSignal(sliceF64, srcFs, workingFs, safeW);
  const { maxAbs } = normalizeZeroMean(resampled);
  if (maxAbs > 1e-4) {
    const scale = 1.0 / maxAbs;
    for (let i = 0; i < resampled.length; i++) {
      resampled[i] *= scale;
    }
  }

  return {
    samples: resampled,
    sampleRate: workingFs,
    durationSec: resampled.length / workingFs,
    actualStartSec: clampedStart,
    actualEndSec: clampedStart + clampedDur,
    bandwidthHz: safeW,
    channelMode: channelChoice,
    stereoLeftSamples: channelChoice === 'stereo' ? resampled : undefined,
    stereoRightSamples: channelChoice === 'stereo' ? resampled : undefined,
    label: `${audio.fileName} [${channelChoice.toUpperCase()}, ${clampedStart.toFixed(2)}–${(clampedStart + clampedDur).toFixed(2)} s]`,
    equationText: `m(t) = audio_${channelChoice}(t) [${clampedStart.toFixed(2)}–${(clampedStart + clampedDur).toFixed(2)} s, W=${safeW.toFixed(0)} Hz]`,
  };
}

export interface VideoFrameReconstruction {
  schemeId: ModulationSchemeId;
  reconstructedRgba: Uint8ClampedArray;
  errorRgba: Uint8ClampedArray;
  mse: number;
  rmse: number;
  psnrDb: number;
  outputSnrDb: number;
  correlation: number;
  channelSnrDb: number;
  origScanline: number[];
  reconScanline: number[];
  modRfSnippet: number[];
  rxRfSnippet: number[];
}

export interface VideoFrameComparisonBundle {
  frameIndex: number;
  timestampSec: number;
  width: number;
  height: number;
  originalGrayRgba: Uint8ClampedArray;
  reconstructions: Record<ModulationSchemeId, VideoFrameReconstruction>;
}

/**
 * Converts a 2D RGBA frame to a normalized grayscale pixel-intensity raster signal [0..1]
 * plus a zero-mean AC scanline representation, modulates through AM/DSB-SC/SSB-SC/FM/PM,
 * transmits through identical AWGN channel conditions, demodulates, and reconstructs the 2D frame.
 */
function transmitRasterThroughScheme(
  yNorm: Float64Array,
  frameWidth: number,
  scanRow: number,
  schemeId: ModulationSchemeId,
  schemeParams: ComparisonSchemeParams,
  channel: ComparisonChannelConfig,
  seed: number
): {
  recoveredPixels: Float64Array;
  channelSnrDb: number;
  modRfSnippet: number[];
  rxRfSnippet: number[];
} {
  const L = yNorm.length;
  const os = 4; // 4x RF oversampling relative to pixel clock (fc_norm = 0.25 cyc/sample)
  const N = L * os;
  const fcNorm = 0.25;

  // Center around 0 into [-1, +1] for carrier modulation while preserving true mean
  let meanY = 0;
  for (let i = 0; i < L; i++) meanY += yNorm[i];
  meanY /= Math.max(1, L);

  // Upsample smoothly to 4x RF grid
  const mRf = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const pos = n / os;
    const i0 = Math.floor(pos);
    const i1 = Math.min(L - 1, i0 + 1);
    const frac = pos - i0;
    const pVal = yNorm[Math.min(L - 1, i0)] * (1 - frac) + yNorm[i1] * frac;
    mRf[n] = (pVal - 0.5) * 2; // [-1, 1]
  }

  const transmitted = new Float64Array(N);

  if (schemeId === 'am') {
    const mu = Math.max(0.15, Math.min(1.8, schemeParams.am.modulationIndex));
    for (let n = 0; n < N; n++) {
      transmitted[n] = (1 + mu * mRf[n]) * Math.cos(2 * Math.PI * fcNorm * n);
    }
  } else if (schemeId === 'dsb') {
    for (let n = 0; n < N; n++) {
      transmitted[n] = mRf[n] * Math.cos(2 * Math.PI * fcNorm * n);
    }
  } else if (schemeId === 'ssb') {
    const mAcPix = new Float64Array(L);
    for (let i = 0; i < L; i++) mAcPix[i] = (yNorm[i] - 0.5) * 2;
    const mHatPix = computeHilbertTransform(mAcPix);
    const sign = schemeParams.ssb.sideband === 'USB' ? -1 : 1;
    for (let n = 0; n < N; n++) {
      const pos = n / os;
      const i0 = Math.floor(pos);
      const i1 = Math.min(L - 1, i0 + 1);
      const frac = pos - i0;
      const mHatRf = mHatPix[Math.min(L - 1, i0)] * (1 - frac) + mHatPix[i1] * frac;
      const w = 2 * Math.PI * fcNorm * n;
      transmitted[n] = mRf[n] * Math.cos(w) + sign * mHatRf * Math.sin(w);
    }
  } else if (schemeId === 'fm') {
    // Map kf slider (20..260 Hz/V) into normalized deviation index without aliasing fcNorm=0.25
    const kfNorm = Math.min(0.11, Math.max(0.012, (schemeParams.fm.kf / 120) * 0.055));
    let phase = 0;
    for (let n = 0; n < N; n++) {
      phase += 2 * Math.PI * kfNorm * mRf[n];
      transmitted[n] = Math.cos(2 * Math.PI * fcNorm * n + phase);
    }
  } else {
    // PM: s(t) = cos(2*pi*fc*n + kp * m(t))
    const kp = Math.max(0.2, Math.min(3.5, schemeParams.pm.kp));
    for (let n = 0; n < N; n++) {
      transmitted[n] = Math.cos(2 * Math.PI * fcNorm * n + kp * mRf[n]);
    }
  }

  const ch = channel.noiseEnabled
    ? applyAWGNChannel(transmitted, channel.channelGain, channel.snrDb, seed)
    : (() => {
        const received = new Float64Array(N);
        for (let n = 0; n < N; n++) received[n] = transmitted[n] * channel.channelGain;
        return { received, measuredSnrDb: Infinity };
      })();

  const r = ch.received;
  const agc = Math.max(0.05, channel.channelGain);
  let demodRf: Float64Array = new Float64Array(N);

  if (schemeId === 'am') {
    const mu = Math.max(0.15, Math.min(1.8, schemeParams.am.modulationIndex));
    if (schemeParams.am.demodulator === 'coherent') {
      const phiRad = ((schemeParams.am.loPhaseErrorDeg ?? 0) * Math.PI) / 180;
      const dfNorm = ((schemeParams.am.loFreqOffsetHz ?? 0) / 1000) * 0.004;
      const mixer = new Float64Array(N);
      for (let n = 0; n < N; n++) {
        mixer[n] = r[n] * 2 * Math.cos(2 * Math.PI * (fcNorm + dfNorm) * n + phiRad);
      }
      const lpf = zeroPhaseLowPass4th(mixer, 1.0, 0.19);
      for (let n = 0; n < N; n++) {
        const mRec = (lpf[n] / agc - 1) / mu;
        demodRf[n] = mRec * 0.5 + 0.5;
      }
    } else {
      // Diode + RC envelope detector: auto tau ~ 4 samples, manual scales ripple vs diagonal clipping
      const autoTau = 3.8;
      const tauSamp =
        schemeParams.am.envelopeTauAuto !== false
          ? autoTau
          : Math.max(1.0, Math.min(48, (schemeParams.am.envelopeTauMs ?? 3.2) * 1.4));
      const decay = Math.exp(-1 / tauSamp);
      const envRaw = new Float64Array(N);
      let vc = Math.max(0, r[0]);
      for (let n = 0; n < N; n++) {
        const rect = Math.max(0, r[n]);
        vc = rect >= vc ? rect : vc * decay;
        envRaw[n] = vc;
      }
      const envLpf = zeroPhaseLowPass4th(envRaw, 1.0, 0.21);
      // Scale envelope DC to 1.0 + mu*(y-0.5)*2
      let meanEnv = 0;
      for (let n = 0; n < N; n++) meanEnv += envLpf[n];
      meanEnv /= Math.max(1, N);
      const envTargetMean = 1 + mu * (meanY - 0.5) * 2;
      const envGain = meanEnv > 1e-6 ? envTargetMean / meanEnv : 1 / agc;
      for (let n = 0; n < N; n++) {
        const mRec = (envLpf[n] * envGain - 1) / mu;
        demodRf[n] = mRec * 0.5 + 0.5;
      }
    }
  } else if (schemeId === 'dsb' || schemeId === 'ssb') {
    const phiErr =
      schemeId === 'dsb'
        ? schemeParams.dsb.loPhaseErrorDeg
        : (schemeParams.ssb.loPhaseErrorDeg ?? 0);
    const freqOff =
      schemeId === 'dsb'
        ? (schemeParams.dsb.loFreqOffsetHz ?? 0)
        : (schemeParams.ssb.loFreqOffsetHz ?? 0);
    const phiRad = (phiErr * Math.PI) / 180;
    const dfNorm = (freqOff / 1000) * 0.004;
    const mixer = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      mixer[n] = r[n] * 2 * Math.cos(2 * Math.PI * (fcNorm + dfNorm) * n + phiRad);
    }
    const lpf = zeroPhaseLowPass4th(mixer, 1.0, 0.2);
    for (let n = 0; n < N; n++) {
      demodRf[n] = (lpf[n] / agc) * 0.5 + 0.5;
    }
  } else if (schemeId === 'fm') {
    // Limiter + Quadrature I/Q Discriminator
    const limited = new Float64Array(N);
    if (schemeParams.fm.limiterEnabled !== false) {
      const clip = Math.max(0.05, agc * 0.35);
      for (let n = 0; n < N; n++) limited[n] = Math.tanh(r[n] / clip);
    } else {
      for (let n = 0; n < N; n++) limited[n] = r[n] / agc;
    }
    const iMix = new Float64Array(N);
    const qMix = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      const w = 2 * Math.PI * fcNorm * n;
      iMix[n] = limited[n] * Math.cos(w);
      qMix[n] = -limited[n] * Math.sin(w);
    }
    const iBase = zeroPhaseLowPass4th(iMix, 1.0, 0.22);
    const qBase = zeroPhaseLowPass4th(qMix, 1.0, 0.22);
    const kfNorm = Math.min(0.11, Math.max(0.012, (schemeParams.fm.kf / 120) * 0.055));
    const freqInst = new Float64Array(N);
    for (let n = 1; n < N; n++) {
      const re = iBase[n] * iBase[n - 1] + qBase[n] * qBase[n - 1];
      const im = qBase[n] * iBase[n - 1] - iBase[n] * qBase[n - 1];
      const dPhi = Math.atan2(im, re);
      const mRec = dPhi / (2 * Math.PI * kfNorm);
      freqInst[n] = mRec * 0.5 + 0.5;
    }
    freqInst[0] = freqInst[1] ?? 0.5;
    demodRf = zeroPhaseLowPass4th(freqInst, 1.0, 0.2);
  } else {
    // PM I/Q Arctan Phase Demodulator + Phase Estimation Error
    const limited = new Float64Array(N);
    if (schemeParams.pm.limiterEnabled !== false) {
      const clip = Math.max(0.05, agc * 0.35);
      for (let n = 0; n < N; n++) limited[n] = Math.tanh(r[n] / clip);
    } else {
      for (let n = 0; n < N; n++) limited[n] = r[n] / agc;
    }
    const phiErrRad = ((schemeParams.pm.phaseEstimationErrorDeg ?? 0) * Math.PI) / 180;
    const dfNorm = ((schemeParams.pm.freqOffsetHz ?? 0) / 1000) * 0.002;
    const iMix = new Float64Array(N);
    const qMix = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      const w = 2 * Math.PI * (fcNorm + dfNorm) * n - phiErrRad;
      iMix[n] = limited[n] * Math.cos(w);
      qMix[n] = -limited[n] * Math.sin(w);
    }
    const iBase = zeroPhaseLowPass4th(iMix, 1.0, 0.22);
    const qBase = zeroPhaseLowPass4th(qMix, 1.0, 0.22);
    const kp = Math.max(0.2, Math.min(3.5, schemeParams.pm.kp));
    const phaseOut = new Float64Array(N);
    for (let n = 0; n < N; n++) {
      const theta = Math.atan2(qBase[n], iBase[n]);
      const mRec = theta / kp;
      phaseOut[n] = mRec * 0.5 + 0.5;
    }
    demodRf = zeroPhaseLowPass4th(phaseOut, 1.0, 0.21);
  }

  const recoveredPixels = new Float64Array(L);
  for (let i = 0; i < L; i++) {
    recoveredPixels[i] = Math.max(0, Math.min(1, demodRf[i * os]));
  }

  const startPx = Math.max(0, Math.min(L - frameWidth, scanRow * frameWidth));
  const endPx = Math.min(L, startPx + frameWidth);
  const modRfSnippet: number[] = [];
  const rxRfSnippet: number[] = [];
  for (let n = startPx * os; n < endPx * os; n++) {
    modRfSnippet.push(transmitted[n]);
    rxRfSnippet.push(r[n]);
  }

  return {
    recoveredPixels,
    channelSnrDb: ch.measuredSnrDb,
    modRfSnippet,
    rxRfSnippet,
  };
}

/**
 * Reconstructs one video frame across all selected modulation techniques, computing
 * reconstructed grayscale RGBA buffers, error maps, PSNR, MSE, RMSE, Output SNR, and correlation.
 */
export function reconstructVideoFrameAcrossSchemes(
  frame: ExtractedVideoFrameData,
  scanRow: number,
  selectedSchemes: ModulationSchemeId[],
  schemeParams: ComparisonSchemeParams,
  channel: ComparisonChannelConfig
): VideoFrameComparisonBundle {
  const { width, height, rgba } = frame;
  const pixelCount = width * height;
  const yNorm = new Float64Array(pixelCount);
  const originalGrayRgba = new Uint8ClampedArray(pixelCount * 4);

  for (let p = 0; p < pixelCount; p++) {
    const idx = p * 4;
    const lum = (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) / 255;
    yNorm[p] = lum;
    const gByte = Math.round(lum * 255);
    originalGrayRgba[idx] = gByte;
    originalGrayRgba[idx + 1] = gByte;
    originalGrayRgba[idx + 2] = gByte;
    originalGrayRgba[idx + 3] = 255;
  }

  const safeRow = Math.max(0, Math.min(height - 1, Math.round(scanRow)));
  const rowOffset = safeRow * width;
  const origScanline: number[] = [];
  for (let x = 0; x < width; x++) {
    origScanline.push(yNorm[rowOffset + x]);
  }

  const reconstructions = {} as Record<ModulationSchemeId, VideoFrameReconstruction>;

  for (let sIdx = 0; sIdx < selectedSchemes.length; sIdx++) {
    const schemeId = selectedSchemes[sIdx];
    const tx = transmitRasterThroughScheme(
      yNorm,
      width,
      safeRow,
      schemeId,
      schemeParams,
      channel,
      channel.noiseSeed + frame.index * 31
    );

    const reconstructedRgba = new Uint8ClampedArray(pixelCount * 4);
    const errorRgba = new Uint8ClampedArray(pixelCount * 4);

    let sqErr = 0;
    let sumSigSq = 0;
    let sumA = 0;
    let sumB = 0;

    for (let p = 0; p < pixelCount; p++) {
      const idx = p * 4;
      const o = yNorm[p];
      const r = tx.recoveredPixels[p];
      const d = r - o;
      sqErr += d * d;
      const oAc = o - 0.5;
      sumSigSq += oAc * oAc;
      sumA += o;
      sumB += r;

      const byteVal = Math.round(r * 255);
      reconstructedRgba[idx] = byteVal;
      reconstructedRgba[idx + 1] = byteVal;
      reconstructedRgba[idx + 2] = byteVal;
      reconstructedRgba[idx + 3] = 255;

      const errVis = Math.min(255, Math.round(Math.abs(d) * 255 * 3));
      errorRgba[idx] = errVis;
      errorRgba[idx + 1] = Math.round(errVis * 0.35);
      errorRgba[idx + 2] = 0;
      errorRgba[idx + 3] = 255;
    }

    const mse = sqErr / Math.max(1, pixelCount);
    const rmse = Math.sqrt(mse);
    const mse255 = mse * 255 * 255;
    const psnrDb = mse255 > 1e-6 ? Math.min(65, 10 * Math.log10((255 * 255) / mse255)) : 65;
    const outputSnrDb =
      mse > 1e-10 && sumSigSq > 1e-9
        ? Math.min(60, 10 * Math.log10(sumSigSq / Math.max(1e-10, sqErr)))
        : 60;

    const meanA = sumA / Math.max(1, pixelCount);
    const meanB = sumB / Math.max(1, pixelCount);
    let cov = 0;
    let varA = 0;
    let varB = 0;
    for (let p = 0; p < pixelCount; p++) {
      const da = yNorm[p] - meanA;
      const db = tx.recoveredPixels[p] - meanB;
      cov += da * db;
      varA += da * da;
      varB += db * db;
    }
    const denom = Math.sqrt(varA * varB);
    const correlation = denom > 1e-9 ? cov / denom : 0;

    const reconScanline: number[] = [];
    for (let x = 0; x < width; x++) {
      reconScanline.push(tx.recoveredPixels[rowOffset + x]);
    }

    reconstructions[schemeId] = {
      schemeId,
      reconstructedRgba,
      errorRgba,
      mse,
      rmse,
      psnrDb,
      outputSnrDb,
      correlation,
      channelSnrDb: tx.channelSnrDb,
      origScanline,
      reconScanline,
      modRfSnippet: tx.modRfSnippet,
      rxRfSnippet: tx.rxRfSnippet,
    };
  }

  return {
    frameIndex: frame.index,
    timestampSec: frame.timestampSec,
    width,
    height,
    originalGrayRgba,
    reconstructions,
  };
}

/**
 * Converts the selected horizontal grayscale scanline row of an extracted video frame
 * into a continuous baseband signal (fs = 16 kHz, T = 0.16 s) for the unified 5-scheme engine
 * (waveforms, spectra, block diagram, and reports).
 */
export function prepareVideoScanlineSignal(
  frame: ExtractedVideoFrameData,
  scanRow: number,
  bandwidthHz = 70
): {
  samples: Float64Array;
  sampleRate: number;
  durationSec: number;
  bandwidthHz: number;
  label: string;
  equationText: string;
} {
  const { width, height, rgba } = frame;
  const safeRow = Math.max(0, Math.min(height - 1, Math.round(scanRow)));
  const rowOffset = safeRow * width;
  const rowLum = new Float64Array(width);
  let mean = 0;
  for (let x = 0; x < width; x++) {
    const idx = (rowOffset + x) * 4;
    const lum = (0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2]) / 255;
    rowLum[x] = lum;
    mean += lum;
  }
  mean /= Math.max(1, width);

  const fs = 16000;
  const durationSec = 0.16;
  const N = Math.round(fs * durationSec);
  const raw = new Float64Array(N);
  let maxAbs = 0;
  for (let n = 0; n < N; n++) {
    const pos = N > 1 ? (n / (N - 1)) * Math.max(0, width - 1) : 0;
    const i0 = Math.floor(pos);
    const i1 = Math.min(width - 1, i0 + 1);
    const frac = pos - i0;
    const val = (rowLum[i0] * (1 - frac) + rowLum[i1] * frac - mean) * 2;
    raw[n] = val;
    if (Math.abs(val) > maxAbs) maxAbs = Math.abs(val);
  }

  // Smooth gently with safe bandwidth so sharp pixel steps don't alias carrier fc=1000 Hz
  const safeW = Math.max(25, Math.min(220, bandwidthHz));
  const filtered = zeroPhaseLowPass4th(raw, fs, safeW);
  if (maxAbs > 1e-4) {
    let fMax = 0;
    for (let n = 0; n < N; n++) {
      if (Math.abs(filtered[n]) > fMax) fMax = Math.abs(filtered[n]);
    }
    if (fMax > 1e-4) {
      const targetPeak = Math.min(1.0, maxAbs);
      const gain = targetPeak / fMax;
      for (let n = 0; n < N; n++) filtered[n] *= gain;
    }
  }

  return {
    samples: filtered,
    sampleRate: fs,
    durationSec,
    bandwidthHz: safeW,
    label: `Frame #${frame.index + 1} · Row y=${safeRow}`,
    equationText: `m(t) = 2·[Y_frame${frame.index + 1}(x, y=${safeRow}) − μ_row]`,
  };
}

/**
 * Probes video duration quickly via metadata, chooses an adaptive FPS that spans the
 * entire video cleanly without truncation, and extracts full-duration frames.
 */
export async function extractFullCompareVideoFrames(
  videoUrl: string,
  fileName: string,
  targetWidth = 96,
  onProgress?: (pct: number, detail?: string) => void
): Promise<{ metadata: ExtractedVideoMetadata; frames: ExtractedVideoFrameData[] }> {
  let durationSec = 5;
  try {
    const probe = document.createElement('video');
    probe.src = videoUrl;
    probe.muted = true;
    probe.preload = 'metadata';
    durationSec = await new Promise<number>((resolve) => {
      const done = (val: number) => {
        probe.removeEventListener('loadedmetadata', onMeta);
        probe.removeEventListener('error', onErr);
        window.clearTimeout(timer);
        resolve(val);
      };
      const onMeta = () =>
        done(Number.isFinite(probe.duration) && probe.duration > 0 ? probe.duration : 5);
      const onErr = () => done(5);
      const timer = window.setTimeout(() => done(5), 2500);
      probe.addEventListener('loadedmetadata', onMeta);
      probe.addEventListener('error', onErr);
    });
  } catch {
    durationSec = 5;
  }

  // Aim for ~120 frames across long clips while keeping short clips crisp (~10-12 FPS)
  let targetFps = 10;
  if (durationSec <= 6) {
    targetFps = 10;
  } else if (durationSec <= 15) {
    targetFps = 8;
  } else if (durationSec <= 30) {
    targetFps = 5;
  } else if (durationSec <= 60) {
    targetFps = 3;
  } else {
    targetFps = 2;
  }

  return extractFullVideoFrames(videoUrl, fileName, {
    targetWidth,
    targetFps,
    maxMemoryMb: 280,
    onProgress,
  });
}

/**
 * Filters extracted video frames to the user-selected [startSec, startSec + durationSec]
 * interval, always guaranteeing at least the nearest frame if frames exist.
 */
export function filterFramesInInterval(
  frames: ExtractedVideoFrameData[],
  startSec: number,
  durationSec: number
): ExtractedVideoFrameData[] {
  if (frames.length === 0) return [];
  const safeStart = Math.max(0, startSec);
  const safeEnd = safeStart + Math.max(0.05, durationSec);
  const eps = 0.025;
  const subset = frames.filter(
    (f) => f.timestampSec >= safeStart - eps && f.timestampSec <= safeEnd + eps
  );
  if (subset.length > 0) return subset;

  // Fallback: return single frame closest to safeStart
  let best = frames[0];
  let bestDist = Math.abs(frames[0].timestampSec - safeStart);
  for (let i = 1; i < frames.length; i++) {
    const d = Math.abs(frames[i].timestampSec - safeStart);
    if (d < bestDist) {
      bestDist = d;
      best = frames[i];
    }
  }
  return [best];
}


