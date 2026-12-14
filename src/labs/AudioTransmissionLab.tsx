import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Pause,
  Play,
  RotateCcw,
  Square,
  Volume2,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { ControlSlider } from '../components/ControlSlider';
import { CtSignalControls } from '../components/CtSignalControls';
import { LabEducationalPanel } from '../components/LabEducationalPanel';
import {
  AudioSourceControls,
  InputSourceSelector,
  VideoSourceControls,
  VideoTransmissionStageCard,
  type LabInputSource,
} from '../components/MediaInputPanel';
import { PlotlyChart } from '../components/PlotlyChart';
import { SignalTransformsPanel } from '../components/SignalTransformsPanel';
import { TestReportPanel } from '../components/TestReportPanel';
import {
  processAudioTransmission,
  type AudioAMDemodType,
  type AudioModulationType,
  type AudioTxParams,
} from '../dsp/audioTx';
import {
  createNotTestedAudioReport,
  runAudioTxTestSuite,
} from '../dsp/audioTxTests';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtAudioBuffer,
  type CtMessageConfig,
} from '../dsp/ctMessageAdapter';
import type { LabTestReportRow } from '../dsp/dsbScTests';
import {
  decodeMultiChannelAudioFile,
  extractFrameScanline,
  extractTemporalVideoSignal,
  extractVideoFramesFromFile,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
  getAudioChannelArray,
  type AudioChannelChoice,
  type ExtractedVideoFrameData,
  type ExtractedVideoMetadata,
  type MultiChannelAudioData,
  type VideoComponentChoice,
  type VideoExtractionMode,
} from '../dsp/mediaInputs';
import { createWavBlobFromMono } from '../dsp/webAudio';

const DEFAULT_AUDIO_PARAMS: AudioTxParams = {
  modulation: 'AM',
  amDemodulator: 'envelope',
  basebandBandwidthHz: 4500,
  carrierFrequencyHz: 24000,
  carrierAmplitude: 1.0,
  modulationIndex: 0.75,
  fmDeviationHz: 8000,
  channelGain: 0.85,
  channelSnrDb: 22,
  agcEnabled: true,
  loPhaseErrorDeg: 0,
};

const DEFAULT_CT_AUDIO_CONFIG: CtMessageConfig = {
  ...DEFAULT_CT_MESSAGE_CONFIG,
  signalType: 'cosine',
  amplitude: 1.0,
  frequencyHz: 440,
  comp2Amplitude: 0.5,
  comp2FrequencyHz: 880,
};

interface AudioPlayerBarProps {
  label: string;
  samples: Float32Array | null;
  sampleRate: number;
  accentClass: string;
  downloadName?: string;
}

function AudioBufferPlayer({
  label,
  samples,
  sampleRate,
  accentClass,
  downloadName,
}: AudioPlayerBarProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [progressSec, setProgressSec] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [volume, setVolume] = useState(0.8);

  const ctxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const startWallRef = useRef(0);
  const offsetRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  const durationSec = samples ? samples.length / sampleRate : 0;

  const stopPlayback = (resetOffset = true) => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (sourceRef.current) {
      try {
        sourceRef.current.onended = null;
        sourceRef.current.stop();
        sourceRef.current.disconnect();
      } catch {
        // ignore if already stopped
      }
      sourceRef.current = null;
    }
    setIsPlaying(false);
    if (resetOffset) {
      offsetRef.current = 0;
      setProgressSec(0);
    }
  };

  useEffect(() => {
    stopPlayback(true);
    return () => {
      stopPlayback(true);
      if (ctxRef.current) {
        void ctxRef.current.close().catch(() => undefined);
        ctxRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [samples, sampleRate]);

  useEffect(() => {
    if (gainRef.current) {
      gainRef.current.gain.value = volume;
    }
  }, [volume]);

  useEffect(() => {
    if (sourceRef.current) {
      sourceRef.current.playbackRate.value = playbackRate;
    }
  }, [playbackRate]);

  const handleTogglePlay = async () => {
    if (!samples || samples.length === 0) return;

    if (isPlaying) {
      const elapsed =
        ((ctxRef.current?.currentTime ?? startWallRef.current) - startWallRef.current) *
        playbackRate;
      offsetRef.current = Math.min(durationSec, offsetRef.current + elapsed);
      setProgressSec(offsetRef.current);
      stopPlayback(false);
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!ctxRef.current || ctxRef.current.state === 'closed') {
      ctxRef.current = new AudioCtx();
    }
    const ctx = ctxRef.current;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(new Float32Array(samples), 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = playbackRate;

    const gainNode = ctx.createGain();
    gainNode.gain.value = volume;

    src.connect(gainNode);
    gainNode.connect(ctx.destination);

    if (offsetRef.current >= durationSec - 0.02) {
      offsetRef.current = 0;
    }

    startWallRef.current = ctx.currentTime;
    const startOffset = offsetRef.current;

    src.onended = () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      sourceRef.current = null;
      offsetRef.current = 0;
      setProgressSec(0);
      setIsPlaying(false);
    };

    src.start(0, startOffset);
    sourceRef.current = src;
    gainRef.current = gainNode;
    setIsPlaying(true);

    const tick = () => {
      if (!ctxRef.current || !sourceRef.current) return;
      const cur = Math.min(
        durationSec,
        startOffset + (ctxRef.current.currentTime - startWallRef.current) * playbackRate
      );
      setProgressSec(cur);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const handleDownloadWav = () => {
    if (!samples || !downloadName) return;
    const blob = createWavBlobFromMono(samples, sampleRate);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{label}</div>
        <div className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
          {progressSec.toFixed(2)} s / {durationSec.toFixed(2)} s · {sampleRate} Hz
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!samples}
          onClick={() => void handleTogglePlay()}
          className={`flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold text-white transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 ${accentClass}`}
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {isPlaying ? 'Pause' : 'Play'}
        </button>

        <button
          type="button"
          disabled={!samples}
          onClick={() => stopPlayback(true)}
          aria-label={`Stop ${label}`}
          className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B] disabled:opacity-40"
        >
          <Square className="h-3.5 w-3.5" />
        </button>

        <div className="flex-1 min-w-[100px] h-1.5 rounded bg-slate-200 dark:bg-slate-800 overflow-hidden">
          <div
            className="h-full bg-blue-600 transition-all duration-75"
            style={{ width: `${durationSec > 0 ? (progressSec / durationSec) * 100 : 0}%` }}
          />
        </div>

        <label className="flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400">
          <span>Speed</span>
          <select
            value={playbackRate}
            onChange={(e) => setPlaybackRate(parseFloat(e.target.value))}
            className="rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-1.5 py-0.5 font-mono text-[11px]"
          >
            <option value={0.75}>0.75×</option>
            <option value={1}>1.0×</option>
            <option value={1.25}>1.25×</option>
          </select>
        </label>

        <label className="flex items-center gap-1 text-[11px] text-slate-600 dark:text-slate-400">
          <Volume2 className="h-3.5 w-3.5" />
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => setVolume(parseFloat(e.target.value))}
            aria-label={`${label} volume`}
            className="w-14 accent-blue-600"
          />
        </label>

        {downloadName && samples && (
          <button
            type="button"
            onClick={handleDownloadWav}
            title="Download WAV"
            className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B]"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

/**
 * Converts an arbitrary 1D video-derived vector (spatial scanline or temporal ROI trace)
 * into a periodic 16 kHz baseband audio waveform so video patterns can be modulated,
 * transmitted, heard, and inspected in the Audio Lab.
 */
function synthesizeAudioFromVideoVector(
  vec: number[],
  durationSec = 1.4,
  sampleRate = 16000,
  fundamentalHz = 220
): Float32Array {
  const N = Math.max(256, Math.round(sampleRate * durationSec));
  const out = new Float32Array(N);
  const M = vec.length;
  if (M < 2) return out;

  // Remove DC and normalize peak
  let mean = 0;
  for (let i = 0; i < M; i++) mean += vec[i];
  mean /= M;
  let peak = 0;
  const centered = new Float64Array(M);
  for (let i = 0; i < M; i++) {
    centered[i] = vec[i] - mean;
    const a = Math.abs(centered[i]);
    if (a > peak) peak = a;
  }
  const scale = peak > 1e-6 ? 0.85 / peak : 1;
  for (let i = 0; i < M; i++) centered[i] *= scale;

  const periodSamples = Math.max(16, sampleRate / fundamentalHz);
  for (let n = 0; n < N; n++) {
    const phase = ((n % periodSamples) / periodSamples) * (M - 1);
    const i0 = Math.floor(phase);
    const i1 = Math.min(M - 1, i0 + 1);
    const f = phase - i0;
    const t = n / sampleRate;
    const edgeFade = Math.min(1, t / 0.015) * Math.min(1, (durationSec - t) / 0.015);
    out[n] = (centered[i0] * (1 - f) + centered[i1] * f) * edgeFade;
  }
  return out;
}

export function AudioTransmissionLab() {
  const [inputSource, setInputSource] = useState<LabInputSource>('audio');
  const [ctAudioConfig, setCtAudioConfig] = useState<CtMessageConfig>(DEFAULT_CT_AUDIO_CONFIG);

  // Audio upload + stereo channel state
  const [audioData, setAudioData] = useState<MultiChannelAudioData>(() =>
    generateSyntheticStereoTestAudio(44100, 1.5)
  );
  const [audioChannel, setAudioChannel] = useState<AudioChannelChoice>('mono');
  const [audioStartSec, setAudioStartSec] = useState(0);
  const [audioIntervalSec, setAudioIntervalSec] = useState(1.5);
  const [audioError, setAudioError] = useState<string | null>(null);

  // Video upload + extraction state
  const initialVideo = useMemo(() => generateSyntheticVideoFrames(160, 120, 12), []);
  const [videoMeta, setVideoMeta] = useState<ExtractedVideoMetadata>(initialVideo.metadata);
  const [videoFrames, setVideoFrames] = useState<ExtractedVideoFrameData[]>(initialVideo.frames);
  const [videoObjectUrl, setVideoObjectUrl] = useState<string | null>(null);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [isSteppingFrames, setIsSteppingFrames] = useState(false);
  const [extractionMode, setExtractionMode] = useState<VideoExtractionMode>('horizontal');
  const [scanPosition, setScanPosition] = useState(72);
  const [roiX, setRoiX] = useState(80);
  const [roiY, setRoiY] = useState(86);
  const [roiRadius, setRoiRadius] = useState(4);
  const [videoComponent, setVideoComponent] = useState<VideoComponentChoice>('luminance');
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);

  const [params, setParams] = useState<AudioTxParams>(DEFAULT_AUDIO_PARAMS);
  const [activePlotTab, setActivePlotTab] = useState<
    'baseband' | 'rf' | 'spectrum' | 'transforms' | 'tests'
  >('baseband');
  const [spectrumScale, setSpectrumScale] = useState<'linear' | 'db'>('db');
  const [noiseSeed, setNoiseSeed] = useState(101);
  const [testReport, setTestReport] = useState<LabTestReportRow[]>(() =>
    createNotTestedAudioReport()
  );

  // Cleanup blob URL on change/unmount
  useEffect(() => {
    return () => {
      if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
    };
  }, [videoObjectUrl]);

  // Step through video frames interactively when enabled
  useEffect(() => {
    if (!isSteppingFrames || inputSource !== 'video' || videoFrames.length < 2) return;
    const id = window.setInterval(() => {
      setSelectedFrameIdx((prev) => (prev + 1) % videoFrames.length);
    }, 280);
    return () => window.clearInterval(id);
  }, [isSteppingFrames, inputSource, videoFrames.length]);

  const activeFrame = useMemo(
    () => videoFrames[Math.min(selectedFrameIdx, Math.max(0, videoFrames.length - 1))],
    [videoFrames, selectedFrameIdx]
  );

  // Build active source mono samples + metadata from whichever inputSource is selected
  const activeSourceInfo = useMemo(() => {
    if (inputSource === 'math') {
      const buf = generateCtAudioBuffer(ctAudioConfig, 16000, 1.6);
      return {
        samples: buf.samples,
        sampleRate: buf.sampleRate,
        channels: 1,
        durationSec: buf.samples.length / buf.sampleRate,
        fileName: `CT Signal (${ctAudioConfig.signalType}) · ${buf.equation}`,
      };
    }

    if (inputSource === 'video') {
      let vec: number[] = [];
      let desc = '';
      if (extractionMode === 'temporal-roi') {
        const temporal = extractTemporalVideoSignal(
          videoFrames,
          roiX,
          roiY,
          roiRadius,
          videoComponent,
          true
        );
        vec = temporal.signal;
        desc = `Temporal ROI (${roiX},${roiY})`;
      } else {
        const scan = extractFrameScanline(
          activeFrame,
          extractionMode,
          scanPosition,
          videoComponent,
          true
        );
        vec = scan.signal;
        desc =
          extractionMode === 'horizontal'
            ? `Row y=${scanPosition}`
            : `Col x=${scanPosition}`;
      }
      const samples = synthesizeAudioFromVideoVector(vec, 1.4, 16000, 220);
      return {
        samples,
        sampleRate: 16000,
        channels: 1,
        durationSec: 1.4,
        fileName: `${videoMeta.fileName} (${desc}, Frame #${activeFrame.index + 1})`,
      };
    }

    // Audio Input Mode: slice selected channel & time window [audioStartSec, audioStartSec + audioIntervalSec]
    const chArr = getAudioChannelArray(audioData, audioChannel);
    const fs = audioData.sampleRate;
    const clampedStart = Math.max(0, Math.min(Math.max(0, audioData.durationSec - 0.05), audioStartSec));
    const clampedDur = Math.max(0.05, Math.min(8, audioData.durationSec - clampedStart, audioIntervalSec));
    const i0 = Math.max(0, Math.floor(clampedStart * fs));
    const i1 = Math.min(chArr.length, Math.max(i0 + 64, Math.round((clampedStart + clampedDur) * fs)));
    const slice = chArr.slice(i0, i1);
    return {
      samples: slice,
      sampleRate: fs,
      channels: audioData.channels,
      durationSec: slice.length / fs,
      fileName: `${audioData.fileName} [${audioChannel.toUpperCase()}]`,
    };
  }, [
    inputSource,
    ctAudioConfig,
    extractionMode,
    videoFrames,
    roiX,
    roiY,
    roiRadius,
    videoComponent,
    activeFrame,
    scanPosition,
    videoMeta.fileName,
    audioData,
    audioChannel,
    audioStartSec,
    audioIntervalSec,
  ]);

  const txResult = useMemo(
    () =>
      processAudioTransmission(
        activeSourceInfo.samples,
        activeSourceInfo.sampleRate,
        params,
        8,
        noiseSeed
      ),
    [activeSourceInfo, params, noiseSeed]
  );

  const { metrics } = txResult;

  const audioWindowTimeSec = useMemo(
    () => txResult.audioWindowTimeMs.map((ms) => ms / 1000),
    [txResult.audioWindowTimeMs]
  );

  const handleUploadAudio = async (file: File) => {
    setAudioError(null);
    try {
      const decoded = await decodeMultiChannelAudioFile(file);
      if (decoded.mono.length < 100) {
        throw new Error('Decoded audio file is empty or too short.');
      }
      setAudioData(decoded);
      setAudioStartSec(0);
      setAudioIntervalSec(Math.min(8, decoded.durationSec));
      if (decoded.channels < 2 && audioChannel === 'right') {
        setAudioChannel('mono');
      }
      setInputSource('audio');
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'Failed to decode audio file.');
    }
  };

  const handleLoadSampleAudio = () => {
    setAudioError(null);
    const sample = generateSyntheticStereoTestAudio(44100, 1.5);
    setAudioData(sample);
    setAudioStartSec(0);
    setAudioIntervalSec(1.5);
  };

  const handleUploadVideo = async (file: File) => {
    setVideoError(null);
    setVideoProgress(0);
    const url = URL.createObjectURL(file);
    try {
      const extracted = await extractVideoFramesFromFile(url, file.name, 160, 24, setVideoProgress);
      setVideoObjectUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return url;
      });
      setVideoMeta(extracted.metadata);
      setVideoFrames(extracted.frames);
      setSelectedFrameIdx(0);
      setScanPosition(Math.floor(extracted.metadata.extractHeight * 0.5));
      setRoiX(Math.floor(extracted.metadata.extractWidth * 0.5));
      setRoiY(Math.floor(extracted.metadata.extractHeight * 0.5));
      setInputSource('video');
    } catch (err) {
      URL.revokeObjectURL(url);
      setVideoError(err instanceof Error ? err.message : 'Failed to extract video frames.');
    } finally {
      setVideoProgress(null);
    }
  };

  const handleLoadSampleVideo = () => {
    setVideoError(null);
    setVideoProgress(null);
    setVideoObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    const sample = generateSyntheticVideoFrames(160, 120, 12);
    setVideoMeta(sample.metadata);
    setVideoFrames(sample.frames);
    setSelectedFrameIdx(0);
    setScanPosition(72);
  };

  // Waveform Comparison Plot (Original vs Recovered)
  const audioWaveTraces = useMemo<Data[]>(
    () => [
      {
        x: txResult.audioWindowTimeMs,
        y: txResult.recoveredWindow,
        type: 'scatter',
        mode: 'lines',
        name: `Recovered Audio (${params.modulation})`,
        line: { color: '#059669', width: 1.8 },
      },
      {
        x: txResult.audioWindowTimeMs,
        y: txResult.originalWindow,
        type: 'scatter',
        mode: 'lines',
        name: 'Original Baseband m(t)',
        line: { color: '#0f172a', width: 1.6, dash: 'dash' },
      },
    ],
    [txResult, params.modulation]
  );

  const audioWaveLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Baseband Waveform Comparison (250 ms Detail Window)' },
      xaxis: { title: { text: 'Time t (ms)' } },
      yaxis: { title: { text: 'Normalized Amplitude' } },
    }),
    []
  );

  // Modulated & Noisy Received RF Waveform Plot
  const rfWaveTraces = useMemo<Data[]>(
    () => [
      {
        x: txResult.rfWindowTimeMs,
        y: txResult.receivedRfWindow,
        type: 'scatter',
        mode: 'lines',
        name: `Received r(t) = g·s(t) + n(t) (SNR=${metrics.measuredChannelSnrDb.toFixed(1)} dB)`,
        line: { color: '#d97706', width: 1.3 },
      },
      {
        x: txResult.rfWindowTimeMs,
        y: txResult.modulatedRfWindow,
        type: 'scatter',
        mode: 'lines',
        name: `Transmitted ${params.modulation} s(t)`,
        line: { color: '#2563eb', width: 1.5 },
      },
    ],
    [txResult, metrics.measuredChannelSnrDb, params.modulation]
  );

  const rfWaveLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `RF Carrier & Noisy Channel Signal (fc = ${(params.carrierFrequencyHz / 1000).toFixed(
          1
        )} kHz, fs_RF = ${(metrics.rfSampleRate / 1000).toFixed(0)} kHz)`,
      },
      xaxis: { title: { text: 'Time t (ms)' } },
      yaxis: { title: { text: 'RF Voltage (V)' } },
    }),
    [params.carrierFrequencyHz, metrics.rfSampleRate]
  );

  // Audio Spectrum Comparison
  const audioSpectrumTraces = useMemo<Data[]>(() => {
    const freqs = Array.from(txResult.spectrumOriginal.freqsSingle);
    const origY =
      spectrumScale === 'linear'
        ? Array.from(txResult.spectrumOriginal.ampSingle)
        : Array.from(txResult.spectrumOriginal.dbSingle);
    const recY =
      spectrumScale === 'linear'
        ? Array.from(txResult.spectrumRecovered.ampSingle)
        : Array.from(txResult.spectrumRecovered.dbSingle);

    return [
      {
        x: freqs,
        y: recY,
        type: 'scatter',
        mode: 'lines',
        name: 'Recovered Spectrum |M_hat(f)|',
        line: { color: '#059669', width: 1.8 },
      },
      {
        x: freqs,
        y: origY,
        type: 'scatter',
        mode: 'lines',
        name: 'Original Spectrum |M(f)|',
        line: { color: '#0f172a', width: 1.6, dash: 'dash' },
      },
    ];
  }, [txResult.spectrumOriginal, txResult.spectrumRecovered, spectrumScale]);

  const audioSpectrumLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Baseband Audio Spectrum: Original vs. Demodulated Output' },
      xaxis: {
        title: { text: 'Frequency f (Hz)' },
        range: [0, txResult.basebandRate / 2],
      },
      yaxis: {
        title: { text: spectrumScale === 'linear' ? 'Amplitude (V)' : 'Magnitude (dBV)' },
        range: spectrumScale === 'db' ? [-95, 5] : undefined,
      },
    }),
    [txResult.basebandRate, spectrumScale]
  );

  // RF Channel Spectrum
  const rfSpectrumTraces = useMemo<Data[]>(() => {
    const freqsKHz = Array.from(txResult.spectrumRf.freqsSingle, (f) => f / 1000);
    const yVals =
      spectrumScale === 'linear'
        ? Array.from(txResult.spectrumRf.ampSingle)
        : Array.from(txResult.spectrumRf.dbSingle);
    return [
      {
        x: freqsKHz,
        y: yVals,
        type: 'scatter',
        mode: 'lines',
        name: `Received RF Spectrum |R(f)| (${params.modulation})`,
        line: { color: '#2563eb', width: 1.6 },
      },
    ];
  }, [txResult.spectrumRf, spectrumScale, params.modulation]);

  const rfSpectrumLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `Received RF Channel Spectrum (Carrier fc = ${(
          params.carrierFrequencyHz / 1000
        ).toFixed(1)} kHz, BW ≈ ${(metrics.theoreticalBandwidthHz / 1000).toFixed(1)} kHz)`,
      },
      xaxis: {
        title: { text: 'Frequency f (kHz)' },
        range: [0, Math.min(metrics.rfSampleRate / 2000, (params.carrierFrequencyHz * 2.2) / 1000)],
      },
      yaxis: {
        title: { text: spectrumScale === 'linear' ? 'Amplitude (V)' : 'Magnitude (dBV)' },
        range: spectrumScale === 'db' ? [-95, 10] : undefined,
      },
    }),
    [params.carrierFrequencyHz, metrics.rfSampleRate, metrics.theoreticalBandwidthHz, spectrumScale]
  );

  const isCoherentMod =
    params.modulation === 'DSB-SC' ||
    params.modulation === 'SSB-USB' ||
    params.modulation === 'SSB-LSB' ||
    (params.modulation === 'AM' && params.amDemodulator === 'coherent');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-5 py-4 shadow-[var(--card-shadow)]">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Audio Input, Transmission &amp; Reconstruction Lab
          </h1>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            Modulate uploaded stereo audio, all 11 continuous-time waveforms, or video scanline
            waveforms across AM / DSB-SC / SSB / FM with AWGN channel impairments, transforms, and
            live playback.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setNoiseSeed((s) => s + 1)}
            className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B] whitespace-nowrap"
          >
            New Noise Realization
          </button>
          <button
            type="button"
            onClick={() => {
              setParams(DEFAULT_AUDIO_PARAMS);
              setCtAudioConfig(DEFAULT_CT_AUDIO_CONFIG);
              handleLoadSampleAudio();
              handleLoadSampleVideo();
              setAudioChannel('mono');
              setInputSource('audio');
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B] whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Dual Playback Strip */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 space-y-4 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            Active Baseband Source → Receiver Output Playback
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 dark:text-slate-400 font-mono tabular-nums">
            <span className="font-sans font-semibold text-slate-900 dark:text-slate-100 max-w-md truncate">
              {activeSourceInfo.fileName}
            </span>
            <span aria-hidden="true">·</span>
            <span>{metrics.processedDurationSec.toFixed(2)} s</span>
            <span aria-hidden="true">·</span>
            <span>{activeSourceInfo.sampleRate} Hz</span>
            <span aria-hidden="true">·</span>
            <span>{activeSourceInfo.channels} ch</span>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <AudioBufferPlayer
            label="Original Baseband Audio m(t)"
            samples={txResult.originalBaseband}
            sampleRate={txResult.basebandRate}
            accentClass="bg-slate-800 dark:bg-slate-700 hover:bg-slate-900 dark:hover:bg-sky-500"
          />
          <AudioBufferPlayer
            label={`Recovered Receiver Output (${params.modulation})`}
            samples={txResult.recoveredBaseband}
            sampleRate={txResult.basebandRate}
            accentClass="bg-emerald-600 hover:bg-emerald-700"
            downloadName={`commlab_recovered_${params.modulation.toLowerCase()}.wav`}
          />
        </div>
      </section>

      {/* Main Controls & Plots */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <aside className="space-y-5 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 lg:col-span-4 shadow-[var(--card-shadow)]">
          <div className="space-y-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Message Source (CT / Audio / Video)
            </span>
            <InputSourceSelector value={inputSource} onChange={setInputSource} compact />
          </div>

          {inputSource === 'math' && (
            <CtSignalControls
              config={ctAudioConfig}
              onChange={setCtAudioConfig}
              freqRange={{ min: 150, max: 2500, step: 25 }}
              amplitudeRange={{ min: 0.2, max: 2.0, step: 0.1 }}
              allowDcOffset={false}
              label="Continuous-Time Audio Signal (11 Waveforms)"
            />
          )}

          {inputSource === 'audio' && (
            <AudioSourceControls
              audioData={audioData}
              audioChannel={audioChannel}
              onChannelChange={setAudioChannel}
              audioStartSec={audioStartSec}
              onStartSecChange={setAudioStartSec}
              audioIntervalSec={audioIntervalSec}
              onIntervalSecChange={setAudioIntervalSec}
              maxIntervalSec={Math.max(0.2, Math.min(8, audioData.durationSec))}
              onUploadFile={(file) => void handleUploadAudio(file)}
              onLoadSample={handleLoadSampleAudio}
              audioError={audioError}
            />
          )}

          {inputSource === 'video' && (
            <VideoSourceControls
              videoMeta={videoMeta}
              frames={videoFrames}
              selectedFrameIdx={selectedFrameIdx}
              onFrameIdxChange={setSelectedFrameIdx}
              extractionMode={extractionMode}
              onExtractionModeChange={setExtractionMode}
              scanPosition={scanPosition}
              onScanPositionChange={setScanPosition}
              roiX={roiX}
              onRoiXChange={setRoiX}
              roiY={roiY}
              onRoiYChange={setRoiY}
              roiRadius={roiRadius}
              onRoiRadiusChange={setRoiRadius}
              videoComponent={videoComponent}
              onVideoComponentChange={setVideoComponent}
              onUploadFile={(file) => void handleUploadVideo(file)}
              onLoadSample={handleLoadSampleVideo}
              videoProgress={videoProgress}
              videoError={videoError}
            />
          )}

          <div className="space-y-2 border-t border-slate-100 dark:border-slate-700/50 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Modulation Scheme
            </span>
            <div className="grid grid-cols-2 gap-1.5 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
              {(
                [
                  { id: 'AM', label: 'AM (DSB-FC)' },
                  { id: 'DSB-SC', label: 'DSB-SC' },
                  { id: 'SSB-USB', label: 'SSB (USB)' },
                  { id: 'SSB-LSB', label: 'SSB (LSB)' },
                  { id: 'FM', label: 'FM' },
                ] as { id: AudioModulationType; label: string }[]
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, modulation: m.id }))}
                  className={`rounded px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                    params.modulation === m.id
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {params.modulation === 'AM' && (
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-700 dark:text-slate-300">AM Receiver Detector</span>
              <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
                {(
                  [
                    { id: 'envelope', label: 'Envelope (RC)' },
                    { id: 'coherent', label: 'Coherent' },
                  ] as { id: AudioAMDemodType; label: string }[]
                ).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setParams((p) => ({ ...p, amDemodulator: d.id }))}
                    className={`rounded px-2 py-1 text-xs font-medium ${
                      params.amDemodulator === d.id
                        ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-4 border-t border-slate-100 dark:border-slate-700/50 pt-4">
            <ControlSlider
              label="Audio Bandwidth (W)"
              value={params.basebandBandwidthHz}
              min={1500}
              max={6500}
              step={250}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, basebandBandwidthHz: v }))}
            />
            <ControlSlider
              label="Carrier Frequency (fc)"
              value={params.carrierFrequencyHz}
              min={10000}
              max={48000}
              step={1000}
              unit="Hz"
              decimals={0}
              helperText={`fs_RF = ${(metrics.rfSampleRate / 1000).toFixed(0)} kHz`}
              onChange={(v) => setParams((p) => ({ ...p, carrierFrequencyHz: v }))}
            />
            <ControlSlider
              label="Carrier Amplitude (Ac)"
              value={params.carrierAmplitude}
              min={0.2}
              max={3.0}
              step={0.1}
              unit="V"
              decimals={2}
              onChange={(v) => setParams((p) => ({ ...p, carrierAmplitude: v }))}
            />

            {params.modulation === 'AM' && (
              <ControlSlider
                label="Modulation Index (μ = ka·max|m|)"
                value={params.modulationIndex}
                min={0.1}
                max={1.5}
                step={0.05}
                unit="—"
                decimals={2}
                onChange={(v) => setParams((p) => ({ ...p, modulationIndex: v }))}
              />
            )}

            {params.modulation === 'FM' && (
              <ControlSlider
                label="Peak Freq Deviation (Δf)"
                value={params.fmDeviationHz}
                min={1000}
                max={16000}
                step={500}
                unit="Hz"
                decimals={0}
                helperText={`β ≈ ${(params.fmDeviationHz / params.basebandBandwidthHz).toFixed(2)}`}
                onChange={(v) => setParams((p) => ({ ...p, fmDeviationHz: v }))}
              />
            )}
          </div>

          <div className="space-y-4 border-t border-slate-100 dark:border-slate-700/50 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              AWGN Communication Channel
            </span>
            <ControlSlider
              label="Channel Gain (g)"
              value={params.channelGain}
              min={0.1}
              max={1.5}
              step={0.05}
              unit="—"
              decimals={2}
              helperText={`${(20 * Math.log10(params.channelGain)).toFixed(1)} dB`}
              onChange={(v) => setParams((p) => ({ ...p, channelGain: v }))}
            />
            <ControlSlider
              label="Channel SNR"
              value={params.channelSnrDb}
              min={-5}
              max={45}
              step={1}
              unit="dB"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, channelSnrDb: v }))}
            />

            {isCoherentMod && (
              <ControlSlider
                label="Receiver LO Phase Error (Δφ)"
                value={params.loPhaseErrorDeg}
                min={-90}
                max={90}
                step={5}
                unit="deg"
                decimals={0}
                onChange={(v) => setParams((p) => ({ ...p, loPhaseErrorDeg: v }))}
              />
            )}

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={params.agcEnabled}
                onChange={(e) => setParams((p) => ({ ...p, agcEnabled: e.target.checked }))}
                className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
              />
              <span>Receiver AGC (normalize channel gain g·Ac)</span>
            </label>
          </div>
        </aside>

        {/* Right Visualizations & Quantitative Comparison */}
        <div className="space-y-5 lg:col-span-8">
          {inputSource === 'video' && (
            <VideoTransmissionStageCard
              title="Video Scanline / Temporal Signal Extraction"
              subtitle="Extracted scanline or temporal ROI intensity from uploaded video frames is synthesized into a 16 kHz baseband waveform and transmitted over the RF link."
              videoObjectUrl={videoObjectUrl}
              activeFrame={activeFrame}
              framesLength={videoFrames.length}
              selectedFrameIdx={selectedFrameIdx}
              onFrameIdxChange={setSelectedFrameIdx}
              isSteppingFrames={isSteppingFrames}
              onToggleStepping={() => setIsSteppingFrames((v) => !v)}
              extractionMode={extractionMode}
              scanPosition={scanPosition}
              roiX={roiX}
              roiY={roiY}
              roiRadius={roiRadius}
              videoComponent={videoComponent}
            />
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-4 py-2.5 shadow-[var(--card-shadow)]">
            <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
              {(
                [
                  { id: 'baseband', label: 'Audio Waveforms' },
                  { id: 'rf', label: 'RF Modulated & Noisy Rx' },
                  { id: 'spectrum', label: 'Frequency Spectra' },
                  { id: 'transforms', label: 'Transforms (FT & Hilbert)' },
                  { id: 'tests', label: `Test Suite (${testReport.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActivePlotTab(tab.id)}
                  className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
                    activePlotTab === tab.id
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {activePlotTab === 'spectrum' && (
              <div className="flex items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-0.5">
                <button
                  type="button"
                  onClick={() => setSpectrumScale('linear')}
                  className={`rounded px-2.5 py-1 text-xs font-medium ${
                    spectrumScale === 'linear'
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Linear (V)
                </button>
                <button
                  type="button"
                  onClick={() => setSpectrumScale('db')}
                  className={`rounded px-2.5 py-1 text-xs font-medium ${
                    spectrumScale === 'db'
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Log (dBV)
                </button>
              </div>
            )}
          </div>

          {activePlotTab === 'baseband' && (
            <div className="space-y-4">
              <PlotlyChart data={audioWaveTraces} layout={audioWaveLayout} height={330} />
              <PlotlyChart data={audioSpectrumTraces} layout={audioSpectrumLayout} height={300} />
            </div>
          )}

          {activePlotTab === 'rf' && (
            <div className="space-y-4">
              <PlotlyChart data={rfWaveTraces} layout={rfWaveLayout} height={330} />
              <PlotlyChart data={audioWaveTraces} layout={audioWaveLayout} height={300} />
            </div>
          )}

          {activePlotTab === 'spectrum' && (
            <div className="space-y-4">
              <PlotlyChart data={audioSpectrumTraces} layout={audioSpectrumLayout} height={320} />
              <PlotlyChart data={rfSpectrumTraces} layout={rfSpectrumLayout} height={320} />
            </div>
          )}

          {activePlotTab === 'transforms' && (
            <SignalTransformsPanel
              primaryLabel="Original Audio Window m(t)"
              primaryTime={audioWindowTimeSec}
              primarySignal={txResult.originalWindow}
              secondaryLabel={`Recovered (${params.modulation}) m̂(t)`}
              secondaryTime={audioWindowTimeSec}
              secondarySignal={txResult.recoveredWindow}
              defaultMaxFreqHz={Math.min(7000, params.basebandBandwidthHz)}
              freqSpanMaxHz={8000}
              timeUnit="ms"
            />
          )}

          {activePlotTab === 'tests' && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 shadow-[var(--card-shadow)]">
              <TestReportPanel
                title="Audio Transmission Lab Automated Verification Suite"
                subtitle="Validates AM, DSB-SC, SSB-USB/LSB, Wideband FM, CT 11-waveform audio synthesis, stereo channel extraction, video-derived baseband links, AWGN comparison, and CTFT/Hilbert transforms."
                rows={testReport}
                onExecute={() => setTestReport(runAudioTxTestSuite())}
                onReset={() => setTestReport(createNotTestedAudioReport())}
              />
            </div>
          )}

          {/* Quantitative Measurements */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 space-y-4 shadow-[var(--card-shadow)]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Channel &amp; Reconstruction Measurements
              </h2>
              <span className="font-mono text-xs text-emerald-700 dark:text-emerald-300 tabular-nums">
                ● Alias-Free RF Grid: f_RF = {(metrics.rfSampleRate / 1000).toFixed(0)} kHz (
                {metrics.oversampleFactor}× oversampled)
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="rounded-md bg-slate-50 dark:bg-[#162033] p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Measured Channel SNR
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {metrics.measuredChannelSnrDb.toFixed(2)}{' '}
                  <span className="text-xs font-normal text-slate-500 dark:text-slate-400">dB</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Noise: {metrics.noisePowerW.toExponential(2)} W
                </div>
              </div>

              <div className="rounded-md bg-slate-50 dark:bg-[#162033] p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Recovered Audio SNR
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {metrics.recoveredOutputSnrDb.toFixed(2)}{' '}
                  <span className="text-xs font-normal text-slate-500 dark:text-slate-400">dB</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Post-detection baseband
                </div>
              </div>

              <div className="rounded-md bg-slate-50 dark:bg-[#162033] p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Mean Squared Error
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  {metrics.mse.toExponential(2)}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  Original vs. recovered
                </div>
              </div>

              <div className="rounded-md bg-slate-50 dark:bg-[#162033] p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Waveform Correlation
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                  {metrics.correlation.toFixed(4)}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  RF BW: {(metrics.theoreticalBandwidthHz / 1000).toFixed(1)} kHz
                </div>
              </div>
            </div>

            <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              <span className="font-semibold text-slate-900 dark:text-slate-100">Sampling &amp; Anti-Aliasing Method: </span>
              Source audio ({activeSourceInfo.sampleRate} Hz) is filtered with a 4th-order
              zero-phase Butterworth anti-aliasing low-pass filter at W ={' '}
              {params.basebandBandwidthHz} Hz and resampled to a baseband rate of{' '}
              {metrics.basebandSampleRate} Hz. Before modulation, the baseband message is upsampled
              by {metrics.oversampleFactor}× to f<sub>RF</sub> ={' '}
              {(metrics.rfSampleRate / 1000).toFixed(0)} kHz so the carrier ({params.carrierFrequencyHz}{' '}
              Hz), FM Carson bandwidth, and 2f<sub>c</sub> product terms remain strictly below the
              Nyquist limit ({(metrics.rfSampleRate / 2000).toFixed(0)} kHz).
            </div>
          </div>
        </div>
      </div>

      {/* Educational Panel */}
      <LabEducationalPanel
        title="Audio Modulation, Bandlimited Resampling & AWGN Recovery"
        summary="Real audio recordings, continuous-time waveforms, and video scanlines require a carrier frequency fc > W and an internal simulation sampling rate f_RF > 2(fc + BW/2) to avoid carrier aliasing. Passing the modulated RF signal s(t) through an AWGN channel r(t) = g·s(t) + n(t) lets you listen to and measure how AM, DSB-SC, SSB, and FM trade bandwidth for noise immunity."
        equations={[
          {
            label: 'Conventional AM & DSB-SC',
            formula: 's_AM(t) = Ac[1 + ka·m(t)]cos(2πfc t)   |   s_DSB(t) = Ac·m(t)cos(2πfc t)',
            description: 'ka scales normalized audio so max|ka·m(t)| = μ.',
          },
          {
            label: 'SSB via Hilbert Transform',
            formula: 's_USB/LSB(t) = Ac[m(t)cos(2πfc t) ∓ m_hat(t)sin(2πfc t)]',
            description: 'm_hat(t) = H{m(t)} suppresses the unwanted sideband, halving RF bandwidth to W.',
          },
          {
            label: 'FM & AWGN Channel Model',
            formula: 's_FM(t) = Ac cos(2πfc t + 2πkf ∫m(τ)dτ)   |   r(t) = g·s(t) + n(t),  SNR = 10log10(P_s/P_n)',
            description: 'Quadrature I/Q FM discriminator exhibits real wideband noise gain and low-SNR threshold clicks.',
          },
        ]}
        parameterNotes={[
          { name: 'Audio Bandwidth (W)', unit: 'Hz', role: 'Anti-aliasing baseband cutoff applied before modulation and after detection.' },
          { name: 'Carrier Frequency (fc)', unit: 'Hz', role: 'RF carrier center frequency; f_RF scales automatically to prevent aliasing.' },
          { name: 'FM Deviation (Δf)', unit: 'Hz', role: 'Peak frequency excursion; larger Δf widens Carson bandwidth and boosts FM SNR.' },
          { name: 'Channel SNR', unit: 'dB', role: 'Controls Gaussian noise variance σ² = g²P_tx / 10^(SNR/10).' },
        ]}
        experiments={[
          {
            title: '1. FM Noise Immunity vs. AM',
            goal: 'Compare Conventional AM vs. Wideband FM (Δf = 12 kHz) at low Channel SNR = 6 dB.',
            expectedObservation:
              'Listen to both recovered clips: AM exhibits audible background hiss, while wideband FM suppresses in-band noise and achieves higher output SNR.',
            onApply: () => {
              setParams({
                ...DEFAULT_AUDIO_PARAMS,
                modulation: 'FM',
                fmDeviationHz: 12000,
                carrierFrequencyHz: 32000,
                channelSnrDb: 6,
              });
            },
          },
          {
            title: '2. SSB Bandwidth Efficiency',
            goal: 'Switch to SSB-USB and inspect the RF Frequency Spectrum.',
            expectedObservation:
              'Only the upper sideband [fc, fc + W] is transmitted (half the bandwidth of AM/DSB-SC) with the carrier completely suppressed.',
            onApply: () => {
              setParams({
                ...DEFAULT_AUDIO_PARAMS,
                modulation: 'SSB-USB',
                carrierFrequencyHz: 24000,
                channelSnrDb: 20,
              });
              setActivePlotTab('spectrum');
            },
          },
          {
            title: '3. AM Over-modulation Audio Distortion',
            goal: 'Set AM modulation index μ = 1.45 with Envelope Detector, then switch to Coherent Detector.',
            expectedObservation:
              'Envelope detection clips and buzzes on negative peaks (MSE rises, correlation drops), whereas Coherent detection cleanly restores the audio.',
            onApply: () => {
              setParams({
                ...DEFAULT_AUDIO_PARAMS,
                modulation: 'AM',
                amDemodulator: 'envelope',
                modulationIndex: 1.45,
                channelSnrDb: 30,
              });
              setActivePlotTab('baseband');
            },
          },
        ]}
        helpSteps={[
          'Choose Built-in Signal Generator (all 11 CT waveforms), Audio Input (upload WAV/MP3/OGG/M4A with Mono/Left/Right selection), or Video Input (MP4/WebM scanline/ROI).',
          'Listen to Original Baseband Audio, then select AM, DSB-SC, SSB-USB/LSB, or FM and adjust Channel SNR, Gain, and LO Phase Error.',
          'Inspect Transforms (CTFT & Hilbert) or run all 10 automated verification tests in the Test Suite tab.',
        ]}
      />
    </div>
  );
}
