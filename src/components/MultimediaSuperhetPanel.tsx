import { useEffect, useMemo, useRef, useState } from 'react';
import type { Data } from 'plotly.js';
import {
  Download,
  Eye,
  Film,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { PlotlyChart } from './PlotlyChart';
import {
  drawVideoFrameWithOverlay,
  type ExtractedVideoFrameData,
  type MultiChannelAudioData,
  type VideoComponentChoice,
  type VideoExtractionMode,
} from '../dsp/mediaInputs';
import { SIGNAL_COLORS, SIGNAL_FILLS } from '../dsp/signalColors';
import type {
  FullAudioSuperhetResult,
  FullVideoSuperhetResult,
} from '../dsp/superhetMedia';

function formatClockTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0:00.0';
  const mins = Math.floor(sec / 60);
  const rem = sec - mins * 60;
  return `${mins}:${rem < 10 ? '0' : ''}${rem.toFixed(1)}`;
}

// =========================================================================
// CUSTOM AUDIO PLAYER WITH PLAY/PAUSE, SEEK BAR & FULL DURATION
// =========================================================================

interface CustomAudioDeckProps {
  title: string;
  subtitle: string;
  srcUrl: string | null;
  durationSec: number;
  sampleRate: number;
  channels: number;
  sampleCount: number;
  accent?: 'purple' | 'emerald';
  externalSeekSec?: number | null;
  onSyncTimeChange?: (t: number) => void;
}

function CustomAudioDeck({
  title,
  subtitle,
  srcUrl,
  durationSec,
  sampleRate,
  channels,
  sampleCount,
  accent = 'purple',
  externalSeekSec,
  onSyncTimeChange,
}: CustomAudioDeckProps) {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(durationSec);
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    setIsPlaying(false);
    setCurrentTime(0);
    setMediaDuration(durationSec);
  }, [srcUrl, durationSec]);

  useEffect(() => {
    if (
      externalSeekSec !== undefined &&
      externalSeekSec !== null &&
      audioRef.current &&
      Number.isFinite(externalSeekSec)
    ) {
      const clamped = Math.max(0, Math.min(mediaDuration || durationSec, externalSeekSec));
      audioRef.current.currentTime = clamped;
      setCurrentTime(clamped);
    }
  }, [externalSeekSec, mediaDuration, durationSec]);

  const effectiveDur = Math.max(0.01, mediaDuration || durationSec);
  const progressPct = Math.min(100, Math.max(0, (currentTime / effectiveDur) * 100));

  const togglePlay = () => {
    const el = audioRef.current;
    if (!el || !srcUrl) return;
    if (el.paused) {
      void el.play().catch(() => undefined);
    } else {
      el.pause();
    }
  };

  const handleSeek = (nextSec: number) => {
    const el = audioRef.current;
    const clamped = Math.max(0, Math.min(effectiveDur, nextSec));
    setCurrentTime(clamped);
    if (el) el.currentTime = clamped;
    onSyncTimeChange?.(clamped);
  };

  const btnStyle =
    accent === 'emerald'
      ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-600 dark:border-emerald-400'
      : 'bg-purple-700 hover:bg-purple-800 text-white border-purple-700 dark:border-purple-400';

  const rangeAccent = accent === 'emerald' ? 'accent-emerald-600' : 'accent-purple-700';

  return (
    <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{title}</div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">{subtitle}</div>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            disabled={!srcUrl}
            onClick={() => handleSeek(0)}
            className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
            title="Rewind to start"
          >
            <SkipBack className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            disabled={!srcUrl}
            onClick={togglePlay}
            className={`flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-semibold disabled:opacity-40 ${btnStyle}`}
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            {isPlaying ? 'Pause' : 'Play'}
          </button>
          <button
            type="button"
            disabled={!srcUrl}
            onClick={() => {
              const el = audioRef.current;
              if (!el) return;
              el.muted = !el.muted;
              setMuted(el.muted);
            }}
            className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40"
            title={muted ? 'Unmute' : 'Mute'}
          >
            {muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Custom Seek Bar + Progress + Time Readout */}
      <div className="space-y-1">
        <input
          type="range"
          min={0}
          max={effectiveDur}
          step={0.01}
          value={Math.min(effectiveDur, currentTime)}
          disabled={!srcUrl}
          onChange={(e) => handleSeek(Number(e.target.value))}
          aria-label={`${title} seek bar`}
          className={`w-full cursor-pointer ${rangeAccent}`}
        />
        <div className="flex items-center justify-between text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
          <span>
            {formatClockTime(currentTime)} / {formatClockTime(effectiveDur)} ({progressPct.toFixed(0)}%)
          </span>
          <span>
            {sampleRate.toLocaleString()} Hz · {channels} ch · {sampleCount.toLocaleString()} samp
          </span>
        </div>
      </div>

      {srcUrl && (
        <audio
          ref={audioRef}
          src={srcUrl}
          preload="metadata"
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) setMediaDuration(d);
          }}
          onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onEnded={() => setIsPlaying(false)}
          className="hidden"
        />
      )}
    </div>
  );
}

interface FullAudioPlayersCardProps {
  audioData: MultiChannelAudioData;
  origUrl: string | null;
  recUrl: string | null;
  fullResult: FullAudioSuperhetResult | null;
  progress: { pct: number; detail: string } | null;
  error: string | null;
}

export function FullAudioPlayersCard({
  audioData,
  origUrl,
  recUrl,
  fullResult,
  progress,
  error,
}: FullAudioPlayersCardProps) {
  const [syncSeek, setSyncSeek] = useState<number | null>(null);
  const m = fullResult?.metrics;

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Complete End-to-End Audio Players (Original vs. Superheterodyne Recovered)
          </h2>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Full recording processed sample-by-sample (N = T·f_s ={' '}
            {audioData.left.length.toLocaleString()} samples) through TX → Channel → 9-Stage
            Superheterodyne Receiver → Baseband LPF.
          </p>
        </div>

        {m && (
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
            <span className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-2 py-0.5 font-semibold text-emerald-800 dark:text-emerald-300">
              {m.isStereoOutput ? 'Stereo L+R' : 'Mono'} · {m.recoveredDurationSec.toFixed(2)} s
            </span>
            <span className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2 py-0.5 text-slate-700 dark:text-slate-300">
              ρ = {m.correlation.toFixed(4)}
            </span>
            <span className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2 py-0.5 text-slate-700 dark:text-slate-300">
              Out SNR = {m.outputSnrDb.toFixed(1)} dB
            </span>
          </div>
        )}
      </div>

      {progress && (
        <div className="rounded-md border border-blue-200 dark:border-sky-400/30 bg-blue-50 dark:bg-sky-500/12 px-3 py-2 space-y-1">
          <div className="flex items-center justify-between text-[11px] font-medium text-blue-900 dark:text-sky-200">
            <span>{progress.detail}</span>
            <span className="font-mono tabular-nums">{progress.pct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-blue-100 dark:bg-sky-500/20">
            <div
              className="h-full bg-blue-600 transition-all duration-150"
              style={{ width: `${progress.pct}%` }}
            />
          </div>
        </div>
      )}

      {error && (
        <div className="rounded border border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 px-3 py-2 text-xs text-rose-800 dark:text-rose-300">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <CustomAudioDeck
          title="Original Recording Player"
          subtitle={`${audioData.fileName} (${audioData.mimeType ?? 'PCM/Audio'})`}
          srcUrl={origUrl}
          durationSec={audioData.durationSec}
          sampleRate={audioData.sampleRate}
          channels={audioData.channels}
          sampleCount={audioData.left.length}
          accent="purple"
          externalSeekSec={syncSeek}
          onSyncTimeChange={(t) => setSyncSeek(t)}
        />
        <CustomAudioDeck
          title="Recovered Output Player (Demodulated)"
          subtitle={
            m
              ? `Superheterodyne Recovered · fs=${m.recoveredSampleRate} Hz · ${m.channelsProcessed} ch`
              : 'Waiting for end-to-end reconstruction…'
          }
          srcUrl={recUrl}
          durationSec={m?.recoveredDurationSec ?? audioData.durationSec}
          sampleRate={m?.recoveredSampleRate ?? audioData.sampleRate}
          channels={m?.channelsProcessed ?? audioData.channels}
          sampleCount={m?.recoveredSampleCount ?? audioData.left.length}
          accent="emerald"
          externalSeekSec={syncSeek}
        />
      </div>

      {recUrl && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400 border-t border-slate-100 dark:border-slate-700/50 pt-2">
          <span className="font-mono tabular-nums">
            MSE = {m ? m.mse.toExponential(2) : '—'} · RMSE = {m ? m.rmse.toFixed(4) : '—'} · Peak
            Err = {m ? m.peakAbsError.toFixed(4) : '—'}
          </span>
          <a
            href={recUrl}
            download={`recovered_${audioData.fileName.replace(/\.[^/.]+$/, '')}.wav`}
            className="inline-flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2.5 py-1 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B]"
          >
            <Download className="h-3 w-3" />
            Download Recovered WAV
          </a>
        </div>
      )}
    </div>
  );
}

// =========================================================================
// SYNCHRONIZED ORIGINAL & RECOVERED VIDEO + AUDIO PLAYER
// =========================================================================

interface SynchronizedVideoPlayerProps {
  frames: ExtractedVideoFrameData[];
  fullResult: FullVideoSuperhetResult | null;
  progress: { pct: number; detail: string } | null;
  error: string | null;
  selectedFrameIdx: number;
  onFrameIdxChange: (idx: number) => void;
  extractionMode: VideoExtractionMode;
  scanPosition: number;
  roiX: number;
  roiY: number;
  roiRadius: number;
  videoComponent: VideoComponentChoice;
  recAudioUrl: string | null;
}

export function SynchronizedVideoComparisonPlayer({
  frames,
  fullResult,
  progress,
  error,
  selectedFrameIdx,
  onFrameIdxChange,
  extractionMode,
  scanPosition,
  roiX,
  roiY,
  roiRadius,
  videoComponent,
  recAudioUrl,
}: SynchronizedVideoPlayerProps) {
  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recAudioElRef = useRef<HTMLAudioElement | null>(null);

  const [isPlaying, setIsPlaying] = useState(false);
  const [playTimeSec, setPlayTimeSec] = useState(0);
  const [showErrorMap, setShowErrorMap] = useState(false);
  const [exportStatus, setExportStatus] = useState<string | null>(null);
  const [avSyncOffsetMs, setAvSyncOffsetMs] = useState<number>(0);

  const durationSec = Math.max(
    0.1,
    fullResult?.metrics.originalDurationSec ??
      (frames.length > 0 ? frames[frames.length - 1].timestampSec + 0.1 : 1)
  );
  const frameCount = frames.length;
  const clampedIdx = Math.max(0, Math.min(frameCount - 1, selectedFrameIdx));
  const activeOrigFrame = frames[clampedIdx];
  const activeRecFrame = fullResult?.frames[clampedIdx];

  // Draw active frame onto Original & Recovered canvases
  useEffect(() => {
    if (!activeOrigFrame) return;
    const overlay =
      extractionMode === 'temporal-roi'
        ? { mode: 'temporal-roi' as const, centerX: roiX, centerY: roiY, roiRadius }
        : { mode: extractionMode, posIndex: scanPosition };

    drawVideoFrameWithOverlay(
      origCanvasRef.current,
      activeOrigFrame.width,
      activeOrigFrame.height,
      activeOrigFrame.rgba,
      overlay
    );

    if (activeRecFrame) {
      drawVideoFrameWithOverlay(
        recCanvasRef.current,
        activeRecFrame.width,
        activeRecFrame.height,
        showErrorMap ? activeRecFrame.errorRgba : activeRecFrame.reconstructedRgba,
        overlay
      );
    }
  }, [
    activeOrigFrame,
    activeRecFrame,
    showErrorMap,
    extractionMode,
    scanPosition,
    roiX,
    roiY,
    roiRadius,
  ]);

  // Synchronized RAF playback loop driving BOTH canvases + optional recovered audio
  useEffect(() => {
    if (!isPlaying || frameCount < 1) return;
    let rafId = 0;
    const startWall = performance.now();
    const startVideoTime = playTimeSec >= durationSec - 0.02 ? 0 : playTimeSec;

    if (recAudioElRef.current && recAudioUrl) {
      recAudioElRef.current.currentTime = startVideoTime;
      void recAudioElRef.current.play().catch(() => undefined);
    }

    const tick = () => {
      const audioEl = recAudioElRef.current;
      const elapsed =
        audioEl && recAudioUrl && !audioEl.paused
          ? audioEl.currentTime
          : startVideoTime + (performance.now() - startWall) / 1000;

      if (audioEl && recAudioUrl && !audioEl.paused) {
        const wallT = startVideoTime + (performance.now() - startWall) / 1000;
        setAvSyncOffsetMs((audioEl.currentTime - wallT) * 1000);
      }

      if (elapsed >= durationSec) {
        setPlayTimeSec(durationSec);
        onFrameIdxChange(frameCount - 1);
        setIsPlaying(false);
        audioEl?.pause();
        return;
      }

      setPlayTimeSec(elapsed);
      // Map timestamp to nearest processed frame index preserving exact order
      let nearest = 0;
      let bestDist = Infinity;
      for (let i = 0; i < frameCount; i++) {
        const d = Math.abs(frames[i].timestampSec - elapsed);
        if (d < bestDist) {
          bestDist = d;
          nearest = i;
        }
      }
      onFrameIdxChange(nearest);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => {
      window.cancelAnimationFrame(rafId);
      recAudioElRef.current?.pause();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPlaying]);

  const seekToTime = (sec: number) => {
    const clamped = Math.max(0, Math.min(durationSec, sec));
    setPlayTimeSec(clamped);
    if (recAudioElRef.current && recAudioUrl) {
      recAudioElRef.current.currentTime = clamped;
    }
    let nearest = 0;
    let bestDist = Infinity;
    for (let i = 0; i < frameCount; i++) {
      const d = Math.abs(frames[i].timestampSec - clamped);
      if (d < bestDist) {
        bestDist = d;
        nearest = i;
      }
    }
    onFrameIdxChange(nearest);
  };

  const stepFrame = (delta: number) => {
    setIsPlaying(false);
    const next = Math.max(0, Math.min(frameCount - 1, clampedIdx + delta));
    onFrameIdxChange(next);
    const ts = frames[next]?.timestampSec ?? 0;
    setPlayTimeSec(ts);
    if (recAudioElRef.current && recAudioUrl) {
      recAudioElRef.current.currentTime = ts;
    }
  };

  const handleExportRecoveredWebM = async () => {
    if (!fullResult || fullResult.frames.length === 0) return;
    if (typeof MediaRecorder === 'undefined') {
      setExportStatus('MediaRecorder is unavailable in this browser.');
      return;
    }
    try {
      setIsPlaying(false);
      setExportStatus('Encoding recovered .webm video...');
      const first = fullResult.frames[0];
      const offCanvas = document.createElement('canvas');
      offCanvas.width = first.width;
      offCanvas.height = first.height;
      const ctx = offCanvas.getContext('2d');
      if (!ctx) throw new Error('Canvas 2D unavailable.');

      const fps = Math.max(2, Math.round(fullResult.metrics.recoveredFps));
      const stream = offCanvas.captureStream(fps);
      const chunks: BlobPart[] = [];
      const mimeType = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
        ? 'video/webm;codecs=vp9'
        : 'video/webm';
      const recorder = new MediaRecorder(stream, { mimeType });
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunks.push(e.data);
      };
      const stopped = new Promise<Blob>((resolve) => {
        recorder.onstop = () => resolve(new Blob(chunks, { type: 'video/webm' }));
      });
      recorder.start();

      const intervalMs = 1000 / fps;
      for (let i = 0; i < fullResult.frames.length; i++) {
        const fr = fullResult.frames[i];
        ctx.putImageData(
          new ImageData(new Uint8ClampedArray(fr.reconstructedRgba), fr.width, fr.height),
          0,
          0
        );
        await new Promise((r) => setTimeout(r, intervalMs));
      }
      recorder.stop();
      const webmBlob = await stopped;
      const url = URL.createObjectURL(webmBlob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `recovered_${fullResult.metrics.fileName.replace(/\.[^/.]+$/, '')}.webm`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
      setExportStatus('Exported recovered .webm');
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Unable to encode WebM.');
    }
  };

  const vm = fullResult?.metrics;

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Film className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Synchronized Original &amp; Recovered Video Players (Complete Sequence)
            </h2>
          </div>
          <p className="text-[11px] text-slate-500 dark:text-slate-400">
            Every extracted frame (0..{Math.max(0, frameCount - 1)}) is transmitted through RF,
            propagated through the channel, demodulated by the Superheterodyne RX, and reconstructed
            at matched timestamps.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowErrorMap((v) => !v)}
            className={`flex items-center gap-1 rounded border px-2.5 py-1 text-xs font-medium ${
              showErrorMap
                ? 'border-rose-600 dark:border-rose-400 bg-rose-50 dark:bg-rose-500/12 text-rose-800 dark:text-rose-300'
                : 'border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B]'
            }`}
          >
            <Eye className="h-3.5 w-3.5" />
            {showErrorMap ? 'Showing Error Map' : 'Show Error Map'}
          </button>

          <button
            type="button"
            disabled={!fullResult}
            onClick={() => void handleExportRecoveredWebM()}
            className="flex items-center gap-1 rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B] disabled:opacity-40"
          >
            <Download className="h-3.5 w-3.5" />
            Export .webm
          </button>
        </div>
      </div>

      {exportStatus && (
        <div className="rounded bg-slate-100 dark:bg-[#1E293B] px-3 py-1.5 text-[11px] text-slate-700 dark:text-slate-300">
          {exportStatus}
        </div>
      )}

      {progress && (
        <div className="rounded-md border border-blue-200 dark:border-sky-400/30 bg-blue-50 dark:bg-sky-500/12 px-3 py-2 space-y-1">
          <div className="flex items-center justify-between text-[11px] font-medium text-blue-900 dark:text-sky-200">
            <span>{progress.detail}</span>
            <span className="font-mono tabular-nums">{progress.pct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-blue-100 dark:bg-sky-500/20">
            <div
              className="h-full bg-blue-600 transition-all duration-150"
              style={{ width: `${progress.pct}%` }}
            />
          </div>
        </div>
      )}

      {error && (
        <div className="rounded border border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 px-3 py-2 text-xs text-rose-800 dark:text-rose-300">
          {error}
        </div>
      )}

      {/* Side-by-Side Synchronized Canvases */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-purple-900 dark:text-purple-200">
              Original Video (Frame #{clampedIdx + 1}/{frameCount})
            </span>
            <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
              t = {activeOrigFrame ? activeOrigFrame.timestampSec.toFixed(2) : '0.00'} s ·{' '}
              {activeOrigFrame?.width ?? 0}×{activeOrigFrame?.height ?? 0}
            </span>
          </div>
          <canvas
            ref={origCanvasRef}
            className="w-full max-h-60 rounded border border-slate-300 dark:border-slate-600/70 bg-slate-950 object-contain"
            style={{ imageRendering: 'pixelated' }}
          />
        </div>

        <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2">
          <div className="flex items-center justify-between text-xs">
            <span className="font-semibold text-emerald-800 dark:text-emerald-300">
              {showErrorMap
                ? `Reconstruction Pixel Error |rec − orig| (#${clampedIdx + 1})`
                : `Recovered Video (${videoComponent === 'rgb' ? 'Full RGB' : videoComponent.toUpperCase()})`}
            </span>
            <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-300 tabular-nums">
              {activeRecFrame
                ? `PSNR ${activeRecFrame.psnrDb.toFixed(1)} dB · SSIM ${activeRecFrame.ssim.toFixed(3)}`
                : 'Reconstructing…'}
            </span>
          </div>
          <canvas
            ref={recCanvasRef}
            className="w-full max-h-60 rounded border border-slate-300 dark:border-slate-600/70 bg-slate-950 object-contain"
            style={{ imageRendering: 'pixelated' }}
          />
        </div>
      </div>

      {/* Synchronized Transport Controls + Timeline Seek Bar */}
      <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => stepFrame(-1)}
              className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Previous Frame"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              className="flex items-center gap-1 rounded border border-blue-600 dark:border-sky-400 bg-blue-600 px-3 py-1 text-xs font-semibold text-white hover:bg-blue-700"
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {isPlaying ? 'Pause Both' : 'Play Synchronized'}
            </button>
            <button
              type="button"
              onClick={() => stepFrame(1)}
              className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Next Frame"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-3 text-[11px] font-mono text-slate-700 dark:text-slate-300 tabular-nums">
            <span>
              {formatClockTime(activeOrigFrame?.timestampSec ?? playTimeSec)} /{' '}
              {formatClockTime(durationSec)}
            </span>
            <span>
              Frame {clampedIdx + 1}/{frameCount}
            </span>
            {vm?.hasAudioTrack && (
              <span className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-2 py-0.5 text-emerald-800 dark:text-emerald-300">
                Recovered Audio Synced (Δ={Math.abs(avSyncOffsetMs).toFixed(0)} ms)
              </span>
            )}
          </div>
        </div>

        <input
          type="range"
          min={0}
          max={durationSec}
          step={0.02}
          value={Math.min(durationSec, activeOrigFrame?.timestampSec ?? playTimeSec)}
          onChange={(e) => {
            setIsPlaying(false);
            seekToTime(Number(e.target.value));
          }}
          aria-label="Synchronized Video Seek Bar"
          className="w-full cursor-pointer accent-blue-600"
        />

        {vm && (
          <div className="flex flex-wrap items-center gap-4 text-[11px] font-mono text-slate-600 dark:text-slate-400 tabular-nums">
            <span>Processed: {vm.processedFrames}/{vm.originalFrameCount} frames</span>
            <span>Dropped: {vm.droppedFrames} · Dup: {vm.duplicatedFrames}</span>
            <span>Avg PSNR: {vm.avgPsnrDb.toFixed(2)} dB</span>
            <span>Avg SSIM: {vm.avgSsim.toFixed(4)}</span>
            <span>Avg MSE: {vm.avgMse.toFixed(2)}</span>
          </div>
        )}
      </div>

      {recAudioUrl && (
        <audio ref={recAudioElRef} src={recAudioUrl} preload="auto" className="hidden" />
      )}
    </div>
  );
}

// =========================================================================
// COMPLETE MULTIMEDIA PERFORMANCE METRICS & PLOTS (AUDIO OR VIDEO)
// =========================================================================

export function MultimediaPerformanceSection({
  fullAudioResult,
  fullVideoResult,
  selectedFrameIdx,
}: {
  fullAudioResult: FullAudioSuperhetResult | null;
  fullVideoResult: FullVideoSuperhetResult | null;
  selectedFrameIdx: number;
}) {
  const videoTrendTraces = useMemo<Data[]>(() => {
    if (!fullVideoResult || fullVideoResult.frames.length === 0) return [];
    const ts = fullVideoResult.frames.map((f) => f.timestampSec);
    return [
      {
        x: ts,
        y: fullVideoResult.frames.map((f) => f.psnrDb),
        type: 'scatter',
        mode: 'lines+markers',
        name: 'Frame PSNR (dB)',
        line: { color: SIGNAL_COLORS.recoveredSignal, width: 2 },
      },
      {
        x: ts,
        y: fullVideoResult.frames.map((f) => f.ssim * 40),
        type: 'scatter',
        mode: 'lines',
        name: 'Frame SSIM × 40',
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.8, dash: 'dash' },
      },
    ];
  }, [fullVideoResult]);

  if (fullAudioResult) {
    const m = fullAudioResult.metrics;
    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Complete Recording Audio Transmission Metrics (Full-Duration Link)
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Measured across all {m.recoveredSampleCount.toLocaleString()} reconstructed samples
              with zero 2-second truncation.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Orig / Rec Duration</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {m.originalDurationSec.toFixed(3)} / {m.recoveredDurationSec.toFixed(3)} s
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Sample Count (N)</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {m.recoveredSampleCount.toLocaleString()}
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Sample Rate (Orig/Rec)</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {m.originalSampleRate} / {m.recoveredSampleRate} Hz
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Output SNR</div>
              <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                {m.outputSnrDb.toFixed(2)} dB
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">MSE / RMSE</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {m.mse.toExponential(2)} / {m.rmse.toFixed(4)}
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Correlation (ρ) / Peak Err</div>
              <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                {m.correlation.toFixed(4)} / {m.peakAbsError.toFixed(3)}
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <PlotlyChart
            height={280}
            data={[
              {
                x: fullAudioResult.previewTimeSec,
                y: fullAudioResult.previewOrig,
                type: 'scatter',
                mode: 'lines',
                name: 'Original Audio',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
              },
              {
                x: fullAudioResult.previewTimeSec,
                y: fullAudioResult.previewRec,
                type: 'scatter',
                mode: 'lines',
                name: 'Recovered Audio',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.5, dash: 'dash' },
              },
            ]}
            layout={{
              title: {
                text: `Full-Duration Waveform Overlay (${m.originalDurationSec.toFixed(2)} s)`,
              },
              xaxis: { title: { text: 'Time (s)' } },
              yaxis: { title: { text: 'Amplitude' } },
            }}
          />

          <PlotlyChart
            height={280}
            data={[
              {
                x: fullAudioResult.spectrumOrig.freqsSingle.filter((f) => f <= 6000),
                y: fullAudioResult.spectrumOrig.ampSingle,
                type: 'scatter',
                mode: 'lines',
                name: 'Original Spectrum',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
              },
              {
                x: fullAudioResult.spectrumRec.freqsSingle.filter((f) => f <= 6000),
                y: fullAudioResult.spectrumRec.ampSingle,
                type: 'scatter',
                mode: 'lines',
                name: 'Recovered Spectrum',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.6, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Full-Audio Spectral Comparison (Original vs. Recovered)' },
              xaxis: { title: { text: 'Frequency (Hz)' } },
              yaxis: { title: { text: 'Magnitude' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <PlotlyChart
            height={240}
            data={[
              {
                x: fullAudioResult.previewTimeSec,
                y: fullAudioResult.previewTxEnv,
                type: 'scatter',
                mode: 'lines',
                name: 'TX Envelope',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.6 },
              },
              {
                x: fullAudioResult.previewTimeSec,
                y: fullAudioResult.previewChEnv,
                type: 'scatter',
                mode: 'lines',
                name: 'Channel Output Envelope',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.5, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Transmitted vs. Channel-Propagated RF Envelope (Full Recording)' },
              xaxis: { title: { text: 'Time (s)' } },
              yaxis: { title: { text: 'Envelope Amplitude' } },
            }}
          />

          <PlotlyChart
            height={240}
            data={[
              {
                x: fullAudioResult.previewTimeSec,
                y: fullAudioResult.previewErr,
                type: 'scatter',
                mode: 'lines',
                name: 'Error e(t) = rec − orig',
                line: { color: SIGNAL_COLORS.noise, width: 1.5 },
                fill: 'tozeroy',
                fillcolor: SIGNAL_FILLS.noise,
              },
            ]}
            layout={{
              title: { text: `Full-Recording Reconstruction Error [RMSE = ${m.rmse.toFixed(4)}]` },
              xaxis: { title: { text: 'Time (s)' } },
              yaxis: { title: { text: 'Error' } },
            }}
          />
        </div>
      </div>
    );
  }

  if (fullVideoResult) {
    const vm = fullVideoResult.metrics;
    const active =
      fullVideoResult.frames[Math.min(selectedFrameIdx, Math.max(0, fullVideoResult.frames.length - 1))];

    return (
      <div className="space-y-4">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Complete Frame-by-Frame &amp; Aggregate Video Quality Report
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Evaluated across all {vm.processedFrames} frames ({vm.originalResolution}) and
              synchronized A/V streams.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Orig / Rec Duration</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {vm.originalDurationSec.toFixed(2)} / {vm.recoveredDurationSec.toFixed(2)} s
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Frames (Orig / Proc)</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {vm.originalFrameCount} / {vm.processedFrames} (Drop {vm.droppedFrames})
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">FPS / Resolution</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {vm.recoveredFps.toFixed(1)} fps · {vm.recoveredResolution}
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Aggregate PSNR</div>
              <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                {vm.avgPsnrDb.toFixed(2)} dB
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Aggregate SSIM / ρ</div>
              <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
                {vm.avgSsim.toFixed(4)} / {vm.avgCorrelation.toFixed(4)}
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Active Frame / A/V Sync</div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {active ? `${active.psnrDb.toFixed(1)} dB` : '—'} ·{' '}
                {vm.avDurationDiffMs !== null ? `Δ${vm.avDurationDiffMs.toFixed(0)} ms` : 'No Audio'}
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <PlotlyChart
            height={270}
            data={videoTrendTraces}
            layout={{
              title: { text: 'Per-Frame PSNR (dB) & Structural Similarity Across Video Timeline' },
              xaxis: { title: { text: 'Video Timestamp t (s)' } },
              yaxis: { title: { text: 'PSNR (dB) / SSIM×40' } },
            }}
          />

          {active && (
            <PlotlyChart
              height={270}
              data={[
                {
                  y: active.scanOrig,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Original Scanline',
                  line: { color: SIGNAL_COLORS.originalMessage, width: 1.9 },
                },
                {
                  y: active.scanRec,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Recovered Scanline',
                  line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.7, dash: 'dash' },
                },
                {
                  y: active.scanErr,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Scanline Error',
                  line: { color: SIGNAL_COLORS.noise, width: 1.3 },
                },
              ]}
              layout={{
                title: {
                  text: `Frame #${active.index + 1} Scanline Reconstruction (t=${active.timestampSec.toFixed(2)} s)`,
                },
                xaxis: { title: { text: 'Pixel Index' } },
                yaxis: { title: { text: 'Normalized Intensity' } },
              }}
            />
          )}
        </div>
      </div>
    );
  }

  return null;
}
