import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Download,
  Eye,
  Film,
  Maximize2,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import type { Data } from 'plotly.js';
import { PlotlyChart } from '../PlotlyChart';
import {
  buildFrameErrorHeatmapRgba,
  type FullColorVideoMetadata,
  type FullColorVideoTransmissionResult,
  type VideoProcessingProgress,
} from '../../dsp/compareVideo';
import type { VideoFrameComparisonBundle } from '../../dsp/compareMedia';
import type { ExtractedVideoFrameData } from '../../dsp/mediaInputs';
import {
  SCHEME_META,
  type ComparisonChannelConfig,
  type ModulationSchemeId,
  type TechniqueComparisonResult,
} from '../../dsp/modulationComparison';
import { VideoFrameComparisonPanel } from './MediaCompareViews';

const ALL_SCHEMES: ModulationSchemeId[] = ['am', 'dsb', 'ssb', 'fm', 'pm'];

function formatTimecode(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00.00';
  const m = Math.floor(sec / 60);
  const rem = sec - m * 60;
  const whole = Math.floor(rem);
  const cs = Math.floor((rem - whole) * 100);
  return `${m}:${String(whole).padStart(2, '0')}.${String(cs).padStart(2, '0')}`;
}

function findFrameIndexByTimestamp(
  frames: { timestampSec: number }[],
  targetSec: number
): number {
  const n = frames.length;
  if (n <= 1) return 0;
  if (targetSec <= frames[0].timestampSec) return 0;
  if (targetSec >= frames[n - 1].timestampSec) return n - 1;

  let lo = 0;
  let hi = n - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (frames[mid].timestampSec <= targetSec) lo = mid;
    else hi = mid;
  }
  return Math.abs(targetSec - frames[lo].timestampSec) <=
    Math.abs(frames[hi].timestampSec - targetSec)
    ? lo
    : hi;
}

function paintRgbaToCanvas(
  canvas: HTMLCanvasElement | null,
  width: number,
  height: number,
  rgba: Uint8ClampedArray
) {
  if (!canvas || width <= 0 || height <= 0) return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const imgData = new ImageData(
    new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, rgba.byteLength) as Uint8ClampedArray<ArrayBuffer>,
    width,
    height
  );
  ctx.putImageData(imgData, 0, 0);
}

interface FullColorVideoLabPanelProps {
  metadata: FullColorVideoMetadata;
  framesInSegment: ExtractedVideoFrameData[];
  videoObjectUrl: string | null;
  segmentStartSec: number;
  segmentDurationSec: number;
  totalDurationSec: number;
  transmissionResult: FullColorVideoTransmissionResult | null;
  processingProgress: VideoProcessingProgress | null;
  processingError: string | null;
  channel: ComparisonChannelConfig;
  selectedSchemes: ModulationSchemeId[];
  inspectedFrameIdx: number;
  onInspectedFrameIdxChange: (idx: number) => void;
  // Props for optional 1D scanline educational feature
  scanRow: number;
  legacyScanlineBundle: VideoFrameComparisonBundle | null;
  legacyResults: TechniqueComparisonResult[];
}

export function FullColorVideoLabPanel({
  metadata,
  framesInSegment,
  videoObjectUrl,
  segmentStartSec,
  segmentDurationSec,
  totalDurationSec,
  transmissionResult,
  processingProgress,
  processingError,
  channel,
  selectedSchemes,
  inspectedFrameIdx,
  onInspectedFrameIdxChange,
  scanRow,
  legacyScanlineBundle,
  legacyResults,
}: FullColorVideoLabPanelProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [loopEnabled, setLoopEnabled] = useState<boolean>(true);
  const [isOrigMuted, setIsOrigMuted] = useState<boolean>(true);
  const [showErrorHeatmap, setShowErrorHeatmap] = useState<boolean>(false);
  const [crispPixels, setCrispPixels] = useState<boolean>(false);
  const [metricChartMode, setMetricChartMode] = useState<'psnr' | 'ssim'>('psnr');
  const [showScanlineEdu, setShowScanlineEdu] = useState<boolean>(false);
  const [inspectorModalScheme, setInspectorModalScheme] = useState<ModulationSchemeId | null>(null);
  const [exportingScheme, setExportingScheme] = useState<ModulationSchemeId | null>(null);

  const [displayTimeSec, setDisplayTimeSec] = useState<number>(segmentStartSec);
  const [activeFrameIdx, setActiveFrameIdx] = useState<number>(0);

  const origVideoRef = useRef<HTMLVideoElement | null>(null);
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const schemeCanvasRefs = useRef<Record<ModulationSchemeId, HTMLCanvasElement | null>>({
    am: null,
    dsb: null,
    ssb: null,
    fm: null,
    pm: null,
  });
  const inspectorOrigCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const inspectorReconCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const inspectorErrCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const isPlayingRef = useRef(false);
  const activeFrameIdxRef = useRef(0);
  useEffect(() => {
    activeFrameIdxRef.current = activeFrameIdx;
  }, [activeFrameIdx]);
  const speedRef = useRef(playbackSpeed);
  const loopRef = useRef(loopEnabled);
  const clockSecRef = useRef(segmentStartSec);
  const lastRenderedIdxRef = useRef(-1);
  const showHeatmapRef = useRef(showErrorHeatmap);

  useEffect(() => {
    speedRef.current = playbackSpeed;
    if (origVideoRef.current) {
      origVideoRef.current.playbackRate = playbackSpeed;
    }
  }, [playbackSpeed]);

  useEffect(() => {
    loopRef.current = loopEnabled;
  }, [loopEnabled]);

  useEffect(() => {
    showHeatmapRef.current = showErrorHeatmap;
  }, [showErrorHeatmap]);

  const segmentEndSec = Math.min(totalDurationSec, segmentStartSec + segmentDurationSec);
  const effectiveSpanSec = Math.max(0.05, segmentEndSec - segmentStartSec);
  const safeFrameIdx = Math.max(0, Math.min(framesInSegment.length - 1, activeFrameIdx));

  const paintAllCanvasesForFrame = useCallback(
    (idx: number) => {
      if (framesInSegment.length === 0) return;
      const clampedIdx = Math.max(0, Math.min(framesInSegment.length - 1, idx));
      const origFrame = framesInSegment[clampedIdx];
      if (!origFrame) return;

      if (!videoObjectUrl) {
        paintRgbaToCanvas(origCanvasRef.current, origFrame.width, origFrame.height, origFrame.rgba);
      }

      if (transmissionResult) {
        for (const schemeId of ALL_SCHEMES) {
          const schemeRes = transmissionResult.schemes[schemeId];
          const reconFrame = schemeRes?.frames[clampedIdx];
          if (!reconFrame) continue;
          const pixelsToDraw = showHeatmapRef.current
            ? buildFrameErrorHeatmapRgba(origFrame.rgba, reconFrame.rgba, 3)
            : reconFrame.rgba;
          paintRgbaToCanvas(
            schemeCanvasRefs.current[schemeId],
            transmissionResult.width,
            transmissionResult.height,
            pixelsToDraw
          );
        }
      }
    },
    [framesInSegment, videoObjectUrl, transmissionResult]
  );

  const paintFnRef = useRef(paintAllCanvasesForFrame);
  useEffect(() => {
    paintFnRef.current = paintAllCanvasesForFrame;
  }, [paintAllCanvasesForFrame]);

  // Repaint canvases whenever transmission result, segment frames, heatmap mode, or paused frame changes
  useEffect(() => {
    paintAllCanvasesForFrame(safeFrameIdx);
  }, [paintAllCanvasesForFrame, safeFrameIdx, showErrorHeatmap, transmissionResult]);

  // Reset transport only when video source or segment bounds change (never when SNR/modulation params re-run)
  useEffect(() => {
    isPlayingRef.current = false;
    setIsPlaying(false);
    clockSecRef.current = segmentStartSec;
    setDisplayTimeSec(segmentStartSec);
    setActiveFrameIdx(0);
    lastRenderedIdxRef.current = -1;
    if (origVideoRef.current) {
      origVideoRef.current.pause();
      origVideoRef.current.currentTime = segmentStartSec;
    }
    paintFnRef.current(0);
  }, [videoObjectUrl, segmentStartSec, segmentDurationSec, framesInSegment.length]);

  // Sync external inspectedFrameIdx changes (e.g., sidebar slider) when paused
  useEffect(() => {
    if (isPlayingRef.current || framesInSegment.length === 0) return;
    const clamped = Math.max(0, Math.min(framesInSegment.length - 1, inspectedFrameIdx));
    if (clamped === activeFrameIdxRef.current) return;
    const targetTs = framesInSegment[clamped]?.timestampSec ?? segmentStartSec;
    clockSecRef.current = targetTs;
    setDisplayTimeSec(targetTs);
    setActiveFrameIdx(clamped);
    lastRenderedIdxRef.current = clamped;
    if (origVideoRef.current && videoObjectUrl) {
      origVideoRef.current.currentTime = targetTs;
    }
    paintFnRef.current(clamped);
  }, [inspectedFrameIdx, framesInSegment, segmentStartSec, videoObjectUrl]);

  // Master synchronized RAF loop driving all 6 video players at full frame rate
  useEffect(() => {
    if (!isPlaying || framesInSegment.length === 0) return;

    let rafId = 0;
    let lastNow = performance.now();
    let lastUiSync = 0;

    const tick = (now: number) => {
      if (!isPlayingRef.current) return;
      const dtSec = Math.min(0.1, Math.max(0, (now - lastNow) / 1000));
      lastNow = now;

      let currentT = clockSecRef.current;
      const vid = origVideoRef.current;

      if (videoObjectUrl && vid) {
        currentT = vid.currentTime;
        if (currentT >= segmentEndSec - 0.015 || vid.ended) {
          if (loopRef.current) {
            vid.currentTime = segmentStartSec;
            currentT = segmentStartSec;
            if (vid.paused) void vid.play().catch(() => undefined);
          } else {
            vid.pause();
            isPlayingRef.current = false;
            setIsPlaying(false);
            const endIdx = framesInSegment.length - 1;
            setActiveFrameIdx(endIdx);
            setDisplayTimeSec(segmentEndSec);
            onInspectedFrameIdxChange(endIdx);
            paintAllCanvasesForFrame(endIdx);
            return;
          }
        }
        clockSecRef.current = currentT;
      } else {
        currentT += dtSec * speedRef.current;
        if (currentT >= segmentEndSec) {
          if (loopRef.current) {
            currentT = segmentStartSec + ((currentT - segmentStartSec) % effectiveSpanSec);
          } else {
            isPlayingRef.current = false;
            setIsPlaying(false);
            const endIdx = framesInSegment.length - 1;
            clockSecRef.current = segmentEndSec;
            setDisplayTimeSec(segmentEndSec);
            setActiveFrameIdx(endIdx);
            onInspectedFrameIdxChange(endIdx);
            paintAllCanvasesForFrame(endIdx);
            return;
          }
        }
        clockSecRef.current = currentT;
      }

      const idx = findFrameIndexByTimestamp(framesInSegment, currentT);
      if (idx !== lastRenderedIdxRef.current) {
        lastRenderedIdxRef.current = idx;
        paintAllCanvasesForFrame(idx);
      }

      if (now - lastUiSync >= 45) {
        lastUiSync = now;
        setDisplayTimeSec(currentT);
        setActiveFrameIdx(idx);
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [
    isPlaying,
    framesInSegment,
    videoObjectUrl,
    segmentStartSec,
    segmentEndSec,
    effectiveSpanSec,
    paintAllCanvasesForFrame,
    onInspectedFrameIdxChange,
  ]);

  const startSynchronizedPlayback = useCallback(() => {
    if (framesInSegment.length === 0) return;
    if (clockSecRef.current >= segmentEndSec - 0.03) {
      clockSecRef.current = segmentStartSec;
      setDisplayTimeSec(segmentStartSec);
      setActiveFrameIdx(0);
    }
    const vid = origVideoRef.current;
    if (videoObjectUrl && vid) {
      if (vid.currentTime < segmentStartSec || vid.currentTime >= segmentEndSec - 0.03) {
        vid.currentTime = segmentStartSec;
      } else {
        vid.currentTime = clockSecRef.current;
      }
      vid.playbackRate = speedRef.current;
      void vid.play().catch(() => undefined);
    }
    isPlayingRef.current = true;
    setIsPlaying(true);
  }, [framesInSegment.length, segmentStartSec, segmentEndSec, videoObjectUrl]);

  const pauseSynchronizedPlayback = useCallback(() => {
    isPlayingRef.current = false;
    setIsPlaying(false);
    const vid = origVideoRef.current;
    if (vid && !vid.paused) {
      vid.pause();
    }
    const t = vid && videoObjectUrl ? vid.currentTime : clockSecRef.current;
    const idx = findFrameIndexByTimestamp(framesInSegment, t);
    clockSecRef.current = t;
    setDisplayTimeSec(t);
    setActiveFrameIdx(idx);
    onInspectedFrameIdxChange(idx);
    paintAllCanvasesForFrame(idx);
  }, [framesInSegment, videoObjectUrl, onInspectedFrameIdxChange, paintAllCanvasesForFrame]);

  const togglePlayPause = useCallback(() => {
    if (isPlayingRef.current) pauseSynchronizedPlayback();
    else startSynchronizedPlayback();
  }, [pauseSynchronizedPlayback, startSynchronizedPlayback]);

  const seekToTimeSec = useCallback(
    (nextTimeSec: number) => {
      const clamped = Math.max(segmentStartSec, Math.min(segmentEndSec, nextTimeSec));
      clockSecRef.current = clamped;
      setDisplayTimeSec(clamped);
      const vid = origVideoRef.current;
      if (vid && videoObjectUrl) {
        vid.currentTime = clamped;
      }
      const idx = findFrameIndexByTimestamp(framesInSegment, clamped);
      lastRenderedIdxRef.current = idx;
      setActiveFrameIdx(idx);
      paintAllCanvasesForFrame(idx);
      if (!isPlayingRef.current) {
        onInspectedFrameIdxChange(idx);
      }
    },
    [segmentStartSec, segmentEndSec, videoObjectUrl, framesInSegment, paintAllCanvasesForFrame, onInspectedFrameIdxChange]
  );

  const stepFrame = useCallback(
    (delta: number) => {
      if (framesInSegment.length === 0) return;
      if (isPlayingRef.current) pauseSynchronizedPlayback();
      const nextIdx =
        (safeFrameIdx + delta + framesInSegment.length) % framesInSegment.length;
      const targetTs = framesInSegment[nextIdx]?.timestampSec ?? segmentStartSec;
      clockSecRef.current = targetTs;
      setDisplayTimeSec(targetTs);
      setActiveFrameIdx(nextIdx);
      lastRenderedIdxRef.current = nextIdx;
      if (origVideoRef.current && videoObjectUrl) {
        origVideoRef.current.currentTime = targetTs;
      }
      paintAllCanvasesForFrame(nextIdx);
      onInspectedFrameIdxChange(nextIdx);
    },
    [
      framesInSegment,
      safeFrameIdx,
      segmentStartSec,
      videoObjectUrl,
      pauseSynchronizedPlayback,
      paintAllCanvasesForFrame,
      onInspectedFrameIdxChange,
    ]
  );

  const handleRestart = useCallback(() => {
    seekToTimeSec(segmentStartSec);
    if (!isPlayingRef.current) {
      startSynchronizedPlayback();
    }
  }, [seekToTimeSec, segmentStartSec, startSynchronizedPlayback]);

  // Paint inspector modal canvases when open or frame changes
  useEffect(() => {
    if (!inspectorModalScheme || !transmissionResult || framesInSegment.length === 0) return;
    const origFrame = framesInSegment[safeFrameIdx];
    const reconFrame = transmissionResult.schemes[inspectorModalScheme]?.frames[safeFrameIdx];
    if (!origFrame || !reconFrame) return;

    paintRgbaToCanvas(
      inspectorOrigCanvasRef.current,
      origFrame.width,
      origFrame.height,
      origFrame.rgba
    );
    paintRgbaToCanvas(
      inspectorReconCanvasRef.current,
      origFrame.width,
      origFrame.height,
      reconFrame.rgba
    );
    const errRgba = buildFrameErrorHeatmapRgba(origFrame.rgba, reconFrame.rgba, 3);
    paintRgbaToCanvas(
      inspectorErrCanvasRef.current,
      origFrame.width,
      origFrame.height,
      errRgba
    );
  }, [inspectorModalScheme, transmissionResult, framesInSegment, safeFrameIdx]);

  // Optional .webm video export of a reconstructed modulation scheme
  const handleExportSchemeWebm = async (schemeId: ModulationSchemeId) => {
    if (!transmissionResult || exportingScheme) return;
    const schemeRes = transmissionResult.schemes[schemeId];
    if (!schemeRes || schemeRes.frames.length === 0) return;
    if (typeof MediaRecorder === 'undefined') return;

    setExportingScheme(schemeId);
    try {
      const w = Math.max(160, transmissionResult.width * 2);
      const h = Math.max(90, transmissionResult.height * 2);
      const offscreen = document.createElement('canvas');
      offscreen.width = w;
      offscreen.height = h;
      const ctx = offscreen.getContext('2d');
      if (!ctx) return;

      const srcCanvas = document.createElement('canvas');
      srcCanvas.width = transmissionResult.width;
      srcCanvas.height = transmissionResult.height;
      const srcCtx = srcCanvas.getContext('2d');
      if (!srcCtx) return;

      const fps = Math.max(4, Math.min(30, transmissionResult.fps));
      const stream = offscreen.captureStream(fps);
      const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_500_000 });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };

      const donePromise = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: mime }));
      });

      recorder.start();
      const dtMs = 1000 / fps;
      for (let i = 0; i < schemeRes.frames.length; i++) {
        const f = schemeRes.frames[i];
        const img = new ImageData(
          new Uint8ClampedArray(f.rgba.buffer, f.rgba.byteOffset, f.rgba.byteLength) as Uint8ClampedArray<ArrayBuffer>,
          transmissionResult.width,
          transmissionResult.height
        );
        srcCtx.putImageData(img, 0, 0);
        ctx.imageSmoothingEnabled = !crispPixels;
        ctx.drawImage(srcCanvas, 0, 0, w, h);
        await new Promise((r) => window.setTimeout(r, dtMs));
      }
      recorder.stop();
      const blob = await donePromise;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `commlab-${schemeId}-snr${channel.noiseEnabled ? channel.snrDb : 'clean'}.webm`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 5000);
    } finally {
      setExportingScheme(null);
    }
  };

  // Quality comparison summary & Plotly frame-by-frame series
  const qualitySummary = useMemo(() => {
    if (!transmissionResult) return null;
    const list = ALL_SCHEMES.map((id) => transmissionResult.schemes[id]).filter(Boolean);
    if (list.length === 0) return null;
    const bestPsnr = list.reduce((a, b) => (b.avgPsnrDb > a.avgPsnrDb ? b : a));
    const bestSsim = list.reduce((a, b) => (b.avgSsim > a.avgSsim ? b : a));
    return { list, bestPsnr, bestSsim };
  }, [transmissionResult]);

  const qualityChartData = useMemo<Data[]>(() => {
    if (!transmissionResult) return [];
    return ALL_SCHEMES.map((id) => {
      const res = transmissionResult.schemes[id];
      const meta = SCHEME_META[id];
      return {
        x: res.frames.map((f) => Number(f.timestampSec.toFixed(3))),
        y: res.frames.map((f) =>
          metricChartMode === 'psnr'
            ? Number(f.metrics.psnrDb.toFixed(2))
            : Number(f.metrics.ssim.toFixed(4))
        ),
        type: 'scatter',
        mode: 'lines',
        name: `${meta.shortName} (Avg ${
          metricChartMode === 'psnr'
            ? `${res.avgPsnrDb.toFixed(1)} dB`
            : res.avgSsim.toFixed(3)
        })`,
        line: { color: meta.color, width: 2 },
      };
    });
  }, [transmissionResult, metricChartMode]);

  const displayAspectRatio = `${metadata.nativeWidth} / ${Math.max(1, metadata.nativeHeight)}`;
  const elapsedOffsetSec = Math.max(0, Math.min(effectiveSpanSec, displayTimeSec - segmentStartSec));

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        {/* Header & Video Telemetry */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-sm sm:text-base font-bold text-slate-900">
              <Film className="h-4 w-4 text-blue-600" />
              Full-Color RGB Video Transmission &amp; 6-Player Synchronized Playback
            </h2>
            <p className="text-[11px] text-slate-500">
              Transmits full-color RGB frames across Conventional AM, DSB-SC, SSB-SC, FM &amp; PM
              under{' '}
              {channel.noiseEnabled
                ? `AWGN SNR = ${channel.snrDb.toFixed(0)} dB`
                : 'noise-free ideal channel'}{' '}
              · {metadata.nativeWidth}×{metadata.nativeHeight} aspect ({metadata.extractWidth}×
              {metadata.extractHeight} proc.) · {metadata.extractedFps.toFixed(1)} fps ·{' '}
              {framesInSegment.length} frames ({effectiveSpanSec.toFixed(2)} s)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setShowErrorHeatmap((v) => !v)}
              className={`inline-flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium ${
                showErrorHeatmap
                  ? 'border-amber-600 bg-amber-50 text-amber-900'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              {showErrorHeatmap ? 'Showing 3× Error Map' : 'Pixel Error Map'}
            </button>
            <button
              type="button"
              onClick={() => setCrispPixels((v) => !v)}
              className={`rounded border px-2.5 py-1 text-xs font-medium ${
                crispPixels
                  ? 'border-blue-600 bg-blue-50 text-blue-800'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {crispPixels ? 'Crisp Pixels' : 'Smooth Video'}
            </button>
          </div>
        </div>

        {/* Processing Progress / Error Banner */}
        {processingProgress && (
          <div className="rounded-md border border-blue-200 bg-blue-50/90 px-3.5 py-2.5 space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-blue-950">
              <span>{processingProgress.detail}</span>
              <span className="font-mono tabular-nums">{processingProgress.pct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-blue-200">
              <div
                className="h-full bg-blue-600 transition-all duration-150"
                style={{ width: `${processingProgress.pct}%` }}
              />
            </div>
          </div>
        )}

        {processingError && (
          <div className="rounded border border-rose-300 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {processingError}
          </div>
        )}

        {/* Master Synchronized Playback Transport Bar */}
        <div className="rounded-lg border border-slate-200 bg-slate-50/90 p-3 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={togglePlayPause}
                disabled={framesInSegment.length === 0}
                className={`inline-flex items-center gap-1.5 rounded px-3.5 py-1.5 text-xs font-semibold shadow-sm ${
                  isPlaying
                    ? 'bg-rose-600 text-white hover:bg-rose-700'
                    : 'bg-slate-900 text-white hover:bg-slate-800'
                }`}
              >
                {isPlaying ? (
                  <>
                    <Pause className="h-3.5 w-3.5" /> Pause All 6
                  </>
                ) : elapsedOffsetSec > 0.03 && elapsedOffsetSec < effectiveSpanSec - 0.03 ? (
                  <>
                    <Play className="h-3.5 w-3.5" /> Resume All 6
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" /> Play All 6 Synced
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleRestart}
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <RotateCcw className="h-3.5 w-3.5" /> Restart
              </button>

              <button
                type="button"
                onClick={() => stepFrame(-1)}
                aria-label="Previous frame"
                title="Step Back 1 Frame"
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <SkipBack className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">-1f</span>
              </button>

              <button
                type="button"
                onClick={() => stepFrame(1)}
                aria-label="Next frame"
                title="Step Forward 1 Frame"
                className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
              >
                <span className="hidden sm:inline">+1f</span>
                <SkipForward className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 text-[11px]">
                <span className="font-medium text-slate-600">Speed:</span>
                {[0.25, 0.5, 1, 1.5, 2].map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => setPlaybackSpeed(spd)}
                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] font-semibold ${
                      playbackSpeed === spd
                        ? 'border-blue-600 bg-blue-600 text-white'
                        : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-100'
                    }`}
                  >
                    {spd}×
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={() => setLoopEnabled((v) => !v)}
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium ${
                  loopEnabled
                    ? 'border-blue-600 bg-blue-50 text-blue-800'
                    : 'border-slate-300 bg-white text-slate-600'
                }`}
              >
                <Repeat className="h-3 w-3" />
                Loop
              </button>
            </div>
          </div>

          {/* Synchronized Timeline Seek Bar */}
          <div className="flex flex-wrap items-center gap-3">
            <span className="font-mono text-[11px] font-semibold text-slate-700 tabular-nums shrink-0">
              {formatTimecode(elapsedOffsetSec)} / {formatTimecode(effectiveSpanSec)}
            </span>
            <input
              type="range"
              aria-label="Synchronized 6-player video timeline"
              min={segmentStartSec}
              max={segmentEndSec}
              step={Math.max(0.01, 1 / Math.max(10, metadata.extractedFps * 2))}
              value={Math.max(segmentStartSec, Math.min(segmentEndSec, displayTimeSec))}
              onChange={(e) => seekToTimeSec(Number(e.target.value))}
              className="flex-1 min-w-[160px] accent-blue-600 h-2 cursor-pointer"
            />
            <span className="font-mono text-[11px] text-slate-600 tabular-nums shrink-0">
              Frame {safeFrameIdx + 1} / {framesInSegment.length}
            </span>
          </div>
        </div>

        {/* 6-PLAYER SYNCHRONIZED GRID (1 Original + 5 Independently Reconstructed Videos) */}
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 xl:grid-cols-3">
          {/* Player 1: ORIGINAL VIDEO */}
          <div className="rounded-lg border-2 border-slate-800 bg-slate-950 text-white overflow-hidden flex flex-col">
            <div className="flex items-center justify-between gap-2 bg-slate-900 px-3 py-2 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <span className="h-2.5 w-2.5 rounded-full bg-white shrink-0" />
                <span className="font-bold truncate">Original Video</span>
              </div>
              <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] text-slate-200 shrink-0">
                {metadata.nativeWidth}×{metadata.nativeHeight} · {metadata.detectedFps.toFixed(1)} fps
              </span>
            </div>

            <div
              className="relative w-full bg-black flex items-center justify-center overflow-hidden"
              style={{ aspectRatio: displayAspectRatio }}
            >
              {videoObjectUrl ? (
                <video
                  ref={origVideoRef}
                  src={videoObjectUrl}
                  muted={isOrigMuted}
                  playsInline
                  preload="auto"
                  onPlay={() => {
                    if (!isPlayingRef.current) startSynchronizedPlayback();
                  }}
                  onPause={() => {
                    if (isPlayingRef.current && origVideoRef.current && !origVideoRef.current.ended) {
                      pauseSynchronizedPlayback();
                    }
                  }}
                  onSeeked={() => {
                    if (!isPlayingRef.current && origVideoRef.current) {
                      seekToTimeSec(origVideoRef.current.currentTime);
                    }
                  }}
                  className="h-full w-full object-contain"
                />
              ) : (
                <canvas
                  ref={origCanvasRef}
                  className="h-full w-full object-contain"
                  style={{ imageRendering: crispPixels ? 'pixelated' : 'auto' }}
                />
              )}
              <div className="pointer-events-none absolute left-2 top-2 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[10px] text-white">
                REF · {formatTimecode(elapsedOffsetSec)}
              </div>
            </div>

            <div className="mt-auto bg-slate-900/95 px-3 py-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={togglePlayPause}
                  className="inline-flex items-center gap-1 rounded bg-white/15 px-2 py-1 text-[11px] font-semibold text-white hover:bg-white/25"
                >
                  {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  {isPlaying ? 'Pause' : 'Play'}
                </button>
                {videoObjectUrl && (
                  <button
                    type="button"
                    onClick={() => setIsOrigMuted((m) => !m)}
                    className="inline-flex items-center gap-1 rounded bg-white/10 px-2 py-1 text-[10px] font-medium text-slate-200 hover:bg-white/20"
                  >
                    {isOrigMuted ? (
                      <>
                        <VolumeX className="h-3 w-3" /> Muted
                      </>
                    ) : (
                      <>
                        <Volume2 className="h-3 w-3" /> Audio On
                      </>
                    )}
                  </button>
                )}
                <span className="ml-auto font-mono text-[10px] text-slate-300 tabular-nums">
                  {metadata.durationSec.toFixed(2)}s · Full RGB
                </span>
              </div>
              <div className="grid grid-cols-3 gap-1 font-mono text-[10px] text-slate-300 tabular-nums border-t border-slate-800 pt-1.5">
                <div>PSNR: ∞ dB</div>
                <div>SSIM: 1.000</div>
                <div>RMSE: 0.00</div>
              </div>
            </div>
          </div>

          {/* Players 2–6: Five Independently Reconstructed Videos */}
          {ALL_SCHEMES.map((schemeId) => {
            const meta = SCHEME_META[schemeId];
            const schemeRes = transmissionResult?.schemes[schemeId];
            const curFrameMetrics = schemeRes?.frames[safeFrameIdx]?.metrics;
            const isSchemeActive = selectedSchemes.includes(schemeId);

            return (
              <div
                key={schemeId}
                className={`rounded-lg border bg-white overflow-hidden flex flex-col transition-opacity ${
                  isSchemeActive ? 'border-slate-200 shadow-sm' : 'border-slate-200/70 opacity-85'
                }`}
              >
                <div className="flex items-center justify-between gap-2 border-b border-slate-100 bg-slate-50 px-3 py-2 text-xs">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: meta.color }}
                    />
                    <span className="font-bold text-slate-900 truncate">{meta.shortName}</span>
                    {!isSchemeActive && (
                      <span className="rounded bg-slate-200 px-1 py-0.5 text-[9px] font-semibold text-slate-600">
                        Sidebar Off
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-[10px] font-semibold text-blue-700 tabular-nums shrink-0">
                    Avg {schemeRes ? `${schemeRes.avgPsnrDb.toFixed(1)} dB` : '—'}
                  </span>
                </div>

                <div
                  className="relative w-full bg-slate-950 flex items-center justify-center overflow-hidden"
                  style={{ aspectRatio: displayAspectRatio }}
                >
                  <canvas
                    ref={(el) => {
                      schemeCanvasRefs.current[schemeId] = el;
                    }}
                    className="h-full w-full object-contain"
                    style={{ imageRendering: crispPixels ? 'pixelated' : 'auto' }}
                  />
                  {!schemeRes && (
                    <div className="absolute inset-0 flex items-center justify-center bg-slate-950/80 text-xs text-slate-300">
                      Processing {meta.shortName}...
                    </div>
                  )}
                  <div className="pointer-events-none absolute left-2 top-2 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[10px] text-white">
                    {showErrorHeatmap ? 'ERR×3' : meta.shortName.toUpperCase()} ·{' '}
                    {formatTimecode(elapsedOffsetSec)}
                  </div>
                  {curFrameMetrics && (
                    <div className="pointer-events-none absolute right-2 top-2 rounded bg-black/65 px-1.5 py-0.5 font-mono text-[10px] text-emerald-300 tabular-nums">
                      F{safeFrameIdx + 1}: {curFrameMetrics.psnrDb.toFixed(1)} dB
                    </div>
                  )}
                </div>

                <div className="mt-auto bg-white px-3 py-2 space-y-1.5 border-t border-slate-100">
                  <div className="flex items-center justify-between gap-1.5">
                    <button
                      type="button"
                      onClick={togglePlayPause}
                      disabled={!schemeRes}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                    >
                      {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                      {isPlaying ? 'Pause' : 'Play'}
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        if (isPlayingRef.current) pauseSynchronizedPlayback();
                        setInspectorModalScheme(schemeId);
                      }}
                      disabled={!schemeRes}
                      className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      <Maximize2 className="h-3 w-3" /> Inspect
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleExportSchemeWebm(schemeId)}
                      disabled={!schemeRes || exportingScheme !== null}
                      title="Export reconstructed video as .webm"
                      className="ml-auto inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2 py-1 text-[10px] font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50"
                    >
                      <Download className="h-3 w-3" />
                      {exportingScheme === schemeId ? 'Saving...' : '.webm'}
                    </button>
                  </div>

                  <div className="text-[10px] text-slate-500 truncate">
                    {schemeRes?.demodulatorLabel ?? meta.shortName}
                  </div>

                  {schemeRes && (
                    <div className="grid grid-cols-3 gap-1 font-mono text-[10px] text-slate-700 tabular-nums border-t border-slate-100 pt-1.5">
                      <div>SSIM: {schemeRes.avgSsim.toFixed(3)}</div>
                      <div>MSE: {schemeRes.avgMse.toFixed(1)}</div>
                      <div>RMSE: {schemeRes.avgRmse.toFixed(1)}</div>
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {/* Average Video Quality Metrics Comparison Table & Frame-by-Frame Quality Plot */}
        {qualitySummary && transmissionResult && (
          <div className="space-y-4 border-t border-slate-100 pt-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
                  <Activity className="h-4 w-4 text-blue-600" />
                  Average Full-Color Video Quality Comparison ({transmissionResult.frameCount} Frames)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Computed across all {transmissionResult.frameCount} reconstructed RGB frames in{' '}
                  {(transmissionResult.processingMs / 1000).toFixed(2)} s · Best PSNR:{' '}
                  <strong className="text-slate-800">
                    {SCHEME_META[qualitySummary.bestPsnr.schemeId].shortName} (
                    {qualitySummary.bestPsnr.avgPsnrDb.toFixed(2)} dB)
                  </strong>{' '}
                  · Best SSIM:{' '}
                  <strong className="text-slate-800">
                    {SCHEME_META[qualitySummary.bestSsim.schemeId].shortName} (
                    {qualitySummary.bestSsim.avgSsim.toFixed(4)})
                  </strong>
                </p>
              </div>

              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setMetricChartMode('psnr')}
                  className={`rounded border px-2.5 py-1 text-[11px] font-semibold ${
                    metricChartMode === 'psnr'
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700'
                  }`}
                >
                  PSNR vs Time
                </button>
                <button
                  type="button"
                  onClick={() => setMetricChartMode('ssim')}
                  className={`rounded border px-2.5 py-1 text-[11px] font-semibold ${
                    metricChartMode === 'ssim'
                      ? 'border-blue-600 bg-blue-600 text-white'
                      : 'border-slate-300 bg-white text-slate-700'
                  }`}
                >
                  SSIM vs Time
                </button>
              </div>
            </div>

            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-3 py-2.5 font-semibold">Modulation</th>
                    <th className="px-3 py-2.5 font-semibold">Demodulator</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Avg PSNR</th>
                    <th className="px-3 py-2.5 font-semibold text-right">PSNR Range</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Avg SSIM</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Avg MSE (RGB)</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Avg RMSE</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Avg Out SNR</th>
                    <th className="px-3 py-2.5 font-semibold text-right">Corr (ρ)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {qualitySummary.list.map((res) => {
                    const meta = SCHEME_META[res.schemeId];
                    const isTopPsnr = res.schemeId === qualitySummary.bestPsnr.schemeId;
                    return (
                      <tr key={res.schemeId} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5 font-semibold text-slate-900 whitespace-nowrap">
                          <span className="inline-flex items-center gap-2">
                            <span
                              className="h-2.5 w-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: meta.color }}
                            />
                            {meta.shortName}
                          </span>
                        </td>
                        <td className="px-3 py-2.5 text-slate-600">{res.demodulatorLabel}</td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {res.avgPsnrDb.toFixed(2)} dB
                          {isTopPsnr && (
                            <span className="ml-1.5 rounded bg-emerald-100 px-1 py-0.5 text-[9px] font-bold text-emerald-800">
                              BEST
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-600 tabular-nums">
                          {res.minPsnrDb.toFixed(1)}–{res.maxPsnrDb.toFixed(1)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                          {res.avgSsim.toFixed(4)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                          {res.avgMse.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                          {res.avgRmse.toFixed(2)}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                          {res.avgOutputSnrDb.toFixed(1)} dB
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-700 tabular-nums">
                          {res.avgCorrelation.toFixed(4)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <PlotlyChart
              data={qualityChartData}
              layout={{
                title: {
                  text:
                    metricChartMode === 'psnr'
                      ? 'Per-Frame Reconstructed Video PSNR (dB) Across All 5 Modulation Schemes'
                      : 'Per-Frame Structural Similarity (SSIM) Across All 5 Modulation Schemes',
                },
                xaxis: { title: { text: 'Video Timestamp (s)' } },
                yaxis: {
                  title: { text: metricChartMode === 'psnr' ? 'PSNR (dB)' : 'SSIM [0..1]' },
                  range: metricChartMode === 'ssim' ? [0, 1.03] : undefined,
                },
                margin: { l: 56, r: 18, t: 40, b: 44 },
                legend: { orientation: 'h', y: -0.22 },
              }}
              height={260}
            />
          </div>
        )}
      </div>

      {/* Individual Frame Inspector Modal */}
      {inspectorModalScheme && transmissionResult && framesInSegment[safeFrameIdx] && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-4xl rounded-xl border border-slate-200 bg-white p-5 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Individual Frame Inspector — {SCHEME_META[inspectorModalScheme].name}
                </h3>
                <p className="text-xs text-slate-500">
                  Frame {safeFrameIdx + 1} of {framesInSegment.length} (t ={' '}
                  {framesInSegment[safeFrameIdx].timestampSec.toFixed(3)} s) ·{' '}
                  {transmissionResult.width}×{transmissionResult.height} RGB
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => stepFrame(-1)}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <SkipBack className="h-3.5 w-3.5" /> Prev
                </button>
                <button
                  type="button"
                  onClick={() => stepFrame(1)}
                  className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Next <SkipForward className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setInspectorModalScheme(null)}
                  className="rounded border border-slate-300 bg-slate-100 p-1.5 text-slate-700 hover:bg-slate-200"
                  aria-label="Close frame inspector"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {ALL_SCHEMES.map((id) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setInspectorModalScheme(id)}
                  className={`rounded border px-2.5 py-1 text-xs font-semibold ${
                    inspectorModalScheme === id
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                  }`}
                >
                  {SCHEME_META[id].shortName}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-800">Original RGB Frame</div>
                <canvas
                  ref={inspectorOrigCanvasRef}
                  className="w-full rounded border border-slate-200 bg-black"
                  style={{
                    aspectRatio: displayAspectRatio,
                    imageRendering: crispPixels ? 'pixelated' : 'auto',
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-800">
                  {SCHEME_META[inspectorModalScheme].shortName} Reconstructed
                </div>
                <canvas
                  ref={inspectorReconCanvasRef}
                  className="w-full rounded border border-slate-200 bg-black"
                  style={{
                    aspectRatio: displayAspectRatio,
                    imageRendering: crispPixels ? 'pixelated' : 'auto',
                  }}
                />
              </div>
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-slate-800">3× Pixel Error Map</div>
                <canvas
                  ref={inspectorErrCanvasRef}
                  className="w-full rounded border border-slate-200 bg-black"
                  style={{
                    aspectRatio: displayAspectRatio,
                    imageRendering: crispPixels ? 'pixelated' : 'auto',
                  }}
                />
              </div>
            </div>

            {(() => {
              const m = transmissionResult.schemes[inspectorModalScheme]?.frames[safeFrameIdx]?.metrics;
              if (!m) return null;
              return (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7 rounded-lg border border-slate-200 bg-slate-50 p-3 font-mono text-xs tabular-nums">
                  <div>
                    <div className="text-[10px] text-slate-500">Frame PSNR</div>
                    <div className="font-bold text-slate-900">{m.psnrDb.toFixed(2)} dB</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Frame SSIM</div>
                    <div className="font-bold text-slate-900">{m.ssim.toFixed(4)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Frame MSE</div>
                    <div className="font-bold text-slate-900">{m.mse.toFixed(2)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-slate-500">Frame RMSE</div>
                    <div className="font-bold text-slate-900">{m.rmse.toFixed(2)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-rose-600">Red RMSE</div>
                    <div className="font-bold text-slate-900">{m.rRmse.toFixed(2)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-emerald-600">Green RMSE</div>
                    <div className="font-bold text-slate-900">{m.gRmse.toFixed(2)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-blue-600">Blue RMSE</div>
                    <div className="font-bold text-slate-900">{m.bRmse.toFixed(2)}</div>
                  </div>
                </div>
              );
            })()}
          </div>
        </div>
      )}

      {/* Optional Collapsible Educational Scanline Experiment */}
      {legacyScanlineBundle && (
        <div className="rounded-lg border border-slate-200 bg-white">
          <button
            type="button"
            onClick={() => setShowScanlineEdu((s) => !s)}
            className="flex w-full items-center justify-between px-4 py-3 text-left text-xs font-semibold text-slate-800 hover:bg-slate-50"
          >
            <span>
              Optional Educational Experiment: 1D Grayscale Scanline Signal &amp; Luminance Inspector
              (Frame {safeFrameIdx + 1}, Row y={scanRow})
            </span>
            {showScanlineEdu ? (
              <ChevronUp className="h-4 w-4 text-slate-500" />
            ) : (
              <ChevronDown className="h-4 w-4 text-slate-500" />
            )}
          </button>
          {showScanlineEdu && (
            <div className="border-t border-slate-200 p-4">
              <VideoFrameComparisonPanel
                metadata={metadata}
                frames={framesInSegment}
                selectedFrameIdx={safeFrameIdx}
                onFrameIndexChange={onInspectedFrameIdxChange}
                segmentStartSec={segmentStartSec}
                segmentDurationSec={segmentDurationSec}
                totalDurationSec={totalDurationSec}
                scanRow={scanRow}
                videoObjectUrl={videoObjectUrl}
                bundle={legacyScanlineBundle}
                results={legacyResults}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
