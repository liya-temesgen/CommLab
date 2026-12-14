import { useMemo, useState } from 'react';
import type { Data, Layout } from 'plotly.js';
import { ControlSlider } from './ControlSlider';
import { PlotlyChart } from './PlotlyChart';
import {
  simulatePmFmEquivalence,
  type AngleMessageWaveform,
} from '../dsp/angleMod';

interface PmFmComparisonPanelProps {
  contextLab: 'pm' | 'fm';
}

type ComparisonViewMode = 'same-message' | 'pm-from-fm' | 'fm-from-pm';

export function PmFmComparisonPanel({ contextLab }: PmFmComparisonPanelProps) {
  const [waveform, setWaveform] = useState<AngleMessageWaveform>('cosine');
  const [amplitude, setAmplitude] = useState(1.2);
  const [frequencyHz, setFrequencyHz] = useState(15);
  const [carrierFreqHz, setCarrierFreqHz] = useState(240);
  const [kp, setKp] = useState(1.8);
  const [kf, setKf] = useState(27);
  const [comparisonMode, setComparisonMode] = useState<ComparisonViewMode>('same-message');

  const eq = useMemo(
    () =>
      simulatePmFmEquivalence(
        {
          waveform,
          amplitude,
          frequencyHz,
          phaseDeg: 0,
          comp2Amplitude: amplitude * 0.5,
          comp2FrequencyHz: frequencyHz * 2.5,
          comp2PhaseDeg: 0,
          smoothSquare: true,
        },
        kp,
        kf,
        2.0,
        carrierFreqHz,
        0.16
      ),
    [waveform, amplitude, frequencyHz, carrierFreqHz, kp, kf]
  );

  const timeMs = useMemo(() => Array.from(eq.t, (v) => v * 1000), [eq.t]);

  const waveformData: Data[] = useMemo(() => {
    if (comparisonMode === 'same-message') {
      return [
        {
          x: timeMs,
          y: Array.from(eq.pmDirect),
          type: 'scatter',
          mode: 'lines',
          name: 'PM Output s_PM(t) = Ac cos[2πfct + kp·m(t)]',
          line: { color: '#2563eb', width: 2 },
        },
        {
          x: timeMs,
          y: Array.from(eq.fmDirect),
          type: 'scatter',
          mode: 'lines',
          name: 'FM Output s_FM(t) = Ac cos[2πfct + 2πkf ∫m(τ)dτ]',
          line: { color: '#059669', width: 1.85, dash: 'dash' },
        },
      ];
    }
    if (comparisonMode === 'pm-from-fm') {
      return [
        {
          x: timeMs,
          y: Array.from(eq.pmDirect),
          type: 'scatter',
          mode: 'lines',
          name: 'Direct PM: cos[2πfct + kp m(t)]',
          line: { color: '#2563eb', width: 2 },
        },
        {
          x: timeMs,
          y: Array.from(eq.fmOfDerivative),
          type: 'scatter',
          mode: 'lines',
          name: 'Equivalent FM of dm/dt (kf = kp/2π)',
          line: { color: '#f59e0b', width: 1.75, dash: 'dash' },
        },
      ];
    }
    return [
      {
        x: timeMs,
        y: Array.from(eq.fmDirect),
        type: 'scatter',
        mode: 'lines',
        name: 'Direct FM: cos[2πfct + 2πkf ∫m(τ)dτ]',
        line: { color: '#059669', width: 2 },
      },
      {
        x: timeMs,
        y: Array.from(eq.pmOfIntegral),
        type: 'scatter',
        mode: 'lines',
        name: 'Equivalent PM of ∫m(τ)dτ (kp = 2πkf)',
        line: { color: '#7c3aed', width: 1.75, dash: 'dash' },
      },
    ];
  }, [comparisonMode, eq, timeMs]);

  const waveformLayout: Partial<Layout> = useMemo(() => {
    if (comparisonMode === 'same-message') {
      return {
        title: {
          text: `Same Message m(t) Applied Simultaneously: PM s_PM(t) vs. FM s_FM(t) (fc = ${carrierFreqHz} Hz)`,
        },
        xaxis: { title: { text: 'Time t (ms)' }, range: [0, 80] },
        yaxis: { title: { text: 'Carrier Output (V)' } },
      };
    }
    return {
      title: {
        text:
          comparisonMode === 'pm-from-fm'
            ? `PM(m(t)) ≡ FM(dm/dt) Identity Verification · max|Δs| = ${eq.pmMaxDiffV.toExponential(2)} V`
            : `FM(m(t)) ≡ PM(∫m(τ)dτ) Identity Verification · max|Δs| = ${eq.fmMaxDiffV.toExponential(2)} V`,
      },
      xaxis: { title: { text: 'Time t (ms)' }, range: [0, 80] },
      yaxis: { title: { text: 'Carrier Output (V)' } },
    };
  }, [comparisonMode, carrierFreqHz, eq.fmMaxDiffV, eq.pmMaxDiffV]);

  const instPhaseData: Data[] = useMemo(
    () => [
      {
        x: timeMs,
        y: Array.from(eq.pmInstPhaseDevRad),
        type: 'scatter',
        mode: 'lines',
        name: 'PM Phase Dev Δφ_PM(t) = kp·m(t) (rad)',
        line: { color: '#2563eb', width: 2 },
      },
      {
        x: timeMs,
        y: Array.from(eq.fmInstPhaseDevRad),
        type: 'scatter',
        mode: 'lines',
        name: 'FM Phase Dev Δφ_FM(t) = 2πkf ∫m(τ)dτ (rad)',
        line: { color: '#059669', width: 2 },
      },
    ],
    [eq, timeMs]
  );

  const instFreqData: Data[] = useMemo(
    () => [
      {
        x: timeMs,
        y: Array.from(eq.pmInstFreqHz),
        type: 'scatter',
        mode: 'lines',
        name: 'PM fi(t) = fc + (kp/2π)·dm/dt',
        line: { color: '#2563eb', width: 2 },
      },
      {
        x: timeMs,
        y: Array.from(eq.fmInstFreqHz),
        type: 'scatter',
        mode: 'lines',
        name: 'FM fi(t) = fc + kf·m(t)',
        line: { color: '#059669', width: 2 },
      },
      {
        x: [0, 160],
        y: [carrierFreqHz, carrierFreqHz],
        type: 'scatter',
        mode: 'lines',
        name: `fc = ${carrierFreqHz} Hz`,
        line: { color: '#64748b', width: 1.1, dash: 'dash' },
        hoverinfo: 'skip',
      },
    ],
    [eq, timeMs, carrierFreqHz]
  );

  const messageRefData: Data[] = useMemo(
    () => [
      {
        x: timeMs,
        y: Array.from(eq.message),
        type: 'scatter',
        mode: 'lines',
        name: 'Shared Message m(t) (V)',
        line: { color: '#0f172a', width: 2 },
      },
    ],
    [eq.message, timeMs]
  );

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 space-y-4 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 dark:border-slate-700/50 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Interactive PM vs. FM Comparison (Context: {contextLab === 'pm' ? 'PM Lab' : 'FM Lab'})
            </h2>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              Applies the exact same message <span className="font-mono">m(t)</span> simultaneously
              to PM (<span className="font-mono">kp·m(t)</span>) and FM (
              <span className="font-mono">2πkf ∫m(τ)dτ</span>), comparing modulated waveforms, phase
              deviations, and instantaneous frequencies side by side.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setKf(Number((kp * frequencyHz).toFixed(1)))}
              className="rounded border border-slate-300 dark:border-slate-600/70 bg-slate-50 dark:bg-[#162033] px-2.5 py-1 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              Match βp = βf (kf = kp·fm)
            </button>
            <div className="flex rounded-md bg-slate-100 dark:bg-[#1E293B] p-1 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setComparisonMode('same-message')}
                className={`rounded px-2.5 py-1 transition-colors ${
                  comparisonMode === 'same-message'
                    ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                PM vs FM (Same m)
              </button>
              <button
                type="button"
                onClick={() => setComparisonMode('pm-from-fm')}
                className={`rounded px-2.5 py-1 transition-colors ${
                  comparisonMode === 'pm-from-fm'
                    ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                PM(m) ≡ FM(dm/dt)
              </button>
              <button
                type="button"
                onClick={() => setComparisonMode('fm-from-pm')}
                className={`rounded px-2.5 py-1 transition-colors ${
                  comparisonMode === 'fm-from-pm'
                    ? 'bg-white dark:bg-[#131C2E] text-emerald-700 dark:text-emerald-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                FM(m) ≡ PM(∫m)
              </button>
            </div>
          </div>
        </div>

        {/* Interactive Controls */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700 dark:text-slate-300">
              Shared Message m(t)
            </label>
            <select
              value={waveform}
              onChange={(e) => setWaveform(e.target.value as AngleMessageWaveform)}
              className="w-full rounded-md border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-200"
            >
              <option value="cosine">Cosine — Am cos(2πfmt)</option>
              <option value="sine">Sine — Am sin(2πfmt)</option>
              <option value="triangle">Triangle Wave</option>
              <option value="square">Band-Limited Square</option>
              <option value="composite">Two-Tone Composite</option>
            </select>
          </div>
          <ControlSlider
            label="Amplitude Am"
            value={amplitude}
            min={0.5}
            max={2.5}
            step={0.1}
            unit="V"
            decimals={1}
            onChange={setAmplitude}
          />
          <ControlSlider
            label="Frequency fm"
            value={frequencyHz}
            min={5}
            max={40}
            step={1}
            unit="Hz"
            decimals={0}
            onChange={setFrequencyHz}
          />
          <ControlSlider
            label="PM Sensitivity kp"
            value={kp}
            min={0.2}
            max={4.0}
            step={0.1}
            unit="rad/V"
            decimals={1}
            onChange={setKp}
          />
          <ControlSlider
            label="FM Sensitivity kf"
            value={kf}
            min={5}
            max={120}
            step={1}
            unit="Hz/V"
            decimals={0}
            onChange={setKf}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div className="rounded-md border border-blue-200 dark:border-sky-400/30 bg-blue-50/40 dark:bg-sky-500/10 p-3 text-xs space-y-1 font-mono tabular-nums">
            <div className="font-sans font-semibold text-blue-900 dark:text-sky-200">
              PM System Output Metrics
            </div>
            <div className="text-[11px] text-slate-800 dark:text-slate-200">
              βp = {eq.pmBeta.toFixed(3)} rad · Peak Δφ = {eq.pmPeakPhaseDevRad.toFixed(3)} rad · Peak Δfp = {eq.pmPeakFreqDevHz.toFixed(2)} Hz
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-400">
              Identity PM(m) ≡ FM(dm/dt) with kf = {(kp / (2 * Math.PI)).toFixed(4)} Hz/V · max|Δs| = {eq.pmMaxDiffV.toExponential(2)} V
            </div>
          </div>

          <div className="rounded-md border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50/40 dark:bg-emerald-500/10 p-3 text-xs space-y-1 font-mono tabular-nums">
            <div className="font-sans font-semibold text-emerald-900 dark:text-emerald-200">
              FM System Output Metrics
            </div>
            <div className="text-[11px] text-slate-800 dark:text-slate-200">
              βf = {eq.fmBeta.toFixed(3)} · Peak Δφ = {eq.fmPeakPhaseDevRad.toFixed(3)} rad · Peak Δf = {eq.fmPeakFreqDevHz.toFixed(2)} Hz
            </div>
            <div className="text-[11px] text-slate-600 dark:text-slate-400">
              Identity FM(m) ≡ PM(∫m) with kp = {(2 * Math.PI * kf).toFixed(2)} rad/V · max|Δs| = {eq.fmMaxDiffV.toExponential(2)} V
            </div>
          </div>
        </div>

        <div className="flex items-center gap-3 text-xs">
          <span className="text-slate-600 dark:text-slate-400 font-medium">Comparison Carrier fc:</span>
          <input
            type="range"
            min={120}
            max={480}
            step={20}
            value={carrierFreqHz}
            onChange={(e) => setCarrierFreqHz(Number(e.target.value))}
            className="w-36 lab-slider"
          />
          <span className="font-mono text-[11px] text-slate-800 dark:text-slate-200 tabular-nums">{carrierFreqHz} Hz</span>
        </div>

        <PlotlyChart
          data={messageRefData}
          layout={{
            title: { text: `Shared Input Message Signal m(t) (Am = ${amplitude.toFixed(1)} V, fm = ${frequencyHz} Hz)` },
            xaxis: { title: { text: 'Time t (ms)' }, range: [0, 120] },
            yaxis: { title: { text: 'Message m(t) (V)' } },
          }}
          height={200}
        />

        <PlotlyChart data={waveformData} layout={waveformLayout} height={290} />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <PlotlyChart
            data={instPhaseData}
            layout={{
              title: { text: 'Phase Deviation Δφ(t): kp·m(t) (PM) vs. 2πkf ∫m(τ)dτ (FM)' },
              xaxis: { title: { text: 'Time t (ms)' }, range: [0, 120] },
              yaxis: { title: { text: 'Phase Deviation (rad)' } },
            }}
            height={275}
          />
          <PlotlyChart
            data={instFreqData}
            layout={{
              title: { text: 'Instantaneous Frequency fi(t): fc + (kp/2π)dm/dt (PM) vs. fc + kf·m(t) (FM)' },
              xaxis: { title: { text: 'Time t (ms)' }, range: [0, 120] },
              yaxis: { title: { text: 'Instantaneous Frequency fi(t) (Hz)' } },
            }}
            height={275}
          />
        </div>
      </div>

      {/* PM vs FM Comparison Table */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] overflow-hidden shadow-[var(--card-shadow)]">
        <div className="border-b border-slate-200 dark:border-slate-700/60 px-5 py-3">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            PM vs. FM Engineering Comparison Reference (Chapter 3)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Property</th>
                <th className="px-4 py-2.5 font-semibold text-blue-800 dark:text-sky-300">Phase Modulation (PM)</th>
                <th className="px-4 py-2.5 font-semibold text-emerald-800 dark:text-emerald-300">Frequency Modulation (FM)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60">
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">Phase Deviation Δφ(t)</td>
                <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">kp · m(t)</td>
                <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">2π kf ∫₀ᵗ m(τ) dτ</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">Instantaneous Frequency Deviation Δfi(t)</td>
                <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">(kp / 2π) · dm(t)/dt</td>
                <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">kf · m(t)</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">Modulation Index (Sinusoidal Message)</td>
                <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">βp = kp Am</td>
                <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">βf = Δf / fm = (kf Am) / fm</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">Peak Frequency Deviation</td>
                <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">Δfp = βp fm = kp Am fm</td>
                <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">Δf = kf Am</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">Instantaneous Phase ψ(t) &amp; Freq fi(t)</td>
                <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">ψ = 2πfct + kp m(t), fi = fc + Δfi(t)</td>
                <td className="px-4 py-2.5 font-mono text-slate-700 dark:text-slate-300">ψ = 2πfct + 2πkf ∫m(τ)dτ, fi = fc + kf m(t)</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">Effect of Doubling fm (Am fixed)</td>
                <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">βp stays constant; Δfp doubles; bandwidth widens rapidly</td>
                <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">Δf stays constant; βf halves; fewer sidebands above cutoff</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">Discontinuous Signals (e.g., Ideal Square)</td>
                <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">Step phase jumps create impulse spikes in dm/dt &amp; fi(t)</td>
                <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">Phase stays continuous (piecewise ramp); fi(t) switches cleanly</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900 dark:text-slate-100">Indirect Generation Role</td>
                <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">Core narrowband stage in Armstrong FM after integrating m(t)</td>
                <td className="px-4 py-2.5 text-slate-700 dark:text-slate-300">Produced from NBPM + frequency multipliers + mixer</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
