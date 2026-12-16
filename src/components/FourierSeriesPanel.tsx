import { useEffect, useMemo, useRef, useState } from 'react';
import type { Data, Shape } from 'plotly.js';
import { FlaskConical, RotateCcw, Sparkles } from 'lucide-react';
import { ControlSlider } from './ControlSlider';
import { InputSourceSelector, type LabInputSource } from './MediaInputPanel';
import { PlotlyChart } from './PlotlyChart';
import {
  buildPeriodicExtensionData,
  computeFourierSeries,
  computeSampledFourierSeries,
  DEFAULT_FOURIER_SERIES_PARAMS,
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
import {
  extractDownsampledAudioPreview,
  extractPeriodicAudioSegment,
  findBestAudioSegmentStart,
} from '../dsp/mediaTransforms';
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

const HARMONIC_PRESETS = [1, 3, 5, 10, 20, 50];

const HARMONIC_PALETTE = [
  '#2563eb',
  '#0d9488',
  '#ea580c',
  '#0e7490',
  '#4f46e5',
  '#b45309',
];

const NON_PERIODIC_EXPLANATION =
  'Fourier Series analysis of this non-periodic input is performed on a selected finite segment using periodic extension. The original input is not assumed to be periodic.';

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

  // Audio segment controls: default 1 cycle so f0 = 1/T0 agrees with pitch when reliable
  const [audioSelectionMode, setAudioSelectionMode] = useState<'cycles' | 'duration'>('cycles');
  const [audioCycles, setAudioCycles] = useState(1);
  const [audioDurationMs, setAudioDurationMs] = useState(25);
  const [extensionRepetitions, setExtensionRepetitions] = useState(4);

  // Video scanline finite segment controls (sample indices along scanline)
  const [videoSegStartPx, setVideoSegStartPx] = useState(0);
  const [videoSegLengthPx, setVideoSegLengthPx] = useState(160);

  const origCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const effectiveSource: LabInputSource =
    activeInputSource === 'audio' && audioData
      ? 'audio'
      : activeInputSource === 'video' && videoFrames && videoFrames.length > 0
        ? 'video'
        : 'math';

  // Ensure audio start stays inside available duration
  const maxAudioStartSec = useMemo(() => {
    if (!audioData) return 0.5;
    return Math.max(0, Number((audioData.durationSec - 0.005).toFixed(3)));
  }, [audioData]);

  const clampedAudioStartSec = Math.max(0, Math.min(maxAudioStartSec, audioStartSec));
  const maxAvailableDurationMs = useMemo(() => {
    if (!audioData) return 250;
    const remMs = Math.max(5, Math.floor((audioData.durationSec - clampedAudioStartSec) * 1000));
    return Math.min(250, remMs);
  }, [audioData, clampedAudioStartSec]);

  const effectiveDurationMs = Math.max(4, Math.min(maxAvailableDurationMs, audioDurationMs));

  // Audio finite segment extraction (clamped strictly inside audio.durationSec)
  const audioPeriodicSeg = useMemo(() => {
    if (effectiveSource !== 'audio' || !audioData) return null;
    return extractPeriodicAudioSegment(audioData, audioChannel, clampedAudioStartSec, audioCycles, {
      selectionMode: audioSelectionMode,
      durationSecOverride:
        audioSelectionMode === 'duration' ? effectiveDurationMs / 1000 : undefined,
    });
  }, [
    effectiveSource,
    audioData,
    audioChannel,
    clampedAudioStartSec,
    audioCycles,
    audioSelectionMode,
    effectiveDurationMs,
  ]);

  // Full original audio preview waveform for Periodic Extension Visualization
  const audioFullPreview = useMemo(() => {
    if (effectiveSource !== 'audio' || !audioData) return null;
    return extractDownsampledAudioPreview(audioData, audioChannel, 1400);
  }, [effectiveSource, audioData, audioChannel]);

  // Video active frame & scanline extraction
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

  const videoScanTotalPx = videoScanline ? videoScanline.signal.length : 160;
  const clampedVideoStartPx = Math.max(
    0,
    Math.min(Math.max(0, videoScanTotalPx - 16), videoSegStartPx)
  );
  const maxVideoSegLenPx = Math.max(16, videoScanTotalPx - clampedVideoStartPx);
  const clampedVideoLenPx = Math.max(16, Math.min(maxVideoSegLenPx, videoSegLengthPx));

  const videoSegmentSlice = useMemo(() => {
    if (!videoScanline) return null;
    const endPx = Math.min(videoScanline.signal.length, clampedVideoStartPx + clampedVideoLenPx);
    const segSamples = videoScanline.signal.slice(clampedVideoStartPx, endPx);
    const startNorm = clampedVideoStartPx / Math.max(1, videoScanTotalPx);
    const durNorm = segSamples.length / Math.max(1, videoScanTotalPx);
    return {
      samples: segSamples,
      startPx: clampedVideoStartPx,
      endPx,
      lengthPx: segSamples.length,
      startNorm,
      durationNorm: durNorm,
    };
  }, [videoScanline, clampedVideoStartPx, clampedVideoLenPx, videoScanTotalPx]);

  useEffect(() => {
    if (effectiveSource !== 'video' || !activeVideoFrame) return;
    const overlay = { mode: videoScanOrientation, posIndex: clampedScanPos } as const;
    drawVideoFrameWithOverlay(
      origCanvasRef.current,
      activeVideoFrame.width,
      activeVideoFrame.height,
      activeVideoFrame.rgba,
      overlay
    );
  }, [effectiveSource, activeVideoFrame, videoScanOrientation, clampedScanPos]);

  // Compute Fourier Series strictly using exact segment duration T_0 = segmentDuration (f_0 = 1/T_0)
  const fsResult = useMemo(() => {
    if (effectiveSource === 'audio' && audioPeriodicSeg) {
      return computeSampledFourierSeries(
        audioPeriodicSeg.segment,
        audioPeriodicSeg.segmentDurationSec,
        params.numHarmonics,
        audioPeriodicSeg.startSec
      );
    }
    if (effectiveSource === 'video' && videoSegmentSlice) {
      return computeSampledFourierSeries(
        videoSegmentSlice.samples,
        videoSegmentSlice.durationNorm,
        params.numHarmonics,
        videoSegmentSlice.startNorm
      );
    }
    return computeFourierSeries(params);
  }, [effectiveSource, audioPeriodicSeg, videoSegmentSlice, params]);

  // Periodic extension constructed directly from selected segment samples
  const periodicExtension = useMemo(() => {
    if (effectiveSource === 'audio' && audioPeriodicSeg) {
      return buildPeriodicExtensionData(
        audioPeriodicSeg.segment,
        audioPeriodicSeg.segmentDurationSec,
        audioPeriodicSeg.startSec,
        extensionRepetitions
      );
    }
    if (effectiveSource === 'video' && videoSegmentSlice) {
      return buildPeriodicExtensionData(
        videoSegmentSlice.samples,
        videoSegmentSlice.durationNorm,
        videoSegmentSlice.startNorm,
        extensionRepetitions
      );
    }
    return null;
  }, [effectiveSource, audioPeriodicSeg, videoSegmentSlice, extensionRepetitions]);

  const T0 = 1 / Math.max(0.1, params.fundamentalFreqHz);

  const updateParam = <K extends keyof FourierSeriesParams>(
    key: K,
    val: FourierSeriesParams[K]
  ) => {
    setParams((prev) => ({ ...prev, [key]: val }));
  };

  const handleAutoSelectAudioSegment = () => {
    if (!audioData || !onAudioStartSecChange) return;
    const best = findBestAudioSegmentStart(audioData, audioChannel, effectiveDurationMs / 1000);
    onAudioStartSecChange(best.startSec);
    if (!best.hasReliableF0) {
      setAudioSelectionMode('duration');
    }
  };

  const handleAutoSelectVideoSegment = () => {
    if (!videoScanline) return;
    const total = videoScanline.signal.length;
    const targetLen = Math.min(total, Math.max(24, Math.round(total * 0.45)));
    let bestStart = 0;
    let bestVar = -1;
    const step = Math.max(1, Math.floor((total - targetLen) / 20));
    for (let s = 0; s <= total - targetLen; s += step) {
      let mean = 0;
      for (let i = 0; i < targetLen; i++) mean += videoScanline.signal[s + i];
      mean /= targetLen;
      let v = 0;
      for (let i = 0; i < targetLen; i++) {
        const d = videoScanline.signal[s + i] - mean;
        v += d * d;
      }
      if (v > bestVar) {
        bestVar = v;
        bestStart = s;
      }
    }
    setVideoSegStartPx(bestStart);
    setVideoSegLengthPx(targetLen);
  };

  const xDomainLabel =
    effectiveSource === 'video' ? 'Normalized Scan Coordinate u' : 'Time t (s)';
  const freqDomainLabel =
    effectiveSource === 'video'
      ? 'Spatial Harmonic Order n (cycles / T_seg)'
      : 'Harmonic Frequency n·f₀ (Hz)';
  const ampUnitLabel = effectiveSource === 'video' ? 'Intensity' : 'V';

  // Periodic Mathematical Signal Plots (existing math mode preserved normally)
  const mathReconTraces: Data[] = [
    {
      x: fsResult.t,
      y: fsResult.original,
      type: 'scatter',
      mode: 'lines',
      name: 'Original Periodic x(t)',
      line: { color: SIGNAL_COLORS.originalMessage, width: 2.2 },
    },
    {
      x: fsResult.t,
      y: seriesView === 'trig' ? fsResult.reconstructedTrig : fsResult.reconstructedComplex,
      type: 'scatter',
      mode: 'lines',
      name:
        seriesView === 'trig'
          ? `Trig Reconstruction x_${params.numHarmonics}(t)`
          : `Complex Exp Reconstruction x_${params.numHarmonics}(t)`,
      line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.0, dash: 'dash' },
    },
  ];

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

  // Non-Periodic Visualization 1: Original Input + Highlighted Selected Finite Segment
  const originalWithSegmentPlot = useMemo(() => {
    if (effectiveSource === 'audio' && audioFullPreview && audioPeriodicSeg) {
      const segStart = audioPeriodicSeg.startSec;
      const segEnd = audioPeriodicSeg.startSec + audioPeriodicSeg.segmentDurationSec;
      const segT = audioPeriodicSeg.t;
      const segY = Array.from(audioPeriodicSeg.segment);

      const traces: Data[] = [
        {
          x: audioFullPreview.t,
          y: audioFullPreview.y,
          type: 'scatter',
          mode: 'lines',
          name: 'Original Audio Input (Non-Periodic)',
          line: { color: 'rgba(100, 116, 139, 0.72)', width: 1.4 },
        },
        {
          x: segT,
          y: segY,
          type: 'scatter',
          mode: 'lines',
          name: `Selected Finite Segment (${audioPeriodicSeg.sampleCount} samples, ${(audioPeriodicSeg.segmentDurationSec * 1000).toFixed(2)} ms)`,
          line: { color: SIGNAL_COLORS.originalMessage, width: 2.3 },
        },
      ];

      const shapes: Partial<Shape>[] = [
        {
          type: 'rect',
          xref: 'x',
          yref: 'paper',
          x0: segStart,
          x1: segEnd,
          y0: 0,
          y1: 1,
          fillcolor: 'rgba(37, 99, 235, 0.12)',
          line: { width: 0 },
          layer: 'below',
        },
        {
          type: 'line',
          xref: 'x',
          yref: 'paper',
          x0: segStart,
          x1: segStart,
          y0: 0,
          y1: 1,
          line: { color: '#2563eb', width: 1.8, dash: 'dash' },
        },
        {
          type: 'line',
          xref: 'x',
          yref: 'paper',
          x0: segEnd,
          x1: segEnd,
          y0: 0,
          y1: 1,
          line: { color: '#2563eb', width: 1.8, dash: 'dash' },
        },
      ];

      return { traces, shapes };
    }

    if (effectiveSource === 'video' && videoScanline && videoSegmentSlice) {
      const fullX = Array.from(
        { length: videoScanline.signal.length },
        (_, i) => i / Math.max(1, videoScanline.signal.length)
      );
      const fullY = Array.from(videoScanline.signal);
      const segStart = videoSegmentSlice.startNorm;
      const segEnd = videoSegmentSlice.startNorm + videoSegmentSlice.durationNorm;
      const segX = Array.from(
        { length: videoSegmentSlice.lengthPx },
        (_, i) => (videoSegmentSlice.startPx + i) / Math.max(1, videoScanline.signal.length)
      );
      const segY = Array.from(videoSegmentSlice.samples);

      const traces: Data[] = [
        {
          x: fullX,
          y: fullY,
          type: 'scatter',
          mode: 'lines',
          name: 'Original Video Scanline (Non-Periodic)',
          line: { color: 'rgba(100, 116, 139, 0.72)', width: 1.5 },
        },
        {
          x: segX,
          y: segY,
          type: 'scatter',
          mode: 'lines',
          name: `Selected Scanline Segment (${videoSegmentSlice.lengthPx} px)`,
          line: { color: SIGNAL_COLORS.originalMessage, width: 2.4 },
        },
      ];

      const shapes: Partial<Shape>[] = [
        {
          type: 'rect',
          xref: 'x',
          yref: 'paper',
          x0: segStart,
          x1: segEnd,
          y0: 0,
          y1: 1,
          fillcolor: 'rgba(37, 99, 235, 0.12)',
          line: { width: 0 },
          layer: 'below',
        },
        {
          type: 'line',
          xref: 'x',
          yref: 'paper',
          x0: segStart,
          x1: segStart,
          y0: 0,
          y1: 1,
          line: { color: '#2563eb', width: 1.8, dash: 'dash' },
        },
        {
          type: 'line',
          xref: 'x',
          yref: 'paper',
          x0: segEnd,
          x1: segEnd,
          y0: 0,
          y1: 1,
          line: { color: '#2563eb', width: 1.8, dash: 'dash' },
        },
      ];

      return { traces, shapes };
    }

    return null;
  }, [effectiveSource, audioFullPreview, audioPeriodicSeg, videoScanline, videoSegmentSlice]);

  // Non-Periodic Visualization 2: Actual Periodic Extension of the Selected Segment
  const periodicExtensionPlot = useMemo(() => {
    if (!periodicExtension) return null;
    const traces: Data[] = [
      {
        x: periodicExtension.extendedT,
        y: periodicExtension.extendedY,
        type: 'scatter',
        mode: 'lines',
        name: `Periodic Extension (${periodicExtension.repetitions} repetitions of selected segment)`,
        line: { color: '#0d9488', width: 1.9 },
      },
      {
        x: periodicExtension.segmentT,
        y: periodicExtension.segmentY,
        type: 'scatter',
        mode: 'lines',
        name: 'Primary Selected Segment [t₀, t₀ + T_seg]',
        line: { color: SIGNAL_COLORS.originalMessage, width: 2.6 },
      },
    ];

    const shapes: Partial<Shape>[] = periodicExtension.boundaryTimes.map((bt, idx) => ({
      type: 'line',
      xref: 'x',
      yref: 'paper',
      x0: bt,
      x1: bt,
      y0: 0,
      y1: 1,
      line: {
        color: idx === 0 || idx === 1 ? '#2563eb' : '#ea580c',
        width: idx === 0 || idx === 1 ? 1.8 : 1.4,
        dash: 'dash',
      },
    }));

    return { traces, shapes };
  }, [periodicExtension]);

  // Individual harmonic components (First 6 harmonics)
  const harmonicTraces: Data[] = fsResult.individualHarmonics.map((h, idx) => ({
    x: fsResult.t,
    y: h.y,
    type: 'scatter',
    mode: 'lines',
    name:
      effectiveSource === 'video'
        ? `n=${h.n} (${h.freqHz.toFixed(1)} cyc/scan)`
        : `n=${h.n} (${h.freqHz.toFixed(1)} Hz)`,
    line: { color: HARMONIC_PALETTE[idx % HARMONIC_PALETTE.length], width: 1.5 },
  }));

  const barWidth = Math.max(0.12, fsResult.fundamentalFreqHz * 0.26);

  // Harmonic Magnitude Spectrum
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

  // Harmonic Phase Spectrum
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

  // Convergence curve (math mode only)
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

  const maxHarmonicsCap =
    effectiveSource === 'math'
      ? 60
      : Math.max(5, Math.min(60, Math.floor(fsResult.original.length / 2)));

  return (
    <div className="space-y-5">
      {/* Mode & Equations Banner */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Fourier Series Harmonic Decomposition
                {effectiveSource === 'audio'
                  ? ' — Non-Periodic Audio (Finite Segment)'
                  : effectiveSource === 'video'
                    ? ' — Non-Periodic Video Scanline (Finite Segment)'
                    : ' — Periodic Mathematical Signal'}
              </h2>
              <span
                className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider ${
                  effectiveSource === 'math'
                    ? 'bg-emerald-50 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-400/30'
                    : 'bg-amber-50 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-400/30'
                }`}
              >
                {effectiveSource === 'math'
                  ? 'Periodic Mathematical Input'
                  : effectiveSource === 'audio'
                    ? 'Non-Periodic Audio Input'
                    : 'Non-Periodic Video Input'}
              </span>
            </div>
            <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
              Computes real trigonometric (<span className="font-mono">a₀, aₙ, bₙ</span>) and complex
              exponential (<span className="font-mono">Cₙ</span>) coefficients with strict{' '}
              <span className="font-mono">f₀ = 1/T₀</span>.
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

        {/* Non-Periodic Finite-Segment Periodic Extension Banner */}
        {(effectiveSource === 'audio' || effectiveSource === 'video') && (
          <div className="rounded-md border border-cyan-200 dark:border-cyan-400/30 bg-cyan-50/70 dark:bg-cyan-500/15 px-3 py-2 text-xs text-cyan-950 dark:text-cyan-100 leading-relaxed space-y-1">
            <div>
              <strong>Non-Periodic Finite-Segment Periodic Extension:</strong>{' '}
              {NON_PERIODIC_EXPLANATION}
            </div>
            {effectiveSource === 'audio' && audioPeriodicSeg && (
              <div className="font-mono text-[11px] text-cyan-900 dark:text-cyan-200">
                Segment [{audioPeriodicSeg.startSec.toFixed(3)} s,{' '}
                {(audioPeriodicSeg.startSec + audioPeriodicSeg.segmentDurationSec).toFixed(3)} s] ·{' '}
                Duration T_seg = {(audioPeriodicSeg.segmentDurationSec * 1000).toFixed(2)} ms ·{' '}
                Samples M = {audioPeriodicSeg.sampleCount.toLocaleString()} · fs ={' '}
                {audioPeriodicSeg.sampleRate.toLocaleString()} Hz · Extension f₀ = 1/T_seg ={' '}
                {audioPeriodicSeg.segmentFundamentalHz.toFixed(2)} Hz
              </div>
            )}
            {effectiveSource === 'video' && activeVideoFrame && videoSegmentSlice && (
              <div className="font-mono text-[11px] text-cyan-900 dark:text-cyan-200">
                Frame #{activeVideoFrame.index + 1} ({videoComponent.toUpperCase()},{' '}
                {videoScanOrientation} scan) · Segment px [{videoSegmentSlice.startPx}..
                {videoSegmentSlice.endPx - 1}] ({videoSegmentSlice.lengthPx} samples /{' '}
                {videoScanTotalPx} px) · Normalized T_seg = {videoSegmentSlice.durationNorm.toFixed(3)}
              </div>
            )}
          </div>
        )}

        {/* Presets for Gibbs Phenomenon & Symmetry (math mode) */}
        <div className="flex flex-wrap items-center gap-1.5 border-t border-slate-100 dark:border-slate-700/50 pt-2.5">
          <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1">
            <FlaskConical className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
            Periodic Math Presets:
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

          {effectiveSource === 'audio' && audioData && audioPeriodicSeg && (
            <div className="space-y-3">
              <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5 text-[11px] text-slate-700 dark:text-slate-300 space-y-1">
                <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                  {audioData.fileName}
                </div>
                <div className="font-mono">
                  fs = {audioData.sampleRate.toLocaleString()} Hz · Total{' '}
                  {audioData.durationSec.toFixed(2)} s
                </div>
                <div className="font-mono text-blue-700 dark:text-sky-300">
                  Selected: {(audioPeriodicSeg.segmentDurationSec * 1000).toFixed(2)} ms ·{' '}
                  {audioPeriodicSeg.sampleCount} samples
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

              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Finite Segment Selection
                </span>
                <button
                  type="button"
                  onClick={handleAutoSelectAudioSegment}
                  className="inline-flex items-center gap-1 rounded border border-blue-300 dark:border-sky-400/40 bg-blue-50 dark:bg-sky-500/15 px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-sky-300 hover:bg-blue-100 dark:hover:bg-sky-500/25"
                >
                  <Sparkles className="h-3 w-3" />
                  Auto-Select Segment
                </button>
              </div>

              {onAudioStartSecChange && (
                <ControlSlider
                  label="Segment Start Time"
                  value={clampedAudioStartSec}
                  min={0}
                  max={maxAudioStartSec}
                  step={0.005}
                  unit="s"
                  decimals={3}
                  helperText={`Clamped within [0, ${audioData.durationSec.toFixed(2)} s]`}
                  onChange={onAudioStartSecChange}
                />
              )}

              {/* Cycle-count selection ONLY when a reliable f0 is detected */}
              {audioPeriodicSeg.hasReliableF0 ? (
                <div className="space-y-2.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/70 p-2.5">
                  <div className="flex items-center justify-between gap-2 text-[11px]">
                    <span className="font-medium text-emerald-700 dark:text-emerald-300">
                      Local f_pitch ≈ {audioPeriodicSeg.detectedPitchHz?.toFixed(1)} Hz (r ={' '}
                      {audioPeriodicSeg.correlationPeak.toFixed(2)})
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-1 rounded bg-slate-200/70 dark:bg-slate-800/80 p-0.5">
                    <button
                      type="button"
                      onClick={() => setAudioSelectionMode('cycles')}
                      className={`rounded px-2 py-1 text-[11px] font-medium ${
                        audioSelectionMode === 'cycles'
                          ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      By Cycles
                    </button>
                    <button
                      type="button"
                      onClick={() => setAudioSelectionMode('duration')}
                      className={`rounded px-2 py-1 text-[11px] font-medium ${
                        audioSelectionMode === 'duration'
                          ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Direct Duration
                    </button>
                  </div>

                  {audioSelectionMode === 'cycles' ? (
                    <ControlSlider
                      label="Number of Pitch Cycles"
                      value={audioCycles}
                      min={1}
                      max={6}
                      step={1}
                      unit="cycles"
                      decimals={0}
                      helperText={
                        audioCycles === 1
                          ? `T₀ = T_pitch = ${(audioPeriodicSeg.segmentDurationSec * 1000).toFixed(2)} ms → f₀ = 1/T₀ = ${audioPeriodicSeg.segmentFundamentalHz.toFixed(1)} Hz`
                          : `T_seg = ${audioCycles}·T_pitch → f_seg = 1/T_seg = ${audioPeriodicSeg.segmentFundamentalHz.toFixed(1)} Hz (f_pitch = ${audioCycles}·f_seg)`
                      }
                      onChange={(v) => setAudioCycles(Math.round(v))}
                    />
                  ) : (
                    <ControlSlider
                      label="Segment Duration"
                      value={effectiveDurationMs}
                      min={4}
                      max={Math.max(5, maxAvailableDurationMs)}
                      step={1}
                      unit="ms"
                      decimals={0}
                      helperText={`f₀ = 1/T_seg = ${audioPeriodicSeg.segmentFundamentalHz.toFixed(2)} Hz`}
                      onChange={(v) => setAudioDurationMs(Math.round(v))}
                    />
                  )}
                </div>
              ) : (
                <div className="space-y-2.5 rounded-md border border-amber-200 dark:border-amber-400/30 bg-amber-50/70 dark:bg-amber-500/10 p-2.5">
                  <p className="text-[11px] text-amber-900 dark:text-amber-200 leading-relaxed">
                    No reliable fundamental frequency f₀ was identified in this interval
                    (autocorrelation peak = {audioPeriodicSeg.correlationPeak.toFixed(2)}).
                    Select the segment duration directly.
                  </p>
                  <ControlSlider
                    label="Segment Duration"
                    value={effectiveDurationMs}
                    min={4}
                    max={Math.max(5, maxAvailableDurationMs)}
                    step={1}
                    unit="ms"
                    decimals={0}
                    helperText={`T_seg = ${(audioPeriodicSeg.segmentDurationSec * 1000).toFixed(2)} ms · f_seg = 1/T_seg = ${audioPeriodicSeg.segmentFundamentalHz.toFixed(2)} Hz`}
                    onChange={(v) => setAudioDurationMs(Math.round(v))}
                  />
                </div>
              )}

              <ControlSlider
                label="Periodic Extension Repetitions"
                value={extensionRepetitions}
                min={2}
                max={6}
                step={1}
                unit="copies"
                decimals={0}
                onChange={(v) => setExtensionRepetitions(Math.round(v))}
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
                    Video Channel Component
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

              <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Scanline Segment
                </span>
                <button
                  type="button"
                  onClick={handleAutoSelectVideoSegment}
                  className="inline-flex items-center gap-1 rounded border border-blue-300 dark:border-sky-400/40 bg-blue-50 dark:bg-sky-500/15 px-2 py-1 text-[11px] font-medium text-blue-700 dark:text-sky-300 hover:bg-blue-100 dark:hover:bg-sky-500/25"
                >
                  <Sparkles className="h-3 w-3" />
                  Auto-Select Segment
                </button>
              </div>

              <ControlSlider
                label="Segment Start Position"
                value={clampedVideoStartPx}
                min={0}
                max={Math.max(1, videoScanTotalPx - 16)}
                step={2}
                unit="px"
                decimals={0}
                onChange={(v) => setVideoSegStartPx(Math.round(v))}
              />
              <ControlSlider
                label="Segment Length"
                value={clampedVideoLenPx}
                min={16}
                max={maxVideoSegLenPx}
                step={2}
                unit="px"
                decimals={0}
                helperText={`${clampedVideoLenPx} of ${videoScanTotalPx} px (${((clampedVideoLenPx / Math.max(1, videoScanTotalPx)) * 100).toFixed(0)}%)`}
                onChange={(v) => setVideoSegLengthPx(Math.round(v))}
              />
              <ControlSlider
                label="Periodic Extension Repetitions"
                value={extensionRepetitions}
                min={2}
                max={6}
                step={1}
                unit="copies"
                decimals={0}
                onChange={(v) => setExtensionRepetitions(Math.round(v))}
              />
            </div>
          )}

          {/* Harmonic Count Control + Quick Presets (1, 3, 5, 10, 20, 50) */}
          <div className="space-y-2 border-t border-slate-100 dark:border-slate-700/50 pt-3">
            <ControlSlider
              label="Number of Harmonics (N)"
              value={Math.min(maxHarmonicsCap, params.numHarmonics)}
              min={1}
              max={maxHarmonicsCap}
              step={1}
              unit="harmonics"
              decimals={0}
              helperText="Updates trigonometric/complex coefficients and spectra immediately"
              onChange={(v) => updateParam('numHarmonics', Math.round(v))}
            />
            <div className="flex flex-wrap items-center gap-1">
              <span className="text-[10px] text-slate-500 dark:text-slate-400 mr-1">
                Harmonics:
              </span>
              {HARMONIC_PRESETS.filter((n) => n <= maxHarmonicsCap).map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => updateParam('numHarmonics', n)}
                  className={`rounded border px-2 py-0.5 font-mono text-[11px] font-semibold ${
                    params.numHarmonics === n
                      ? 'border-blue-600 dark:border-sky-400 bg-blue-600 text-white'
                      : 'border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] text-slate-700 dark:text-slate-300 hover:border-sky-400'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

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

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer pt-1">
                <input
                  type="checkbox"
                  checked={showErrorPlot}
                  onChange={(e) => setShowErrorPlot(e.target.checked)}
                  className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                />
                <span>Show Reconstruction Error Plot e_N(t)</span>
              </label>
            </>
          )}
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
                {effectiveSource === 'math' ? 'Fundamental (f₀ / T₀)' : 'Extension f₀ = 1/T_seg'}
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {effectiveSource === 'video'
                  ? `${fsResult.fundamentalFreqHz.toFixed(2)} cyc/u`
                  : `${fsResult.fundamentalFreqHz.toFixed(2)} Hz`}
              </div>
              <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                {effectiveSource === 'video'
                  ? `T_seg = ${fsResult.fundamentalPeriodSec.toFixed(3)}`
                  : `T₀ = ${(fsResult.fundamentalPeriodSec * 1000).toFixed(2)} ms`}
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {effectiveSource === 'audio'
                  ? 'Segment Samples / fs'
                  : effectiveSource === 'video'
                    ? 'Scanline Samples'
                    : 'Harmonics (N)'}
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {effectiveSource === 'audio' && audioPeriodicSeg
                  ? `${audioPeriodicSeg.sampleCount} @ ${(audioPeriodicSeg.sampleRate / 1000).toFixed(1)}k`
                  : effectiveSource === 'video' && videoSegmentSlice
                    ? `${videoSegmentSlice.lengthPx} px`
                    : `N = ${params.numHarmonics}`}
              </div>
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {periodicExtension ? 'Boundary Jump' : 'Reconstruction RMSE'}
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {periodicExtension
                  ? `${periodicExtension.boundaryJumpAmp.toFixed(4)} ${ampUnitLabel}`
                  : `${fsResult.rmse.toFixed(4)} ${ampUnitLabel}`}
              </div>
              {periodicExtension && (
                <div className="font-mono text-[10px] text-amber-700 dark:text-amber-300">
                  {periodicExtension.boundaryJumpPct.toFixed(1)}% of span
                </div>
              )}
            </div>
            <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
              <div className="text-[11px] text-slate-500 dark:text-slate-400">
                {effectiveSource === 'math'
                  ? 'Gibbs / Overshoot'
                  : effectiveSource === 'audio'
                    ? 'Pitch Status'
                    : 'Scanline Span'}
              </div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-amber-700 dark:text-amber-300 tabular-nums">
                {effectiveSource === 'math'
                  ? `${fsResult.gibbsOvershootPct.toFixed(2)}%`
                  : effectiveSource === 'audio' && audioPeriodicSeg
                    ? audioPeriodicSeg.hasReliableF0 && audioPeriodicSeg.detectedPitchHz
                      ? `${audioPeriodicSeg.detectedPitchHz.toFixed(1)} Hz`
                      : 'Aperiodic'
                    : videoSegmentSlice
                      ? `${((videoSegmentSlice.lengthPx / Math.max(1, videoScanTotalPx)) * 100).toFixed(0)}%`
                      : '—'}
              </div>
            </div>
          </div>

          {/* Non-Periodic Audio / Video: Original Frame + Periodic Extension Visualization */}
          {(effectiveSource === 'audio' || effectiveSource === 'video') && (
            <div className="space-y-4">
              {effectiveSource === 'video' && activeVideoFrame && (
                <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-2 shadow-[var(--card-shadow)]">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">
                      Source Video Frame #{activeVideoFrame.index + 1} (t ={' '}
                      {activeVideoFrame.timestampSec.toFixed(2)} s · {videoScanOrientation} scanline{' '}
                      {clampedScanPos} px)
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                      {activeVideoFrame.width}×{activeVideoFrame.height} px · {videoComponent.toUpperCase()}
                    </span>
                  </div>
                  <canvas
                    ref={origCanvasRef}
                    className="w-full max-h-56 rounded border border-slate-200 dark:border-slate-700/60 bg-slate-900 object-contain"
                    style={{ imageRendering: 'pixelated' }}
                  />
                </div>
              )}

              {originalWithSegmentPlot && (
                <PlotlyChart
                  data={originalWithSegmentPlot.traces}
                  layout={{
                    title: {
                      text: '1. Original Non-Periodic Input & Selected Finite Segment Boundaries',
                    },
                    xaxis: { title: { text: xDomainLabel } },
                    yaxis: { title: { text: `Amplitude (${ampUnitLabel})` } },
                    shapes: originalWithSegmentPlot.shapes,
                  }}
                  height={250}
                />
              )}

              {periodicExtensionPlot && periodicExtension && (
                <PlotlyChart
                  data={periodicExtensionPlot.traces}
                  layout={{
                    title: {
                      text: `2. Periodic Extension of Selected Segment (${periodicExtension.repetitions} copies · Boundary Step Δ = ${periodicExtension.boundaryJumpAmp.toFixed(3)} ${ampUnitLabel})`,
                    },
                    xaxis: { title: { text: xDomainLabel } },
                    yaxis: { title: { text: `Amplitude (${ampUnitLabel})` } },
                    shapes: periodicExtensionPlot.shapes,
                  }}
                  height={265}
                />
              )}
            </div>
          )}

          {/* Periodic Mathematical Signal Plots (preserved for math mode) */}
          {effectiveSource === 'math' && (
            <>
              <PlotlyChart
                data={mathReconTraces}
                layout={{
                  title: {
                    text: `Original Periodic Signal vs. Fourier Series Partial Sum (N = ${params.numHarmonics})`,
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
                        text: `Error e_N(t) = x(t) − x_N(t) [RMSE = ${fsResult.rmse.toFixed(4)} ${ampUnitLabel}]`,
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
            </>
          )}

          {/* Harmonic Spectra (Trig & Complex Exponential) */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <PlotlyChart
              data={magSpectrumTraces}
              layout={{
                title: {
                  text:
                    seriesView === 'complex'
                      ? `Complex Harmonic Magnitude Spectrum |C_n| (n = −${params.numHarmonics}..+${params.numHarmonics})`
                      : `Trigonometric Harmonic Magnitude Spectrum √(a_n² + b_n²) (n = 0..${params.numHarmonics})`,
                },
                xaxis: { title: { text: freqDomainLabel } },
                yaxis: { title: { text: `Magnitude (${ampUnitLabel})` }, rangemode: 'tozero' },
              }}
              height={265}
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
              height={265}
            />
          </div>

          {effectiveSource !== 'math' && (
            <PlotlyChart
              data={harmonicTraces}
              layout={{
                title: { text: 'Individual Harmonic Components of Selected Segment (First 6 Harmonics)' },
                xaxis: { title: { text: xDomainLabel } },
                yaxis: { title: { text: `Amplitude (${ampUnitLabel})` } },
              }}
              height={240}
            />
          )}

          {effectiveSource === 'math' && showErrorPlot && (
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

      {/* Fourier Series Coefficient Table (all n = 0..N rows) */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] overflow-hidden shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-4 py-2.5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-300">
            Computed Fourier Series Coefficients (n = 0..{fsResult.coefficients.length - 1})
          </h3>
          <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400">
            {fsResult.equationSummary}
          </span>
        </div>
        <div className="max-h-80 overflow-auto">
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
              {fsResult.coefficients.map((c) => (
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
            Periodic Signals vs. Finite-Segment Periodic Extension
          </h3>
          <p>
            <strong>Fourier Series</strong> applies strictly to{' '}
            <strong>periodic continuous-time signals</strong> (<span className="font-mono">x(t + T₀) = x(t)</span>)
            or to the <strong>periodic extension</strong> of a finite selected segment of length{' '}
            <span className="font-mono">T_seg</span>, producing a discrete line spectrum at integer multiples{' '}
            <span className="font-mono">n · f₀ = n / T₀</span>.
          </p>
          <p>
            When analyzing non-periodic audio or video scanline inputs, the original recording is{' '}
            <em>not</em> periodic; only the selected finite interval is tiled periodically, which can
            introduce boundary discontinuities whenever start and end sample values differ.
          </p>
        </div>

        <div className="space-y-2 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-4">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Gibbs Phenomenon &amp; Convergence Behavior
          </h3>
          <p>
            For discontinuous periodic waveforms (Square, Rectangular Pulse, Sawtooth) and periodic extensions
            with boundary jumps, truncating the series at finite <span className="font-mono">N</span> produces
            ringing near discontinuities (~8.95% Wilbraham–Gibbs overshoot as <span className="font-mono">N → ∞</span>).
          </p>
          <p>
            Continuous periodic waveforms such as the <strong>Triangular Wave</strong> decay rapidly as{' '}
            <span className="font-mono">1/n²</span> with zero Gibbs overshoot.
          </p>
        </div>
      </div>
    </div>
  );
}
