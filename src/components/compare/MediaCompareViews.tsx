import { useEffect, useMemo, useRef, useState } from 'react';
import { Eye, Film, Pause, Play, SkipBack, SkipForward, Volume2 } from 'lucide-react';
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

interface AudioComparisonPlaybackPanelProps {
  sharedMessage: SharedMessageOutput;
  results: TechniqueComparisonResult[];
  segmentLabel: string;
}

export function AudioComparisonPlaybackPanel({
  sharedMessage,
  results,
  segmentLabel,
}: AudioComparisonPlaybackPanelProps) {
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRefs = useRef<Record<string, HTMLAudioElement | null>>({});

  // Build lossless PCM WAV URLs for the selected baseband segment & each recovered scheme output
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
  }, [trackUrls]);

  const handleTogglePlay = (id: string) => {
    const target = audioRefs.current[id];
    if (!target) return;

    if (playingId === id && !target.paused) {
      target.pause();
      setPlayingId(null);
      return;
    }

    // Pause any other active A/B clip first
    Object.entries(audioRefs.current).forEach(([key, el]) => {
      if (key !== id && el && !el.paused) {
        el.pause();
      }
    });

    target.currentTime = 0;
    void target
      .play()
      .then(() => setPlayingId(id))
      .catch(() => setPlayingId(null));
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
            Listen side-by-side to the original selected audio segment ({segmentLabel}) and each
            modulation receiver&apos;s demodulated audio output
          </p>
        </div>
        <span className="font-mono text-[11px] text-slate-500">
          {(sharedMessage.fs / 1000).toFixed(1)} kHz PCM · {(sharedMessage.samples.length / sharedMessage.fs).toFixed(2)} s clip
        </span>
      </div>

      {/* Original Segment Reference Player */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-300 bg-slate-50 px-3 py-2.5">
        <div className="min-w-0">
          <div className="text-xs font-semibold text-slate-900">
            Original Baseband Segment (Reference m(t))
          </div>
          <div className="font-mono text-[11px] text-slate-600 truncate">
            {segmentLabel} · W = {sharedMessage.bandwidthHz.toFixed(0)} Hz
          </div>
        </div>
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <button
            type="button"
            onClick={() => handleTogglePlay('orig')}
            className="inline-flex items-center gap-1 rounded bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 shrink-0"
          >
            {playingId === 'orig' ? (
              <>
                <Pause className="h-3.5 w-3.5" /> Pause
              </>
            ) : (
              <>
                <Play className="h-3.5 w-3.5" /> Play Original
              </>
            )}
          </button>
          <audio
            ref={(el) => {
              audioRefs.current.orig = el;
            }}
            src={trackUrls.origUrl}
            controls
            onPlay={() => setPlayingId('orig')}
            onPause={() => setPlayingId((p) => (p === 'orig' ? null : p))}
            onEnded={() => setPlayingId((p) => (p === 'orig' ? null : p))}
            className="h-8 w-full sm:w-52"
          />
        </div>
      </div>

      {/* Demodulated Audio Outputs Grid */}
      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        {results.map((res) => {
          const url = trackUrls.schemeUrls[res.id];
          const isPlaying = playingId === res.id;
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
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleTogglePlay(res.id)}
                    className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-50 px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 shrink-0"
                  >
                    {isPlaying ? (
                      <>
                        <Pause className="h-3 w-3" /> Pause
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3" /> Play
                      </>
                    )}
                  </button>
                  <audio
                    ref={(el) => {
                      audioRefs.current[res.id] = el;
                    }}
                    src={url}
                    controls
                    onPlay={() => setPlayingId(res.id)}
                    onPause={() => setPlayingId((p) => (p === res.id ? null : p))}
                    onEnded={() => setPlayingId((p) => (p === res.id ? null : p))}
                    className="h-7 w-full"
                  />
                </div>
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
  scanRow,
  videoObjectUrl,
  bundle,
  results,
}: VideoFrameComparisonPanelProps) {
  const [isStepping, setIsStepping] = useState(false);
  const [showErrorMap, setShowErrorMap] = useState(false);
  const videoElRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (!isStepping || frames.length <= 1) return;
    const timer = window.setInterval(() => {
      onFrameIndexChange((selectedFrameIdx + 1) % frames.length);
    }, 180);
    return () => window.clearInterval(timer);
  }, [isStepping, frames.length, selectedFrameIdx, onFrameIndexChange]);

  const handleSyncVideoToFrame = () => {
    const v = videoElRef.current;
    const activeFrame = frames[selectedFrameIdx];
    if (v && activeFrame) {
      v.currentTime = activeFrame.timestampSec;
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
              Frame #{bundle.frameIndex + 1} / {frames.length} (t = {bundle.timestampSec.toFixed(2)} s ·{' '}
              {bundle.width}×{bundle.height} px grayscale raster modulated across selected schemes)
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onFrameIndexChange((selectedFrameIdx - 1 + frames.length) % frames.length)}
              className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
              aria-label="Previous frame"
            >
              <SkipBack className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setIsStepping((s) => !s)}
              className={`inline-flex items-center gap-1 rounded px-3 py-1.5 text-xs font-semibold ${
                isStepping
                  ? 'bg-rose-600 text-white hover:bg-rose-700'
                  : 'bg-slate-900 text-white hover:bg-slate-800'
              }`}
            >
              {isStepping ? (
                <>
                  <Pause className="h-3.5 w-3.5" /> Pause Video
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" /> Play Reconstructed Video
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => onFrameIndexChange((selectedFrameIdx + 1) % frames.length)}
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

        {/* Uploaded video HTML5 player when present */}
        {videoObjectUrl && (
          <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800">
                Source Video Player ({metadata.fileName})
              </span>
              <button
                type="button"
                onClick={handleSyncVideoToFrame}
                className="rounded border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                Seek Player to Active Frame ({bundle.timestampSec.toFixed(2)}s)
              </button>
            </div>
            <video
              ref={videoElRef}
              src={videoObjectUrl}
              controls
              playsInline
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
