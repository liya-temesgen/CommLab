import { useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { ControlSlider } from '../components/ControlSlider';
import { LabEducationalPanel } from '../components/LabEducationalPanel';
import { PlotlyChart } from '../components/PlotlyChart';
import { generateSignal } from '../dsp/signals';
import type { SignalParams, WaveformType, WindowType } from '../dsp/types';

export const DEFAULT_SIGNAL_PARAMS: SignalParams = {
  waveform: 'sinusoid',
  amplitude: 2.0,
  frequency: 50,
  phaseDeg: 0,
  dcOffset: 0,
  samplingRate: 1000,
  duration: 0.1,
  dutyCycle: 0.25,
  windowType: 'hann',
};

const WAVEFORM_OPTIONS: { id: WaveformType; label: string }[] = [
  { id: 'sinusoid', label: 'Sinusoidal' },
  { id: 'triangle', label: 'Triangular' },
  { id: 'square', label: 'Square Wave' },
  { id: 'pulse', label: 'Pulse Train' },
];

export function SignalGeneratorLab() {
  const [params, setParams] = useState<SignalParams>(DEFAULT_SIGNAL_PARAMS);
  const [spectrumMode, setSpectrumMode] = useState<'single' | 'double'>('single');
  const [magnitudeScale, setMagnitudeScale] = useState<'linear' | 'db'>('linear');
  const [showContinuousRef, setShowContinuousRef] = useState(true);
  const [showAliasOverlay, setShowAliasOverlay] = useState(true);

  const { signal, spectrum } = useMemo(() => generateSignal(params), [params]);
  const { metrics } = signal;

  const updateParam = <K extends keyof SignalParams>(key: K, value: SignalParams[K]) => {
    setParams((prev) => ({ ...prev, [key]: value }));
  };

  // Construct reconstructed alias sinusoid when Nyquist is violated (for sinusoid)
  const timeTraces = useMemo<Data[]>(() => {
    const traces: Data[] = [];
    const tMs = Array.from(signal.t, (v) => v * 1000);
    const tContMs = Array.from(signal.tContinuous, (v) => v * 1000);

    if (showContinuousRef) {
      traces.push({
        x: tContMs,
        y: Array.from(signal.xContinuous),
        type: 'scatter',
        mode: 'lines',
        name: 'Continuous Reference x(t)',
        line: { color: '#94a3b8', width: 1.5, dash: 'dot' },
        hovertemplate: 't = %{x:.2f} ms<br>x(t) = %{y:.3f} V<extra></extra>',
      });
    }

    if (!metrics.isNyquistSatisfied && showAliasOverlay && params.waveform === 'sinusoid') {
      const fAlias = metrics.aliasFrequencyHz;
      const phiRad = (params.phaseDeg * Math.PI) / 180;
      const k = Math.round(params.frequency / params.samplingRate);
      // Determine effective sign of folded phase
      const sign = params.frequency - k * params.samplingRate >= 0 ? 1 : -1;
      const yAlias = Array.from(signal.tContinuous, (tc) =>
        params.amplitude * Math.cos(2 * Math.PI * fAlias * tc + sign * phiRad) + params.dcOffset
      );
      traces.push({
        x: tContMs,
        y: yAlias,
        type: 'scatter',
        mode: 'lines',
        name: `Reconstructed Alias (${fAlias.toFixed(1)} Hz)`,
        line: { color: '#dc2626', width: 2, dash: 'dash' },
        hovertemplate: 't = %{x:.2f} ms<br>Alias = %{y:.3f} V<extra></extra>',
      });
    }

    traces.push({
      x: tMs,
      y: Array.from(signal.x),
      type: 'scatter',
      mode: signal.t.length <= 220 ? 'lines+markers' : 'lines',
      name: `Sampled x[n] (fs = ${params.samplingRate} Hz)`,
      line: { color: '#2563eb', width: 2 },
      marker: { color: '#1d4ed8', size: 5 },
      hovertemplate: 't = %{x:.3f} ms<br>x[n] = %{y:.4f} V<extra></extra>',
    });

    return traces;
  }, [signal, params, metrics, showContinuousRef, showAliasOverlay]);

  const timeLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `Time-Domain Waveform — ${WAVEFORM_OPTIONS.find((w) => w.id === params.waveform)?.label}`,
      },
      xaxis: { title: { text: 'Time t (ms)' } },
      yaxis: { title: { text: 'Amplitude x(t) (V)' } },
    }),
    [params.waveform]
  );

  const spectrumTraces = useMemo<Data[]>(() => {
    if (spectrumMode === 'single') {
      const xVals = Array.from(spectrum.freqsSingle);
      const yVals =
        magnitudeScale === 'linear'
          ? Array.from(spectrum.ampSingle)
          : Array.from(spectrum.dbSingle);
      return [
        {
          x: xVals,
          y: yVals,
          type: 'scatter',
          mode: 'lines',
          name: magnitudeScale === 'linear' ? '|X(f)| Single-Sided (V)' : '|X(f)| (dBV)',
          line: { color: '#0891b2', width: 2 },
          fill: magnitudeScale === 'linear' ? 'tozeroy' : undefined,
          fillcolor: 'rgba(8, 145, 178, 0.12)',
          hovertemplate:
            magnitudeScale === 'linear'
              ? 'f = %{x:.2f} Hz<br>|X(f)| = %{y:.4f} V<extra></extra>'
              : 'f = %{x:.2f} Hz<br>Mag = %{y:.2f} dBV<extra></extra>',
        },
      ];
    } else {
      const xVals = Array.from(spectrum.freqsDouble);
      const yVals =
        magnitudeScale === 'linear'
          ? Array.from(spectrum.ampDouble)
          : Array.from(spectrum.ampDouble, (a) => 20 * Math.log10(Math.max(a, 1e-12)));
      return [
        {
          x: xVals,
          y: yVals,
          type: 'scatter',
          mode: 'lines',
          name: magnitudeScale === 'linear' ? '|X(f)| Double-Sided (V)' : '|X(f)| (dBV)',
          line: { color: '#2563eb', width: 2 },
          fill: magnitudeScale === 'linear' ? 'tozeroy' : undefined,
          fillcolor: 'rgba(37, 99, 235, 0.10)',
          hovertemplate:
            magnitudeScale === 'linear'
              ? 'f = %{x:.2f} Hz<br>|X(f)| = %{y:.4f} V<extra></extra>'
              : 'f = %{x:.2f} Hz<br>Mag = %{y:.2f} dBV<extra></extra>',
        },
      ];
    }
  }, [spectrum, spectrumMode, magnitudeScale]);

  const spectrumLayout = useMemo<Partial<Layout>>(() => {
    const nyquistLimit = params.samplingRate / 2;
    const isSingle = spectrumMode === 'single';
    return {
      title: {
        text: `FFT Frequency Spectrum (${spectrum.fftSize}-pt Radix-2, ${
          params.windowType === 'hann' ? 'Hann Window' : 'Rectangular Window'
        })`,
      },
      xaxis: {
        title: { text: 'Frequency f (Hz)' },
        range: isSingle ? [0, nyquistLimit] : [-nyquistLimit, nyquistLimit],
      },
      yaxis: {
        title: { text: magnitudeScale === 'linear' ? 'Amplitude |X(f)| (V)' : 'Magnitude (dBV)' },
        range: magnitudeScale === 'db' ? [-90, 20] : undefined,
      },
      annotations: isSingle
        ? [
            {
              x: metrics.measuredPeakFreqHz,
              y:
                magnitudeScale === 'linear'
                  ? metrics.measuredPeakAmpV
                  : 20 * Math.log10(Math.max(metrics.measuredPeakAmpV, 1e-12)),
              text: `Peak: ${metrics.measuredPeakFreqHz.toFixed(2)} Hz (${metrics.measuredPeakAmpV.toFixed(3)} V)`,
              showarrow: true,
              arrowhead: 2,
              ax: 36,
              ay: -28,
              font: { family: 'IBM Plex Mono, monospace', size: 11, color: '#0f172a' },
              bgcolor: '#ffffff',
              bordercolor: '#cbd5e1',
              borderpad: 4,
            },
          ]
        : [],
    };
  }, [params.samplingRate, params.windowType, spectrum.fftSize, spectrumMode, magnitudeScale, metrics]);

  return (
    <div className="space-y-6">
      {/* Lab Header & Nyquist Telemetry Banner */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Signal Generator &amp; FFT Spectrum Analyzer
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            Generate real sampled waveforms, measure normalized FFT spectra, and test the Nyquist
            sampling theorem.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div
            className={`rounded-md border px-3 py-1.5 text-xs font-medium ${
              metrics.isNyquistSatisfied
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-amber-300 bg-amber-50 text-amber-900'
            }`}
          >
            {metrics.isNyquistSatisfied ? (
              <span>
                ● Nominal · Nyquist Satisfied (f<sub>s</sub> = {params.samplingRate} Hz &gt; 2f ={' '}
                {metrics.nyquistRateHz} Hz)
              </span>
            ) : (
              <span>
                ▲ Aliasing Active · f<sub>s</sub> ({params.samplingRate} Hz) ≤ 2f (
                {metrics.nyquistRateHz} Hz) → f<sub>alias</sub> ={' '}
                {metrics.aliasFrequencyHz.toFixed(2)} Hz
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => setParams(DEFAULT_SIGNAL_PARAMS)}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </button>
        </div>
      </div>

      {/* Main Two-Column Laboratory Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Control Console */}
        <aside className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
          <div>
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Waveform Shape
            </span>
            <div className="mt-2 grid grid-cols-2 gap-1.5 rounded-md bg-slate-100 p-1">
              {WAVEFORM_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => updateParam('waveform', opt.id)}
                  className={`rounded px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
                    params.waveform === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-4 border-t border-slate-100 pt-4">
            <ControlSlider
              label="Amplitude (A)"
              value={params.amplitude}
              min={0.1}
              max={10}
              step={0.1}
              unit="V"
              decimals={2}
              onChange={(v) => updateParam('amplitude', v)}
            />
            <ControlSlider
              label="Signal Frequency (f)"
              value={params.frequency}
              min={1}
              max={1000}
              step={1}
              unit="Hz"
              decimals={0}
              onChange={(v) => updateParam('frequency', v)}
            />
            <ControlSlider
              label="Phase Shift (φ)"
              value={params.phaseDeg}
              min={-180}
              max={180}
              step={5}
              unit="deg"
              decimals={0}
              onChange={(v) => updateParam('phaseDeg', v)}
            />
            <ControlSlider
              label="DC Offset (C)"
              value={params.dcOffset}
              min={-5}
              max={5}
              step={0.1}
              unit="V"
              decimals={2}
              onChange={(v) => updateParam('dcOffset', v)}
            />
            {params.waveform === 'pulse' && (
              <ControlSlider
                label="Pulse Duty Cycle (D)"
                value={params.dutyCycle * 100}
                min={5}
                max={95}
                step={5}
                unit="%"
                decimals={0}
                onChange={(v) => updateParam('dutyCycle', v / 100)}
              />
            )}
          </div>

          <div className="space-y-4 border-t border-slate-100 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Sampling &amp; FFT Configuration
            </span>
            <ControlSlider
              label="Sampling Frequency (fs)"
              value={params.samplingRate}
              min={50}
              max={5000}
              step={10}
              unit="Hz"
              decimals={0}
              helperText={`Nyquist = ${metrics.nyquistLimitHz.toFixed(0)} Hz`}
              onChange={(v) => updateParam('samplingRate', v)}
            />
            <ControlSlider
              label="Capture Duration (T)"
              value={params.duration}
              min={0.02}
              max={1.0}
              step={0.01}
              unit="s"
              decimals={2}
              helperText={`${metrics.sampleCount} samples`}
              onChange={(v) => updateParam('duration', v)}
            />

            <div className="space-y-1.5">
              <div className="text-xs font-medium text-slate-700">FFT Window Function</div>
              <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
                {(['hann', 'rectangular'] as WindowType[]).map((w) => (
                  <button
                    key={w}
                    type="button"
                    onClick={() => updateParam('windowType', w)}
                    className={`rounded px-2.5 py-1 text-xs font-medium capitalize transition-colors ${
                      params.windowType === w
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {w}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2 pt-1 text-xs text-slate-700">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showContinuousRef}
                  onChange={(e) => setShowContinuousRef(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Overlay continuous-time reference x(t)</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showAliasOverlay}
                  onChange={(e) => setShowAliasOverlay(e.target.checked)}
                  className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                />
                <span>Overlay reconstructed alias wave when f<sub>s</sub> ≤ 2f</span>
              </label>
            </div>
          </div>
        </aside>

        {/* Right Interactive Plots & Measurements */}
        <div className="space-y-5 lg:col-span-8">
          <PlotlyChart data={timeTraces} layout={timeLayout} height={330} />

          {/* Spectrum Toolbar + Plot */}
          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2">
              <div className="flex items-center gap-2 text-xs text-slate-600">
                <span className="font-semibold text-slate-900">Spectrum View</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">
                  Δf = {spectrum.df.toFixed(3)} Hz
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono tabular-nums">N_fft = {spectrum.fftSize}</span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setSpectrumMode('single')}
                    className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      spectrumMode === 'single'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Single-Sided (0..fs/2)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpectrumMode('double')}
                    className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      spectrumMode === 'double'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Double-Sided (-fs/2..+fs/2)
                  </button>
                </div>

                <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setMagnitudeScale('linear')}
                    className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      magnitudeScale === 'linear'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Linear (V)
                  </button>
                  <button
                    type="button"
                    onClick={() => setMagnitudeScale('db')}
                    className={`rounded px-2.5 py-1 text-xs font-medium whitespace-nowrap ${
                      magnitudeScale === 'db'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Log (dBV)
                  </button>
                </div>
              </div>
            </div>

            <PlotlyChart data={spectrumTraces} layout={spectrumLayout} height={330} />
          </div>

          {/* Numerical Comparison Readout Table */}
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <h2 className="text-sm font-semibold text-slate-900">
                Measured Simulation vs. Theoretical Parameters
              </h2>
              <span className="text-xs text-slate-500 font-mono tabular-nums">
                L = {metrics.sampleCount} samples · fs = {params.samplingRate} Hz · T ={' '}
                {params.duration.toFixed(2)} s
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Measured FFT Peak
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {metrics.measuredPeakFreqHz.toFixed(2)}{' '}
                  <span className="text-xs font-normal text-slate-500">Hz</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Amp: {metrics.measuredPeakAmpV.toFixed(3)} V
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  RMS Voltage
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {metrics.measuredRmsV.toFixed(3)}{' '}
                  <span className="text-xs font-normal text-slate-500">V</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Theory: {metrics.theoreticalRmsV.toFixed(3)} V
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Average Power (1Ω)
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {metrics.measuredPowerW.toFixed(3)}{' '}
                  <span className="text-xs font-normal text-slate-500">W</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Theory: {metrics.theoreticalPowerW.toFixed(3)} W
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  DC Mean / Range
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {metrics.measuredMeanV.toFixed(3)}{' '}
                  <span className="text-xs font-normal text-slate-500">V</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Theory: {metrics.theoreticalMeanV.toFixed(3)} V
                </div>
              </div>
            </div>

            {!metrics.isNyquistSatisfied && (
              <div className="mt-4 rounded-md border border-amber-200 bg-amber-50 p-3.5 text-xs leading-relaxed text-amber-950">
                <span className="font-semibold">Aliasing Explanation: </span>
                Because the sampling frequency f<sub>s</sub> = {params.samplingRate} Hz is not
                greater than twice the signal frequency (2f = {metrics.nyquistRateHz} Hz), high
                frequencies fold back into the baseband [0, f<sub>s</sub>/2]. Your {params.frequency}{' '}
                Hz tone is indistinguishable from a continuous sinusoid at{' '}
                <span className="font-mono font-semibold">
                  f<sub>alias</sub> = |f − round(f/f<sub>s</sub>)·f<sub>s</sub>| ={' '}
                  {metrics.aliasFrequencyHz.toFixed(2)} Hz
                </span>
                , which matches the red dashed alias curve and the FFT spectrum peak.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Educational Theory, Equations & Experiments */}
      <LabEducationalPanel
        title="Signal Generation, Sampling & Fourier Spectrum"
        summary="Continuous-time signals x(t) are sampled every Ts = 1/fs seconds to produce discrete sequence x[n] = x(nTs). To uniquely represent a bandlimited signal of maximum frequency fmax without spectral folding (aliasing), the Nyquist sampling condition fs > 2fmax must hold. The Fast Fourier Transform (FFT) computes discrete frequency bins spaced by Δf = fs / N_fft."
        equations={[
          {
            label: 'Sinusoidal Signal Equation',
            formula: 'x(t) = A cos(2πft + φ) + C',
            description:
              'A = peak amplitude (V), f = frequency (Hz), φ = phase (rad), C = DC offset (V).',
          },
          {
            label: 'Nyquist Sampling Criterion & Aliasing',
            formula: 'fs > 2 fmax   |   f_alias = |f − k·fs|,  k = round(f / fs)',
            description:
              'When fs ≤ 2f, components above fs/2 fold down into [0, fs/2] at f_alias.',
          },
          {
            label: 'Discrete Fourier Transform & Single-Sided Normalization',
            formula: 'X[k] = Σ x[n]·w[n]·e^(−j2πkn/N),   |X_1s[k]| = 2|X[k]| / Σw[n]  (0 < k < N/2)',
            description:
              'Dividing by the coherent window sum Σw[n] recovers true peak voltage A in Volts.',
          },
        ]}
        parameterNotes={[
          { name: 'Amplitude (A)', unit: 'V', role: 'Peak excursion above/below the DC offset C.' },
          { name: 'Frequency (f)', unit: 'Hz', role: 'Fundamental repetition rate in cycles per second.' },
          { name: 'Phase (φ)', unit: 'deg', role: 'Initial angle offset at t = 0 s.' },
          { name: 'Sampling Rate (fs)', unit: 'Hz', role: 'Samples captured per second; Nyquist limit is fs/2.' },
          { name: 'Window (w[n])', unit: '—', role: 'Hann suppresses spectral sidelobes; Rectangular maximizes frequency resolution.' },
        ]}
        experiments={[
          {
            title: '1. Nyquist Violation & Aliasing',
            goal: 'Sample an 85 Hz sinusoid at fs = 100 Hz (below the 170 Hz Nyquist rate).',
            expectedObservation:
              'The sampled points follow the red dashed 15 Hz alias wave, and the FFT spectrum peaks at 15.0 Hz instead of 85 Hz.',
            onApply: () => {
              setParams({
                waveform: 'sinusoid',
                amplitude: 2.0,
                frequency: 85,
                phaseDeg: 0,
                dcOffset: 0,
                samplingRate: 100,
                duration: 0.25,
                dutyCycle: 0.25,
                windowType: 'hann',
              });
              setSpectrumMode('single');
              setMagnitudeScale('linear');
            },
          },
          {
            title: '2. Square Wave Odd Harmonics',
            goal: 'Inspect the Fourier series of a 40 Hz, 2.0 V square wave.',
            expectedObservation:
              'Spectrum shows odd harmonics at 40 Hz (4A/π ≈ 2.55 V), 120 Hz (≈ 0.85 V), 200 Hz (≈ 0.51 V), verifying 1/n harmonic decay.',
            onApply: () => {
              setParams({
                waveform: 'square',
                amplitude: 2.0,
                frequency: 40,
                phaseDeg: 0,
                dcOffset: 0,
                samplingRate: 2000,
                duration: 0.2,
                dutyCycle: 0.5,
                windowType: 'hann',
              });
              setSpectrumMode('single');
              setMagnitudeScale('linear');
            },
          },
          {
            title: '3. Spectral Leakage Comparison',
            goal: 'Observe non-integer cycle leakage using a 53 Hz tone with Rectangular vs Hann window.',
            expectedObservation:
              'Switch to dBV scale and toggle between Rectangular and Hann windows to see sidelobe suppression drop from −13 dB to below −31 dB.',
            onApply: () => {
              setParams({
                waveform: 'sinusoid',
                amplitude: 1.0,
                frequency: 53,
                phaseDeg: 0,
                dcOffset: 0,
                samplingRate: 1000,
                duration: 0.1,
                dutyCycle: 0.25,
                windowType: 'rectangular',
              });
              setSpectrumMode('single');
              setMagnitudeScale('db');
            },
          },
        ]}
        helpSteps={[
          'Select a waveform (Sinusoidal, Triangular, Square, or Pulse) in the left console.',
          'Adjust Amplitude, Frequency, Phase, and DC Offset and observe real-time changes in both time and frequency domains.',
          'Lower the Sampling Frequency (fs) below 2×f to trigger aliasing and watch the discrete samples trace the lower-frequency alias.',
          'Toggle Single-Sided vs Double-Sided and Linear (V) vs Log (dBV) to inspect negative-frequency symmetry and harmonic roll-off.',
        ]}
      />
    </div>
  );
}
