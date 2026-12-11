import { useMemo } from 'react';
import type { Data } from 'plotly.js';
import { PlotlyChart } from './PlotlyChart';
import type { SpectrumResult } from '../dsp/types';
import type { ChannelMode } from '../dsp/channel';
import { SIGNAL_COLORS, SIGNAL_FILLS } from '../dsp/signalColors';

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
  if (Math.abs(w) < 1e-3 && w > 0) return `${(w * 1000).toFixed(3)} mW`;
  return `${w.toFixed(4)} W`;
}

export function ChannelAnalysisPanel({
  title = '06. Communication Channel — Time, Noise & Transfer Response',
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
}: ChannelAnalysisPanelProps) {
  const { tPlot, txPlot, rxPlot, noisePlot } = useMemo(() => {
    const N = Math.min(t.length, transmitted.length, received.length, noise.length);
    const idxs = decimateIndices(N, 1600);
    return {
      tPlot: idxs.map((i) => t[i]),
      txPlot: idxs.map((i) => transmitted[i]),
      rxPlot: idxs.map((i) => received[i]),
      noisePlot: idxs.map((i) => noise[i]),
    };
  }, [t, transmitted, received, noise]);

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
      name: 'Transmitted s(t)',
      line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.0 },
    },
    {
      x: tPlot,
      y: rxPlot,
      type: 'scatter',
      mode: 'lines',
      name: 'Channel Output r(t)',
      line: { color: SIGNAL_COLORS.channelOutput, width: 1.7, dash: 'dash' },
    },
  ];

  const noiseData: Data[] = [
    {
      x: tPlot,
      y: noisePlot,
      type: 'scatter',
      mode: 'lines',
      name: 'AWGN n(t)',
      line: { color: SIGNAL_COLORS.noise, width: 1.2 },
    },
  ];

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

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
            <p className="text-xs text-slate-500">
              Physical propagation model: gain scaling, passband filtering, phase shift, frequency-selective fading, and calibrated AWGN.
            </p>
          </div>
          <span className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-xs font-medium text-slate-700">
            {channelMode === 'ideal' ? 'IDEAL CHANNEL' : 'IMPAIRED CHANNEL'}
          </span>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <div className="rounded border border-slate-200 bg-slate-50/60 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">TX Signal Power</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
              {fmtPower(txPowerW)}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/60 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">RX Power (Signal+Noise)</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
              {fmtPower(rxPowerW)}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/60 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">Noise Power (P_n)</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
              {fmtPower(noisePowerW)}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/60 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">Measured Channel SNR</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
              {Number.isFinite(measuredSnrDb) ? `${measuredSnrDb.toFixed(2)} dB` : 'Noise-Free (∞)'}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/60 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">Channel Bandwidth</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-slate-900 tabular-nums">
              {Number.isFinite(effectiveBandwidthHz) ? `${effectiveBandwidthHz.toFixed(1)} Hz` : 'Unlimited'}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/60 p-2.5">
            <div className="text-[11px] font-medium text-slate-500">Gain / Phase / Drift</div>
            <div className="mt-0.5 font-mono text-xs font-semibold text-slate-900 tabular-nums">
              {effectiveGain.toFixed(2)}× · {phaseDistortionDeg.toFixed(0)}° · {freqOffsetHz.toFixed(0)} Hz
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={300}
            data={txRxData}
            layout={{
              title: { text: 'Transmitted Signal s(t) vs. Received Signal r(t)' },
              xaxis: { title: { text: 'Time (s)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={300}
            data={noiseData}
            layout={{
              title: {
                text: `Channel Noise Waveform n(t)  [σ = ${noiseRms.toFixed(4)} V]`,
              },
              xaxis: { title: { text: 'Time (s)' } },
              yaxis: { title: { text: 'Noise Voltage (V)' } },
            }}
          />
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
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
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={300}
            data={specOverlayData}
            layout={{
              title: { text: 'Transmitted Spectrum vs. Channel-Impaired Spectrum' },
              xaxis: { title: { text: 'Frequency (Hz)' } },
              yaxis: { title: { text: 'Amplitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>
      </div>
    </div>
  );
}
