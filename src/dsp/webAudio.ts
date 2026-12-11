export interface DecodedAudioInfo {
  fileName: string;
  durationSec: number;
  sampleRate: number;
  channels: number;
  monoSamples: Float32Array;
}

export function downmixAudioBufferToMono(buffer: AudioBuffer): Float32Array {
  const len = buffer.length;
  const numChannels = buffer.numberOfChannels;
  const mono = new Float32Array(len);
  if (numChannels <= 0) return mono;

  const inv = 1 / numChannels;
  for (let ch = 0; ch < numChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < len; i++) {
      mono[i] += data[i] * inv;
    }
  }
  return mono;
}

export async function decodeMediaAudioFile(file: File): Promise<DecodedAudioInfo> {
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
    const monoSamples = downmixAudioBufferToMono(audioBuffer);
    return {
      fileName: file.name,
      durationSec: audioBuffer.duration,
      sampleRate: audioBuffer.sampleRate,
      channels: audioBuffer.numberOfChannels,
      monoSamples,
    };
  } catch {
    throw new Error(
      `Unable to decode audio from "${file.name}". Please upload a valid WAV, MP3, OGG, FLAC, M4A, or WebM/MP4 file supported by your browser.`
    );
  } finally {
    await ctx.close().catch(() => undefined);
  }
}

/**
 * Synthesizes a 3-second multi-harmonic speech-like melody + FM chirp test clip at 44.1 kHz
 * so students can test the full Web Audio chain immediately without needing a local file.
 */
export function generateSampleTestAudio(sampleRate = 44100, durationSec = 3.0): DecodedAudioInfo {
  const N = Math.round(sampleRate * durationSec);
  const mono = new Float32Array(N);

  const notes = [261.63, 329.63, 392.0, 523.25, 440.0, 349.23];
  const noteDur = durationSec / notes.length;

  for (let i = 0; i < N; i++) {
    const t = i / sampleRate;
    const noteIdx = Math.min(notes.length - 1, Math.floor(t / noteDur));
    const localT = t - noteIdx * noteDur;
    const env =
      Math.sin(Math.PI * Math.min(1, localT / 0.04)) *
      Math.exp(-localT * 2.2) *
      (localT < noteDur - 0.02 ? 1 : Math.max(0, (noteDur - localT) / 0.02));

    const f0 = notes[noteIdx];
    const chord =
      0.55 * Math.sin(2 * Math.PI * f0 * t) +
      0.25 * Math.sin(2 * Math.PI * (2 * f0) * t) +
      0.12 * Math.sin(2 * Math.PI * (3 * f0) * t) +
      0.08 * Math.sin(2 * Math.PI * (1200 + 800 * Math.sin(2 * Math.PI * 1.5 * t)) * t);

    mono[i] = Math.max(-0.95, Math.min(0.95, chord * env));
  }

  return {
    fileName: 'Built-in Harmonic & Chirp Test Clip',
    durationSec,
    sampleRate,
    channels: 1,
    monoSamples: mono,
  };
}

export function createWavBlobFromMono(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

export function createWavBlobFromStereo(
  left: Float32Array,
  right: Float32Array,
  sampleRate: number
): Blob {
  const len = Math.min(left.length, right.length);
  const dataBytes = len * 4; // 2 channels * 2 bytes/sample
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // stereo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < len; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

