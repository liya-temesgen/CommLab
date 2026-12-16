import { useMemo, useState } from 'react';
import { Activity, AlertTriangle, CheckCircle2, Info, Layers, Radio } from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { ChannelAnalysisPanel } from './ChannelAnalysisPanel';
import { ExpandableDspBlock } from './ExpandableDspBlock';
import {
  FullAudioPlayersCard,
  SynchronizedVideoComparisonPlayer,
} from './MultimediaSuperhetPanel';
import { PlotlyChart } from './PlotlyChart';
import {
  compareAmSamplingReconstructions,
  runAmEnvelopeVsSuperhetComparison,
  type AmChannelStageResult,
  type AmEndToEndConfig,
  type AmEnvelopeReceiverStageResult,
  type AmSamplingStageResult,
  type AmTransmitterStageResult,
} from '../dsp/amEndToEnd';
import { computeFFT } from '../dsp/fft';
import type {
  AudioChannelChoice,
  ExtractedVideoFrameData,
  MultiChannelAudioData,
  VideoComponentChoice,
  VideoExtractionMode,
} from '../dsp/mediaInputs';
import { SIGNAL_COLORS, SIGNAL_FILLS } from '../dsp/signalColors';
import type {
  FullAudioSuperhetResult,
  FullVideoSuperhetResult,
} from '../dsp/superhetMedia';

function fmtW(w: number): string {
  if (!Number.isFinite(w) || w <= 0) return '0.000 W';
  if (w >= 1) return `${w.toFixed(4)} W`;
  if (w >= 1e-3) return `${(w * 1e3).toFixed(3)} mW`;
  return `${(w * 1e6).toFixed(2)} µW`;
}

function decimateTwoArrays(
  t: Float64Array,
  y1: Float64Array,
  y2?: Float64Array,
  y3?: Float64Array,
  maxPts = 1300
) {
  const N = Math.min(t.length, y1.length);
  const idxs: number[] = [];
  if (N <= maxPts) {
    for (let i = 0; i < N; i++) idxs.push(i);
  } else {
    const step = (N - 1) / (maxPts - 1);
    for (let i = 0; i < maxPts; i++) idxs.push(Math.round(i * step));
  }
  return {
    tMs: idxs.map((i) => t[i] * 1000),
    tSec: idxs.map((i) => t[i]),
    a1: idxs.map((i) => y1[i]),
    a2: y2 ? idxs.map((i) => y2[i]) : [],
    a3: y3 ? idxs.map((i) => y3[i]) : [],
  };
}

function sliceSpectrumRange(
  freqs: ArrayLike<number>,
  vals: ArrayLike<number>,
  fMaxHz: number,
  maxPts = 1100
) {
  const f: number[] = [];
  const y: number[] = [];
  const N = Math.min(freqs.length, vals.length);
  const stride = N > maxPts ? Math.ceil(N / maxPts) : 1;
  for (let i = 0; i < N; i += stride) {
    if (freqs[i] <= fMaxHz) {
      f.push(freqs[i]);
      y.push(vals[i]);
    }
  }
  return { f, y };
}

// =========================================================================
// STAGE 1 PANEL: AM TRANSMITTER (Square-Law | Switching) — ZERO CHANNEL
// =========================================================================

export function AmTransmitterStagePanel({
  config,
  stage1,
  inputSource,
  audioChannel,
  extractionMode,
  videoComponent,
  roiX,
  roiY,
}: {
  config: AmEndToEndConfig;
  stage1: AmTransmitterStageResult;
  inputSource: 'math' | 'audio' | 'video';
  audioChannel: AudioChannelChoice;
  extractionMode: VideoExtractionMode;
  videoComponent: VideoComponentChoice;
  roiX: number;
  roiY: number;
}) {
  const [showCarrier, setShowCarrier] = useState(false);
  const [showEnvelope, setShowEnvelope] = useState(true);
  const [zoomRf, setZoomRf] = useState(true);
  const [specScale, setSpecScale] = useState<'linear' | 'db'>('linear');
  const [overmodPreset, setOvermodPreset] = useState<'live' | '0.5' | '1.0' | '1.5'>('live');

  // Measured vs. Single-Tone Theoretical AM Power Decomposition (Parseval FFT band integration)
  const txPowerSummary = useMemo(() => {
    const sig = stage1.transmitted;
    const N = sig.length;
    const fs = stage1.fsInternal;
    const fc = config.tx.carrierFrequencyHz;
    const bwHalf = Math.max(20, Math.min(fc * 0.45, Math.max(stage1.messageBandwidthHz * 1.4, (stage1.rfBpfHighHz - stage1.rfBpfLowHz) * 0.6)));
    const { re, im, fftSize } = computeFFT(sig, 'rectangular', Math.max(4096, N));
    const binHz = fs / fftSize;
    const normFactor = 1 / (N * fftSize);
    const carrierGuardHz = Math.max(binHz * 2.5, Math.min(12, stage1.messageBandwidthHz * 0.25));

    let carrierW = 0;
    let lsbW = 0;
    let usbW = 0;
    for (let k = 1; k < fftSize / 2; k++) {
      const f = k * binHz;
      if (f < fc - bwHalf || f > fc + bwHalf) continue;
      const pBin = 2 * (re[k] * re[k] + im[k] * im[k]) * normFactor;
      if (Math.abs(f - fc) <= carrierGuardHz) {
        carrierW += pBin;
      } else if (f < fc) {
        lsbW += pBin;
      } else {
        usbW += pBin;
      }
    }
    const sidebandW = lsbW + usbW;
    const totalAmW = stage1.stats.transmitted.meanPowerW;
    const effPct = totalAmW > 1e-15 ? (sidebandW / totalAmW) * 100 : 0;

    const ac = stage1.effectiveCarrierAmpV;
    const mu = stage1.effectiveModIndex;
    const theoPc = 0.5 * ac * ac;
    const theoLsb = 0.125 * mu * mu * ac * ac;
    const theoUsb = theoLsb;
    const theoPsb = theoLsb + theoUsb;
    const theoPam = theoPc + theoPsb;
    const theoEffPct = theoPam > 1e-15 ? (theoPsb / theoPam) * 100 : 0;
    const errorPct = theoPam > 1e-12 ? ((totalAmW - theoPam) / theoPam) * 100 : 0;
    const isSingleTone = inputSource === 'math' && config.tx.messageWaveform === 'sinusoid';

    return {
      carrierW,
      lsbW,
      usbW,
      sidebandW,
      totalAmW,
      effPct,
      ac,
      mu,
      theoPc,
      theoLsb,
      theoUsb,
      theoPsb,
      theoPam,
      theoEffPct,
      errorPct,
      isSingleTone,
    };
  }, [stage1, config.tx.carrierFrequencyHz, config.tx.messageWaveform, inputSource]);

  const overmodDiag = useMemo(() => {
    const muDiag = overmodPreset === 'live' ? stage1.effectiveModIndex : Number(overmodPreset);
    const ac = stage1.effectiveCarrierAmpV;
    const N = Math.min(stage1.tInternal.length, stage1.messageNorm.length);
    let revCount = 0;
    for (let i = 0; i < N; i++) {
      if (muDiag * stage1.messageNorm[i] < -1) revCount++;
    }
    const revPct = N > 0 ? (revCount / N) * 100 : 0;

    const maxVisPts =
      inputSource !== 'math' && zoomRf && config.tx.carrierFrequencyHz > 1500
        ? Math.min(N, Math.round(stage1.fsInternal * 0.004))
        : N;
    const stride = maxVisPts > 900 ? Math.ceil(maxVisPts / 900) : 1;
    const tMs: number[] = [];
    const signedEnv: number[] = [];
    const rectEnv: number[] = [];
    const diagAm: number[] = [];
    const revMaskY: (number | null)[] = [];

    for (let i = 0; i < maxVisPts; i += stride) {
      const env = ac * (1 + muDiag * stage1.messageNorm[i]);
      const tVal = stage1.tInternal[i];
      tMs.push(tVal * 1000);
      signedEnv.push(env);
      rectEnv.push(Math.abs(env));
      diagAm.push(env * Math.cos(2 * Math.PI * config.tx.carrierFrequencyHz * tVal));
      revMaskY.push(env < 0 ? Math.abs(env) : null);
    }
    return {
      muDiag,
      revPct,
      isOvermodulated: revCount > 0 || muDiag > 1.001,
      tMs,
      signedEnv,
      rectEnv,
      diagAm,
      revMaskY,
    };
  }, [overmodPreset, stage1, inputSource, zoomRf, config.tx.carrierFrequencyHz]);

  const maxPts =
    inputSource !== 'math' && zoomRf && config.tx.carrierFrequencyHz > 1500
      ? Math.min(stage1.tInternal.length, Math.round(stage1.fsInternal * 0.004))
      : stage1.tInternal.length;

  const waveView = useMemo(() => {
    const subT = stage1.tInternal.subarray(0, maxPts);
    const subM = stage1.message.subarray(0, maxPts);
    const subTx = stage1.transmitted.subarray(0, maxPts);
    const subC = stage1.carrier.subarray(0, maxPts);
    return decimateTwoArrays(subT, subTx, subM, subC, 1200);
  }, [stage1.tInternal, stage1.message, stage1.transmitted, stage1.carrier, maxPts]);

  const modInternalView = useMemo(() => {
    const subT = stage1.tInternal.subarray(0, maxPts);
    const subIn = stage1.modulatorInput.subarray(0, maxPts);
    const subPre = stage1.preFilterOutput.subarray(0, maxPts);
    const subSw = stage1.switchingWave.subarray(0, maxPts);
    return decimateTwoArrays(subT, subIn, subPre, subSw, 1200);
  }, [
    stage1.tInternal,
    stage1.modulatorInput,
    stage1.preFilterOutput,
    stage1.switchingWave,
    maxPts,
  ]);

  const rawView = useMemo(() => {
    const subT = stage1.tInternal.subarray(0, maxPts);
    const subRaw = stage1.rawMessage.subarray(0, maxPts);
    return decimateTwoArrays(subT, subRaw, undefined, undefined, 1200);
  }, [stage1.tInternal, stage1.rawMessage, maxPts]);

  const txTraces = useMemo<Data[]>(() => {
    const traces: Data[] = [
      {
        x: waveView.tMs,
        y: waveView.a1,
        type: 'scatter',
        mode: 'lines',
        name: 'Final Transmitted AM s_tx(t) [Post-BPF]',
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.7 },
      },
      {
        x: waveView.tMs,
        y: waveView.a2,
        type: 'scatter',
        mode: 'lines',
        name: 'Message m(t)',
        line: { color: SIGNAL_COLORS.originalMessage, width: 1.9 },
      },
    ];

    if (showCarrier) {
      traces.push({
        x: waveView.tMs,
        y: waveView.a3,
        type: 'scatter',
        mode: 'lines',
        name: 'Carrier c(t)',
        line: { color: '#94a3b8', width: 1, dash: 'dot' },
      });
    }

    if (showEnvelope) {
      const N = Math.min(maxPts, stage1.tInternal.length);
      const idxs: number[] = [];
      const stride = N > 1200 ? Math.ceil(N / 1200) : 1;
      for (let i = 0; i < N; i += stride) idxs.push(i);
      const envT = idxs.map((i) => stage1.tInternal[i] * 1000);
      const envUp = idxs.map((i) =>
        Math.abs(
          stage1.effectiveCarrierAmpV *
            (1 + stage1.effectiveModIndex * stage1.messageNorm[i])
        )
      );
      const envDn = envUp.map((v) => -v);
      traces.push(
        {
          x: envT,
          y: envUp,
          type: 'scatter',
          mode: 'lines',
          name: 'Theoretical Envelope',
          line: { color: '#dc2626', width: 1.8, dash: 'dash' },
        },
        {
          x: envT,
          y: envDn,
          type: 'scatter',
          mode: 'lines',
          name: 'Lower Envelope',
          showlegend: false,
          line: { color: '#dc2626', width: 1.5, dash: 'dash' },
        }
      );
    }

    return traces;
  }, [waveView, showCarrier, showEnvelope, stage1, maxPts]);

  const specMaxHz = Math.min(
    stage1.fsInternal * 0.49,
    Math.max(config.tx.carrierFrequencyHz * 3.4, 1400)
  );

  const txSpectrumData = useMemo<Data[]>(() => {
    const preVals =
      specScale === 'linear'
        ? stage1.spectra.preFilterOutput.ampSingle
        : stage1.spectra.preFilterOutput.dbSingle;
    const txVals =
      specScale === 'linear'
        ? stage1.spectra.transmitted.ampSingle
        : stage1.spectra.transmitted.dbSingle;
    const msgVals =
      specScale === 'linear'
        ? stage1.spectra.message.ampSingle
        : stage1.spectra.message.dbSingle;

    const sPre = sliceSpectrumRange(
      stage1.spectra.preFilterOutput.freqsSingle,
      preVals,
      specMaxHz
    );
    const sTx = sliceSpectrumRange(
      stage1.spectra.transmitted.freqsSingle,
      txVals,
      specMaxHz
    );
    const sMsg = sliceSpectrumRange(
      stage1.spectra.message.freqsSingle,
      msgVals,
      specMaxHz
    );

    return [
      {
        x: sPre.f,
        y: sPre.y,
        type: 'scatter',
        mode: 'lines',
        name:
          stage1.method === 'square-law'
            ? 'Pre-BPF Nonlinear Out (Baseband + fc + 2fc)'
            : 'Pre-BPF Switched Out (Harmonics fc, 2fc, 3fc…)',
        line: { color: '#94a3b8', width: 1.3, dash: 'dot' },
      },
      {
        x: sTx.f,
        y: sTx.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Post-BPF Transmitted AM |S_tx(f)|',
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.1 },
        fill: specScale === 'linear' ? 'tozeroy' : undefined,
        fillcolor: SIGNAL_FILLS.transmittedSignal,
      },
      {
        x: sMsg.f,
        y: sMsg.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Baseband Message |M(f)|',
        line: { color: SIGNAL_COLORS.originalMessage, width: 1.6 },
      },
    ];
  }, [stage1.spectra, stage1.method, specScale, specMaxHz]);

  const txSpectrumLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `Stage 1 RF Spectrum — Pre-BPF Nonlinear/Switching Products vs. Post-BPF AM (fc=${config.tx.carrierFrequencyHz} Hz)`,
      },
      xaxis: { title: { text: 'Frequency f (Hz)' }, range: [0, specMaxHz] },
      yaxis: {
        title: { text: specScale === 'linear' ? 'Amplitude (V)' : 'Magnitude (dBV)' },
        range: specScale === 'db' ? [-90, 22] : undefined,
      },
      shapes: [
        {
          type: 'rect',
          x0: stage1.rfBpfLowHz,
          x1: stage1.rfBpfHighHz,
          y0: 0,
          y1: 1,
          yref: 'paper',
          fillcolor: 'rgba(16, 185, 129, 0.08)',
          line: { width: 1, color: '#059669', dash: 'dot' },
        },
      ],
    }),
    [config.tx.carrierFrequencyHz, specMaxHz, specScale, stage1.rfBpfLowHz, stage1.rfBpfHighHz]
  );

  return (
    <div className="space-y-4">
      <div className="stage-panel-tx rounded-xl border p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-sky-600 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Stage 1 — AM Transmitter ({stage1.method === 'square-law' ? 'Square-Law Modulator' : 'Switching Modulator'})
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-400">
              {stage1.equationSummary}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px] tabular-nums">
            <span className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2 py-0.5 text-slate-700 dark:text-slate-300">
              CT Grid fs_int = {stage1.fsInternal.toLocaleString()} Hz
            </span>
            <span className="rounded border border-blue-200 dark:border-sky-400/30 bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-semibold text-blue-800 dark:text-sky-300">
              RF BPF: [{stage1.rfBpfLowHz.toFixed(0)}, {stage1.rfBpfHighHz.toFixed(0)}] Hz
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 font-mono text-[11px] tabular-nums">
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Message Power P_m</div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {stage1.stats.message.meanPowerW.toFixed(4)} W
            </div>
          </div>
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Pre-BPF Peak / Power</div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {stage1.stats.preFilter.peakV.toFixed(2)} V · {stage1.stats.preFilter.meanPowerW.toFixed(3)} W
            </div>
          </div>
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Final TX Power P_tx</div>
            <div className="font-semibold text-blue-700 dark:text-sky-300">
              {stage1.stats.transmitted.meanPowerW.toFixed(4)} W
            </div>
          </div>
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Effective Ac_tx / μ_eff</div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {stage1.effectiveCarrierAmpV.toFixed(2)} V · μ={stage1.effectiveModIndex.toFixed(3)}
            </div>
          </div>
        </div>
      </div>

      {inputSource !== 'math' && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={220}
            data={[
              {
                x: rawView.tMs,
                y: rawView.a1,
                type: 'scatter',
                mode: 'lines',
                name:
                  inputSource === 'audio'
                    ? `Raw Audio (${audioChannel})`
                    : extractionMode === 'temporal-roi'
                      ? `Video ROI (${roiX},${roiY})`
                      : `Video Scanline (${videoComponent})`,
                line: { color: '#64748b', width: 1.4 },
              },
              {
                x: waveView.tMs,
                y: waveView.a2,
                type: 'scatter',
                mode: 'lines',
                name: 'Conditioned Message m(t)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
              },
            ]}
            layout={{
              title: { text: 'Baseband Source Signal m(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-4 py-2 text-xs text-slate-700 dark:text-slate-300 shadow-[var(--card-shadow)]">
        <span className="font-semibold text-slate-900 dark:text-slate-100">Waveform Overlays</span>
        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showEnvelope}
              onChange={(e) => setShowEnvelope(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
            />
            <span>AM Envelope</span>
          </label>
          <label className="flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={showCarrier}
              onChange={(e) => setShowCarrier(e.target.checked)}
              className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
            />
            <span>Carrier c(t)</span>
          </label>
          {inputSource !== 'math' && config.tx.carrierFrequencyHz > 1500 && (
            <label className="flex items-center gap-1.5 cursor-pointer">
              <input
                type="checkbox"
                checked={zoomRf}
                onChange={(e) => setZoomRf(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
              />
              <span>Zoom 4 ms RF Window</span>
            </label>
          )}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={310}
            data={txTraces}
            layout={{
              title: { text: 'Final Transmitted AM Waveform s_tx(t) vs. Message m(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={310}
            data={
              stage1.method === 'square-law'
                ? [
                    {
                      x: modInternalView.tMs,
                      y: modInternalView.a1,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Modulator Sum v_in = c(t) + m(t)',
                      line: { color: '#64748b', width: 1.4, dash: 'dot' },
                    },
                    {
                      x: modInternalView.tMs,
                      y: modInternalView.a2,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Square-Law Output a1·v_in + a2·v_in² (Pre-BPF)',
                      line: { color: '#7c3aed', width: 1.7 },
                    },
                  ]
                : [
                    {
                      x: modInternalView.tMs,
                      y: modInternalView.a3,
                      type: 'scatter',
                      mode: 'lines',
                      name: `Switching Wave s_sw(t) (D=${(config.tx.switchingDutyCycle * 100).toFixed(0)}%)`,
                      line: { color: '#ea580c', width: 1.3, shape: 'hv' },
                    },
                    {
                      x: modInternalView.tMs,
                      y: modInternalView.a2,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Switched Product [c(t)+m(t)]·s_sw(t) (Pre-BPF)',
                      line: { color: '#7c3aed', width: 1.6 },
                    },
                  ]
            }
            layout={{
              title: {
                text:
                  stage1.method === 'square-law'
                    ? 'Square-Law Nonlinear Node (Before RF Bandpass Filter)'
                    : 'Switching Wave s_sw(t) & Switched Product (Before RF BPF)',
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-2 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2 px-1">
          <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
            Transmitter Spectrum (Shaded Green = RF BPF Passband)
          </span>
          <div className="flex items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-0.5">
            <button
              type="button"
              onClick={() => setSpecScale('linear')}
              className={`rounded px-2.5 py-0.5 text-xs font-medium ${
                specScale === 'linear' ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Linear (V)
            </button>
            <button
              type="button"
              onClick={() => setSpecScale('db')}
              className={`rounded px-2.5 py-0.5 text-xs font-medium ${
                specScale === 'db' ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs' : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              Log (dBV)
            </button>
          </div>
        </div>
        <PlotlyChart height={310} data={txSpectrumData} layout={txSpectrumLayout} />
      </div>

      {/* Measured vs. Single-Tone Theoretical AM Power Decomposition */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800 dark:text-slate-200">
              AM Power Decomposition: Measured FFT vs. Single-Tone Theoretical Benchmark
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              {txPowerSummary.isSingleTone
                ? 'Sinusoidal message active — single-tone formulas Pc = Ac²/2, PSB = μ²Pc/2, η = μ²/(2+μ²) apply directly (1 Ω load).'
                : `Non-sinusoidal input (${inputSource === 'math' ? config.tx.messageWaveform : inputSource}) — single-tone column is a sinusoidal reference only; measured FFT integrates the true message waveform.`}
            </p>
          </div>
          <span
            className={`rounded-full border px-2.5 py-0.5 font-mono text-[11px] font-semibold tabular-nums ${
              txPowerSummary.isSingleTone
                ? Math.abs(txPowerSummary.errorPct) < 5
                  ? 'border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                  : 'border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300'
                : 'border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] text-slate-700 dark:text-slate-300'
            }`}
          >
            {txPowerSummary.isSingleTone
              ? `Total Error: ${txPowerSummary.errorPct >= 0 ? '+' : ''}${txPowerSummary.errorPct.toFixed(2)}%`
              : `Measured η = ${txPowerSummary.effPct.toFixed(2)}%`}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono tabular-nums">
            <thead className="bg-slate-50 dark:bg-[#162033] text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
              <tr>
                <th className="px-3 py-2">Quantity</th>
                <th className="px-3 py-2 text-right">Measured (Stage 1 TX)</th>
                <th className="px-3 py-2 text-right">Single-Tone Theory</th>
                <th className="px-3 py-2 text-right">Diff / Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/50">
              <tr>
                <td className="px-3 py-1.5 font-sans font-medium text-slate-800 dark:text-slate-200">Carrier Power (Pc)</td>
                <td className="px-3 py-1.5 text-right">{fmtW(txPowerSummary.carrierW)}</td>
                <td className="px-3 py-1.5 text-right">{fmtW(txPowerSummary.theoPc)}</td>
                <td className="px-3 py-1.5 text-right text-slate-500 dark:text-slate-400">
                  Ac_eff = {txPowerSummary.ac.toFixed(2)} V
                </td>
              </tr>
              <tr>
                <td className="px-3 py-1.5 font-sans font-medium text-slate-800 dark:text-slate-200">Lower Sideband (P_LSB)</td>
                <td className="px-3 py-1.5 text-right">{fmtW(txPowerSummary.lsbW)}</td>
                <td className="px-3 py-1.5 text-right">{fmtW(txPowerSummary.theoLsb)}</td>
                <td className="px-3 py-1.5 text-right text-slate-500 dark:text-slate-400">f &lt; fc</td>
              </tr>
              <tr>
                <td className="px-3 py-1.5 font-sans font-medium text-slate-800 dark:text-slate-200">Upper Sideband (P_USB)</td>
                <td className="px-3 py-1.5 text-right">{fmtW(txPowerSummary.usbW)}</td>
                <td className="px-3 py-1.5 text-right">{fmtW(txPowerSummary.theoUsb)}</td>
                <td className="px-3 py-1.5 text-right text-slate-500 dark:text-slate-400">f &gt; fc</td>
              </tr>
              <tr>
                <td className="px-3 py-1.5 font-sans font-medium text-slate-800 dark:text-slate-200">Total Sidebands (P_SB)</td>
                <td className="px-3 py-1.5 text-right text-emerald-700 dark:text-emerald-300 font-semibold">{fmtW(txPowerSummary.sidebandW)}</td>
                <td className="px-3 py-1.5 text-right">{fmtW(txPowerSummary.theoPsb)}</td>
                <td className="px-3 py-1.5 text-right text-slate-500 dark:text-slate-400">
                  μ_eff = {txPowerSummary.mu.toFixed(3)}
                </td>
              </tr>
              <tr>
                <td className="px-3 py-1.5 font-sans font-medium text-slate-800 dark:text-slate-200">Total AM Power (P_AM)</td>
                <td className="px-3 py-1.5 text-right text-sky-700 dark:text-sky-300 font-semibold">{fmtW(txPowerSummary.totalAmW)}</td>
                <td className="px-3 py-1.5 text-right">{fmtW(txPowerSummary.theoPam)}</td>
                <td className="px-3 py-1.5 text-right text-slate-500 dark:text-slate-400">
                  {txPowerSummary.errorPct >= 0 ? '+' : ''}
                  {txPowerSummary.errorPct.toFixed(2)}%
                </td>
              </tr>
              <tr>
                <td className="px-3 py-1.5 font-sans font-medium text-slate-800 dark:text-slate-200">Modulation Efficiency (η)</td>
                <td className="px-3 py-1.5 text-right font-semibold">{txPowerSummary.effPct.toFixed(2)}%</td>
                <td className="px-3 py-1.5 text-right">{txPowerSummary.theoEffPct.toFixed(2)}%</td>
                <td className="px-3 py-1.5 text-right text-slate-500 dark:text-slate-400">
                  Max 33.3% @ μ=1
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Interactive Overmodulation & Phase-Reversal Diagnostic */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800 dark:text-slate-200">
              Overmodulation &amp; Phase-Reversal Diagnostic (μ &lt; 1 vs. μ = 1 vs. μ &gt; 1)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Inspect where 1 + μ·m_norm(t) crosses below 0 (180° carrier phase reversal), causing an Envelope Detector to rectify |1 + μ·m_norm(t)| while a Coherent Superhet recovers negative lobes cleanly.
            </p>
          </div>
          <div className="flex items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-0.5">
            {(
              [
                { id: 'live', label: `Live (${stage1.effectiveModIndex.toFixed(2)})` },
                { id: '0.5', label: 'μ = 0.5' },
                { id: '1.0', label: 'μ = 1.0' },
                { id: '1.5', label: 'μ = 1.5' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setOvermodPreset(opt.id)}
                className={`rounded px-2 py-0.5 text-[11px] font-mono font-medium ${
                  overmodPreset === opt.id
                    ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs ${
            overmodDiag.isOvermodulated
              ? 'border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 text-rose-900 dark:text-rose-200'
              : Math.abs(overmodDiag.muDiag - 1.0) <= 0.03
                ? 'border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 text-amber-900 dark:text-amber-200'
                : 'border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-900 dark:text-emerald-200'
          }`}
        >
          <span className="font-medium">
            {overmodDiag.isOvermodulated
              ? `Phase Reversal Detected (${overmodDiag.revPct.toFixed(1)}% of samples have 1 + μ·m_norm < 0): Envelope detector clips & inverts negative valleys!`
              : Math.abs(overmodDiag.muDiag - 1.0) <= 0.03
                ? 'Critical 100% Modulation (μ = 1.0): Envelope touches zero without reversing carrier phase.'
                : `Linear Modulation (μ = ${overmodDiag.muDiag.toFixed(2)} < 1.0): Zero phase reversals — Envelope Detector tracks true message linearly.`}
          </span>
          <span className="font-mono text-[11px] font-semibold">
            {overmodDiag.revPct.toFixed(1)}% Phase-Reversed
          </span>
        </div>

        <PlotlyChart
          height={250}
          data={[
            {
              x: overmodDiag.tMs,
              y: overmodDiag.diagAm,
              type: 'scatter',
              mode: 'lines',
              name: `AM Carrier (μ=${overmodDiag.muDiag.toFixed(2)})`,
              line: { color: 'rgba(2, 132, 199, 0.45)', width: 1.1 },
            },
            {
              x: overmodDiag.tMs,
              y: overmodDiag.signedEnv,
              type: 'scatter',
              mode: 'lines',
              name: 'Signed Envelope Ac·(1 + μ·m_norm)',
              line: { color: '#059669', width: 2 },
            },
            {
              x: overmodDiag.tMs,
              y: overmodDiag.rectEnv,
              type: 'scatter',
              mode: 'lines',
              name: 'Rectified |Envelope| (Envelope Detector Sees)',
              line: { color: '#dc2626', width: 1.8, dash: 'dash' },
            },
            {
              x: overmodDiag.tMs,
              y: overmodDiag.revMaskY,
              type: 'scatter',
              mode: 'lines',
              name: 'Phase-Reversal Distortion Zone',
              fill: 'tozeroy',
              fillcolor: 'rgba(220, 38, 38, 0.18)',
              line: { color: '#dc2626', width: 0 },
            },
          ]}
          layout={{
            title: { text: `Signed Envelope vs. Rectified Envelope (μ = ${overmodDiag.muDiag.toFixed(2)})` },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Envelope Voltage (V)' } },
          }}
        />
      </div>

      {/* Expandable Block-Level Inspection for Stage 1 */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
          <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
          <span>Expandable Stage 1 Block-Level Inspection (Click to Expand In/Out Waveforms &amp; Spectra)</span>
        </div>

        <ExpandableDspBlock
          stepLabel="TX-1"
          title="Carrier Summing Node"
          subtitle="Combines baseband message with high-frequency cosine carrier c(t) = Ac·cos(2πfc·t)"
          equation="v_in(t) = Ac·cos(2πfc·t) + m_drive(t)"
          parameterChips={[
            { label: 'Ac', value: `${config.tx.carrierAmplitude.toFixed(2)} V` },
            { label: 'fc', value: `${config.tx.carrierFrequencyHz} Hz` },
          ]}
          tSec={stage1.tInternal}
          inputWave={stage1.message}
          outputWave={stage1.modulatorInput}
          inputLabel="Message m(t)"
          outputLabel="Sum Node v_in(t)"
          inputSpectrum={stage1.spectra.message}
          outputSpectrum={stage1.spectra.modulatorInput}
          spectrumMaxHz={specMaxHz}
          inputStats={stage1.stats.message}
          outputStats={stage1.stats.modulatorInput}
          inputColor={SIGNAL_COLORS.originalMessage}
          outputColor={SIGNAL_COLORS.secondaryAccent}
        />

        <ExpandableDspBlock
          stepLabel="TX-2"
          title={
            stage1.method === 'square-law'
              ? 'Square-Law Nonlinearity'
              : 'Periodic Electronic Switch'
          }
          subtitle={
            stage1.method === 'square-law'
              ? 'Generates AM cross-term 2·a2·Ac·m(t)cos(2πfc·t) plus baseband and 2fc distortion'
              : 'Chops input sum with unipolar switching train s_sw(t) at frequency f_sw and duty D'
          }
          equation={
            stage1.method === 'square-law'
              ? `v_nl = ${config.tx.squareLawA1.toFixed(2)}·v_in + ${config.tx.squareLawA2.toFixed(2)}·v_in²`
              : `v_sw = v_in · s_sw(t), D=${(config.tx.switchingDutyCycle * 100).toFixed(0)}%`
          }
          parameterChips={
            stage1.method === 'square-law'
              ? [
                  { label: 'a1', value: config.tx.squareLawA1.toFixed(2) },
                  { label: 'a2', value: config.tx.squareLawA2.toFixed(2) },
                ]
              : [
                  { label: 'f_sw', value: `${config.tx.switchingFreqHz} Hz` },
                  { label: 'Duty D', value: `${(config.tx.switchingDutyCycle * 100).toFixed(0)}%` },
                ]
          }
          tSec={stage1.tInternal}
          inputWave={stage1.modulatorInput}
          outputWave={stage1.preFilterOutput}
          inputLabel="Sum Node v_in(t)"
          outputLabel="Pre-BPF Output"
          inputSpectrum={stage1.spectra.modulatorInput}
          outputSpectrum={stage1.spectra.preFilterOutput}
          spectrumMaxHz={specMaxHz}
          inputStats={stage1.stats.modulatorInput}
          outputStats={stage1.stats.preFilter}
          inputColor={SIGNAL_COLORS.secondaryAccent}
          outputColor="#7c3aed"
        />

        <ExpandableDspBlock
          stepLabel="TX-3"
          title="RF Bandpass Filter (Final Transmitter Output)"
          subtitle="Extracts AM carrier & sidebands [fc ± W] while rejecting DC, baseband m(t), and 2fc/3fc harmonics"
          equation={`BPF @ fc=${config.tx.carrierFrequencyHz} Hz, Passband [${stage1.rfBpfLowHz.toFixed(0)}, ${stage1.rfBpfHighHz.toFixed(0)}] Hz`}
          parameterChips={[
            { label: 'RF BW', value: `${(stage1.rfBpfHighHz - stage1.rfBpfLowHz).toFixed(0)} Hz` },
            { label: 'μ_eff', value: stage1.effectiveModIndex.toFixed(3) },
          ]}
          tSec={stage1.tInternal}
          inputWave={stage1.preFilterOutput}
          outputWave={stage1.transmitted}
          inputLabel="Pre-BPF Output"
          outputLabel="Final AM s_tx(t)"
          inputSpectrum={stage1.spectra.preFilterOutput}
          outputSpectrum={stage1.spectra.transmitted}
          spectrumMaxHz={specMaxHz}
          inputStats={stage1.stats.preFilter}
          outputStats={stage1.stats.transmitted}
          inputColor="#7c3aed"
          outputColor={SIGNAL_COLORS.transmittedSignal}
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 2 PANEL: PARALLEL SAMPLING & ALIASING (Independent Branch from TX)
// =========================================================================

export function AmSamplingStagePanel({
  config,
  stage1,
  stage2,
  onToggleEnabled,
}: {
  config: AmEndToEndConfig;
  stage1: AmTransmitterStageResult;
  stage2: AmSamplingStageResult;
  onToggleEnabled?: () => void;
}) {
  const contView = useMemo(
    () =>
      decimateTwoArrays(
        stage1.tInternal,
        stage1.transmitted,
        stage2.reconstructedPreview,
        stage2.reconstructionError,
        1400
      ),
    [stage1.tInternal, stage1.transmitted, stage2.reconstructedPreview, stage2.reconstructionError]
  );

  // Build stem lines + markers for discrete samples s[n]
  const stemData = useMemo<Data[]>(() => {
    const N = stage2.tSamples.length;
    const stride = N > 380 ? Math.ceil(N / 380) : 1;
    const stemX: (number | null)[] = [];
    const stemY: (number | null)[] = [];
    const ptX: number[] = [];
    const ptY: number[] = [];
    const customText: string[] = [];

    for (let i = 0; i < N; i += stride) {
      const tMs = stage2.tSamples[i] * 1000;
      const y = stage2.sampledValues[i];
      const nIdx = stage2.sampleIndices[i];
      stemX.push(tMs, tMs, null);
      stemY.push(0, y, null);
      ptX.push(tMs);
      ptY.push(y);
      customText.push(
        `n = ${nIdx}<br>t = ${tMs.toFixed(3)} ms<br>s[n] = ${y.toFixed(4)} V<br>Ts = ${(stage2.tsSec * 1000).toFixed(3)} ms · fs = ${stage2.fsUserHz.toFixed(0)} Hz`
      );
    }

    return [
      {
        x: stemX,
        y: stemY,
        type: 'scatter',
        mode: 'lines',
        name: 'Sample Stems',
        line: { color: '#7c3aed', width: 1.2 },
        hoverinfo: 'skip',
      },
      {
        x: ptX,
        y: ptY,
        type: 'scatter',
        mode: 'markers',
        name: `Discrete s[n] (${stage2.sampledValues.length} samples)`,
        marker: { color: '#7c3aed', size: 6 },
        text: customText,
        hoverinfo: 'text',
      },
    ];
  }, [stage2]);

  const specMaxHz = Math.min(
    stage1.fsInternal * 0.49,
    Math.max(stage2.fMaxSignalHz * 2.2, stage2.fsUserHz * 1.35, 1000)
  );

  const reconComparison = useMemo(
    () =>
      stage2.enabled
        ? compareAmSamplingReconstructions(stage1, config.tx, config.sampling)
        : [],
    [stage1, config.tx, config.sampling, stage2.enabled]
  );

  const reconOverlayView = useMemo(() => {
    if (reconComparison.length < 3) return null;
    return decimateTwoArrays(
      stage1.tInternal,
      reconComparison[0].reconstructed,
      reconComparison[1].reconstructed,
      reconComparison[2].reconstructed,
      1100
    );
  }, [stage1.tInternal, reconComparison]);

  const specData = useMemo<Data[]>(() => {
    const sIn = sliceSpectrumRange(
      stage2.spectra.inputTx.freqsSingle,
      stage2.spectra.inputTx.ampSingle,
      specMaxHz
    );
    const sRec = sliceSpectrumRange(
      stage2.spectra.reconstructed.freqsSingle,
      stage2.spectra.reconstructed.ampSingle,
      specMaxHz
    );
    const sSamp = sliceSpectrumRange(
      stage2.spectra.sampledDiscrete.freqsSingle,
      stage2.spectra.sampledDiscrete.ampSingle,
      specMaxHz
    );

    const maxOrigAmp = Math.max(
      0.05,
      ...sIn.y,
      ...sSamp.y
    );

    const fcHz = config.tx.carrierFrequencyHz;
    const msgBw = stage1.messageBandwidthHz;

    const traces: Data[] = [
      {
        x: sIn.f,
        y: sIn.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Stage 1 TX Spectrum |S_tx(f)|',
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.7 },
      },
      {
        x: sSamp.f,
        y: sSamp.y,
        type: 'scatter',
        mode: 'lines',
        name: `Sampled Spectrum [0..fs/2=${stage2.nyquistFreqHz.toFixed(0)} Hz]`,
        line: { color: '#dc2626', width: 1.9 },
      },
      {
        x: sRec.f,
        y: sRec.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Reconstructed Branch Spectrum (Analysis Only)',
        line: { color: '#059669', width: 1.5, dash: 'dash' },
      },
      {
        x: [fcHz, Math.max(0, fcHz - msgBw), fcHz + msgBw].filter((f) => f <= specMaxHz),
        y: [fcHz, Math.max(0, fcHz - msgBw), fcHz + msgBw]
          .filter((f) => f <= specMaxHz)
          .map((_, idx) => (idx === 0 ? maxOrigAmp * 0.92 : maxOrigAmp * 0.55)),
        type: 'scatter',
        mode: 'markers',
        name: 'Original Carrier & Sidebands (fc, fc±W)',
        marker: { color: '#0284c7', size: 8, symbol: 'diamond' },
      },
    ];

    if (stage2.status === 'aliasing') {
      traces.push({
        x: [stage2.aliasCarrierHz, stage2.aliasLsbHz, stage2.aliasUsbHz],
        y: [maxOrigAmp * 0.88, maxOrigAmp * 0.5, maxOrigAmp * 0.5],
        type: 'scatter',
        mode: 'markers',
        name: 'Folded Alias Frequencies',
        marker: { color: '#dc2626', size: 9, symbol: 'x' },
      });
    }

    return traces;
  }, [stage2, specMaxHz, stage1.messageBandwidthHz, config.tx.carrierFrequencyHz]);

  const statusTone =
    stage2.status === 'stopped'
      ? 'border-slate-300 dark:border-slate-600/70 bg-slate-100 dark:bg-[#1E293B] text-slate-900 dark:text-slate-100'
      : stage2.status === 'adequate'
        ? 'border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-950 dark:text-emerald-100'
        : stage2.status === 'critical'
          ? 'border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 text-amber-950 dark:text-amber-100'
          : 'border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 text-rose-950 dark:text-rose-100';

  return (
    <div className="space-y-4">
      <div className={`rounded-lg border p-4 space-y-3 ${statusTone}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {stage2.status === 'stopped' ? (
              <Info className="h-4 w-4 text-slate-600 dark:text-slate-400" />
            ) : stage2.status === 'adequate' ? (
              <CheckCircle2 className="h-4 w-4 text-emerald-700 dark:text-emerald-300" />
            ) : stage2.status === 'critical' ? (
              <Info className="h-4 w-4 text-amber-700 dark:text-amber-300" />
            ) : (
              <AlertTriangle className="h-4 w-4 text-rose-700 dark:text-rose-300" />
            )}
            <h2 className="text-sm font-semibold">
              Parallel Sampling Branch —{' '}
              {stage2.status === 'stopped'
                ? 'Stopped (Main Link Continues Uninterrupted)'
                : stage2.status === 'adequate'
                  ? 'Adequate Oversampling (fs > 2·fmax)'
                  : stage2.status === 'critical'
                    ? 'Critical Nyquist Boundary (fs ≈ 2·fmax)'
                    : 'Aliasing Detected (fs < 2·fmax)'}
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="rounded bg-white/80 dark:bg-[#131C2E]/85 px-2.5 py-0.5 font-mono text-[11px] font-semibold">
              {stage2.enabled
                ? `${stage2.samplingMode === 'sample-and-hold' ? 'Sample & Hold' : 'Instantaneous'} · ${stage2.reconstructionMethod.toUpperCase()} Preview`
                : 'Parallel Analysis Paused'}
            </span>
            {onToggleEnabled && (
              <button
                type="button"
                onClick={onToggleEnabled}
                className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                  stage2.enabled
                    ? 'border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B263B]'
                    : 'bg-blue-600 text-white hover:bg-blue-700'
                }`}
              >
                {stage2.enabled ? 'Stop Sampling' : 'Start Sampling'}
              </button>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7 font-mono text-[11px] tabular-nums">
          <div className="rounded bg-white/85 dark:bg-[#131C2E]/90 p-2">
            <div className="text-[10px] opacity-75">fmax = fc + W</div>
            <div className="font-bold">{stage2.fMaxSignalHz.toFixed(0)} Hz</div>
          </div>
          <div className="rounded bg-white/85 dark:bg-[#131C2E]/90 p-2">
            <div className="text-[10px] opacity-75">Nyquist Rate 2·fmax</div>
            <div className="font-bold">{stage2.nyquistRateHz.toFixed(0)} Hz</div>
          </div>
          <div className="rounded bg-white/85 dark:bg-[#131C2E]/90 p-2">
            <div className="text-[10px] opacity-75">User Sampling fs</div>
            <div className="font-bold">{stage2.fsUserHz.toFixed(0)} Hz</div>
          </div>
          <div className="rounded bg-white/85 dark:bg-[#131C2E]/90 p-2">
            <div className="text-[10px] opacity-75">Period Ts = 1/fs</div>
            <div className="font-bold">{(stage2.tsSec * 1000).toFixed(3)} ms</div>
          </div>
          <div className="rounded bg-white/85 dark:bg-[#131C2E]/90 p-2">
            <div className="text-[10px] opacity-75">Nyquist Freq fN</div>
            <div className="font-bold">{stage2.nyquistFreqHz.toFixed(0)} Hz</div>
          </div>
          <div className="rounded bg-white/85 dark:bg-[#131C2E]/90 p-2">
            <div className="text-[10px] opacity-75">Sampling Ratio</div>
            <div className="font-bold">{stage2.samplingRatio.toFixed(2)}×</div>
          </div>
          <div className="rounded bg-white/85 dark:bg-[#131C2E]/90 p-2">
            <div className="text-[10px] opacity-75">Folded Carrier / RMSE</div>
            <div className="font-bold">
              {stage2.enabled
                ? `${stage2.aliasCarrierHz.toFixed(0)} Hz · ${stage2.reconstructionRmseV.toFixed(3)} V`
                : 'Stopped'}
            </div>
          </div>
        </div>

        <p className="text-xs leading-relaxed opacity-90">{stage2.explanation}</p>
      </div>

      {/* 4 Synchronized Visualizations */}
      {!stage2.enabled ? (
        <div className="rounded-lg border border-dashed border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] p-8 text-center space-y-3 shadow-[var(--card-shadow)]">
          <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
            Sampling Experiment Stopped
          </div>
          <p className="mx-auto max-w-lg text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Sampling is paused on this parallel experimental branch. The Communication Channel and Receiver continue running directly on the Stage 1 AM Transmitter output s_tx(t) without interruption.
          </p>
          {onToggleEnabled && (
            <button
              type="button"
              onClick={onToggleEnabled}
              className="rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700"
            >
              Resume Sampling Experiment
            </button>
          )}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              height={265}
              data={[
                {
                  x: contView.tMs,
                  y: contView.a1,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Stage 1 Transmitted AM s_tx(t)',
                  line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.7 },
                },
              ]}
              layout={{
                title: { text: '1. Transmitted AM Input s_tx(t) (Continuous-Time)' },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Amplitude (V)' } },
              }}
            />
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              height={265}
              data={stemData}
              layout={{
                title: {
                  text: `2. Sampled AM Sequence s[n] (fs=${stage2.fsUserHz.toFixed(0)} Hz, Ts=${(stage2.tsSec * 1000).toFixed(2)} ms, φ=${config.sampling.samplingPhaseDeg}°)`,
                },
                xaxis: { title: { text: 'Time t = n·Ts + Δt (ms)' } },
                yaxis: { title: { text: 'Sample Amplitude s[n] (V)' } },
              }}
            />
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              height={265}
              data={[
                {
                  x: contView.tMs,
                  y: contView.a2,
                  type: 'scatter',
                  mode: 'lines',
                  name: `Reconstructed (${stage2.reconstructionMethod.toUpperCase()}) Preview`,
                  line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8 },
                },
                {
                  x: contView.tMs,
                  y: contView.a1,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Original TX Reference s_tx(t)',
                  line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.2, dash: 'dot' },
                },
                {
                  x: contView.tMs,
                  y: contView.a3,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Sampling Error e(t)',
                  line: { color: SIGNAL_COLORS.noise, width: 1.1 },
                },
              ]}
              layout={{
                title: {
                  text: `3. Parallel Sampling Reconstruction Preview (ρ=${stage2.reconstructionCorrelation.toFixed(4)})`,
                },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Amplitude (V)' } },
              }}
            />
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
            <PlotlyChart
              height={265}
              data={specData}
              layout={{
                title: {
                  text: `4. Spectral Folding & Nyquist Check (fN = fs/2 = ${stage2.nyquistFreqHz.toFixed(0)} Hz)`,
                },
                xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMaxHz] },
                yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
                shapes: [
                  {
                    type: 'line',
                    x0: stage2.nyquistFreqHz,
                    x1: stage2.nyquistFreqHz,
                    y0: 0,
                    y1: 1,
                    yref: 'paper',
                    line: { color: '#dc2626', width: 2, dash: 'dash' },
                  },
                  {
                    type: 'line',
                    x0: stage2.fsUserHz,
                    x1: stage2.fsUserHz,
                    y0: 0,
                    y1: 1,
                    yref: 'paper',
                    line: { color: '#7c3aed', width: 1.5, dash: 'dot' },
                  },
                ],
              }}
            />
          </div>
        </div>
      )}

      {/* Frequency Folding Readout + Sinc vs Linear vs ZOH Comparison */}
      {stage2.enabled && reconComparison.length === 3 && reconOverlayView && (
        <div className="space-y-4">
          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-2 shadow-[var(--card-shadow)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                Original vs. Folded Alias Frequency Mapping (f_Nyquist = 2·(fc + W) = {stage2.nyquistRateHz.toFixed(0)} Hz)
              </span>
              <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                fs/2 = {stage2.nyquistFreqHz.toFixed(1)} Hz
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3 font-mono text-[11px] tabular-nums">
              <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">Carrier Tone (fc)</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {config.tx.carrierFrequencyHz.toFixed(0)} Hz →{' '}
                  <span className={stage2.status === 'aliasing' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-300'}>
                    {stage2.aliasCarrierHz.toFixed(1)} Hz
                  </span>
                </div>
              </div>
              <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">Lower Sideband (fc − W)</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {Math.max(0, config.tx.carrierFrequencyHz - stage1.messageBandwidthHz).toFixed(0)} Hz →{' '}
                  <span className={stage2.status === 'aliasing' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-300'}>
                    {stage2.aliasLsbHz.toFixed(1)} Hz
                  </span>
                </div>
              </div>
              <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5">
                <div className="text-[10px] text-slate-500 dark:text-slate-400">Upper Sideband (fc + W)</div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {(config.tx.carrierFrequencyHz + stage1.messageBandwidthHz).toFixed(0)} Hz →{' '}
                  <span className={stage2.status === 'aliasing' ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-300'}>
                    {stage2.aliasUsbHz.toFixed(1)} Hz
                  </span>
                </div>
              </div>
            </div>
          </div>

          <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800 dark:text-slate-200">
                  Side-by-Side DAC Reconstruction Comparison (Same Discrete s[n] Samples)
                </h3>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Evaluates Idealized Sinc LPF, Linear Interpolation, and Zero-Order Hold (ZOH) on the identical sampled sequence s[n].
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs font-mono tabular-nums">
                <thead className="bg-slate-50 dark:bg-[#162033] text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  <tr>
                    <th className="px-3 py-2">Reconstruction Filter</th>
                    <th className="px-3 py-2 text-right">RMSE vs. s_tx(t)</th>
                    <th className="px-3 py-2 text-right">Correlation ρ</th>
                    <th className="px-3 py-2 text-right">Relative Fidelity</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/50">
                  {reconComparison.map((row) => (
                    <tr
                      key={row.method}
                      className={
                        row.method === stage2.reconstructionMethod
                          ? 'bg-blue-50/60 dark:bg-sky-500/10'
                          : ''
                      }
                    >
                      <td className="px-3 py-1.5 font-sans font-semibold text-slate-900 dark:text-slate-100">
                        {row.label}
                        {row.method === stage2.reconstructionMethod && (
                          <span className="ml-2 rounded bg-blue-100 dark:bg-sky-500/20 px-1.5 py-0.5 font-mono text-[10px] text-blue-700 dark:text-sky-300">
                            Active
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-1.5 text-right">{row.rmseV.toFixed(4)} V</td>
                      <td className="px-3 py-1.5 text-right font-semibold">{row.correlation.toFixed(4)}</td>
                      <td className="px-3 py-1.5 text-right">
                        {row.correlation >= 0.99
                          ? 'High Fidelity'
                          : row.correlation >= 0.9
                            ? 'Moderate Hold Distortion'
                            : 'Severe Distortion / Aliasing'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <PlotlyChart
              height={265}
              data={[
                {
                  x: contView.tMs,
                  y: contView.a1,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'TX Reference s_tx(t)',
                  line: { color: '#64748b', width: 1.5, dash: 'dot' },
                },
                {
                  x: reconOverlayView.tMs,
                  y: reconOverlayView.a1,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Sinc LPF',
                  line: { color: '#059669', width: 1.9 },
                },
                {
                  x: reconOverlayView.tMs,
                  y: reconOverlayView.a2,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Linear Interpolation',
                  line: { color: '#0284c7', width: 1.5, dash: 'dash' },
                },
                {
                  x: reconOverlayView.tMs,
                  y: reconOverlayView.a3,
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Zero-Order Hold (ZOH)',
                  line: { color: '#ea580c', width: 1.3 },
                },
              ]}
              layout={{
                title: { text: 'Sinc vs. Linear vs. ZOH Overlay on Same Sampled Sequence s[n]' },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Voltage (V)' } },
              }}
            />
          </div>
        </div>
      )}

      {/* Expandable Blocks */}
      {stage2.enabled && (
        <div className="space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
            <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
            <span>Expandable Parallel Sampling Block Inspection</span>
          </div>
          <ExpandableDspBlock
            stepLabel="SAMP-1"
            title="Uniform Periodic Sampler"
            subtitle="Extracts discrete samples s[n] = s_tx(n·Ts + t_φ) from Stage 1 TX AM output"
            equation={`s[n] = s_tx(n/${stage2.fsUserHz.toFixed(0)} + ${(stage2.samplingPhaseDeg / 360).toFixed(2)}·Ts)`}
            parameterChips={[
              { label: 'fs', value: `${stage2.fsUserHz.toFixed(0)} Hz` },
              { label: 'Mode', value: stage2.samplingMode },
              { label: 'Samples', value: `${stage2.sampledValues.length}` },
            ]}
            tSec={stage1.tInternal}
            inputWave={stage1.transmitted}
            outputWave={stage2.sampleAndHoldWave}
            inputLabel="TX Continuous s_tx(t)"
            outputLabel="Held Samples s[n]"
            inputSpectrum={stage2.spectra.inputTx}
            outputSpectrum={stage2.spectra.sampledDiscrete}
            spectrumMaxHz={specMaxHz}
            inputStats={stage2.stats.input}
            outputStats={stage2.stats.sampled}
          />
          <ExpandableDspBlock
            stepLabel="SAMP-2"
            title="Signal Reconstruction Preview (Analysis Branch Only)"
            subtitle="Reconstructs sampled AM waveform for Nyquist/aliasing study without modifying the Channel input"
            equation={`Method = ${stage2.reconstructionMethod.toUpperCase()} | RMSE = ${stage2.reconstructionRmseV.toFixed(4)} V`}
            parameterChips={[
              { label: 'Method', value: stage2.reconstructionMethod.toUpperCase() },
              { label: 'ρ', value: stage2.reconstructionCorrelation.toFixed(4) },
            ]}
            tSec={stage1.tInternal}
            inputWave={stage2.sampleAndHoldWave}
            outputWave={stage2.reconstructedPreview}
            inputLabel="Sampled Train"
            outputLabel="Reconstructed Preview"
            inputSpectrum={stage2.spectra.sampledDiscrete}
            outputSpectrum={stage2.spectra.reconstructed}
            spectrumMaxHz={specMaxHz}
            inputStats={stage2.stats.sampled}
            outputStats={stage2.stats.reconstructed}
          />
        </div>
      )}
    </div>
  );
}

// =========================================================================
// STAGE 3 PANEL: COMMUNICATION CHANNEL (Direct TX Output -> Channel Steps)
// =========================================================================

export function AmChannelStagePanel({
  config,
  stage3,
  inputSource,
}: {
  config: AmEndToEndConfig;
  stage3: AmChannelStageResult;
  inputSource: 'math' | 'audio' | 'video';
}) {
  const ch = stage3.rawChannel;
  const fc = config.tx.carrierFrequencyHz;
  const specSpanMax = Math.min(
    stage3.fsInternal * 0.49,
    Math.max(fc * 2.2, config.channel.narrowbandFreqHz + 400, 1200)
  );

  const chBeforeAfter = useMemo(() => {
    const N = Math.min(stage3.tInternal.length, stage3.inputSignal.length, ch.received.length);
    const diff = new Float64Array(N);
    for (let i = 0; i < N; i++) diff[i] = ch.received[i] - stage3.inputSignal[i];
    const wave = decimateTwoArrays(stage3.tInternal, stage3.inputSignal, ch.received, diff, 1100);
    const specLo = Math.max(0, fc - (inputSource === 'audio' ? 5000 : 400));
    const specHi = Math.min(stage3.fsInternal * 0.49, fc + (inputSource === 'audio' ? 5000 : 400));
    const sTxRaw = sliceSpectrumRange(stage3.spectra.input.freqsSingle, stage3.spectra.input.ampSingle, specHi);
    const sTx = { f: [] as number[], y: [] as number[] };
    for (let i = 0; i < sTxRaw.f.length; i++) {
      if (sTxRaw.f[i] >= specLo) {
        sTx.f.push(sTxRaw.f[i]);
        sTx.y.push(sTxRaw.y[i]);
      }
    }
    const sRxRaw = sliceSpectrumRange(stage3.spectra.finalOutput.freqsSingle, stage3.spectra.finalOutput.ampSingle, specHi);
    const sRx = { f: [] as number[], y: [] as number[] };
    for (let i = 0; i < sRxRaw.f.length; i++) {
      if (sRxRaw.f[i] >= specLo) {
        sRx.f.push(sRxRaw.f[i]);
        sRx.y.push(sRxRaw.y[i]);
      }
    }
    return { wave, sTx, sRx, specLo, specHi };
  }, [stage3, ch.received, fc, inputSource]);

  const cleanAttenSignalPowerW = ch.attenuatedSignalPowerW;
  const rxTotalSigPlusNoiseW = stage3.stats.finalOutput.meanPowerW;

  return (
    <div className="space-y-4">
      <ChannelAnalysisPanel
        title="Communication Channel (Direct Stage 1 TX Input s_tx(t) → Stage 4 Receiver)"
        channelMode={stage3.mode}
        t={stage3.tInternal}
        transmitted={stage3.inputSignal}
        received={ch.received}
        noise={ch.noise}
        thermalNoise={ch.thermalNoise}
        awgnNoise={ch.awgnNoise}
        impulseNoise={ch.impulseNoise}
        narrowbandNoise={ch.narrowbandInterference}
        channelFreqsHz={ch.responseFreqsHz}
        channelResponseMag={ch.responseMag}
        spectrumTx={stage3.spectra.input}
        spectrumRx={stage3.spectra.finalOutput}
        minSpectrumFreqHz={Math.max(0, fc - (inputSource === 'audio' ? 5000 : 400))}
        maxSpectrumFreqHz={Math.min(
          stage3.fsInternal * 0.49,
          fc + (inputSource === 'audio' ? 5000 : 400)
        )}
        txPowerW={ch.transmittedPowerW}
        rxPowerW={rxTotalSigPlusNoiseW}
        noisePowerW={ch.noisePowerW}
        measuredSnrDb={ch.measuredSnrDb}
        inputSnrDb={ch.inputSnrDb}
        outputSnrDb={ch.outputSnrDb}
        thermalNoiseEnabled={Boolean(stage3.mode !== 'ideal' && config.channel.thermalNoiseEnabled)}
        thermalTheoreticalPowerW={ch.thermalTheoreticalPowerW}
        thermalNoisePowerDbm={ch.thermalNoisePowerDbm}
        thermalNoisePowerW={ch.thermalNoisePowerW}
        awgnPowerW={ch.awgnPowerW}
        impulsePowerW={ch.impulsePowerW}
        interferencePowerW={ch.interferencePowerW}
        effectiveBandwidthHz={ch.effectiveBandwidthHz}
        effectiveGain={ch.effectiveGain}
        phaseDistortionDeg={ch.phaseDistortionDeg}
        hasFreqSelective={
          stage3.mode === 'impaired' && Boolean(config.channel.freqSelectiveEnabled)
        }
      />

      {/* Signal vs. Noise vs. Total (S+N) Power Breakdown + 5-Part Before/After View */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-800 dark:text-slate-200">
              Synchronized 5-Part Before/After Channel Comparison (TX vs. RX vs. Difference &amp; Spectra)
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400">
              Clean signal power, added noise power, and total Signal + Noise power are separated explicitly below.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 font-mono text-[11px] tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">TX Clean Input P_tx</div>
            <div className="font-semibold text-sky-700 dark:text-sky-300">{fmtW(ch.transmittedPowerW)}</div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">RX Clean Signal P_sig</div>
            <div className="font-semibold text-emerald-700 dark:text-emerald-300">{fmtW(cleanAttenSignalPowerW)}</div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Added Noise Power P_noise</div>
            <div className="font-semibold text-amber-700 dark:text-amber-300">{fmtW(ch.noisePowerW)}</div>
          </div>
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-2.5">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">Total RX (Signal + Noise)</div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">{fmtW(rxTotalSigPlusNoiseW)}</div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <PlotlyChart
            height={215}
            data={[
              {
                x: chBeforeAfter.wave.tMs,
                y: chBeforeAfter.wave.a1,
                type: 'scatter',
                mode: 'lines',
                name: 'TX s_tx(t)',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.5 },
              },
            ]}
            layout={{
              title: { text: '1. Before Channel: TX Input s_tx(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
          <PlotlyChart
            height={215}
            data={[
              {
                x: chBeforeAfter.wave.tMs,
                y: chBeforeAfter.wave.a2,
                type: 'scatter',
                mode: 'lines',
                name: 'RX r(t)',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.5 },
              },
            ]}
            layout={{
              title: { text: '2. After Channel: RX Output r(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
          <PlotlyChart
            height={215}
            data={[
              {
                x: chBeforeAfter.wave.tMs,
                y: chBeforeAfter.wave.a3,
                type: 'scatter',
                mode: 'lines',
                name: 'Diff r(t) − s_tx(t)',
                line: { color: SIGNAL_COLORS.noise, width: 1.4 },
              },
            ]}
            layout={{
              title: { text: '3. Difference Waveform r(t) − s_tx(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Delta (V)' } },
            }}
          />
        </div>

        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          <PlotlyChart
            height={215}
            data={[
              {
                x: chBeforeAfter.sTx.f,
                y: chBeforeAfter.sTx.y,
                type: 'scatter',
                mode: 'lines',
                name: '|S_tx(f)|',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.8 },
              },
            ]}
            layout={{
              title: { text: '4. Before Channel: TX Spectrum |S_tx(f)|' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [chBeforeAfter.specLo, chBeforeAfter.specHi] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
          <PlotlyChart
            height={215}
            data={[
              {
                x: chBeforeAfter.sRx.f,
                y: chBeforeAfter.sRx.y,
                type: 'scatter',
                mode: 'lines',
                name: '|R(f)|',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.8 },
              },
            ]}
            layout={{
              title: { text: '5. After Channel: RX Spectrum |R(f)|' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [chBeforeAfter.specLo, chBeforeAfter.specHi] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>
      </div>

      {/* Cumulative Sequential Impairment Breakdown */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
          <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
          <span>Sequential Channel Step Breakdown (Waveform &amp; Spectrum After Each Active Step)</span>
        </div>

        <ExpandableDspBlock
          stepLabel="CH-A"
          title="Step A: Path Gain / Attenuation"
          subtitle="Applies multiplicative channel propagation gain g directly to Stage 1 TX output s_tx(t)"
          equation={`y_gain(t) = ${ch.effectiveGain.toFixed(2)} · s_tx(t)`}
          parameterChips={[{ label: 'g', value: `${ch.effectiveGain.toFixed(2)}×` }]}
          tSec={stage3.tInternal}
          inputWave={stage3.inputSignal}
          outputWave={ch.afterGainSignal}
          inputLabel="Channel Input"
          outputLabel="After Gain"
          inputSpectrum={stage3.spectra.input}
          outputSpectrum={stage3.spectra.afterGain}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.input}
          outputStats={stage3.stats.afterGain}
          defaultExpanded
        />

        <ExpandableDspBlock
          stepLabel="CH-B"
          title="Step B: Channel Bandwidth Limit"
          subtitle="Passband spectral shaping centered at fc (bypasses cleanly in Ideal mode)"
          equation={
            Number.isFinite(ch.effectiveBandwidthHz)
              ? `Passband |f - fc| ≤ ${(ch.effectiveBandwidthHz * 0.5).toFixed(0)} Hz`
              : 'Unlimited Bandwidth (Bypassed)'
          }
          parameterChips={[
            {
              label: 'BW',
              value: Number.isFinite(ch.effectiveBandwidthHz)
                ? `${ch.effectiveBandwidthHz.toFixed(0)} Hz`
                : 'Unlimited',
            },
          ]}
          tSec={stage3.tInternal}
          inputWave={ch.afterGainSignal}
          outputWave={ch.afterBandwidthSignal}
          inputLabel="After Gain"
          outputLabel="After BW Filter"
          inputSpectrum={stage3.spectra.afterGain}
          outputSpectrum={stage3.spectra.afterBandwidth}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.afterGain}
          outputStats={stage3.stats.afterBandwidth}
        />

        <ExpandableDspBlock
          stepLabel="CH-C"
          title="Step C: Phase Distortion & Frequency-Selective Response"
          subtitle="Applies carrier phase rotation φ_ch plus optional multipath spectral tilt and notch"
          equation={`Δφ_ch = ${ch.phaseDistortionDeg.toFixed(1)}°`}
          parameterChips={[
            { label: 'Phase', value: `${ch.phaseDistortionDeg.toFixed(0)}°` },
            {
              label: 'Freq-Sel',
              value: config.channel.freqSelectiveEnabled ? 'Active' : 'Off',
            },
          ]}
          tSec={stage3.tInternal}
          inputWave={ch.afterBandwidthSignal}
          outputWave={ch.afterPhaseSignal}
          inputLabel="After BW"
          outputLabel="After Phase/Fading"
          inputSpectrum={stage3.spectra.afterBandwidth}
          outputSpectrum={stage3.spectra.afterPhase}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.afterBandwidth}
          outputStats={stage3.stats.afterPhase}
        />

        <ExpandableDspBlock
          stepLabel="CH-D"
          title="Step D: Additive White Gaussian Noise (AWGN)"
          subtitle="Adds calibrated broadband Gaussian noise per SNR(dB) or explicit noise power P_awgn"
          equation={`P_awgn = ${ch.awgnPowerW.toExponential(3)} W`}
          parameterChips={[
            { label: 'AWGN', value: `${ch.awgnPowerW.toFixed(4)} W` },
          ]}
          tSec={stage3.tInternal}
          inputWave={ch.afterPhaseSignal}
          outputWave={ch.afterAwgnSignal}
          inputLabel="Clean Impaired"
          outputLabel="+ AWGN"
          inputSpectrum={stage3.spectra.afterPhase}
          outputSpectrum={stage3.spectra.afterAwgn}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.afterPhase}
          outputStats={stage3.stats.afterAwgn}
        />

        <ExpandableDspBlock
          stepLabel="CH-E"
          title="Step E: Physical Thermal Noise (N = k·T·B)"
          subtitle="Boltzmann thermal noise scaled by temperature T (K), noise bandwidth B (Hz), and preamp gain"
          equation={`N_theo = kTB = ${ch.thermalTheoreticalPowerW.toExponential(2)} W | Scaled = ${ch.thermalNoisePowerW.toFixed(4)} W`}
          parameterChips={[
            { label: 'T', value: `${config.channel.temperatureK ?? 290} K` },
            { label: 'kTB Power', value: `${ch.thermalNoisePowerW.toFixed(4)} W` },
          ]}
          tSec={stage3.tInternal}
          inputWave={ch.afterAwgnSignal}
          outputWave={ch.afterThermalSignal}
          inputLabel="+ AWGN"
          outputLabel="+ Thermal"
          inputSpectrum={stage3.spectra.afterAwgn}
          outputSpectrum={stage3.spectra.afterThermal}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.afterAwgn}
          outputStats={stage3.stats.afterThermal}
        />

        <ExpandableDspBlock
          stepLabel="CH-F"
          title="Step F: Impulse Noise Bursts"
          subtitle="Poisson random switching spikes with configurable amplitude, arrival rate, and burst width"
          equation={`P_impulse = ${ch.impulsePowerW.toFixed(4)} W`}
          parameterChips={[
            { label: 'Imp Power', value: `${ch.impulsePowerW.toFixed(4)} W` },
          ]}
          tSec={stage3.tInternal}
          inputWave={ch.afterThermalSignal}
          outputWave={ch.afterImpulseSignal}
          inputLabel="+ Thermal"
          outputLabel="+ Impulse"
          inputSpectrum={stage3.spectra.afterThermal}
          outputSpectrum={stage3.spectra.afterImpulse}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.afterThermal}
          outputStats={stage3.stats.afterImpulse}
        />

        <ExpandableDspBlock
          stepLabel="CH-G"
          title="Step G: Narrowband Sinusoidal Interference (Final Channel Output)"
          subtitle="Adds co-channel or adjacent sinusoidal tone A_int·cos(2π f_int t + φ_int) exiting to Receiver"
          equation={`P_nb = ${ch.interferencePowerW.toFixed(4)} W | f_int=${config.channel.narrowbandFreqHz ?? fc} Hz, φ=${config.channel.narrowbandPhaseDeg ?? 0}°`}
          parameterChips={[
            { label: 'NB Power', value: `${ch.interferencePowerW.toFixed(4)} W` },
            { label: 'Output SNR', value: Number.isFinite(ch.outputSnrDb) ? `${ch.outputSnrDb.toFixed(2)} dB` : '∞' },
          ]}
          tSec={stage3.tInternal}
          inputWave={ch.afterImpulseSignal}
          outputWave={ch.received}
          inputLabel="+ Impulse"
          outputLabel="Final RX Input"
          inputSpectrum={stage3.spectra.afterImpulse}
          outputSpectrum={stage3.spectra.finalOutput}
          spectrumMaxHz={specSpanMax}
          inputStats={stage3.stats.afterImpulse}
          outputStats={stage3.stats.finalOutput}
        />
      </div>
    </div>
  );
}

// =========================================================================
// STAGE 4A PANEL: PHYSICAL ENVELOPE DETECTOR (R, C, V_gamma)
// =========================================================================

export function AmEnvelopeReceiverPanel({
  stage1,
  envResult,
  inputSource,
  audioData,
  origAudioUrl,
  recAudioUrl,
  fullAudioResult,
  fullAudioProgress,
  fullAudioError,
  videoFrames,
  selectedFrameIdx,
  onFrameIdxChange,
  extractionMode,
  scanPosition,
  roiX,
  roiY,
  roiRadius,
  videoComponent,
  fullVideoResult,
  fullVideoProgress,
  fullVideoError,
  videoRecAudioUrl,
}: {
  stage1: AmTransmitterStageResult;
  envResult: AmEnvelopeReceiverStageResult;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  origAudioUrl: string | null;
  recAudioUrl: string | null;
  fullAudioResult: FullAudioSuperhetResult | null;
  fullAudioProgress: { pct: number; detail: string } | null;
  fullAudioError: string | null;
  videoFrames: ExtractedVideoFrameData[];
  selectedFrameIdx: number;
  onFrameIdxChange: (idx: number) => void;
  extractionMode: VideoExtractionMode;
  scanPosition: number;
  roiX: number;
  roiY: number;
  roiRadius: number;
  videoComponent: VideoComponentChoice;
  fullVideoResult: FullVideoSuperhetResult | null;
  fullVideoProgress: { pct: number; detail: string } | null;
  fullVideoError: string | null;
  videoRecAudioUrl: string | null;
}) {
  const waveIn = useMemo(
    () =>
      decimateTwoArrays(
        envResult.tInternal,
        envResult.receivedInput,
        undefined,
        undefined,
        1300
      ),
    [envResult.tInternal, envResult.receivedInput]
  );

  const waveA = useMemo(
    () =>
      decimateTwoArrays(
        envResult.tInternal,
        envResult.conditionedInput,
        envResult.rectified,
        envResult.envelopeCapOut,
        1300
      ),
    [envResult]
  );

  const envIntervals = useMemo(() => {
    const N = Math.min(
      envResult.tInternal.length,
      envResult.diodeConductingMask.length,
      envResult.capacitorChargingMask.length
    );
    const maxPts = 1300;
    const step = N <= maxPts ? 1 : (N - 1) / (maxPts - 1);
    const count = N <= maxPts ? N : maxPts;
    const tCharge: number[] = [];
    const yCharge: number[] = [];
    const tDecay: number[] = [];
    const yDecay: number[] = [];
    const tCond: number[] = [];
    const yCond: number[] = [];

    for (let k = 0; k < count; k++) {
      const i = N <= maxPts ? k : Math.round(k * step);
      const tMs = envResult.tInternal[i] * 1000;
      const capV = envResult.envelopeCapOut[i];
      if (envResult.capacitorChargingMask[i]) {
        tCharge.push(tMs);
        yCharge.push(capV);
      } else {
        tDecay.push(tMs);
        yDecay.push(capV);
      }
      if (envResult.diodeConductingMask[i]) {
        tCond.push(tMs);
        yCond.push(envResult.conditionedInput[i]);
      }
    }
    return { tCharge, yCharge, tDecay, yDecay, tCond, yCond };
  }, [envResult]);

  const waveB = useMemo(
    () =>
      decimateTwoArrays(
        envResult.tInternal,
        stage1.message,
        envResult.recoveredMessage,
        undefined,
        1300
      ),
    [envResult.tInternal, envResult.recoveredMessage, stage1.message]
  );

  const specMaxRf = Math.min(envResult.fsInternal * 0.48, Math.max(stage1.rfBpfHighHz * 1.8, 1200));
  const specMaxBb = Math.min(envResult.fsInternal * 0.48, Math.max(envResult.lpfCutoffHz * 3.5, 250));

  const condTone =
    envResult.rcCondition === 'optimal'
      ? 'border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-950 dark:text-emerald-100'
      : envResult.rcCondition === 'carrier-ripple'
        ? 'border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 text-amber-950 dark:text-amber-100'
        : 'border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 text-rose-950 dark:text-rose-100';

  return (
    <div className="space-y-4">
      {inputSource === 'audio' && (
        <FullAudioPlayersCard
          audioData={audioData}
          origUrl={origAudioUrl}
          recUrl={recAudioUrl}
          fullResult={fullAudioResult}
          progress={fullAudioProgress}
          error={fullAudioError}
        />
      )}

      {inputSource === 'video' && videoFrames.length > 0 && (
        <SynchronizedVideoComparisonPlayer
          frames={videoFrames}
          fullResult={fullVideoResult}
          progress={fullVideoProgress}
          error={fullVideoError}
          selectedFrameIdx={selectedFrameIdx}
          onFrameIdxChange={onFrameIdxChange}
          extractionMode={extractionMode}
          scanPosition={scanPosition}
          roiX={roiX}
          roiY={roiY}
          roiRadius={roiRadius}
          videoComponent={videoComponent}
          recAudioUrl={videoRecAudioUrl}
        />
      )}

      <div className={`rounded-lg border p-4 space-y-2.5 ${condTone}`}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4" />
            <h2 className="text-sm font-semibold">
              Stage 4 — Physical Diode-RC Envelope Detector (Half-Wave Rectifier + R·C + LPF)
            </h2>
          </div>
          <span className="rounded bg-white/85 dark:bg-[#131C2E]/90 px-2.5 py-0.5 font-mono text-[11px] font-bold">
            τ = R·C = {envResult.tauMs.toFixed(2)} ms · Vγ = {envResult.diodeThresholdV.toFixed(2)} V
          </span>
        </div>

        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-5 font-mono text-[11px] tabular-nums">
          <div className="rounded bg-white/85 dark:bg-[#131C2E]/90 p-2">
            <div className="text-[10px] opacity-75">Resistance R</div>
            <div className="font-bold">{envResult.rOhms.toLocaleString()} Ω</div>
          </div>
          <div className="rounded bg-white/85 dark:bg-[#131C2E]/90 p-2">
            <div className="text-[10px] opacity-75">Capacitance C</div>
            <div className="font-bold">{envResult.cMicroFarads.toFixed(3)} µF</div>
          </div>
          <div className="rounded bg-white/85 dark:bg-[#131C2E]/90 p-2">
            <div className="text-[10px] opacity-75">Time Constant τ = R·C</div>
            <div className="font-bold">{envResult.tauMs.toFixed(3)} ms</div>
          </div>
          <div className="rounded bg-white/85 dark:bg-[#131C2E]/90 p-2">
            <div className="text-[10px] opacity-75">Diode Threshold Vγ</div>
            <div className="font-bold">{envResult.diodeThresholdV.toFixed(2)} V</div>
          </div>
          <div className="rounded bg-white/85 dark:bg-[#131C2E]/90 p-2">
            <div className="text-[10px] opacity-75">Ideal τ Window</div>
            <div className="font-bold">
              {envResult.idealTauRangeMs[0].toFixed(2)}–{envResult.idealTauRangeMs[1].toFixed(2)} ms
            </div>
          </div>
        </div>

        <p className="text-xs leading-relaxed opacity-90">{envResult.rcDiagnosticText}</p>
      </div>

      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
        <PlotlyChart
          height={220}
          data={[
            {
              x: waveIn.tMs,
              y: waveIn.a1,
              type: 'scatter',
              mode: 'lines',
              name: 'Channel Output r(t) [Receiver Input]',
              line: { color: SIGNAL_COLORS.channelOutput, width: 1.6 },
            },
          ]}
          layout={{
            title: { text: 'Receiver Input Waveform r(t) (From Communication Channel)' },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Voltage (V)' } },
          }}
        />
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-slate-600 dark:text-slate-300 px-1">
            <span>Diode Conduction Duty: <strong>{envResult.diodeConductionPct.toFixed(1)}%</strong> (Cutoff {(100 - envResult.diodeConductionPct).toFixed(1)}%)</span>
            <span>LPF Cutoff: <strong>{envResult.lpfCutoffHz} Hz</strong> ({envResult.lpfOrder}-pole)</span>
          </div>
          <PlotlyChart
            height={275}
            data={[
              {
                x: waveA.tMs,
                y: waveA.a1,
                type: 'scatter',
                mode: 'lines',
                name: 'Received AM Input (AGC Conditioned)',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.1 },
              },
              {
                x: envIntervals.tCond,
                y: envIntervals.yCond,
                type: 'scatter',
                mode: 'markers',
                name: `Diode Conducting (v > ${envResult.diodeThresholdV.toFixed(2)}V)`,
                marker: { color: '#7c3aed', size: 3.5 },
              },
              {
                x: waveA.tMs,
                y: waveA.a3,
                type: 'scatter',
                mode: 'lines',
                name: `RC Envelope (τ=${envResult.tauMs.toFixed(2)} ms)`,
                line: { color: '#dc2626', width: 2 },
              },
              {
                x: envIntervals.tCharge,
                y: envIntervals.yCharge,
                type: 'scatter',
                mode: 'markers',
                name: 'Capacitor Charging',
                marker: { color: '#059669', size: 4 },
              },
              {
                x: envIntervals.tDecay,
                y: envIntervals.yDecay,
                type: 'scatter',
                mode: 'markers',
                name: 'Exponential RC Decay',
                marker: { color: '#ea580c', size: 3 },
              },
            ]}
            layout={{
              title: { text: 'Diode Conduction vs. Cutoff & Capacitor Charge vs. Decay' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
              shapes: [
                {
                  type: 'line',
                  x0: waveA.tMs[0] ?? 0,
                  x1: waveA.tMs[waveA.tMs.length - 1] ?? 1,
                  y0: envResult.diodeThresholdV,
                  y1: envResult.diodeThresholdV,
                  line: { color: '#ea580c', width: 1.2, dash: 'dot' },
                },
              ],
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 shadow-[var(--card-shadow)]">
          <PlotlyChart
            height={275}
            data={[
              {
                x: waveB.tMs,
                y: waveB.a1,
                type: 'scatter',
                mode: 'lines',
                name: 'Original Message m(t)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 2 },
              },
              {
                x: waveB.tMs,
                y: waveB.a2,
                type: 'scatter',
                mode: 'lines',
                name: `Filtered Recovered m̂(t) (LPF ${envResult.lpfCutoffHz} Hz)`,
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.9, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Original Message vs. Envelope Detector Final Output' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>
      </div>

      {/* Expandable Envelope Detector Blocks */}
      <div className="space-y-2.5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
          <Layers className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400" />
          <span>Expandable Envelope Detector Block-Level Inspection</span>
        </div>

        <ExpandableDspBlock
          stepLabel="ENV-1"
          title="Diode Half-Wave Rectifier"
          subtitle="Conducts only when carrier input exceeds diode forward voltage drop Vγ"
          equation={`v_rect(t) = max(0, v_in(t) − ${envResult.diodeThresholdV.toFixed(2)} V)`}
          parameterChips={[{ label: 'Vγ', value: `${envResult.diodeThresholdV.toFixed(2)} V` }]}
          tSec={envResult.tInternal}
          inputWave={envResult.conditionedInput}
          outputWave={envResult.rectified}
          inputLabel="RX RF Input"
          outputLabel="Rectified v_rect(t)"
          inputSpectrum={envResult.spectra.input}
          outputSpectrum={envResult.spectra.rectified}
          spectrumMaxHz={specMaxRf}
          inputStats={envResult.stats.input}
          outputStats={envResult.stats.rectified}
        />

        <ExpandableDspBlock
          stepLabel="ENV-2"
          title="RC Capacitor Envelope Filter"
          subtitle="Tracks positive peaks with exponential decay τ = R·C between RF carrier cycles"
          equation={`τ = ${envResult.rOhms} Ω × ${envResult.cMicroFarads} µF = ${envResult.tauMs.toFixed(3)} ms`}
          parameterChips={[
            { label: 'R', value: `${envResult.rOhms} Ω` },
            { label: 'C', value: `${envResult.cMicroFarads} µF` },
            { label: 'τ', value: `${envResult.tauMs.toFixed(2)} ms` },
          ]}
          tSec={envResult.tInternal}
          inputWave={envResult.rectified}
          outputWave={envResult.envelopeCapOut}
          inputLabel="Rectified"
          outputLabel="RC Envelope"
          inputSpectrum={envResult.spectra.rectified}
          outputSpectrum={envResult.spectra.envelopeCap}
          spectrumMaxHz={specMaxRf}
          inputStats={envResult.stats.rectified}
          outputStats={envResult.stats.envelopeCap}
        />

        <ExpandableDspBlock
          stepLabel="ENV-3"
          title="Baseband LPF & DC Restoration"
          subtitle="Strips carrier ripple and DC offset to recover zero-centered baseband message"
          equation={`Butterworth Order ${envResult.lpfOrder}, fc = ${envResult.lpfCutoffHz} Hz`}
          parameterChips={[
            { label: 'Cutoff', value: `${envResult.lpfCutoffHz} Hz` },
            { label: 'Order', value: `${envResult.lpfOrder}-pole` },
          ]}
          tSec={envResult.tInternal}
          inputWave={envResult.envelopeCapOut}
          outputWave={envResult.recoveredMessage}
          inputLabel="RC Envelope"
          outputLabel="Recovered m̂(t)"
          inputSpectrum={envResult.spectra.envelopeCap}
          outputSpectrum={envResult.spectra.recovered}
          spectrumMaxHz={specMaxBb}
          inputStats={envResult.stats.envelopeCap}
          outputStats={envResult.stats.recovered}
        />
      </div>
    </div>
  );
}

// =========================================================================
// SIDE-BY-SIDE RECEIVER COMPARISON: ENVELOPE DETECTOR VS. 9-STAGE SUPERHET
// =========================================================================

export function AmReceiverComparisonPanel({
  stage1,
  stage3,
  config,
}: {
  stage1: AmTransmitterStageResult;
  stage3: AmChannelStageResult;
  config: AmEndToEndConfig;
}) {
  const comparison = useMemo(
    () => runAmEnvelopeVsSuperhetComparison(stage1, stage3, config),
    [stage1, stage3, config]
  );

  const waveView = useMemo(
    () =>
      decimateTwoArrays(
        comparison.tInternal,
        comparison.originalMessage,
        comparison.envelope.recoveredMessage,
        comparison.superhet.recoveredMessage,
        1100
      ),
    [comparison]
  );

  const diffView = useMemo(
    () =>
      decimateTwoArrays(
        comparison.tInternal,
        comparison.differenceWaveform,
        undefined,
        undefined,
        1100
      ),
    [comparison]
  );

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-4 shadow-[var(--card-shadow)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-slate-700/50 pb-3">
        <div>
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Side-by-Side Receiver Comparison: Envelope Detector vs. 9-Stage Superheterodyne
            </h3>
          </div>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            Both receivers process the exact same Stage 1 TX + Stage 3 Channel output r(t) simultaneously.
          </p>
        </div>
        <span className="rounded-full border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-3 py-1 font-mono text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 tabular-nums">
          ΔSNR = {comparison.snrAdvantageSuperhetDb >= 0 ? '+' : ''}
          {comparison.snrAdvantageSuperhetDb.toFixed(2)} dB (Superhet − Env)
        </span>
      </div>

      <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-3.5 py-2.5 text-xs text-slate-700 dark:text-slate-300">
        {comparison.summaryNote}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-xs font-mono tabular-nums">
          <thead className="bg-slate-50 dark:bg-[#162033] text-[10px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <tr>
              <th className="px-3 py-2">Receiver Architecture</th>
              <th className="px-3 py-2 text-right">Output SNR</th>
              <th className="px-3 py-2 text-right">Correlation ρ</th>
              <th className="px-3 py-2 text-right">RMSE</th>
              <th className="px-3 py-2 text-right">Peak Error</th>
              <th className="px-3 py-2 text-right">Key Characteristics</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200/70 dark:divide-slate-700/50">
            <tr>
              <td className="px-3 py-2 font-sans font-semibold text-slate-900 dark:text-slate-100">
                {comparison.envelope.label}
              </td>
              <td className="px-3 py-2 text-right font-semibold">{comparison.envelope.outputSnrDb.toFixed(2)} dB</td>
              <td className="px-3 py-2 text-right font-semibold">{comparison.envelope.correlation.toFixed(4)}</td>
              <td className="px-3 py-2 text-right">{comparison.envelope.rmseV.toFixed(4)} V</td>
              <td className="px-3 py-2 text-right">{comparison.envelope.peakAbsErrorV.toFixed(4)} V</td>
              <td className="px-3 py-2 text-right text-slate-500 dark:text-slate-400">
                RC: {comparison.envelope.rcCondition} · Diode {comparison.envelope.diodeConductionPct.toFixed(0)}%
              </td>
            </tr>
            <tr>
              <td className="px-3 py-2 font-sans font-semibold text-slate-900 dark:text-slate-100">
                {comparison.superhet.label}
              </td>
              <td className="px-3 py-2 text-right font-semibold text-emerald-700 dark:text-emerald-300">
                {comparison.superhet.outputSnrDb.toFixed(2)} dB
              </td>
              <td className="px-3 py-2 text-right font-semibold text-emerald-700 dark:text-emerald-300">
                {comparison.superhet.correlation.toFixed(4)}
              </td>
              <td className="px-3 py-2 text-right">{comparison.superhet.rmseV.toFixed(4)} V</td>
              <td className="px-3 py-2 text-right">{comparison.superhet.peakAbsErrorV.toFixed(4)} V</td>
              <td className="px-3 py-2 text-right text-slate-500 dark:text-slate-400">
                Friis NF {comparison.superhet.cascadedNoiseFigureDb.toFixed(2)} dB · Sens {comparison.superhet.thermalSensitivityDbm.toFixed(1)} dBm
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <PlotlyChart
          height={265}
          data={[
            {
              x: waveView.tMs,
              y: waveView.a1,
              type: 'scatter',
              mode: 'lines',
              name: 'Original m(t)',
              line: { color: SIGNAL_COLORS.originalMessage, width: 1.9 },
            },
            {
              x: waveView.tMs,
              y: waveView.a2,
              type: 'scatter',
              mode: 'lines',
              name: 'Envelope Detector m̂(t)',
              line: { color: '#ea580c', width: 1.5, dash: 'dash' },
            },
            {
              x: waveView.tMs,
              y: waveView.a3,
              type: 'scatter',
              mode: 'lines',
              name: '9-Stage Superhet m̂(t)',
              line: { color: '#059669', width: 1.8 },
            },
          ]}
          layout={{
            title: { text: 'Overlaid Recovered Message: Envelope vs. 9-Stage Superheterodyne' },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
        />
        <PlotlyChart
          height={265}
          data={[
            {
              x: diffView.tMs,
              y: diffView.a1,
              type: 'scatter',
              mode: 'lines',
              name: 'Superhet m̂(t) − Envelope m̂(t)',
              line: { color: '#7c3aed', width: 1.6 },
            },
          ]}
          layout={{
            title: { text: 'Receiver Discrepancy Waveform (Superheterodyne − Envelope)' },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Voltage Difference (V)' } },
          }}
        />
      </div>
    </div>
  );
}
