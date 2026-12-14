import { useMemo, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Sparkles } from 'lucide-react';
import type { Data } from 'plotly.js';
import { ControlSlider } from '../ControlSlider';
import { PlotlyChart } from '../PlotlyChart';
import {
  runSnrSweepComparison,
  SCHEME_META,
  type ComparisonCarrierConfig,
  type ComparisonChannelConfig,
  type ComparisonExperimentResult,
  type ComparisonSchemeParams,
  type ModulationSchemeId,
  type SharedMessageConfig,
  type SnrSweepPoint,
} from '../../dsp/modulationComparison';

type ExperimentId =
  | 'am-overmod'
  | 'dsb-lo-errors'
  | 'fm-index'
  | 'fm-threshold'
  | 'pm-sensitivity'
  | 'awgn-snr'
  | 'am-rc-tau'
  | 'fm-pll';

interface PracticalExperimentsPanelProps {
  experiment: ComparisonExperimentResult;
  messageConfig: SharedMessageConfig;
  setMessageConfig: React.Dispatch<React.SetStateAction<SharedMessageConfig>>;
  selectedSchemes: ModulationSchemeId[];
  setSelectedSchemes: React.Dispatch<React.SetStateAction<ModulationSchemeId[]>>;
  carrier: ComparisonCarrierConfig;
  schemeParams: ComparisonSchemeParams;
  setSchemeParams: React.Dispatch<React.SetStateAction<ComparisonSchemeParams>>;
  channel: ComparisonChannelConfig;
  setChannel: React.Dispatch<React.SetStateAction<ComparisonChannelConfig>>;
}

const EXPERIMENT_LIST: {
  id: ExperimentId;
  shortTitle: string;
  requiredScheme: ModulationSchemeId | 'all';
}[] = [
  { id: 'am-overmod', shortTitle: '1. AM Over-Modulation', requiredScheme: 'am' },
  { id: 'dsb-lo-errors', shortTitle: '2. DSB-SC LO Errors', requiredScheme: 'dsb' },
  { id: 'fm-index', shortTitle: '3. FM Index & Δf', requiredScheme: 'fm' },
  { id: 'fm-threshold', shortTitle: '4. FM Threshold & Lock', requiredScheme: 'fm' },
  { id: 'pm-sensitivity', shortTitle: '5. PM Sensitivity & Δφ', requiredScheme: 'pm' },
  { id: 'awgn-snr', shortTitle: '6. AWGN & SNR Sweep', requiredScheme: 'all' },
  { id: 'am-rc-tau', shortTitle: '7. AM RC τ Distortion', requiredScheme: 'am' },
  { id: 'fm-pll', shortTitle: '8. FM PLL Tracking', requiredScheme: 'fm' },
];

export function PracticalExperimentsPanel({
  experiment,
  messageConfig,
  setMessageConfig,
  selectedSchemes,
  setSelectedSchemes,
  carrier,
  schemeParams,
  setSchemeParams,
  channel,
  setChannel,
}: PracticalExperimentsPanelProps) {
  const [activeExp, setActiveExp] = useState<ExperimentId>('am-overmod');
  const [snrSweepPoints, setSnrSweepPoints] = useState<SnrSweepPoint[] | null>(null);

  const amRes = experiment.results.find((r) => r.id === 'am');
  const dsbRes = experiment.results.find((r) => r.id === 'dsb');
  const ssbRes = experiment.results.find((r) => r.id === 'ssb');
  const fmRes = experiment.results.find((r) => r.id === 'fm');
  const pmRes = experiment.results.find((r) => r.id === 'pm');

  const ensureSchemeEnabled = (scheme: ModulationSchemeId) => {
    setSelectedSchemes((prev) => (prev.includes(scheme) ? prev : [...prev, scheme]));
  };

  const handleRunSnrSweep = () => {
    const pts = runSnrSweepComparison(
      { messageConfig, selectedSchemes, carrier, schemeParams, channel },
      [-2, 2, 5, 8, 11, 14, 18, 24, 30]
    );
    setSnrSweepPoints(pts);
  };

  const activeRequired = EXPERIMENT_LIST.find((e) => e.id === activeExp)?.requiredScheme ?? 'all';
  const missingRequiredScheme =
    activeRequired !== 'all' && !selectedSchemes.includes(activeRequired)
      ? activeRequired
      : null;

  const sweepChartData = useMemo<Data[]>(() => {
    if (!snrSweepPoints || snrSweepPoints.length === 0) return [];
    const x = snrSweepPoints.map((p) => p.channelSnrDb);
    return selectedSchemes
      .filter((id) => snrSweepPoints.some((p) => p.outputs[id] !== undefined))
      .map((id) => ({
        x,
        y: snrSweepPoints.map((p) => p.outputs[id] ?? null),
        type: 'scatter' as const,
        mode: 'lines+markers' as const,
        name: SCHEME_META[id].shortName,
        line: { color: SCHEME_META[id].color, width: 2 },
        marker: { size: 6 },
      }));
  }, [snrSweepPoints, selectedSchemes]);

  return (
    <div className="space-y-4">
      {/* Experiment Selector Strip */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-2.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Advanced Practical Experiments &amp; Receiver Imperfections
            </h2>
            <p className="text-[11px] text-slate-500">
              Adjust real DSP parameters below to investigate physical modulation phenomena,
              synchronization errors, and threshold effects. All changes propagate live across the
              entire lab.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
          {EXPERIMENT_LIST.map((exp) => {
            const active = activeExp === exp.id;
            return (
              <button
                key={exp.id}
                type="button"
                onClick={() => setActiveExp(exp.id)}
                className={`rounded border px-2.5 py-2 text-left text-xs font-medium transition-colors ${
                  active
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                {exp.shortTitle}
              </button>
            );
          })}
        </div>
      </div>

      {missingRequiredScheme && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
          <span>
            <strong>{SCHEME_META[missingRequiredScheme].shortName}</strong> is currently disabled in
            the left Modulation selector. Enable it to run this experiment.
          </span>
          <button
            type="button"
            onClick={() => ensureSchemeEnabled(missingRequiredScheme)}
            className="rounded border border-amber-600 bg-amber-600 px-3 py-1 font-semibold text-white hover:bg-amber-700"
          >
            Enable {SCHEME_META[missingRequiredScheme].shortName}
          </button>
        </div>
      )}

      {/* EXPERIMENT 1: AM OVER-MODULATION */}
      {activeExp === 'am-overmod' && amRes && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Experiment 1: AM Over-Modulation Regimes (μ &lt; 1, μ = 1, μ &gt; 1)
              </h3>
              <p className="text-[11px] text-slate-500">
                Inspect how envelope phase reversal for μ &gt; 1 breaks diode envelope detection
                while coherent synchronous mixing still recovers m(t).
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'μ = 0.5 (Under)', mu: 0.5, demod: 'auto' as const },
                { label: 'μ = 1.0 (Critical)', mu: 1.0, demod: 'auto' as const },
                { label: 'μ = 1.45 (Over + Env)', mu: 1.45, demod: 'auto' as const },
                { label: 'μ = 1.45 (Over + Coh)', mu: 1.45, demod: 'coherent' as const },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setChannel((c) => ({ ...c, noiseEnabled: false }));
                    setSchemeParams((prev) => ({
                      ...prev,
                      am: { ...prev.am, modulationIndex: p.mu, demodulator: p.demod, envelopeTauAuto: true },
                    }));
                  }}
                  className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-4 space-y-3">
              <ControlSlider
                label="AM Modulation Index μ"
                value={schemeParams.am.modulationIndex}
                min={0.2}
                max={1.6}
                step={0.05}
                unit=""
                decimals={2}
                onChange={(v) =>
                  setSchemeParams((prev) => ({
                    ...prev,
                    am: { ...prev.am, modulationIndex: v },
                  }))
                }
              />
              <div className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 p-2.5 text-xs">
                <span className="font-medium text-slate-700">Demodulator</span>
                <div className="flex gap-1">
                  {(['auto', 'coherent'] as const).map((d) => (
                    <button
                      key={d}
                      type="button"
                      onClick={() =>
                        setSchemeParams((prev) => ({
                          ...prev,
                          am: { ...prev.am, demodulator: d },
                        }))
                      }
                      className={`rounded border px-2 py-0.5 text-[11px] font-medium ${
                        schemeParams.am.demodulator === d
                          ? 'border-blue-600 bg-blue-600 text-white'
                          : 'border-slate-200 bg-white text-slate-700'
                      }`}
                    >
                      {d === 'auto' ? 'Envelope' : 'Coherent'}
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">Output SNR</div>
                  <div className="font-bold text-slate-900">
                    {amRes.metrics.outputSnrDb.toFixed(1)} dB
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">Power Share η</div>
                  <div className="font-bold text-slate-900">
                    {amRes.metrics.powerEfficiencyNote}
                  </div>
                </div>
              </div>

              <div className="rounded border border-blue-200 bg-blue-50/60 p-3 text-xs leading-relaxed text-slate-700">
                <strong className="text-slate-900">Physical Cause:</strong> In Conventional AM,
                the instantaneous envelope is{' '}
                <span className="font-mono">Ac|1 + μ·m_n(t)|</span>. When{' '}
                <span className="font-mono">μ ≤ 1</span>, <span className="font-mono">1 + μ·m_n(t) ≥ 0</span>{' '}
                everywhere so the envelope preserves the message shape. When{' '}
                <span className="font-mono">μ &gt; 1</span>, negative troughs cross zero and undergo
                a 180° RF phase reversal; an envelope detector rectifies the reversed lobes upward
                (half-wave foldover distortion), whereas a coherent multiplier preserves sign and
                recovers <span className="font-mono">m(t)</span> undistorted.
              </div>
            </div>

            <div className="lg:col-span-8 space-y-3">
              <PlotlyChart
                data={[
                  {
                    x: amRes.tMs.slice(0, 480),
                    y: amRes.modulated.slice(0, 480),
                    type: 'scatter',
                    mode: 'lines',
                    name: 'AM s(t)',
                    line: { color: '#2563eb', width: 1.4 },
                  },
                ]}
                layout={{
                  title: { text: `AM Carrier Envelope (μ = ${schemeParams.am.modulationIndex.toFixed(2)})`, font: { size: 12 } },
                  xaxis: { title: { text: 'Time (ms)' } },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                  margin: { l: 48, r: 14, t: 36, b: 38 },
                }}
                height={200}
              />
              <PlotlyChart
                data={[
                  {
                    x: amRes.tMs,
                    y: amRes.referenceMessage,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Original m(t)',
                    line: { color: '#0f172a', width: 1.5, dash: 'dash' },
                  },
                  {
                    x: amRes.tMs,
                    y: amRes.recovered,
                    type: 'scatter',
                    mode: 'lines',
                    name: `Recovered (${amRes.demodulatorUsed})`,
                    line: { color: '#2563eb', width: 1.8 },
                  },
                ]}
                layout={{
                  title: { text: 'Original vs Recovered Message (Envelope Foldover Check)', font: { size: 12 } },
                  xaxis: { title: { text: 'Time (ms)' } },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                  margin: { l: 48, r: 14, t: 36, b: 38 },
                }}
                height={210}
              />
            </div>
          </div>
        </div>
      )}

      {/* EXPERIMENT 2: DSB-SC LO PHASE & FREQUENCY ERRORS */}
      {activeExp === 'dsb-lo-errors' && dsbRes && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Experiment 2: DSB-SC &amp; SSB-SC Local Oscillator Synchronization Errors
              </h3>
              <p className="text-[11px] text-slate-500">
                Investigate static LO phase offset Δφ attenuation and frequency offset Δf beating.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'Locked (0°, 0 Hz)', phi: 0, df: 0 },
                { label: 'Δφ = 45°', phi: 45, df: 0 },
                { label: 'Quadrature Null (90°)', phi: 90, df: 0 },
                { label: 'Freq Drift (Δf = 6 Hz)', phi: 0, df: 6 },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() =>
                    setSchemeParams((prev) => ({
                      ...prev,
                      dsb: { ...prev.dsb, loPhaseErrorDeg: p.phi, loFreqOffsetHz: p.df },
                      ssb: { ...prev.ssb, loPhaseErrorDeg: p.phi, loFreqOffsetHz: p.df },
                    }))
                  }
                  className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-4 space-y-3">
              <ControlSlider
                label="DSB LO Phase Error Δφ"
                value={schemeParams.dsb.loPhaseErrorDeg}
                min={-90}
                max={90}
                step={5}
                unit="°"
                decimals={0}
                onChange={(v) =>
                  setSchemeParams((prev) => ({
                    ...prev,
                    dsb: { ...prev.dsb, loPhaseErrorDeg: v },
                  }))
                }
              />
              <ControlSlider
                label="DSB LO Frequency Offset Δf"
                value={schemeParams.dsb.loFreqOffsetHz ?? 0}
                min={-25}
                max={25}
                step={0.5}
                unit="Hz"
                decimals={1}
                onChange={(v) =>
                  setSchemeParams((prev) => ({
                    ...prev,
                    dsb: { ...prev.dsb, loFreqOffsetHz: v },
                  }))
                }
              />

              <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">cos(Δφ) Factor</div>
                  <div className="font-bold text-slate-900">
                    {Math.cos((schemeParams.dsb.loPhaseErrorDeg * Math.PI) / 180).toFixed(3)}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">DSB Output SNR</div>
                  <div className="font-bold text-slate-900">
                    {dsbRes.metrics.outputSnrDb.toFixed(1)} dB
                  </div>
                </div>
              </div>

              <div className="rounded border border-purple-200 bg-purple-50/60 p-3 text-xs leading-relaxed text-slate-700">
                <strong className="text-slate-900">Physical Cause:</strong> Multiplying{' '}
                <span className="font-mono">Ac·m(t)cos(2πfct)</span> by{' '}
                <span className="font-mono">cos(2π(fc+Δf)t + Δφ)</span> and low-pass filtering
                produces <span className="font-mono">m̂(t) ∝ m(t)·cos(2π·Δf·t + Δφ)</span>. A
                constant phase error scales amplitude by <span className="font-mono">cos(Δφ)</span>{' '}
                (vanishing at 90°), whereas a frequency mismatch <span className="font-mono">Δf</span>{' '}
                causes continuous phase rotation and low-frequency envelope beating at{' '}
                <span className="font-mono">Δf Hz</span>.
              </div>
            </div>

            <div className="lg:col-span-8 space-y-3">
              <PlotlyChart
                data={[
                  {
                    x: dsbRes.tMs,
                    y: dsbRes.referenceMessage,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Original m(t)',
                    line: { color: '#0f172a', width: 1.5, dash: 'dash' },
                  },
                  {
                    x: dsbRes.tMs,
                    y: dsbRes.recovered,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'DSB-SC Recovered',
                    line: { color: '#7c3aed', width: 1.8 },
                  },
                  ...(ssbRes
                    ? [
                        {
                          x: ssbRes.tMs,
                          y: ssbRes.recovered,
                          type: 'scatter' as const,
                          mode: 'lines' as const,
                          name: 'SSB-SC Recovered',
                          line: { color: '#0d9488', width: 1.5 },
                        },
                      ]
                    : []),
                ]}
                layout={{
                  title: {
                    text: `Coherent Recovery with LO Δφ = ${schemeParams.dsb.loPhaseErrorDeg}°, Δf = ${(schemeParams.dsb.loFreqOffsetHz ?? 0).toFixed(1)} Hz`,
                    font: { size: 12 },
                  },
                  xaxis: { title: { text: 'Time (ms)' } },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                  margin: { l: 48, r: 14, t: 36, b: 40 },
                }}
                height={330}
              />
            </div>
          </div>
        </div>
      )}

      {/* EXPERIMENT 3: FM MODULATION INDEX & FREQUENCY DEVIATION */}
      {activeExp === 'fm-index' && fmRes && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Experiment 3: FM Modulation Index (βf) &amp; Peak Frequency Deviation (Δf)
              </h3>
              <p className="text-[11px] text-slate-500">
                Explore NBFM vs WBFM bandwidth expansion, Carson&apos;s rule, and Bessel carrier nulls.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'NBFM (kf=25)', kf: 25, fm: 40 },
                { label: 'J₀ Null (β≈2.405)', kf: 96, fm: 40 },
                { label: 'WBFM (kf=200)', kf: 200, fm: 25 },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setMessageConfig((m) => ({ ...m, type: 'sinusoid', amplitude: 1.0, frequencyHz: p.fm }));
                    setSchemeParams((prev) => ({
                      ...prev,
                      fm: { ...prev.fm, kf: p.kf, detector: 'pll' },
                    }));
                  }}
                  className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-4 space-y-3">
              <ControlSlider
                label="FM Sensitivity kf"
                value={schemeParams.fm.kf}
                min={10}
                max={280}
                step={5}
                unit="Hz/V"
                decimals={0}
                onChange={(v) =>
                  setSchemeParams((prev) => ({ ...prev, fm: { ...prev.fm, kf: v } }))
                }
              />
              <ControlSlider
                label="Message Frequency fm"
                value={messageConfig.frequencyHz}
                min={10}
                max={80}
                step={1}
                unit="Hz"
                decimals={0}
                onChange={(v) => setMessageConfig((m) => ({ ...m, frequencyHz: v }))}
              />

              <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">Index βf</div>
                  <div className="font-bold text-emerald-700">
                    {(fmRes.diagnostics.beta ?? 0).toFixed(3)}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">Peak Dev Δf</div>
                  <div className="font-bold text-slate-900">
                    {(fmRes.diagnostics.peakFreqDevHz ?? 0).toFixed(1)} Hz
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">Carson BW</div>
                  <div className="font-bold text-slate-900">
                    {fmRes.metrics.theoreticalBandwidthHz.toFixed(0)} Hz
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">Output SNR</div>
                  <div className="font-bold text-slate-900">
                    {fmRes.metrics.outputSnrDb.toFixed(1)} dB
                  </div>
                </div>
              </div>

              <div className="rounded border border-emerald-200 bg-emerald-50/60 p-3 text-xs leading-relaxed text-slate-700">
                <strong className="text-slate-900">Physical Cause:</strong> Peak frequency
                deviation is <span className="font-mono">Δf = kf·Am</span> and modulation index is{' '}
                <span className="font-mono">βf = Δf / fm</span>. Because instantaneous angle{' '}
                <span className="font-mono">θ(t)</span> is the time-integral of{' '}
                <span className="font-mono">m(t)</span>, lower modulating frequencies{' '}
                <span className="font-mono">fm</span> produce larger phase excursions{' '}
                <span className="font-mono">βf</span> and more Bessel sidebands{' '}
                <span className="font-mono">Jn(βf)</span> inside Carson&apos;s bandwidth{' '}
                <span className="font-mono">2(Δf + W)</span>.
              </div>
            </div>

            <div className="lg:col-span-8">
              {(() => {
                const span = fmRes.metrics.theoreticalBandwidthHz * 0.8;
                const lo = Math.max(0, carrier.carrierFrequencyHz - span);
                const hi = carrier.carrierFrequencyHz + span;
                const sx: number[] = [];
                const sy: number[] = [];
                for (let k = 0; k < fmRes.spectrumMod.freqsSingle.length; k++) {
                  const f = fmRes.spectrumMod.freqsSingle[k];
                  if (f >= lo && f <= hi) {
                    sx.push(f);
                    sy.push(fmRes.spectrumMod.ampSingle[k]);
                  }
                }
                return (
                  <PlotlyChart
                    data={[
                      {
                        x: sx,
                        y: sy,
                        type: 'scatter',
                        mode: 'lines',
                        name: '|S_FM(f)|',
                        fill: 'tozeroy',
                        fillcolor: 'rgba(5, 150, 105, 0.10)',
                        line: { color: '#059669', width: 1.8 },
                      },
                    ]}
                    layout={{
                      title: {
                        text: `FM Spectrum |S(f)| Around fc = ${carrier.carrierFrequencyHz} Hz (βf = ${(fmRes.diagnostics.beta ?? 0).toFixed(2)})`,
                        font: { size: 12 },
                      },
                      xaxis: { title: { text: 'Frequency (Hz)' } },
                      yaxis: { title: { text: 'Magnitude (V)' } },
                      margin: { l: 50, r: 16, t: 38, b: 40 },
                    }}
                    height={330}
                  />
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* EXPERIMENT 4: FM THRESHOLD EFFECT & PLL LOSS OF LOCK */}
      {activeExp === 'fm-threshold' && fmRes && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Experiment 4: FM Threshold Effect &amp; Demodulator Loss of Lock
              </h3>
              <p className="text-[11px] text-slate-500">
                Observe non-linear SNR collapse when channel CNR drops below the ~10 dB FM
                threshold knee.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'Above Threshold (20 dB)', snr: 20, det: 'pll' as const },
                { label: 'Near Threshold (9 dB)', snr: 9, det: 'pll' as const },
                { label: 'Below Threshold (2 dB)', snr: 2, det: 'pll' as const },
                { label: 'Discriminator @ 3 dB', snr: 3, det: 'balanced' as const },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setChannel((c) => ({ ...c, noiseEnabled: true, snrDb: p.snr }));
                    setSchemeParams((prev) => ({
                      ...prev,
                      fm: { ...prev.fm, detector: p.det, kf: Math.max(140, prev.fm.kf) },
                    }));
                  }}
                  className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-4 space-y-3">
              <ControlSlider
                label="Channel SNR"
                value={channel.snrDb}
                min={-4}
                max={30}
                step={1}
                unit="dB"
                decimals={0}
                onChange={(v) => setChannel((c) => ({ ...c, noiseEnabled: true, snrDb: v }))}
              />
              <ControlSlider
                label="FM Sensitivity kf"
                value={schemeParams.fm.kf}
                min={30}
                max={260}
                step={10}
                unit="Hz/V"
                decimals={0}
                onChange={(v) =>
                  setSchemeParams((prev) => ({ ...prev, fm: { ...prev.fm, kf: v } }))
                }
              />

              <div className="rounded border border-slate-200 bg-slate-50 p-2.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="text-slate-600">PLL Lock State:</span>
                  <span
                    className={`inline-flex items-center gap-1 font-semibold ${
                      fmRes.diagnostics.pllLocked ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {fmRes.diagnostics.pllLocked ? (
                      <CheckCircle2 className="h-3.5 w-3.5" />
                    ) : (
                      <AlertTriangle className="h-3.5 w-3.5" />
                    )}
                    {fmRes.diagnostics.pllLocked ? 'Locked' : 'Cycle Slips / Unlocked'}
                  </span>
                </div>
                <div className="flex items-center justify-between font-mono tabular-nums">
                  <span className="text-slate-600">Output SNR:</span>
                  <span className="font-bold text-slate-900">
                    {fmRes.metrics.outputSnrDb.toFixed(1)} dB
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={handleRunSnrSweep}
                className="w-full inline-flex items-center justify-center gap-1.5 rounded border border-emerald-600 bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
              >
                <Activity className="h-3.5 w-3.5" />
                Run Real DSP Threshold Curve (−2 to +30 dB)
              </button>

              <div className="rounded border border-amber-200 bg-amber-50/70 p-3 text-xs leading-relaxed text-slate-700">
                <strong className="text-slate-900">Physical Cause:</strong> Above ~10 dB CNR, the
                noise phasor rotates slightly around the carrier tip, yielding smooth Gaussian output
                noise suppressed by <span className="font-mono">βf²</span>. Below threshold, noise
                amplitude frequently exceeds the carrier envelope, causing 2π origin encirclements
                (pop/click phase impulses and PLL cycle slips) that destroy output SNR rapidly.
              </div>
            </div>

            <div className="lg:col-span-8 space-y-3">
              <PlotlyChart
                data={[
                  {
                    x: fmRes.tMs,
                    y: fmRes.referenceMessage,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Original m(t)',
                    line: { color: '#0f172a', width: 1.5, dash: 'dash' },
                  },
                  {
                    x: fmRes.tMs,
                    y: fmRes.recovered,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'FM Recovered m̂(t)',
                    line: { color: '#059669', width: 1.7 },
                  },
                ]}
                layout={{
                  title: {
                    text: `FM Recovery @ Channel SNR = ${channel.snrDb} dB (${fmRes.diagnostics.fmThresholdActive ? 'Below Threshold Knee' : 'Above Threshold'})`,
                    font: { size: 12 },
                  },
                  xaxis: { title: { text: 'Time (ms)' } },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                  margin: { l: 48, r: 14, t: 36, b: 38 },
                }}
                height={215}
              />

              {snrSweepPoints ? (
                <PlotlyChart
                  data={sweepChartData}
                  layout={{
                    title: {
                      text: 'Real DSP Output SNR vs Channel SNR (Showing FM Threshold Knee)',
                      font: { size: 12 },
                    },
                    xaxis: { title: { text: 'Channel SNR (dB)' } },
                    yaxis: { title: { text: 'Output SNR (dB)' } },
                    margin: { l: 48, r: 14, t: 36, b: 38 },
                  }}
                  height={220}
                />
              ) : (
                <div className="rounded border border-dashed border-slate-300 bg-slate-50/70 p-4 text-center text-xs text-slate-600">
                  Click <strong>&ldquo;Run Real DSP Threshold Curve&rdquo;</strong> to compute live
                  Output SNR across 9 AWGN SNR points using full end-to-end simulations.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* EXPERIMENT 5: PM PHASE SENSITIVITY & PHASE DEVIATION */}
      {activeExp === 'pm-sensitivity' && pmRes && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Experiment 5: PM Phase Sensitivity (kp), Phase Deviation &amp; Estimation Error
              </h3>
              <p className="text-[11px] text-slate-500">
                Explore how peak phase deviation Δφ = kp·Am stays invariant with fm while
                frequency deviation Δf_p scales with fm.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'Narrow PM (kp=0.5)', kp: 0.5, err: 0 },
                { label: 'Standard PM (kp=1.5)', kp: 1.5, err: 0 },
                { label: 'High Deviation (kp=2.8)', kp: 2.8, err: 0 },
                { label: 'Phase Est. Error (35°)', kp: 1.5, err: 35 },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() =>
                    setSchemeParams((prev) => ({
                      ...prev,
                      pm: { ...prev.pm, kp: p.kp, phaseEstimationErrorDeg: p.err },
                    }))
                  }
                  className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-4 space-y-3">
              <ControlSlider
                label="PM Sensitivity kp"
                value={schemeParams.pm.kp}
                min={0.2}
                max={3.5}
                step={0.1}
                unit="rad/V"
                decimals={1}
                onChange={(v) =>
                  setSchemeParams((prev) => ({ ...prev, pm: { ...prev.pm, kp: v } }))
                }
              />
              <ControlSlider
                label="RX Phase Est. Error Δθ"
                value={schemeParams.pm.phaseEstimationErrorDeg ?? 0}
                min={-60}
                max={60}
                step={5}
                unit="°"
                decimals={0}
                onChange={(v) =>
                  setSchemeParams((prev) => ({
                    ...prev,
                    pm: { ...prev.pm, phaseEstimationErrorDeg: v },
                  }))
                }
              />
              <ControlSlider
                label="Message Frequency fm"
                value={messageConfig.frequencyHz}
                min={10}
                max={80}
                step={1}
                unit="Hz"
                decimals={0}
                onChange={(v) => setMessageConfig((m) => ({ ...m, frequencyHz: v }))}
              />

              <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">Index βp = Δφ</div>
                  <div className="font-bold text-amber-700">
                    {(pmRes.diagnostics.peakPhaseDevRad ?? 0).toFixed(2)} rad
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">Peak Δf_p</div>
                  <div className="font-bold text-slate-900">
                    {(pmRes.diagnostics.peakFreqDevHz ?? 0).toFixed(1)} Hz
                  </div>
                </div>
              </div>

              <div className="rounded border border-amber-200 bg-amber-50/70 p-3 text-xs leading-relaxed text-slate-700">
                <strong className="text-slate-900">Physical Cause:</strong> In PM, phase deviation
                is <span className="font-mono">kp·m(t)</span> directly, so{' '}
                <span className="font-mono">βp = kp·Am</span> stays fixed when{' '}
                <span className="font-mono">fm</span> changes, but instantaneous frequency deviation{' '}
                <span className="font-mono">Δf_p = (kp/2π)·max|dm/dt| = kp·Am·fm</span> increases
                linearly with <span className="font-mono">fm</span>. Receiver carrier-phase
                estimation error <span className="font-mono">Δθ</span> introduces a DC bias{' '}
                <span className="font-mono">Δθ/kp</span> and phase-wrap clipping when{' '}
                <span className="font-mono">|kp·m(t) + Δθ| &gt; π</span>.
              </div>
            </div>

            <div className="lg:col-span-8">
              <PlotlyChart
                data={[
                  {
                    x: pmRes.tMs,
                    y: pmRes.referenceMessage,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Original m(t)',
                    line: { color: '#0f172a', width: 1.5, dash: 'dash' },
                  },
                  {
                    x: pmRes.tMs,
                    y: pmRes.recovered,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'PM Recovered m̂(t)',
                    line: { color: '#d97706', width: 1.8 },
                  },
                ]}
                layout={{
                  title: {
                    text: `PM Recovery (kp = ${schemeParams.pm.kp.toFixed(1)} rad/V, Δθ = ${(schemeParams.pm.phaseEstimationErrorDeg ?? 0).toFixed(0)}°)`,
                    font: { size: 12 },
                  },
                  xaxis: { title: { text: 'Time (ms)' } },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                  margin: { l: 48, r: 14, t: 36, b: 40 },
                }}
                height={330}
              />
            </div>
          </div>
        </div>
      )}

      {/* EXPERIMENT 6: AWGN NOISE & SNR EFFECTS */}
      {activeExp === 'awgn-snr' && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Experiment 6: AWGN Noise &amp; Multi-Scheme SNR Performance Sweep
              </h3>
              <p className="text-[11px] text-slate-500">
                Compare linear envelope/coherent modulation against non-linear angle modulation across
                identical AWGN noise power levels.
              </p>
            </div>
            <button
              type="button"
              onClick={handleRunSnrSweep}
              className="inline-flex items-center gap-1.5 rounded border border-blue-600 bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Sparkles className="h-3.5 w-3.5" />
              Compute Real SNR Sweep (−2 to +30 dB)
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-4 space-y-3">
              <ControlSlider
                label="Channel SNR"
                value={channel.snrDb}
                min={-5}
                max={35}
                step={1}
                unit="dB"
                decimals={0}
                onChange={(v) => setChannel((c) => ({ ...c, noiseEnabled: true, snrDb: v }))}
              />
              <ControlSlider
                label="Channel Gain g"
                value={channel.channelGain}
                min={0.2}
                max={1.5}
                step={0.05}
                unit="V/V"
                decimals={2}
                onChange={(v) => setChannel((c) => ({ ...c, channelGain: v }))}
              />

              <div className="rounded border border-slate-200 bg-slate-50 p-3 text-xs leading-relaxed text-slate-700">
                <strong className="text-slate-900">Physical Cause:</strong> Under identical channel
                SNR, DSB-SC and SSB-SC convert 100% of RF power into sideband message power, giving
                roughly +3 dB output SNR over Conventional AM (μ ≤ 1) whose carrier wastes ≥ 67% of TX
                power. Wideband FM trades RF spectrum (<span className="font-mono">B = 2(Δf + W)</span>)
                for quadratic baseband noise suppression above ~10 dB.
              </div>
            </div>

            <div className="lg:col-span-8">
              {snrSweepPoints ? (
                <PlotlyChart
                  data={sweepChartData}
                  layout={{
                    title: {
                      text: 'Output SNR vs Channel SNR Across All Selected Techniques',
                      font: { size: 12 },
                    },
                    xaxis: { title: { text: 'Channel SNR (dB)' } },
                    yaxis: { title: { text: 'Demodulated Output SNR (dB)' } },
                    margin: { l: 50, r: 16, t: 38, b: 42 },
                  }}
                  height={320}
                />
              ) : (
                <PlotlyChart
                  data={[
                    ...(experiment.results[0]
                      ? [
                          {
                            x: experiment.results[0].tMs,
                            y: experiment.results[0].referenceMessage,
                            type: 'scatter' as const,
                            mode: 'lines' as const,
                            name: 'Original m(t)',
                            line: { color: '#0f172a', width: 2, dash: 'dash' as const },
                          },
                        ]
                      : []),
                    ...experiment.results.map((r) => ({
                      x: r.tMs,
                      y: r.recovered,
                      type: 'scatter' as const,
                      mode: 'lines' as const,
                      name: `${r.shortName} m̂(t)`,
                      line: { color: r.color, width: 1.4 },
                    })),
                  ]}
                  layout={{
                    title: {
                      text: `Recovered Messages m̂(t) vs Original m(t) @ SNR = ${channel.snrDb} dB (Click Sweep for Multi-SNR Curve)`,
                      font: { size: 12 },
                    },
                    xaxis: { title: { text: 'Time (ms)' } },
                    yaxis: { title: { text: 'Amplitude (V)' } },
                    margin: { l: 50, r: 16, t: 38, b: 42 },
                  }}
                  height={320}
                />
              )}
            </div>
          </div>
        </div>
      )}

      {/* EXPERIMENT 7: AM ENVELOPE DETECTOR RC TIME CONSTANT */}
      {activeExp === 'am-rc-tau' && amRes && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Experiment 7: AM Envelope Detector RC Time Constant (τ) &amp; Diagonal Clipping
              </h3>
              <p className="text-[11px] text-slate-500">
                Balance high-frequency carrier ripple (τ too small) against diagonal clipping (τ too
                large).
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'Auto Optimal τ', auto: true, tau: 3.0 },
                { label: 'Too Small (Ripple: 0.4 ms)', auto: false, tau: 0.4 },
                { label: 'Too Large (Diag Clip: 18 ms)', auto: false, tau: 18.0 },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() =>
                    setSchemeParams((prev) => ({
                      ...prev,
                      am: {
                        ...prev.am,
                        demodulator: 'auto',
                        envelopeTauAuto: p.auto,
                        envelopeTauMs: p.tau,
                      },
                    }))
                  }
                  className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-4 space-y-3">
              <label className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 cursor-pointer">
                <span>Auto-Tune RC Time Constant τ</span>
                <input
                  type="checkbox"
                  checked={schemeParams.am.envelopeTauAuto !== false}
                  onChange={(e) =>
                    setSchemeParams((prev) => ({
                      ...prev,
                      am: {
                        ...prev.am,
                        demodulator: 'auto',
                        envelopeTauAuto: e.target.checked,
                        envelopeTauMs:
                          prev.am.envelopeTauMs ?? amRes.diagnostics.envelopeTauUsedMs ?? 3.5,
                      },
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-blue-600"
                />
              </label>

              <ControlSlider
                label="Manual RC Time Constant τ"
                value={schemeParams.am.envelopeTauMs ?? amRes.diagnostics.envelopeTauUsedMs ?? 3.5}
                min={0.2}
                max={28}
                step={0.2}
                unit="ms"
                decimals={1}
                disabled={schemeParams.am.envelopeTauAuto !== false}
                onChange={(v) =>
                  setSchemeParams((prev) => ({
                    ...prev,
                    am: { ...prev.am, demodulator: 'auto', envelopeTauMs: v },
                  }))
                }
              />

              <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">Active τ / Max Safe</div>
                  <div className="font-bold text-slate-900">
                    {(amRes.diagnostics.envelopeTauUsedMs ?? 0).toFixed(2)} /{' '}
                    {(amRes.diagnostics.envelopeTauMaxNoClipMs ?? 0).toFixed(2)} ms
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">Diag Clip / Ripple</div>
                  <div className="font-bold text-slate-900">
                    {(amRes.diagnostics.diagonalClippingPct ?? 0).toFixed(1)}% /{' '}
                    {(amRes.diagnostics.envelopeRipplePct ?? 0).toFixed(1)}%
                  </div>
                </div>
              </div>

              <div className="rounded border border-blue-200 bg-blue-50/60 p-3 text-xs leading-relaxed text-slate-700">
                <strong className="text-slate-900">Physical Cause:</strong> Proper envelope
                tracking requires <span className="font-mono">1/fc ≪ RC ≪ √(1−μ²)/(2π·fm·μ)</span>.
                If <span className="font-mono">RC</span> approaches the carrier period{' '}
                <span className="font-mono">1/fc</span>, the capacitor droops rapidly between RF
                cycles (high carrier ripple). If <span className="font-mono">RC</span> exceeds the
                upper bound, the exponential discharge is slower than the falling envelope slope,
                causing straight-line diagonal clipping distortion.
              </div>
            </div>

            <div className="lg:col-span-8">
              {(() => {
                const diodeStage = amRes.stages.find((s) => s.id === 'am-diode-rc');
                return (
                  <PlotlyChart
                    data={[
                      ...(diodeStage
                        ? [
                            {
                              x: amRes.tMs,
                              y: diodeStage.values,
                              type: 'scatter' as const,
                              mode: 'lines' as const,
                              name: 'Raw RC Capacitor Voltage',
                              line: { color: '#f59e0b', width: 1.5 },
                            },
                          ]
                        : []),
                      {
                        x: amRes.tMs,
                        y: amRes.referenceMessage,
                        type: 'scatter',
                        mode: 'lines',
                        name: 'Original m(t)',
                        line: { color: '#0f172a', width: 1.4, dash: 'dash' },
                      },
                      {
                        x: amRes.tMs,
                        y: amRes.recovered,
                        type: 'scatter',
                        mode: 'lines',
                        name: 'Post-LPF Recovered m̂(t)',
                        line: { color: '#2563eb', width: 1.8 },
                      },
                    ]}
                    layout={{
                      title: {
                        text: `Diode + RC Envelope Tracking (τ = ${(amRes.diagnostics.envelopeTauUsedMs ?? 0).toFixed(2)} ms)`,
                        font: { size: 12 },
                      },
                      xaxis: { title: { text: 'Time (ms)' } },
                      yaxis: { title: { text: 'Amplitude (V)' } },
                      margin: { l: 48, r: 14, t: 36, b: 40 },
                    }}
                    height={330}
                  />
                );
              })()}
            </div>
          </div>
        </div>
      )}

      {/* EXPERIMENT 8: FM PLL LOOP BANDWIDTH & TRACKING PERFORMANCE */}
      {activeExp === 'fm-pll' && fmRes && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Experiment 8: FM PLL Loop Bandwidth &amp; VCO Tracking Range
              </h3>
              <p className="text-[11px] text-slate-500">
                Tune Type-2 PLL loop filter bandwidth and pull-in/tracking range to observe dynamic
                tracking lag, noise rejection, and loss of lock.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {[
                { label: 'Auto Locked PLL', autoBw: true, bw: 180, autoTr: true, tr: 400 },
                { label: 'Sluggish Narrow BW (20 Hz)', autoBw: false, bw: 20, autoTr: true, tr: 400 },
                { label: 'Limited Tracking (40 Hz)', autoBw: true, bw: 180, autoTr: false, tr: 40 },
              ].map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() =>
                    setSchemeParams((prev) => ({
                      ...prev,
                      fm: {
                        ...prev.fm,
                        detector: 'pll',
                        pllBandwidthAuto: p.autoBw,
                        pllBandwidthHz: p.bw,
                        pllTrackingRangeAuto: p.autoTr,
                        pllTrackingRangeHz: p.tr,
                      },
                    }))
                  }
                  className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-4 space-y-3">
              <label className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 cursor-pointer">
                <span>Auto Loop Bandwidth</span>
                <input
                  type="checkbox"
                  checked={schemeParams.fm.pllBandwidthAuto !== false}
                  onChange={(e) =>
                    setSchemeParams((prev) => ({
                      ...prev,
                      fm: {
                        ...prev.fm,
                        detector: 'pll',
                        pllBandwidthAuto: e.target.checked,
                        pllBandwidthHz:
                          prev.fm.pllBandwidthHz ?? fmRes.diagnostics.pllBandwidthHz ?? 180,
                      },
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
              </label>

              <ControlSlider
                label="PLL Loop Bandwidth"
                value={schemeParams.fm.pllBandwidthHz ?? fmRes.diagnostics.pllBandwidthHz ?? 180}
                min={15}
                max={450}
                step={5}
                unit="Hz"
                decimals={0}
                disabled={schemeParams.fm.pllBandwidthAuto !== false}
                onChange={(v) =>
                  setSchemeParams((prev) => ({
                    ...prev,
                    fm: { ...prev.fm, detector: 'pll', pllBandwidthHz: v },
                  }))
                }
              />

              <label className="flex items-center justify-between rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-medium text-slate-800 cursor-pointer">
                <span>Auto Tracking Range</span>
                <input
                  type="checkbox"
                  checked={schemeParams.fm.pllTrackingRangeAuto !== false}
                  onChange={(e) =>
                    setSchemeParams((prev) => ({
                      ...prev,
                      fm: {
                        ...prev.fm,
                        detector: 'pll',
                        pllTrackingRangeAuto: e.target.checked,
                        pllTrackingRangeHz:
                          prev.fm.pllTrackingRangeHz ?? fmRes.diagnostics.pllTrackingRangeHz ?? 350,
                      },
                    }))
                  }
                  className="h-4 w-4 rounded border-slate-300 text-emerald-600"
                />
              </label>

              <ControlSlider
                label="PLL Max Tracking Range"
                value={
                  schemeParams.fm.pllTrackingRangeHz ?? fmRes.diagnostics.pllTrackingRangeHz ?? 350
                }
                min={30}
                max={700}
                step={10}
                unit="Hz"
                decimals={0}
                disabled={schemeParams.fm.pllTrackingRangeAuto !== false}
                onChange={(v) =>
                  setSchemeParams((prev) => ({
                    ...prev,
                    fm: { ...prev.fm, detector: 'pll', pllTrackingRangeHz: v },
                  }))
                }
              />

              <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">PLL Lock Status</div>
                  <div
                    className={`font-bold ${
                      fmRes.diagnostics.pllLocked ? 'text-emerald-700' : 'text-rose-700'
                    }`}
                  >
                    {fmRes.diagnostics.pllLocked ? 'LOCKED' : 'UNLOCKED'}
                  </div>
                </div>
                <div className="rounded border border-slate-200 bg-slate-50 p-2">
                  <div className="text-[10px] text-slate-500">Phase Err (RMS)</div>
                  <div className="font-bold text-slate-900">
                    {(fmRes.diagnostics.pllTrackingErrorRadRms ?? 0).toFixed(3)} rad
                  </div>
                </div>
              </div>

              <div className="rounded border border-emerald-200 bg-emerald-50/60 p-3 text-xs leading-relaxed text-slate-700">
                <strong className="text-slate-900">Physical Cause:</strong> A Phase-Locked Loop acts
                as a tracking filter around the instantaneous FM frequency. If loop bandwidth is too
                narrow relative to <span className="font-mono">W</span> or VCO tracking range is
                smaller than <span className="font-mono">Δf</span>, phase error exceeds{' '}
                <span className="font-mono">±π/2</span> and the loop slips cycles (loss of lock).
                Overly wide bandwidth tracks cleanly but admits more out-of-band channel noise.
              </div>
            </div>

            <div className="lg:col-span-8">
              <PlotlyChart
                data={[
                  {
                    x: fmRes.tMs,
                    y: fmRes.referenceMessage,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Original m(t)',
                    line: { color: '#0f172a', width: 1.5, dash: 'dash' },
                  },
                  {
                    x: fmRes.tMs,
                    y: fmRes.recovered,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'PLL Recovered m̂(t)',
                    line: { color: '#059669', width: 1.8 },
                  },
                ]}
                layout={{
                  title: {
                    text: `FM PLL Tracking (BW = ${(fmRes.diagnostics.pllBandwidthHz ?? 0).toFixed(0)} Hz, Range = ±${(fmRes.diagnostics.pllTrackingRangeHz ?? 0).toFixed(0)} Hz)`,
                    font: { size: 12 },
                  },
                  xaxis: { title: { text: 'Time (ms)' } },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                  margin: { l: 48, r: 14, t: 36, b: 40 },
                }}
                height={330}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
