import { useMemo, useState } from 'react';
import type { Data, Layout } from 'plotly.js';
import { PlotlyChart } from './PlotlyChart';
import {
  computeSampledArrayCTFT,
  computeSampledArrayHilbert,
} from '../dsp/mediaInputs';

interface SignalTransformsPanelProps {
  primaryLabel: string;
  primaryTime: ArrayLike<number>;
  primarySignal: ArrayLike<number>;
  secondaryLabel?: string;
  secondaryTime?: ArrayLike<number>;
  secondarySignal?: ArrayLike<number>;
  defaultMaxFreqHz: number;
  freqSpanMaxHz?: number;
  timeUnit?: 's' | 'ms' | 'norm';
  freqUnitLabel?: string;
}

function downsampleForTransform(
  tArr: ArrayLike<number>,
  xArr: ArrayLike<number>,
  maxSamples = 1200
): { t: number[]; x: number[] } {
  const N = Math.min(tArr.length, xArr.length);
  if (N === 0) return { t: [0], x: [0] };
  if (N <= maxSamples) {
    return { t: Array.from(tArr), x: Array.from(xArr) };
  }
  const t: number[] = new Array(maxSamples);
  const x: number[] = new Array(maxSamples);
  const stride = (N - 1) / (maxSamples - 1);
  for (let i = 0; i < maxSamples; i++) {
    const idx = Math.round(i * stride);
    t[i] = tArr[idx];
    x[i] = xArr[idx];
  }
  return { t, x };
}

export function SignalTransformsPanel({
  primaryLabel,
  primaryTime,
  primarySignal,
  secondaryLabel,
  secondaryTime,
  secondarySignal,
  defaultMaxFreqHz,
  freqSpanMaxHz,
  timeUnit = 's',
  freqUnitLabel = 'Hz',
}: SignalTransformsPanelProps) {
  const [transformMode, setTransformMode] = useState<'fourier' | 'hilbert'>(
    'fourier'
  );
  const [fourierView, setFourierView] = useState<'mag-phase' | 'real-imag'>(
    'mag-phase'
  );
  const [hilbertView, setHilbertView] = useState<
    'pair-envelope' | 'phase-freq'
  >('pair-envelope');
  const [inspectTarget, setInspectTarget] = useState<'primary' | 'secondary'>(
    'primary'
  );
  const [fMax, setFMax] = useState<number>(defaultMaxFreqHz);

  const effectiveTarget =
    inspectTarget === 'secondary' && secondarySignal && secondaryTime
      ? 'secondary'
      : 'primary';

  const activeData = useMemo(() => {
    const tSrc =
      effectiveTarget === 'secondary' && secondaryTime
        ? secondaryTime
        : primaryTime;
    const xSrc =
      effectiveTarget === 'secondary' && secondarySignal
        ? secondarySignal
        : primarySignal;
    return downsampleForTransform(tSrc, xSrc, 1200);
  }, [
    effectiveTarget,
    primaryTime,
    primarySignal,
    secondaryTime,
    secondarySignal,
  ]);

  const effectiveLabel =
    effectiveTarget === 'secondary' && secondaryLabel
      ? secondaryLabel
      : primaryLabel;

  const spanMax = Math.max(10, freqSpanMaxHz ?? defaultMaxFreqHz * 2.5);
  const clampedFMax = Math.max(5, Math.min(spanMax, fMax));

  const fourier = useMemo(
    () => computeSampledArrayCTFT(activeData.x, activeData.t, clampedFMax, 401),
    [activeData, clampedFMax]
  );

  const hilbert = useMemo(
    () => computeSampledArrayHilbert(activeData.x, activeData.t),
    [activeData]
  );

  const plotTimes = useMemo(
    () =>
      timeUnit === 'ms' ? hilbert.t.map((v) => v * 1000) : hilbert.t,
    [hilbert.t, timeUnit]
  );

  const timeAxisLabel =
    timeUnit === 'ms'
      ? 'Time t (ms)'
      : timeUnit === 'norm'
        ? 'Normalized Scan Coordinate u'
        : 'Time t (s)';

  const magTraces: Data[] = [
    {
      x: fourier.f,
      y: fourier.magnitude,
      type: 'scatter',
      mode: 'lines',
      name: `|X(f)| (${effectiveLabel})`,
      line: { color: '#2563eb', width: 2 },
    },
  ];
  const phaseTraces: Data[] = [
    {
      x: fourier.f,
      y: fourier.phaseDeg,
      type: 'scatter',
      mode: 'lines',
      name: '∠X(f) (°)',
      line: { color: '#0f766e', width: 1.6 },
    },
  ];
  const realImagTraces: Data[] = [
    {
      x: fourier.f,
      y: fourier.real,
      type: 'scatter',
      mode: 'lines',
      name: 'Re{X(f)}',
      line: { color: '#2563eb', width: 1.8 },
    },
    {
      x: fourier.f,
      y: fourier.imag,
      type: 'scatter',
      mode: 'lines',
      name: 'Im{X(f)}',
      line: { color: '#dc2626', width: 1.6 },
    },
  ];

  const hilbertPairTraces: Data[] = [
    {
      x: plotTimes,
      y: hilbert.x,
      type: 'scatter',
      mode: 'lines',
      name: `x(t) — ${effectiveLabel}`,
      line: { color: '#0f172a', width: 1.7 },
    },
    {
      x: plotTimes,
      y: hilbert.hilbert,
      type: 'scatter',
      mode: 'lines',
      name: 'H{x(t)} (−90° Hilbert)',
      line: { color: '#2563eb', width: 1.7 },
    },
    {
      x: plotTimes,
      y: hilbert.instantaneousAmplitude,
      type: 'scatter',
      mode: 'lines',
      name: '|z(t)| Analytic Envelope',
      line: { color: '#d97706', width: 2, dash: 'dash' },
    },
  ];

  const instPhaseTraces: Data[] = [
    {
      x: plotTimes,
      y: hilbert.instantaneousPhaseDeg,
      type: 'scatter',
      mode: 'lines',
      name: 'Unwrapped Phase θ(t) (°)',
      line: { color: '#0f766e', width: 1.8 },
    },
  ];
  const instFreqTraces: Data[] = [
    {
      x: plotTimes,
      y: hilbert.instantaneousFreqHz,
      type: 'scatter',
      mode: 'lines',
      name: `Instantaneous Freq f_i(t) (${freqUnitLabel})`,
      line: { color: '#7c3aed', width: 1.8 },
    },
  ];

  const baseLayout: Partial<Layout> = {
    xaxis: { title: { text: `Frequency f (${freqUnitLabel})` } },
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-4 py-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
            <button
              type="button"
              onClick={() => setTransformMode('fourier')}
              className={`rounded px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                transformMode === 'fourier'
                  ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Fourier Transform (CTFT)
            </button>
            <button
              type="button"
              onClick={() => setTransformMode('hilbert')}
              className={`rounded px-3 py-1 text-xs font-semibold whitespace-nowrap ${
                transformMode === 'hilbert'
                  ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              Hilbert &amp; Analytic Signal
            </button>
          </div>

          {secondarySignal && secondaryTime && secondaryLabel && (
            <div className="flex items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
              <button
                type="button"
                onClick={() => setInspectTarget('primary')}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  effectiveTarget === 'primary'
                    ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {primaryLabel}
              </button>
              <button
                type="button"
                onClick={() => setInspectTarget('secondary')}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  effectiveTarget === 'secondary'
                    ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {secondaryLabel}
              </button>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {transformMode === 'fourier' ? (
            <>
              <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <span>Span ±fmax:</span>
                <input
                  type="range"
                  min={Math.max(5, Math.round(spanMax * 0.05))}
                  max={Math.round(spanMax)}
                  step={Math.max(1, Math.round(spanMax * 0.02))}
                  value={clampedFMax}
                  onChange={(e) => setFMax(Number(e.target.value))}
                  className="lab-slider w-28"
                />
                <span className="font-mono font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                  ±{clampedFMax} {freqUnitLabel}
                </span>
              </div>
              <div className="flex items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-0.5">
                <button
                  type="button"
                  onClick={() => setFourierView('mag-phase')}
                  className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    fourierView === 'mag-phase'
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Mag &amp; Phase
                </button>
                <button
                  type="button"
                  onClick={() => setFourierView('real-imag')}
                  className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                    fourierView === 'real-imag'
                      ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Real &amp; Imag
                </button>
              </div>
            </>
          ) : (
            <div className="flex items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-0.5">
              <button
                type="button"
                onClick={() => setHilbertView('pair-envelope')}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  hilbertView === 'pair-envelope'
                    ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                H&#123;x&#125; &amp; Envelope |z(t)|
              </button>
              <button
                type="button"
                onClick={() => setHilbertView('phase-freq')}
                className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                  hilbertView === 'phase-freq'
                    ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                Inst. Phase &amp; Freq
              </button>
            </div>
          )}
        </div>
      </div>

      {transformMode === 'fourier' ? (
        fourierView === 'mag-phase' ? (
          <div className="space-y-4">
            <PlotlyChart
              data={magTraces}
              layout={{
                ...baseLayout,
                title: { text: `CTFT Magnitude |X(f)| — ${effectiveLabel}` },
                yaxis: { title: { text: '|X(f)| (V·s)' } },
              }}
              height={290}
            />
            <PlotlyChart
              data={phaseTraces}
              layout={{
                ...baseLayout,
                title: { text: `CTFT Phase ∠X(f) — ${effectiveLabel}` },
                yaxis: { title: { text: 'Phase (°)' }, range: [-190, 190] },
              }}
              height={240}
            />
          </div>
        ) : (
          <PlotlyChart
            data={realImagTraces}
            layout={{
              ...baseLayout,
              title: {
                text: `CTFT Real Re{X(f)} & Imaginary Im{X(f)} — ${effectiveLabel}`,
              },
              yaxis: { title: { text: 'Amplitude (V·s)' } },
            }}
            height={360}
          />
        )
      ) : hilbertView === 'pair-envelope' ? (
        <PlotlyChart
          data={hilbertPairTraces}
          layout={{
            title: {
              text: `Hilbert Transform H{x(t)} & Analytic Envelope |z(t)| — ${effectiveLabel}`,
            },
            xaxis: { title: { text: timeAxisLabel } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
          height={350}
        />
      ) : (
        <div className="space-y-4">
          <PlotlyChart
            data={instPhaseTraces}
            layout={{
              title: {
                text: `Analytic Signal Instantaneous Phase θ(t) — ${effectiveLabel}`,
              },
              xaxis: { title: { text: timeAxisLabel } },
              yaxis: { title: { text: 'Unwrapped Phase (°)' } },
            }}
            height={260}
          />
          <PlotlyChart
            data={instFreqTraces}
            layout={{
              title: {
                text: `Instantaneous Frequency f_i(t) = (1/2π) dθ/dt — ${effectiveLabel}`,
              },
              xaxis: { title: { text: timeAxisLabel } },
              yaxis: { title: { text: `Frequency (${freqUnitLabel})` } },
            }}
            height={250}
          />
        </div>
      )}

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-2.5 shadow-[var(--card-shadow)]">
        <div className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            {transformMode === 'fourier'
              ? 'Continuous-Time Fourier Analysis: '
              : 'Hilbert & Analytic Signal Analysis: '}
          </span>
          {transformMode === 'fourier'
            ? fourier.theoreticalSummary
            : hilbert.theoreticalRelationship}
        </div>
        {transformMode === 'fourier' && fourier.dominantFrequencies.length > 0 && (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {fourier.dominantFrequencies.map((pk, idx) => (
              <div
                key={`${pk.frequencyHz}-${idx}`}
                className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2.5 py-1.5 font-mono text-[11px] tabular-nums"
              >
                <div className="text-slate-500 dark:text-slate-400">Peak {idx + 1}</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {pk.frequencyHz.toFixed(1)} {freqUnitLabel} · {pk.magnitude.toFixed(3)}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
