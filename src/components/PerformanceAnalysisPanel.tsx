import { useMemo } from 'react';
import type { Data } from 'plotly.js';
import { PlotlyChart } from './PlotlyChart';
import {
  computePerformanceComparison,
  type PerformanceTableRow,
} from '../dsp/performance';
import { SIGNAL_COLORS, SIGNAL_FILLS } from '../dsp/signalColors';

export interface PerformanceExtraMetric {
  label: string;
  value: string;
  sublabel?: string;
}

export interface PerformanceAnalysisPanelProps {
  title?: string;
  t: ArrayLike<number>;
  originalSignal: ArrayLike<number>;
  recoveredSignal: ArrayLike<number>;
  originalLabel?: string;
  recoveredLabel?: string;
  transmittedPowerW: number;
  receivedPowerW: number;
  noisePowerW: number;
  channelSnrDb: number;
  theoreticalBandwidthHz: number;
  measuredBandwidthHz: number;
  extraMetrics?: PerformanceExtraMetric[];
  tableRows?: PerformanceTableRow[];
  edgeSkipFraction?: number;
}

function decimateIndices(length: number, maxPoints = 1600): number[] {
  if (length <= maxPoints) {
    const idx = new Array<number>(length);
    for (let i = 0; i < length; i++) idx[i] = i;
    return idx;
  }
  const step = (length - 1) / (maxPoints - 1);
  const idx = new Array<number>(maxPoints);
  for (let i = 0; i < maxPoints; i++) {
    idx[i] = Math.round(i * step);
  }
  return idx;
}

export function PerformanceAnalysisPanel({
  title = '08. Performance Analysis — Fidelity, Error Waveform & Measurements',
  t,
  originalSignal,
  recoveredSignal,
  originalLabel = 'Original Message m(t)',
  recoveredLabel = 'Recovered Output m̂(t)',
  transmittedPowerW,
  receivedPowerW,
  noisePowerW,
  channelSnrDb,
  theoreticalBandwidthHz,
  measuredBandwidthHz,
  extraMetrics = [],
  tableRows = [],
  edgeSkipFraction = 0.03,
}: PerformanceAnalysisPanelProps) {
  const perf = useMemo(
    () => computePerformanceComparison(originalSignal, recoveredSignal, edgeSkipFraction),
    [originalSignal, recoveredSignal, edgeSkipFraction]
  );

  const { tPlot, origPlot, recPlot, errPlot } = useMemo(() => {
    const N = Math.min(t.length, originalSignal.length, recoveredSignal.length);
    const idxs = decimateIndices(N, 1600);
    return {
      tPlot: idxs.map((i) => t[i]),
      origPlot: idxs.map((i) => originalSignal[i]),
      recPlot: idxs.map((i) => recoveredSignal[i]),
      errPlot: idxs.map((i) => perf.errorSignal[i]),
    };
  }, [t, originalSignal, recoveredSignal, perf.errorSignal]);

  const overlayData: Data[] = [
    {
      x: tPlot,
      y: origPlot,
      type: 'scatter',
      mode: 'lines',
      name: originalLabel,
      line: { color: SIGNAL_COLORS.originalMessage, width: 2.0 },
    },
    {
      x: tPlot,
      y: recPlot,
      type: 'scatter',
      mode: 'lines',
      name: recoveredLabel,
      line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
    },
  ];

  const errorData: Data[] = [
    {
      x: tPlot,
      y: errPlot,
      type: 'scatter',
      mode: 'lines',
      name: 'Error e(t) = m̂(t) − m(t)',
      line: { color: SIGNAL_COLORS.noise, width: 1.4 },
      fill: 'tozeroy',
      fillcolor: SIGNAL_FILLS.noise,
    },
  ];

  const defaultRows: PerformanceTableRow[] = useMemo(
    () => [
      {
        parameter: 'Original Peak Amplitude',
        measured: perf.origStats.peakAbs.toFixed(4),
        expected: 'Reference |m(t)|_max',
        unit: 'V',
        notes: `Range [${perf.origStats.peakMin.toFixed(3)}, ${perf.origStats.peakMax.toFixed(3)}] V`,
      },
      {
        parameter: 'Recovered Peak Amplitude',
        measured: perf.recStats.peakAbs.toFixed(4),
        expected: perf.origStats.peakAbs.toFixed(4),
        unit: 'V',
        notes: 'Demodulator output excursion',
      },
      {
        parameter: 'Original RMS / Avg Power',
        measured: `${perf.origStats.rms.toFixed(4)} V / ${perf.origStats.avgPowerW.toFixed(4)} W`,
        expected: 'Message power P_m',
        unit: 'V / W',
        notes: 'Mean-square message level',
      },
      {
        parameter: 'Recovered RMS / Avg Power',
        measured: `${perf.recStats.rms.toFixed(4)} V / ${perf.recStats.avgPowerW.toFixed(4)} W`,
        expected: `${perf.origStats.rms.toFixed(4)} V / ${perf.origStats.avgPowerW.toFixed(4)} W`,
        unit: 'V / W',
        notes: 'Includes noise & distortion energy',
      },
      {
        parameter: 'TX / RX / Noise Power',
        measured: `${transmittedPowerW.toFixed(4)} / ${receivedPowerW.toFixed(4)} / ${noisePowerW.toFixed(5)}`,
        expected: 'P_rx = g²P_tx + P_n',
        unit: 'W',
        notes: 'Channel link power budget',
      },
      {
        parameter: 'Bandwidth (Measured vs. Theory)',
        measured: measuredBandwidthHz > 0 ? measuredBandwidthHz.toFixed(1) : 'Baseband',
        expected: theoreticalBandwidthHz > 0 ? theoreticalBandwidthHz.toFixed(1) : 'Baseband',
        unit: 'Hz',
        notes: 'Occupied RF/baseband span',
      },
      {
        parameter: 'Channel SNR / Output SNR',
        measured: `${Number.isFinite(channelSnrDb) ? `${channelSnrDb.toFixed(2)} dB` : '∞ dB'} / ${perf.outputSnrDb.toFixed(2)} dB`,
        expected: 'Higher = cleaner recovery',
        unit: 'dB',
        notes: '10·log10(P_signal / MSE)',
      },
      {
        parameter: 'MSE / RMSE / Peak Error',
        measured: `${perf.mse.toExponential(3)} / ${perf.rmse.toFixed(4)} / ${perf.peakError.toFixed(4)}`,
        expected: '→ 0',
        unit: 'V² / V / V',
        notes: 'Interior-window error norm',
      },
      {
        parameter: 'Waveform Correlation (ρ)',
        measured: perf.correlation.toFixed(4),
        expected: '1.0000',
        unit: '—',
        notes: 'Normalized Pearson similarity',
      },
    ],
    [
      perf,
      transmittedPowerW,
      receivedPowerW,
      noisePowerW,
      measuredBandwidthHz,
      theoreticalBandwidthHz,
      channelSnrDb,
    ]
  );

  const combinedRows = [...defaultRows, ...tableRows];

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="border-b border-slate-100 pb-3">
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          <p className="text-xs text-slate-500">
            Quantitative amplitude, power, bandwidth, SNR, correlation, and sample-by-sample reconstruction error metrics.
          </p>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-8">
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">Peak Orig / Rec</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">
              {perf.origStats.peakAbs.toFixed(3)} / {perf.recStats.peakAbs.toFixed(3)} V
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">RMS Orig / Rec</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">
              {perf.origStats.rms.toFixed(3)} / {perf.recStats.rms.toFixed(3)} V
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">Avg Power (Orig)</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">
              {perf.origStats.avgPowerW.toFixed(4)} W
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">Channel SNR</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">
              {Number.isFinite(channelSnrDb) ? `${channelSnrDb.toFixed(2)} dB` : '∞ (Ideal)'}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">Output SNR</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">
              {perf.outputSnrDb.toFixed(2)} dB
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">MSE</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">
              {perf.mse.toExponential(2)}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">RMSE</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">
              {perf.rmse.toFixed(4)} V
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">Correlation (ρ)</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">
              {perf.correlation.toFixed(4)}
            </div>
          </div>
        </div>

        {extraMetrics.length > 0 && (
          <div className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 sm:grid-cols-3 lg:grid-cols-5">
            {extraMetrics.map((m) => (
              <div key={m.label} className="rounded border border-slate-200 bg-white p-2.5">
                <div className="text-[11px] font-medium text-slate-500">{m.label}</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  {m.value}
                </div>
                {m.sublabel && (
                  <div className="mt-0.5 text-[11px] text-slate-500">{m.sublabel}</div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={300}
            data={overlayData}
            layout={{
              title: { text: 'Original Reference vs. Recovered Signal' },
              xaxis: { title: { text: 'Time (s)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={300}
            data={errorData}
            layout={{
              title: {
                text: `Reconstruction Error Waveform e(t) = x_rec(t) − x_orig(t)  [RMSE = ${perf.rmse.toFixed(4)} V]`,
              },
              xaxis: { title: { text: 'Time (s)' } },
              yaxis: { title: { text: 'Error Voltage (V)' } },
            }}
          />
        </div>
      </div>

      <div className="overflow-hidden rounded-lg border border-slate-200 bg-white">
        <div className="border-b border-slate-200 bg-slate-50 px-4 py-2.5">
          <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
            Numerical Measurement Table
          </h4>
        </div>
        <div className="overflow-x-auto">
          <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
            <thead className="bg-slate-50/70 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-2.5">Parameter</th>
                <th className="px-4 py-2.5">Measured</th>
                <th className="px-4 py-2.5">Expected / Target</th>
                <th className="px-4 py-2.5">Unit</th>
                <th className="px-4 py-2.5">Engineering Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 bg-white">
              {combinedRows.map((row, idx) => (
                <tr key={`${row.parameter}-${idx}`} className="hover:bg-slate-50/60">
                  <td className="px-4 py-2 font-medium text-slate-800">{row.parameter}</td>
                  <td className="px-4 py-2 font-mono font-semibold text-slate-900 tabular-nums">
                    {row.measured}
                  </td>
                  <td className="px-4 py-2 font-mono text-slate-600 tabular-nums">
                    {row.expected}
                  </td>
                  <td className="px-4 py-2 font-mono text-slate-500">{row.unit}</td>
                  <td className="px-4 py-2 text-slate-600">{row.notes}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
