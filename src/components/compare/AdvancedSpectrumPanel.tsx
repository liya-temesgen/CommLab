import { useMemo, useState } from 'react';
import type { Data, Shape } from 'plotly.js';
import { PlotlyChart } from '../PlotlyChart';
import type {
  ComparisonCarrierConfig,
  ComparisonExperimentResult,
  ModulationSchemeId,
  SharedMessageConfig,
  TechniqueComparisonResult,
} from '../../dsp/modulationComparison';
import type { SpectrumResult } from '../../dsp/types';

interface AdvancedSpectrumPanelProps {
  experiment: ComparisonExperimentResult;
  carrier: ComparisonCarrierConfig;
  messageConfig: SharedMessageConfig;
}

interface PeakRow {
  freqHz: number;
  ampV: number;
  db: number;
  role: string;
}

function sliceSpectrumRange(
  spec: SpectrumResult,
  minHz: number,
  maxHz: number,
  scale: 'linear' | 'db'
): { x: number[]; y: number[] } {
  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < spec.freqsSingle.length; i++) {
    const f = spec.freqsSingle[i];
    if (f < minHz) continue;
    if (f > maxHz) break;
    x.push(f);
    y.push(scale === 'db' ? spec.dbSingle[i] : spec.ampSingle[i]);
  }
  return { x, y };
}

function measurePeakNear(spec: SpectrumResult, targetHz: number, tolHz: number): number {
  let peak = 0;
  for (let i = 0; i < spec.freqsSingle.length; i++) {
    const f = spec.freqsSingle[i];
    if (f < targetHz - tolHz) continue;
    if (f > targetHz + tolHz) break;
    if (spec.ampSingle[i] > peak) peak = spec.ampSingle[i];
  }
  return peak;
}

function detectSpectrumPeaks(
  spec: SpectrumResult,
  minHz: number,
  maxHz: number,
  fc: number,
  fm: number,
  maxPeaks = 12
): PeakRow[] {
  const candidates: { idx: number; amp: number }[] = [];
  let maxAmp = 0;
  for (let i = 1; i < spec.freqsSingle.length - 1; i++) {
    const f = spec.freqsSingle[i];
    if (f < minHz || f > maxHz) continue;
    const a = spec.ampSingle[i];
    if (a > maxAmp) maxAmp = a;
    if (a >= spec.ampSingle[i - 1] && a >= spec.ampSingle[i + 1] && a > 1e-4) {
      candidates.push({ idx: i, amp: a });
    }
  }
  candidates.sort((a, b) => b.amp - a.amp);
  const picked: { idx: number; amp: number }[] = [];
  const minSepHz = Math.max(4, spec.df * 2.5);
  for (const c of candidates) {
    const f = spec.freqsSingle[c.idx];
    if (c.amp < maxAmp * 0.015) continue;
    if (picked.some((p) => Math.abs(spec.freqsSingle[p.idx] - f) < minSepHz)) continue;
    picked.push(c);
    if (picked.length >= maxPeaks) break;
  }

  return picked
    .sort((a, b) => spec.freqsSingle[a.idx] - spec.freqsSingle[b.idx])
    .map((p) => {
      const f = spec.freqsSingle[p.idx];
      const delta = f - fc;
      let role = 'Component';
      if (Math.abs(delta) < Math.max(4, spec.df * 1.5)) {
        role = 'Carrier (fc)';
      } else if (delta > 0) {
        const order = fm > 0 ? Math.round(delta / fm) : 0;
        role =
          order > 0 && Math.abs(delta - order * fm) < Math.max(5, fm * 0.25)
            ? `USB (+${order}·fm)`
            : 'Upper Sideband';
      } else {
        const order = fm > 0 ? Math.round(Math.abs(delta) / fm) : 0;
        role =
          order > 0 && Math.abs(Math.abs(delta) - order * fm) < Math.max(5, fm * 0.25)
            ? `LSB (−${order}·fm)`
            : 'Lower Sideband';
      }
      return {
        freqHz: f,
        ampV: p.amp,
        db: spec.dbSingle[p.idx],
        role,
      };
    });
}

export function AdvancedSpectrumPanel({
  experiment,
  carrier,
  messageConfig,
}: AdvancedSpectrumPanelProps) {
  const { sharedMessage, results } = experiment;
  const fc = carrier.carrierFrequencyHz;
  const fm = messageConfig.frequencyHz;
  const W = sharedMessage.bandwidthHz;

  const [focusId, setFocusId] = useState<'all' | ModulationSchemeId>(results[0]?.id ?? 'am');
  const [scale, setScale] = useState<'linear' | 'db'>('linear');
  const [rfHalfSpanHz, setRfHalfSpanHz] = useState<number>(380);
  const [basebandMaxHz, setBasebandMaxHz] = useState<number>(Math.max(180, Math.round(W * 2.5)));
  const [showRxNoiseFloor, setShowRxNoiseFloor] = useState<boolean>(true);
  const [besselSchemeId, setBesselSchemeId] = useState<'fm' | 'pm'>('fm');

  const effectiveFocus: 'all' | ModulationSchemeId =
    focusId === 'all' || results.some((r) => r.id === focusId)
      ? focusId
      : (results[0]?.id ?? 'all');

  const focusedResult: TechniqueComparisonResult | undefined =
    effectiveFocus === 'all' ? results[0] : results.find((r) => r.id === effectiveFocus);

  const rfMinHz = Math.max(0, fc - rfHalfSpanHz);
  const rfMaxHz = fc + rfHalfSpanHz;

  // Passband RF Spectra Plot
  const rfSpectrumData = useMemo<Data[]>(() => {
    if (effectiveFocus === 'all') {
      return results.map((res) => {
        const sl = sliceSpectrumRange(res.spectrumMod, rfMinHz, rfMaxHz, scale);
        return {
          x: sl.x,
          y: sl.y,
          type: 'scatter',
          mode: 'lines',
          name: `${res.shortName} TX |S(f)|`,
          line: { color: res.color, width: 1.7 },
        };
      });
    }
    if (!focusedResult) return [];
    const txSl = sliceSpectrumRange(focusedResult.spectrumMod, rfMinHz, rfMaxHz, scale);
    const rxSl = sliceSpectrumRange(focusedResult.spectrumRx, rfMinHz, rfMaxHz, scale);
    const traces: Data[] = [];
    if (showRxNoiseFloor) {
      traces.push({
        x: rxSl.x,
        y: rxSl.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Received After AWGN |R(f)|',
        line: { color: '#94a3b8', width: 1.3 },
      });
    }
    traces.push({
      x: txSl.x,
      y: txSl.y,
      type: 'scatter',
      mode: 'lines',
      name: `${focusedResult.shortName} Transmitted |S(f)|`,
      fill: scale === 'linear' ? 'tozeroy' : 'none',
      fillcolor: 'rgba(37, 99, 235, 0.08)',
      line: { color: focusedResult.color, width: 1.9 },
    });
    return traces;
  }, [effectiveFocus, results, focusedResult, rfMinHz, rfMaxHz, scale, showRxNoiseFloor]);

  // Baseband Original vs Recovered Spectra
  const basebandSpecData = useMemo<Data[]>(() => {
    const orig = sliceSpectrumRange(sharedMessage.spectrum, 0, basebandMaxHz, scale);
    const traces: Data[] = [
      {
        x: orig.x,
        y: orig.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Original Message |M(f)|',
        line: { color: '#0f172a', width: 1.7, dash: 'dash' },
      },
    ];
    if (effectiveFocus === 'all') {
      for (const res of results) {
        const sl = sliceSpectrumRange(res.spectrumRec, 0, basebandMaxHz, scale);
        traces.push({
          x: sl.x,
          y: sl.y,
          type: 'scatter',
          mode: 'lines',
          name: `${res.shortName} Recovered |M̂(f)|`,
          line: { color: res.color, width: 1.5 },
        });
      }
    } else if (focusedResult) {
      const sl = sliceSpectrumRange(focusedResult.spectrumRec, 0, basebandMaxHz, scale);
      traces.push({
        x: sl.x,
        y: sl.y,
        type: 'scatter',
        mode: 'lines',
        name: `${focusedResult.shortName} Recovered |M̂(f)|`,
        fill: scale === 'linear' ? 'tozeroy' : 'none',
        fillcolor: 'rgba(16, 185, 129, 0.09)',
        line: { color: focusedResult.color, width: 1.9 },
      });
    }
    return traces;
  }, [sharedMessage.spectrum, basebandMaxHz, scale, effectiveFocus, results, focusedResult]);

  // Vertical Carrier / LSB / USB reference markers
  const rfShapes: Partial<Shape>[] = useMemo(() => {
    const shapes: Partial<Shape>[] = [
      {
        type: 'line',
        x0: fc,
        x1: fc,
        y0: 0,
        y1: 1,
        yref: 'paper',
        line: { color: '#64748b', width: 1, dash: 'dash' },
      },
    ];
    if (fc - fm >= rfMinHz) {
      shapes.push({
        type: 'line',
        x0: fc - fm,
        x1: fc - fm,
        y0: 0,
        y1: 1,
        yref: 'paper',
        line: { color: '#94a3b8', width: 1, dash: 'dot' },
      });
    }
    if (fc + fm <= rfMaxHz) {
      shapes.push({
        type: 'line',
        x0: fc + fm,
        x1: fc + fm,
        y0: 0,
        y1: 1,
        yref: 'paper',
        line: { color: '#94a3b8', width: 1, dash: 'dot' },
      });
    }
    return shapes;
  }, [fc, fm, rfMinHz, rfMaxHz]);

  const peakRows = useMemo(() => {
    if (!focusedResult) return [];
    return detectSpectrumPeaks(focusedResult.spectrumMod, rfMinHz, rfMaxHz, fc, fm, 10);
  }, [focusedResult, rfMinHz, rfMaxHz, fc, fm]);

  // Bessel comparison for FM / PM
  const angleResults = results.filter((r) => r.id === 'fm' || r.id === 'pm');
  const activeBesselResult =
    angleResults.find((r) => r.id === besselSchemeId) ?? angleResults[0] ?? null;

  const besselAnalysisRows = useMemo(() => {
    if (!activeBesselResult || !activeBesselResult.diagnostics.besselRows) return [];
    const tol = Math.max(8, activeBesselResult.diagnostics.fftDfHz * 2.2);
    return activeBesselResult.diagnostics.besselRows.slice(0, 8).map((row) => {
      const measUpper = measurePeakNear(activeBesselResult.spectrumMod, row.upperFreqHz, tol);
      const measLower =
        row.order === 0
          ? measUpper
          : measurePeakNear(activeBesselResult.spectrumMod, row.lowerFreqHz, tol);
      return {
        ...row,
        measUpper,
        measLower,
      };
    });
  }, [activeBesselResult]);

  return (
    <div className="space-y-4">
      {/* Controls Bar */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Advanced Frequency Spectrum, Sideband &amp; Bessel Analysis
            </h2>
            <p className="text-[11px] text-slate-500">
              Compare original baseband, TX modulated, AWGN-received, and recovered spectra with
              carrier/sideband markers and theoretical vs measured bandwidth validation.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setFocusId('all')}
              className={`rounded border px-2.5 py-1 text-xs font-semibold transition-colors ${
                effectiveFocus === 'all'
                  ? 'border-slate-900 bg-slate-900 text-white'
                  : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
              }`}
            >
              Compare All
            </button>
            {results.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => setFocusId(r.id)}
                className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold transition-colors ${
                  effectiveFocus === r.id
                    ? 'border-slate-900 bg-slate-900 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100'
                }`}
              >
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: r.color }}
                />
                {r.shortName}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-slate-600">RF Span (±fc):</span>
              <input
                type="range"
                min={100}
                max={950}
                step={25}
                value={rfHalfSpanHz}
                onChange={(e) => setRfHalfSpanHz(Number(e.target.value))}
                className="w-28 cursor-pointer"
              />
              <span className="font-mono text-[11px] text-slate-800 w-16 tabular-nums">
                ±{rfHalfSpanHz} Hz
              </span>
            </label>

            <label className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-slate-600">Baseband Max:</span>
              <input
                type="range"
                min={100}
                max={450}
                step={20}
                value={basebandMaxHz}
                onChange={(e) => setBasebandMaxHz(Number(e.target.value))}
                className="w-24 cursor-pointer"
              />
              <span className="font-mono text-[11px] text-slate-800 w-14 tabular-nums">
                {basebandMaxHz} Hz
              </span>
            </label>

            {effectiveFocus !== 'all' && (
              <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={showRxNoiseFloor}
                  onChange={(e) => setShowRxNoiseFloor(e.target.checked)}
                  className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600"
                />
                Overlay Received |R(f)|
              </label>
            )}
          </div>

          <div className="flex items-center gap-1">
            {(['linear', 'db'] as const).map((sc) => (
              <button
                key={sc}
                type="button"
                onClick={() => setScale(sc)}
                className={`rounded border px-2.5 py-1 text-[11px] font-medium ${
                  scale === sc
                    ? 'border-blue-600 bg-blue-600 text-white'
                    : 'border-slate-200 bg-slate-50 text-slate-700'
                }`}
              >
                {sc === 'linear' ? 'Linear (V)' : 'Log (dBV)'}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Main Passband + Baseband Spectrum Plots */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
          <PlotlyChart
            data={rfSpectrumData}
            layout={{
              title: {
                text:
                  effectiveFocus === 'all'
                    ? `RF Modulated Spectra Comparison (${rfMinHz}–${rfMaxHz} Hz)`
                    : `${focusedResult?.shortName} TX vs AWGN Received Spectrum (${rfMinHz}–${rfMaxHz} Hz)`,
                font: { size: 12 },
              },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [rfMinHz, rfMaxHz] },
              yaxis: { title: { text: scale === 'db' ? 'Magnitude (dB)' : 'Magnitude (V)' } },
              shapes: rfShapes,
              margin: { l: 50, r: 14, t: 38, b: 40 },
            }}
            height={285}
          />
          {focusedResult && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-700 tabular-nums border border-slate-200/80">
              <span>
                LSB Peak: <strong>{focusedResult.diagnostics.lsbPeakV.toFixed(3)} V</strong>
              </span>
              <span>
                Carrier Peak (fc):{' '}
                <strong>{focusedResult.diagnostics.carrierPeakV.toFixed(3)} V</strong>
              </span>
              <span>
                USB Peak: <strong>{focusedResult.diagnostics.usbPeakV.toFixed(3)} V</strong>
              </span>
            </div>
          )}
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
          <PlotlyChart
            data={basebandSpecData}
            layout={{
              title: {
                text: `Baseband Original |M(f)| vs Recovered |M̂(f)| (0–${basebandMaxHz} Hz)`,
                font: { size: 12 },
              },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, basebandMaxHz] },
              yaxis: { title: { text: scale === 'db' ? 'Magnitude (dB)' : 'Magnitude (V)' } },
              margin: { l: 50, r: 14, t: 38, b: 40 },
            }}
            height={285}
          />
          <div className="rounded bg-slate-50 px-3 py-2 font-mono text-[11px] text-slate-600 border border-slate-200/80">
            Baseband Message FFT: N_fft = {sharedMessage.spectrum.fftSize} · Δf ={' '}
            {sharedMessage.spectrum.df.toFixed(2)} Hz · Hann Window
          </div>
        </div>
      </div>

      {/* Bandwidth Validation + Individual Component Peak Inspector */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
        <div className="xl:col-span-7 rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Theoretical vs. Measured Bandwidth &amp; FFT Resolution Validation
            </h3>
            <p className="text-[11px] text-slate-500">
              Measured bandwidth uses a −32 dB (2.5% of peak) Hann-windowed FFT occupied-span
              threshold; theoretical formulas assume ideal continuous-time spectrum bounds.
            </p>
          </div>
          <div className="overflow-x-auto rounded border border-slate-200">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                <tr>
                  <th className="px-3 py-2 font-semibold">Technique</th>
                  <th className="px-2.5 py-2 font-semibold text-right">Theory BW</th>
                  <th className="px-2.5 py-2 font-semibold text-right">Meas BW</th>
                  <th className="px-2.5 py-2 font-semibold text-right">Δf Bin</th>
                  <th className="px-3 py-2 font-semibold">Technical Note</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {results.map((res) => (
                  <tr key={res.id} className="hover:bg-slate-50/70 align-top">
                    <td className="px-3 py-2 font-semibold text-slate-900 whitespace-nowrap">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{ backgroundColor: res.color }}
                        />
                        {res.shortName}
                      </span>
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono tabular-nums whitespace-nowrap">
                      {res.metrics.theoreticalBandwidthHz.toFixed(0)} Hz
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono font-semibold text-slate-900 tabular-nums whitespace-nowrap">
                      {res.metrics.measuredBandwidthHz.toFixed(0)} Hz
                    </td>
                    <td className="px-2.5 py-2 text-right font-mono text-slate-600 tabular-nums whitespace-nowrap">
                      {res.diagnostics.fftDfHz.toFixed(2)} Hz
                    </td>
                    <td className="px-3 py-2 text-[11px] text-slate-600">
                      {res.diagnostics.bandwidthExplanation}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="xl:col-span-5 rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              RF Spectral Component Inspector ({focusedResult?.shortName ?? '—'})
            </h3>
            <p className="text-[11px] text-slate-500">
              Detected local maxima within {rfMinHz}–{rfMaxHz} Hz of transmitted |S(f)|.
            </p>
          </div>
          <div className="overflow-x-auto rounded border border-slate-200 max-h-64 overflow-y-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500 sticky top-0">
                <tr>
                  <th className="px-3 py-2 font-semibold">Freq (Hz)</th>
                  <th className="px-2.5 py-2 font-semibold">Role</th>
                  <th className="px-2.5 py-2 font-semibold text-right">Amp (V)</th>
                  <th className="px-3 py-2 font-semibold text-right">Level (dB)</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 font-mono text-[11px] tabular-nums">
                {peakRows.map((p, i) => (
                  <tr key={`${p.freqHz}-${i}`} className="hover:bg-slate-50/70">
                    <td className="px-3 py-1.5 font-semibold text-slate-900">
                      {p.freqHz.toFixed(1)}
                    </td>
                    <td className="px-2.5 py-1.5 font-sans text-slate-700">{p.role}</td>
                    <td className="px-2.5 py-1.5 text-right text-slate-900">
                      {p.ampV.toFixed(4)}
                    </td>
                    <td className="px-3 py-1.5 text-right text-slate-600">{p.db.toFixed(1)}</td>
                  </tr>
                ))}
                {peakRows.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-3 py-4 text-center font-sans text-slate-500">
                      No peaks above threshold inside the zoomed span.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* FM / PM Bessel Sideband Analysis */}
      {activeBesselResult && besselAnalysisRows.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Angle Modulation Bessel Sideband Amplitudes Jₙ(β) vs. Measured FFT
              </h3>
              <p className="text-[11px] text-slate-500">
                Theoretical carrier/sideband amplitudes{' '}
                <span className="font-mono">Ac·|Jₙ(β)|</span> at{' '}
                <span className="font-mono">fc ± n·fm</span> compared against measured FFT peaks
                for sinusoidal tone approximation (β = {(activeBesselResult.diagnostics.beta ?? 0).toFixed(3)}).
              </p>
            </div>
            {angleResults.length > 1 && (
              <div className="flex gap-1.5">
                {angleResults.map((ar) => (
                  <button
                    key={ar.id}
                    type="button"
                    onClick={() => setBesselSchemeId(ar.id as 'fm' | 'pm')}
                    className={`rounded border px-2.5 py-1 text-xs font-semibold ${
                      activeBesselResult.id === ar.id
                        ? 'border-emerald-600 bg-emerald-600 text-white'
                        : 'border-slate-200 bg-slate-50 text-slate-700'
                    }`}
                  >
                    {ar.shortName}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
            <div className="lg:col-span-6">
              <PlotlyChart
                data={[
                  {
                    x: besselAnalysisRows.map((r) => `J${r.order}`),
                    y: besselAnalysisRows.map((r) => r.carrierOrSidebandVoltageV),
                    type: 'bar',
                    name: 'Theory Ac·|Jₙ(β)|',
                    marker: { color: activeBesselResult.color },
                  },
                  {
                    x: besselAnalysisRows.map((r) => `J${r.order}`),
                    y: besselAnalysisRows.map((r) => r.measUpper),
                    type: 'bar',
                    name: 'Measured USB FFT Peak',
                    marker: { color: '#334155' },
                  },
                ]}
                layout={{
                  title: {
                    text: `${activeBesselResult.shortName} Bessel Sideband Comparison (β = ${(activeBesselResult.diagnostics.beta ?? 0).toFixed(2)})`,
                    font: { size: 12 },
                  },
                  barmode: 'group',
                  xaxis: { title: { text: 'Bessel Sideband Order n' } },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                  margin: { l: 48, r: 12, t: 36, b: 38 },
                }}
                height={260}
              />
            </div>

            <div className="lg:col-span-6 overflow-x-auto rounded border border-slate-200">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-2.5 py-2 font-semibold">Order n</th>
                    <th className="px-2.5 py-2 font-semibold text-right">Jₙ(β)</th>
                    <th className="px-2.5 py-2 font-semibold text-right">Theory (V)</th>
                    <th className="px-2.5 py-2 font-semibold text-right">Meas LSB</th>
                    <th className="px-2.5 py-2 font-semibold text-right">Meas USB</th>
                    <th className="px-2.5 py-2 font-semibold text-center">Sig.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 font-mono text-[11px] tabular-nums">
                  {besselAnalysisRows.map((r) => (
                    <tr key={r.order} className="hover:bg-slate-50/70">
                      <td className="px-2.5 py-1.5 font-semibold text-slate-900">
                        {r.order === 0 ? 'J₀ (fc)' : `J${r.order} (±${r.order}fm)`}
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-slate-700">
                        {r.besselCoeff.toFixed(4)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right font-semibold text-slate-900">
                        {r.carrierOrSidebandVoltageV.toFixed(4)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-slate-700">
                        {r.measLower.toFixed(4)}
                      </td>
                      <td className="px-2.5 py-1.5 text-right text-slate-700">
                        {r.measUpper.toFixed(4)}
                      </td>
                      <td className="px-2.5 py-1.5 text-center font-sans">
                        {r.isSignificant ? (
                          <span className="rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-800">
                            Yes
                          </span>
                        ) : (
                          <span className="text-[10px] text-slate-400">No</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
