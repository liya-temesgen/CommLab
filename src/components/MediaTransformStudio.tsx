import { useEffect, useRef, useState } from 'react';
import type { Data } from 'plotly.js';
import { Pause, Play, RefreshCw, SkipBack, SkipForward } from 'lucide-react';
import { ControlSlider } from './ControlSlider';
import { PlotlyChart } from './PlotlyChart';
import {
  drawVideoFrameWithOverlay,
  type AudioChannelChoice,
  type ExtractedVideoFrameData,
  type ExtractedVideoMetadata,
  type MultiChannelAudioData,
  type VideoComponentChoice,
} from '../dsp/mediaInputs';
import {
  processFullAudioCTFT,
  processFullAudioHilbert,
  processFullVideoCTFT,
  processFullVideoHilbert,
  type AudioCTFTTransformResult,
  type AudioHilbertProcessedMode,
  type AudioHilbertTransformResult,
  type AudioSpectralFilterMode,
  type FullVideoCTFTResult,
  type FullVideoHilbertResult,
} from '../dsp/mediaTransforms';
import { SIGNAL_COLORS } from '../dsp/signalColors';

interface MediaTransformStudioProps {
  mode: 'ctft' | 'hilbert';
  mediaType: 'audio' | 'video';
  audioData: MultiChannelAudioData;
  audioChannel: AudioChannelChoice;
  preserveStereo: boolean;
  videoMeta: ExtractedVideoMetadata;
  videoFrames: ExtractedVideoFrameData[];
  videoComponent: VideoComponentChoice;
  scanRow: number;
}

export function MediaTransformStudio({
  mode,
  mediaType,
  audioData,
  audioChannel,
  preserveStereo,
  videoMeta,
  videoFrames,
  videoComponent,
  scanRow,
}: MediaTransformStudioProps) {
  // Audio CTFT state
  const [audioFilterMode, setAudioFilterMode] = useState<AudioSpectralFilterMode>('none');
  const [audioLowCutHz, setAudioLowCutHz] = useState(1400);
  const [audioHighCutHz, setAudioHighCutHz] = useState(4200);
  const [audioCtftRes, setAudioCtftRes] = useState<AudioCTFTTransformResult | null>(null);
  const [audioCtftOrigUrl, setAudioCtftOrigUrl] = useState<string | null>(null);
  const [audioCtftRecUrl, setAudioCtftRecUrl] = useState<string | null>(null);

  // Audio Hilbert state
  const [hilbertMode, setHilbertMode] = useState<AudioHilbertProcessedMode>('inverse-hilbert');
  const [ssbShiftHz, setSsbShiftHz] = useState(320);
  const [audioHilbRes, setAudioHilbRes] = useState<AudioHilbertTransformResult | null>(null);
  const [audioHilbOrigUrl, setAudioHilbOrigUrl] = useState<string | null>(null);
  const [audioHilbQuadUrl, setAudioHilbQuadUrl] = useState<string | null>(null);
  const [audioHilbRecUrl, setAudioHilbRecUrl] = useState<string | null>(null);

  // Video CTFT state
  const [videoFilterType, setVideoFilterType] = useState<'none' | 'lowpass' | 'highpass'>('none');
  const [videoCutoffFrac, setVideoCutoffFrac] = useState(0.42);
  const [videoCtftRes, setVideoCtftRes] = useState<FullVideoCTFTResult | null>(null);

  // Video Hilbert state
  const [videoHilbRes, setVideoHilbRes] = useState<FullVideoHilbertResult | null>(null);
  const [videoHilbLayer, setVideoHilbLayer] = useState<'quadrature' | 'envelope'>('quadrature');

  // Common progress / error / sequence playback state
  const [progress, setProgress] = useState<{ pct: number; detail: string } | null>(null);
  const [procError, setProcError] = useState<string | null>(null);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [seqIdx, setSeqIdx] = useState(0);
  const [isPlayingSeq, setIsPlayingSeq] = useState(false);

  const origVidCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const midVidCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recVidCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const audioOrigRef = useRef<HTMLAudioElement | null>(null);
  const audioMidRef = useRef<HTMLAudioElement | null>(null);
  const audioRecRef = useRef<HTMLAudioElement | null>(null);

  const pauseOthers = (activeEl: HTMLAudioElement | null) => {
    [audioOrigRef.current, audioMidRef.current, audioRecRef.current].forEach((el) => {
      if (el && el !== activeEl && !el.paused) el.pause();
    });
  };

  // Run Full Audio CTFT + IFFT
  useEffect(() => {
    if (mediaType !== 'audio' || mode !== 'ctft') return;
    const controller = new AbortController();
    let uOrig: string | null = null;
    let uRec: string | null = null;
    const timer = window.setTimeout(() => {
      setProcError(null);
      setProgress({ pct: 0, detail: 'Running full-duration Audio CTFT & Inverse FFT…' });
      void processFullAudioCTFT(audioData, audioChannel, {
        filterMode: audioFilterMode,
        cutoffLowHz: audioLowCutHz,
        cutoffHighHz: audioHighCutHz,
        preserveStereo,
        yieldToUi: true,
        abortSignal: controller.signal,
        onProgress: (pct, detail) => {
          if (!controller.signal.aborted) setProgress({ pct, detail });
        },
      })
        .then((res) => {
          if (controller.signal.aborted) return;
          uOrig = URL.createObjectURL(res.originalWavBlob);
          uRec = URL.createObjectURL(res.reconstructedWavBlob);
          setAudioCtftOrigUrl(uOrig);
          setAudioCtftRecUrl(uRec);
          setAudioCtftRes(res);
          setProgress(null);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setProcError(err instanceof Error ? err.message : 'Audio CTFT processing failed.');
          setProgress(null);
        });
    }, 80);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (uOrig) URL.revokeObjectURL(uOrig);
      if (uRec) URL.revokeObjectURL(uRec);
    };
  }, [
    mediaType,
    mode,
    audioData,
    audioChannel,
    preserveStereo,
    audioFilterMode,
    audioLowCutHz,
    audioHighCutHz,
    refreshNonce,
  ]);

  // Run Full Audio Hilbert Transform (3 audio outputs)
  useEffect(() => {
    if (mediaType !== 'audio' || mode !== 'hilbert') return;
    const controller = new AbortController();
    let uOrig: string | null = null;
    let uQuad: string | null = null;
    let uRec: string | null = null;
    const timer = window.setTimeout(() => {
      setProcError(null);
      setProgress({ pct: 0, detail: 'Computing full-duration Audio Hilbert Transform…' });
      void processFullAudioHilbert(audioData, audioChannel, {
        processedMode: hilbertMode,
        ssbShiftHz,
        preserveStereo,
        yieldToUi: true,
        abortSignal: controller.signal,
        onProgress: (pct, detail) => {
          if (!controller.signal.aborted) setProgress({ pct, detail });
        },
      })
        .then((res) => {
          if (controller.signal.aborted) return;
          uOrig = URL.createObjectURL(res.originalWavBlob);
          uQuad = URL.createObjectURL(res.hilbertWavBlob);
          uRec = URL.createObjectURL(res.reconstructedWavBlob);
          setAudioHilbOrigUrl(uOrig);
          setAudioHilbQuadUrl(uQuad);
          setAudioHilbRecUrl(uRec);
          setAudioHilbRes(res);
          setProgress(null);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setProcError(err instanceof Error ? err.message : 'Audio Hilbert processing failed.');
          setProgress(null);
        });
    }, 80);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (uOrig) URL.revokeObjectURL(uOrig);
      if (uQuad) URL.revokeObjectURL(uQuad);
      if (uRec) URL.revokeObjectURL(uRec);
    };
  }, [
    mediaType,
    mode,
    audioData,
    audioChannel,
    preserveStereo,
    hilbertMode,
    ssbShiftHz,
    refreshNonce,
  ]);

  // Run Full Video 2D CTFT + IFFT
  useEffect(() => {
    if (mediaType !== 'video' || mode !== 'ctft' || videoFrames.length === 0) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setProcError(null);
      setProgress({ pct: 0, detail: 'Computing frame-by-frame 2D FFT & Inverse CTFT…' });
      void processFullVideoCTFT(videoFrames, videoMeta, {
        component: videoComponent,
        filterType: videoFilterType,
        cutoffFraction: videoCutoffFrac,
        yieldToUi: true,
        abortSignal: controller.signal,
        onProgress: (pct, detail) => {
          if (!controller.signal.aborted) setProgress({ pct, detail });
        },
      })
        .then((res) => {
          if (controller.signal.aborted) return;
          setVideoCtftRes(res);
          setProgress(null);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setProcError(err instanceof Error ? err.message : 'Video 2D CTFT processing failed.');
          setProgress(null);
        });
    }, 100);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    mediaType,
    mode,
    videoFrames,
    videoMeta,
    videoComponent,
    videoFilterType,
    videoCutoffFrac,
    refreshNonce,
  ]);

  // Run Full Video Hilbert Transform
  useEffect(() => {
    if (mediaType !== 'video' || mode !== 'hilbert' || videoFrames.length === 0) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setProcError(null);
      setProgress({ pct: 0, detail: 'Computing frame-by-frame Video Hilbert Transform…' });
      void processFullVideoHilbert(videoFrames, videoMeta, {
        component: videoComponent,
        scanRow,
        yieldToUi: true,
        abortSignal: controller.signal,
        onProgress: (pct, detail) => {
          if (!controller.signal.aborted) setProgress({ pct, detail });
        },
      })
        .then((res) => {
          if (controller.signal.aborted) return;
          setVideoHilbRes(res);
          setProgress(null);
        })
        .catch((err) => {
          if (controller.signal.aborted) return;
          setProcError(err instanceof Error ? err.message : 'Video Hilbert processing failed.');
          setProgress(null);
        });
    }, 100);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [mediaType, mode, videoFrames, videoMeta, videoComponent, scanRow, refreshNonce]);

  // Synchronized full-sequence video player playback timer (respects source FPS)
  useEffect(() => {
    if (mediaType !== 'video' || !isPlayingSeq || videoFrames.length < 2) return;
    const fps = Math.max(
      2,
      Math.min(24, videoMeta.targetFps ?? videoFrames.length / Math.max(0.2, videoMeta.durationSec))
    );
    const intervalMs = Math.round(1000 / fps);
    const id = window.setInterval(() => {
      setSeqIdx((prev) => (prev + 1) % videoFrames.length);
    }, intervalMs);
    return () => window.clearInterval(id);
  }, [mediaType, isPlayingSeq, videoFrames.length, videoMeta]);

  useEffect(() => {
    setSeqIdx((prev) => Math.min(prev, Math.max(0, videoFrames.length - 1)));
  }, [videoFrames.length]);

  // Render active video frame canvases
  const clampedSeqIdx = Math.min(seqIdx, Math.max(0, videoFrames.length - 1));
  const activeOrigFrame = videoFrames[clampedSeqIdx];

  useEffect(() => {
    if (mediaType !== 'video' || !activeOrigFrame) return;
    drawVideoFrameWithOverlay(
      origVidCanvasRef.current,
      activeOrigFrame.width,
      activeOrigFrame.height,
      activeOrigFrame.rgba
    );

    if (mode === 'ctft' && videoCtftRes && videoCtftRes.frames[clampedSeqIdx]) {
      const f = videoCtftRes.frames[clampedSeqIdx];
      drawVideoFrameWithOverlay(midVidCanvasRef.current, f.width, f.height, f.spectrumRgba);
      drawVideoFrameWithOverlay(recVidCanvasRef.current, f.width, f.height, f.reconstructedRgba);
    } else if (mode === 'hilbert' && videoHilbRes && videoHilbRes.frames[clampedSeqIdx]) {
      const f = videoHilbRes.frames[clampedSeqIdx];
      drawVideoFrameWithOverlay(
        midVidCanvasRef.current,
        f.width,
        f.height,
        videoHilbLayer === 'quadrature' ? f.hilbertVisualRgba : f.envelopeVisualRgba
      );
      drawVideoFrameWithOverlay(recVidCanvasRef.current, f.width, f.height, f.reconstructedRgba);
    }
  }, [mediaType, mode, activeOrigFrame, videoCtftRes, videoHilbRes, clampedSeqIdx, videoHilbLayer]);

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-4 shadow-[var(--card-shadow)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            {mediaType === 'audio'
              ? mode === 'ctft'
                ? 'Full-Duration Audio CTFT & Inverse Transform Audio Output'
                : 'Full-Duration Audio Hilbert Transform & Analytic Signal Outputs'
              : mode === 'ctft'
                ? 'Full-Sequence Video 2D Fourier Transform & Reconstructed Video Player'
                : 'Full-Sequence Video Hilbert Transform & Reconstructed Video Player'}
          </h3>
          <p className="text-[11px] text-slate-600 dark:text-slate-400">
            {mediaType === 'audio'
              ? `Processes entire ${audioData.durationSec.toFixed(2)} s audio recording at fs = ${audioData.sampleRate.toLocaleString()} Hz with zero truncation.`
              : `Processes all ${videoFrames.length} frames across full ${videoMeta.durationSec.toFixed(2)} s duration, preserving frame order and timestamps.`}
          </p>
        </div>

        <button
          type="button"
          onClick={() => setRefreshNonce((n) => n + 1)}
          className="flex items-center gap-1 rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B]"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Recompute
        </button>
      </div>

      {progress && (
        <div className="rounded border border-blue-200 dark:border-sky-400/30 bg-blue-50 dark:bg-sky-500/12 px-3 py-2 text-xs text-blue-900 dark:text-sky-200 space-y-1">
          <div className="flex items-center justify-between font-medium">
            <span>{progress.detail}</span>
            <span className="font-mono tabular-nums">{progress.pct}%</span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-blue-200 dark:bg-sky-500/25">
            <div
              className="h-full bg-blue-600 transition-all"
              style={{ width: `${progress.pct}%` }}
            />
          </div>
        </div>
      )}

      {procError && (
        <div className="rounded border border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 px-3 py-2 text-xs text-rose-800 dark:text-rose-300">
          {procError}
        </div>
      )}

      {/* ==================== AUDIO CTFT + IFFT ==================== */}
      {mediaType === 'audio' && mode === 'ctft' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 md:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                Frequency-Domain Filter (Applied Before IFFT)
              </label>
              <select
                value={audioFilterMode}
                onChange={(e) => setAudioFilterMode(e.target.value as AudioSpectralFilterMode)}
                className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2.5 py-1.5 text-xs"
              >
                <option value="none">Identity All-Pass (Exact IFFT Reconstruction)</option>
                <option value="lowpass">Low-Pass Filter (Below f_c)</option>
                <option value="highpass">High-Pass Filter (Above f_c)</option>
                <option value="bandpass">Band-Pass Filter [f_low, f_high]</option>
                <option value="notch">Band-Stop / Notch Filter [f_low, f_high]</option>
              </select>
            </div>
            {audioFilterMode !== 'none' && (
              <ControlSlider
                label={
                  audioFilterMode === 'bandpass' || audioFilterMode === 'notch'
                    ? 'Low Cutoff (f_low)'
                    : 'Cutoff Frequency (f_c)'
                }
                value={audioLowCutHz}
                min={150}
                max={6000}
                step={50}
                unit="Hz"
                decimals={0}
                onChange={setAudioLowCutHz}
              />
            )}
            {(audioFilterMode === 'bandpass' || audioFilterMode === 'notch') && (
              <ControlSlider
                label="High Cutoff (f_high)"
                value={Math.max(audioLowCutHz + 200, audioHighCutHz)}
                min={Math.max(350, audioLowCutHz + 200)}
                max={12000}
                step={100}
                unit="Hz"
                decimals={0}
                onChange={setAudioHighCutHz}
              />
            )}
          </div>

          {audioCtftRes && (
            <>
              <div className="rounded border border-cyan-200 dark:border-cyan-400/30 bg-cyan-50/70 dark:bg-cyan-500/15 px-3 py-2 text-xs text-cyan-950 dark:text-cyan-100">
                {audioCtftRes.fftCtftRelationNote}
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-6">
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Sampling Freq (fs)</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {audioCtftRes.sampleRate.toLocaleString()} Hz
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Freq Resolution (Δf)</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {audioCtftRes.frequencyResolutionHz.toFixed(2)} Hz
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">BW Before → After</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {audioCtftRes.bandwidthBeforeHz.toFixed(0)} → {audioCtftRes.bandwidthAfterHz.toFixed(0)} Hz
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Preserved Duration</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {audioCtftRes.durationSec.toFixed(2)} s
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">IFFT SNR</div>
                  <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    {audioCtftRes.snrDb.toFixed(1)} dB
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Correlation ρ</div>
                  <div className="font-mono text-xs font-semibold text-blue-700 dark:text-sky-300">
                    {audioCtftRes.correlation.toFixed(4)}
                  </div>
                </div>
              </div>

              {/* Separate Audio Players for Original and Reconstructed Audio */}
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    1. Original Audio ({audioCtftRes.durationSec.toFixed(2)} s @ {audioCtftRes.sampleRate} Hz)
                  </div>
                  {audioCtftOrigUrl && (
                    <audio
                      ref={audioOrigRef}
                      controls
                      src={audioCtftOrigUrl}
                      onPlay={() => pauseOthers(audioOrigRef.current)}
                      className="h-9 w-full"
                    />
                  )}
                </div>
                <div className="rounded-md border border-blue-200 dark:border-sky-400/30 bg-blue-50/50 dark:bg-sky-500/12 p-3 space-y-2">
                  <div className="text-xs font-semibold text-blue-900 dark:text-sky-200">
                    2. Inverse Fourier Transform Reconstructed Audio (Full {audioCtftRes.durationSec.toFixed(2)} s)
                  </div>
                  {audioCtftRecUrl && (
                    <audio
                      ref={audioRecRef}
                      controls
                      src={audioCtftRecUrl}
                      onPlay={() => pauseOthers(audioRecRef.current)}
                      className="h-9 w-full"
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <PlotlyChart
                  data={[
                    {
                      x: audioCtftRes.previewTimeSec,
                      y: audioCtftRes.previewOrig,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Original Audio x(t)',
                      line: { color: SIGNAL_COLORS.originalMessage, width: 1.5 },
                    },
                    {
                      x: audioCtftRes.previewTimeSec,
                      y: audioCtftRes.previewRec,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'IFFT Reconstructed Audio',
                      line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.4, dash: 'dash' },
                    },
                  ]}
                  layout={{
                    title: { text: 'Audio Waveform Before & After CTFT → Filter → IFFT' },
                    xaxis: { title: { text: 'Time t (s)' } },
                    yaxis: { title: { text: 'Amplitude' } },
                  }}
                  height={250}
                />
                <PlotlyChart
                  data={[
                    {
                      x: audioCtftRes.spectrumBefore.freqsSingle,
                      y: audioCtftRes.spectrumBefore.dbSingle,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Original Spectrum |X(f)| (dB)',
                      line: { color: SIGNAL_COLORS.originalMessage, width: 1.5 },
                    },
                    {
                      x: audioCtftRes.spectrumAfter.freqsSingle,
                      y: audioCtftRes.spectrumAfter.dbSingle,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Reconstructed Spectrum (dB)',
                      line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.5 },
                    },
                  ]}
                  layout={{
                    title: { text: 'Audio Frequency Spectrum Before & After Processing' },
                    xaxis: {
                      title: { text: 'Frequency f (Hz)' },
                      range: [0, Math.min(8000, audioCtftRes.sampleRate / 2)],
                    },
                    yaxis: { title: { text: 'Magnitude (dB)' }, range: [-100, 5] },
                  }}
                  height={250}
                />
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== AUDIO HILBERT TRANSFORM ==================== */}
      {mediaType === 'audio' && mode === 'hilbert' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                Processed / Reconstructed Audio Output Mode
              </label>
              <select
                value={hilbertMode}
                onChange={(e) => setHilbertMode(e.target.value as AudioHilbertProcessedMode)}
                className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2.5 py-1.5 text-xs"
              >
                <option value="inverse-hilbert">Exact Inverse Hilbert Reconstruction (−H&#123;H&#123;x(t)&#125;&#125;)</option>
                <option value="envelope-am">Analytic Envelope |z(t)| = √(x² + H&#123;x&#125;²)</option>
                <option value="ssb-shift">Analytic Single-Sideband Frequency Shift Re&#123;z(t)e^(j2πΔft)&#125;</option>
              </select>
            </div>
            {hilbertMode === 'ssb-shift' && (
              <ControlSlider
                label="Analytic SSB Frequency Shift (Δf)"
                value={ssbShiftHz}
                min={-600}
                max={800}
                step={20}
                unit="Hz"
                decimals={0}
                onChange={setSsbShiftHz}
              />
            )}
          </div>

          {audioHilbRes && (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Preserved Duration</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {audioHilbRes.durationSec.toFixed(2)} s
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Sample Rate</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {audioHilbRes.sampleRate.toLocaleString()} Hz
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Quadrature Orthogonality</div>
                  <div className="font-mono text-xs font-semibold text-teal-700 dark:text-teal-300">
                    {audioHilbRes.quadratureOrthogonality.toFixed(4)}
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Output SNR</div>
                  <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    {audioHilbRes.snrReconstructionDb.toFixed(1)} dB
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Correlation ρ</div>
                  <div className="font-mono text-xs font-semibold text-blue-700 dark:text-sky-300">
                    {audioHilbRes.correlationReconstruction.toFixed(4)}
                  </div>
                </div>
              </div>

              {/* Three separate full-duration audio players */}
              <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    1. Original Audio x(t)
                  </div>
                  {audioHilbOrigUrl && (
                    <audio
                      ref={audioOrigRef}
                      controls
                      src={audioHilbOrigUrl}
                      onPlay={() => pauseOthers(audioOrigRef.current)}
                      className="h-9 w-full"
                    />
                  )}
                </div>
                <div className="rounded-md border border-teal-200 dark:border-teal-400/30 bg-teal-50/50 dark:bg-teal-500/12 p-3 space-y-2">
                  <div className="text-xs font-semibold text-teal-900 dark:text-teal-200">
                    2. Hilbert-Transformed Audio H&#123;x(t)&#125;
                  </div>
                  {audioHilbQuadUrl && (
                    <audio
                      ref={audioMidRef}
                      controls
                      src={audioHilbQuadUrl}
                      onPlay={() => pauseOthers(audioMidRef.current)}
                      className="h-9 w-full"
                    />
                  )}
                </div>
                <div className="rounded-md border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50/50 dark:bg-emerald-500/12 p-3 space-y-2">
                  <div className="text-xs font-semibold text-emerald-900 dark:text-emerald-200">
                    3. Reconstructed / Processed Audio
                  </div>
                  {audioHilbRecUrl && (
                    <audio
                      ref={audioRecRef}
                      controls
                      src={audioHilbRecUrl}
                      onPlay={() => pauseOthers(audioRecRef.current)}
                      className="h-9 w-full"
                    />
                  )}
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <PlotlyChart
                  data={[
                    {
                      x: audioHilbRes.previewTimeSec,
                      y: audioHilbRes.previewOrig,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'In-Phase x(t)',
                      line: { color: SIGNAL_COLORS.originalMessage, width: 1.4 },
                    },
                    {
                      x: audioHilbRes.previewTimeSec,
                      y: audioHilbRes.previewHilbert,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Quadrature H{x(t)}',
                      line: { color: SIGNAL_COLORS.localOscillator, width: 1.4 },
                    },
                    {
                      x: audioHilbRes.previewTimeSec,
                      y: audioHilbRes.previewEnvelope,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Envelope |z(t)|',
                      line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
                    },
                  ]}
                  layout={{
                    title: { text: 'Audio Analytic Signal Components (x, H{x}, |z|)' },
                    xaxis: { title: { text: 'Time t (s)' } },
                    yaxis: { title: { text: 'Amplitude' } },
                  }}
                  height={250}
                />
                <PlotlyChart
                  data={[
                    {
                      x: audioHilbRes.spectrumOrig.freqsSingle,
                      y: audioHilbRes.spectrumOrig.dbSingle,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Original |X(f)| (dB)',
                      line: { color: SIGNAL_COLORS.originalMessage, width: 1.5 },
                    },
                    {
                      x: audioHilbRes.spectrumHilbert.freqsSingle,
                      y: audioHilbRes.spectrumHilbert.dbSingle,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Hilbert |H(f)| (dB)',
                      line: { color: SIGNAL_COLORS.localOscillator, width: 1.4, dash: 'dot' },
                    },
                    {
                      x: audioHilbRes.spectrumRec.freqsSingle,
                      y: audioHilbRes.spectrumRec.dbSingle,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Processed Spectrum (dB)',
                      line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.5 },
                    },
                  ]}
                  layout={{
                    title: { text: 'Audio Spectra: Original vs. Hilbert vs. Processed' },
                    xaxis: {
                      title: { text: 'Frequency f (Hz)' },
                      range: [0, Math.min(8000, audioHilbRes.sampleRate / 2)],
                    },
                    yaxis: { title: { text: 'Magnitude (dB)' }, range: [-100, 5] },
                  }}
                  height={250}
                />
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== VIDEO 2D CTFT + IFFT ==================== */}
      {mediaType === 'video' && mode === 'ctft' && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                2D Spatial Frequency Filter
              </label>
              <select
                value={videoFilterType}
                onChange={(e) =>
                  setVideoFilterType(e.target.value as 'none' | 'lowpass' | 'highpass')
                }
                className="w-full rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2.5 py-1.5 text-xs"
              >
                <option value="none">All-Pass (Exact 2D IFFT Video Reconstruction)</option>
                <option value="lowpass">2D Spatial Low-Pass (Blur / Bandwidth Limit)</option>
                <option value="highpass">2D Spatial High-Pass (Edge / Detail Extraction)</option>
              </select>
            </div>
            {videoFilterType !== 'none' && (
              <ControlSlider
                label="Normalized Cutoff Radius"
                value={videoCutoffFrac}
                min={0.05}
                max={0.95}
                step={0.05}
                unit="×Nyq"
                decimals={2}
                onChange={setVideoCutoffFrac}
              />
            )}
          </div>

          {videoCtftRes && activeOrigFrame && (
            <>
              <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5">
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Video Duration / Frames</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {videoCtftRes.durationSec.toFixed(2)} s · {videoCtftRes.frameCount} frames
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Resolution &amp; Channel</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {videoCtftRes.resolution} ({videoComponent.toUpperCase()})
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Avg PSNR</div>
                  <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    {videoCtftRes.avgPsnrDb.toFixed(2)} dB
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Avg SSIM</div>
                  <div className="font-mono text-xs font-semibold text-blue-700 dark:text-sky-300">
                    {videoCtftRes.avgSsim.toFixed(4)}
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">Avg RMSE</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {videoCtftRes.avgRmse.toFixed(3)}
                  </div>
                </div>
              </div>

              {/* Synchronized Sequence Video Player Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-3 py-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setSeqIdx(
                        clampedSeqIdx > 0 ? clampedSeqIdx - 1 : Math.max(0, videoFrames.length - 1)
                      )
                    }
                    className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <SkipBack className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsPlayingSeq((v) => !v)}
                    className="flex items-center gap-1 rounded bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                  >
                    {isPlayingSeq ? (
                      <Pause className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    {isPlayingSeq ? 'Pause Reconstructed Video' : 'Play Reconstructed Video'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSeqIdx((clampedSeqIdx + 1) % Math.max(1, videoFrames.length))}
                    className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex flex-1 min-w-[200px] items-center gap-2">
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, videoFrames.length - 1)}
                    value={clampedSeqIdx}
                    onChange={(e) => setSeqIdx(Number(e.target.value))}
                    className="lab-slider flex-1"
                  />
                  <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                    Frame {clampedSeqIdx + 1}/{videoFrames.length} · t ={' '}
                    {activeOrigFrame.timestampSec.toFixed(2)} s
                  </span>
                </div>
              </div>

              {/* Three Synchronized Video Canvases */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                    Original Frame #{clampedSeqIdx + 1}
                  </div>
                  <canvas
                    ref={origVidCanvasRef}
                    className="w-full max-h-52 rounded border border-slate-200 dark:border-slate-700/60 bg-slate-900 object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                </div>
                <div className="rounded-md border border-cyan-200 dark:border-cyan-400/30 bg-cyan-50/40 dark:bg-cyan-500/10 p-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-cyan-900 dark:text-cyan-200">
                    2D FFT Centered Log-Magnitude |F(u,v)|
                  </div>
                  <canvas
                    ref={midVidCanvasRef}
                    className="w-full max-h-52 rounded border border-cyan-200 dark:border-cyan-400/30 bg-slate-950 object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                </div>
                <div className="rounded-md border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50/40 dark:bg-emerald-500/10 p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px] font-semibold text-emerald-900 dark:text-emerald-200">
                    <span>2D IFFT Reconstructed Frame</span>
                    {videoCtftRes.frames[clampedSeqIdx] && (
                      <span className="font-mono">
                        {videoCtftRes.frames[clampedSeqIdx].psnrDb.toFixed(1)} dB
                      </span>
                    )}
                  </div>
                  <canvas
                    ref={recVidCanvasRef}
                    className="w-full max-h-52 rounded border border-emerald-200 dark:border-emerald-400/30 bg-slate-900 object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ==================== VIDEO HILBERT TRANSFORM ==================== */}
      {mediaType === 'video' && mode === 'hilbert' && (
        <div className="space-y-4">
          {videoHilbRes && activeOrigFrame && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    Transformed Display:
                  </span>
                  <div className="flex items-center gap-1 rounded bg-slate-200/70 dark:bg-slate-800/80 p-0.5">
                    <button
                      type="button"
                      onClick={() => setVideoHilbLayer('quadrature')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        videoHilbLayer === 'quadrature'
                          ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Quadrature H&#123;frame&#125;
                    </button>
                    <button
                      type="button"
                      onClick={() => setVideoHilbLayer('envelope')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        videoHilbLayer === 'envelope'
                          ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Analytic Envelope |z|
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3 font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums">
                  <span>Frames: {videoHilbRes.frameCount}</span>
                  <span>Duration: {videoHilbRes.durationSec.toFixed(2)} s</span>
                  <span>Avg PSNR: {videoHilbRes.avgPsnrDb.toFixed(1)} dB</span>
                  <span>Avg SSIM: {videoHilbRes.avgSsim.toFixed(4)}</span>
                </div>
              </div>

              {/* Synchronized Sequence Video Player Controls */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-3 py-2">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setSeqIdx(
                        clampedSeqIdx > 0 ? clampedSeqIdx - 1 : Math.max(0, videoFrames.length - 1)
                      )
                    }
                    className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <SkipBack className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsPlayingSeq((v) => !v)}
                    className="flex items-center gap-1 rounded bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800"
                  >
                    {isPlayingSeq ? (
                      <Pause className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                    {isPlayingSeq ? 'Pause Hilbert Video' : 'Play Hilbert Reconstructed Video'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setSeqIdx((clampedSeqIdx + 1) % Math.max(1, videoFrames.length))}
                    className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] p-1.5 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    <SkipForward className="h-3.5 w-3.5" />
                  </button>
                </div>

                <div className="flex flex-1 min-w-[200px] items-center gap-2">
                  <input
                    type="range"
                    min={0}
                    max={Math.max(0, videoFrames.length - 1)}
                    value={clampedSeqIdx}
                    onChange={(e) => setSeqIdx(Number(e.target.value))}
                    className="lab-slider flex-1"
                  />
                  <span className="font-mono text-[11px] text-slate-700 dark:text-slate-300 tabular-nums whitespace-nowrap">
                    Frame {clampedSeqIdx + 1}/{videoFrames.length} · t ={' '}
                    {activeOrigFrame.timestampSec.toFixed(2)} s
                  </span>
                </div>
              </div>

              {/* Three Synchronized Video Canvases */}
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                    Original Frame #{clampedSeqIdx + 1}
                  </div>
                  <canvas
                    ref={origVidCanvasRef}
                    className="w-full max-h-52 rounded border border-slate-200 dark:border-slate-700/60 bg-slate-900 object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                </div>
                <div className="rounded-md border border-teal-200 dark:border-teal-400/30 bg-teal-50/40 dark:bg-teal-500/10 p-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-teal-900 dark:text-teal-200">
                    {videoHilbLayer === 'quadrature'
                      ? 'Hilbert Quadrature H{frame}'
                      : 'Analytic Envelope |z|'}
                  </div>
                  <canvas
                    ref={midVidCanvasRef}
                    className="w-full max-h-52 rounded border border-teal-200 dark:border-teal-400/30 bg-slate-950 object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                </div>
                <div className="rounded-md border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50/40 dark:bg-emerald-500/10 p-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-emerald-900 dark:text-emerald-200">
                    Hilbert-Reconstructed Frame (mean − H&#123;H&#123;x&#125;&#125;)
                  </div>
                  <canvas
                    ref={recVidCanvasRef}
                    className="w-full max-h-52 rounded border border-emerald-200 dark:border-emerald-400/30 bg-slate-900 object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                </div>
              </div>

              {videoHilbRes.frames[clampedSeqIdx] && (
                <PlotlyChart
                  data={
                    [
                      {
                        x: videoHilbRes.frames[clampedSeqIdx].scanOrig.map((_, i) => i),
                        y: videoHilbRes.frames[clampedSeqIdx].scanOrig,
                        type: 'scatter',
                        mode: 'lines',
                        name: 'Original Scanline x(u)',
                        line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
                      },
                      {
                        x: videoHilbRes.frames[clampedSeqIdx].scanHilbert.map((_, i) => i),
                        y: videoHilbRes.frames[clampedSeqIdx].scanHilbert,
                        type: 'scatter',
                        mode: 'lines',
                        name: 'Hilbert Transform H{x(u)}',
                        line: { color: SIGNAL_COLORS.localOscillator, width: 1.7 },
                      },
                      {
                        x: videoHilbRes.frames[clampedSeqIdx].scanRec.map((_, i) => i),
                        y: videoHilbRes.frames[clampedSeqIdx].scanRec,
                        type: 'scatter',
                        mode: 'lines',
                        name: 'Reconstructed mean − H{H{x}}',
                        line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.7, dash: 'dash' },
                      },
                    ] satisfies Data[]
                  }
                  layout={{
                    title: {
                      text: `Scanline Row y=${scanRow} Hilbert Transform & Reconstruction (Frame #${clampedSeqIdx + 1})`,
                    },
                    xaxis: { title: { text: 'Pixel Column x' } },
                    yaxis: { title: { text: 'Normalized Amplitude' } },
                  }}
                  height={240}
                />
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}
