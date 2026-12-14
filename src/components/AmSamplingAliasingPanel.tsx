import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  FlaskConical,
  Info,
  SlidersHorizontal,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import {
  simulateAmSamplingAndAliasing,
  type AmReconstructionMethod,
} from '../dsp/amSampling';
import type { WindowType } from '../dsp/types';
import { ControlSlider } from './ControlSlider';
import { PlotlyChart } from './PlotlyChart';

interface AmSamplingAliasingPanelProps {
  fm: number;
  fc: number;
  fs: number;
  ac: number;
  mu: number;
  windowType: WindowType;
  inputSourceNote?: string | null;
  onFmChange: (fm: number) => void;
  onFcChange: (fc: number) => void;
  onFsChange: (fs: number) => void;
  onAcChange: (ac: number) => void;
  onMuChange: (mu: number) => void;
  onApplyPreset: (preset: {
    fm: number;
    fc: number;
    fs: number;
    ac: number;
    mu: number;
  }) => void;
}

type ExperimentId = 'exp1' | 'exp2' | 'exp3' | 'exp4' | 'exp5';

export function AmSamplingAliasingPanel({
  fm,
  fc,
  fs,
  ac,
  mu,
  windowType,
  inputSourceNote,
  onFmChange,
  onFcChange,
  onFsChange,
  onAcChange,
  onMuChange,
  onApplyPreset,
}: AmSamplingAliasingPanelProps) {
  const [antiAliasingEnabled, setAntiAliasingEnabled] = useState(false);
  const [reconstructionMethod, setReconstructionMethod] =
    useState<AmReconstructionMethod>('sinc');
  const [spectrumScale, setSpectrumScale] = useState<'linear' | 'db'>('linear');
  const [showFullNyquistSpan, setShowFullNyquistSpan] = useState(false);
  const [activeExperiment, setActiveExperiment] = useState<ExperimentId | null>(
    null
  );

  const sim = useMemo(
    () =>
      simulateAmSamplingAndAliasing({
        fm,
        fc,
        fs,
        ac,
        mu,
        antiAliasingFilterEnabled: antiAliasingEnabled,
        reconstructionMethod,
        windowType,
      }),
    [fm, fc, fs, ac, mu, antiAliasingEnabled, reconstructionMethod, windowType]
  );

  const { metrics } = sim;
  const maxFsSlider = Math.max(
    4000,
    Math.ceil((2.6 * (fc + fm)) / 200) * 200
  );

  // Shared x-axis time range for synchronized A, B, C, D plots
  const timeRangeMs: [number, number] = [0, sim.viewDurationSec * 1000];
  const tViewArr = useMemo(() => Array.from(sim.tViewMs), [sim.tViewMs]);
  const tSampledArr = useMemo(
    () => Array.from(sim.tSampledViewMs),
    [sim.tSampledViewMs]
  );

  // Graph A: Original Message Signal
  const messageTraces = useMemo<Data[]>(
    () => [
      {
        x: tViewArr,
        y: Array.from(sim.messageView),
        type: 'scatter',
        mode: 'lines',
        name: `Message m(t) = cos(2π·${fm}·t)`,
        line: { color: '#7c3aed', width: 2.2 },
        fill: 'tozeroy',
        fillcolor: 'rgba(124, 58, 237, 0.08)',
      },
    ],
    [tViewArr, sim.messageView, fm]
  );

  // Graph B: Original AM Signal + Envelope
  const originalAmTraces = useMemo<Data[]>(
    () => [
      {
        x: tViewArr,
        y: Array.from(sim.amContinuousView),
        type: 'scatter',
        mode: 'lines',
        name: 'Original AM s(t)',
        line: { color: '#2563eb', width: 1.6 },
      },
      {
        x: tViewArr,
        y: Array.from(sim.envelopeUpperView),
        type: 'scatter',
        mode: 'lines',
        name: 'Envelope ±Ac|1 + μ·cos(2πfmt)|',
        line: { color: '#dc2626', width: 1.6, dash: 'dash' },
      },
      {
        x: tViewArr,
        y: Array.from(sim.envelopeLowerView),
        type: 'scatter',
        mode: 'lines',
        name: 'Lower Envelope',
        line: { color: '#dc2626', width: 1.3, dash: 'dash' },
        showlegend: false,
      },
    ],
    [
      tViewArr,
      sim.amContinuousView,
      sim.envelopeUpperView,
      sim.envelopeLowerView,
    ]
  );

  // Graph C: Sampled AM Signal (continuous reference + stems + sample markers)
  const sampledAmTraces = useMemo<Data[]>(() => {
    const stemX: (number | null)[] = [];
    const stemY: (number | null)[] = [];
    for (let i = 0; i < sim.tSampledViewMs.length; i++) {
      const tx = sim.tSampledViewMs[i];
      const yv = sim.amSampledView[i];
      stemX.push(tx, tx, null);
      stemY.push(0, yv, null);
    }

    const sampleColor = metrics.isNyquistSatisfied ? '#059669' : '#dc2626';

    return [
      {
        x: tViewArr,
        y: Array.from(sim.amContinuousView),
        type: 'scatter',
        mode: 'lines',
        name: 'Continuous Reference s(t)',
        line: { color: 'rgba(37, 99, 235, 0.38)', width: 1.5 },
      },
      {
        x: stemX,
        y: stemY,
        type: 'scatter',
        mode: 'lines',
        name: 'Sample Instants',
        line: { color: sampleColor, width: 1.2 },
        hoverinfo: 'skip',
        showlegend: false,
      },
      {
        x: tSampledArr,
        y: Array.from(sim.amSampledView),
        type: 'scatter',
        mode: 'markers',
        name: `Sampled Points s[k] (fs = ${fs} Hz)`,
        marker: {
          color: sampleColor,
          size: 7,
          line: { color: '#ffffff', width: 1 },
        },
      },
    ];
  }, [
    tViewArr,
    tSampledArr,
    sim.amContinuousView,
    sim.tSampledViewMs,
    sim.amSampledView,
    metrics.isNyquistSatisfied,
    fs,
  ]);

  // Graph D: Reconstructed AM Signal vs Original Reference
  const reconstructedAmTraces = useMemo<Data[]>(() => {
    const recColor = metrics.isNyquistSatisfied ? '#059669' : '#e11d48';
    const methodLabel =
      reconstructionMethod === 'sinc'
        ? 'Sinc LPF @ fs/2'
        : reconstructionMethod === 'zoh'
          ? 'Zero-Order Hold'
          : 'Linear Interp';

    return [
      {
        x: tViewArr,
        y: Array.from(sim.amContinuousView),
        type: 'scatter',
        mode: 'lines',
        name: 'Original Continuous s(t)',
        line: { color: 'rgba(37, 99, 235, 0.45)', width: 1.5, dash: 'dot' },
      },
      {
        x: tViewArr,
        y: Array.from(sim.reconstructedView),
        type: 'scatter',
        mode: 'lines',
        name: `Reconstructed (${methodLabel})`,
        line: { color: recColor, width: 2.1 },
      },
      {
        x: tSampledArr,
        y: Array.from(sim.amSampledView),
        type: 'scatter',
        mode: 'markers',
        name: 'Discrete Samples',
        marker: {
          color: '#0f172a',
          size: 4.5,
          opacity: 0.55,
        },
      },
    ];
  }, [
    tViewArr,
    tSampledArr,
    sim.amContinuousView,
    sim.reconstructedView,
    sim.amSampledView,
    metrics.isNyquistSatisfied,
    reconstructionMethod,
  ]);

  // Graph E: Frequency Spectrum (Original vs Actual Sampled + Component & Alias Markers)
  const spectrumPlotData = useMemo(() => {
    const origFreqs = Array.from(sim.spectrumOriginal.freqsSingle);
    const origY =
      spectrumScale === 'linear'
        ? Array.from(sim.spectrumOriginal.ampSingle)
        : Array.from(sim.spectrumOriginal.dbSingle);

    const sampFreqs = Array.from(sim.spectrumSampled.freqsSingle);
    const sampY =
      spectrumScale === 'linear'
        ? Array.from(sim.spectrumSampled.ampSingle)
        : Array.from(sim.spectrumSampled.dbSingle);

    const maxPlotFreq = showFullNyquistSpan
      ? Math.max(metrics.fMaxHz * 1.25, metrics.nyquistLimitHz * 1.08)
      : Math.max(
          metrics.fMaxHz * 1.25,
          Math.min(metrics.nyquistLimitHz * 1.12, metrics.fMaxHz * 2.1)
        );

    const lookupAmplitudeAt = (
      spec: typeof sim.spectrumOriginal,
      freqHz: number
    ): number => {
      const bin = Math.min(
        spec.freqsSingle.length - 1,
        Math.max(0, Math.round(freqHz / spec.df))
      );
      // Local max within ±2 bins for exact window peak
      let best = spectrumScale === 'linear' ? 0 : -120;
      for (
        let b = Math.max(0, bin - 2);
        b <= Math.min(spec.freqsSingle.length - 1, bin + 2);
        b++
      ) {
        const val =
          spectrumScale === 'linear' ? spec.ampSingle[b] : spec.dbSingle[b];
        if (val > best) best = val;
      }
      return best;
    };

    const origMarkerX: number[] = [];
    const origMarkerY: number[] = [];
    const origMarkerText: string[] = [];

    const aliasMarkerX: number[] = [];
    const aliasMarkerY: number[] = [];
    const aliasMarkerText: string[] = [];

    for (const comp of metrics.components) {
      origMarkerX.push(comp.originalFreqHz);
      origMarkerY.push(lookupAmplitudeAt(sim.spectrumOriginal, comp.originalFreqHz));
      const shortTag =
        comp.id === 'lsb'
          ? `LSB (${comp.originalFreqHz.toFixed(0)} Hz)`
          : comp.id === 'carrier'
            ? `Carrier (${comp.originalFreqHz.toFixed(0)} Hz)`
            : `USB (${comp.originalFreqHz.toFixed(0)} Hz)`;
      origMarkerText.push(shortTag);

      if (comp.exceedsNyquistLimit) {
        aliasMarkerX.push(comp.aliasedFreqHz);
        aliasMarkerY.push(
          lookupAmplitudeAt(sim.spectrumSampled, comp.aliasedFreqHz)
        );
        const aliasTag =
          comp.id === 'lsb'
            ? `Alias(LSB)→${comp.aliasedFreqHz.toFixed(0)} Hz`
            : comp.id === 'carrier'
              ? `Alias(fc)→${comp.aliasedFreqHz.toFixed(0)} Hz`
              : `Alias(USB)→${comp.aliasedFreqHz.toFixed(0)} Hz`;
        aliasMarkerText.push(aliasTag);
      }
    }

    const sampledColor = metrics.isNyquistSatisfied ? '#059669' : '#dc2626';

    const traces: Data[] = [
      {
        x: origFreqs,
        y: origY,
        type: 'scatter',
        mode: 'lines',
        name: 'Original AM Spectrum |S(f)|',
        line: { color: '#2563eb', width: 2, dash: 'dash' },
      },
      {
        x: sampFreqs,
        y: sampY,
        type: 'scatter',
        mode: 'lines',
        name: `Sampled Spectrum |S_s(f)| (0 to fs/2 = ${metrics.nyquistLimitHz.toFixed(0)} Hz)`,
        line: { color: sampledColor, width: 2.2 },
        fill: spectrumScale === 'linear' ? 'tozeroy' : undefined,
        fillcolor: metrics.isNyquistSatisfied
          ? 'rgba(5, 150, 105, 0.12)'
          : 'rgba(220, 38, 38, 0.14)',
      },
      {
        x: origMarkerX,
        y: origMarkerY,
        type: 'scatter',
        mode: 'text+markers',
        name: 'True AM Components (LSB / fc / USB)',
        text: origMarkerText,
        textposition: 'top center',
        textfont: { size: 10, color: '#1d4ed8' },
        marker: { color: '#1d4ed8', size: 8, symbol: 'circle' },
      },
    ];

    if (aliasMarkerX.length > 0) {
      traces.push({
        x: aliasMarkerX,
        y: aliasMarkerY,
        type: 'scatter',
        mode: 'text+markers',
        name: 'Aliased / Boundary Components',
        text: aliasMarkerText,
        textposition: 'top center',
        textfont: { size: 10, color: '#b91c1c' },
        marker: {
          color: '#dc2626',
          size: 9,
          symbol: 'diamond',
          line: { color: '#ffffff', width: 1 },
        },
      });
    }

    const yHeadroom =
      spectrumScale === 'linear' ? Math.max(ac * 1.35, 0.5) : 22;
    const yMin = spectrumScale === 'linear' ? 0 : -85;

    const layout: Partial<Layout> = {
      title: {
        text: `E. Frequency Spectrum — Original AM vs. Sampled Signal (Nyquist Limit fs/2 = ${metrics.nyquistLimitHz.toFixed(0)} Hz)`,
      },
      xaxis: {
        title: { text: 'Frequency f (Hz)' },
        range: [0, maxPlotFreq],
      },
      yaxis: {
        title: {
          text: spectrumScale === 'linear' ? 'Amplitude (V)' : 'Magnitude (dBV)',
        },
        range: [yMin, yHeadroom],
      },
      shapes: [
        // Folding limit vertical line at fs/2
        {
          type: 'line',
          x0: metrics.nyquistLimitHz,
          x1: metrics.nyquistLimitHz,
          y0: yMin,
          y1: yHeadroom,
          line: {
            color: metrics.isNyquistSatisfied ? '#0f766e' : '#dc2626',
            width: 2,
            dash: 'dashdot',
          },
        },
        // Shaded folding zone above fs/2
        ...(metrics.nyquistLimitHz < maxPlotFreq
          ? [
              {
                type: 'rect' as const,
                x0: metrics.nyquistLimitHz,
                x1: maxPlotFreq,
                y0: yMin,
                y1: yHeadroom,
                fillcolor: 'rgba(220, 38, 38, 0.05)',
                line: { width: 0 },
                layer: 'below' as const,
              },
            ]
          : []),
      ],
      annotations: [
        {
          x: metrics.nyquistLimitHz,
          y: yHeadroom * 0.94,
          text: `fs/2 = ${metrics.nyquistLimitHz.toFixed(0)} Hz`,
          showarrow: false,
          xanchor:
            metrics.nyquistLimitHz > maxPlotFreq * 0.8 ? 'right' : 'left',
          xshift: metrics.nyquistLimitHz > maxPlotFreq * 0.8 ? -6 : 6,
          font: {
            size: 10,
            color: metrics.isNyquistSatisfied ? '#0f766e' : '#b91c1c',
            family: 'IBM Plex Mono, monospace',
          },
          bgcolor: 'rgba(255,255,255,0.85)',
        },
      ],
    };

    return { traces, layout };
  }, [
    sim.spectrumOriginal,
    sim.spectrumSampled,
    spectrumScale,
    showFullNyquistSpan,
    metrics,
    ac,
  ]);

  const applyExperiment = (
    id: ExperimentId,
    preset: { fm: number; fc: number; fs: number; ac: number; mu: number },
    options?: { antiAliasing?: boolean }
  ) => {
    setActiveExperiment(id);
    setAntiAliasingEnabled(options?.antiAliasing ?? false);
    setReconstructionMethod('sinc');
    onApplyPreset(preset);
  };

  return (
    <div className="space-y-5">
      {/* Dynamic Aliasing Indicator Status Card (Section 5) */}
      <div
        className={`rounded-lg border-2 p-4 transition-colors ${
          metrics.isNyquistSatisfied
            ? 'border-emerald-300 dark:border-emerald-400/40 bg-emerald-50/90 dark:bg-emerald-500/18'
            : 'border-rose-300 dark:border-rose-400/40 bg-rose-50/95 dark:bg-rose-500/18'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            {metrics.isNyquistSatisfied ? (
              <CheckCircle2 className="mt-0.5 h-6 w-6 shrink-0 text-emerald-700 dark:text-emerald-300" />
            ) : (
              <AlertTriangle className="mt-0.5 h-6 w-6 shrink-0 text-rose-700 dark:text-rose-300" />
            )}
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`rounded px-2.5 py-0.5 text-xs font-bold uppercase tracking-wider ${
                    metrics.isNyquistSatisfied
                      ? 'bg-emerald-700 text-white'
                      : 'bg-rose-700 text-white'
                  }`}
                >
                  {metrics.isNyquistSatisfied
                    ? 'NO ALIASING'
                    : 'ALIASING / UNDERSAMPLING'}
                </span>
                {metrics.isCriticalBoundary && (
                  <span className="rounded border border-amber-400 dark:border-amber-400/50 bg-amber-100 dark:bg-amber-500/20 px-2 py-0.5 text-[11px] font-semibold text-amber-900 dark:text-amber-200">
                    Critical Nyquist Boundary (fs ≈ 2(fc + fm))
                  </span>
                )}
              </div>
              <p
                className={`mt-1.5 text-xs ${
                  metrics.isNyquistSatisfied
                    ? 'text-emerald-900 dark:text-emerald-200'
                    : 'text-rose-900 dark:text-rose-200'
                }`}
              >
                {metrics.isNyquistSatisfied ? (
                  <>
                    Direct sampling condition satisfied:{' '}
                    <span className="font-mono font-semibold">
                      fs ({metrics.fs.toFixed(0)} Hz) &gt; 2(fc + fm) (
                      {metrics.nyquistSamplingFreqHz.toFixed(0)} Hz)
                    </span>
                    . All AM spectral components (LSB, Carrier, USB) lie below{' '}
                    <span className="font-mono">
                      fs/2 = {metrics.nyquistLimitHz.toFixed(0)} Hz
                    </span>{' '}
                    for unambiguous reconstruction.
                  </>
                ) : (
                  <>
                    Insufficient sampling rate:{' '}
                    <span className="font-mono font-semibold">
                      fs ({metrics.fs.toFixed(0)} Hz) ≤ 2(fc + fm) (
                      {metrics.nyquistSamplingFreqHz.toFixed(0)} Hz)
                    </span>
                    .{' '}
                    {metrics.samplingMarginHz === 0
                      ? 'Sampling right at the Nyquist boundary hits zero-crossing phase ambiguity and finite-filter roll-off at fs/2.'
                      : `Spectral energy above fs/2 (${metrics.nyquistLimitHz.toFixed(0)} Hz) folds into the baseband [0, ${metrics.nyquistLimitHz.toFixed(0)} Hz].`}
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="text-right font-mono text-xs tabular-nums">
            <div className="text-slate-600 dark:text-slate-400">
              Reconstruction ρ:{' '}
              <span
                className={`font-bold ${
                  metrics.reconstructionCorrelation > 0.98
                    ? 'text-emerald-800 dark:text-emerald-300'
                    : 'text-rose-800 dark:text-rose-300'
                }`}
              >
                {metrics.reconstructionCorrelation.toFixed(4)}
              </span>
            </div>
            <div className="text-slate-600 dark:text-slate-400">
              RMSE:{' '}
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                {metrics.reconstructionRmseV.toFixed(3)} V
              </span>{' '}
              ({metrics.reconstructionErrorPct.toFixed(1)}%)
            </div>
          </div>
        </div>

        {/* Dynamic Metric Tiles */}
        <div className="mt-3.5 grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded-md border border-white/70 dark:border-slate-700/60 bg-white/85 dark:bg-[#131C2E]/90 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Selected fs
            </div>
            <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {metrics.fs.toFixed(0)} Hz
            </div>
            <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
              fs/2 = {metrics.nyquistLimitHz.toFixed(0)} Hz
            </div>
          </div>

          <div className="rounded-md border border-white/70 dark:border-slate-700/60 bg-white/85 dark:bg-[#131C2E]/90 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Required Nyquist
            </div>
            <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {metrics.nyquistSamplingFreqHz.toFixed(0)} Hz
            </div>
            <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
              2(fc + fm)
            </div>
          </div>

          <div className="rounded-md border border-white/70 dark:border-slate-700/60 bg-white/85 dark:bg-[#131C2E]/90 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Sampling Margin
            </div>
            <div
              className={`mt-0.5 font-mono text-sm font-bold tabular-nums ${
                metrics.samplingMarginHz > 0
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-700 dark:text-rose-300'
              }`}
            >
              {metrics.samplingMarginHz >= 0 ? '+' : ''}
              {metrics.samplingMarginHz.toFixed(0)} Hz
            </div>
            <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
              {metrics.oversamplingRatio.toFixed(2)}× Nyquist
            </div>
          </div>

          <div className="rounded-md border border-white/70 dark:border-slate-700/60 bg-white/85 dark:bg-[#131C2E]/90 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Message fm
            </div>
            <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {metrics.fm.toFixed(0)} Hz
            </div>
            <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
              BW = 2fm = {metrics.bandwidthHz.toFixed(0)} Hz
            </div>
          </div>

          <div className="rounded-md border border-white/70 dark:border-slate-700/60 bg-white/85 dark:bg-[#131C2E]/90 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Carrier fc
            </div>
            <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {metrics.fc.toFixed(0)} Hz
            </div>
            <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
              Ac={metrics.ac.toFixed(1)}V, μ={metrics.mu.toFixed(2)}
            </div>
          </div>

          <div className="rounded-md border border-white/70 dark:border-slate-700/60 bg-white/85 dark:bg-[#131C2E]/90 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Max Freq (fmax)
            </div>
            <div className="mt-0.5 font-mono text-sm font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              {metrics.fMaxHz.toFixed(0)} Hz
            </div>
            <div className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
              USB = fc + fm
            </div>
          </div>
        </div>

        {/* Exact Spectral Component Folding Breakdown */}
        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {metrics.components.map((comp) => (
            <div
              key={comp.id}
              className={`flex items-center justify-between rounded border px-3 py-1.5 font-mono text-[11px] tabular-nums ${
                comp.foldsBack
                  ? 'border-rose-200 dark:border-rose-400/30 bg-white dark:bg-[#131C2E] text-rose-900 dark:text-rose-200'
                  : comp.exceedsNyquistLimit
                    ? 'border-amber-300 dark:border-amber-400/40 bg-amber-50 dark:bg-amber-500/12 text-amber-900 dark:text-amber-200'
                    : 'border-emerald-200 dark:border-emerald-400/30 bg-white dark:bg-[#131C2E] text-slate-800 dark:text-slate-200'
              }`}
            >
              <div>
                <span className="font-semibold">{comp.label}</span>
                <div className="text-[10px] text-slate-500 dark:text-slate-400">
                  Amp = {comp.theoreticalAmpV.toFixed(2)} V
                </div>
              </div>
              <div className="text-right">
                <div>Orig: {comp.originalFreqHz.toFixed(0)} Hz</div>
                <div
                  className={
                    comp.foldsBack
                      ? 'font-bold text-rose-700 dark:text-rose-300'
                      : comp.exceedsNyquistLimit
                        ? 'font-bold text-amber-700 dark:text-amber-300'
                        : 'text-emerald-700 dark:text-emerald-300'
                  }
                >
                  {comp.foldsBack
                    ? `Aliases → ${comp.aliasedFreqHz.toFixed(0)} Hz`
                    : comp.exceedsNyquistLimit
                      ? `At fs/2 = ${comp.aliasedFreqHz.toFixed(0)} Hz`
                      : `Sampled @ ${comp.aliasedFreqHz.toFixed(0)} Hz`}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Interactive Parameter Console (Section 2) */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-4 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-2.5">
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-blue-700 dark:text-sky-300" />
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Direct AM Sampling &amp; Reconstruction Controls
            </h2>
          </div>
          {inputSourceNote && (
            <span className="text-[11px] text-slate-500 dark:text-slate-400">{inputSourceNote}</span>
          )}
        </div>

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
          <ControlSlider
            label="Sampling Frequency (fs)"
            value={fs}
            min={150}
            max={maxFsSlider}
            step={10}
            unit="Hz"
            decimals={0}
            helperText={`Nyquist = ${metrics.nyquistSamplingFreqHz.toFixed(0)} Hz`}
            onChange={(v) => {
              setActiveExperiment(null);
              onFsChange(v);
            }}
          />
          <ControlSlider
            label="Message Frequency (fm)"
            value={fm}
            min={5}
            max={250}
            step={1}
            unit="Hz"
            decimals={0}
            helperText={`B_AM = ${(2 * fm).toFixed(0)} Hz`}
            onChange={(v) => {
              setActiveExperiment(null);
              onFmChange(v);
            }}
          />
          <ControlSlider
            label="Carrier Frequency (fc)"
            value={fc}
            min={120}
            max={1500}
            step={10}
            unit="Hz"
            decimals={0}
            helperText={`f_max = ${(fc + fm).toFixed(0)} Hz`}
            onChange={(v) => {
              setActiveExperiment(null);
              onFcChange(v);
            }}
          />
          <ControlSlider
            label="Carrier Amplitude (Ac)"
            value={ac}
            min={0.5}
            max={5.0}
            step={0.1}
            unit="V"
            decimals={2}
            onChange={(v) => {
              setActiveExperiment(null);
              onAcChange(v);
            }}
          />
          <ControlSlider
            label="Modulation Index (μ)"
            value={mu}
            min={0.0}
            max={2.2}
            step={0.05}
            unit="—"
            decimals={2}
            helperText={`Sideband = ${((mu * ac) / 2).toFixed(2)} V`}
            onChange={(v) => {
              setActiveExperiment(null);
              onMuChange(v);
            }}
          />

          {/* Reconstruction & Anti-Aliasing Controls */}
          <div className="space-y-2 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3">
            <div className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              DAC Reconstruction &amp; Pre-Filter
            </div>
            <div className="grid grid-cols-3 gap-1 rounded bg-slate-200/70 dark:bg-slate-800/80 p-0.5">
              {(
                [
                  { id: 'sinc', label: 'Sinc LPF' },
                  { id: 'linear', label: 'Linear' },
                  { id: 'zoh', label: 'ZOH' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setReconstructionMethod(m.id)}
                  className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                    reconstructionMethod === m.id
                      ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <label className="flex items-center justify-between gap-2 pt-0.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
              <span>Pre-Sampling Anti-Aliasing LPF (0.46·fs)</span>
              <input
                type="checkbox"
                checked={antiAliasingEnabled}
                onChange={(e) => setAntiAliasingEnabled(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
              />
            </label>
          </div>
        </div>
      </div>

      {/* Interactive Predefined Experiments (Section 6) */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex items-center gap-2">
          <FlaskConical className="h-4 w-4 text-blue-700 dark:text-sky-300" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Interactive Sampling &amp; Aliasing Experiments
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
          {/* Experiment 1: Proper Sampling */}
          <div
            className={`rounded-md border p-3 text-xs space-y-2 ${
              activeExperiment === 'exp1'
                ? 'border-emerald-500 dark:border-emerald-400 bg-emerald-50/50 dark:bg-emerald-500/12'
                : 'border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-[#162033]/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Exp 1: Proper Sampling
              </span>
              <button
                type="button"
                onClick={() =>
                  applyExperiment('exp1', {
                    fm: 40,
                    fc: 400,
                    fs: 1800,
                    ac: 2.0,
                    mu: 0.6,
                  })
                }
                className="rounded bg-slate-900 dark:bg-sky-600 dark:shadow-[0_0_12px_rgba(56,189,248,0.3)] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 dark:hover:bg-sky-500"
              >
                Apply
              </button>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              Sets <span className="font-mono">fs = 1800 Hz</span> (&gt; 2× Nyquist
              limit 880 Hz) for <span className="font-mono">fc=400, fm=40</span>.
              Observe zero spectral folding and exact Sinc reconstruction.
            </p>
          </div>

          {/* Experiment 2: Undersampling */}
          <div
            className={`rounded-md border p-3 text-xs space-y-2 ${
              activeExperiment === 'exp2'
                ? 'border-rose-500 dark:border-rose-400 bg-rose-50/50 dark:bg-rose-500/12'
                : 'border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-[#162033]/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Exp 2: Undersampling
              </span>
              <button
                type="button"
                onClick={() =>
                  applyExperiment('exp2', {
                    fm: 40,
                    fc: 400,
                    fs: 600,
                    ac: 2.0,
                    mu: 0.6,
                  })
                }
                className="rounded bg-rose-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-rose-800"
              >
                Apply
              </button>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              Drops <span className="font-mono">fs = 600 Hz</span> (&lt; 880 Hz).
              Carrier (400→200 Hz), LSB (360→240 Hz), and USB (440→160 Hz) fold
              below fs/2, distorting the reconstructed AM wave.
            </p>
          </div>

          {/* Experiment 3: Increasing Message Frequency */}
          <div
            className={`rounded-md border p-3 text-xs space-y-2 ${
              activeExperiment === 'exp3'
                ? 'border-blue-500 dark:border-sky-400 bg-blue-50/50 dark:bg-sky-500/12'
                : 'border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-[#162033]/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Exp 3: Increasing fm (Fixed fc, fs)
              </span>
              <button
                type="button"
                onClick={() =>
                  applyExperiment('exp3', {
                    fm: 150,
                    fc: 400,
                    fs: 1000,
                    ac: 2.0,
                    mu: 0.6,
                  })
                }
                className="rounded bg-slate-900 dark:bg-sky-600 dark:shadow-[0_0_12px_rgba(56,189,248,0.3)] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 dark:hover:bg-sky-500"
              >
                Apply
              </button>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              Fixes <span className="font-mono">fc=400, fs=1000 Hz</span>{' '}
              (fs/2=500 Hz). Step <span className="font-mono">fm</span> upward to
              push USB past 500 Hz:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'fm=40 (OK)', fmVal: 40 },
                { label: 'fm=100 (Limit)', fmVal: 100 },
                { label: 'fm=150 (Alias)', fmVal: 150 },
              ].map((s) => (
                <button
                  key={s.fmVal}
                  type="button"
                  onClick={() =>
                    applyExperiment('exp3', {
                      fm: s.fmVal,
                      fc: 400,
                      fs: 1000,
                      ac: 2.0,
                      mu: 0.6,
                    })
                  }
                  className={`rounded border px-2 py-0.5 font-mono text-[10px] font-medium ${
                    fc === 400 && fs === 1000 && fm === s.fmVal
                      ? 'border-blue-600 dark:border-sky-400 bg-blue-600 text-white'
                      : 'border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {/* Experiment 4: Increasing Carrier Frequency */}
          <div
            className={`rounded-md border p-3 text-xs space-y-2 ${
              activeExperiment === 'exp4'
                ? 'border-blue-500 dark:border-sky-400 bg-blue-50/50 dark:bg-sky-500/12'
                : 'border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-[#162033]/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Exp 4: Increasing fc (Fixed fm, fs)
              </span>
              <button
                type="button"
                onClick={() =>
                  applyExperiment('exp4', {
                    fm: 40,
                    fc: 760,
                    fs: 1400,
                    ac: 2.0,
                    mu: 0.6,
                  })
                }
                className="rounded bg-slate-900 dark:bg-sky-600 dark:shadow-[0_0_12px_rgba(56,189,248,0.3)] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-800 dark:hover:bg-sky-500"
              >
                Apply
              </button>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              Fixes <span className="font-mono">fm=40, fs=1400 Hz</span>{' '}
              (fs/2=700 Hz). Increasing <span className="font-mono">fc</span>{' '}
              forces direct RF sampling beyond Nyquist:
            </p>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'fc=350 (OK)', fcVal: 350 },
                { label: 'fc=660 (Limit)', fcVal: 660 },
                { label: 'fc=760 (Alias)', fcVal: 760 },
              ].map((s) => (
                <button
                  key={s.fcVal}
                  type="button"
                  onClick={() =>
                    applyExperiment('exp4', {
                      fm: 40,
                      fc: s.fcVal,
                      fs: 1400,
                      ac: 2.0,
                      mu: 0.6,
                    })
                  }
                  className={`rounded border px-2 py-0.5 font-mono text-[10px] font-medium ${
                    fm === 40 && fs === 1400 && fc === s.fcVal
                      ? 'border-blue-600 dark:border-sky-400 bg-blue-600 text-white'
                      : 'border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  }`}
                >
                  {s.label}
                </button>
              ))}
            </div>
          </div>

          {/* Experiment 5: Critical Sampling */}
          <div
            className={`rounded-md border p-3 text-xs space-y-2 md:col-span-2 xl:col-span-2 ${
              activeExperiment === 'exp5'
                ? 'border-amber-500 dark:border-amber-400 bg-amber-50/60 dark:bg-amber-500/12'
                : 'border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-[#162033]/70'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Exp 5: Critical Sampling (Boundary fs = 2(fc + fm))
              </span>
              <button
                type="button"
                onClick={() =>
                  applyExperiment('exp5', {
                    fm: 40,
                    fc: 400,
                    fs: 880,
                    ac: 2.0,
                    mu: 0.6,
                  })
                }
                className="rounded bg-amber-700 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-amber-800"
              >
                Apply (fs = 880 Hz)
              </button>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              Sets <span className="font-mono">fs = 880 Hz = 2(400 + 40)</span>{' '}
              with zero guard band. In practice, sampling exactly at the
              theoretical boundary fails reliable reconstruction: an ideal
              brick-wall LPF is unrealizable, practical filters roll off the USB
              at <span className="font-mono">fs/2</span> (visible as −6 dB USB
              attenuation and non-zero RMSE in the Sinc LPF output), and any
              sine-phase component at <span className="font-mono">fs/2</span>{' '}
              would be sampled identically at zero crossings.
            </p>
          </div>
        </div>
      </div>

      {/* Synchronized Graphs A, B, C, D, E (Section 4) */}
      <div className="space-y-4">
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          {/* A. Original Message Signal */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              data={messageTraces}
              layout={{
                title: {
                  text: `A. Original Message Signal — m(t) = cos(2π·${fm}·t)`,
                },
                xaxis: { title: { text: 'Time t (ms)' }, range: timeRangeMs },
                yaxis: {
                  title: { text: 'Normalized Amplitude' },
                  range: [-1.25, 1.25],
                },
              }}
              height={260}
            />
          </div>

          {/* B. Original AM Signal */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              data={originalAmTraces}
              layout={{
                title: {
                  text: `B. Original AM Signal — s(t) = ${ac.toFixed(1)}[1 + ${mu.toFixed(2)}cos(2π·${fm}t)]cos(2π·${fc}t)`,
                },
                xaxis: { title: { text: 'Time t (ms)' }, range: timeRangeMs },
                yaxis: { title: { text: 'Amplitude (V)' } },
              }}
              height={260}
            />
          </div>

          {/* C. Sampled AM Signal */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              data={sampledAmTraces}
              layout={{
                title: {
                  text: `C. Sampled AM Signal — ${sim.tSampledViewMs.length} Samples at fs = ${fs} Hz (Ts = ${(1000 / fs).toFixed(2)} ms)`,
                },
                xaxis: { title: { text: 'Time t (ms)' }, range: timeRangeMs },
                yaxis: { title: { text: 'Amplitude (V)' } },
              }}
              height={280}
            />
          </div>

          {/* D. Reconstructed AM Signal */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              data={reconstructedAmTraces}
              layout={{
                title: {
                  text: `D. Reconstructed AM Signal — ρ = ${metrics.reconstructionCorrelation.toFixed(4)}, RMSE = ${metrics.reconstructionRmseV.toFixed(3)} V`,
                },
                xaxis: { title: { text: 'Time t (ms)' }, range: timeRangeMs },
                yaxis: { title: { text: 'Amplitude (V)' } },
              }}
              height={280}
            />
          </div>
        </div>

        {/* E. Frequency Spectrum */}
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-2.5 shadow-[var(--card-shadow)]">
          <div className="flex flex-wrap items-center justify-between gap-3 px-1 text-xs">
            <div className="font-mono text-slate-700 dark:text-slate-300 tabular-nums">
              LSB = {Math.abs(fc - fm).toFixed(0)} Hz · Carrier = {fc.toFixed(0)}{' '}
              Hz · USB = {(fc + fm).toFixed(0)} Hz ·{' '}
              <span
                className={
                  metrics.isNyquistSatisfied
                    ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                    : 'font-semibold text-rose-700 dark:text-rose-300'
                }
              >
                Nyquist Limit fs/2 = {metrics.nyquistLimitHz.toFixed(0)} Hz
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => setShowFullNyquistSpan((v) => !v)}
                className={`rounded border px-2.5 py-1 text-xs font-medium ${
                  showFullNyquistSpan
                    ? 'border-blue-600 dark:border-sky-400 bg-blue-50 dark:bg-sky-500/12 text-blue-700 dark:text-sky-300'
                    : 'border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B]'
                }`}
              >
                {showFullNyquistSpan ? 'Focus AM Band' : 'Show Full fs/2 Span'}
              </button>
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
            </div>
          </div>

          <PlotlyChart
            data={spectrumPlotData.traces}
            layout={spectrumPlotData.layout}
            height={360}
          />
        </div>
      </div>

      {/* Dynamic Educational Explanation (Section 7) */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex items-center gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-2.5">
          <Info className="h-4 w-4 text-blue-700 dark:text-sky-300" />
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Live Mathematical &amp; Physical Interpretation
          </h3>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-md bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              1. Why Carrier Frequency (fc = {fc} Hz) Dominates Direct Sampling
            </div>
            <p>
              Even though the baseband message oscillates at only{' '}
              <span className="font-mono font-semibold">{fm} Hz</span>, AM
              modulation translates the spectrum upward around{' '}
              <span className="font-mono font-semibold">fc = {fc} Hz</span>.
              Sampling the modulated RF waveform directly requires capturing the
              fast carrier oscillations, so the Nyquist rate depends on{' '}
              <span className="font-mono">fc + fm</span> rather than{' '}
              <span className="font-mono">fm</span> alone.
            </p>
          </div>

          <div className="rounded-md bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              2. Why Message Frequency (fm = {fm} Hz) Sets Occupied Bandwidth
            </div>
            <p>
              Expanding{' '}
              <span className="font-mono">
                Ac[1 + μ·cos(2πfmt)]cos(2πfct)
              </span>{' '}
              produces two symmetric sidebands at{' '}
              <span className="font-mono">
                fc − fm = {Math.abs(fc - fm)} Hz
              </span>{' '}
              and <span className="font-mono">fc + fm = {fc + fm} Hz</span>,
              each of amplitude{' '}
              <span className="font-mono">
                μAc/2 = {((mu * ac) / 2).toFixed(2)} V
              </span>
              . Thus occupied AM bandwidth is{' '}
              <span className="font-mono font-semibold">
                B_AM = 2fm = {2 * fm} Hz
              </span>
              .
            </p>
          </div>

          <div className="rounded-md bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              3. Why the Upper Sideband (f_max = {fc + fm} Hz) Sets the Nyquist Limit
            </div>
            <p>
              The highest spectral component in the AM waveform is the upper
              sideband{' '}
              <span className="font-mono font-semibold">
                f_max = fc + fm = {fc + fm} Hz
              </span>
              . For real-valued sampling without spectral folding,{' '}
              <span className="font-mono font-semibold">
                fs &gt; 2(fc + fm) = {metrics.nyquistSamplingFreqHz} Hz
              </span>
              . At your current{' '}
              <span className="font-mono">fs = {fs} Hz</span>, the margin is{' '}
              <span
                className={`font-mono font-semibold ${
                  metrics.samplingMarginHz > 0
                    ? 'text-emerald-700 dark:text-emerald-300'
                    : 'text-rose-700 dark:text-rose-300'
                }`}
              >
                {metrics.samplingMarginHz >= 0 ? '+' : ''}
                {metrics.samplingMarginHz} Hz
              </span>
              .
            </p>
          </div>

          <div className="rounded-md bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              4. How Undersampling Causes Spectral Folding &amp; Overlap
            </div>
            <p>
              {metrics.isNyquistSatisfied ? (
                <>
                  At <span className="font-mono">fs = {fs} Hz</span>, all three
                  components lie strictly below{' '}
                  <span className="font-mono">fs/2 = {fs / 2} Hz</span>, so the
                  periodic spectral replicas spaced by{' '}
                  <span className="font-mono">±k·fs</span> never overlap the
                  baseband <span className="font-mono">[0, fs/2]</span>. Try
                  lowering <span className="font-mono">fs</span> below{' '}
                  <span className="font-mono">
                    {metrics.nyquistSamplingFreqHz} Hz
                  </span>{' '}
                  to watch peaks mirror across <span className="font-mono">fs/2</span>.
                </>
              ) : (
                <>
                  Because <span className="font-mono">fs/2 = {fs / 2} Hz</span>,
                  any component <span className="font-mono">f &gt; fs/2</span>{' '}
                  folds to{' '}
                  <span className="font-mono">|f − round(f/fs)·fs|</span>:{' '}
                  {metrics.components
                    .filter((c) => c.foldsBack)
                    .map(
                      (c) =>
                        `${c.originalFreqHz.toFixed(0)}→${c.aliasedFreqHz.toFixed(0)} Hz`
                    )
                    .join(', ') || 'USB sits right at the fs/2 folding boundary'}
                  .{metrics.hasSpectralOverlap ? ' Folded tones collide in the sampled spectrum!' : ''}
                </>
              )}
            </p>
          </div>
        </div>

        <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            5. Why Aliasing Cannot Be Removed After Sampling:{' '}
          </span>
          Once discrete samples are captured without an analog anti-aliasing
          filter, an aliased tone at{' '}
          <span className="font-mono">f_alias &lt; fs/2</span> produces the{' '}
          <em>exact same sample sequence</em> as a genuine signal at{' '}
          <span className="font-mono">f_alias</span>. Post-sampling low-pass
          reconstruction (Graph D) therefore passes the folded frequencies
          unchanged. Enabling the{' '}
          <span className="font-semibold">
            Pre-Sampling Anti-Aliasing LPF (0.46·fs)
          </span>{' '}
          removes components above <span className="font-mono">fs/2</span>{' '}
          <em>before</em> sampling—preventing foldback, though sacrificing
          high-frequency AM content when <span className="font-mono">fs</span>{' '}
          is too low.
        </div>
      </div>
    </div>
  );
}
