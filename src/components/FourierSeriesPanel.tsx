import { useEffect, useMemo, useRef, useState } from 'react';
import type { Data } from 'plotly.js';
import { FlaskConical, RotateCcw } from 'lucide-react';
import { ControlSlider } from './ControlSlider';
import { InputSourceSelector, type LabInputSource } from './MediaInputPanel';
import { PlotlyChart } from './PlotlyChart';
import {
  computeFourierSeries,
  computeSampledFourierSeries,
  DEFAULT_FOURIER_SERIES_PARAMS,
  reconstructVideoFrameFourierSeries,
  type FourierSeriesParams,
  type FourierSeriesSignalType,
  type FourierSeriesSymmetry,
} from '../dsp/fourierSeries';
import {
  drawVideoFrameWithOverlay,
  extractFrameScanline,
  type AudioChannelChoice,
  type ExtractedVideoFrameData,
  type MultiChannelAudioData,
  type VideoComponentChoice,
  type VideoExtractionMode,
} from '../dsp/mediaInputs';
import { extractPeriodicAudioSegment } from '../dsp/mediaTransforms';
import { SIGNAL_COLORS, SIGNAL_FILLS } from '../dsp/signalColors';

interface FourierSeriesPanelProps {
  activeInputSource?: LabInputSource;
  onInputSourceChange?: (next: LabInputSource) => void;
  audioData?: MultiChannelAudioData;
  audioChannel?: AudioChannelChoice;
  onAudioChannelChange?: (ch: AudioChannelChoice) => void;
  audioStartSec?: number;
  onAudioStartSecChange?: (v: number) => void;
  videoFrames?: ExtractedVideoFrameData[];
  selectedFrameIdx?: number;
  onFrameIdxChange?: (idx: number) => void;
  videoComponent?: VideoComponentChoice;
  onVideoComponentChange?: (c: VideoComponentChoice) => void;
  scanPosition?: number;
  onScanPositionChange?: (pos: number) => void;
  extractionMode?: VideoExtractionMode;
}

const FS_SIGNAL_OPTIONS: { id: FourierSeriesSignalType; label: string }[] = [
  { id: 'square', label: 'Square Wave (50%)' },
  { id: 'rectangular', label: 'Periodic Rectangular Pulse' },
  { id: 'triangle', label: 'Triangular Wave' },
  { id: 'sawtooth', label: 'Sawtooth Wave' },
  { id: 'sine', label: 'Sinusoidal (sin)' },
  { id: 'cosine', label: 'Sinusoidal (cos)' },
  { id: 'half-rectified', label: 'Half-Wave Rectified Sine' },
  { id: 'full-rectified', label: 'Full-Wave Rectified Sine' },
];

const SYMMETRY_OPTIONS: { id: FourierSeriesSymmetry; label: string }[] = [
  { id: 'standard', label: 'Standard' },
  { id: 'even', label: 'Even Symmetry (bn → 0)' },
  { id: 'odd', label: 'Odd Symmetry (an → 0)' },
];

const HARMONIC_PALETTE = [
  '#2563eb',
  '#0d9488',
  '#ea580c',
  '#0e7490',
  '#4f46e5',
  '#b45309',
];

export function FourierSeriesPanel({
  activeInputSource = 'math',
  onInputSourceChange,
  audioData,
  audioChannel = 'left',
  onAudioChannelChange,
  audioStartSec = 0.2,
  onAudioStartSecChange,
  videoFrames,
  selectedFrameIdx = 0,
  onFrameIdxChange,
  videoComponent = 'luminance',
  onVideoComponentChange,
  scanPosition = 68,
  onScanPositionChange,
  extractionMode = 'horizontal',
}: FourierSeriesPanelProps) {
  const [params, setParams] = useState<FourierSeriesParams>(DEFAULT_FOURIER_SERIES_PARAMS);
  const [seriesView, setSeriesView] = useState<'trig' | 'complex'>('trig');
  const [showErrorPlot, setShowErrorPlot] = useState(true);
  const [audioCycles, setAudioCycles] = useState(2);

  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const recCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const effectiveSource: LabInputSource =
    activeInputSource === 'audio' && audioData
      ? 'audio'
      : activeInputSource === 'video' && videoFrames && videoFrames.length > 0
        ? 'video'
        : 'math';

  // Audio periodic segment extraction
  const audioPeriodicSeg = useMemo(() => {
    if (effectiveSource !== 'audio' || !audioData) return null;
    return extractPeriodicAudioSegment(audioData, audioChannel, audioStartSec, audioCycles);
  }, [effectiveSource, audioData, audioChannel, audioStartSec, audioCycles]);

  // Video active frame + 2D row-wise Fourier Series reconstruction + 1D scanline
  const activeVideoFrame = useMemo(() => {
    if (effectiveSource !== 'video' || !videoFrames || videoFrames.length === 0) return null;
    return videoFrames[Math.min(selectedFrameIdx, videoFrames.length - 1)] ?? videoFrames[0];
  }, [effectiveSource, videoFrames, selectedFrameIdx]);

  const videoScanOrientation = extractionMode === 'vertical' ? 'vertical' : 'horizontal';
  const clampedScanPos = useMemo(() => {
    if (!activeVideoFrame) return 0;
    const maxPos =
      videoScanOrientation === 'horizontal'
        ? activeVideoFrame.height - 1
        : activeVideoFrame.width - 1;
    return Math.max(0, Math.min(maxPos, scanPosition));
  }, [activeVideoFrame, videoScanOrientation, scanPosition]);

  const videoFrameFS = useMemo(() => {
    if (!activeVideoFrame) return null;
    return reconstructVideoFrameFourierSeries(
      activeVideoFrame.rgba,
      activeVideoFrame.width,
      activeVideoFrame.height,
      videoComponent,
      params.numHarmonics
    );
  }, [activeVideoFrame, videoComponent, params.numHarmonics]);

  const videoScanline = useMemo(() => {
    if (!activeVideoFrame) return null;
    return extractFrameScanline(
      activeVideoFrame,
      videoScanOrientation,
      clampedScanPos,
      videoComponent,
      false
    );
  }, [activeVideoFrame, videoScanOrientation, clampedScanPos, videoComponent]);

  useEffect(() => {
    if (effectiveSource !== 'video' || !activeVideoFrame || !videoFrameFS) return;
    const overlay = { mode: videoScanOrientation, posIndex: clampedScanPos } as const;
    drawVideoFrameWithOverlay(
      origCanvasRef.current,
      activeVideoFrame.width,
      activeVideoFrame.height,
      activeVideoFrame.rgba,
      overlay
    );
    drawVideoFrameWithOverlay(
      recCanvasRef.current,
      videoFrameFS.width,
      videoFrameFS.height,
      videoFrameFS.reconstructedRgba,
      overlay
    );
  }, [effectiveSource, activeVideoFrame, videoFrameFS, videoScanOrientation, clampedScanPos]);

  const fsResult = useMemo(() => {
    if (effectiveSource === 'audio' && audioPeriodicSeg) {
      return computeSampledFourierSeries(
        audioPeriodicSeg.segment,
        audioPeriodicSeg.segmentDurationSec,
        params.numHarmonics,
        audioPeriodicSeg.startSec
      );
    }
    if (effectiveSource === 'video' && videoScanline) {
      return computeSampledFourierSeries(
        videoScanline.signal,
        1.0,
        params.numHarmonics,
        0
      );
    }
    return computeFourierSeries(params);
  }, [effectiveSource, audioPeriodicSeg, videoScanline, params]);

  const T0 = 1 / Math.max(0.1, params.fundamentalFreqHz);

  const updateParam = <K extends keyof FourierSeriesParams>(
    key: K,
    val: FourierSeriesParams[K]
  ) => {
    setParams((prev) => ({ ...prev, [key]: val }));
  };

  const xDomainLabel =
    effectiveSource === 'video'
      ? 'Normalized Scan Coordinate u'
      : 'Time t (s)';
  const freqDomainLabel =
    effectiveSource === 'video'
      ? 'Spatial Harmonic Order n (cycles/scan)'
      : 'Harmonic Frequency n·f₀ (Hz)';
  const ampUnitLabel = effectiveSource === 'video' ? 'Intensity' : 'V';

  // Plot 1: Original vs Reconstructed periodic signal
  const reconTraces: Data[] = [
    {
      x: fsResult.t,
      y: fsResult.original,
      type: 'scatter',
      mode: 'lines',
      name:
        effectiveSource === 'audio'
          ? 'Extracted Periodic Audio Segment'
          : effectiveSource === 'video'
            ? 'Original Frame Scanline'
            : 'Original Periodic x(t)',
      line: { color: SIGNAL_COLORS.originalMessage, width: 2.2 },
    },
    {
      x: fsResult.t,
      y:
        seriesView === 'trig'
          ? fsResult.reconstructedTrig
          : fsResult.reconstructedComplex,
      type: 'scatter',
      mode: 'lines',
      name:
        seriesView === 'trig'
          ? `Trig Reconstruction x_${params.numHarmonics}(t)`
          : `Complex Exp Reconstruction x_${params.numHarmonics}(t)`,
      line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.0, dash: 'dash' },
    },
  ];

  // Plot 2: Individual harmonic components
  const harmonicTraces: Data[] = fsResult.individualHarmonics.map((h, idx) => ({
    x: fsResult.t,
    y: h.y,
    type: 'scatter',
    mode: 'lines',
    name:
      effectiveSource === 'video'
        ? `n=${h.n} (${h.freqHz.toFixed(0)} cyc)`
        : `n=${h.n} (${h.freqHz.toFixed(1)} Hz)`,
    line: { color: HARMONIC_PALETTE[idx % HARMONIC_PALETTE.length], width: 1.5 },
  }));

  // Plot 3: Reconstruction Error e_N(t) = x(t) - x_N(t)
  const errorTraces: Data[] = [
    {
      x: fsResult.t,
      y: fsResult.errorSignal,
      type: 'scatter',
      mode: 'lines',
      name: 'Error e_N(t) = x(t) − x_N(t)',
      line: { color: SIGNAL_COLORS.noise, width: 1.6 },
      fill: 'tozeroy',
      fillcolor: SIGNAL_FILLS.noise,
    },
  ];

  const barWidth = Math.max(0.12, fsResult.fundamentalFreqHz * 0.26);

  // Plot 4: Harmonic Magnitude Spectrum (Complex |Cn| two-sided or Trig |An|)
  const magSpectrumTraces: Data[] =
    seriesView === 'complex'
      ? [
          {
            x: fsResult.complexSpectrum.map((b) => b.freqHz),
            y: fsResult.complexSpectrum.map((b) => b.magnitude),
            type: 'bar',
            name: '|C_n| (Two-Sided)',
            marker: { color: SIGNAL_COLORS.transmittedSignal },
            width: barWidth,
          },
        ]
      : [
          {
            x: fsResult.coefficients.map((c) => c.freqHz),
            y: fsResult.coefficients.map((c) => c.trigMag),
            type: 'bar',
            name: 'Harmonic Amplitude √(a_n² + b_n²)',
            marker: { color: SIGNAL_COLORS.ifSignal },
            width: barWidth,
          },
        ];

  // Plot 5: Harmonic Phase Spectrum
  const phaseSpectrumTraces: Data[] =
    seriesView === 'complex'
      ? [
          {
            x: fsResult.complexSpectrum.map((b) => b.freqHz),
            y: fsResult.complexSpectrum.map((b) => b.phaseDeg),
            type: 'scatter',
            mode: 'markers',
            name: '∠C_n (deg)',
            marker: { color: SIGNAL_COLORS.localOscillator, size: 7 },
          },
        ]
      : [
          {
            x: fsResult.coefficients.map((c) => c.freqHz),
            y: fsResult.coefficients.map((c) => c.trigPhaseDeg),
            type: 'scatter',
            mode: 'markers',
            name: 'Phase −atan2(b_n, a_n) (deg)',
            marker: { color: SIGNAL_COLORS.localOscillator, size: 7 },
          },
        ];

  // Plot 6: Effect of increasing/decreasing number of harmonics N (Convergence & Gibbs)
  const convergenceTraces: Data[] = [
    {
      x: fsResult.convergenceCurve.map((p) => p.nHarmonics),
      y: fsResult.convergenceCurve.map((p) => p.rmse),
      type: 'scatter',
      mode: 'lines+markers',
      name: `Reconstruction RMSE (${ampUnitLabel})`,
      line: { color: SIGNAL_COLORS.noise, width: 2 },
      marker: { size: 6 },
    },
    {
      x: fsResult.convergenceCurve.map((p) => p.nHarmonics),
      y: fsResult.convergenceCurve.map((p) => p.maxOvershootPct),
      type: 'scatter',
      mode: 'lines+markers',
      name: 'Overshoot (% of span)',
      yaxis: 'y2',
      line: { color: SIGNAL_COLORS.channelOutput, width: 1.8, dash: 'dash' },
      marker: { size: 5 },
    },
  ];

  const presets = [
    {
      label: 'Gibbs: Square N=5',
      apply: () => {
        onInputSourceChange?.('math');
        setParams({
          ...DEFAULT_FOURIER_SERIES_PARAMS,
          signalType: 'square',
          fundamentalFreqHz: 2,
          amplitude: 1,
          numHarmonics: 5,
          symmetry: 'odd',
          cyclesToPlot: 2,
        });
      },
    },
    {
      label: 'Gibbs: Square N=45 (~9%)',
      apply: () => {
        onInputSourceChange?.('math');
        setParams({
          ...DEFAULT_FOURIER_SERIES_PARAMS,
          signalType: 'square',
          fundamentalFreqHz: 2,
          amplitude: 1,
          numHarmonics: 45,
          symmetry: 'odd',
          cyclesToPlot: 2,
        });
      },
    },
    {
      label: 'Rect Pulse (20% Duty)',
      apply: () => {
        onInputSourceChange?.('math');
        setParams({
          ...DEFAULT_FOURIER_SERIES_PARAMS,
          signalType: 'rectangular',
          fundamentalFreqHz: 2,
          amplitude: 2,
          dutyCycle: 0.2,
          numHarmonics: 20,
          symmetry: 'even',
          cyclesToPlot: 2,
        });
      },
    },
    {
      label: 'Triangle (Fast 1/n² Decay)',
      apply: () => {
        onInputSourceChange?.('math');
        setParams({
          ...DEFAULT_FOURIER_SERIES_PARAMS,
          signalType: 'triangle',
          fundamentalFreqHz: 2,
          amplitude: 1,
          numHarmonics: 7,
          symmetry: 'even',
          cyclesToPlot: 2,
        });
      },
    },
    {
      label: 'Sawtooth (All Harmonics)',
      apply: () => {
        onInputSourceChange?.('math');
        setParams({
          ...DEFAULT_FOURIER_SERIES_PARAMS,
          signalType: 'sawtooth',
          fundamentalFreqHz: 2,
          amplitude: 1,
          numHarmonics: 15,
          symmetry: 'odd',
          cyclesToPlot: 2,
        });
      },
    },
  ];

  return (
    <div className="space-y-5">
      {/* Mode & Equations Banner */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Fourier Series Synthesis &amp; Harmonic Decomposition
              {effectiveSource === 'audio'
                ? ' — Audio Periodic Segment'
                : effectiveSource === 'video'
                  ? ' — Video Frame Luminance / RGB'
                  : ' — Periodic Signals'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Computes real trigonometric (<span className="font-mono">a₀, aₙ, bₙ</span>) and complex
              exponential (<span className="font-mono">Cₙ</span>) coefficients over fundamental period{' '}
              <span className="font-mono">T₀ = 1/f₀</span>.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onInputSourceChange && (
              <div className="w-full sm:w-auto">
                <InputSourceSelector
                  value={effectiveSource}
                  onChange={onInputSourceChange}
                  compact
                />
              </div>
            )}
            <div className="flex items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-0.5">
              <button
                type="button"
                onClick={() => setSeriesView('trig')}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  seriesView === 'trig'
                    ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Trigonometric (aₙ, bₙ)
              </button>
              <button
                type="button"
                onClick={() => setSeriesView('complex')}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  seriesView === 'complex'
                    ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Complex Exponential (Cₙ)
              </button>
            </div>
            <button
              type="button"
              onClick={() => setParams(DEFAULT_FOURIER_SERIES_PARAMS)}
              className="flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B]"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset
            </button>
          </div>
        </div>

        {/* Periodic Extension Context Banner for Audio / Video */}
        {effectiveSource === 'audio' && audioPeriodicSeg && (
          <div className="rounded-md border border-cyan-200 dark:border-cyan-400/30 bg-cyan-50/70 dark:bg-cyan-500/15 px-3 py-2 text-xs text-cyan-950 dark:text-cyan-100 leading-relaxed">
            <strong>Periodic Extension Note:</strong> {audioPeriodicSeg.periodicExtensionNote}
          </div>
        )}
        {effectiveSource === 'video' && activeVideoFrame && (
          <div className="rounded-md border border-cyan-200 dark:border-cyan-400/30 bg-cyan-50/70 dark:bg-cyan-500/15 px-3 py-2 text-xs text-cyan-950 dark:text-cyan-100 leading-relaxed">
            <strong>Video Frame Fourier Series:</strong> Fourier Series applies to periodic functions or
            periodic extensions of bounded intervals. Each row/scanline across Frame #
            {activeVideoFrame.index + 1} ({activeVideoFrame.width}×{activeVideoFrame.height} px,{' '}
            {videoComponent.toUpperCase()}) is decomposed into discrete spatial harmonics{' '}
            <span className="font-mono">n = 1..{params.numHarmonics}</span> and synthesized back into a
            reconstructed frame.
          </div>
        )}

        {/* Presets for Gibbs Phenomenon & Symmetry (math mode) */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 dark:border-slate-700/50 pt-2.5">
          <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1">
            <FlaskConical className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
            Experiments:
          </span>
          {presets.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={p.apply}
              className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2.5 py-1 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-blue-400 dark:hover:border-sky-400/70 hover:bg-blue-50/60 dark:hover:bg-sky-500/15 hover:text-blue-800 dark:hover:text-sky-200 transition-colors"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {/* Controls + Main Charts */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left Fourier Series Controls */}
        <div className="space-y-4 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 xl:col-span-4 shadow-[var(--card-shadow)]">
          {effectiveSource === 'math' && (
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor="fs-signal-select"
                  className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block"
                >
                  Periodic Signal Type
                </label>
                <select
                  id="fs-signal-select"
                  value={params.signalType}
                  onChange={(e) =>
                    updateParam('signalType', e.target.value as FourierSeriesSignalType)
                  }
                  className="w-full rounded-md border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-blue-600 dark:focus:border-sky-400 focus:outline-none"
                >
                  {FS_SIGNAL_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="fs-symmetry-select"
                  className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block"
                >
                  Signal Symmetry
                </label>
                <select
                  id="fs-symmetry-select"
                  value={params.symmetry}
                  onChange={(e) =>
                    updateParam('symmetry', e.target.value as FourierSeriesSymmetry)
                  }
                  className="w-full rounded-md border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-3 py-2 text-xs font-medium text-slate-900 dark:text-slate-100 focus:border-blue-600 dark:focus:border-sky-400 focus:outline-none"
                >
                  {SYMMETRY_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>
            </>
          )}

          {effectiveSource === 'audio' && audioData && (
            <div className="space-y-3">
              <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5 text-[11px] text-slate-700 dark:text-slate-300">
                <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">{audioData.fileName}</div>
                <div className="font-mono mt-0.5">
                  fs = {audioData.sampleRate.toLocaleString()} Hz · Duration{' '}
                  {audioData.durationSec.toFixed(2)} s
                </div>
              </div>

              {onAudioChannelChange && (
                <div className="grid grid-cols-3 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
                  {(['mono', 'left', 'right'] as AudioChannelChoice[]).map((ch) => (
                    <button
                      key={ch}
                      type="button"
                      disabled={ch === 'right' && audioData.channels < 2}
                      onClick={() => onAudioChannelChange(ch)}
                      className={`rounded px-2 py-1 text-xs font-semibold capitalize disabled:opacity-40 ${
                        audioChannel === ch
                          ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                      }`}
                    >
                      {ch}
                    </button>
                  ))}
                </div>
              )}

              {onAudioStartSecChange && (
                <ControlSlider
                  label="Segment Start Time"
                  value={audioStartSec}
                  min={0}
                  max={Math.max(0.05, Number((audioData.durationSec - 0.05).toFixed(2)))}
                  step={0.01}
                  unit="s"
                  decimals={2}
                  onChange={onAudioStartSecChange}
                />
              )}

              <ControlSlider
                label="Pitch Cycles Extracted"
                value={audioCycles}
                min={1}
                max={4}
                step={1}
                unit="cycles"
                decimals={0}
                helperText="Autocorrelation aligns segment length to fundamental T₀"
                onChange={(v) => setAudioCycles(Math.round(v))}
              />
            </div>
          )}

          {effectiveSource === 'video' && activeVideoFrame && videoFrames && (
            <div className="space-y-3">
              {onFrameIdxChange && (
                <ControlSlider
                  label="Selected Video Frame"
                  value={selectedFrameIdx + 1}
                  min={1}
                  max={Math.max(1, videoFrames.length)}
                  step={1}
                  unit={`/${videoFrames.length}`}
                  decimals={0}
                  helperText={`Timestamp t = ${activeVideoFrame.timestampSec.toFixed(2)} s`}
                  onChange={(v) =>
                    onFrameIdxChange(Math.max(0, Math.min(videoFrames.length - 1, Math.round(v) - 1)))
                  }
                />
              )}

              {onVideoComponentChange && (
                <div>
                  <div className="mb-1 text-[11px] font-medium text-slate-600 dark:text-slate-400">
                    Frame Component for Reconstruction
                  </div>
                  <div className="grid grid-cols-5 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
                    {(
                      [
                        ['luminance', 'Y'],
                        ['red', 'R'],
                        ['green', 'G'],
                        ['blue', 'B'],
                        ['rgb', 'RGB'],
                      ] as const
                    ).map(([comp, label]) => (
                      <button
                        key={comp}
                        type="button"
                        onClick={() => onVideoComponentChange(comp)}
                        className={`rounded px-1.5 py-1 text-[11px] font-semibold ${
                          videoComponent === comp
                            ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                            : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {onScanPositionChange && (
                <ControlSlider
                  label={
                    videoScanOrientation === 'horizontal'
                      ? 'Inspected Scanline Row (y)'
                      : 'Inspected Scanline Column (x)'
                  }
                  value={clampedScanPos}
                  min={0}
                  max={
                    videoScanOrientation === 'horizontal'
                      ? Math.max(1, activeVideoFrame.height - 1)
                      : Math.max(1, activeVideoFrame.width - 1)
                  }
                  step={1}
                  unit="px"
                  decimals={0}
                  onChange={(v) => onScanPositionChange(Math.round(v))}
                />
              )}
            </div>
          )}

          <ControlSlider
            label="Number of Harmonics (N)"
            value={params.numHarmonics}
            min={1}
            max={effectiveSource === 'video' ? 75 : 60}
            step={1}
            unit="harmonics"
            decimals={0}
            helperText="Increase N to observe harmonic convergence & Gibbs overshoot"
            onChange={(v) => updateParam('numHarmonics', Math.round(v))}
          />

          {effectiveSource === 'math' && (
            <>
              <ControlSlider
                label="Fundamental Frequency (f₀)"
                value={params.fundamentalFreqHz}
                min={0.5}
                max={10}
                step={0.25}
                unit="Hz"
                decimals={2}
                helperText={`ω₀ = ${(2 * Math.PI * params.fundamentalFreqHz).toFixed(2)} rad/s`}
                onChange={(v) => updateParam('fundamentalFreqHz', v)}
              />

              <ControlSlider
                label="Fundamental Period (T₀ = 1/f₀)"
                value={T0}
                min={0.1}
                max={2.0}
                step={0.05}
                unit="s"
                decimals={3}
                onChange={(t0Val) =>
                  updateParam('fundamentalFreqHz', Number((1 / Math.max(0.1, t0Val)).toFixed(3)))
                }
              />

              <ControlSlider
                label="Signal Amplitude (A)"
                value={params.amplitude}
                min={0.2}
                max={5.0}
                step={0.1}
                unit="V"
                decimals={2}
                onChange={(v) => updateParam('amplitude', v)}
              />

              {params.signalType === 'rectangular' && (
                <ControlSlider
                  label="Duty Cycle (D = τ/T₀)"
                  value={params.dutyCycle * 100}
                  min={5}
                  max={95}
                  step={5}
                  unit="%"
                  decimals={0}
                  helperText={`DC average a₀/2 = ${(params.amplitude * params.dutyCycle + params.dcOffset).toFixed(3)} V`}
                  onChange={(pct) => updateParam('dutyCycle', pct / 100)}
                />
              )}

              <ControlSlider
                label="DC Offset"
                value={params.dcOffset}
                min={-2.0}
                max={2.0}
                step={0.1}
                unit="V"
                decimals={2}
                onChange={(v) => updateParam('dcOffset', v)}
              />

              <ControlSlider
                label="Periods Displayed"
                value={params.cyclesToPlot}
                min={1}
                max={4}
                step={1}
                unit="T₀"
                decimals={0}
                onChange={(v) => updateParam('cyclesToPlot', v)}
              />
            </>
          )}

          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={showErrorPlot}
              onChange={(e) => setShowErrorPlot(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
            />
            <span>Show Reconstruction Error Plot e_N(t)</span>
          </label>
        </div>

        {/* Right Charts & Metrics */}
        <div className="space-y-4 xl:col-span-8">
          {/* Quantitative Readouts */}
          <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 sm:grid-cols-5 shadow-[var(--card-shadow)]">
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">DC Term (a₀/2 = C₀)</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {fsResult.c0.toFixed(4)} {ampUnitLabel}
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {effectiveSource === 'video' ? 'Frame Spatial Harmonics' : 'Fundamental (f₀ / T₀)'}
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {effectiveSource === 'video'
                  ? `N = ${params.numHarmonics} cyc/row`
                  : `${fsResult.fundamentalFreqHz.toFixed(1)} Hz / ${(
                      fsResult.fundamentalPeriodSec * 1000
                    ).toFixed(1)} ms`}
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Reconstruction RMSE</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {fsResult.rmse.toFixed(4)} {ampUnitLabel}
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">Max |Error|</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {fsResult.maxAbsError.toFixed(4)} {ampUnitLabel}
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {effectiveSource === 'video' && videoFrameFS ? 'Frame PSNR' : 'Gibbs Overshoot'}
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
                {effectiveSource === 'video' && videoFrameFS
                  ? `${videoFrameFS.psnrDb.toFixed(2)} dB`
                  : fsResult.isDiscontinuous
                    ? `${fsResult.gibbsOvershootPct.toFixed(2)}%`
                    : `${fsResult.gibbsOvershootPct.toFixed(2)}%`}
              </div>
            </div>
          </div>

          {/* Video Frame Side-by-Side Fourier Series Reconstruction */}
          {effectiveSource === 'video' && activeVideoFrame && videoFrameFS && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-900 dark:text-slate-100">
                  2D Frame Fourier Series Harmonic Reconstruction — Frame #{activeVideoFrame.index + 1} (N ={' '}
                  {videoFrameFS.numHarmonics} Harmonics, {videoComponent.toUpperCase()})
                </span>
                <span className="font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                  Frame MSE = {videoFrameFS.mse.toFixed(2)} · RMSE = {videoFrameFS.rmse.toFixed(2)} · PSNR ={' '}
                  {videoFrameFS.psnrDb.toFixed(2)} dB
                </span>
              </div>
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Original Frame #{activeVideoFrame.index + 1} (t ={' '}
                    {activeVideoFrame.timestampSec.toFixed(2)} s)
                  </div>
                  <canvas
                    ref={origCanvasRef}
                    className="w-full max-h-56 rounded border border-slate-200 dark:border-slate-700/60 bg-slate-900 object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                </div>
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Fourier Series Reconstructed Frame (N = {videoFrameFS.numHarmonics} harmonics)
                  </div>
                  <canvas
                    ref={recCanvasRef}
                    className="w-full max-h-56 rounded border border-slate-200 dark:border-slate-700/60 bg-slate-900 object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                </div>
              </div>
            </div>
          )}

          <PlotlyChart
            data={reconTraces}
            layout={{
              title: {
                text: `Original Signal vs. Fourier Series Reconstruction (N = ${params.numHarmonics})`,
              },
              xaxis: { title: { text: xDomainLabel } },
              yaxis: { title: { text: `Amplitude (${ampUnitLabel})` } },
            }}
            height={300}
          />

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <PlotlyChart
              data={harmonicTraces}
              layout={{
                title: { text: 'Individual Harmonic Components (First 6 Harmonics)' },
                xaxis: { title: { text: xDomainLabel } },
                yaxis: { title: { text: `Amplitude (${ampUnitLabel})` } },
              }}
              height={260}
            />
            {showErrorPlot ? (
              <PlotlyChart
                data={errorTraces}
                layout={{
                  title: {
                    text: `Reconstruction Error e_N(t) = x(t) − x_N(t) [RMSE = ${fsResult.rmse.toFixed(4)} ${ampUnitLabel}]`,
                  },
                  xaxis: { title: { text: xDomainLabel } },
                  yaxis: { title: { text: `Error (${ampUnitLabel})` } },
                }}
                height={260}
              />
            ) : (
              <PlotlyChart
                data={convergenceTraces}
                layout={{
                  title: { text: 'Effect of Harmonic Count N on RMSE & Overshoot' },
                  xaxis: { title: { text: 'Number of Harmonics N' } },
                  yaxis: { title: { text: `RMSE (${ampUnitLabel})` } },
                  yaxis2: {
                    title: { text: 'Overshoot (%)' },
                    overlaying: 'y',
                    side: 'right',
                  },
                }}
                height={260}
              />
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <PlotlyChart
              data={magSpectrumTraces}
              layout={{
                title: {
                  text:
                    seriesView === 'complex'
                      ? 'Complex Harmonic Magnitude Spectrum |C_n| (n = −N..+N)'
                      : 'Trigonometric Harmonic Magnitude Spectrum √(a_n² + b_n²)',
                },
                xaxis: { title: { text: freqDomainLabel } },
                yaxis: { title: { text: `Magnitude (${ampUnitLabel})` }, rangemode: 'tozero' },
              }}
              height={260}
            />
            <PlotlyChart
              data={phaseSpectrumTraces}
              layout={{
                title: {
                  text:
                    seriesView === 'complex'
                      ? 'Complex Harmonic Phase Spectrum ∠C_n (deg)'
                      : 'Trigonometric Harmonic Phase Spectrum (deg)',
                },
                xaxis: { title: { text: freqDomainLabel } },
                yaxis: { title: { text: 'Phase (deg)' }, range: [-190, 190] },
              }}
              height={260}
            />
          </div>

          {showErrorPlot && (
            <PlotlyChart
              data={convergenceTraces}
              layout={{
                title: { text: 'Convergence Analysis: Effect of Increasing / Decreasing Harmonics N' },
                xaxis: { title: { text: 'Number of Harmonics N' } },
                yaxis: { title: { text: `RMSE (${ampUnitLabel})` } },
                yaxis2: {
                  title: { text: 'Overshoot (%)' },
                  overlaying: 'y',
                  side: 'right',
                },
              }}
              height={250}
            />
          )}
        </div>
      </div>

      {/* Fourier Series Coefficient Table */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] overflow-hidden shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-4 py-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
            Computed Fourier Series Coefficients (Trigonometric &amp; Complex Exponential)
          </h3>
          <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">{fsResult.equationSummary}</span>
        </div>
        <div className="max-h-72 overflow-auto">
          <table className="min-w-full divide-y divide-slate-200 dark:divide-slate-700/60 text-left text-xs">
            <thead className="sticky top-0 bg-slate-50 dark:bg-[#162033] text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2">Harmonic n</th>
                <th className="px-4 py-2">Freq n·f₀</th>
                <th className="px-4 py-2">a_n (cos)</th>
                <th className="px-4 py-2">b_n (sin)</th>
                <th className="px-4 py-2">Re&#123;C_n&#125;</th>
                <th className="px-4 py-2">Im&#123;C_n&#125;</th>
                <th className="px-4 py-2">|C_n|</th>
                <th className="px-4 py-2">∠C_n (deg)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-700/50 bg-white dark:bg-[#131C2E] font-mono tabular-nums">
              {fsResult.coefficients.slice(0, 25).map((c) => (
                <tr key={c.n} className="hover:bg-slate-50/70 dark:hover:bg-[#1B263B]/80">
                  <td className="px-4 py-1.5 font-semibold text-slate-900 dark:text-slate-100">{c.n}</td>
                  <td className="px-4 py-1.5 text-slate-700 dark:text-slate-300">{c.freqHz.toFixed(2)}</td>
                  <td className="px-4 py-1.5 text-slate-900 dark:text-slate-100">{c.an.toFixed(5)}</td>
                  <td className="px-4 py-1.5 text-slate-900 dark:text-slate-100">{c.bn.toFixed(5)}</td>
                  <td className="px-4 py-1.5 text-slate-700 dark:text-slate-300">{c.cnRe.toFixed(5)}</td>
                  <td className="px-4 py-1.5 text-slate-700 dark:text-slate-300">{c.cnIm.toFixed(5)}</td>
                  <td className="px-4 py-1.5 font-semibold text-blue-700 dark:text-sky-300">{c.cnMag.toFixed(5)}</td>
                  <td className="px-4 py-1.5 text-teal-700 dark:text-teal-300">{c.cnPhaseDeg.toFixed(1)}°</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Gibbs Phenomenon & Fourier Series vs Fourier Transform Explanation */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 text-xs leading-relaxed text-slate-700 dark:text-slate-300 shadow-[var(--card-shadow)]">
        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Fourier Series vs. Fourier Transform
          </h3>
          <p>
            <strong>Fourier Series</strong> applies specifically to <strong>periodic continuous-time signals</strong>{' '}
            (<span className="font-mono">x(t + T₀) = x(t)</span>) or periodic extensions of bounded audio/video
            segments, decomposing them into a <strong>discrete line spectrum</strong> at integer multiples{' '}
            <span className="font-mono">n f₀</span> via trigonometric coefficients{' '}
            <span className="font-mono">(a₀, aₙ, bₙ)</span> or complex exponential weights{' '}
            <span className="font-mono">Cₙ = (aₙ − jbₙ)/2</span>.
          </p>
          <p>
            <strong>Fourier Transform</strong> (<span className="font-mono">X(f) = ∫ x(t)e^(−j2πft)dt</span>)
            extends spectral analysis to <strong>aperiodic, transient, and general finite-energy signals</strong>,
            producing a <strong>continuous spectral density</strong> across positive and negative frequencies.
          </p>
        </div>

        <div className="space-y-2 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Gibbs Phenomenon &amp; Convergence Behavior
          </h3>
          <p>
            For discontinuous periodic waveforms (Square, Rectangular Pulse, Sawtooth) and sharp image edges,
            truncating the Fourier Series at finite <span className="font-mono">N</span> produces oscillatory
            overshoot peaks adjacent to every jump discontinuity. Even as <span className="font-mono">N → ∞</span>,
            the peak overshoot approaches <strong>~8.95% of the step jump height</strong> (Wilbraham–Gibbs
            constant), while the oscillation width narrows and overall RMSE converges to zero.
          </p>
          <p>
            By contrast, continuous waveforms like the <strong>Triangular Wave</strong> have Fourier
            coefficients decaying as <span className="font-mono">1/n²</span> and exhibit zero Gibbs overshoot.
          </p>
        </div>
      </div>
    </div>
  );
}
