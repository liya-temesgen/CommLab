import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Film,
  Pause,
  Play,
  RotateCcw,
  Square,
  Upload,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { ControlSlider } from '../components/ControlSlider';
import { CtSignalControls } from '../components/CtSignalControls';
import { LabEducationalPanel } from '../components/LabEducationalPanel';
import {
  AudioSourceControls,
  InputSourceSelector,
  type LabInputSource,
} from '../components/MediaInputPanel';
import { PlotlyChart } from '../components/PlotlyChart';
import { SignalTransformsPanel } from '../components/SignalTransformsPanel';
import { TestReportPanel } from '../components/TestReportPanel';
import { processAudioTransmission, type AudioTxResult } from '../dsp/audioTx';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateAudioRasterFrames,
  generateCtAudioBuffer,
  generateCtVideoFrames,
  type CtMessageConfig,
} from '../dsp/ctMessageAdapter';
import type { LabTestReportRow } from '../dsp/dsbScTests';
import {
  decodeMultiChannelAudioFile,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
  getAudioChannelArray,
  type AudioChannelChoice,
  type MultiChannelAudioData,
} from '../dsp/mediaInputs';
import {
  extractVideoFrames,
  generateSampleWebmFile,
  transmitAndReconstructVideoFrames,
  type ExtractedFrame,
  type VideoColorMode,
  type VideoMetadataInfo,
  type VideoModulationMode,
  type VideoTxParams,
} from '../dsp/videoTx';
import {
  createNotTestedVideoReport,
  runVideoTxTestSuite,
} from '../dsp/videoTxTests';
import { decodeMediaAudioFile, type DecodedAudioInfo } from '../dsp/webAudio';

const DEFAULT_VIDEO_PARAMS: VideoTxParams = {
  modulation: 'AM-Scanline',
  colorMode: 'grayscale',
  resolutionWidth: 96,
  extractFps: 6,
  bandwidthFraction: 0.75,
  fmDeviationIndex: 1.8,
  channelGain: 0.9,
  channelSnrDb: 18,
  agcEnabled: true,
  loPhaseErrorDeg: 0,
};

const DEFAULT_CT_VIDEO_CONFIG: CtMessageConfig = {
  ...DEFAULT_CT_MESSAGE_CONFIG,
  signalType: 'cosine',
  amplitude: 1.0,
  frequencyHz: 160,
  comp2Amplitude: 0.5,
  comp2FrequencyHz: 320,
};

function FrameCanvas({
  rgba,
  width,
  height,
  label,
}: {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  label: string;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = new ImageData(new Uint8ClampedArray(rgba), width, height);
    ctx.putImageData(img, 0, 0);
  }, [rgba, width, height]);

  return (
    <div className="space-y-1.5">
      <div className="text-[11px] font-medium text-slate-600 dark:text-slate-400">{label}</div>
      <canvas
        ref={canvasRef}
        className="w-full aspect-4/3 rounded border border-slate-200 dark:border-slate-700/60 bg-slate-900 object-contain"
        style={{ imageRendering: 'pixelated' }}
      />
    </div>
  );
}

export function VideoTransmissionLab() {
  const [inputSource, setInputSource] = useState<LabInputSource>('video');
  const [ctVideoConfig, setCtVideoConfig] = useState<CtMessageConfig>(DEFAULT_CT_VIDEO_CONFIG);

  // Audio-as-Video raster state
  const [audioData, setAudioData] = useState<MultiChannelAudioData>(() =>
    generateSyntheticStereoTestAudio(44100, 1.5)
  );
  const [audioChannel, setAudioChannel] = useState<AudioChannelChoice>('mono');
  const [audioStartSec, setAudioStartSec] = useState(0);
  const [audioIntervalSec, setAudioIntervalSec] = useState(1.5);
  const [audioError, setAudioError] = useState<string | null>(null);

  const [params, setParams] = useState<VideoTxParams>(DEFAULT_VIDEO_PARAMS);

  // Initialize with built-in synthetic video frames so plots/transforms work immediately
  const initialSample = useMemo(() => generateSyntheticVideoFrames(96, 72, 12), []);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [uploadedMetadata, setUploadedMetadata] = useState<VideoMetadataInfo>(() => ({
    fileName: initialSample.metadata.fileName,
    durationSec: initialSample.metadata.durationSec,
    nativeWidth: initialSample.metadata.nativeWidth,
    nativeHeight: initialSample.metadata.nativeHeight,
    estimatedFps: 6,
    extractWidth: initialSample.metadata.extractWidth,
    extractHeight: initialSample.metadata.extractHeight,
  }));
  const [uploadedFrames, setUploadedFrames] = useState<ExtractedFrame[]>(
    initialSample.frames
  );
  const [uploadedAudioTrack, setUploadedAudioTrack] = useState<DecodedAudioInfo | null>(null);
  const [audioStatusNote, setAudioStatusNote] = useState<string>(
    'Loaded built-in synthetic test frames; upload an MP4/WebM video (≤ 30 s) or generate a WebM test clip with audio.'
  );
  const [videoError, setVideoError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [extractProgress, setExtractProgress] = useState(0);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [activePlotTab, setActivePlotTab] = useState<
    'scanline' | 'rf' | 'transforms' | 'tests'
  >('scanline');
  const [noiseSeed, setNoiseSeed] = useState(500);
  const [testReport, setTestReport] = useState<LabTestReportRow[]>(() =>
    createNotTestedVideoReport()
  );

  // Original video playback state
  const origVideoRef = useRef<HTMLVideoElement | null>(null);
  const [isOrigPlaying, setIsOrigPlaying] = useState(false);

  // Reconstructed video + synced audio playback state
  const reconCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const [isReconPlaying, setIsReconPlaying] = useState(false);
  const [reconTimeSec, setReconTimeSec] = useState(0);
  const reconRafRef = useRef<number | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const audioSrcRef = useRef<AudioBufferSourceNode | null>(null);

  // Cleanup object URL on change/unmount
  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  const stopReconPlayback = () => {
    if (reconRafRef.current !== null) {
      cancelAnimationFrame(reconRafRef.current);
      reconRafRef.current = null;
    }
    if (audioSrcRef.current) {
      try {
        audioSrcRef.current.onended = null;
        audioSrcRef.current.stop();
        audioSrcRef.current.disconnect();
      } catch {
        // ignore
      }
      audioSrcRef.current = null;
    }
    setIsReconPlaying(false);
  };

  useEffect(() => {
    return () => {
      stopReconPlayback();
      if (audioCtxRef.current) {
        void audioCtxRef.current.close().catch(() => undefined);
      }
    };
  }, []);

  const loadVideoFile = async (file: File, widthOverride?: number, fpsOverride?: number) => {
    setVideoError(null);
    setIsLoading(true);
    setExtractProgress(0);
    stopReconPlayback();
    setIsOrigPlaying(false);

    const ext = file.name.toLowerCase();
    const isValidType =
      file.type.includes('mp4') ||
      file.type.includes('webm') ||
      ext.endsWith('.mp4') ||
      ext.endsWith('.webm');

    if (!isValidType) {
      setIsLoading(false);
      setVideoError(
        `Unsupported video format "${file.name}". Please upload an MP4 or WebM file.`
      );
      return;
    }

    const nextUrl = URL.createObjectURL(file);
    try {
      const { metadata: meta, frames } = await extractVideoFrames(
        nextUrl,
        file.name,
        widthOverride ?? params.resolutionWidth,
        fpsOverride ?? params.extractFps,
        (pct) => setExtractProgress(pct)
      );

      setVideoUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return nextUrl;
      });
      setUploadedMetadata(meta);
      setUploadedFrames(frames);
      setSelectedFrameIdx(0);
      setReconTimeSec(0);
      setInputSource('video');

      // Attempt audio track extraction from the same MP4/WebM container
      try {
        const decodedAudio = await decodeMediaAudioFile(file);
        setUploadedAudioTrack(decodedAudio);
        setAudioStatusNote(
          `Extracted audio track (${decodedAudio.sampleRate} Hz, ${decodedAudio.channels} ch) for A/V channel transmission.`
        );
      } catch {
        setUploadedAudioTrack(null);
        setAudioStatusNote(
          'No decodable audio track found in video container; transmitting video frames only.'
        );
      }
    } catch (err) {
      URL.revokeObjectURL(nextUrl);
      setVideoError(err instanceof Error ? err.message : 'Failed to extract video frames.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleGenerateSample = async () => {
    setVideoError(null);
    setIsLoading(true);
    try {
      const sampleFile = await generateSampleWebmFile(2.5);
      await loadVideoFile(sampleFile);
    } catch (err) {
      setVideoError(
        err instanceof Error ? err.message : 'Failed to generate built-in sample WebM video.'
      );
      setIsLoading(false);
    }
  };

  const handleUploadAudio = async (file: File) => {
    setAudioError(null);
    try {
      const decoded = await decodeMultiChannelAudioFile(file);
      if (decoded.mono.length < 100) {
        throw new Error('Decoded audio file is too short.');
      }
      setAudioData(decoded);
      setAudioStartSec(0);
      setAudioIntervalSec(Math.min(8, decoded.durationSec));
      if (decoded.channels < 2 && audioChannel === 'right') {
        setAudioChannel('mono');
      }
      setSelectedFrameIdx(0);
      setReconTimeSec(0);
      setInputSource('audio');
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'Failed to decode audio file.');
    }
  };

  const handleLoadSampleAudio = () => {
    setAudioError(null);
    setAudioData(generateSyntheticStereoTestAudio(44100, 1.5));
    setAudioStartSec(0);
    setAudioIntervalSec(1.5);
  };

  // Resolve active frames, metadata, and audio track from inputSource ('video' | 'math' | 'audio')
  const { activeMetadata, activeFrames, activeAudioMono, activeAudioRate } = useMemo(() => {
    const targetW = Math.max(48, params.resolutionWidth);
    const targetH = Math.max(36, Math.round((targetW * 0.75) / 2) * 2);

    if (inputSource === 'math') {
      const frames = generateCtVideoFrames(ctVideoConfig, targetW, targetH, 10, params.colorMode);
      const ctAudio = generateCtAudioBuffer(ctVideoConfig, 16000, 1.8);
      return {
        activeMetadata: {
          fileName: `CT Signal Frames (${ctVideoConfig.signalType})`,
          durationSec: frames[frames.length - 1]?.timestampSec ?? 1.8,
          nativeWidth: targetW,
          nativeHeight: targetH,
          estimatedFps: 5,
          extractWidth: targetW,
          extractHeight: targetH,
        } satisfies VideoMetadataInfo,
        activeFrames: frames,
        activeAudioMono: ctAudio.samples,
        activeAudioRate: ctAudio.sampleRate,
      };
    }

    if (inputSource === 'audio') {
      const frames = generateAudioRasterFrames(
        audioData,
        audioChannel,
        targetW,
        targetH,
        12,
        params.colorMode
      );
      const chArr = getAudioChannelArray(audioData, audioChannel);
      const fs = audioData.sampleRate;
      const i0 = Math.max(0, Math.floor(audioStartSec * fs));
      const i1 = Math.min(chArr.length, Math.max(i0 + 64, Math.round((audioStartSec + audioIntervalSec) * fs)));
      return {
        activeMetadata: {
          fileName: `${audioData.fileName} [${audioChannel.toUpperCase()} Raster]`,
          durationSec: Math.max(0.2, (i1 - i0) / fs),
          nativeWidth: targetW,
          nativeHeight: targetH,
          estimatedFps: Math.round(12 / Math.max(0.2, audioData.durationSec)),
          extractWidth: targetW,
          extractHeight: targetH,
        } satisfies VideoMetadataInfo,
        activeFrames: frames,
        activeAudioMono: chArr.slice(i0, i1),
        activeAudioRate: fs,
      };
    }

    return {
      activeMetadata: uploadedMetadata,
      activeFrames: uploadedFrames,
      activeAudioMono: uploadedAudioTrack?.monoSamples ?? null,
      activeAudioRate: uploadedAudioTrack?.sampleRate ?? 16000,
    };
  }, [
    inputSource,
    params.resolutionWidth,
    params.colorMode,
    ctVideoConfig,
    audioData,
    audioChannel,
    audioStartSec,
    audioIntervalSec,
    uploadedMetadata,
    uploadedFrames,
    uploadedAudioTrack,
  ]);

  // Transmit & reconstruct active video frames
  const videoSummary = useMemo(() => {
    if (activeFrames.length === 0) return null;
    return transmitAndReconstructVideoFrames(activeFrames, params, noiseSeed);
  }, [activeFrames, params, noiseSeed]);

  // Transmit & recover active audio track (synced with video channel SNR/attenuation)
  const audioTxResult = useMemo<AudioTxResult | null>(() => {
    if (!activeAudioMono || activeAudioMono.length < 64) return null;
    const modMap =
      params.modulation === 'FM-Scanline'
        ? 'FM'
        : params.modulation === 'DSB-SC-Scanline'
          ? 'DSB-SC'
          : params.modulation === 'SSB-Scanline'
            ? 'SSB-USB'
            : 'AM';
    return processAudioTransmission(
      activeAudioMono,
      activeAudioRate,
      {
        modulation: modMap,
        amDemodulator: 'coherent',
        basebandBandwidthHz: 4500,
        carrierFrequencyHz: 24000,
        carrierAmplitude: 1.0,
        modulationIndex: 0.8,
        fmDeviationHz: 8000,
        channelGain: params.channelGain,
        channelSnrDb: params.channelSnrDb,
        agcEnabled: params.agcEnabled,
        loPhaseErrorDeg: params.loPhaseErrorDeg ?? 0,
      },
      30,
      noiseSeed + 400
    );
  }, [
    activeAudioMono,
    activeAudioRate,
    params.modulation,
    params.channelGain,
    params.channelSnrDb,
    params.agcEnabled,
    params.loPhaseErrorDeg,
    noiseSeed,
  ]);

  const activeFrame =
    videoSummary && videoSummary.frames.length > 0
      ? videoSummary.frames[Math.min(selectedFrameIdx, videoSummary.frames.length - 1)]
      : null;

  // Render active reconstructed frame into main playback canvas whenever paused/scrubbed
  useEffect(() => {
    if (!videoSummary || videoSummary.frames.length === 0 || !reconCanvasRef.current) return;
    if (isReconPlaying) return;
    const f =
      videoSummary.frames[Math.min(selectedFrameIdx, videoSummary.frames.length - 1)];
    const canvas = reconCanvasRef.current;
    canvas.width = f.width;
    canvas.height = f.height;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      ctx.putImageData(
        new ImageData(new Uint8ClampedArray(f.reconstructedRgba), f.width, f.height),
        0,
        0
      );
    }
  }, [videoSummary, selectedFrameIdx, isReconPlaying]);

  const toggleOriginalPlay = async () => {
    const vid = origVideoRef.current;
    if (!vid) return;
    if (vid.paused) {
      await vid.play();
      setIsOrigPlaying(true);
    } else {
      vid.pause();
      setIsOrigPlaying(false);
    }
  };

  const startReconPlayback = async () => {
    if (!videoSummary || videoSummary.frames.length === 0) return;
    if (isReconPlaying) {
      stopReconPlayback();
      return;
    }

    const totalDur = Math.max(0.5, activeMetadata.durationSec);
    const startOffset = reconTimeSec >= totalDur - 0.05 ? 0 : reconTimeSec;
    const startWallPerf = performance.now();

    let audioStartCtxTime = 0;
    let usingAudioClock = false;

    if (audioTxResult && audioTxResult.recoveredBaseband.length > 0) {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!audioCtxRef.current || audioCtxRef.current.state === 'closed') {
        audioCtxRef.current = new AudioCtx();
      }
      const ctx = audioCtxRef.current;
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }

      const buf = ctx.createBuffer(
        1,
        audioTxResult.recoveredBaseband.length,
        audioTxResult.basebandRate
      );
      buf.copyToChannel(new Float32Array(audioTxResult.recoveredBaseband), 0);

      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);
      audioStartCtxTime = ctx.currentTime;
      src.start(0, Math.min(startOffset, Math.max(0, buf.duration - 0.01)));
      audioSrcRef.current = src;
      usingAudioClock = true;
    }

    setIsReconPlaying(true);

    const tick = () => {
      let elapsed = (performance.now() - startWallPerf) / 1000;
      if (usingAudioClock && audioCtxRef.current) {
        elapsed = audioCtxRef.current.currentTime - audioStartCtxTime;
      }
      const curTime = startOffset + elapsed;

      if (curTime >= totalDur) {
        setReconTimeSec(0);
        setSelectedFrameIdx(0);
        stopReconPlayback();
        return;
      }

      setReconTimeSec(curTime);

      const frames = videoSummary.frames;
      let idx = 0;
      for (let i = 0; i < frames.length; i++) {
        if (frames[i].timestampSec <= curTime) idx = i;
        else break;
      }
      setSelectedFrameIdx(idx);

      const f = frames[idx];
      const canvas = reconCanvasRef.current;
      if (canvas && f) {
        if (canvas.width !== f.width || canvas.height !== f.height) {
          canvas.width = f.width;
          canvas.height = f.height;
        }
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.putImageData(
            new ImageData(new Uint8ClampedArray(f.reconstructedRgba), f.width, f.height),
            0,
            0
          );
        }
      }

      reconRafRef.current = requestAnimationFrame(tick);
    };

    reconRafRef.current = requestAnimationFrame(tick);
  };

  // Plotly Scanline Waveform Comparison
  const scanlineTraces = useMemo<Data[]>(() => {
    if (!activeFrame) return [];
    const xIdx = activeFrame.sampleLineOrig.map((_, i) => i);
    return [
      {
        x: xIdx,
        y: activeFrame.sampleLineRecon,
        type: 'scatter',
        mode: 'lines',
        name: `Reconstructed Scanline (${params.modulation})`,
        line: { color: '#059669', width: 2 },
      },
      {
        x: xIdx,
        y: activeFrame.sampleLineOrig,
        type: 'scatter',
        mode: 'lines',
        name: 'Original Scanline',
        line: { color: '#0f172a', width: 1.8, dash: 'dash' },
      },
    ];
  }, [activeFrame, params.modulation]);

  const scanlineLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: activeFrame
          ? `Center Horizontal Scanline Signal — Frame #${activeFrame.index + 1} (t = ${activeFrame.timestampSec.toFixed(
              2
            )} s)`
          : 'Center Horizontal Scanline Signal',
      },
      xaxis: { title: { text: 'Horizontal Pixel Position (px)' } },
      yaxis: { title: { text: 'Normalized Luminance [0..1]' }, range: [-0.05, 1.05] },
    }),
    [activeFrame]
  );

  // RF Scanline Modulated & Received Waveform
  const rfScanlineTraces = useMemo<Data[]>(() => {
    if (!activeFrame || activeFrame.sampleLineModRf.length === 0) return [];
    const os = Math.max(1, Math.round(activeFrame.sampleLineModRf.length / Math.max(1, activeFrame.width)));
    const xPx = activeFrame.sampleLineModRf.map((_, i) => i / os);
    return [
      {
        x: xPx,
        y: activeFrame.sampleLineRxRf,
        type: 'scatter',
        mode: 'lines',
        name: `Noisy Rx r(u) (SNR=${activeFrame.channelSnrDb.toFixed(1)} dB)`,
        line: { color: '#d97706', width: 1.2 },
      },
      {
        x: xPx,
        y: activeFrame.sampleLineModRf,
        type: 'scatter',
        mode: 'lines',
        name: `Modulated TX ${params.modulation}`,
        line: { color: '#2563eb', width: 1.5 },
      },
    ];
  }, [activeFrame, params.modulation]);

  const rfScanlineLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `Modulated & Noisy RF Scanline Carrier (${params.modulation}, fc_norm = 0.25 cyc/sample)`,
      },
      xaxis: { title: { text: 'Horizontal Pixel Position (px)' } },
      yaxis: { title: { text: 'Normalized RF Voltage' } },
    }),
    [params.modulation]
  );

  // Frame-by-frame PSNR plot
  const frameMetricsTraces = useMemo<Data[]>(() => {
    if (!videoSummary) return [];
    const ts = videoSummary.frames.map((f) => f.timestampSec);
    return [
      {
        x: ts,
        y: videoSummary.frames.map((f) => f.psnrDb),
        type: 'scatter',
        mode: 'lines+markers',
        name: 'Frame PSNR (dB)',
        line: { color: '#2563eb', width: 2 },
        marker: { size: 5 },
      },
    ];
  }, [videoSummary]);

  const frameMetricsLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Reconstructed Video Quality Across Time (PSNR)' },
      xaxis: { title: { text: 'Frame Timestamp t (s)' } },
      yaxis: { title: { text: 'PSNR (dB)' } },
    }),
    []
  );

  // Transform inputs on normalized pixel axis u in [0, 1]
  const scanNormAxis = useMemo(() => {
    if (!activeFrame) return [0, 1];
    const N = activeFrame.sampleLineOrig.length;
    return activeFrame.sampleLineOrig.map((_, i) => i / Math.max(1, N - 1));
  }, [activeFrame]);

  const showLoPhaseSlider =
    params.modulation === 'AM-Scanline' ||
    params.modulation === 'DSB-SC-Scanline' ||
    params.modulation === 'SSB-Scanline';

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-5 py-4 shadow-[var(--card-shadow)]">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-slate-100">
            Video Input, Transmission &amp; Reconstruction Lab
          </h1>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            Transmit MP4/WebM video frames, 11 continuous-time pattern frames, or audio-raster
            frames over AM / DSB-SC / SSB / FM scanline carriers with AWGN channel impairments,
            Fourier &amp; Hilbert transforms, and synced A/V playback.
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
              setParams(DEFAULT_VIDEO_PARAMS);
              setCtVideoConfig(DEFAULT_CT_VIDEO_CONFIG);
              setSelectedFrameIdx(0);
              stopReconPlayback();
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B] whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Parameters
          </button>
        </div>
      </div>

      {/* Explicit Educational Scope Banner */}
      <div className="rounded-md border border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 px-4 py-3 text-xs leading-relaxed text-amber-950 dark:text-amber-100">
        <span className="font-semibold">Simplified Educational Transmission Model: </span>
        Frames are extracted at an educational transmission resolution ({params.resolutionWidth}px wide)
        and serialized into normalized 1D horizontal scanline signals modulated via AM, DSB-SC,
        Hilbert SSB, or FM across an AWGN channel. This demonstrates bandwidth blurring, analog
        snow noise, LO phase distortion, attenuation, and A/V synchronization.
      </div>

      {/* Upload & Metadata Bar (Video mode quick actions + active metadata) */}
      <section className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer transition-colors whitespace-nowrap">
              <Upload className="h-3.5 w-3.5" />
              {isLoading ? `Extracting Frames (${extractProgress}%)…` : 'Upload MP4 / WebM (≤ 30 s)'}
              <input
                type="file"
                accept="video/mp4,video/webm"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void loadVideoFile(f);
                }}
              />
            </label>

            <button
              type="button"
              disabled={isLoading}
              onClick={() => void handleGenerateSample()}
              className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B] disabled:opacity-50 whitespace-nowrap"
            >
              <Film className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
              Generate Sample WebM Video (2.5 s)
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-slate-600 dark:text-slate-400 tabular-nums">
            <span className="font-sans font-semibold text-slate-900 dark:text-slate-100">
              {activeMetadata.fileName}
            </span>
            <span aria-hidden="true">·</span>
            <span>{activeMetadata.durationSec.toFixed(2)} s</span>
            <span aria-hidden="true">·</span>
            <span>
              {activeMetadata.extractWidth}×{activeMetadata.extractHeight} px
            </span>
            <span aria-hidden="true">·</span>
            <span>{activeFrames.length} frames</span>
          </div>
        </div>

        <div className="text-xs text-slate-600 dark:text-slate-400">{audioStatusNote}</div>

        {videoError && (
          <div className="rounded-md border border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 px-4 py-2.5 text-xs text-rose-800 dark:text-rose-300">
            ✖ {videoError}
          </div>
        )}
      </section>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controls Column */}
        <aside className="space-y-5 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 lg:col-span-4 shadow-[var(--card-shadow)]">
          <div className="space-y-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Frame Input Source (CT / Audio / Video)
            </span>
            <InputSourceSelector value={inputSource} onChange={setInputSource} compact />
          </div>

          {inputSource === 'math' && (
            <CtSignalControls
              config={ctVideoConfig}
              onChange={setCtVideoConfig}
              freqRange={{ min: 40, max: 600, step: 10 }}
              amplitudeRange={{ min: 0.2, max: 2.0, step: 0.1 }}
              allowDcOffset={false}
              label="Continuous-Time Pattern Frames (11 Waveforms)"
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

          <div className="space-y-2 border-t border-slate-100 dark:border-slate-700/50 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Scanline Modulation &amp; Color Mode
            </span>
            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
              {(
                [
                  { id: 'AM-Scanline', label: 'AM Scanline' },
                  { id: 'DSB-SC-Scanline', label: 'DSB-SC Scanline' },
                  { id: 'SSB-Scanline', label: 'SSB Scanline' },
                  { id: 'FM-Scanline', label: 'FM Scanline' },
                ] as { id: VideoModulationMode; label: string }[]
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, modulation: m.id }))}
                  className={`rounded px-2 py-1.5 text-xs font-medium whitespace-nowrap ${
                    params.modulation === m.id
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
              {(['grayscale', 'rgb'] as VideoColorMode[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, colorMode: c }))}
                  className={`rounded px-2 py-1 text-xs font-medium ${
                    params.colorMode === c
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {c === 'grayscale' ? 'Luminance (Y)' : 'RGB Channels'}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-4 border-t border-slate-100 dark:border-slate-700/50 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Channel &amp; Bandwidth Impairments
            </span>
            <ControlSlider
              label="Channel SNR"
              value={params.channelSnrDb}
              min={-2}
              max={40}
              step={1}
              unit="dB"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, channelSnrDb: v }))}
            />
            <ControlSlider
              label="Channel Gain (g)"
              value={params.channelGain}
              min={0.15}
              max={1.5}
              step={0.05}
              unit="—"
              decimals={2}
              onChange={(v) => setParams((p) => ({ ...p, channelGain: v }))}
            />
            <ControlSlider
              label="Scanline Bandwidth Fraction"
              value={params.bandwidthFraction * 100}
              min={15}
              max={100}
              step={5}
              unit="%"
              decimals={0}
              helperText="Lower blurs horizontal edges"
              onChange={(v) => setParams((p) => ({ ...p, bandwidthFraction: v / 100 }))}
            />

            {params.modulation === 'FM-Scanline' && (
              <ControlSlider
                label="FM Scanline Deviation Index"
                value={params.fmDeviationIndex}
                min={0.5}
                max={3.5}
                step={0.1}
                unit="—"
                decimals={1}
                onChange={(v) => setParams((p) => ({ ...p, fmDeviationIndex: v }))}
              />
            )}

            {showLoPhaseSlider && (
              <ControlSlider
                label="Receiver LO Phase Error (Δφ)"
                value={params.loPhaseErrorDeg ?? 0}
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
              <span>Receiver AGC (compensate attenuation g)</span>
            </label>
          </div>

          <div className="space-y-4 border-t border-slate-100 dark:border-slate-700/50 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Extraction Sampling Settings
            </span>
            <ControlSlider
              label="Scanline Width (px)"
              value={params.resolutionWidth}
              min={48}
              max={144}
              step={16}
              unit="px"
              decimals={0}
              helperText="Applies live on CT/Audio frames; next upload on video"
              onChange={(v) => setParams((p) => ({ ...p, resolutionWidth: v }))}
            />
            <ControlSlider
              label="Extraction Rate"
              value={params.extractFps}
              min={2}
              max={12}
              step={1}
              unit="fps"
              decimals={0}
              helperText="Max 60 frames total"
              onChange={(v) => setParams((p) => ({ ...p, extractFps: v }))}
            />
          </div>
        </aside>

        {/* Right Video Players, Frame Inspector & Plots */}
        <div className="space-y-5 lg:col-span-8">
          {/* Dual Video Playback: Original vs Reconstructed */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  {inputSource === 'video' && videoUrl
                    ? 'Original HTML5 Video Input'
                    : 'Original Active Frame Preview'}
                </h2>
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                  {activeMetadata.extractWidth}×{activeMetadata.extractHeight}
                </span>
              </div>

              <div className="aspect-4/3 w-full overflow-hidden rounded border border-slate-200 dark:border-slate-700/60 bg-slate-950 flex items-center justify-center">
                {inputSource === 'video' && videoUrl ? (
                  <video
                    ref={origVideoRef}
                    src={videoUrl}
                    playsInline
                    onEnded={() => setIsOrigPlaying(false)}
                    onPause={() => setIsOrigPlaying(false)}
                    onPlay={() => setIsOrigPlaying(true)}
                    className="h-full w-full object-contain"
                  />
                ) : activeFrame ? (
                  <div className="w-full h-full p-1">
                    <FrameCanvas
                      rgba={activeFrame.originalRgba}
                      width={activeFrame.width}
                      height={activeFrame.height}
                      label=""
                    />
                  </div>
                ) : (
                  <span className="text-xs text-slate-400 dark:text-slate-400">No video loaded</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={inputSource !== 'video' || !videoUrl}
                  onClick={() => void toggleOriginalPlay()}
                  className="flex items-center gap-1.5 rounded bg-slate-900 dark:bg-sky-600 dark:shadow-[0_0_12px_rgba(56,189,248,0.3)] px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 dark:hover:bg-sky-500 disabled:opacity-40 whitespace-nowrap"
                >
                  {isOrigPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {isOrigPlaying ? 'Pause' : 'Play Original'}
                </button>
                <button
                  type="button"
                  disabled={inputSource !== 'video' || !videoUrl}
                  onClick={() => {
                    if (origVideoRef.current) {
                      origVideoRef.current.pause();
                      origVideoRef.current.currentTime = 0;
                      setIsOrigPlaying(false);
                    }
                  }}
                  aria-label="Stop original video"
                  className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B] disabled:opacity-40"
                >
                  <Square className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                  Reconstructed Video + Synced Audio
                </h2>
                <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300 tabular-nums">
                  {reconTimeSec.toFixed(2)} / {activeMetadata.durationSec.toFixed(2)} s
                </span>
              </div>

              <div className="aspect-4/3 w-full overflow-hidden rounded border border-slate-200 dark:border-slate-700/60 bg-slate-950 flex items-center justify-center">
                {videoSummary ? (
                  <canvas
                    ref={reconCanvasRef}
                    className="h-full w-full object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                ) : (
                  <span className="text-xs text-slate-400 dark:text-slate-400">Awaiting extracted frames</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!videoSummary}
                  onClick={() => void startReconPlayback()}
                  className="flex items-center gap-1.5 rounded bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-40 whitespace-nowrap"
                >
                  {isReconPlaying ? (
                    <Pause className="h-3.5 w-3.5" />
                  ) : (
                    <Play className="h-3.5 w-3.5" />
                  )}
                  {isReconPlaying ? 'Pause' : 'Play Reconstructed'}
                </button>
                <button
                  type="button"
                  disabled={!videoSummary}
                  onClick={() => {
                    stopReconPlayback();
                    setReconTimeSec(0);
                    setSelectedFrameIdx(0);
                  }}
                  aria-label="Stop reconstructed video"
                  className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B] disabled:opacity-40"
                >
                  <Square className="h-3.5 w-3.5" />
                </button>
                <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                  {audioTxResult ? 'Audio + Video Synced' : 'Video Frames Only'}
                </span>
              </div>
            </div>
          </div>

          {/* Frame-by-Frame Comparison & Error Map */}
          {activeFrame && videoSummary && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 space-y-4 shadow-[var(--card-shadow)]">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Frame Comparison &amp; Reconstruction Error
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    Frame #{activeFrame.index + 1} / {videoSummary.frames.length} · t ={' '}
                    {activeFrame.timestampSec.toFixed(2)} s · PSNR = {activeFrame.psnrDb.toFixed(2)}{' '}
                    dB · MSE = {activeFrame.mse.toFixed(1)}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-600 dark:text-slate-400">Select Frame</span>
                  <input
                    type="range"
                    min={0}
                    max={videoSummary.frames.length - 1}
                    step={1}
                    value={selectedFrameIdx}
                    onChange={(e) => {
                      const idx = parseInt(e.target.value, 10);
                      setSelectedFrameIdx(idx);
                      setReconTimeSec(videoSummary.frames[idx]?.timestampSec ?? 0);
                    }}
                    className="w-36 accent-blue-600"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <FrameCanvas
                  rgba={activeFrame.originalRgba}
                  width={activeFrame.width}
                  height={activeFrame.height}
                  label="Extracted Original Frame"
                />
                <FrameCanvas
                  rgba={activeFrame.reconstructedRgba}
                  width={activeFrame.width}
                  height={activeFrame.height}
                  label={`Reconstructed (${params.modulation})`}
                />
                <FrameCanvas
                  rgba={activeFrame.errorRgba}
                  width={activeFrame.width}
                  height={activeFrame.height}
                  label="Error Map (3× |Recon − Orig|)"
                />
              </div>

              {/* Metrics Strip */}
              <div className="grid grid-cols-2 gap-4 border-t border-slate-100 dark:border-slate-700/50 pt-4 sm:grid-cols-4">
                <div className="rounded-md bg-slate-50 dark:bg-[#162033] p-3">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Average PSNR
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {videoSummary.avgPsnrDb.toFixed(2)}{' '}
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400">dB</span>
                  </div>
                </div>
                <div className="rounded-md bg-slate-50 dark:bg-[#162033] p-3">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Average Pixel MSE
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {videoSummary.avgMse.toFixed(1)}
                  </div>
                </div>
                <div className="rounded-md bg-slate-50 dark:bg-[#162033] p-3">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Pixel Correlation
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                    {videoSummary.avgCorrelation.toFixed(4)}
                  </div>
                </div>
                <div className="rounded-md bg-slate-50 dark:bg-[#162033] p-3">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Channel SNR
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                    {videoSummary.avgChannelSnrDb.toFixed(2)}{' '}
                    <span className="text-xs font-normal text-slate-500 dark:text-slate-400">dB</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Analysis View Tabs */}
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-2 shadow-[var(--card-shadow)]">
            {(
              [
                { id: 'scanline', label: 'Scanline & PSNR' },
                { id: 'rf', label: 'RF Carrier Scanline' },
                { id: 'transforms', label: 'Transforms (FT & Hilbert)' },
                { id: 'tests', label: `Test Suite (${testReport.length})` },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActivePlotTab(tab.id)}
                className={`rounded px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                  activePlotTab === tab.id
                    ? 'bg-slate-900 dark:bg-sky-600 dark:shadow-[0_0_12px_rgba(56,189,248,0.3)] text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeFrame && activePlotTab === 'scanline' && (
            <div className="space-y-4">
              <PlotlyChart data={scanlineTraces} layout={scanlineLayout} height={290} />
              <PlotlyChart data={frameMetricsTraces} layout={frameMetricsLayout} height={260} />
            </div>
          )}

          {activeFrame && activePlotTab === 'rf' && (
            <div className="space-y-4">
              <PlotlyChart data={rfScanlineTraces} layout={rfScanlineLayout} height={310} />
              <PlotlyChart data={scanlineTraces} layout={scanlineLayout} height={260} />
            </div>
          )}

          {activeFrame && activePlotTab === 'transforms' && (
            <SignalTransformsPanel
              primaryLabel="Original Scanline v(u)"
              primaryTime={scanNormAxis}
              primarySignal={activeFrame.sampleLineOrig}
              secondaryLabel={`Reconstructed (${params.modulation})`}
              secondaryTime={scanNormAxis}
              secondarySignal={activeFrame.sampleLineRecon}
              defaultMaxFreqHz={Math.max(15, Math.round(activeFrame.width / 2))}
              freqSpanMaxHz={Math.max(20, Math.round(activeFrame.width / 2))}
              timeUnit="norm"
              freqUnitLabel="cyc/width"
            />
          )}

          {activePlotTab === 'tests' && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 shadow-[var(--card-shadow)]">
              <TestReportPanel
                title="Video Transmission Lab Automated Verification Suite"
                subtitle="Verifies AM, DSB-SC, Hilbert SSB, and FM scanline transmission across RGB/Luminance channels, CT 11-waveform pattern frames, audio-to-video raster frames, bandwidth blur, AWGN/AGC, and scanline transforms."
                rows={testReport}
                onExecute={() => setTestReport(runVideoTxTestSuite())}
                onReset={() => setTestReport(createNotTestedVideoReport())}
              />
            </div>
          )}
        </div>
      </div>

      {/* Educational Theory & Guided Experiments */}
      <LabEducationalPanel
        title="Simplified Scanline Video Transmission Model & Limitations"
        summary="In this educational model, each extracted video frame (whether from an MP4/WebM file, a 11-waveform CT pattern generator, or an audio waveform raster) is serialized row-by-row into normalized baseband luminance or RGB scanline signals v(u) ∈ [0, 1]. Limiting horizontal bandwidth smears sharp edges, while AWGN noise produces grain/snow (AM/DSB-SC/SSB) or phase-click streaks (FM)."
        equations={[
          {
            label: 'AM, DSB-SC & Hilbert SSB Scanlines',
            formula: 's_AM = [1+μ·v_ac]cos(ωc n)  |  s_DSB = v_ac cos(ωc n)  |  s_SSB = v_ac cos − v̂_ac sin',
            description: 'SSB removes the lower sideband via Hilbert transform H{v_ac}, halving RF bandwidth.',
          },
          {
            label: 'FM Scanline Carrier Model',
            formula: 's_V(t) = cos(2πfc t + 2πkf ∫(2v(τ) − 1) dτ)',
            description: 'Resistant to channel attenuation g; exhibits FM threshold clicks at low SNR.',
          },
          {
            label: 'Reconstruction Error & PSNR',
            formula: 'MSE = (1/P) Σ (Î[p] − I[p])²,   PSNR = 10 log10(255² / MSE) dB',
            description: 'Measured directly between extracted frame pixels and demodulated pixels.',
          },
        ]}
        parameterNotes={[
          { name: 'Channel SNR', unit: 'dB', role: 'Controls scanline RF noise power relative to attenuated carrier.' },
          { name: 'Bandwidth Fraction', unit: '%', role: 'Horizontal baseband LPF cutoff; lower values blur crisp vertical edges.' },
          { name: 'LO Phase Error (Δφ)', unit: 'deg', role: 'Coherent demodulator phase error; 90° causes a complete DSB-SC contrast null.' },
          { name: 'Scanline Width', unit: 'px', role: 'Number of horizontal samples per video row.' },
        ]}
        experiments={[
          {
            title: '1. Bandwidth-Limited Horizontal Blur',
            goal: 'Reduce Scanline Bandwidth Fraction to 25% at high SNR (35 dB).',
            expectedObservation:
              'Look at the Error Map and Center Scanline plot: sharp edges smear horizontally while flat bar regions remain accurate.',
            onApply: () => {
              setParams((p) => ({
                ...p,
                bandwidthFraction: 0.25,
                channelSnrDb: 35,
              }));
              setActivePlotTab('scanline');
            },
          },
          {
            title: '2. Analog Snow in Low-SNR AM',
            goal: 'Set AM Scanline mode with Channel SNR = 4 dB.',
            expectedObservation:
              'Visible grain/snow appears across every reconstructed frame and PSNR drops sharply.',
            onApply: () => {
              setParams((p) => ({
                ...p,
                modulation: 'AM-Scanline',
                channelSnrDb: 4,
                bandwidthFraction: 0.9,
                loPhaseErrorDeg: 0,
              }));
            },
          },
          {
            title: '3. SSB Scanline & Coherent LO Phase Error',
            goal: 'Switch to DSB-SC or SSB Scanline with LO Phase Error Δφ = 75°.',
            expectedObservation:
              'Coherent cosine recovery scales by cos(75°), losing image contrast and introducing Hilbert quadrature leakage in SSB.',
            onApply: () => {
              setParams((p) => ({
                ...p,
                modulation: 'SSB-Scanline',
                loPhaseErrorDeg: 75,
                channelSnrDb: 30,
                bandwidthFraction: 0.9,
              }));
              setActivePlotTab('rf');
            },
          },
        ]}
        helpSteps={[
          'Choose Video Input (upload MP4/WebM ≤ 30 s or generate WebM sample), Built-in Signal Generator (11 CT pattern frames), or Audio Input (rasterized audio frames).',
          'Select AM, DSB-SC, SSB, or FM scanline modulation, Color Mode (Luminance Y or RGB), Channel SNR, Gain, and Bandwidth Fraction.',
          'Scrub frames to inspect Error Maps, analyze scanline CTFT/Hilbert transforms, run the 10-test suite, or click "Play Reconstructed" for synced A/V playback.',
        ]}
      />
    </div>
  );
}
