import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  GitCompare,
  Layers,
  Lock,
  Radio,
  Unlock,
} from 'lucide-react';
import type { Data } from 'plotly.js';
import { ChannelAnalysisPanel } from './ChannelAnalysisPanel';
import { ExpandableDspBlock } from './ExpandableDspBlock';
import {
  FullAudioPlayersCard,
  MultimediaPerformanceSection,
  SynchronizedVideoComparisonPlayer,
} from './MultimediaSuperhetPanel';
import { PlotlyChart } from './PlotlyChart';
import type {
  AudioChannelChoice,
  ExtractedVideoFrameData,
  MultiChannelAudioData,
  VideoComponentChoice,
  VideoExtractionMode,
} from '../dsp/mediaInputs';
import { SIGNAL_COLORS, SIGNAL_FILLS } from '../dsp/signalColors';
import type { SsbScParams, SsbScResult } from '../dsp/ssbSc';
import type {
  FullAudioSuperhetResult,
  FullVideoSuperhetResult,
} from '../dsp/superhetMedia';

function decimateMulti(
  t: Float64Array,
  arrays: Float64Array[],
  maxPts = 1200
): { tMs: number[]; cols: number[][] } {
  const N = t.length;
  if (N === 0) return { tMs: [], cols: arrays.map(() => []) };
  const idxs: number[] = [];
  if (N <= maxPts) {
    for (let i = 0; i < N; i++) idxs.push(i);
  } else {
    const step = (N - 1) / (maxPts - 1);
    for (let i = 0; i < maxPts; i++) idxs.push(Math.round(i * step));
  }
  return {
    tMs: idxs.map((i) => t[i] * 1000),
    cols: arrays.map((arr) => idxs.map((i) => arr[i] ?? 0)),
  };
}

function sliceSpec(
  freqs: ArrayLike<number>,
  vals: ArrayLike<number>,
  fMaxHz: number,
  fMinHz = -Infinity,
  maxPts = 1100
) {
  const f: number[] = [];
  const y: number[] = [];
  const N = Math.min(freqs.length, vals.length);
  const stride = N > maxPts ? Math.ceil(N / maxPts) : 1;
  for (let i = 0; i < N; i += stride) {
    const fv = freqs[i];
    if (fv >= fMinHz && fv <= fMaxHz) {
      f.push(fv);
      y.push(vals[i]);
    }
  }
  return { f, y };
}

function fmtPower(w: number): string {
  if (!Number.isFinite(w)) return '0.000 W';
  if (Math.abs(w) < 1e-5 && w > 0) return `${w.toExponential(2)} W`;
  if (Math.abs(w) < 1e-3 && w > 0) return `${(w * 1000).toFixed(3)} mW`;
  return `${w.toFixed(4)} W`;
}

export function SsbTransmitterStagePanel({
  params,
  sim,
  inputSource,
  audioChannel,
  extractionMode,
  videoComponent,
}: {
  params: SsbScParams;
  sim: SsbScResult;
  inputSource: 'math' | 'audio' | 'video';
  audioChannel: AudioChannelChoice;
  extractionMode: VideoExtractionMode;
  videoComponent: VideoComponentChoice;
}) {
  const [showCarrier, setShowCarrier] = useState(false);
  const [showDsbOverlay, setShowDsbOverlay] = useState(true);
  const [zoomRf, setZoomRf] = useState(true);
  const [spectrumDomain, setSpectrumDomain] = useState<'double' | 'single'>('single');
  const [specScale, setSpecScale] = useState<'linear' | 'db'>('linear');
  const [expandAllBlocks, setExpandAllBlocks] = useState(false);

  const fc = sim.metrics.carrierFrequencyHz;
  const W = sim.metrics.messageBandwidthHz;
  const fs = sim.metrics.sampleRateHz;

  const maxPtsSamples =
    zoomRf && fc > 1500
      ? Math.min(sim.t.length, Math.max(256, Math.round(fs * (inputSource === 'math' ? 0.012 : 0.005))))
      : sim.t.length;

  const waveView = useMemo(() => {
    const subT = sim.t.subarray(0, maxPtsSamples);
    return decimateMulti(
      subT,
      [
        sim.transmitted.subarray(0, maxPtsSamples),
        sim.message.subarray(0, maxPtsSamples),
        sim.hilbertMessage.subarray(0, maxPtsSamples),
        sim.dsbSignal.subarray(0, maxPtsSamples),
        sim.carrierInPhase.subarray(0, maxPtsSamples),
        sim.inPhaseBranch.subarray(0, maxPtsSamples),
        sim.quadratureBranch.subarray(0, maxPtsSamples),
        sim.pilotSignal.subarray(0, maxPtsSamples),
      ],
      1200
    );
  }, [
    sim.t,
    sim.transmitted,
    sim.message,
    sim.hilbertMessage,
    sim.dsbSignal,
    sim.carrierInPhase,
    sim.inPhaseBranch,
    sim.quadratureBranch,
    sim.pilotSignal,
    maxPtsSamples,
  ]);

  const txWaveTraces = useMemo<Data[]>(() => {
    const traces: Data[] = [
      {
        x: waveView.tMs,
        y: waveView.cols[0],
        type: 'scatter',
        mode: 'lines',
        name: `Transmitted SSB-${params.sideband}${params.pilotEnabled ? ' + Pilot' : ''}`,
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.75 },
      },
      {
        x: waveView.tMs,
        y: waveView.cols[1],
        type: 'scatter',
        mode: 'lines',
        name: 'Message m(t)',
        line: { color: SIGNAL_COLORS.originalMessage, width: 1.9 },
      },
    ];
    if (showCarrier) {
      traces.push({
        x: waveView.tMs,
        y: waveView.cols[4],
        type: 'scatter',
        mode: 'lines',
        name: 'Carrier cos(ω_ct + φ_c)',
        line: { color: SIGNAL_COLORS.localOscillator, width: 1.0, dash: 'dot' },
      });
    }
    if (params.pilotEnabled) {
      traces.push({
        x: waveView.tMs,
        y: waveView.cols[7],
        type: 'scatter',
        mode: 'lines',
        name: 'Pilot Carrier',
        line: { color: '#d97706', width: 1.1, dash: 'dash' },
      });
    }
    return traces;
  }, [waveView, params.sideband, params.pilotEnabled, showCarrier]);

  const specMaxRf = Math.min(fs * 0.48, fc + Math.max(W * 2.2, params.bpfBandwidthHz * 1.4, 2400));
  const specMinRf = spectrumDomain === 'double' ? -specMaxRf : Math.max(0, fc - Math.max(W * 2.2, params.bpfBandwidthHz * 1.4, 2400));

  const txSpecTraces = useMemo<Data[]>(() => {
    const pickSpec = (spec: typeof sim.spectrumTransmitted) => {
      const fRaw = spectrumDomain === 'double' ? spec.freqsDouble : spec.freqsSingle;
      const yRaw =
        specScale === 'db'
          ? spectrumDomain === 'double'
            ? Array.from(spec.ampDouble, (v) => 20 * Math.log10(Math.max(1e-6, v)))
            : spec.dbSingle
          : spectrumDomain === 'double'
            ? spec.ampDouble
            : spec.ampSingle;
      return sliceSpec(fRaw, yRaw, specMaxRf, specMinRf);
    };
    const ssbS = pickSpec(sim.spectrumTransmitted);
    const traces: Data[] = [];
    if (showDsbOverlay) {
      const dsbS = pickSpec(sim.spectrumDsb);
      traces.push({
        x: dsbS.f,
        y: dsbS.y,
        type: 'scatter',
        mode: 'lines',
        name: 'DSB-SC Reference |S_DSB(f)| (BW=2W)',
        line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.4, dash: 'dot' },
      });
    }
    traces.push({
      x: ssbS.f,
      y: ssbS.y,
      type: 'scatter',
      mode: 'lines',
      name: `SSB-${params.sideband} |S_SSB(f)| (BW=W)`,
      line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.0 },
      fill: specScale === 'linear' ? 'tozeroy' : undefined,
      fillcolor: specScale === 'linear' ? SIGNAL_FILLS.transmittedSignal : undefined,
    });
    return traces;
  }, [sim.spectrumTransmitted, sim.spectrumDsb, spectrumDomain, specScale, specMaxRf, specMinRf, showDsbOverlay, params.sideband]);

  const bpfOverlayTraces = useMemo<Data[]>(() => {
    const fMin = Math.max(0, fc - Math.max(W * 2, params.bpfBandwidthHz * 1.3, 1800));
    const fMax = Math.min(fs * 0.48, fc + Math.max(W * 2, params.bpfBandwidthHz * 1.3, 1800));
    const dsbSlice = sliceSpec(sim.spectrumDsb.freqsSingle, sim.spectrumDsb.ampSingle, fMax, fMin);
    const ssbSlice = sliceSpec(sim.spectrumTransmitted.freqsSingle, sim.spectrumTransmitted.ampSingle, fMax, fMin);

    let maxDsb = 1e-6;
    for (const v of dsbSlice.y) if (v > maxDsb) maxDsb = v;
    const hSlice = sliceSpec(sim.filterResponseFreqs, sim.filterResponseMag, fMax, fMin);

    return [
      {
        x: dsbSlice.f,
        y: dsbSlice.y,
        type: 'scatter',
        mode: 'lines',
        name: 'Pre-Filter DSB-SC |S_DSB(f)|',
        line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.4, dash: 'dot' },
      },
      {
        x: ssbSlice.f,
        y: ssbSlice.y,
        type: 'scatter',
        mode: 'lines',
        name: `Filtered SSB-${params.sideband} |S_SSB(f)|`,
        line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.0 },
      },
      {
        x: hSlice.f,
        y: hSlice.y.map((v) => v * maxDsb),
        type: 'scatter',
        mode: 'lines',
        name: `BPF |H_BPF(f)| (${sim.metrics.bpfTypeUsed.toUpperCase()}, scaled)`,
        line: { color: '#d97706', width: 1.8, dash: 'dash' },
      },
    ];
  }, [sim.spectrumDsb, sim.spectrumTransmitted, sim.filterResponseFreqs, sim.filterResponseMag, sim.metrics.bpfTypeUsed, fc, W, fs, params.bpfBandwidthHz, params.sideband]);

  const txBlockMaxHz = Math.min(fs * 0.48, fc + Math.max(W * 2, 2400));

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-blue-600" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Stage 1 — SSB-SC Transmitter ({params.method === 'filtering' ? 'Filter Method' : 'Phase-Shift / Hilbert Method'} · {params.sideband})
              </h2>
              <p className="text-xs text-slate-500">
                {inputSource === 'math'
                  ? `Math message (${params.messageWaveform}) -> Gain staging -> ${params.method === 'filtering' ? `${sim.metrics.bpfTypeUsed.toUpperCase()} Bandpass Filter` : `${sim.metrics.hilbertModeUsed === 'fir-hilbert' ? 'FIR Hilbert' : 'Analytic Hilbert'} + I/Q Combiner`}${params.pilotEnabled ? ' + Low-Level Pilot' : ''}`
                  : inputSource === 'audio'
                    ? `Audio source (${audioChannel}) -> Gain staging -> ${params.sideband} Modulator`
                    : `Video source (${extractionMode}/${videoComponent}) -> Gain staging -> ${params.sideband} Modulator`}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-800">
              B_SSB = {sim.metrics.ssbBandwidthHz.toFixed(0)} Hz (50% vs DSB)
            </span>
            <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-800">
              Supp = {sim.metrics.sidebandSuppressionDb.toFixed(1)} dB
            </span>
            {params.pilotEnabled && (
              <span className="rounded border border-amber-200 bg-amber-50 px-2 py-0.5 text-amber-800">
                Pilot {(params.pilotAmplitude ?? 0.35).toFixed(2)} V
              </span>
            )}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 text-xs font-mono tabular-nums">
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">Message Power P_m</div>
            <div className="mt-0.5 font-semibold text-slate-900">{fmtPower(sim.metrics.measuredMessagePowerW)}</div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">SSB TX Power P_SSB</div>
            <div className="mt-0.5 font-semibold text-slate-900">{fmtPower(sim.metrics.measuredSsbPowerW)}</div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">Theoretical P_SSB</div>
            <div className="mt-0.5 font-semibold text-slate-900">{fmtPower(sim.metrics.theoreticalSsbPowerW)}</div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">Desired / Suppressed</div>
            <div className="mt-0.5 font-semibold text-slate-900">
              {sim.metrics.desiredSidebandPeakV.toFixed(3)} / {sim.metrics.suppressedSidebandPeakV.toFixed(4)} V
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">Residual Carrier (fc)</div>
            <div className="mt-0.5 font-semibold text-slate-900">{sim.metrics.residualCarrierV.toFixed(4)} V</div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">TX Sample Rate</div>
            <div className="mt-0.5 font-semibold text-slate-900">{(fs / 1000).toFixed(1)} kHz</div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-2.5 text-xs">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-1.5 text-slate-700">
              <input type="checkbox" checked={zoomRf} onChange={(e) => setZoomRf(e.target.checked)} className="rounded" />
              Zoom RF Carrier Cycles
            </label>
            <label className="flex items-center gap-1.5 text-slate-700">
              <input type="checkbox" checked={showCarrier} onChange={(e) => setShowCarrier(e.target.checked)} className="rounded" />
              Overlay cos(ω_ct)
            </label>
            <label className="flex items-center gap-1.5 text-slate-700">
              <input type="checkbox" checked={showDsbOverlay} onChange={(e) => setShowDsbOverlay(e.target.checked)} className="rounded" />
              Compare vs DSB-SC
            </label>
          </div>
          <div className="flex items-center gap-2">
            <div className="inline-flex rounded border border-slate-300 bg-slate-50 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSpectrumDomain('single')}
                className={`rounded px-2 py-0.5 font-medium ${spectrumDomain === 'single' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
              >
                Single-Sided
              </button>
              <button
                type="button"
                onClick={() => setSpectrumDomain('double')}
                className={`rounded px-2 py-0.5 font-medium ${spectrumDomain === 'double' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
              >
                Double-Sided
              </button>
            </div>
            <div className="inline-flex rounded border border-slate-300 bg-slate-50 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSpecScale('linear')}
                className={`rounded px-2 py-0.5 font-medium ${specScale === 'linear' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
              >
                Linear (V)
              </button>
              <button
                type="button"
                onClick={() => setSpecScale('db')}
                className={`rounded px-2 py-0.5 font-medium ${specScale === 'db' ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600'}`}
              >
                dBV
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={285}
            data={txWaveTraces}
            layout={{
              title: { text: `Transmitted SSB-${params.sideband} Waveform vs. Message m(t)` },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={285}
            data={txSpecTraces}
            layout={{
              title: { text: `RF Spectrum |S_SSB(f)| (${params.sideband}) vs. DSB-SC` },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [specMinRf, specMaxRf] },
              yaxis: {
                title: { text: specScale === 'db' ? 'Magnitude (dBV)' : 'Magnitude (V)' },
                rangemode: specScale === 'linear' ? 'tozero' : undefined,
              },
            }}
          />
        </div>
      </div>

      {params.method === 'filtering' ? (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <PlotlyChart
              height={260}
              data={[
                {
                  x: waveView.tMs,
                  y: waveView.cols[3],
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Pre-Filter DSB-SC s_DSB(t)',
                  line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.3 },
                },
                {
                  x: waveView.tMs,
                  y: waveView.cols[0],
                  type: 'scatter',
                  mode: 'lines',
                  name: `Post-BPF SSB-${params.sideband}`,
                  line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.75 },
                },
              ]}
              layout={{
                title: { text: 'Filter Method: Balanced Modulator DSB-SC vs. Bandpass-Filtered SSB' },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Voltage (V)' } },
              }}
            />
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <PlotlyChart
              height={260}
              data={bpfOverlayTraces}
              layout={{
                title: {
                  text: `Sideband BPF Response |H_BPF(f)| [${sim.metrics.effectiveBpfLowHz.toFixed(0)}–${sim.metrics.effectiveBpfHighHz.toFixed(0)} Hz]`,
                },
                xaxis: { title: { text: 'Frequency (Hz)' } },
                yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
              }}
            />
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <PlotlyChart
              height={260}
              data={[
                {
                  x: waveView.tMs,
                  y: waveView.cols[1],
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Message m(t)',
                  line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
                },
                {
                  x: waveView.tMs,
                  y: waveView.cols[2],
                  type: 'scatter',
                  mode: 'lines',
                  name: 'Hilbert −90° Transform m̂_H(t)',
                  line: { color: SIGNAL_COLORS.ifSignal, width: 1.7, dash: 'dash' },
                },
              ]}
              layout={{
                title: { text: 'Phase-Shift Method: Message m(t) & 90° Hilbert Transform m̂_H(t)' },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Amplitude (V)' } },
              }}
            />
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-3">
            <PlotlyChart
              height={260}
              data={[
                {
                  x: waveView.tMs,
                  y: waveView.cols[5],
                  type: 'scatter',
                  mode: 'lines',
                  name: 'I-Branch ½Ac·m(t)·cos(ω_ct)',
                  line: { color: SIGNAL_COLORS.localOscillator, width: 1.5 },
                },
                {
                  x: waveView.tMs,
                  y: waveView.cols[6],
                  type: 'scatter',
                  mode: 'lines',
                  name: `Q-Branch ½Ac·m̂_H(t)·sin(ω_ct + ${params.phaseShiftErrorDeg.toFixed(1)}°)`,
                  line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.5, dash: 'dash' },
                },
                {
                  x: waveView.tMs,
                  y: waveView.cols[0],
                  type: 'scatter',
                  mode: 'lines',
                  name: `Combined ${params.sideband} (I ${params.sideband === 'USB' ? '−' : '+'} Q)`,
                  line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.9 },
                },
              ]}
              layout={{
                title: { text: `I-Path, Q-Path & Sideband Combiner Output (${params.sideband})` },
                xaxis: { title: { text: 'Time (ms)' } },
                yaxis: { title: { text: 'Voltage (V)' } },
              }}
            />
          </div>
        </div>
      )}

      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-blue-600" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
              Sequential Transmitter Block Inspection ({params.method === 'filtering' ? 'Filter Architecture' : 'Phase-Shift Architecture'})
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setExpandAllBlocks((v) => !v)}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            {expandAllBlocks ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {expandAllBlocks ? 'Collapse All Blocks' : 'Expand All Blocks'}
          </button>
        </div>

        <div className="space-y-2.5">
          <ExpandableDspBlock
            key={`tx1-${expandAllBlocks}`}
            defaultExpanded={expandAllBlocks}
            stepLabel="TX-1"
            title="Message Source & Input Gain Stage"
            subtitle="Applies message input gain G_m prior to SSB modulation"
            equation={`m_g(t) = G_m · m(t),   G_m = ${(params.messageInputGain ?? 1).toFixed(2)}`}
            parameterChips={[
              { label: 'W', value: `${W.toFixed(0)} Hz` },
              { label: 'G_m', value: (params.messageInputGain ?? 1).toFixed(2) },
            ]}
            tSec={sim.t}
            inputWave={sim.message}
            outputWave={sim.gainedMessage}
            inputLabel="m(t)"
            outputLabel="G_m·m(t)"
            inputSpectrum={sim.spectrumMessage}
            outputSpectrum={sim.spectrumGainedMessage}
            spectrumMaxHz={Math.min(fs * 0.48, Math.max(W * 3, 2500))}
            inputStats={sim.txStats.message}
            outputStats={sim.txStats.gainedMessage}
          />

          {params.method === 'filtering' ? (
            <>
              <ExpandableDspBlock
                key={`tx2f-${expandAllBlocks}`}
                defaultExpanded={expandAllBlocks}
                stepLabel="TX-2"
                title="Balanced Product Modulator (DSB-SC Intermediate)"
                subtitle="Translates baseband message symmetrically around fc before filtering"
                equation="s_DSB(t) = G_mod · Ac · (G_m m(t)) · (G_c cos(2πfct + φ_c))"
                parameterChips={[
                  { label: 'fc', value: `${fc.toFixed(0)} Hz` },
                  { label: 'Ac', value: `${params.carrierAmplitude.toFixed(2)} V` },
                  { label: 'G_mod', value: (params.productModulatorGain ?? 1).toFixed(2) },
                ]}
                tSec={sim.t}
                inputWave={sim.gainedMessage}
                outputWave={sim.dsbSignal}
                inputLabel="G_m·m(t)"
                outputLabel="s_DSB(t)"
                inputSpectrum={sim.spectrumGainedMessage}
                outputSpectrum={sim.spectrumDsb}
                spectrumMaxHz={txBlockMaxHz}
                inputStats={sim.txStats.gainedMessage}
                outputStats={sim.txStats.dsbSignal}
              />
              <ExpandableDspBlock
                key={`tx3f-${expandAllBlocks}`}
                defaultExpanded={expandAllBlocks}
                stepLabel="TX-3"
                title={`Sideband-Selective Bandpass Filter (${params.sideband})`}
                subtitle="Rejects unwanted sideband and retains single sideband of bandwidth W"
                equation={`H_BPF(f): [${sim.metrics.effectiveBpfLowHz.toFixed(0)} Hz, ${sim.metrics.effectiveBpfHighHz.toFixed(0)} Hz] (${sim.metrics.bpfTypeUsed})`}
                parameterChips={[
                  { label: 'Type', value: sim.metrics.bpfTypeUsed },
                  { label: 'Supp', value: `${sim.metrics.sidebandSuppressionDb.toFixed(1)} dB` },
                  { label: 'G_out', value: (params.outputGain ?? 1).toFixed(2) },
                ]}
                tSec={sim.t}
                inputWave={sim.dsbSignal}
                outputWave={sim.transmittedSuppressed}
                inputLabel="s_DSB(t)"
                outputLabel={`s_${params.sideband}(t)`}
                inputSpectrum={sim.spectrumDsb}
                outputSpectrum={params.sideband === 'USB' ? sim.spectrumUsb : sim.spectrumLsb}
                spectrumMaxHz={txBlockMaxHz}
                inputStats={sim.txStats.dsbSignal}
                outputStats={sim.txStats.transmitted}
              />
            </>
          ) : (
            <>
              <ExpandableDspBlock
                key={`tx2p-${expandAllBlocks}`}
                defaultExpanded={expandAllBlocks}
                stepLabel="TX-2"
                title="Hilbert −90° Phase Shifter"
                subtitle="Shifts every positive message frequency component by −90°"
                equation="m̂_H(t) = H{m(t)} = (1/πt) * m(t)"
                parameterChips={[
                  { label: 'Mode', value: sim.metrics.hilbertModeUsed },
                  {
                    label: 'Order',
                    value: params.hilbertMode === 'fir-hilbert' ? `${params.hilbertOrder ?? 255} taps` : 'FFT Analytic',
                  },
                ]}
                tSec={sim.t}
                inputWave={sim.message}
                outputWave={sim.hilbertMessage}
                inputLabel="m(t)"
                outputLabel="m̂_H(t)"
                inputSpectrum={sim.spectrumMessage}
                outputSpectrum={sim.spectrumHilbert}
                spectrumMaxHz={Math.min(fs * 0.48, Math.max(W * 3, 2500))}
                inputStats={sim.txStats.message}
                outputStats={sim.txStats.hilbertMessage}
              />
              <ExpandableDspBlock
                key={`tx3p-${expandAllBlocks}`}
                defaultExpanded={expandAllBlocks}
                stepLabel="TX-3"
                title={`I/Q Quadrature Modulator & Combiner (${params.sideband})`}
                subtitle="Combines in-phase and Hilbert-quadrature branches to cancel opposite sideband"
                equation={`s_${params.sideband}(t) = G_out · [I(t) ${params.sideband === 'USB' ? '−' : '+'} Q(t)]`}
                parameterChips={[
                  { label: 'δ', value: `${params.phaseShiftErrorDeg.toFixed(1)}°` },
                  { label: 'Supp', value: `${sim.metrics.sidebandSuppressionDb.toFixed(1)} dB` },
                  { label: 'G_out', value: (params.outputGain ?? 1).toFixed(2) },
                ]}
                tSec={sim.t}
                inputWave={sim.inPhaseBranch}
                outputWave={sim.transmittedSuppressed}
                inputLabel="I-Branch"
                outputLabel={`s_${params.sideband}(t)`}
                inputSpectrum={sim.spectrumInPhaseBranch}
                outputSpectrum={params.sideband === 'USB' ? sim.spectrumUsb : sim.spectrumLsb}
                spectrumMaxHz={txBlockMaxHz}
                inputStats={sim.txStats.inPhaseBranch}
                outputStats={sim.txStats.transmitted}
              />
            </>
          )}

          {params.pilotEnabled && (
            <ExpandableDspBlock
              key={`tx4-${expandAllBlocks}`}
              defaultExpanded={expandAllBlocks}
              stepLabel="TX-4"
              title="Low-Level Pilot Carrier Insertion"
              subtitle="Adds weak phase-coherent reference tone at fc for Pilot-Assisted PLL lock"
              equation={`s_tx(t) = s_${params.sideband}(t) + A_pilot cos(2πfct + φ_c)`}
              parameterChips={[
                { label: 'A_pilot', value: `${(params.pilotAmplitude ?? 0.35).toFixed(2)} V` },
                { label: 'P_pilot', value: fmtPower(sim.metrics.pilotPowerW) },
              ]}
              tSec={sim.t}
              inputWave={sim.transmittedSuppressed}
              outputWave={sim.transmitted}
              inputLabel={`s_${params.sideband}(t)`}
              outputLabel="s_tx(t) + Pilot"
              inputSpectrum={params.sideband === 'USB' ? sim.spectrumUsb : sim.spectrumLsb}
              outputSpectrum={sim.spectrumTransmitted}
              spectrumMaxHz={txBlockMaxHz}
              inputStats={sim.txStats.transmitted}
              outputStats={sim.txStats.transmitted}
            />
          )}
        </div>
      </div>
    </div>
  );
}

export function SsbChannelStagePanel({
  params,
  sim,
}: {
  params: SsbScParams;
  sim: SsbScResult;
}) {
  const [expandAll, setExpandAll] = useState(false);
  const fc = sim.metrics.carrierFrequencyHz;
  const W = sim.metrics.messageBandwidthHz;
  const fs = sim.metrics.sampleRateHz;
  const cd = sim.channelDetail;
  const specMaxHz = Math.min(fs * 0.48, fc + Math.max(W * 2.4, 2400));
  const specMinHz = Math.max(0, fc - Math.max(W * 2.4, 2400));

  return (
    <div className="space-y-4">
      <ChannelAnalysisPanel
        title={`Stage 2 — SSB-${params.sideband} Communication Channel (Gain, Bandwidth, Phase/Drift & Multi-Noise)`}
        channelMode={params.channelMode ?? 'impaired'}
        t={sim.t}
        transmitted={sim.transmitted}
        received={sim.received}
        noise={sim.noise}
        channelFreqsHz={sim.channelFreqsHz}
        channelResponseMag={sim.channelResponseMag}
        spectrumTx={sim.spectrumTransmitted}
        spectrumRx={sim.spectrumReceived}
        minSpectrumFreqHz={specMinHz}
        maxSpectrumFreqHz={specMaxHz}
        txPowerW={cd.transmittedPowerW}
        rxPowerW={sim.metrics.receivedPowerW}
        noisePowerW={cd.noisePowerW}
        measuredSnrDb={cd.measuredSnrDb}
        effectiveBandwidthHz={cd.effectiveBandwidthHz}
        effectiveGain={cd.effectiveGain}
        phaseDistortionDeg={cd.phaseDistortionDeg}
        freqOffsetHz={params.channelFreqOffsetHz ?? 0}
        hasFreqSelective={cd.hasFreqSelective}
        thermalNoise={cd.thermalNoise}
        awgnNoise={cd.awgnNoise}
        impulseNoise={cd.impulseNoise}
        narrowbandNoise={cd.narrowbandInterference}
        inputSnrDb={cd.inputSnrDb}
        outputSnrDb={cd.outputSnrDb}
        thermalTheoreticalPowerW={cd.thermalTheoreticalPowerW}
        thermalNoisePowerDbm={cd.thermalNoisePowerDbm}
        thermalNoisePowerW={cd.thermalNoisePowerW}
        awgnPowerW={cd.awgnPowerW}
        impulsePowerW={cd.impulsePowerW}
        interferencePowerW={cd.interferencePowerW}
      />

      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Layers className="h-4 w-4 text-blue-600" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700">
              Sequential Channel Impairment Stages (CH-A → CH-G)
            </h3>
          </div>
          <button
            type="button"
            onClick={() => setExpandAll((v) => !v)}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            {expandAll ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {expandAll ? 'Collapse All Stages' : 'Expand All Stages'}
          </button>
        </div>

        <div className="space-y-2.5">
          <ExpandableDspBlock
            key={`cha-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-A"
            title="Channel Gain / Attenuation"
            subtitle="Path propagation gain or attenuation factor g"
            equation={`y_A(t) = g · s_tx(t),   g = ${cd.effectiveGain.toFixed(3)}`}
            tSec={sim.t}
            inputWave={sim.transmitted}
            outputWave={cd.afterGainSignal}
            inputLabel="TX s(t)"
            outputLabel="After Gain"
            inputSpectrum={sim.channelSpectra.input}
            outputSpectrum={sim.channelSpectra.afterGain}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.input}
            outputStats={sim.channelStats.afterGain}
          />
          <ExpandableDspBlock
            key={`chb-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-B"
            title="Band-Limiting & Frequency-Selective Response"
            subtitle="Passband filtering centered on active sideband plus tilt/multipath notch"
            equation={`B_eff = ${cd.effectiveBandwidthHz.toFixed(0)} Hz`}
            tSec={sim.t}
            inputWave={cd.afterGainSignal}
            outputWave={cd.afterBandwidthSignal}
            inputLabel="After Gain"
            outputLabel="After BW/FreqSel"
            inputSpectrum={sim.channelSpectra.afterGain}
            outputSpectrum={sim.channelSpectra.afterBandwidth}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.afterGain}
            outputStats={sim.channelStats.afterBandwidth}
          />
          <ExpandableDspBlock
            key={`chc-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-C"
            title="Phase Distortion & Carrier Frequency Drift"
            subtitle="Hilbert phase rotation Δθ_ch and passband Doppler/LO drift Δf_ch"
            equation={`Δθ_ch = ${cd.phaseDistortionDeg.toFixed(1)}°,  Δf_ch = ${(params.channelFreqOffsetHz ?? 0).toFixed(1)} Hz`}
            tSec={sim.t}
            inputWave={cd.afterBandwidthSignal}
            outputWave={cd.afterPhaseSignal}
            inputLabel="After BW"
            outputLabel="After Phase/Drift"
            inputSpectrum={sim.channelSpectra.afterBandwidth}
            outputSpectrum={sim.channelSpectra.afterPhase}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.afterBandwidth}
            outputStats={sim.channelStats.afterPhase}
          />
          <ExpandableDspBlock
            key={`chd-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-D"
            title="Additive White Gaussian Noise (AWGN)"
            subtitle="Zero-mean Gaussian channel noise calibrated by SNR or noise power"
            equation={`P_AWGN = ${fmtPower(cd.awgnPowerW)}`}
            tSec={sim.t}
            inputWave={cd.afterPhaseSignal}
            outputWave={cd.afterAwgnSignal}
            inputLabel="Clean Ch"
            outputLabel="+ AWGN"
            inputSpectrum={sim.channelSpectra.afterPhase}
            outputSpectrum={sim.channelSpectra.afterAwgn}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.afterPhase}
            outputStats={sim.channelStats.afterAwgn}
          />
          <ExpandableDspBlock
            key={`che-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-E"
            title="Thermal Noise (k·T·B)"
            subtitle="Physical receiver front-end thermal noise floor"
            equation={`N_th = k·T·B (${(params.temperatureK ?? 290).toFixed(0)} K, ${(params.noiseBandwidthHz ?? 4000).toFixed(0)} Hz)`}
            tSec={sim.t}
            inputWave={cd.afterAwgnSignal}
            outputWave={cd.afterThermalSignal}
            inputLabel="+ AWGN"
            outputLabel="+ Thermal"
            inputSpectrum={sim.channelSpectra.afterAwgn}
            outputSpectrum={sim.channelSpectra.afterThermal}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.afterAwgn}
            outputStats={sim.channelStats.afterThermal}
          />
          <ExpandableDspBlock
            key={`chf-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-F"
            title="Impulse Noise"
            subtitle="Burst transient spikes modeled by arrival rate and pulse width"
            equation={`P_imp = ${fmtPower(cd.impulsePowerW)}`}
            tSec={sim.t}
            inputWave={cd.afterThermalSignal}
            outputWave={cd.afterImpulseSignal}
            inputLabel="+ Thermal"
            outputLabel="+ Impulse"
            inputSpectrum={sim.channelSpectra.afterThermal}
            outputSpectrum={sim.channelSpectra.afterImpulse}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.afterThermal}
            outputStats={sim.channelStats.afterImpulse}
          />
          <ExpandableDspBlock
            key={`chg-${expandAll}`}
            defaultExpanded={expandAll}
            stepLabel="CH-G"
            title="Narrowband RF Interference"
            subtitle="Co-channel / adjacent continuous-wave interferer producing final r(t)"
            equation={`f_int = ${(params.narrowbandFreqHz ?? fc + 400).toFixed(0)} Hz,  P_int = ${fmtPower(cd.interferencePowerW)}`}
            tSec={sim.t}
            inputWave={cd.afterImpulseSignal}
            outputWave={cd.afterInterferenceSignal}
            inputLabel="+ Impulse"
            outputLabel="RX r(t)"
            inputSpectrum={sim.channelSpectra.afterImpulse}
            outputSpectrum={sim.channelSpectra.afterInterference}
            spectrumMaxHz={specMaxHz}
            inputStats={sim.channelStats.afterImpulse}
            outputStats={sim.channelStats.afterInterference}
          />
        </div>
      </div>
    </div>
  );
}

export function SsbCoherentReceiverPanel({
  params,
  sim,
  inputSource,
  audioData,
  audioOrigUrl,
  audioRecUrl,
  fullAudioResult,
  fullAudioProgress,
  fullAudioError,
  videoFrames,
  fullVideoResult,
  fullVideoProgress,
  fullVideoError,
  selectedFrameIdx,
  onFrameIdxChange,
  extractionMode,
  scanPosition,
  roiX,
  roiY,
  roiRadius,
  videoComponent,
  videoRecAudioUrl,
}: {
  params: SsbScParams;
  sim: SsbScResult;
  inputSource: 'math' | 'audio' | 'video';
  audioData: MultiChannelAudioData;
  audioOrigUrl: string | null;
  audioRecUrl: string | null;
  fullAudioResult: FullAudioSuperhetResult | null;
  fullAudioProgress: { pct: number; detail: string } | null;
  fullAudioError: string | null;
  videoFrames: ExtractedVideoFrameData[];
  fullVideoResult: FullVideoSuperhetResult | null;
  fullVideoProgress: { pct: number; detail: string } | null;
  fullVideoError: string | null;
  selectedFrameIdx: number;
  onFrameIdxChange: (idx: number) => void;
  extractionMode: VideoExtractionMode;
  scanPosition: number;
  roiX: number;
  roiY: number;
  roiRadius: number;
  videoComponent: VideoComponentChoice;
  videoRecAudioUrl: string | null;
}) {
  const [expandBlocks, setExpandBlocks] = useState(false);
  const fc = sim.metrics.carrierFrequencyHz;
  const W = sim.metrics.messageBandwidthHz;
  const fs = sim.metrics.sampleRateHz;

  const fullView = useMemo(
    () =>
      decimateMulti(
        sim.t,
        [
          sim.received,
          sim.productOutput,
          sim.lpfOutput,
          sim.recoveredMessage,
          sim.message,
          sim.coherentErrorWaveform,
        ],
        1200
      ),
    [
      sim.t,
      sim.received,
      sim.productOutput,
      sim.lpfOutput,
      sim.recoveredMessage,
      sim.message,
      sim.coherentErrorWaveform,
    ]
  );

  const zoomLoN = Math.min(sim.t.length, Math.max(200, Math.round(fs * 0.004)));
  const loZoom = useMemo(
    () =>
      decimateMulti(
        sim.t.subarray(0, zoomLoN),
        [sim.received.subarray(0, zoomLoN), sim.localOscillator.subarray(0, zoomLoN)],
        900
      ),
    [sim.t, sim.received, sim.localOscillator, zoomLoN]
  );

  const specBbMax = Math.min(fs * 0.45, Math.max(W * 2.5, params.lpfCutoffHz * 1.4, 2400));
  const specMixMax = Math.min(fs * 0.48, 2 * fc + W * 1.8);
  const recSpec = sliceSpec(sim.spectrumRecovered.freqsSingle, sim.spectrumRecovered.ampSingle, specBbMax, 0);
  const msgSpec = sliceSpec(sim.spectrumMessage.freqsSingle, sim.spectrumMessage.ampSingle, specBbMax, 0);
  const mixSpec = sliceSpec(sim.spectrumProduct.freqsSingle, sim.spectrumProduct.ampSingle, specMixMax, 0);

  return (
    <div className="space-y-4">
      {inputSource === 'audio' && (
        <>
          <FullAudioPlayersCard
            audioData={audioData}
            origUrl={audioOrigUrl}
            recUrl={audioRecUrl}
            fullResult={fullAudioResult}
            progress={fullAudioProgress}
            error={fullAudioError}
          />
          <MultimediaPerformanceSection
            fullAudioResult={fullAudioResult}
            fullVideoResult={null}
            selectedFrameIdx={selectedFrameIdx}
          />
        </>
      )}

      {inputSource === 'video' && (
        <>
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
          <MultimediaPerformanceSection
            fullAudioResult={null}
            fullVideoResult={fullVideoResult}
            selectedFrameIdx={selectedFrameIdx}
          />
        </>
      )}

      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-700" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Stage 3A — Coherent Product Detector ({params.sideband} SSB-SC)
              </h2>
              <p className="text-xs text-slate-500">
                Received r(t) → Local Oscillator c_LO(t) → Product Mixer 2·G_mult·r(t)·c_LO(t) → Baseband LPF → Output Gain
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono tabular-nums">
            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700">
              f_LO = {((params.loFrequencyHz ?? fc) + params.loFreqOffsetHz).toFixed(1)} Hz
            </span>
            <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-800">
              ρ = {sim.metrics.correlation.toFixed(4)}
            </span>
            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 text-slate-700">
              SNR_out = {sim.metrics.recoveredSnrDb.toFixed(1)} dB
            </span>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 text-xs font-mono tabular-nums">
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">Correlation (ρ)</div>
            <div className="mt-0.5 font-semibold text-emerald-700">{sim.metrics.correlation.toFixed(4)}</div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">MSE / RMSE</div>
            <div className="mt-0.5 font-semibold text-slate-900">
              {sim.metrics.mseV2.toExponential(2)} / {sim.metrics.rmseV.toFixed(4)} V
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">Peak Abs Error</div>
            <div className="mt-0.5 font-semibold text-slate-900">{sim.metrics.peakAbsErrorV.toFixed(4)} V</div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">Output SNR</div>
            <div className="mt-0.5 font-semibold text-slate-900">{sim.metrics.recoveredSnrDb.toFixed(2)} dB</div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">Shifted Tone 1</div>
            <div className="mt-0.5 font-semibold text-slate-900">{sim.metrics.shiftedTone1Hz.toFixed(1)} Hz</div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">Recovery Delay</div>
            <div className="mt-0.5 font-semibold text-slate-900">{sim.metrics.recoveryDelayMs.toFixed(3)} ms</div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={255}
            data={[
              {
                x: loZoom.tMs,
                y: loZoom.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Received r(t)',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.5 },
              },
              {
                x: loZoom.tMs,
                y: loZoom.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Local Oscillator c_LO(t)',
                line: { color: SIGNAL_COLORS.localOscillator, width: 1.5, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Received SSB Signal r(t) & Local Oscillator c_LO(t) (Zoomed)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={255}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'Mixer Out 2·G_mult·r(t)·c_LO(t)',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.2 },
              },
              {
                x: fullView.tMs,
                y: fullView.cols[2],
                type: 'scatter',
                mode: 'lines',
                name: 'LPF Output',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.9 },
              },
            ]}
            layout={{
              title: { text: 'Product Mixer Output vs. Baseband Low-Pass Filter Output' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={265}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[4],
                type: 'scatter',
                mode: 'lines',
                name: 'Original Message m(t)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 2.0 },
              },
              {
                x: fullView.tMs,
                y: fullView.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: 'Recovered m̂(t)',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Original Message m(t) vs. Coherent Recovered m̂(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={265}
            data={[
              {
                x: msgSpec.f,
                y: msgSpec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Original |M(f)|',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.9 },
              },
              {
                x: recSpec.f,
                y: recSpec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Recovered |M̂(f)|',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Baseband Spectrum Comparison (|M(f)| vs. |M̂(f)|)' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specBbMax] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={240}
            data={[
              {
                x: mixSpec.f,
                y: mixSpec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Product Mixer Spectrum',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.6 },
              },
            ]}
            layout={{
              title: { text: `Product Mixer Spectrum (Baseband + 2fc = ${2 * fc} Hz)` },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specMixMax] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={240}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[5],
                type: 'scatter',
                mode: 'lines',
                name: 'Error e(t) = m̂(t) − m(t)',
                line: { color: SIGNAL_COLORS.noise, width: 1.5 },
                fill: 'tozeroy',
                fillcolor: SIGNAL_FILLS.noise,
              },
            ]}
            layout={{
              title: { text: `Demodulation Error Waveform e(t) [RMSE = ${sim.metrics.rmseV.toFixed(4)} V]` },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Error (V)' } },
            }}
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-700">
            Sequential Coherent Receiver Blocks
          </span>
          <button
            type="button"
            onClick={() => setExpandBlocks((v) => !v)}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            {expandBlocks ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {expandBlocks ? 'Collapse Blocks' : 'Expand Blocks'}
          </button>
        </div>

        <ExpandableDspBlock
          key={`coh1-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="COH-1"
          title="Coherent Product Mixer"
          subtitle="Multiplies received SSB signal with local oscillator"
          equation={`v_mix(t) = 2 · G_mult · r(t) · A'_c cos(2π f_LO t + φ_LO)`}
          tSec={sim.t}
          inputWave={sim.received}
          outputWave={sim.productOutput}
          inputLabel="r(t)"
          outputLabel="Mixer Out"
          inputSpectrum={sim.spectrumReceived}
          outputSpectrum={sim.spectrumProduct}
          spectrumMaxHz={specMixMax}
          inputStats={sim.coherentStats.received}
          outputStats={sim.coherentStats.product}
        />

        <ExpandableDspBlock
          key={`coh2-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="COH-2"
          title="Baseband Low-Pass Filter & AGC Output Scaling"
          subtitle="Removes 2fc harmonic and normalizes recovered baseband message"
          equation={`LPF(${params.lpfType}, order ${params.lpfOrder}, fc=${params.lpfCutoffHz} Hz)`}
          tSec={sim.t}
          inputWave={sim.productOutput}
          outputWave={sim.recoveredMessage}
          inputLabel="Mixer Out"
          outputLabel="m̂(t)"
          inputSpectrum={sim.spectrumProduct}
          outputSpectrum={sim.spectrumRecovered}
          spectrumMaxHz={specBbMax}
          inputStats={sim.coherentStats.product}
          outputStats={sim.coherentStats.recovered}
        />
      </div>
    </div>
  );
}

export function SsbCarrierRecoveryPanel({
  params,
  sim,
}: {
  params: SsbScParams;
  sim: SsbScResult;
}) {
  const [expandBlocks, setExpandBlocks] = useState(false);
  const cr = sim.carrierRecoveryStage;
  const diag = cr.diagnostics;
  const fs = cr.fs;
  const W = sim.metrics.messageBandwidthHz;

  const fullView = useMemo(
    () =>
      decimateMulti(
        cr.t,
        [
          cr.receivedInput,
          cr.acquisitionStageOut,
          cr.phaseDetectorOut,
          cr.loopFilterOutHz,
          cr.ncoFreqHzTrace,
          cr.phaseErrorDegTrace,
          cr.recoveredMessage,
          cr.referenceMessage,
          cr.errorWaveform,
        ],
        1200
      ),
    [cr]
  );

  const tailStart = Math.max(0, cr.t.length - Math.max(120, Math.round(fs * 0.0035)));
  const carrierTailView = useMemo(
    () =>
      decimateMulti(
        cr.t.subarray(tailStart),
        [cr.recoveredCarrier.subarray(tailStart), cr.trueRxCarrier.subarray(tailStart)],
        700
      ),
    [cr.t, cr.recoveredCarrier, cr.trueRxCarrier, tailStart]
  );

  const targetFreqLine = useMemo(
    () => fullView.tMs.map(() => diag.targetRxCarrierFreqHz),
    [fullView.tMs, diag.targetRxCarrierFreqHz]
  );

  const specBbMax = Math.min(fs * 0.45, Math.max(W * 2.5, params.lpfCutoffHz * 1.4, 2400));
  const refMsgSpec = useMemo(
    () =>
      sliceSpec(
        sim.spectrumMessage.freqsSingle,
        sim.spectrumMessage.ampSingle,
        specBbMax,
        0
      ),
    [sim.spectrumMessage, specBbMax]
  );
  const crRecSpec = sliceSpec(
    cr.spectrumRecoveredMessage.freqsSingle,
    cr.spectrumRecoveredMessage.ampSingle,
    specBbMax,
    0
  );

  const lockBadge =
    diag.lockStatus === 'LOCKED'
      ? {
          cls: 'border-emerald-300 bg-emerald-50 text-emerald-900',
          icon: <CheckCircle2 className="h-4 w-4 text-emerald-700" />,
          label: 'LOCKED — Phase-Coherent Carrier Acquired',
        }
      : diag.lockStatus === 'ACQUIRING'
        ? {
            cls: 'border-amber-300 bg-amber-50 text-amber-900',
            icon: <Lock className="h-4 w-4 text-amber-700" />,
            label: 'ACQUIRING — Tracking Residual Frequency/Phase Transient',
          }
        : {
            cls: 'border-rose-300 bg-rose-50 text-rose-900',
            icon: <Unlock className="h-4 w-4 text-rose-700" />,
            label: 'UNLOCKED — No Coherent Pilot Lock',
          };

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Stage 3B — SSB Carrier Recovery Loop ({cr.mode === 'pilot-pll' ? 'Pilot-Assisted Narrowband PLL' : 'Blind Suppressed-Carrier Analytic FLL/PLL'})
            </h2>
            <p className="text-xs text-slate-500">
              {cr.mode === 'pilot-pll'
                ? 'Received r(t) -> Pilot Extraction BPF -> Quadrature Phase Detector -> PI Loop Filter -> NCO -> Synchronized Coherent Detector'
                : 'Received r(t) -> Analytic Hilbert Transform -> Complex Baseband FLL/Quadrature Tracker -> NCO -> Coherent Detector'}
            </p>
          </div>
          <div className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-xs font-semibold ${lockBadge.cls}`}>
            {lockBadge.icon}
            <span>{lockBadge.label}</span>
          </div>
        </div>

        <div className="flex items-start gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600 mt-0.5" />
          <span>{diag.limitationNote}</span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6 text-xs font-mono tabular-nums">
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">NCO / Target RX Freq</div>
            <div className="mt-0.5 font-semibold text-slate-900">
              {diag.estimatedFreqHz.toFixed(1)} / {diag.targetRxCarrierFreqHz.toFixed(1)} Hz
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">Residual Freq Error</div>
            <div className="mt-0.5 font-semibold text-slate-900">
              {diag.residualFreqErrHz >= 0 ? '+' : ''}
              {diag.residualFreqErrHz.toFixed(2)} Hz
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">Steady Phase Err / Jitter</div>
            <div className="mt-0.5 font-semibold text-slate-900">
              {diag.steadyStatePhaseErrDeg.toFixed(1)}° (±{diag.steadyStatePhaseStdDeg.toFixed(1)}°)
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">Lock Time / Pilot</div>
            <div className="mt-0.5 font-semibold text-slate-900">
              {diag.lockTimeMs !== null ? `${diag.lockTimeMs.toFixed(1)} ms` : '—'} ·{' '}
              {diag.pilotDetected ? `${diag.pilotRmsV.toFixed(3)} V` : 'No Pilot'}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">PI Gains (Kp / Ki)</div>
            <div className="mt-0.5 font-semibold text-slate-900">
              {diag.kpUsed.toFixed(1)} / {diag.kiUsed.toFixed(0)}
            </div>
          </div>
          <div className="rounded border border-slate-200 bg-slate-50/70 p-2.5">
            <div className="text-[10px] font-sans text-slate-500">Recovered ρ / SNR</div>
            <div className="mt-0.5 font-semibold text-emerald-700">
              {cr.metrics.correlation.toFixed(4)} / {cr.metrics.outputSnrDb.toFixed(1)} dB
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={240}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Received r(t)',
                line: { color: SIGNAL_COLORS.channelOutput, width: 1.4 },
              },
            ]}
            layout={{
              title: { text: '1. Received SSB Input r(t) to Carrier Recovery Loop' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={240}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: cr.mode === 'pilot-pll' ? 'Pilot Extraction BPF Output' : 'Analytic Hilbert H{r(t)}',
                line: { color: '#d97706', width: 1.5 },
              },
            ]}
            layout={{
              title: {
                text:
                  cr.mode === 'pilot-pll'
                    ? `2. Extracted Pilot Carrier (BPF BW = ${(params.crPilotBpfBandwidthHz ?? 120).toFixed(0)} Hz)`
                    : '2. Analytic Signal Quadrature Branch H{r(t)}',
              },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={240}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[2],
                type: 'scatter',
                mode: 'lines',
                name: 'Phase/Freq Detector e(t)',
                line: { color: SIGNAL_COLORS.noise, width: 1.6 },
              },
            ]}
            layout={{
              title: { text: '3. Phase / Frequency Detector Error Output e(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Error Signal' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={240}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[3],
                type: 'scatter',
                mode: 'lines',
                name: 'Loop Filter Control Δf_ctrl(t)',
                line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.75 },
              },
            ]}
            layout={{
              title: { text: '4. PI Loop Filter Output (Frequency Control Δf_ctrl)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Control Offset (Hz)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={250}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[4],
                type: 'scatter',
                mode: 'lines',
                name: 'NCO Frequency f_NCO(t)',
                line: { color: SIGNAL_COLORS.localOscillator, width: 2.0 },
              },
              {
                x: fullView.tMs,
                y: targetFreqLine,
                type: 'scatter',
                mode: 'lines',
                name: `Target RX Carrier (${diag.targetRxCarrierFreqHz.toFixed(1)} Hz)`,
                line: { color: '#dc2626', width: 1.4, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '5. NCO Frequency Acquisition f_NCO(t) vs. Target RX Carrier' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Frequency (Hz)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={250}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[5],
                type: 'scatter',
                mode: 'lines',
                name: 'Phase Error φ_e(t) (deg)',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.9 },
              },
            ]}
            layout={{
              title: { text: '6. Carrier Phase Error Trajectory φ_e(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Phase Error (deg)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={255}
            data={[
              {
                x: carrierTailView.tMs,
                y: carrierTailView.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 'True RX Carrier cos(θ_rx)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
              },
              {
                x: carrierTailView.tMs,
                y: carrierTailView.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 'Recovered Carrier cos(θ_NCO)',
                line: { color: SIGNAL_COLORS.localOscillator, width: 1.7, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '7. Steady-State Recovered Carrier vs. True RX Carrier (Zoomed)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={255}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[7],
                type: 'scatter',
                mode: 'lines',
                name: 'Original m(t)',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.9 },
              },
              {
                x: fullView.tMs,
                y: fullView.cols[6],
                type: 'scatter',
                mode: 'lines',
                name: 'Synchronized Demodulated m̂_CR(t)',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '8. Synchronized Carrier-Recovered Output m̂_CR(t) vs. Original m(t)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Amplitude (V)' } },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={235}
            data={[
              {
                x: refMsgSpec.f,
                y: refMsgSpec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Original |M(f)|',
                line: { color: SIGNAL_COLORS.originalMessage, width: 1.8 },
              },
              {
                x: crRecSpec.f,
                y: crRecSpec.y,
                type: 'scatter',
                mode: 'lines',
                name: 'Carrier-Recovered |M̂_CR(f)|',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: '9. Demodulated Baseband Spectrum vs. Original |M(f)|' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [0, specBbMax] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={235}
            data={[
              {
                x: fullView.tMs,
                y: fullView.cols[8],
                type: 'scatter',
                mode: 'lines',
                name: 'Error e_CR(t)',
                line: { color: SIGNAL_COLORS.noise, width: 1.5 },
                fill: 'tozeroy',
                fillcolor: SIGNAL_FILLS.noise,
              },
            ]}
            layout={{
              title: { text: `10. Carrier Recovery Demodulation Error [RMSE = ${cr.metrics.rmseV.toFixed(4)} V]` },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Error (V)' } },
            }}
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-700">
            Carrier Recovery Loop Stage Inspection
          </span>
          <button
            type="button"
            onClick={() => setExpandBlocks((v) => !v)}
            className="flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50"
          >
            {expandBlocks ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            {expandBlocks ? 'Collapse Blocks' : 'Expand Blocks'}
          </button>
        </div>
        <ExpandableDspBlock
          key={`cr1-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="CR-1"
          title={cr.mode === 'pilot-pll' ? 'Pilot Extraction Bandpass Filter' : 'Analytic Signal Quadrature Stage'}
          subtitle="Extracts carrier reference information prior to loop phase detection"
          tSec={cr.t}
          inputWave={cr.receivedInput}
          outputWave={cr.acquisitionStageOut}
          inputLabel="r(t)"
          outputLabel={cr.mode === 'pilot-pll' ? 'Pilot BPF' : 'H{r(t)}'}
          inputSpectrum={cr.spectrumReceived}
          outputSpectrum={cr.spectrumAcquisition}
          spectrumMaxHz={Math.min(fs * 0.48, sim.metrics.carrierFrequencyHz + W * 2)}
          inputStats={cr.stats.received}
          outputStats={cr.stats.acquisitionStage}
        />
        <ExpandableDspBlock
          key={`cr2-${expandBlocks}`}
          defaultExpanded={expandBlocks}
          stepLabel="CR-2"
          title="Synchronized Coherent Demodulator & LPF"
          subtitle="Mixes r(t) with recovered NCO carrier and filters to baseband"
          tSec={cr.t}
          inputWave={cr.syncMultiplierOut}
          outputWave={cr.recoveredMessage}
          inputLabel="Sync Mixer"
          outputLabel="m̂_CR(t)"
          inputSpectrum={cr.spectrumSyncMultiplier}
          outputSpectrum={cr.spectrumRecoveredMessage}
          spectrumMaxHz={specBbMax}
          inputStats={cr.stats.syncMultiplier}
          outputStats={cr.stats.recoveredMessage}
        />
      </div>
    </div>
  );
}

export function SsbUsbLsbComparisonPanel({
  params,
  sim,
}: {
  params: SsbScParams;
  sim: SsbScResult;
}) {
  const fc = sim.metrics.carrierFrequencyHz;
  const W = sim.metrics.messageBandwidthHz;
  const fs = sim.metrics.sampleRateHz;
  const cmp = sim.usbVsLsbComparison;

  const specMax = Math.min(fs * 0.48, fc + Math.max(W * 2.2, 2400));
  const specMin = Math.max(0, fc - Math.max(W * 2.2, 2400));

  const dsbS = sliceSpec(sim.spectrumDsb.freqsSingle, sim.spectrumDsb.ampSingle, specMax, specMin);
  const usbS = sliceSpec(sim.spectrumUsb.freqsSingle, sim.spectrumUsb.ampSingle, specMax, specMin);
  const lsbS = sliceSpec(sim.spectrumLsb.freqsSingle, sim.spectrumLsb.ampSingle, specMax, specMin);

  const zoomN = Math.min(sim.t.length, Math.max(256, Math.round(fs * 0.008)));
  const rfZoom = useMemo(
    () =>
      decimateMulti(
        sim.t.subarray(0, zoomN),
        [sim.usbSignal.subarray(0, zoomN), sim.lsbSignal.subarray(0, zoomN)],
        900
      ),
    [sim.t, sim.usbSignal, sim.lsbSignal, zoomN]
  );

  const recFull = useMemo(
    () =>
      decimateMulti(
        sim.t,
        [sim.message, cmp.usb.recoveredMessage, cmp.lsb.recoveredMessage],
        1000
      ),
    [sim.t, sim.message, cmp.usb.recoveredMessage, cmp.lsb.recoveredMessage]
  );

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <GitCompare className="h-4 w-4 text-blue-600" />
            <div>
              <h2 className="text-sm font-semibold text-slate-900">
                Stage 3C — USB vs. LSB Comparative Analysis (Identical TX, Channel &amp; RX Settings)
              </h2>
              <p className="text-xs text-slate-500">
                Active TX Sideband: <span className="font-semibold text-slate-900">{params.sideband}</span> · Both sidebands evaluated under identical gain, filter, noise, and LO error parameters
              </p>
            </div>
          </div>
          <span className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-mono text-slate-700 tabular-nums">
            B_USB = B_LSB = {W.toFixed(0)} Hz vs B_DSB = {(2 * W).toFixed(0)} Hz (50% reduction)
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs font-mono tabular-nums">
            <thead className="border-b border-slate-200 text-[11px] font-sans uppercase tracking-wider text-slate-500">
              <tr>
                <th className="py-2 pr-4">Metric</th>
                <th className="py-2 pr-4 text-blue-800">USB (fc .. fc+W)</th>
                <th className="py-2 pr-4 text-emerald-800">LSB (fc−W .. fc)</th>
                <th className="py-2">DSB-SC Reference</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 text-slate-800">
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600">Spectral Bandwidth</td>
                <td className="py-2 pr-4">{W.toFixed(1)} Hz (Meas: {cmp.usb.occupiedBandwidthHz.toFixed(1)} Hz)</td>
                <td className="py-2 pr-4">{W.toFixed(1)} Hz (Meas: {cmp.lsb.occupiedBandwidthHz.toFixed(1)} Hz)</td>
                <td className="py-2">{(2 * W).toFixed(1)} Hz (2× SSB)</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600">Sideband Suppression</td>
                <td className="py-2 pr-4">{cmp.usb.sidebandSuppressionDb.toFixed(2)} dB</td>
                <td className="py-2 pr-4">{cmp.lsb.sidebandSuppressionDb.toFixed(2)} dB</td>
                <td className="py-2">0.00 dB (Both present)</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600">Transmitted Mean Power</td>
                <td className="py-2 pr-4">{fmtPower(cmp.usb.measuredPowerW)}</td>
                <td className="py-2 pr-4">{fmtPower(cmp.lsb.measuredPowerW)}</td>
                <td className="py-2">{fmtPower(sim.metrics.theoreticalDsbPowerW)}</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600">Recovered Correlation (ρ)</td>
                <td className="py-2 pr-4">{cmp.usb.correlation.toFixed(5)}</td>
                <td className="py-2 pr-4">{cmp.lsb.correlation.toFixed(5)}</td>
                <td className="py-2">—</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600">Recovered MSE / RMSE</td>
                <td className="py-2 pr-4">{cmp.usb.mseV2.toExponential(2)} / {cmp.usb.rmseV.toFixed(4)} V</td>
                <td className="py-2 pr-4">{cmp.lsb.mseV2.toExponential(2)} / {cmp.lsb.rmseV.toFixed(4)} V</td>
                <td className="py-2">—</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600">Recovered Output SNR</td>
                <td className="py-2 pr-4">{cmp.usb.outputSnrDb.toFixed(2)} dB</td>
                <td className="py-2 pr-4">{cmp.lsb.outputSnrDb.toFixed(2)} dB</td>
                <td className="py-2">—</td>
              </tr>
              <tr>
                <td className="py-2 pr-4 font-sans text-slate-600">LO Offset Tone Shift (Δf={params.loFreqOffsetHz.toFixed(1)} Hz)</td>
                <td className="py-2 pr-4">|f_i − Δf| = {Math.abs(params.messageFrequency - params.loFreqOffsetHz).toFixed(1)} Hz</td>
                <td className="py-2 pr-4">|f_i + Δf| = {Math.abs(params.messageFrequency + params.loFreqOffsetHz).toFixed(1)} Hz</td>
                <td className="py-2">cos(2πΔft) beating</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={275}
            data={[
              {
                x: dsbS.f,
                y: dsbS.y,
                type: 'scatter',
                mode: 'lines',
                name: 'DSB-SC |S_DSB(f)|',
                line: { color: SIGNAL_COLORS.secondaryAccent, width: 1.4, dash: 'dot' },
              },
              {
                x: usbS.f,
                y: usbS.y,
                type: 'scatter',
                mode: 'lines',
                name: 'USB |S_USB(f)|',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 2.0 },
              },
              {
                x: lsbS.f,
                y: lsbS.y,
                type: 'scatter',
                mode: 'lines',
                name: 'LSB |S_LSB(f)|',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.9, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'USB vs. LSB vs. DSB-SC RF Spectral Occupancy' },
              xaxis: { title: { text: 'Frequency (Hz)' }, range: [specMin, specMax] },
              yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
            }}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-3">
          <PlotlyChart
            height={275}
            data={[
              {
                x: rfZoom.tMs,
                y: rfZoom.cols[0],
                type: 'scatter',
                mode: 'lines',
                name: 's_USB(t)',
                line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.6 },
              },
              {
                x: rfZoom.tMs,
                y: rfZoom.cols[1],
                type: 'scatter',
                mode: 'lines',
                name: 's_LSB(t)',
                line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.5, dash: 'dash' },
              },
            ]}
            layout={{
              title: { text: 'Transmitted RF Waveforms: s_USB(t) vs. s_LSB(t) (Zoomed)' },
              xaxis: { title: { text: 'Time (ms)' } },
              yaxis: { title: { text: 'Voltage (V)' } },
            }}
          />
        </div>
      </div>

      <div className="rounded-lg border border-slate-200 bg-white p-3">
        <PlotlyChart
          height={250}
          data={[
            {
              x: recFull.tMs,
              y: recFull.cols[0],
              type: 'scatter',
              mode: 'lines',
              name: 'Original m(t)',
              line: { color: SIGNAL_COLORS.originalMessage, width: 2.0 },
            },
            {
              x: recFull.tMs,
              y: recFull.cols[1],
              type: 'scatter',
              mode: 'lines',
              name: 'Recovered from USB',
              line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.7, dash: 'dash' },
            },
            {
              x: recFull.tMs,
              y: recFull.cols[2],
              type: 'scatter',
              mode: 'lines',
              name: 'Recovered from LSB',
              line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.7, dash: 'dot' },
            },
          ]}
          layout={{
            title: { text: 'Demodulated Baseband Comparison: Original m(t) vs. USB & LSB Recovered' },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
          }}
        />
      </div>
    </div>
  );
}
