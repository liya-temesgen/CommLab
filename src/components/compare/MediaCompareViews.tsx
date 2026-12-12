import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Eye,
  Film,
  Pause,
  Play,
  RotateCcw,
  SkipBack,
  SkipForward,
  Volume2,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { PlotlyChart } from '../PlotlyChart';
import {
  drawVideoFrameWithOverlay,
  type ExtractedVideoFrameData,
  type ExtractedVideoMetadata,
} from '../../dsp/mediaInputs';
import type { VideoFrameComparisonBundle } from '../../dsp/compareMedia';
import type {
  ModulationSchemeId,
  SharedMessageOutput,
  TechniqueComparisonResult,
} from '../../dsp/modulationComparison';
import { createWavBlobFromMono } from '../../dsp/webAudio';

function toScaledWavUrl(samples: ArrayLike<number>, sampleRate: number, gain = 0.75): string {
  const f32 = new Float32Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const v = samples[i] * gain;
    f32[i] = v > 0.99 ? 0.99 : v < -0.99 ? -0.99 : v;
  }
  const blob = createWavBlobFromMono(f32, sampleRate);
  return URL.createObjectURL(blob);
}

function formatClockSec(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '0.00s';
  if (sec < 60) return `${sec.toFixed(2)}s`;
  const m = Math.floor(sec / 60);
  const s = (sec % 60).toFixed(1).padStart(4, '0');
  return `${m}:${s}`;
}

interface TrackPlaybackState {
  current: number;
  duration: number;
}

interface AudioComparisonPlaybackPanelProps {
  sharedMessage: SharedMessageOutput;
  results: TechniqueComparisonResult[];
  segmentLabel: string;
  segmentStartSec?: number;
  segmentEndSec?: number;
  totalAudioDurationSec?: number;
}

export function AudioComparisonPlaybackPanel({
  sharedMessage,
  results,
  segmentLabel,
  segmentStartSec,
  segmentEndSec,
  totalAudioDurationSec,
}: AudioComparisonPlaybackPanelProps) {
  const [playingId, setPlayingId] = useState<string | null>(null);
  const [progressById, setProgressById] = useState<Record<string, TrackPlaybackState>>({});
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});

  // Build lossless PCM WAV URLs for the full selected baseband segment & each recovered scheme output
  const trackUrls = useMemo(() => {
    const origUrl = toScaledWavUrl(sharedMessage.samples, sharedMessage.fs, 0.75);
    const schemeUrls: Partial<Record<ModulationSchemeId, string>> = {};
    for (const res of results) {
      if (res.recoveredAudio && res.recoveredAudio.length > 0 && res.recoveredAudioRate) {
        schemeUrls[res.id] = toScaledWavUrl(res.recoveredAudio, res.recoveredAudioRate, 0.75);
      }
    }
    return { origUrl, schemeUrls };
  }, [sharedMessage, results]);

  const defaultClipDuration = sharedMessage.samples.length / Math.max(1, sharedMessage.fs);

  // Revoke previous WAV URLs on change / unmount
  useEffect(() => {
    return () => {
      URL.revokeObjectURL(trackUrls.origUrl);
      Object.values(trackUrls.schemeUrls).forEach((u) => {
        if (u) URL.revokeObjectURL(u);
      });
    };
  }, [trackUrls]);

  useEffect(() => {
    setPlayingId(null);
    setProgressById({});
  }, [trackUrls]);

  const handlePlayPauseOrResume = (id: string) => {
    const target = audioRefs.current[id];
    if (!target) return;

    if (playingId === id && !target.paused) {
      target.pause();
      setPlayingId(null);
      return;
    }

    // Pause any other active clip cleanly without resetting its position
    Object.entries(audioRefs.current).forEach(([key, el]) => {
      if (key !== id && el && !el.paused) {
        el.pause();
      }
    });

    const dur = Number.isFinite(target.duration) && target.duration > 0 ? target.duration : defaultClipDuration;
    if (target.ended || target.currentTime >= dur - 0.02) {
      target.currentTime = 0;
    }
    void target
      .play()
      .then(() => setPlayingId(id))
      .catch(() => setPlayingId(null));
  };

  const handleRestartTrack = (id: string) => {
    const target = audioRefs.current[id];
    if (!target) return;

    Object.entries(audioRefs.current).forEach(([key, el]) => {
      if (key !== id && el && !el.paused) {
        el.pause();
      }
    });

    target.currentTime = 0;
    setProgressById((prev) => ({
      ...prev,
      [id]: {
        current: 0,
        duration: prev[id]?.duration ?? defaultClipDuration,
      },
    }));
    void target
      .play()
      .then(() => setPlayingId(id))
      .catch(() => setPlayingId(null));
  };

  const handleScrubTrack = (id: string, nextSec: number) => {
    const target = audioRefs.current[id];
    if (!target) return;
    target.currentTime = nextSec;
    setProgressById((prev) => ({
      ...prev,
      [id]: {
        current: nextSec,
        duration: prev[id]?.duration ?? defaultClipDuration,
      },
    }));
  };

  const renderTrackControls = (id: string, url: string, playLabel: string, darkButton = false) => {
    const isPlaying = playingId === id;
    const prog = progressById[id] ?? { current: 0, duration: defaultClipDuration };
    const maxT = Math.max(0.05, prog.duration || defaultClipDuration);
    const curT = Math.min(maxT, prog.current);
    const hasStarted = curT > 0.02 && curT < maxT - 0.02;

    return (
      <div className="space-y-1.5 w-full">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => handlePlayPauseOrResume(id)}
            className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold shrink-0 ${
              darkButton
                ? 'bg-slate-900 text-white hover:bg-slate-800'
                : 'border border-slate-300 bg-slate-50 text-slate-800 hover:bg-slate-100'
            }`}
          >
            {isPlaying ? (
              <>
                <Pause className="h-3 w-3" /> Pause
              </>
            ) : hasStarted ? (
              <>
                <Play className="h-3 w-3" /> Resume
              </>
            ) : (
              <>
                <Play className="h-3 w-3" /> {playLabel}
              </>
            )}
          </button>
          <button
            type="button"
            onClick={() => handleRestartTrack(id)}
            title="Restart from beginning of selected segment"
            className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100 shrink-0"
          >
            <RotateCcw className="h-3 w-3" /> Restart
          </button>

          <input
            type="range"
            min={0}
            max={maxT}
            step={0.01}
            value={curT}
            onChange={(e) => handleScrubTrack(id, Number(e.target.value))}
            aria-label={`${id} playback progress`}
            className="flex-1 min-w-[90px] accent-blue-600 h-1.5 cursor-pointer"
          />

          <span className="font-mono text-[10px] text-slate-600 tabular-nums shrink-0">
            {formatClockSec(curT)} / {formatClockSec(maxT)}
          </span>
        </div>

        <audio
          ref={(el) => {
            audioRefs.current[id] = el;
          }}
          src={url}
          onLoadedMetadata={(e) => {
            const d = e.currentTarget.duration;
            if (Number.isFinite(d) && d > 0) {
              setProgressById((prev) => ({
                ...prev,
                [id]: { current: prev[id]?.current ?? 0, duration: d },
              }));
            }
          }}
          onTimeUpdate={(e) => {
            const el = e.currentTarget;
            const d = Number.isFinite(el.duration) && el.duration > 0 ? el.duration : defaultClipDuration;
            setProgressById((prev) => ({
              ...prev,
              [id]: { current: el.currentTime, duration: d },
            }));
          }}
          onPlay={() => setPlayingId(id)}
          onPause={() => setPlayingId((p) => (p === id ? null : p))}
          onEnded={() => {
            setPlayingId((p) => (p === id ? null : p));
            setProgressById((prev) => ({
              ...prev,
              [id]: {
                current: prev[id]?.duration ?? defaultClipDuration,
                duration: prev[id]?.duration ?? defaultClipDuration,
              },
            }));
          }}
          className="hidden"
        />
      </div>
    );
  };

  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
        <div>
          <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
            <Volume2 className="h-4 w-4 text-blue-600" />
            Audio A/B Playback &amp; Recovered Signal Quality
          </h2>
          <p className="text-[11px] text-slate-500">
            Complete segment playback ({segmentLabel}) comparing Original Baseband Reference against
            every demodulated receiver output
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] text-slate-600">
          {totalAudioDurationSec !== undefined && (
            <span className="rounded bg-slate-100 px-2 py-0.5">
              File: {totalAudioDurationSec.toFixed(2)} s
            </span>
          )}
          {segmentStartSec !== undefined && segmentEndSec !== undefined && (
            <span className="rounded bg-blue-50 px-2 py-0.5 text-blue-800">
              Window: {segmentStartSec.toFixed(2)}–{segmentEndSec.toFixed(2)} s
            </span>
          )}
          <span>
            {(sharedMessage.fs / 1000).toFixed(1)} kHz PCM · {defaultClipDuration.toFixed(2)} s
          </span>
        </div>
      </div>

      {/* Original Segment Reference Player */}
      <div className="rounded border border-slate-300 bg-slate-50 px-3 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs font-semibold text-slate-900">
            Original Baseband Segment (Reference m(t))
          </div>
          <div className="font-mono text-[11px] text-slate-600 truncate">
            {segmentLabel} · W = {sharedMessage.bandwidthHz.toFixed(0)} Hz
          </div>
        </div>
        {renderTrackControls('orig', trackUrls.origUrl, 'Play Original', true)}
      </div>

      {/* Demodulated Audio Outputs Grid */}
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        {results.map((res) => {
          const url = trackUrls.schemeUrls[res.id];
          return (
            <div
              key={res.id}
              className="rounded border border-slate-200 bg-white p-3 space-y-2"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className="h-2.5 w-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: res.color }}
                  />
                  <div>
                    <div className="text-xs font-semibold text-slate-900">{res.shortName}</div>
                    <div className="text-[11px] text-slate-500">{res.demodulatorUsed}</div>
                  </div>
                </div>
                <div className="text-right font-mono text-[11px] tabular-nums">
                  <div className="font-semibold text-slate-900">
                    SNR {res.metrics.outputSnrDb.toFixed(1)} dB
                  </div>
                  <div className="text-slate-500">
                    RMSE {res.metrics.rmse.toFixed(3)} V · ρ {res.metrics.correlation.toFixed(3)}
                  </div>
                </div>
              </div>

              {url ? (
                renderTrackControls(res.id, url, 'Play Recovered', false)
              ) : (
                <div className="text-[11px] text-slate-400">Generating audio buffer...</div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface RgbaFrameCanvasProps {
  rgba: Uint8ClampedArray;
  width: number;
  height: number;
  scanRow?: number;
  label?: string;
}

function RgbaFrameCanvas({ rgba, width, height, scanRow }: RgbaFrameCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    if (scanRow !== undefined) {
      drawVideoFrameWithOverlay(canvas, width, height, rgba, {
        mode: 'horizontal',
        posIndex: scanRow,
      });
      return;
    }
    drawVideoFrameWithOverlay(canvas, width, height, rgba);
  }, [rgba, width, height, scanRow]);

  return (
    <canvas
      ref={canvasRef}
      className="w-full rounded border border-slate-200 bg-slate-950"
      style={{ aspectRatio: `${width} / ${Math.max(1, height)}`, imageRendering: 'pixelated' }}
    />
  );
}

interface VideoFrameComparisonPanelProps {
  metadata: ExtractedVideoMetadata;
  frames: ExtractedVideoFrameData[];
  selectedFrameIdx: number;
  onFrameIndexChange: (idx: number) => void;
  segmentStartSec: number;
  segmentDurationSec: number;
  totalDurationSec: number;
  scanRow: number;
  videoObjectUrl: string | null;
  bundle: VideoFrameComparisonBundle;
  results: TechniqueComparisonResult[];
}

export function VideoFrameComparisonPanel({
  metadata,
  frames,
  selectedFrameIdx,
  onFrameIndexChange,
  segmentStartSec,
  segmentDurationSec,
  totalDurationSec,
  scanRow,
  videoObjectUrl,
  bundle,
  results,
}: VideoFrameComparisonPanelProps) {
  const [isStepping, setIsStepping] = useState(false);
  const [showErrorMap, setShowErrorMap] = useState(false);
  const [videoTimeSec, setVideoTimeSec] = useState(segmentStartSec);
  const videoElRef = useRef<HTMLVideoElement | null>(null);

  const safeIdx = Math.max(0, Math.min(frames.length - 1, selectedFrameIdx));
  const segmentEndSec = Math.min(totalDurationSec, segmentStartSec + segmentDurationSec);

  // Adaptive frame playback interval matching real timestamp delta in the extracted clip
  const frameStepMs = useMemo(() => {
    if (frames.length <= 1) return 200;
    const span = frames[frames.length - 1].timestampSec - frames[0].timestampSec;
    const avgDtMs = (span / Math.max(1, frames.length - 1)) * 1000;
    return Math.max(90, Math.min(450, Math.round(avgDtMs || 180)));
  }, [frames]);

  // Step reconstructed video frames across the complete selected segment
  useEffect(() => {
    if (!isStepping || frames.length <= 1) return;
    const timer = window.setInterval(() => {
      const next = safeIdx + 1;
      if (next >= frames.length) {
        setIsStepping(false);
        return;
      }
      onFrameIndexChange(next);
    }, frameStepMs);
    return () => window.clearInterval(timer);
  }, [isStepping, frames.length, safeIdx, frameStepMs, onFrameIndexChange]);

  // Sync HTML5 source <video> play/pause and clamp to [segmentStartSec, segmentEndSec]
  useEffect(() => {
    const v = videoElRef.current;
    if (!v || !videoObjectUrl) return;
    if (isStepping) {
      const frameTs = frames[safeIdx]?.timestampSec ?? segmentStartSec;
      if (Math.abs(v.currentTime - frameTs) > 0.35 || v.currentTime < segmentStartSec || v.currentTime >= segmentEndSec) {
        v.currentTime = Math.max(segmentStartSec, Math.min(segmentEndSec - 0.05, frameTs));
      }
      void v.play().catch(() => {
        // Autoplay or video element play guard
      });
    } else if (!v.paused) {
      v.pause();
    }
  }, [isStepping, videoObjectUrl, frames, safeIdx, segmentStartSec, segmentEndSec]);

  // Reset source <video> when segment start/duration changes
  useEffect(() => {
    setIsStepping(false);
    setVideoTimeSec(segmentStartSec);
    if (videoElRef.current) {
      videoElRef.current.pause();
      videoElRef.current.currentTime = segmentStartSec;
    }
  }, [segmentStartSec, segmentDurationSec]);

  const handlePlayPauseResume = () => {
    if (isStepping) {
      setIsStepping(false);
      return;
    }
    if (safeIdx >= frames.length - 1 && frames.length > 1) {
      onFrameIndexChange(0);
      if (videoElRef.current) {
        videoElRef.current.currentTime = segmentStartSec;
      }
    }
    setIsStepping(true);
  };

  const handleRestartSegment = () => {
    onFrameIndexChange(0);
    setVideoTimeSec(segmentStartSec);
    if (videoElRef.current) {
      videoElRef.current.currentTime = segmentStartSec;
    }
    setIsStepping(true);
  };

  const handleScrubFrame = (idx: number) => {
    const clamped = Math.max(0, Math.min(frames.length - 1, idx));
    onFrameIndexChange(clamped);
    const f = frames[clamped];
    if (f) {
      setVideoTimeSec(f.timestampSec);
      if (videoElRef.current) {
        videoElRef.current.currentTime = f.timestampSec;
      }
    }
  };

  const handleSyncVideoToFrame = () => {
    const v = videoElRef.current;
    const activeFrame = frames[safeIdx];
    if (v && activeFrame) {
      v.currentTime = activeFrame.timestampSec;
      setVideoTimeSec(activeFrame.timestampSec);
    }
  };

  const scanlineData = useMemo<Data[]>(() => {
    const firstScheme = results[0];
    const firstRecon = firstScheme ? bundle.reconstructions[firstScheme.id] : undefined;
    if (!firstRecon) return [];
    const pxIndices = firstRecon.origScanline.map((_, x) => x);
    const traces: Data[] = [
      {
        x: pxIndices,
        y: firstRecon.origScanline,
        type: 'scatter',
        mode: 'lines',
        name: 'Original Y(x)',
        line: { color: '#0f172a', width: 2.2, dash: 'dash' },
      },
    ];
    for (const res of results) {
      const r = bundle.reconstructions[res.id];
      if (!r) continue;
      traces.push({
        x: pxIndices,
        y: r.reconScanline,
        type: 'scatter',
        mode: 'lines',
        name: `${res.shortName} (PSNR ${r.psnrDb.toFixed(1)} dB)`,
        line: { color: res.color, width: 1.5 },
      });
    }
    return traces;
  }, [bundle, results]);

  const scanlineLayout: Partial<Layout> = {
    title: {
      text: `Row y=${Math.min(bundle.height - 1, scanRow)} Grayscale Scanline Luminance: Original vs Reconstructed`,
    },
    xaxis: { title: { text: 'Horizontal Pixel Coordinate x' } },
    yaxis: { title: { text: 'Normalized Luminance Y [0..1]' }, range: [-0.05, 1.05] },
    margin: { l: 56, r: 18, t: 40, b: 44 },
    legend: { orientation: 'h', y: -0.22 },
  };

  const hasStarted = safeIdx > 0 && safeIdx < frames.length - 1;

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Film className="h-4 w-4 text-blue-600" />
              Video Frame-to-Signal &amp; Reconstructed Video Comparison
            </h2>
            <p className="text-[11px] text-slate-500">
              Segment {segmentStartSec.toFixed(2)}–{segmentEndSec.toFixed(2)} s (ΔT ={' '}
              {segmentDurationSec.toFixed(2)} s of {totalDurationSec.toFixed(2)} s) · Frame{' '}
              {safeIdx + 1}/{frames.length} (t = {bundle.timestampSec.toFixed(2)} s · {bundle.width}×
              {bundle.height} px)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => handleScrubFrame((safeIdx - 1 + frames.length) % Math.max(1, frames.length))}
              className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
              aria-label="Previous frame"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={handlePlayPauseResume}
              className={`inline-flex items-center gap-1 rounded px-3 py-1.5 text-xs font-semibold ${
                isStepping
                  ? 'bg-rose-600 text-white hover:bg-rose-700'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              {isStepping ? (
                <>
                  <Pause className="h-3.5 w-3.5" /> Pause
                </>
              ) : hasStarted ? (
                <>
                  <Play className="h-3.5 w-3.5" /> Resume
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" /> Play Segment
                </>
              )}
            </button>
            <button
              type="button"
              onClick={handleRestartSegment}
              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
            >
              <RotateCcw className="h-3.5 w-3.5" /> Restart
            </button>
            <button
              type="button"
              onClick={() => handleScrubFrame((safeIdx + 1) % Math.max(1, frames.length))}
              className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
              aria-label="Next frame"
            >
              <SkipForward className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setShowErrorMap((e) => !e)}
              className={`inline-flex items-center gap-1 rounded border px-2.5 py-1.5 text-xs font-medium ${
                showErrorMap
                  ? 'border-amber-600 bg-amber-50 text-amber-900'
                  : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Eye className="h-3.5 w-3.5" />
              {showErrorMap ? 'Showing Error Heatmap (3×)' : 'Show Pixel Error Map'}
            </button>
          </div>
        </div>

        {/* Segment Playback Progress Scrubber */}
        <div className="rounded border border-slate-200 bg-slate-50/80 px-3 py-2 flex flex-wrap items-center gap-3">
          <span className="font-mono text-[11px] font-semibold text-slate-700 tabular-nums">
            Segment Progress
          </span>
          <input
            type="range"
            min={0}
            max={Math.max(0, frames.length - 1)}
            step={1}
            value={safeIdx}
            onChange={(e) => {
              setIsStepping(false);
              handleScrubFrame(Number(e.target.value));
            }}
            aria-label="Video segment frame progress"
            className="flex-1 min-w-[140px] accent-blue-600 h-1.5 cursor-pointer"
          />
          <span className="font-mono text-[11px] text-slate-600 tabular-nums">
            {formatClockSec(Math.max(0, bundle.timestampSec - segmentStartSec))} /{' '}
            {formatClockSec(segmentDurationSec)} · Frame {safeIdx + 1}/{frames.length}
          </span>
        </div>

        {/* Uploaded video HTML5 player when present */}
        {videoObjectUrl && (
          <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800">
                Source Video Player ({metadata.fileName}) · Bounded to [{segmentStartSec.toFixed(2)}s –{' '}
                {segmentEndSec.toFixed(2)}s]
              </span>
              <div className="flex items-center gap-2">
                <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                  Player t = {videoTimeSec.toFixed(2)}s
                </span>
                <button
                  type="button"
                  onClick={handleSyncVideoToFrame}
                  className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  Seek to Active Frame ({bundle.timestampSec.toFixed(2)}s)
                </button>
              </div>
            </div>
            <video
              ref={videoElRef}
              src={videoObjectUrl}
              controls
              playsInline
              onTimeUpdate={(e) => {
                const v = e.currentTarget;
                setVideoTimeSec(v.currentTime);
                if (v.currentTime >= segmentEndSec - 0.02) {
                  v.pause();
                  v.currentTime = segmentStartSec;
                  setIsStepping(false);
                } else if (v.currentTime < segmentStartSec - 0.05) {
                  v.currentTime = segmentStartSec;
                }
              }}
              className="max-h-48 w-full rounded bg-black object-contain"
            />
          </div>
        )}

        {/* Frame Grid: Original Grayscale + Reconstructed per modulation scheme */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {/* Original Reference Frame */}
          <div className="rounded border border-slate-300 bg-slate-50/70 p-2.5 space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="font-semibold text-slate-900">Original Grayscale Frame</span>
              <span className="font-mono text-[11px] text-slate-600">
                Ref · y={Math.min(bundle.height - 1, scanRow)}
              </span>
            </div>
            <RgbaFrameCanvas
              rgba={bundle.originalGrayRgba}
              width={bundle.width}
              height={bundle.height}
              scanRow={Math.min(bundle.height - 1, scanRow)}
            />
            <div className="text-[11px] text-slate-600">
              Normalized luminance Y ∈ [0, 1] · Cyan line indicates active 1D scanline row
            </div>
          </div>

          {results.map((res) => {
            const recon = bundle.reconstructions[res.id];
            if (!recon) return null;
            return (
              <div
                key={res.id}
                className="rounded border border-slate-200 bg-white p-2.5 space-y-2"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="flex items-center gap-1.5 font-semibold text-slate-900">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: res.color }}
                    />
                    {res.shortName}
                  </span>
                  <span className="font-mono text-[11px] font-semibold text-blue-700 tabular-nums">
                    PSNR {recon.psnrDb.toFixed(1)} dB
                  </span>
                </div>

                <RgbaFrameCanvas
                  rgba={showErrorMap ? recon.errorRgba : recon.reconstructedRgba}
                  width={bundle.width}
                  height={bundle.height}
                />

                <div className="grid grid-cols-3 gap-1 font-mono text-[10px] text-slate-600 tabular-nums">
                  <div>SNR: {recon.outputSnrDb.toFixed(1)} dB</div>
                  <div>RMSE: {recon.rmse.toFixed(3)}</div>
                  <div>ρ: {recon.correlation.toFixed(3)}</div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Scanline waveform comparison */}
        <PlotlyChart data={scanlineData} layout={scanlineLayout} height={260} />
      </div>
    </div>
  );
}
