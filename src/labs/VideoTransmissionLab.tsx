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
import { LabEducationalPanel } from '../components/LabEducationalPanel';
import { PlotlyChart } from '../components/PlotlyChart';
import { processAudioTransmission, type AudioTxResult } from '../dsp/audioTx';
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
      <div className="text-[11px] font-medium text-slate-600">{label}</div>
      <canvas
        ref={canvasRef}
        className="w-full aspect-4/3 rounded border border-slate-200 bg-slate-900 object-contain"
        style={{ imageRendering: 'pixelated' }}
      />
    </div>
  );
}

export function VideoTransmissionLab() {
  const [params, setParams] = useState<VideoTxParams>(DEFAULT_VIDEO_PARAMS);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [metadata, setMetadata] = useState<VideoMetadataInfo | null>(null);
  const [extractedFrames, setExtractedFrames] = useState<ExtractedFrame[]>([]);
  const [audioTrack, setAudioTrack] = useState<DecodedAudioInfo | null>(null);
  const [audioStatusNote, setAudioStatusNote] = useState<string>(
    'Upload an MP4/WebM video (≤ 30 s) or generate a sample test video to begin.'
  );
  const [videoError, setVideoError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [extractProgress, setExtractProgress] = useState(0);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);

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
      setMetadata(meta);
      setExtractedFrames(frames);
      setSelectedFrameIdx(0);
      setReconTimeSec(0);

      // Attempt audio track extraction from the same MP4/WebM container
      try {
        const decodedAudio = await decodeMediaAudioFile(file);
        setAudioTrack(decodedAudio);
        setAudioStatusNote(
          `Extracted audio track (${decodedAudio.sampleRate} Hz, ${decodedAudio.channels} ch) for A/V channel transmission.`
        );
      } catch {
        setAudioTrack(null);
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

  // Transmit & reconstruct extracted video frames
  const videoSummary = useMemo(() => {
    if (extractedFrames.length === 0) return null;
    return transmitAndReconstructVideoFrames(extractedFrames, params, 500);
  }, [extractedFrames, params]);

  // Transmit & recover extracted audio track (synced with video channel SNR/attenuation)
  const audioTxResult = useMemo<AudioTxResult | null>(() => {
    if (!audioTrack) return null;
    return processAudioTransmission(
      audioTrack.monoSamples,
      audioTrack.sampleRate,
      {
        modulation: params.modulation === 'FM-Scanline' ? 'FM' : 'AM',
        amDemodulator: 'coherent',
        basebandBandwidthHz: 4500,
        carrierFrequencyHz: 24000,
        carrierAmplitude: 1.0,
        modulationIndex: 0.8,
        fmDeviationHz: 8000,
        channelGain: params.channelGain,
        channelSnrDb: params.channelSnrDb,
        agcEnabled: params.agcEnabled,
        loPhaseErrorDeg: 0,
      },
      30,
      900
    );
  }, [audioTrack, params.modulation, params.channelGain, params.channelSnrDb, params.agcEnabled]);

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
    if (!videoSummary || videoSummary.frames.length === 0 || !metadata) return;
    if (isReconPlaying) {
      stopReconPlayback();
      return;
    }

    const totalDur = metadata.durationSec;
    const startOffset = reconTimeSec >= totalDur - 0.05 ? 0 : reconTimeSec;
    const startWallPerf = performance.now();

    // Start synchronized recovered audio if available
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
      src.start(0, Math.min(startOffset, buf.duration - 0.01));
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

      // Find nearest reconstructed frame for curTime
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
        name: 'Reconstructed Scanline',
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
  }, [activeFrame]);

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

  // Frame-by-frame PSNR & MSE plot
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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Video Input, Simplified Transmission &amp; Reconstruction Lab
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            Extract frames from MP4/WebM video (≤ 30 s) via HTML5 Video + Canvas, transmit scanline
            luminance/RGB signals through an AWGN channel, and play back reconstructed video with
            synchronized recovered audio.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setParams(DEFAULT_VIDEO_PARAMS);
            setSelectedFrameIdx(0);
            stopReconPlayback();
          }}
          className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
        >
          <RotateCcw className="h-3.5 w-3.5" />
          Reset Parameters
        </button>
      </div>

      {/* Explicit Educational Scope Banner */}
      <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-xs leading-relaxed text-amber-950">
        <span className="font-semibold">Simplified Educational Transmission Model: </span>
        Frames are extracted at an educational transmission resolution ({params.resolutionWidth}px wide)
        and converted into normalized 1D horizontal scanline signals modulated via AM or FM across
        an AWGN channel. This demonstrates bandwidth blurring, snow noise, attenuation, and A/V
        synchronization, and does not represent a full analog NTSC/PAL broadcast television system
        (no VSB filtering, QAM chroma subcarrier, or blanking sync pulse recovery).
      </div>

      {/* Upload & Metadata Bar */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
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
              className="flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
            >
              <Film className="h-3.5 w-3.5 text-blue-600" />
              Generate Sample Test Video (2.5 s)
            </button>
          </div>

          {metadata ? (
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-slate-600 tabular-nums">
              <span className="font-sans font-semibold text-slate-900">{metadata.fileName}</span>
              <span aria-hidden="true">·</span>
              <span>{metadata.durationSec.toFixed(2)} s</span>
              <span aria-hidden="true">·</span>
              <span>
                {metadata.nativeWidth}×{metadata.nativeHeight} (tx: {metadata.extractWidth}×
                {metadata.extractHeight})
              </span>
              <span aria-hidden="true">·</span>
              <span>
                {extractedFrames.length} frames @ {metadata.estimatedFps ?? params.extractFps} fps
              </span>
            </div>
          ) : (
            <div className="text-xs text-slate-500">No video loaded yet</div>
          )}
        </div>

        <div className="text-xs text-slate-600">{audioStatusNote}</div>

        {videoError && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
            ✖ {videoError}
          </div>
        )}
      </section>

      {/* Main Split Workspace */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controls Column */}
        <aside className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
          <div className="space-y-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Scanline Modulation &amp; Color Mode
            </span>
            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
              {(['AM-Scanline', 'FM-Scanline'] as VideoModulationMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, modulation: m }))}
                  className={`rounded px-2 py-1.5 text-xs font-medium ${
                    params.modulation === m
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m === 'AM-Scanline' ? 'AM Scanline' : 'FM Scanline'}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
              {(['grayscale', 'rgb'] as VideoColorMode[]).map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, colorMode: c }))}
                  className={`rounded px-2 py-1 text-xs font-medium ${
                    params.colorMode === c
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {c === 'grayscale' ? 'Luminance (Y)' : 'RGB Channels'}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-4 border-t border-slate-100 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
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

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={params.agcEnabled}
                onChange={(e) => setParams((p) => ({ ...p, agcEnabled: e.target.checked }))}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Receiver AGC (compensate attenuation g)</span>
            </label>
          </div>

          <div className="space-y-4 border-t border-slate-100 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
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
              helperText="Applies on next upload/sample"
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
            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-900">Original Video Input</h2>
                {metadata && (
                  <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                    {metadata.nativeWidth}×{metadata.nativeHeight}
                  </span>
                )}
              </div>

              <div className="aspect-4/3 w-full overflow-hidden rounded border border-slate-200 bg-slate-950 flex items-center justify-center">
                {videoUrl ? (
                  <video
                    ref={origVideoRef}
                    src={videoUrl}
                    playsInline
                    onEnded={() => setIsOrigPlaying(false)}
                    onPause={() => setIsOrigPlaying(false)}
                    onPlay={() => setIsOrigPlaying(true)}
                    className="h-full w-full object-contain"
                  />
                ) : (
                  <span className="text-xs text-slate-400">No video loaded</span>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={!videoUrl}
                  onClick={() => void toggleOriginalPlay()}
                  className="flex items-center gap-1.5 rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                >
                  {isOrigPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {isOrigPlaying ? 'Pause' : 'Play Original'}
                </button>
                <button
                  type="button"
                  disabled={!videoUrl}
                  onClick={() => {
                    if (origVideoRef.current) {
                      origVideoRef.current.pause();
                      origVideoRef.current.currentTime = 0;
                      setIsOrigPlaying(false);
                    }
                  }}
                  aria-label="Stop original video"
                  className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <Square className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-900">
                  Reconstructed Video + Synced Audio
                </h2>
                {metadata && (
                  <span className="font-mono text-[11px] text-emerald-700 tabular-nums">
                    {reconTimeSec.toFixed(2)} / {metadata.durationSec.toFixed(2)} s
                  </span>
                )}
              </div>

              <div className="aspect-4/3 w-full overflow-hidden rounded border border-slate-200 bg-slate-950 flex items-center justify-center">
                {videoSummary ? (
                  <canvas
                    ref={reconCanvasRef}
                    className="h-full w-full object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                ) : (
                  <span className="text-xs text-slate-400">Awaiting extracted frames</span>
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
                  className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <Square className="h-3.5 w-3.5" />
                </button>
                <span className="text-[11px] text-slate-500 truncate">
                  {audioTxResult ? 'Audio + Video Synced' : 'Video Frames Only'}
                </span>
              </div>
            </div>
          </div>

          {/* Frame-by-Frame Comparison & Error Map */}
          {activeFrame && videoSummary && (
            <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-sm font-semibold text-slate-900">
                    Frame Comparison &amp; Reconstruction Error
                  </h2>
                  <p className="text-xs text-slate-500 font-mono tabular-nums">
                    Frame #{activeFrame.index + 1} / {videoSummary.frames.length} · t ={' '}
                    {activeFrame.timestampSec.toFixed(2)} s · PSNR = {activeFrame.psnrDb.toFixed(2)}{' '}
                    dB · MSE = {activeFrame.mse.toFixed(1)}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <span className="text-xs text-slate-600">Select Frame</span>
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
              <div className="grid grid-cols-2 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-4">
                <div className="rounded-md bg-slate-50 p-3">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500">
                    Average PSNR
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                    {videoSummary.avgPsnrDb.toFixed(2)}{' '}
                    <span className="text-xs font-normal text-slate-500">dB</span>
                  </div>
                </div>
                <div className="rounded-md bg-slate-50 p-3">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500">
                    Average Pixel MSE
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                    {videoSummary.avgMse.toFixed(1)}
                  </div>
                </div>
                <div className="rounded-md bg-slate-50 p-3">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500">
                    Pixel Correlation
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-emerald-700 tabular-nums">
                    {videoSummary.avgCorrelation.toFixed(4)}
                  </div>
                </div>
                <div className="rounded-md bg-slate-50 p-3">
                  <div className="text-[11px] uppercase tracking-wider text-slate-500">
                    Channel SNR
                  </div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                    {videoSummary.avgChannelSnrDb.toFixed(2)}{' '}
                    <span className="text-xs font-normal text-slate-500">dB</span>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Plotly Scanline & PSNR Plots */}
          {activeFrame && (
            <div className="space-y-4">
              <PlotlyChart data={scanlineTraces} layout={scanlineLayout} height={290} />
              <PlotlyChart data={frameMetricsTraces} layout={frameMetricsLayout} height={260} />
            </div>
          )}
        </div>
      </div>

      {/* Educational Theory & Guided Experiments */}
      <LabEducationalPanel
        title="Simplified Scanline Video Transmission Model & Limitations"
        summary="In this educational model, each extracted video frame is serialized row-by-row into normalized baseband luminance or RGB scanline waveforms v(t) ∈ [0, 1]. Limiting horizontal bandwidth smears sharp edges, while AWGN channel noise produces analog grain/snow (AM) or phase-click streaks (FM). When an audio track exists in the container, it is separately modulated through the AWGN audio chain and recombined in time-sync with the reconstructed frames."
        equations={[
          {
            label: 'AM Scanline Carrier Model',
            formula: 's_V(t) = [1 + μ·(2v(t) − 1)] cos(2πfc t),   μ = 0.85',
            description: 'Channel attenuation without AGC reduces luminance contrast; AWGN adds snow.',
          },
          {
            label: 'FM Scanline Carrier Model',
            formula: 's_V(t) = cos(2πfc t + 2πkf ∫(2v(τ) − 1) dτ)',
            description: 'Resistant to channel attenuation g; suffers threshold noise streaks at very low SNR.',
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
          { name: 'Scanline Width', unit: 'px', role: 'Number of horizontal samples per video row.' },
          { name: 'Extraction Rate', unit: 'fps', role: 'Frame sampling rate across the ≤ 30 s video clip.' },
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
              }));
            },
          },
          {
            title: '3. Attenuation Without AGC',
            goal: 'Lower Channel Gain g to 0.35 and disable Receiver AGC.',
            expectedObservation:
              'In AM mode without AGC, the demodulated scanline amplitude collapses, darkening the reconstructed image.',
            onApply: () => {
              setParams((p) => ({
                ...p,
                modulation: 'AM-Scanline',
                channelGain: 0.35,
                agcEnabled: false,
                channelSnrDb: 25,
              }));
            },
          },
        ]}
        helpSteps={[
          'Upload an MP4 or WebM video under 30 seconds, or click "Generate Sample Test Video (2.5 s)" to create a test pattern with audio.',
          'Adjust Modulation (AM vs FM), Color Mode (Grayscale vs RGB), Channel SNR, Gain, and Bandwidth Fraction.',
          'Scrub individual frames to inspect Original vs. Reconstructed vs. Error Map, or click "Play Reconstructed" for A/V synchronized playback.',
        ]}
      />
    </div>
  );
}
