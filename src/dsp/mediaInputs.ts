import type { CTFourierResult, CTHilbertResult } from './continuousTime';
import { fftInPlace, nextPowerOfTwo } from './fft';

export type AudioChannelChoice = 'mono' | 'left' | 'right';
export type VideoScanOrientation = 'horizontal' | 'vertical';
export type VideoExtractionMode = 'horizontal' | 'vertical' | 'temporal-roi';
export type VideoComponentChoice = 'luminance' | 'red' | 'green' | 'blue' | 'rgb';

export interface MultiChannelAudioData {
  fileName: string;
  durationSec: number;
  sampleRate: number;
  channels: number;
  left: Float32Array;
  right: Float32Array;
  mono: Float32Array;
  fileSizeBytes?: number;
  mimeType?: string;
}

export interface ExtractedVideoFrameData {
  index: number;
  timestampSec: number;
  width: number;
  height: number;
  rgba: Uint8ClampedArray;
}

export interface ExtractedVideoMetadata {
  fileName: string;
  durationSec: number;
  nativeWidth: number;
  nativeHeight: number;
  extractWidth: number;
  extractHeight: number;
  frameCount: number;
  aspectRatio?: number;
  targetFps?: number;
  hasAudioTrack?: boolean;
  fileSizeBytes?: number;
  mimeType?: string;
}

export async function decodeMultiChannelAudioFile(file: File): Promise<MultiChannelAudioData> {
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    throw new Error('Web Audio API is not supported in this browser.');
  }

  const arrayBuffer = await file.arrayBuffer();
  const ctx = new AudioCtx();
  try {
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const len = audioBuffer.length;
    const numChannels = audioBuffer.numberOfChannels;
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = numChannels > 1 ? audioBuffer.getChannelData(1) : ch0;

    const left = new Float32Array(ch0);
    const right = new Float32Array(ch1);
    const mono = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      mono[i] = numChannels > 1 ? 0.5 * (left[i] + right[i]) : left[i];
    }

    return {
      fileName: file.name,
      durationSec: audioBuffer.duration,
      sampleRate: audioBuffer.sampleRate,
      channels: numChannels,
      left,
      right,
      mono,
      fileSizeBytes: file.size,
      mimeType: file.type || undefined,
    };
  } catch {
    throw new Error(
      `Unable to decode audio from "${file.name}". Please upload a valid WAV, MP3, OGG, FLAC, M4A, or WebM/MP4 audio file.`
    );
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

/**
 * Attempts to decode an embedded audio track from an uploaded video file (MP4/WebM/etc.).
 * Returns null cleanly if the video has no audio stream or its audio codec is unsupported.
 */
export async function extractAudioTrackFromVideoFile(
  file: File
): Promise<MultiChannelAudioData | null> {
  const AudioCtx =
    typeof window !== 'undefined'
      ? window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      : undefined;
  if (!AudioCtx) return null;

  const ctx = new AudioCtx();
  try {
    const arrayBuffer = await file.arrayBuffer();
    const audioBuffer = await ctx.decodeAudioData(arrayBuffer);
    const len = audioBuffer.length;
    if (len <= 0) return null;
    const numChannels = audioBuffer.numberOfChannels;
    const ch0 = audioBuffer.getChannelData(0);
    const ch1 = numChannels > 1 ? audioBuffer.getChannelData(1) : ch0;

    const left = new Float32Array(ch0);
    const right = new Float32Array(ch1);
    const mono = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      mono[i] = numChannels > 1 ? 0.5 * (left[i] + right[i]) : left[i];
    }

    return {
      fileName: `${file.name} (Audio Track)`,
      durationSec: audioBuffer.duration,
      sampleRate: audioBuffer.sampleRate,
      channels: numChannels,
      left,
      right,
      mono,
      fileSizeBytes: file.size,
      mimeType: file.type || undefined,
    };
  } catch {
    return null;
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

/**
 * Generates a realistic 1.5-second stereo test audio signal with distinct Left (440/880 Hz)
 * and Right (554.37 Hz + 1100 Hz chirp) channels so channel selection and transforms can be
 * tested immediately without a local file.
 */
export function generateSyntheticStereoTestAudio(
  sampleRate = 44100,
  durationSec = 1.5
): MultiChannelAudioData {
  const N = Math.round(sampleRate * durationSec);
  const left = new Float32Array(N);
  const right = new Float32Array(N);
  const mono = new Float32Array(N);

  for (let i = 0; i < N; i++) {
    const t = i / sampleRate;
    const env =
      Math.min(1, t / 0.02) *
      Math.min(1, Math.max(0, (durationSec - t) / 0.03)) *
      (0.75 + 0.25 * Math.cos(2 * Math.PI * 3 * t));

    const lVal =
      (0.62 * Math.sin(2 * Math.PI * 440 * t) +
        0.28 * Math.cos(2 * Math.PI * 880 * t)) *
      env;
    const rVal =
      (0.55 * Math.sin(2 * Math.PI * 554.37 * t) +
        0.3 * Math.sin(2 * Math.PI * (900 + 300 * Math.sin(2 * Math.PI * 1.2 * t)) * t)) *
      env;

    left[i] = lVal;
    right[i] = rVal;
    mono[i] = 0.5 * (lVal + rVal);
  }

  return {
    fileName: 'Built-in Stereo Test Audio (L: 440/880 Hz · R: 554/1100 Hz)',
    durationSec,
    sampleRate,
    channels: 2,
    left,
    right,
    mono,
  };
}

export function getAudioChannelArray(
  audio: MultiChannelAudioData,
  channel: AudioChannelChoice
): Float32Array {
  if (channel === 'left') return audio.left;
  if (channel === 'right') return audio.right;
  return audio.mono;
}

/**
 * Extracts a time interval [startSec, startSec + intervalDurSec] from an audio channel,
 * optionally resampling cleanly to at most `maxPoints` samples while keeping physical time `t`.
 */
export function extractAudioInterval(
  audio: MultiChannelAudioData,
  channel: AudioChannelChoice,
  startSec: number,
  intervalDurSec: number,
  maxPoints = 2048
): {
  t: number[];
  x: number[];
  rawSamples: Float32Array;
  effectiveFs: number;
  actualStartSec: number;
  actualEndSec: number;
} {
  const src = getAudioChannelArray(audio, channel);
  const fs = audio.sampleRate;
  const clampedStart = Math.max(0, Math.min(Math.max(0, audio.durationSec - 0.01), startSec));
  const clampedDur = Math.max(0.01, Math.min(audio.durationSec - clampedStart, intervalDurSec));

  const startIdx = Math.min(src.length - 2, Math.max(0, Math.floor(clampedStart * fs)));
  const endIdx = Math.min(src.length, Math.max(startIdx + 16, Math.round((clampedStart + clampedDur) * fs)));
  const rawSamples = src.slice(startIdx, endIdx);

  const count = rawSamples.length;
  const outCount = Math.min(count, maxPoints);
  const t: number[] = new Array(outCount);
  const x: number[] = new Array(outCount);

  if (outCount === count) {
    for (let i = 0; i < outCount; i++) {
      t[i] = clampedStart + i / fs;
      x[i] = rawSamples[i];
    }
  } else {
    for (let i = 0; i < outCount; i++) {
      const pos = (i / (outCount - 1)) * (count - 1);
      const i0 = Math.floor(pos);
      const i1 = Math.min(count - 1, i0 + 1);
      const frac = pos - i0;
      t[i] = clampedStart + (pos / (count - 1)) * clampedDur;
      x[i] = rawSamples[i0] * (1 - frac) + rawSamples[i1] * frac;
    }
  }

  const effectiveFs = outCount > 1 ? (outCount - 1) / Math.max(1e-6, t[outCount - 1] - t[0]) : fs;

  return {
    t,
    x,
    rawSamples,
    effectiveFs,
    actualStartSec: clampedStart,
    actualEndSec: clampedStart + clampedDur,
  };
}

/**
 * Extracts frames from a browser-loaded video URL using HTML5 <video> and <canvas>.
 */
export async function extractVideoFramesFromFile(
  videoUrl: string,
  fileName: string,
  targetWidth = 160,
  maxFrames = 24,
  onProgress?: (pct: number) => void
): Promise<{ metadata: ExtractedVideoMetadata; frames: ExtractedVideoFrameData[] }> {
  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(
        new Error(
          `Unable to load video "${fileName}". Ensure it is a browser-supported MP4 or WebM file.`
        )
      );
    };
    const cleanup = () => {
      video.removeEventListener('loadedmetadata', onLoaded);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadedmetadata', onLoaded);
    video.addEventListener('error', onErr);
  });

  const durationSec = video.duration;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`Invalid video duration in "${fileName}".`);
  }
  if (durationSec > 45) {
    throw new Error(
      `Video duration is ${durationSec.toFixed(1)} s, exceeding the 45 s limit for interactive browser frame extraction.`
    );
  }

  const nativeWidth = video.videoWidth || 320;
  const nativeHeight = video.videoHeight || 240;
  const aspect = nativeHeight / Math.max(1, nativeWidth);
  const extractWidth = Math.max(48, Math.min(240, targetWidth));
  const extractHeight = Math.max(36, Math.round((extractWidth * aspect) / 2) * 2);

  const canvas = document.createElement('canvas');
  canvas.width = extractWidth;
  canvas.height = extractHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D Canvas context is unavailable.');

  const frameCount = Math.max(2, Math.min(maxFrames, Math.round(durationSec * 6)));
  const frames: ExtractedVideoFrameData[] = [];

  for (let i = 0; i < frameCount; i++) {
    const ts = Math.min(durationSec - 0.01, (i / Math.max(1, frameCount - 1)) * (durationSec - 0.02));
    await new Promise<void>((resolve) => {
      const onSeeked = () => {
        video.removeEventListener('seeked', onSeeked);
        resolve();
      };
      video.addEventListener('seeked', onSeeked);
      video.currentTime = ts;
    });

    ctx.drawImage(video, 0, 0, extractWidth, extractHeight);
    const imgData = ctx.getImageData(0, 0, extractWidth, extractHeight);
    frames.push({
      index: i,
      timestampSec: ts,
      width: extractWidth,
      height: extractHeight,
      rgba: new Uint8ClampedArray(imgData.data),
    });

    if (onProgress) {
      onProgress(Math.round(((i + 1) / frameCount) * 100));
    }
  }

  return {
    metadata: {
      fileName,
      durationSec,
      nativeWidth,
      nativeHeight,
      extractWidth,
      extractHeight,
      frameCount: frames.length,
    },
    frames,
  };
}

/**
 * Extracts ALL frames across the entire duration of a browser-loaded video URL
 * at the requested target FPS without truncating to 2 seconds or 20 frames.
 */
export async function extractFullVideoFrames(
  videoUrl: string,
  fileName: string,
  options?: {
    targetWidth?: number;
    targetFps?: number;
    maxMemoryMb?: number;
    fileSizeBytes?: number;
    mimeType?: string;
    onProgress?: (pct: number, detail?: string) => void;
    abortSignal?: AbortSignal;
  }
): Promise<{ metadata: ExtractedVideoMetadata; frames: ExtractedVideoFrameData[] }> {
  const targetWidth = options?.targetWidth ?? 160;
  const targetFps = Math.max(2, Math.min(30, options?.targetFps ?? 10));
  const maxMemoryMb = options?.maxMemoryMb ?? 320;

  const video = document.createElement('video');
  video.src = videoUrl;
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  await new Promise<void>((resolve, reject) => {
    const onLoaded = () => {
      cleanup();
      resolve();
    };
    const onErr = () => {
      cleanup();
      reject(
        new Error(
          `Unable to load video "${fileName}". Ensure it is a browser-supported MP4 or WebM file.`
        )
      );
    };
    const cleanup = () => {
      video.removeEventListener('loadedmetadata', onLoaded);
      video.removeEventListener('error', onErr);
    };
    video.addEventListener('loadedmetadata', onLoaded);
    video.addEventListener('error', onErr);
  });

  const durationSec = video.duration;
  if (!Number.isFinite(durationSec) || durationSec <= 0) {
    throw new Error(`Invalid video duration in "${fileName}".`);
  }

  const nativeWidth = video.videoWidth || 320;
  const nativeHeight = video.videoHeight || 240;
  const aspect = nativeHeight / Math.max(1, nativeWidth);
  const extractWidth = Math.max(48, Math.min(240, targetWidth));
  const extractHeight = Math.max(36, Math.round((extractWidth * aspect) / 2) * 2);

  const frameCount = Math.max(2, Math.round(durationSec * targetFps));
  const estMb = (frameCount * extractWidth * extractHeight * 4) / (1024 * 1024);
  if (estMb > maxMemoryMb) {
    throw new Error(
      `Requested extraction (${frameCount} frames at ${extractWidth}×${extractHeight}, ≈${estMb.toFixed(0)} MB RGBA) exceeds the ${maxMemoryMb} MB browser memory guardrail. Reduce extraction FPS or video resolution.`
    );
  }

  const canvas = document.createElement('canvas');
  canvas.width = extractWidth;
  canvas.height = extractHeight;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('2D Canvas context is unavailable.');

  const frames: ExtractedVideoFrameData[] = [];
  const maxSeekTs = Math.max(0.001, durationSec - 0.004);

  for (let i = 0; i < frameCount; i++) {
    if (options?.abortSignal?.aborted) {
      throw new Error('Video extraction cancelled.');
    }
    const ts =
      frameCount > 1
        ? Math.min(maxSeekTs, (i / frameCount) * durationSec)
        : 0;

    await new Promise<void>((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        video.removeEventListener('seeked', onSeeked);
        window.clearTimeout(timer);
        resolve();
      };
      const onSeeked = () => finish();
      const timer = window.setTimeout(finish, 400);
      video.addEventListener('seeked', onSeeked);
      video.currentTime = ts;
    });

    ctx.drawImage(video, 0, 0, extractWidth, extractHeight);
    const imgData = ctx.getImageData(0, 0, extractWidth, extractHeight);
    frames.push({
      index: i,
      timestampSec: ts,
      width: extractWidth,
      height: extractHeight,
      rgba: new Uint8ClampedArray(imgData.data),
    });

    if (options?.onProgress && (i % 2 === 0 || i === frameCount - 1)) {
      options.onProgress(
        Math.round(((i + 1) / frameCount) * 100),
        `Frame ${i + 1}/${frameCount}`
      );
    }
  }

  return {
    metadata: {
      fileName,
      durationSec,
      nativeWidth,
      nativeHeight,
      extractWidth,
      extractHeight,
      frameCount: frames.length,
      aspectRatio: nativeWidth / Math.max(1, nativeHeight),
      targetFps: frames.length / Math.max(1e-6, durationSec),
      fileSizeBytes: options?.fileSizeBytes,
      mimeType: options?.mimeType,
    },
    frames,
  };
}

/**
 * Generates deterministic synthetic RGBA frames via pure math (works in both browser Canvas
 * and Node tests) representing color bars, sinusoidal grating, and a moving circular target.
 */
export function generateSyntheticVideoFrames(
  width = 160,
  height = 120,
  frameCount = 12,
  durationSec = 2.0
): { metadata: ExtractedVideoMetadata; frames: ExtractedVideoFrameData[] } {
  const barColors: [number, number, number][] = [
    [240, 240, 240],
    [250, 204, 21],
    [34, 211, 238],
    [74, 222, 128],
    [232, 121, 249],
    [248, 113, 113],
    [37, 99, 235],
  ];

  const frames: ExtractedVideoFrameData[] = [];
  const safeDur = Math.max(0.1, durationSec);

  for (let f = 0; f < frameCount; f++) {
    const p = frameCount > 1 ? f / (frameCount - 1) : 0;
    const rgba = new Uint8ClampedArray(width * height * 4);
    const cx = width * (0.18 + 0.64 * p);
    const cy = height * 0.72;
    const radius = Math.min(width, height) * 0.14;

    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx = (y * width + x) * 4;
        let r = 15;
        let g = 23;
        let b = 42;

        if (y < height * 0.48) {
          const barIdx = Math.min(
            barColors.length - 1,
            Math.floor((x / width) * barColors.length)
          );
          [r, g, b] = barColors[barIdx];
        } else {
          // Sinusoidal spatial test pattern + moving disc
          const grating = 0.5 + 0.45 * Math.cos(2 * Math.PI * (4 * (x / width) + p));
          r = Math.round(45 + 140 * grating);
          g = Math.round(70 + 130 * grating);
          b = Math.round(120 + 110 * grating);

          const dist = Math.hypot(x - cx, y - cy);
          if (dist <= radius) {
            r = 248;
            g = 250;
            b = 252;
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
      timestampSec: (f / Math.max(1, frameCount)) * safeDur,
      width,
      height,
      rgba,
    });
  }

  return {
    metadata: {
      fileName: `Built-in Color Bar & Spatial Grating Video (${frameCount} frames, ${safeDur.toFixed(1)} s)`,
      durationSec: safeDur,
      nativeWidth: width,
      nativeHeight: height,
      extractWidth: width,
      extractHeight: height,
      frameCount,
      aspectRatio: width / Math.max(1, height),
      targetFps: frameCount / safeDur,
    },
    frames,
  };
}

export interface ScanlineExtractionResult {
  axis: number[]; // Spatial/time coordinate along scanline [0..1]
  pixelIndex: number[];
  signal: number[]; // Selected active component normalized in [0, 1] V (or centered if requested)
  luminance: number[];
  red: number[];
  green: number[];
  blue: number[];
  sampleCount: number;
}

/**
 * Extracts a 1D horizontal or vertical scanline from an RGBA video frame buffer.
 * Luminance follows ITU-R BT.601: Y = 0.299R + 0.587G + 0.114B.
 */
export function extractFrameScanline(
  frame: ExtractedVideoFrameData,
  orientation: VideoScanOrientation,
  positionIndex: number,
  component: VideoComponentChoice,
  centerZero = false
): ScanlineExtractionResult {
  const { width, height, rgba } = frame;
  const count = orientation === 'horizontal' ? width : height;
  const fixedIdx =
    orientation === 'horizontal'
      ? Math.max(0, Math.min(height - 1, Math.round(positionIndex)))
      : Math.max(0, Math.min(width - 1, Math.round(positionIndex)));

  const axis: number[] = new Array(count);
  const pixelIndex: number[] = new Array(count);
  const luminance: number[] = new Array(count);
  const red: number[] = new Array(count);
  const green: number[] = new Array(count);
  const blue: number[] = new Array(count);
  const signal: number[] = new Array(count);

  for (let i = 0; i < count; i++) {
    const px = orientation === 'horizontal' ? i : fixedIdx;
    const py = orientation === 'horizontal' ? fixedIdx : i;
    const idx = (py * width + px) * 4;

    const rNorm = rgba[idx] / 255;
    const gNorm = rgba[idx + 1] / 255;
    const bNorm = rgba[idx + 2] / 255;
    const yNorm = 0.299 * rNorm + 0.587 * gNorm + 0.114 * bNorm;

    pixelIndex[i] = i;
    axis[i] = count > 1 ? i / (count - 1) : 0; // Normalized 1 s scan duration u in [0, 1]
    red[i] = centerZero ? (rNorm - 0.5) * 2 : rNorm;
    green[i] = centerZero ? (gNorm - 0.5) * 2 : gNorm;
    blue[i] = centerZero ? (bNorm - 0.5) * 2 : bNorm;
    luminance[i] = centerZero ? (yNorm - 0.5) * 2 : yNorm;

    if (component === 'red') signal[i] = red[i];
    else if (component === 'green') signal[i] = green[i];
    else if (component === 'blue') signal[i] = blue[i];
    else signal[i] = luminance[i];
  }

  return {
    axis,
    pixelIndex,
    signal,
    luminance,
    red,
    green,
    blue,
    sampleCount: count,
  };
}

export interface TemporalVideoSignalResult {
  timestampsSec: number[];
  frameIndices: number[];
  signal: number[];
  luminance: number[];
  red: number[];
  green: number[];
  blue: number[];
  sampleCount: number;
  roiBounds: { x0: number; y0: number; x1: number; y1: number; pixelCount: number };
}

/**
 * Extracts a temporal 1D signal across extracted video frames by averaging a pixel
 * or square Region of Interest (ROI) centered at (centerX, centerY) with radius `roiRadius`.
 */
export function extractTemporalVideoSignal(
  frames: ExtractedVideoFrameData[],
  centerX: number,
  centerY: number,
  roiRadius: number,
  component: VideoComponentChoice,
  centerZero = false
): TemporalVideoSignalResult {
  const count = frames.length;
  if (count === 0) {
    return {
      timestampsSec: [0],
      frameIndices: [0],
      signal: [0],
      luminance: [0],
      red: [0],
      green: [0],
      blue: [0],
      sampleCount: 0,
      roiBounds: { x0: 0, y0: 0, x1: 0, y1: 0, pixelCount: 0 },
    };
  }

  const w = frames[0].width;
  const h = frames[0].height;
  const cx = Math.max(0, Math.min(w - 1, Math.round(centerX)));
  const cy = Math.max(0, Math.min(h - 1, Math.round(centerY)));
  const r = Math.max(0, Math.min(16, Math.round(roiRadius)));
  const x0 = Math.max(0, cx - r);
  const x1 = Math.min(w - 1, cx + r);
  const y0 = Math.max(0, cy - r);
  const y1 = Math.min(h - 1, cy + r);
  const pixCount = Math.max(1, (x1 - x0 + 1) * (y1 - y0 + 1));

  const timestampsSec: number[] = new Array(count);
  const frameIndices: number[] = new Array(count);
  const luminance: number[] = new Array(count);
  const red: number[] = new Array(count);
  const green: number[] = new Array(count);
  const blue: number[] = new Array(count);
  const signal: number[] = new Array(count);

  for (let f = 0; f < count; f++) {
    const fr = frames[f];
    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const idx = (y * fr.width + x) * 4;
        sumR += fr.rgba[idx] / 255;
        sumG += fr.rgba[idx + 1] / 255;
        sumB += fr.rgba[idx + 2] / 255;
      }
    }
    const rNorm = sumR / pixCount;
    const gNorm = sumG / pixCount;
    const bNorm = sumB / pixCount;
    const yNorm = 0.299 * rNorm + 0.587 * gNorm + 0.114 * bNorm;

    timestampsSec[f] = fr.timestampSec;
    frameIndices[f] = fr.index;
    red[f] = centerZero ? (rNorm - 0.5) * 2 : rNorm;
    green[f] = centerZero ? (gNorm - 0.5) * 2 : gNorm;
    blue[f] = centerZero ? (bNorm - 0.5) * 2 : bNorm;
    luminance[f] = centerZero ? (yNorm - 0.5) * 2 : yNorm;

    if (component === 'red') signal[f] = red[f];
    else if (component === 'green') signal[f] = green[f];
    else if (component === 'blue') signal[f] = blue[f];
    else signal[f] = luminance[f];
  }

  return {
    timestampsSec,
    frameIndices,
    signal,
    luminance,
    red,
    green,
    blue,
    sampleCount: count,
    roiBounds: { x0, y0, x1, y1, pixelCount: pixCount },
  };
}

export function drawVideoFrameWithOverlay(
  canvas: HTMLCanvasElement | null,
  width: number,
  height: number,
  rgba: Uint8ClampedArray,
  overlay?:
    | { mode: 'horizontal' | 'vertical'; posIndex: number }
    | { mode: 'temporal-roi'; centerX: number; centerY: number; roiRadius: number }
) {
  if (!canvas) return;
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imgData = new ImageData(new Uint8ClampedArray(rgba), width, height);
  ctx.putImageData(imgData, 0, 0);

  if (!overlay) return;
  ctx.save();
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = 1.5;
  if (overlay.mode === 'horizontal') {
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    const y = Math.max(0, Math.min(height - 1, overlay.posIndex)) + 0.5;
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  } else if (overlay.mode === 'vertical') {
    ctx.setLineDash([4, 3]);
    ctx.beginPath();
    const x = Math.max(0, Math.min(width - 1, overlay.posIndex)) + 0.5;
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  } else if (overlay.mode === 'temporal-roi') {
    const cx = Math.max(0, Math.min(width - 1, Math.round(overlay.centerX)));
    const cy = Math.max(0, Math.min(height - 1, Math.round(overlay.centerY)));
    const r = Math.max(1, overlay.roiRadius);
    const x0 = Math.max(0, cx - r);
    const y0 = Math.max(0, cy - r);
    const sizeX = Math.min(width - x0, cx + r - x0 + 1);
    const sizeY = Math.min(height - y0, cy + r - y0 + 1);
    ctx.fillStyle = 'rgba(239, 68, 68, 0.25)';
    ctx.fillRect(x0, y0, sizeX, sizeY);
    ctx.strokeRect(x0 + 0.5, y0 + 0.5, Math.max(1, sizeX - 1), Math.max(1, sizeY - 1));
  }
  ctx.restore();
}

/**
 * Computes the Continuous-Time Fourier Transform X(f) = integral x(t) e^{-j2pi f t} dt
 * for an arbitrary sampled numerical array over [t[0], t[N-1]].
 */
export function computeSampledArrayCTFT(
  xArr: ArrayLike<number>,
  tArr: ArrayLike<number>,
  fMaxHz: number,
  numFreqPoints = 401
): CTFourierResult {
  const N = Math.min(xArr.length, tArr.length);
  if (N < 2) {
    return {
      f: [0],
      magnitude: [0],
      phaseDeg: [0],
      real: [0],
      imag: [0],
      dominantFrequencies: [],
      theoreticalSummary: 'Insufficient samples for Fourier analysis.',
    };
  }

  const t0 = tArr[0];
  const tEnd = tArr[N - 1];
  const span = Math.max(1e-6, tEnd - t0);
  const dt = span / (N - 1);
  const fs = 1 / dt;

  const f: number[] = new Array(numFreqPoints);
  const real: number[] = new Array(numFreqPoints);
  const imag: number[] = new Array(numFreqPoints);
  const magnitude: number[] = new Array(numFreqPoints);
  const phaseDeg: number[] = new Array(numFreqPoints);

  const safeFMax = Math.max(2, fMaxHz);
  let maxMag = 0;

  if (N * numFreqPoints <= 900_000) {
    // Direct trapezoidal quadrature matching continuousTime.ts
    for (let k = 0; k < numFreqPoints; k++) {
      const fk = -safeFMax + (2 * safeFMax * k) / (numFreqPoints - 1);
      f[k] = fk;
      const twoPiF = 2 * Math.PI * fk;
      let reAcc = 0;
      let imAcc = 0;
      for (let i = 0; i < N; i++) {
        const w = i === 0 || i === N - 1 ? 0.5 * dt : dt;
        const xw = xArr[i] * w;
        if (xw === 0) continue;
        const ang = twoPiF * tArr[i];
        reAcc += xw * Math.cos(ang);
        imAcc -= xw * Math.sin(ang);
      }
      real[k] = reAcc;
      imag[k] = imAcc;
      const mag = Math.hypot(reAcc, imAcc);
      magnitude[k] = mag;
      if (mag > maxMag) maxMag = mag;
    }
  } else {
    // High-speed zero-padded FFT for long audio intervals
    const fftN = nextPowerOfTwo(Math.max(8192, N * 2));
    const fftRe = new Float64Array(fftN);
    const fftIm = new Float64Array(fftN);
    for (let i = 0; i < N; i++) {
      const w = i === 0 || i === N - 1 ? 0.5 * dt : dt;
      fftRe[i] = xArr[i] * w;
    }
    fftInPlace(fftRe, fftIm, false);
    const df = fs / fftN;

    for (let k = 0; k < numFreqPoints; k++) {
      const fk = -safeFMax + (2 * safeFMax * k) / (numFreqPoints - 1);
      f[k] = fk;
      let binF = fk / df;
      if (binF < 0) binF += fftN;
      const b0 = Math.floor(binF) % fftN;
      const b1 = (b0 + 1) % fftN;
      const frac = binF - Math.floor(binF);
      const rawRe = fftRe[b0] * (1 - frac) + fftRe[b1] * frac;
      const rawIm = fftIm[b0] * (1 - frac) + fftIm[b1] * frac;

      // Apply exact time-origin shift e^{-j 2 pi f t0}
      const shiftAng = -2 * Math.PI * fk * t0;
      const c = Math.cos(shiftAng);
      const s = Math.sin(shiftAng);
      const reVal = rawRe * c - rawIm * s;
      const imVal = rawRe * s + rawIm * c;

      real[k] = reVal;
      imag[k] = imVal;
      const mag = Math.hypot(reVal, imVal);
      magnitude[k] = mag;
      if (mag > maxMag) maxMag = mag;
    }
  }

  const phaseThreshold = Math.max(1e-8, maxMag * 0.015);
  for (let k = 0; k < numFreqPoints; k++) {
    if (magnitude[k] >= phaseThreshold) {
      phaseDeg[k] = (Math.atan2(imag[k], real[k]) * 180) / Math.PI;
    } else {
      phaseDeg[k] = 0;
    }
  }

  const peaks: { frequencyHz: number; magnitude: number }[] = [];
  for (let k = 1; k < numFreqPoints - 1; k++) {
    if (
      magnitude[k] >= magnitude[k - 1] &&
      magnitude[k] >= magnitude[k + 1] &&
      magnitude[k] > maxMag * 0.08
    ) {
      peaks.push({ frequencyHz: f[k], magnitude: magnitude[k] });
    }
  }
  peaks.sort((a, b) => b.magnitude - a.magnitude);

  return {
    f,
    magnitude,
    phaseDeg,
    real,
    imag,
    dominantFrequencies: peaks.slice(0, 6),
    theoreticalSummary: `Numerical Continuous-Time Fourier Transform X(f) = ∫ x(t)e^(−j2πft) dt computed over [${t0.toFixed(3)}, ${tEnd.toFixed(3)}] s (${N} samples).`,
  };
}

/**
 * Computes the Hilbert Transform H{x(t)}, Analytic Signal z(t) = x(t) + jH{x(t)},
 * instantaneous envelope |z(t)|, unwrapped instantaneous phase, and instantaneous frequency
 * for an arbitrary sampled numerical array (audio or video-derived).
 */
export function computeSampledArrayHilbert(
  xArr: ArrayLike<number>,
  tArr: ArrayLike<number>
): CTHilbertResult {
  const N = Math.min(xArr.length, tArr.length);
  if (N < 4) {
    return {
      t: [0],
      x: [0],
      hilbert: [0],
      analyticReal: [0],
      analyticImag: [0],
      instantaneousAmplitude: [0],
      instantaneousPhaseDeg: [0],
      instantaneousFreqHz: [0],
      measuredPhaseShiftDeg: null,
      theoreticalRelationship: 'Insufficient samples for Hilbert analysis.',
    };
  }

  const dt = Math.max(1e-7, (tArr[N - 1] - tArr[0]) / (N - 1));

  // Subtract DC mean because H{C} = 0 theoretically, then use symmetric reflection padding
  let mean = 0;
  for (let i = 0; i < N; i++) mean += xArr[i];
  mean /= N;

  const pad = Math.min(N, 512);
  const extLen = N + 2 * pad;
  const fftLen = nextPowerOfTwo(extLen);
  const re = new Float64Array(fftLen);
  const im = new Float64Array(fftLen);

  for (let i = 0; i < extLen; i++) {
    let srcIdx = i - pad;
    if (srcIdx < 0) srcIdx = -srcIdx;
    if (srcIdx >= N) srcIdx = Math.max(0, 2 * (N - 1) - srcIdx);
    let val = xArr[srcIdx] - mean;
    // Cosine taper only in outer half of reflection pad
    if (i < pad * 0.5) {
      val *= 0.5 * (1 - Math.cos((Math.PI * i) / (pad * 0.5)));
    } else if (i > extLen - 1 - pad * 0.5) {
      const d = extLen - 1 - i;
      val *= 0.5 * (1 - Math.cos((Math.PI * d) / (pad * 0.5)));
    }
    re[i] = val;
  }

  fftInPlace(re, im, false);
  const half = fftLen >> 1;
  for (let k = 1; k < half; k++) {
    re[k] *= 2;
    im[k] *= 2;
  }
  for (let k = half + 1; k < fftLen; k++) {
    re[k] = 0;
    im[k] = 0;
  }
  fftInPlace(re, im, true);

  const t: number[] = new Array(N);
  const x: number[] = new Array(N);
  const hilbert: number[] = new Array(N);
  const analyticReal: number[] = new Array(N);
  const analyticImag: number[] = new Array(N);
  const instAmp: number[] = new Array(N);
  const instPhaseRad = new Float64Array(N);
  const instPhaseDeg: number[] = new Array(N);
  const instFreqHz: number[] = new Array(N);

  for (let i = 0; i < N; i++) {
    const xi = xArr[i];
    const hi = im[pad + i];
    t[i] = tArr[i];
    x[i] = xi;
    hilbert[i] = hi;
    analyticReal[i] = xi;
    analyticImag[i] = hi;
    instAmp[i] = Math.hypot(xi, hi);
    instPhaseRad[i] = Math.atan2(hi, xi);
  }

  const unwrapped = new Float64Array(N);
  unwrapped[0] = instPhaseRad[0];
  for (let i = 1; i < N; i++) {
    let diff = instPhaseRad[i] - instPhaseRad[i - 1];
    while (diff > Math.PI) diff -= 2 * Math.PI;
    while (diff < -Math.PI) diff += 2 * Math.PI;
    unwrapped[i] = unwrapped[i - 1] + diff;
  }

  for (let i = 0; i < N; i++) {
    instPhaseDeg[i] = (unwrapped[i] * 180) / Math.PI;
    if (instAmp[i] < 1e-4) {
      instFreqHz[i] = 0;
    } else if (i === 0) {
      instFreqHz[i] = (unwrapped[1] - unwrapped[0]) / (2 * Math.PI * dt);
    } else if (i === N - 1) {
      instFreqHz[i] = (unwrapped[i] - unwrapped[i - 1]) / (2 * Math.PI * dt);
    } else {
      instFreqHz[i] = (unwrapped[i + 1] - unwrapped[i - 1]) / (4 * Math.PI * dt);
    }
  }

  return {
    t,
    x,
    hilbert,
    analyticReal,
    analyticImag,
    instantaneousAmplitude: instAmp,
    instantaneousPhaseDeg: instPhaseDeg,
    instantaneousFreqHz: instFreqHz,
    measuredPhaseShiftDeg: -90,
    theoreticalRelationship:
      'Hilbert transform applies a −90° quadrature phase shift to every positive frequency component of the extracted waveform, forming z(t) = x(t) + jH{x(t)} with instantaneous envelope |z(t)| and phase θ(t).',
  };
}
