import { useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { ControlSlider } from '../components/ControlSlider';
import { LabEducationalPanel } from '../components/LabEducationalPanel';
import { PlotlyChart } from '../components/PlotlyChart';
import { simulateAM } from '../dsp/am';
import type { AMParams, WindowType } from '../dsp/types';

export const DEFAULT_AM_PARAMS: AMParams = {
  messageWaveform: 'sinusoid',
  messageAmplitude: 1.0,
  messageFrequency: 25,
  carrierAmplitude: 2.0,
  carrierFrequency: 400,
  modulationIndex: 0.5,
  linkModulationIndex: true,
  samplingRate: 8000,
  duration: 0.12,
  envelopeTauMs: 10, // Optimal near 1000 / sqrt(400 * 25) = 10 ms
  loPhaseErrorDeg: 0,
  loFreqOffsetHz: 0,
  windowType: 'hann',
};

export function AMModulationLab() {
  const [params, setParams] = useState<AMParams>(DEFAULT_AM_PARAMS);
  const [activeStageTab, setActiveStageTab] = useState<'mod' | 'spectrum' | 'demod'>('mod');
  const [showCarrierTrace, setShowCarrierTrace] = useState(false);
  const [showIdealEnvelope, setShowIdealEnvelope] = useState(true);
  const [showTargetMessage, setShowTargetMessage] = useState(true);
  const [showEnvelopeTrace, setShowEnvelopeTrace] = useState(true);
  const [showCoherentTrace, setShowCoherentTrace] = useState(true);
  const [showRawDiodeCap, setShowRawDiodeCap] = useState(false);
  const [spectrumScale, setSpectrumScale] = useState<'linear' | 'db'>('linear');

  const sim = useMemo(() => simulateAM(params), [params]);
  const { metrics } = sim;

  const handleAmChange = (newAm: number) => {
    setParams((prev) => ({
      ...prev,
      messageAmplitude: newAm,
      modulationIndex: prev.linkModulationIndex ? newAm / prev.carrierAmplitude : prev.modulationIndex,
    }));
  };

  const handleAcChange = (newAc: number) => {
    setParams((prev) => ({
      ...prev,
      carrierAmplitude: newAc,
      modulationIndex: prev.linkModulationIndex ? prev.messageAmplitude / newAc : prev.modulationIndex,
    }));
  };

  const handleMuChange = (newMu: number) => {
    setParams((prev) => ({
      ...prev,
      modulationIndex: newMu,
      messageAmplitude: prev.linkModulationIndex
        ? Number((newMu * prev.carrierAmplitude).toFixed(3))
        : prev.messageAmplitude,
    }));
  };

  const toggleLink = (linked: boolean) => {
    setParams((prev) => ({
      ...prev,
      linkModulationIndex: linked,
      modulationIndex: linked ? prev.messageAmplitude / prev.carrierAmplitude : prev.modulationIndex,
    }));
  };

  const tMs = useMemo(() => Array.from(sim.t, (v) => v * 1000), [sim.t]);

  // 1. Modulation Stage Time-Domain Traces
  const modulationTraces = useMemo<Data[]>(() => {
    const traces: Data[] = [
      {
        x: tMs,
        y: Array.from(sim.modulated),
        type: 'scatter',
        mode: 'lines',
        name: 'AM Modulated s(t)',
        line: { color: '#2563eb', width: 1.4 },
        hovertemplate: 't = %{x:.2f} ms<br>s(t) = %{y:.3f} V<extra></extra>',
      },
      {
        x: tMs,
        y: Array.from(sim.message),
        type: 'scatter',
        mode: 'lines',
        name: 'Original Message m(t)',
        line: { color: '#059669', width: 2 },
        hovertemplate: 't = %{x:.2f} ms<br>m(t) = %{y:.3f} V<extra></extra>',
      },
    ];

    if (showCarrierTrace) {
      traces.push({
        x: tMs,
        y: Array.from(sim.carrier),
        type: 'scatter',
        mode: 'lines',
        name: 'Carrier c(t)',
        line: { color: '#94a3b8', width: 1, dash: 'dot' },
      });
    }

    if (showIdealEnvelope) {
      traces.push(
        {
          x: tMs,
          y: Array.from(sim.idealEnvelopeUpper),
          type: 'scatter',
          mode: 'lines',
          name: 'Upper Envelope |Ac(1 + μ·m_n)|',
          line: { color: '#dc2626', width: 2, dash: 'dash' },
        },
        {
          x: tMs,
          y: Array.from(sim.idealEnvelopeLower),
          type: 'scatter',
          mode: 'lines',
          name: 'Lower Envelope',
          line: { color: '#dc2626', width: 1.5, dash: 'dash' },
          showlegend: false,
        }
      );
    }

    return traces;
  }, [tMs, sim, showCarrierTrace, showIdealEnvelope]);

  const modulationLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `AM Modulated Waveform & Envelope (μ = ${(params.linkModulationIndex
          ? params.messageAmplitude / params.carrierAmplitude
          : params.modulationIndex
        ).toFixed(2)} · ${metrics.modulationRegime})`,
      },
      xaxis: { title: { text: 'Time t (ms)' } },
      yaxis: { title: { text: 'Voltage (V)' } },
    }),
    [params, metrics.modulationRegime]
  );

  // 2. RF & Baseband Frequency Spectrum Traces
  const spectrumTraces = useMemo<Data[]>(() => {
    const freqs = Array.from(sim.spectrumModulated.freqsSingle);
    const modY =
      spectrumScale === 'linear'
        ? Array.from(sim.spectrumModulated.ampSingle)
        : Array.from(sim.spectrumModulated.dbSingle);
    const msgY =
      spectrumScale === 'linear'
        ? Array.from(sim.spectrumMessage.ampSingle)
        : Array.from(sim.spectrumMessage.dbSingle);

    return [
      {
        x: freqs,
        y: modY,
        type: 'scatter',
        mode: 'lines',
        name: 'AM Spectrum |S(f)|',
        line: { color: '#2563eb', width: 2 },
        fill: spectrumScale === 'linear' ? 'tozeroy' : undefined,
        fillcolor: 'rgba(37, 99, 235, 0.10)',
        hovertemplate:
          spectrumScale === 'linear'
            ? 'f = %{x:.2f} Hz<br>|S(f)| = %{y:.4f} V<extra></extra>'
            : 'f = %{x:.2f} Hz<br>|S(f)| = %{y:.2f} dBV<extra></extra>',
      },
      {
        x: freqs,
        y: msgY,
        type: 'scatter',
        mode: 'lines',
        name: 'Baseband Message |M(f)|',
        line: { color: '#059669', width: 1.8, dash: 'dot' },
        hovertemplate:
          spectrumScale === 'linear'
            ? 'f = %{x:.2f} Hz<br>|M(f)| = %{y:.4f} V<extra></extra>'
            : 'f = %{x:.2f} Hz<br>|M(f)| = %{y:.2f} dBV<extra></extra>',
      },
    ];
  }, [sim.spectrumModulated, sim.spectrumMessage, spectrumScale]);

  const spectrumLayout = useMemo<Partial<Layout>>(() => {
    const fc = params.carrierFrequency;
    const fm = params.messageFrequency;
    const maxSpan = Math.min(params.samplingRate / 2, Math.max(fc + fm * 4, 150));

    const yVal = (v: number) =>
      spectrumScale === 'linear' ? v : 20 * Math.log10(Math.max(v, 1e-12));

    return {
      title: {
        text: `AM Frequency Spectrum — Carrier (fc = ${fc} Hz) & Sidebands (fc ± fm, BAM = 2W = ${2 * fm} Hz)`,
      },
      xaxis: {
        title: { text: 'Frequency f (Hz)' },
        range: [0, maxSpan],
      },
      yaxis: {
        title: { text: spectrumScale === 'linear' ? 'Amplitude (V)' : 'Magnitude (dBV)' },
        range: spectrumScale === 'db' ? [-85, 20] : undefined,
      },
      annotations: [
        {
          x: fc,
          y: yVal(metrics.measuredCarrierPeakV),
          text: `Carrier<br>${fc} Hz (${metrics.measuredCarrierPeakV.toFixed(2)} V)`,
          showarrow: true,
          arrowhead: 2,
          ax: 0,
          ay: -36,
          font: { family: 'IBM Plex Mono, monospace', size: 10, color: '#0f172a' },
          bgcolor: '#ffffff',
          bordercolor: '#cbd5e1',
          borderpad: 3,
        },
        {
          x: Math.max(0, fc - fm),
          y: yVal(metrics.measuredLowerSidebandV),
          text: `LSB (${Math.max(0, fc - fm)} Hz)`,
          showarrow: true,
          arrowhead: 2,
          ax: -42,
          ay: -24,
          font: { family: 'IBM Plex Mono, monospace', size: 10, color: '#1d4ed8' },
          bgcolor: '#ffffff',
          bordercolor: '#bfdbfe',
          borderpad: 3,
        },
        {
          x: fc + fm,
          y: yVal(metrics.measuredUpperSidebandV),
          text: `USB (${fc + fm} Hz)`,
          showarrow: true,
          arrowhead: 2,
          ax: 42,
          ay: -24,
          font: { family: 'IBM Plex Mono, monospace', size: 10, color: '#1d4ed8' },
          bgcolor: '#ffffff',
          bordercolor: '#bfdbfe',
          borderpad: 3,
        },
      ],
    };
  }, [params.carrierFrequency, params.messageFrequency, params.samplingRate, spectrumScale, metrics]);

  // 3. Demodulation Comparison Time-Domain Traces
  const demodTraces = useMemo<Data[]>(() => {
    const mu = params.linkModulationIndex
      ? params.messageAmplitude / params.carrierAmplitude
      : params.modulationIndex;
    const expectedScale = params.carrierAmplitude * mu;
    const expectedMsg = Array.from(
      sim.normalizedMessage,
      (mn) => expectedScale * mn
    );

    const traces: Data[] = [];

    if (showEnvelopeTrace) {
      traces.push({
        x: tMs,
        y: Array.from(sim.demodEnvelope),
        type: 'scatter',
        mode: 'lines',
        name: `Envelope Detector (RC τ=${params.envelopeTauMs.toFixed(1)} ms)`,
        line: { color: '#d97706', width: 2.2 },
        hovertemplate: 't = %{x:.2f} ms<br>Envelope = %{y:.3f} V<extra></extra>',
      });
    }

    if (showCoherentTrace) {
      traces.push({
        x: tMs,
        y: Array.from(sim.demodCoherent),
        type: 'scatter',
        mode: 'lines',
        name: `Coherent Detector (Δφ=${params.loPhaseErrorDeg}°)`,
        line: { color: '#059669', width: 2.4 },
        hovertemplate: 't = %{x:.2f} ms<br>Coherent = %{y:.3f} V<extra></extra>',
      });
    }

    if (showRawDiodeCap) {
      traces.push({
        x: tMs,
        y: Array.from(sim.diodeEnvelopeRaw),
        type: 'scatter',
        mode: 'lines',
        name: 'Diode Capacitor Voltage (pre-DC block)',
        line: { color: '#94a3b8', width: 1.5 },
        hovertemplate: 't = %{x:.2f} ms<br>V_cap = %{y:.3f} V<extra></extra>',
      });
    }

    // Draw Target Message LAST so it remains clearly visible on top of overlapping detector curves
    if (showTargetMessage) {
      traces.push({
        x: tMs,
        y: expectedMsg,
        type: 'scatter',
        mode: 'lines',
        name: 'Target Message (Ac·μ·m_n(t))',
        line: { color: '#0f172a', width: 2.4, dash: 'dash' },
        hovertemplate: 't = %{x:.2f} ms<br>Target = %{y:.3f} V<extra></extra>',
      });
    }

    return traces;
  }, [
    tMs,
    sim,
    params,
    showTargetMessage,
    showEnvelopeTrace,
    showCoherentTrace,
    showRawDiodeCap,
  ]);

  const demodLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: 'Demodulated Message Comparison: Diode + RC Envelope vs. Coherent Detector',
      },
      xaxis: { title: { text: 'Time t (ms)' } },
      yaxis: { title: { text: 'Recovered Amplitude (V)' } },
    }),
    []
  );

  // Demodulated Spectra
  const demodSpectrumTraces = useMemo<Data[]>(() => {
    const freqs = Array.from(sim.spectrumEnvelope.freqsSingle);
    const mu = params.linkModulationIndex
      ? params.messageAmplitude / params.carrierAmplitude
      : params.modulationIndex;
    const msgScale =
      params.messageAmplitude > 0 ? (params.carrierAmplitude * mu) / params.messageAmplitude : 1;

    return [
      {
        x: freqs,
        y: Array.from(sim.spectrumEnvelope.ampSingle),
        type: 'scatter',
        mode: 'lines',
        name: 'Envelope Output |M_env(f)|',
        line: { color: '#d97706', width: 2.2 },
      },
      {
        x: freqs,
        y: Array.from(sim.spectrumCoherent.ampSingle),
        type: 'scatter',
        mode: 'lines',
        name: 'Coherent Output |M_coh(f)|',
        line: { color: '#059669', width: 2.2 },
      },
      {
        x: freqs,
        y: Array.from(sim.spectrumMessage.ampSingle, (v) => v * msgScale),
        type: 'scatter',
        mode: 'lines',
        name: 'Target Message |M(f)|',
        line: { color: '#0f172a', width: 2, dash: 'dash' },
      },
    ];
  }, [
    sim.spectrumEnvelope,
    sim.spectrumCoherent,
    sim.spectrumMessage,
    params.linkModulationIndex,
    params.messageAmplitude,
    params.carrierAmplitude,
    params.modulationIndex,
  ]);

  const demodSpectrumLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: 'Baseband Output Spectra (Shows Harmonic Distortion During Over-modulation)',
      },
      xaxis: {
        title: { text: 'Frequency f (Hz)' },
        range: [0, Math.min(params.samplingRate / 2, params.messageFrequency * 8)],
      },
      yaxis: { title: { text: 'Amplitude (V)' } },
    }),
    [params.samplingRate, params.messageFrequency]
  );

  const effectiveMu = params.linkModulationIndex
    ? params.messageAmplitude / params.carrierAmplitude
    : params.modulationIndex;

  return (
    <div className="space-y-6">
      {/* Header & Regime Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            AM Modulation &amp; Demodulation Laboratory
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            Explore conventional DSB-FC amplitude modulation, sideband spectrum (B<sub>AM</sub> = 2W),
            diode RC envelope detection, and coherent synchronous detection.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            className={`rounded-md border px-3 py-1.5 text-xs font-medium tabular-nums ${
              metrics.modulationRegime === 'Over-modulated'
                ? 'border-rose-200 bg-rose-50 text-rose-900'
                : metrics.modulationRegime === 'Critical (100%)'
                  ? 'border-blue-200 bg-blue-50 text-blue-900'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            {metrics.modulationRegime === 'Over-modulated'
              ? `▲ Over-modulated (μ = ${effectiveMu.toFixed(2)} > 1.0)`
              : metrics.modulationRegime === 'Critical (100%)'
                ? `● 100% Modulation (μ = ${effectiveMu.toFixed(2)})`
                : `● Under-modulated (μ = ${effectiveMu.toFixed(2)} < 1.0)`}
          </div>

          <button
            type="button"
            onClick={() => setParams(DEFAULT_AM_PARAMS)}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </button>
        </div>
      </div>

      {/* Quick Modulation Regime Buttons */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-700 mr-1">Modulation Regimes:</span>
          <button
            type="button"
            onClick={() => handleMuChange(0.5)}
            className={`rounded-md border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              Math.abs(effectiveMu - 0.5) < 0.05
                ? 'border-blue-600 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Under-modulation (μ = 0.50)
          </button>
          <button
            type="button"
            onClick={() => handleMuChange(1.0)}
            className={`rounded-md border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              Math.abs(effectiveMu - 1.0) < 0.04
                ? 'border-blue-600 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            100% Modulation (μ = 1.00)
          </button>
          <button
            type="button"
            onClick={() => handleMuChange(1.5)}
            className={`rounded-md border px-3 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              effectiveMu > 1.05
                ? 'border-rose-600 bg-rose-50 text-rose-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Over-modulation (μ = 1.50)
          </button>
        </div>

        {/* Visualization Stage Switch */}
        <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setActiveStageTab('mod')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'mod'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Modulation &amp; Envelope
          </button>
          <button
            type="button"
            onClick={() => setActiveStageTab('spectrum')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'spectrum'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Frequency Spectrum
          </button>
          <button
            type="button"
            onClick={() => setActiveStageTab('demod')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'demod'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Envelope vs. Coherent
          </button>
        </div>
      </div>

      {/* Main Split Console */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controls Column */}
        <aside className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Message &amp; Carrier
              </span>
              <div className="flex items-center gap-1 rounded bg-slate-100 p-0.5">
                {(['sinusoid', 'triangle', 'square'] as const).map((wf) => (
                  <button
                    key={wf}
                    type="button"
                    onClick={() => setParams((p) => ({ ...p, messageWaveform: wf }))}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium capitalize ${
                      params.messageWaveform === wf
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {wf === 'sinusoid' ? 'Sine' : wf}
                  </button>
                ))}
              </div>
            </div>

            <ControlSlider
              label="Message Amplitude (Am)"
              value={params.messageAmplitude}
              min={0.1}
              max={6.0}
              step={0.05}
              unit="V"
              decimals={2}
              onChange={handleAmChange}
            />
            <ControlSlider
              label="Message Frequency (fm)"
              value={params.messageFrequency}
              min={5}
              max={150}
              step={1}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, messageFrequency: v }))}
            />
            <ControlSlider
              label="Carrier Amplitude (Ac)"
              value={params.carrierAmplitude}
              min={0.5}
              max={5.0}
              step={0.1}
              unit="V"
              decimals={2}
              onChange={handleAcChange}
            />
            <ControlSlider
              label="Carrier Frequency (fc)"
              value={params.carrierFrequency}
              min={100}
              max={2000}
              step={10}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, carrierFrequency: v }))}
            />

            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">Modulation Index (μ)</span>
                <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={params.linkModulationIndex}
                    onChange={(e) => toggleLink(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Link μ = Am / Ac</span>
                </label>
              </div>
              <ControlSlider
                label="Index μ"
                value={effectiveMu}
                min={0.0}
                max={2.2}
                step={0.05}
                unit="—"
                decimals={2}
                helperText={`${(effectiveMu * 100).toFixed(0)}% mod`}
                onChange={handleMuChange}
              />
            </div>
          </div>

          {/* Demodulator Controls */}
          <div className="space-y-4 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Demodulator Parameters
              </span>
              <button
                type="button"
                onClick={() =>
                  setParams((p) => ({
                    ...p,
                    envelopeTauMs: Number(metrics.recommendedTauMs.toFixed(1)),
                  }))
                }
                className="text-[11px] font-medium text-blue-700 hover:underline"
              >
                Auto RC τ ({metrics.recommendedTauMs.toFixed(1)} ms)
              </button>
            </div>

            <ControlSlider
              label="Envelope RC Constant (τ)"
              value={params.envelopeTauMs}
              min={0.5}
              max={60}
              step={0.5}
              unit="ms"
              decimals={1}
              helperText={`Opt: ${metrics.recommendedTauMs.toFixed(1)} ms`}
              onChange={(v) => setParams((p) => ({ ...p, envelopeTauMs: v }))}
            />

            <ControlSlider
              label="Coherent LO Phase Error (Δφ)"
              value={params.loPhaseErrorDeg}
              min={-180}
              max={180}
              step={5}
              unit="deg"
              decimals={0}
              helperText={`Gain: cos(Δφ)=${Math.cos((params.loPhaseErrorDeg * Math.PI) / 180).toFixed(2)}`}
              onChange={(v) => setParams((p) => ({ ...p, loPhaseErrorDeg: v }))}
            />

            <ControlSlider
              label="Coherent LO Freq Offset (Δf)"
              value={params.loFreqOffsetHz}
              min={-25}
              max={25}
              step={1}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, loFreqOffsetHz: v }))}
            />
          </div>

          {/* Sampling & Window */}
          <div className="space-y-4 border-t border-slate-100 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Simulation Grid
            </span>
            <ControlSlider
              label="Sampling Rate (fs)"
              value={params.samplingRate}
              min={2000}
              max={20000}
              step={500}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, samplingRate: v }))}
            />
            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
              {(['hann', 'rectangular'] as WindowType[]).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, windowType: w }))}
                  className={`rounded px-2 py-1 text-xs font-medium capitalize ${
                    params.windowType === w
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {w} FFT
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Plots & Metrics Column */}
        <div className="space-y-5 lg:col-span-8">
          {!metrics.nyquistCarrierValid && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              ▲ Sampling warning: f<sub>s</sub> ({params.samplingRate} Hz) should exceed 2(f
              <sub>c</sub> + f<sub>m</sub>) = {2 * (params.carrierFrequency + params.messageFrequency)}{' '}
              Hz to prevent RF carrier aliasing.
            </div>
          )}

          {activeStageTab === 'mod' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">Time-Domain Overlays</span>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showIdealEnvelope}
                      onChange={(e) => setShowIdealEnvelope(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Ideal Envelope ±Ac|1 + μ·m_n(t)|</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showCarrierTrace}
                      onChange={(e) => setShowCarrierTrace(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Unmodulated Carrier c(t)</span>
                  </label>
                </div>
              </div>

              <PlotlyChart data={modulationTraces} layout={modulationLayout} height={380} />

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">Demodulated Trace Visibility</span>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showTargetMessage}
                      onChange={(e) => setShowTargetMessage(e.target.checked)}
                      className="rounded border-slate-300 text-slate-900"
                    />
                    <span>Target Message (Dashed)</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showEnvelopeTrace}
                      onChange={(e) => setShowEnvelopeTrace(e.target.checked)}
                      className="rounded border-slate-300 text-amber-600"
                    />
                    <span>Envelope Detector</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showCoherentTrace}
                      onChange={(e) => setShowCoherentTrace(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span>Coherent Detector</span>
                  </label>
                </div>
              </div>

              <PlotlyChart data={demodTraces} layout={demodLayout} height={300} />
            </div>
          )}

          {activeStageTab === 'spectrum' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs">
                <div className="flex items-center gap-2 text-slate-600">
                  <span className="font-semibold text-slate-900">AM Bandwidth Check</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Theory B<sub>AM</sub> = 2W = {metrics.theoreticalBandwidthHz.toFixed(0)} Hz
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Measured Span = {metrics.measuredBandwidthHz.toFixed(1)} Hz
                  </span>
                </div>

                <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setSpectrumScale('linear')}
                    className={`rounded px-2.5 py-1 text-xs font-medium ${
                      spectrumScale === 'linear'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Linear (V)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpectrumScale('db')}
                    className={`rounded px-2.5 py-1 text-xs font-medium ${
                      spectrumScale === 'db'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Log (dBV)
                  </button>
                </div>
              </div>

              <PlotlyChart data={spectrumTraces} layout={spectrumLayout} height={420} />
            </div>
          )}

          {activeStageTab === 'demod' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">
                  Detector Traces
                </span>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showTargetMessage}
                      onChange={(e) => setShowTargetMessage(e.target.checked)}
                      className="rounded border-slate-300 text-slate-900"
                    />
                    <span>Target Message (Dashed)</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showEnvelopeTrace}
                      onChange={(e) => setShowEnvelopeTrace(e.target.checked)}
                      className="rounded border-slate-300 text-amber-600"
                    />
                    <span>Envelope</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showCoherentTrace}
                      onChange={(e) => setShowCoherentTrace(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span>Coherent</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showRawDiodeCap}
                      onChange={(e) => setShowRawDiodeCap(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Diode Capacitor (pre-DC)</span>
                  </label>
                </div>
              </div>

              <PlotlyChart data={demodTraces} layout={demodLayout} height={340} />
              <PlotlyChart data={demodSpectrumTraces} layout={demodSpectrumLayout} height={310} />
            </div>
          )}

          {/* Quantitative Telemetry Card */}
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <h2 className="text-sm font-semibold text-slate-900">
                AM Power, Spectrum &amp; Demodulation Telemetry
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                η = {metrics.powerEfficiencyPct.toFixed(2)}% (Max 33.33% for μ=1 sine)
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Bandwidth (2W)
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {metrics.theoreticalBandwidthHz.toFixed(0)}{' '}
                  <span className="text-xs font-normal text-slate-500">Hz</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Measured: {metrics.measuredBandwidthHz.toFixed(1)} Hz
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Total Power (P<sub>t</sub>)
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {metrics.measuredTotalPowerW.toFixed(3)}{' '}
                  <span className="text-xs font-normal text-slate-500">W</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Theory: {metrics.theoreticalTotalPowerW.toFixed(3)} W
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Sideband Amp (USB/LSB)
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {metrics.measuredUpperSidebandV.toFixed(3)}{' '}
                  <span className="text-xs font-normal text-slate-500">V</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Theory (Ac·μ/2): {metrics.theoreticalSidebandV.toFixed(3)} V
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Detector Correlation (ρ)
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  Env: {metrics.envelopeCorrelation.toFixed(3)}
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-emerald-700 tabular-nums">
                  Coh: {metrics.coherentCorrelation.toFixed(3)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Educational Theory & Experiments */}
      <LabEducationalPanel
        title="Conventional AM Theory, Power Efficiency & Detection"
        summary="In conventional Amplitude Modulation (DSB-FC), the instantaneous carrier envelope varies linearly with the normalized message signal m_n(t). When the modulation index μ ≤ 1, the envelope never crosses zero and a simple diode-RC peak detector accurately recovers m(t). When μ > 1 (over-modulation), phase reversals occur at the zero crossings of 1 + μ·m_n(t), causing severe envelope fold-over distortion that only a coherent synchronous detector can avoid."
        equations={[
          {
            label: 'Conventional AM Time-Domain Signal',
            formula: 's(t) = Ac [1 + μ·m_n(t)] cos(2πfc t)   |   Single-tone: s(t) = Ac [1 + μ cos(2πfm t)] cos(2πfc t)',
            description: 'Carrier amplitude Ac, modulation index μ = Am/Ac (when linked), carrier fc, message fm.',
          },
          {
            label: 'AM Bandwidth & Power Distribution',
            formula: 'BAM = 2W = 2fm   |   Pt = Pc (1 + μ²/2),   Pc = Ac²/2,   η = (μ²/2) / (1 + μ²/2)',
            description: 'Two symmetric sidebands at fc ± fm of amplitude Ac·μ/2 carry all message information.',
          },
          {
            label: 'Envelope RC Constraint & Coherent Product',
            formula: '1/fc ≪ τ = RC ≪ 1/fm   |   v_coh(t) = LPF{ s(t) · 2 cos(2πfc t + Δφ) } − DC',
            description: 'Coherent output scales by cos(Δφ); Δφ = 90° produces the quadrature null.',
          },
        ]}
        parameterNotes={[
          { name: 'Message Amplitude (Am)', unit: 'V', role: 'Peak amplitude of baseband message m(t).' },
          { name: 'Carrier Amplitude (Ac)', unit: 'V', role: 'Unmodulated carrier peak voltage; sets Pc = Ac²/2.' },
          { name: 'Modulation Index (μ)', unit: '—', role: 'Depth of modulation. μ < 1 under, μ = 1 critical, μ > 1 over-modulated.' },
          { name: 'Envelope RC Time (τ)', unit: 'ms', role: 'Discharge time constant; too small causes carrier ripple, too large causes diagonal clipping.' },
          { name: 'LO Phase Error (Δφ)', unit: 'deg', role: 'Phase mismatch in coherent receiver local oscillator.' },
        ]}
        experiments={[
          {
            title: '1. Over-modulation Distortion (μ = 1.5)',
            goal: 'Set μ = 1.5 and compare the Diode Envelope Detector against the Coherent Detector.',
            expectedObservation:
              'The AM envelope folds over at 180° carrier phase reversals. The envelope detector suffers strong harmonic distortion (ρ drops, RMSE spikes), while the coherent detector still recovers a clean sinusoid (ρ ≈ 1.000).',
            onApply: () => {
              setParams({
                ...DEFAULT_AM_PARAMS,
                messageAmplitude: 3.0,
                carrierAmplitude: 2.0,
                modulationIndex: 1.5,
                linkModulationIndex: true,
              });
              setActiveStageTab('demod');
            },
          },
          {
            title: '2. RC Diagonal Clipping (τ = 50 ms)',
            goal: 'Increase the diode-RC time constant far above 1/fm so the capacitor cannot track falling slopes.',
            expectedObservation:
              'The capacitor voltage discharges linearly/slowly and fails to follow downward envelope troughs, distorting the recovered waveform.',
            onApply: () => {
              setParams({
                ...DEFAULT_AM_PARAMS,
                messageAmplitude: 1.6,
                carrierAmplitude: 2.0,
                modulationIndex: 0.8,
                envelopeTauMs: 50,
                linkModulationIndex: true,
              });
              setShowRawDiodeCap(true);
              setActiveStageTab('demod');
            },
          },
          {
            title: '3. Coherent Quadrature Null (Δφ = 90°)',
            goal: 'Misalign the coherent receiver local oscillator by 90° relative to the incoming carrier.',
            expectedObservation:
              'Because cos(90°) = 0, the coherent demodulator output collapses to 0 V while the envelope detector remains unaffected.',
            onApply: () => {
              setParams({
                ...DEFAULT_AM_PARAMS,
                loPhaseErrorDeg: 90,
                loFreqOffsetHz: 0,
              });
              setActiveStageTab('demod');
            },
          },
        ]}
        helpSteps={[
          'Use the Modulation Regimes bar to switch instantly between Under-modulation (μ=0.5), 100% Modulation (μ=1.0), and Over-modulation (μ=1.5).',
          'Switch to the Frequency Spectrum tab to verify the carrier peak at fc and symmetric USB/LSB sidebands at fc ± fm (total bandwidth BAM = 2fm).',
          'Switch to the Envelope vs. Coherent tab to compare real diode-RC detection against synchronous product detection under over-modulation or LO phase error.',
        ]}
      />
    </div>
  );
}
