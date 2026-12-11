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

export function PmFmComparisonPanel({ contextLab }: PmFmComparisonPanelProps) {
  const [waveform, setWaveform] = useState<AngleMessageWaveform>('cosine');
  const [amplitude, setAmplitude] = useState(1.2);
  const [frequencyHz, setFrequencyHz] = useState(15);
  const [kp, setKp] = useState(1.8);
  const [kf, setKf] = useState(40);
  const [equivalenceMode, setEquivalenceMode] = useState<'pm-from-fm' | 'fm-from-pm'>(
    contextLab === 'pm' ? 'pm-from-fm' : 'fm-from-pm'
  );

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
        240,
        0.16
      ),
    [waveform, amplitude, frequencyHz, kp, kf]
  );

  const timeMs = useMemo(() => Array.from(eq.t, (v) => v * 1000), [eq.t]);

  const waveformData: Data[] = useMemo(() => {
    if (equivalenceMode === 'pm-from-fm') {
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
  }, [equivalenceMode, eq, timeMs]);

  const waveformLayout: Partial<Layout> = useMemo(
    () => ({
      title: {
        text:
          equivalenceMode === 'pm-from-fm'
            ? `PM(m(t)) ≡ FM(dm/dt) Identity Verification · max|Δs| = ${eq.pmMaxDiffV.toExponential(2)} V`
            : `FM(m(t)) ≡ PM(∫m(τ)dτ) Identity Verification · max|Δs| = ${eq.fmMaxDiffV.toExponential(2)} V`,
      },
      xaxis: { title: { text: 'Time t (ms)' }, range: [0, 80] },
      yaxis: { title: { text: 'Carrier Output (V)' } },
    }),
    [equivalenceMode, eq.fmMaxDiffV, eq.pmMaxDiffV]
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
    ],
    [eq, timeMs]
  );

  const instPhaseData: Data[] = useMemo(
    () => [
      {
        x: timeMs,
        y: Array.from(eq.pmInstPhaseDevRad),
        type: 'scatter',
        mode: 'lines',
        name: 'PM Phase Dev φPM(t) = kp·m(t) (rad)',
        line: { color: '#2563eb', width: 2 },
      },
      {
        x: timeMs,
        y: Array.from(eq.fmInstPhaseDevRad),
        type: 'scatter',
        mode: 'lines',
        name: 'FM Phase Dev φFM(t) = 2πkf ∫m(τ)dτ (rad)',
        line: { color: '#059669', width: 2 },
      },
    ],
    [eq, timeMs]
  );

  return (
    <div className="space-y-5">
      <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Chapter 3 Relationship: Phase Modulation (PM) vs. Frequency Modulation (FM)
            </h2>
            <p className="mt-1 text-xs text-slate-600">
              Both PM and FM belong to generalized angle modulation{' '}
              <span className="font-mono">s(t) = Ac cos[2πfct + φ(t)]</span>. Differentiating{' '}
              <span className="font-mono">m(t)</span> before an FM modulator produces PM, while
              integrating <span className="font-mono">m(t)</span> before a PM modulator produces FM.
            </p>
          </div>
          <div className="flex rounded-md bg-slate-100 p-1 text-xs font-semibold">
            <button
              type="button"
              onClick={() => setEquivalenceMode('pm-from-fm')}
              className={`rounded px-2.5 py-1 transition-colors ${
                equivalenceMode === 'pm-from-fm'
                  ? 'bg-white text-blue-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              PM(m) ≡ FM(dm/dt)
            </button>
            <button
              type="button"
              onClick={() => setEquivalenceMode('fm-from-pm')}
              className={`rounded px-2.5 py-1 transition-colors ${
                equivalenceMode === 'fm-from-pm'
                  ? 'bg-white text-emerald-700 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              FM(m) ≡ PM(∫m)
            </button>
          </div>
        </div>

        {/* Interactive Controls */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-5">
          <div>
            <label className="mb-1.5 block text-xs font-medium text-slate-700">
              Test Message Waveform
            </label>
            <select
              value={waveform}
              onChange={(e) => setWaveform(e.target.value as AngleMessageWaveform)}
              className="w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800"
            >
              <option value="cosine">Cosine Wave</option>
              <option value="sine">Sine Wave</option>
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
            step={5}
            unit="Hz/V"
            decimals={0}
            onChange={setKf}
          />
        </div>

        {/* Equivalence Block Diagram Readout */}
        <div className="grid grid-cols-1 gap-3 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs md:grid-cols-2">
          <div>
            <div className="font-semibold text-blue-800">Generating PM from an FM Modulator</div>
            <div className="mt-1 font-mono text-[11px] text-slate-700">
              m(t) → [Differentiator d/dt] → [FM Modulator, kf = kp/2π = {(kp / (2 * Math.PI)).toFixed(4)} Hz/V] → s_PM(t)
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums">
              Numerical waveform error: max|s_PM − s_FM(dm/dt)| = {eq.pmMaxDiffV.toExponential(2)} V
            </div>
          </div>
          <div>
            <div className="font-semibold text-emerald-800">Generating FM from a PM Modulator</div>
            <div className="mt-1 font-mono text-[11px] text-slate-700">
              m(t) → [Integrator ∫(·)dτ] → [PM Modulator, kp = 2πkf = {(2 * Math.PI * kf).toFixed(2)} rad/V] → s_FM(t)
            </div>
            <div className="mt-1 font-mono text-[11px] text-slate-500 tabular-nums">
              Numerical waveform error: max|s_FM − s_PM(∫m)| = {eq.fmMaxDiffV.toExponential(2)} V
            </div>
          </div>
        </div>

        <PlotlyChart data={waveformData} layout={waveformLayout} height={300} />

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <PlotlyChart
            data={instPhaseData}
            layout={{
              title: { text: 'Phase Deviation φ(t): Proportional to m(t) in PM vs. ∫m(τ)dτ in FM' },
              xaxis: { title: { text: 'Time t (ms)' }, range: [0, 120] },
              yaxis: { title: { text: 'Phase Deviation (rad)' } },
            }}
            height={280}
          />
          <PlotlyChart
            data={instFreqData}
            layout={{
              title: { text: 'Instantaneous Frequency fi(t): Tracks dm/dt in PM vs. m(t) in FM' },
              xaxis: { title: { text: 'Time t (ms)' }, range: [0, 120] },
              yaxis: { title: { text: 'Frequency (Hz)' } },
            }}
            height={280}
          />
        </div>
      </div>

      {/* Chapter 3 PM vs FM Comparison Table */}
      <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3">
          <h3 className="text-sm font-semibold text-slate-900">
            PM vs. FM Engineering Comparison Reference (Chapter 3)
          </h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-2.5 font-semibold">Property</th>
                <th className="px-4 py-2.5 font-semibold text-blue-800">Phase Modulation (PM)</th>
                <th className="px-4 py-2.5 font-semibold text-emerald-800">Frequency Modulation (FM)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900">Instantaneous Phase ψ(t)</td>
                <td className="px-4 py-2.5 font-mono text-slate-700">2πfct + kp m(t)</td>
                <td className="px-4 py-2.5 font-mono text-slate-700">2πfct + 2πkf ∫m(τ)dτ</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900">Instantaneous Frequency fi(t)</td>
                <td className="px-4 py-2.5 font-mono text-slate-700">fc + (kp / 2π) · dm(t)/dt</td>
                <td className="px-4 py-2.5 font-mono text-slate-700">fc + kf · m(t)</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900">Peak Phase Deviation Δφ</td>
                <td className="px-4 py-2.5 font-mono text-slate-700">kp · max|m(t)| = kp Am</td>
                <td className="px-4 py-2.5 font-mono text-slate-700">Δf / fm = (kf Am) / fm (single tone)</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900">Peak Frequency Deviation Δf</td>
                <td className="px-4 py-2.5 font-mono text-slate-700">(kp / 2π) · max|dm/dt| = kp Am fm</td>
                <td className="px-4 py-2.5 font-mono text-slate-700">kf · max|m(t)| = kf Am</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900">Modulation Index β</td>
                <td className="px-4 py-2.5 font-mono text-slate-700">βp = kp Am (independent of fm)</td>
                <td className="px-4 py-2.5 font-mono text-slate-700">βf = kf Am / fm (inversely proportional to fm)</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900">Effect of Doubling fm (Am fixed)</td>
                <td className="px-4 py-2.5 text-slate-700">βp stays constant; Δf doubles; bandwidth widens rapidly</td>
                <td className="px-4 py-2.5 text-slate-700">Δf stays constant; βf halves; fewer sidebands above cutoff</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900">Discontinuous Signals (e.g., Ideal Square)</td>
                <td className="px-4 py-2.5 text-slate-700">Step phase jumps create impulse spikes in dm/dt & fi(t)</td>
                <td className="px-4 py-2.5 text-slate-700">Phase stays continuous (piecewise ramp); fi(t) switches cleanly</td>
              </tr>
              <tr>
                <td className="px-4 py-2.5 font-medium text-slate-900">Indirect Generation Role</td>
                <td className="px-4 py-2.5 text-slate-700">Core narrowband stage in Armstrong FM after integrating m(t)</td>
                <td className="px-4 py-2.5 text-slate-700">Produced from NBPM + frequency multipliers + mixer</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
