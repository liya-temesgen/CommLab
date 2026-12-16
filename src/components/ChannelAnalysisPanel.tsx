import { useMemo } from 'react';
import type { Data } from 'plotly.js';
import { PlotlyChart } from './PlotlyChart';
import type { SpectrumResult } from '../dsp/types';
import type { ChannelMode } from '../dsp/channel';
import { SIGNAL_COLORS } from '../dsp/signalColors';

export interface ChannelAnalysisPanelProps {
  title?: string;
  channelMode: ChannelMode;
  t: ArrayLike<number>;
  transmitted: ArrayLike<number>;
  received: ArrayLike<number>;
  noise: ArrayLike<number>;
  channelFreqsHz: ArrayLike<number>;
  channelResponseMag: ArrayLike<number>;
  spectrumTx: SpectrumResult;
  spectrumRx: SpectrumResult;
  maxSpectrumFreqHz?: number;
  minSpectrumFreqHz?: number;
  txPowerW: number;
  rxPowerW: number;
  noisePowerW: number;
  measuredSnrDb: number;
  effectiveBandwidthHz: number;
  effectiveGain: number;
  phaseDistortionDeg: number;
  freqOffsetHz?: number;
  hasFreqSelective?: boolean;
  // Optional multi-noise & SNR telemetry
  thermalNoise?: ArrayLike<number>;
  awgnNoise?: ArrayLike<number>;
  impulseNoise?: ArrayLike<number>;
  narrowbandNoise?: ArrayLike<number>;
  inputSnrDb?: number;
  outputSnrDb?: number;
  thermalTheoreticalPowerW?: number;
  thermalNoisePowerDbm?: number;
  thermalNoisePowerW?: number;
  thermalNoiseEnabled?: boolean;
  awgnPowerW?: number;
  impulsePowerW?: number;
  interferencePowerW?: number;
}

function decimateIndices(length: number, maxPoints = 1800): number[] {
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

function fmtPower(w: number): string {
  if (!Number.isFinite(w)) return '0.000 W';
  if (Math.abs(w) < 1e-6 && w > 0) return `${w.toExponential(2)} W`;
  if (Math.abs(w) < 1e-3 && w > 0) return `${(w * 1000).toFixed(3)} mW`;
  return `${w.toFixed(4)} W`;
}

export function ChannelAnalysisPanel({
  title = 'Communication Channel — Time, Multi-Source Noise & Transfer Response',
  channelMode,
  t,
  transmitted,
  received,
  noise,
  channelFreqsHz,
  channelResponseMag,
  spectrumTx,
  spectrumRx,
  maxSpectrumFreqHz,
  minSpectrumFreqHz = 0,
  txPowerW,
  rxPowerW,
  noisePowerW,
  measuredSnrDb,
  effectiveBandwidthHz,
  effectiveGain,
  phaseDistortionDeg,
  freqOffsetHz = 0,
  hasFreqSelective = false,
  thermalNoise,
  awgnNoise,
  impulseNoise,
  narrowbandNoise,
  inputSnrDb,
  outputSnrDb,
  thermalTheoreticalPowerW,
  thermalNoisePowerDbm,
  thermalNoisePowerW = 0,
  thermalNoiseEnabled,
  awgnPowerW = 0,
  impulsePowerW = 0,
  interferencePowerW = 0,
}: ChannelAnalysisPanelProps) {
  const {
    tPlot,
    txPlot,
    rxPlot,
    noisePlot,
    thermPlot,
    awgnPlot,
    impPlot,
    nbPlot,
  } = useMemo(() => {
    const N = Math.min(t.length, transmitted.length, received.length, noise.length);
    const idxs = decimateIndices(N, 1600);
    return {
      tPlot: idxs.map((i) => t[i]),
      txPlot: idxs.map((i) => transmitted[i]),
      rxPlot: idxs.map((i) => received[i]),
      noisePlot: idxs.map((i) => noise[i]),
      thermPlot: thermalNoise && thermalNoise.length >= N ? idxs.map((i) => thermalNoise[i]) : null,
      awgnPlot: awgnNoise && awgnNoise.length >= N ? idxs.map((i) => awgnNoise[i]) : null,
      impPlot: impulseNoise && impulseNoise.length >= N ? idxs.map((i) => impulseNoise[i]) : null,
      nbPlot:
        narrowbandNoise && narrowbandNoise.length >= N
          ? idxs.map((i) => narrowbandNoise[i])
          : null,
    };
  }, [t, transmitted, received, noise, thermalNoise, awgnNoise, impulseNoise, narrowbandNoise]);

  const { respF, respMag, specF, specTxAmp, specRxAmp } = useMemo(() => {
    const fMax = maxSpectrumFreqHz ?? spectrumTx.fs * 0.5;
    const fMin = Math.max(0, minSpectrumFreqHz);

    const rF: number[] = [];
    const rM: number[] = [];
    const rLen = Math.min(channelFreqsHz.length, channelResponseMag.length);
    for (let i = 0; i < rLen; i++) {
      const f = channelFreqsHz[i];
      if (f >= fMin && f <= fMax) {
        rF.push(f);
        rM.push(channelResponseMag[i]);
      }
    }

    const sF: number[] = [];
    const sTx: number[] = [];
    const sRx: number[] = [];
    const sLen = Math.min(spectrumTx.freqsSingle.length, spectrumRx.freqsSingle.length);
    const stride = sLen > 1600 ? Math.ceil(sLen / 1600) : 1;
    for (let i = 0; i < sLen; i += stride) {
      const f = spectrumTx.freqsSingle[i];
      if (f >= fMin && f <= fMax) {
        sF.push(f);
        sTx.push(spectrumTx.ampSingle[i]);
        sRx.push(spectrumRx.ampSingle[i]);
      }
    }

    return { respF: rF, respMag: rM, specF: sF, specTxAmp: sTx, specRxAmp: sRx };
  }, [channelFreqsHz, channelResponseMag, spectrumTx, spectrumRx, maxSpectrumFreqHz, minSpectrumFreqHz]);

  const txRxData: Data[] = [
    {
      x: tPlot,
      y: txPlot,
      type: 'scatter',
      mode: 'lines',
      name: 'Transmitted s(t) [Before Channel]',
      line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.0 },
    },
    {
      x: tPlot,
      y: rxPlot,
      type: 'scatter',
      mode: 'lines',
      name: 'Channel Output r(t) [After Channel]',
      line: { color: SIGNAL_COLORS.channelOutput, width: 1.6, dash: 'dash' },
    },
  ];

  const noiseData: Data[] = [
    {
      x: tPlot,
      y: noisePlot,
      type: 'scatter',
      mode: 'lines',
      name: 'Total Channel Noise n(t)',
      line: { color: SIGNAL_COLORS.noise, width: 1.4 },
    },
  ];

  if (thermPlot && thermalNoisePowerW > 0) {
    noiseData.push({
      x: tPlot,
      y: thermPlot,
      type: 'scatter',
      mode: 'lines',
      name: 'Thermal (kTB)',
      line: { color: '#ea580c', width: 1.1, dash: 'dot' },
    });
  }
  if (awgnPlot && awgnPowerW > 0 && (thermalNoisePowerW > 0 || impulsePowerW > 0 || interferencePowerW > 0)) {
    noiseData.push({
      x: tPlot,
      y: awgnPlot,
      type: 'scatter',
      mode: 'lines',
      name: 'AWGN',
      line: { color: '#64748b', width: 1.0, dash: 'dot' },
    });
  }
  if (impPlot && impulsePowerW > 0) {
    noiseData.push({
      x: tPlot,
      y: impPlot,
      type: 'scatter',
      mode: 'lines',
      name: 'Impulse Bursts',
      line: { color: '#b91c1c', width: 1.4 },
    });
  }
  if (nbPlot && interferencePowerW > 0) {
    noiseData.push({
      x: tPlot,
      y: nbPlot,
      type: 'scatter',
      mode: 'lines',
      name: 'Narrowband Interference',
      line: { color: '#7c3aed', width: 1.2 },
    });
  }

  const respData: Data[] = [
    {
      x: respF,
      y: respMag,
      type: 'scatter',
      mode: 'lines',
      name: '|H_ch(f)| Linear Gain',
      line: { color: SIGNAL_COLORS.filterResponse, width: 2 },
      fill: 'tozeroy',
      fillcolor: 'rgba(71, 85, 105, 0.08)',
    },
  ];

  const specOverlayData: Data[] = [
    {
      x: specF,
      y: specTxAmp,
      type: 'scatter',
      mode: 'lines',
      name: '|S_tx(f)| Before Channel',
      line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.8 },
    },
    {
      x: specF,
      y: specRxAmp,
      type: 'scatter',
      mode: 'lines',
      name: '|R_rx(f)| After Channel',
      line: { color: SIGNAL_COLORS.channelOutput, width: 1.6, dash: 'dash' },
    },
  ];

  const noiseRms = Math.sqrt(Math.max(0, noisePowerW));
  const hasBreakdown =
    thermalTheoreticalPowerW !== undefined ||
    thermalNoisePowerW > 0 ||
    awgnPowerW > 0 ||
    impulsePowerW > 0 ||
    interferencePowerW > 0;

  return (
    <div className="space-y-4">
      <div className="stage-panel-channel rounded-lg border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/60 dark:border-amber-400/20 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Physical propagation model: attenuation/gain, passband filtering, phase shift,
              frequency-selective fading, and multi-source additive noise (Thermal kTB, AWGN, Impulse, Narrowband).
            </p>
          </div>
          <span className="stage-badge-channel rounded-full px-2.5 py-1 font-mono text-xs font-semibold">
            {channelMode === 'ideal' ? 'IDEAL CHANNEL' : 'IMPAIRED CHANNEL'}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-[#162033]/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Signal Power (TX / RX)</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {fmtPower(txPowerW)} → {fmtPower(rxPowerW)}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-[#162033]/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Total Noise Power (P_n)</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {fmtPower(noisePowerW)}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-[#162033]/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {inputSnrDb !== undefined ? 'Channel Input SNR' : 'Channel Reference'}
            </div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {inputSnrDb !== undefined
                ? Number.isFinite(inputSnrDb)
                  ? `${inputSnrDb.toFixed(2)} dB`
                  : 'Noise-Free (∞)'
                : `${effectiveGain.toFixed(2)}×`}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-[#162033]/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
              {outputSnrDb !== undefined ? 'Channel Output SNR' : 'Measured Channel SNR'}
            </div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {Number.isFinite(outputSnrDb ?? measuredSnrDb)
                ? `${(outputSnrDb ?? measuredSnrDb).toFixed(2)} dB`
                : 'Noise-Free (∞)'}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-[#162033]/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Channel Bandwidth</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {Number.isFinite(effectiveBandwidthHz) ? `${effectiveBandwidthHz.toFixed(1)} Hz` : 'Unlimited'}
            </div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-[#162033]/70 p-2.5">
            <div className="text-[11px] font-medium text-slate-500 dark:text-slate-400">Gain / Phase / Drift</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {effectiveGain.toFixed(2)}× · {phaseDistortionDeg.toFixed(0)}° · {freqOffsetHz.toFixed(0)} Hz
            </div>
          </div>
        </div>

        {hasBreakdown && (() => {
          const isThermalActive = thermalNoiseEnabled ?? thermalNoisePowerW > 0;
          return (
          <div className="mt-3 grid grid-cols-2 gap-2.5 border-t border-slate-100 dark:border-slate-700/50 pt-3 sm:grid-cols-4">
            <div
              className={`rounded border p-2 ${
                isThermalActive
                  ? 'border-orange-100 dark:border-orange-400/25 bg-orange-50/60 dark:bg-orange-500/12'
                  : 'border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-[#162033]/70'
              }`}
            >
              <div
                className={`text-[10px] font-semibold uppercase tracking-wide ${
                  isThermalActive
                    ? 'text-orange-800 dark:text-orange-300'
                    : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                {isThermalActive ? 'Thermal (N = kTB)' : 'Thermal kTB (Inactive)'}
              </div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {isThermalActive ? fmtPower(thermalNoisePowerW) : '0.000 W (Off)'}
              </div>
              {thermalNoisePowerDbm !== undefined && (
                <div className="font-mono text-[10px] text-slate-600 dark:text-slate-400 tabular-nums">
                  {isThermalActive
                    ? `${thermalNoisePowerDbm.toFixed(1)} dBm · Theory ${thermalTheoreticalPowerW !== undefined ? thermalTheoreticalPowerW.toExponential(2) : fmtPower(thermalNoisePowerW)} W`
                    : `Ref kTB: ${thermalTheoreticalPowerW !== undefined ? `${thermalTheoreticalPowerW.toExponential(2)} W` : '—'} (${thermalNoisePowerDbm.toFixed(1)} dBm)`}
                </div>
              )}
            </div>
            <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/60 dark:bg-[#162033]/70 p-2">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-600 dark:text-slate-400">
                AWGN Power
              </div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {fmtPower(awgnPowerW)}
              </div>
            </div>
            <div className="rounded border border-rose-100 dark:border-rose-400/25 bg-rose-50/60 dark:bg-rose-500/12 p-2">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-rose-800 dark:text-rose-300">
                Impulse Noise Power
              </div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {fmtPower(impulsePowerW)}
              </div>
            </div>
            <div className="rounded border border-purple-100 dark:border-purple-400/25 bg-purple-50/60 dark:bg-purple-500/12 p-2">
              <div className="text-[10px] font-semibold uppercase tracking-wide text-purple-800 dark:text-purple-300">
                Narrowband Interference
              </div>
              <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
                {fmtPower(interferencePowerW)}
              </div>
            </div>
          </div>
          );
        })()}
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="stage-panel-display rounded-lg border p-3">
          <PlotlyChart
            height={300}
            data={txRxData}
            layout={{
              title: { text: 'Before vs. After Channel: Transmitted s(t) vs. Received r(t)' },
              xaxis: { title: { text: 'Time (s)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>
        <div className="stage-panel-display rounded-lg border p-3">
          <PlotlyChart
            height={300}
            data={noiseData}
            layout={{
              title: {
                text: `Channel Noise & Interference n(t)  [Total σ = ${noiseRms.toFixed(4)} V]`,
              },
              xaxis: { title: { text: 'Time (s)' } },
              yaxis: { title: { text: 'Noise Voltage (V)' } },
            }}
          />
        </div>
        <div className="stage-panel-display rounded-lg border p-3">
          <PlotlyChart
            height={300}
            data={respData}
            layout={{
              title: {
                text: `Channel Frequency Response |H_ch(f)|${hasFreqSelective ? ' (Freq-Selective Active)' : ''}`,
              },
              xaxis: { title: { text: 'Frequency (Hz)' } },
              yaxis: { title: { text: 'Magnitude Gain |H_ch(f)|' }, rangemode: 'tozero' },
            }}
          />
        </div>
        <div className="stage-panel-display rounded-lg border p-3">
          <PlotlyChart
            height={300}
            data={specOverlayData}
            layout={{
              title: { text: 'Before vs. After Channel Frequency Spectrum' },
              xaxis: { title: { text: 'Frequency (Hz)' } },
              yaxis: { title: { text: 'Amplitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>
      </div>
    </div>
  );
}
