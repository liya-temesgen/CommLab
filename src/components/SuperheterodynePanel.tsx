import { useMemo, useState } from 'react';
import type { Data } from 'plotly.js';
import { FlaskConical, Radio, RotateCcw } from 'lucide-react';
import { ChannelAnalysisPanel } from './ChannelAnalysisPanel';
import { ChannelControlsCard } from './ChannelControlsCard';
import { ControlSlider } from './ControlSlider';
import { AudioPlaybackComparisonCard } from './MediaInputPanel';
import {
  FullAudioPlayersCard,
  MultimediaPerformanceSection,
  SynchronizedVideoComparisonPlayer,
} from './MultimediaSuperhetPanel';
import { PlotlyChart } from './PlotlyChart';
import type {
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
import {
  createDefaultSuperhetParams,
  type SuperhetAmDetectorType,
  type SuperhetFilterType,
  type SuperhetInjectionMode,
  type SuperhetModulationType,
  type SuperhetParams,
  type SuperhetSimulationResult,
} from '../dsp/superheterodyne';

interface SuperheterodynePanelProps {
  params: SuperhetParams;
  onChange: (next: SuperhetParams) => void;
  result: SuperhetSimulationResult;
  isAudio: boolean;
  isVideo?: boolean;
  audioData?: MultiChannelAudioData;
  audioChannelLabel?: string;
  origAudioUrl?: string | null;
  recAudioUrl?: string | null;
  fullAudioResult?: FullAudioSuperhetResult | null;
  fullAudioProgress?: { pct: number; detail: string } | null;
  fullAudioError?: string | null;
  videoFrames?: ExtractedVideoFrameData[];
  selectedFrameIdx?: number;
  onFrameIdxChange?: (idx: number) => void;
  extractionMode?: VideoExtractionMode;
  scanPosition?: number;
  roiX?: number;
  roiY?: number;
  roiRadius?: number;
  videoComponent?: VideoComponentChoice;
  fullVideoResult?: FullVideoSuperhetResult | null;
  fullVideoProgress?: { pct: number; detail: string } | null;
  fullVideoError?: string | null;
  videoRecAudioUrl?: string | null;
}

type ReceiverStageTab =
  | 'overview'
  | 'rf-lna'
  | 'lo-mixer'
  | 'if-strip'
  | 'detector-output'
  | 'experiments';

function decimateIndices(length: number, maxPoints = 1400): number[] {
  if (length <= maxPoints) {
    const idx = new Array<number>(length);
    for (let i = 0; i < length; i++) idx[i] = i;
    return idx;
  }
  const step = (length - 1) / (maxPoints - 1);
  const idx = new Array<number>(maxPoints);
  for (let i = 0; i < maxPoints; i++) idx[i] = Math.round(i * step);
  return idx;
}

function decimateSpectrum(
  freqs: ArrayLike<number>,
  amps: ArrayLike<number>,
  fMin: number,
  fMax: number,
  maxPoints = 1200
): { f: number[]; a: number[] } {
  const f: number[] = [];
  const a: number[] = [];
  const N = Math.min(freqs.length, amps.length);
  const stride = N > maxPoints ? Math.ceil(N / maxPoints) : 1;
  for (let i = 0; i < N; i += stride) {
    const fv = freqs[i];
    if (fv >= fMin && fv <= fMax) {
      f.push(fv);
      a.push(amps[i]);
    }
  }
  return { f, a };
}

export function SuperheterodynePanel({
  params,
  onChange,
  result,
  isAudio,
  isVideo = false,
  audioData,
  audioChannelLabel = 'LEFT',
  origAudioUrl = null,
  recAudioUrl = null,
  fullAudioResult = null,
  fullAudioProgress = null,
  fullAudioError = null,
  videoFrames = [],
  selectedFrameIdx = 0,
  onFrameIdxChange,
  extractionMode = 'horizontal',
  scanPosition = 60,
  roiX = 80,
  roiY = 80,
  roiRadius = 3,
  videoComponent = 'luminance',
  fullVideoResult = null,
  fullVideoProgress = null,
  fullVideoError = null,
  videoRecAudioUrl = null,
}: SuperheterodynePanelProps) {
  const [stageTab, setStageTab] = useState<ReceiverStageTab>('overview');
  const [controlSection, setControlSection] = useState<
    'tx' | 'channel' | 'rf-lo' | 'if-det'
  >('rf-lo');
  const [activeExpNote, setActiveExpNote] = useState<string | null>(null);

  const patch = (partial: Partial<SuperhetParams>) => {
    onChange({ ...params, ...partial });
  };

  const m = result.metrics;
  const rfMin = isAudio ? 6000 : 80;
  const rfMax = isAudio ? 22000 : 320;
  const rfStep = isAudio ? 500 : 5;
  const ifMin = isAudio ? 1500 : 20;
  const ifMax = isAudio ? 7000 : 120;
  const ifStep = isAudio ? 250 : 5;
  const bwStep = isAudio ? 100 : 2;
  const lpfMin = isAudio ? 400 : 4;
  const lpfMax = isAudio ? 4500 : 80;
  const lpfStep = isAudio ? 100 : 1;

  // Decimated time vectors for responsive plots
  const timeSubset = useMemo(() => {
    const idxs = decimateIndices(result.t.length, 1300);
    return {
      t: idxs.map((i) => result.t[i]),
      orig: idxs.map((i) => result.originalMessage[i]),
      tx: idxs.map((i) => result.transmittedSignal[i]),
      chRx: idxs.map((i) => result.channelOutput[i]),
      rfOut: idxs.map((i) => result.rfPreselectorOut[i]),
      lnaOut: idxs.map((i) => result.lnaOut[i]),
      lo: idxs.map((i) => result.loSignal[i]),
      mix: idxs.map((i) => result.mixerOut[i]),
      ifFilt: idxs.map((i) => result.ifFilterOut[i]),
      ifAmp: idxs.map((i) => result.ifAmpOut[i]),
      rec: idxs.map((i) => result.recoveredOutput[i]),
      err: idxs.map((i) => result.errorWaveform[i]),
    };
  }, [result]);

  const rfSpecMax = Math.max(m.rfFreqHz, m.loActualFreqHz, m.imageFreqHz, m.adjacentFreqHz) * 1.25;
  const mixerSpecMax = Math.min(result.metrics.fsUsedHz * 0.49, m.sumFreqHz * 1.15);

  const rfPreSpecIn = useMemo(
    () => decimateSpectrum(result.spectrumChannelRx.freqsSingle, result.spectrumChannelRx.ampSingle, 0, rfSpecMax),
    [result.spectrumChannelRx, rfSpecMax]
  );
  const rfPreSpecOut = useMemo(
    () => decimateSpectrum(result.spectrumRfOut.freqsSingle, result.spectrumRfOut.ampSingle, 0, rfSpecMax),
    [result.spectrumRfOut, rfSpecMax]
  );
  const mixerSpec = useMemo(
    () => decimateSpectrum(result.spectrumMixerOut.freqsSingle, result.spectrumMixerOut.ampSingle, 0, mixerSpecMax),
    [result.spectrumMixerOut, mixerSpecMax]
  );
  const ifFiltSpec = useMemo(
    () => decimateSpectrum(result.spectrumIfFiltered.freqsSingle, result.spectrumIfFiltered.ampSingle, 0, mixerSpecMax),
    [result.spectrumIfFiltered, mixerSpecMax]
  );
  const recSpec = useMemo(
    () => decimateSpectrum(result.spectrumRecovered.freqsSingle, result.spectrumRecovered.ampSingle, 0, lpfMax * 1.6),
    [result.spectrumRecovered, lpfMax]
  );
  const origSpec = useMemo(
    () => decimateSpectrum(result.spectrumOrig.freqsSingle, result.spectrumOrig.ampSingle, 0, lpfMax * 1.6),
    [result.spectrumOrig, lpfMax]
  );

  // 10 Interactive Experiments (Part 6)
  const experiments = [
    {
      id: 'exp-1',
      title: '1. High-Side vs. Low-Side Injection',
      desc: 'Switches between f_LO = f_RF + f_IF and f_LO = f_RF − f_IF while keeping f_IF constant.',
      note: 'Compare the LO frequency and Image frequency readouts: High-side places f_LO above f_RF and f_image = f_RF + 2f_IF; Low-side places f_LO below f_RF and f_image = f_RF − 2f_IF.',
      apply: () => {
        const base = createDefaultSuperhetParams(isAudio);
        onChange({
          ...base,
          injectionMode: params.injectionMode === 'high-side' ? 'low-side' : 'high-side',
        });
        setStageTab('lo-mixer');
      },
    },
    {
      id: 'exp-2',
      title: '2. RF-to-IF Frequency Conversion',
      desc: 'Inspects Mixer multiplication (v_LNA × v_LO) generating difference f_IF and sum f_RF + f_LO.',
      note: 'Open the LO & Mixer stage: Mixer Output Spectrum shows two distinct spectral peaks at f_IF = |f_RF − f_LO| and f_sum = f_RF + f_LO.',
      apply: () => {
        onChange(createDefaultSuperhetParams(isAudio));
        setStageTab('lo-mixer');
      },
    },
    {
      id: 'exp-3',
      title: '3. Image Frequency Aliasing',
      desc: 'Injects an interferer at f_image = f_RF ± 2f_IF with RF Preselector bypassed.',
      note: 'Notice how the interferer at f_image mixes with f_LO to land directly on f_IF = |f_image − f_LO|, corrupting the recovered output!',
      apply: () => {
        const base = createDefaultSuperhetParams(isAudio);
        onChange({
          ...base,
          rfBypass: true,
          imageInterfererEnabled: true,
          imageAmplitude: 1.4,
          noiseEnabled: false,
        });
        setStageTab('rf-lna');
      },
    },
    {
      id: 'exp-4',
      title: '4. RF Preselector Image Rejection',
      desc: 'Enables narrow 6th-order RF Preselector to suppress the image frequency before the mixer.',
      note: 'With the RF Preselector active and tuned to f_RF, the image signal at f_image is attenuated before mixing, restoring clean recovered output.',
      apply: () => {
        const base = createDefaultSuperhetParams(isAudio);
        onChange({
          ...base,
          rfBypass: false,
          rfFilterOrder: 6,
          rfBandwidthHz: isAudio ? 3500 : 45,
          imageInterfererEnabled: true,
          imageAmplitude: 1.4,
          noiseEnabled: false,
        });
        setStageTab('rf-lna');
      },
    },
    {
      id: 'exp-5',
      title: '5. IF Bandwidth & Selectivity',
      desc: 'Tests narrow vs wide IF filter against an adjacent RF signal that slips past the RF preselector.',
      note: 'The adjacent signal enters the mixer and lands near f_IF + Δf_adj. Narrowing IF Bandwidth rejects it cleanly.',
      apply: () => {
        const base = createDefaultSuperhetParams(isAudio);
        onChange({
          ...base,
          adjacentInterfererEnabled: true,
          adjacentOffsetHz: isAudio ? 2600 : 28,
          adjacentAmplitude: 1.5,
          rfBandwidthHz: isAudio ? 8000 : 100,
          ifBandwidthHz: isAudio ? 2600 : 26,
          ifFilterOrder: 6,
        });
        setStageTab('if-strip');
      },
    },
    {
      id: 'exp-6',
      title: '6. Local Oscillator Frequency Error',
      desc: 'Applies LO offset Δf_LO and drift so the downconverted IF signal shifts away from f_IF,center.',
      note: 'LO frequency error detunes the IF signal inside the IF filter passband and causes coherent beating/distortion in the detector.',
      apply: () => {
        const base = createDefaultSuperhetParams(isAudio);
        onChange({
          ...base,
          modulationType: 'dsb-sc',
          loFreqOffsetHz: isAudio ? 180 : 3,
          loDriftHz: isAudio ? 120 : 2,
          noiseEnabled: false,
        });
        setStageTab('lo-mixer');
      },
    },
    {
      id: 'exp-7',
      title: '7. Receiver Noise Figure (Friis)',
      desc: 'Compares high-NF/low-gain LNA vs low-NF/high-gain LNA using Friis cascaded noise figure.',
      note: 'When LNA Gain drops and LNA NF rises to 9 dB, downstream Mixer/IF noise degrades Friis NF_total and Output SNR.',
      apply: () => {
        const base = createDefaultSuperhetParams(isAudio);
        onChange({
          ...base,
          lnaGainDb: 4,
          lnaNoiseFigureDb: 9.0,
          mixerNoiseFigureDb: 8.0,
          channelSnrDb: 18,
        });
        setStageTab('rf-lna');
      },
    },
    {
      id: 'exp-8',
      title: '8. Multiple RF Signals & Adjacent Channel',
      desc: 'Simulates desired RF carrier alongside a strong adjacent-channel transmitter.',
      note: 'Inspect both RF Preselector spectrum and Mixer/IF spectra to trace how RF and IF stages isolate the desired station.',
      apply: () => {
        const base = createDefaultSuperhetParams(isAudio);
        onChange({
          ...base,
          adjacentInterfererEnabled: true,
          adjacentOffsetHz: isAudio ? 3200 : 35,
          adjacentAmplitude: 1.8,
          rfBandwidthHz: isAudio ? 4500 : 50,
          ifBandwidthHz: isAudio ? 3000 : 30,
        });
        setStageTab('if-strip');
      },
    },
    {
      id: 'exp-9',
      title: '9. Receiver Sensitivity (Weak Signal)',
      desc: 'Attenuates channel by g = 0.15 (−16.5 dB) with low SNR and high LNA/IF gain + AGC.',
      note: 'Observe how low-noise LNA amplification + narrow IF filtering + AGC recover weak RF signals near the sensitivity floor.',
      apply: () => {
        const base = createDefaultSuperhetParams(isAudio);
        onChange({
          ...base,
          channelMode: 'impaired',
          channelGain: 0.15,
          noiseEnabled: true,
          channelSnrDb: 10,
          lnaGainDb: 24,
          lnaNoiseFigureDb: 1.2,
          ifAmpGainDb: 20,
          agcEnabled: true,
        });
        setStageTab('detector-output');
      },
    },
    {
      id: 'exp-10',
      title: '10. Recovered Signal Quality (FM Link)',
      desc: 'Switches transmitter and IF discriminator to FM with Carson bandwidth IF filtering.',
      note: 'Inspect clean FM baseband recovery via the IF Analytic Quadrature Discriminator and compare original vs recovered waveforms.',
      apply: () => {
        const base = createDefaultSuperhetParams(isAudio);
        onChange({
          ...base,
          modulationType: 'fm',
          ifBandwidthHz: isAudio ? 5500 : 65,
          channelSnrDb: 22,
        });
        setStageTab('detector-output');
      },
    },
  ];

  return (
    <div className="space-y-5">
      {/* Architecture Chain Header + Live Frequency Plan */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 space-y-3 shadow-[var(--card-shadow)]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Radio className="h-4 w-4 text-blue-600 dark:text-sky-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                End-to-End Link: Message Source → Transmitter → Channel → Superheterodyne Receiver → Output
              </h2>
            </div>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
              All 9 superheterodyne receiver stages process the live channel output sequentially in-browser.
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              onChange(createDefaultSuperhetParams(isAudio));
              setActiveExpNote(null);
            }}
            className="flex items-center gap-1 rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Link &amp; Receiver
          </button>
        </div>

        {/* 9-Stage Superhet Signal Flow Badges */}
        <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-mono">
          {[
            `1. RF Preselector (${m.rfLowerCutoffHz.toFixed(0)}–${m.rfUpperCutoffHz.toFixed(0)} Hz)`,
            `2. LNA (+${params.lnaGainDb.toFixed(0)} dB, NF ${params.lnaNoiseFigureDb.toFixed(1)} dB)`,
            `3. LO (${m.loActualFreqHz.toFixed(0)} Hz · ${params.injectionMode === 'high-side' ? 'High' : 'Low'})`,
            `4. Mixer (Δ=${m.ifActualFreqHz.toFixed(0)} Hz, Σ=${m.sumFreqHz.toFixed(0)} Hz)`,
            `5. IF Filter (${params.ifCenterFreqHz.toFixed(0)}±${(params.ifBandwidthHz / 2).toFixed(0)} Hz)`,
            `6. IF Amp (+${params.ifAmpGainDb.toFixed(0)} dB${params.agcEnabled ? ' + AGC' : ''})`,
            `7. Detector (${params.modulationType.toUpperCase()})`,
            `8. Baseband LPF (${params.basebandLpfCutoffHz.toFixed(0)} Hz)`,
            `9. Output (ρ=${m.correlation.toFixed(3)})`,
          ].map((label) => (
            <span
              key={label}
              className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2 py-0.5 text-slate-700 dark:text-slate-300"
            >
              {label}
            </span>
          ))}
        </div>

        {/* Key Frequency Plan & Friis Readouts */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-8 border-t border-slate-100 dark:border-slate-700/50 pt-3">
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
            <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">RF Carrier f_RF</div>
            <div className="font-mono text-xs font-semibold text-blue-700 dark:text-sky-300 tabular-nums">
              {m.rfFreqHz.toFixed(1)} Hz
            </div>
          </div>
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
            <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">LO Freq f_LO</div>
            <div className="font-mono text-xs font-semibold text-teal-700 dark:text-teal-300 tabular-nums">
              {m.loActualFreqHz.toFixed(1)} Hz
            </div>
          </div>
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
            <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">IF Actual f_IF</div>
            <div className="font-mono text-xs font-semibold text-cyan-800 dark:text-cyan-300 tabular-nums">
              {m.ifActualFreqHz.toFixed(1)} Hz
            </div>
          </div>
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
            <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">Image Freq f_img</div>
            <div className="font-mono text-xs font-semibold text-orange-700 dark:text-orange-300 tabular-nums">
              {m.imageFreqHz.toFixed(1)} Hz
            </div>
          </div>
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
            <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">RF Image Rej.</div>
            <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {m.rfImageRejectionDb.toFixed(1)} dB
            </div>
          </div>
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
            <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">Friis NF_total</div>
            <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {m.cascadedNoiseFigureDb.toFixed(2)} dB
            </div>
          </div>
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
            <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">Conv. Gain</div>
            <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              {m.conversionGainDb.toFixed(1)} dB
            </div>
          </div>
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2">
            <div className="text-[10px] uppercase text-slate-500 dark:text-slate-400">Output SNR / ρ</div>
            <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300 tabular-nums">
              {m.outputSnrDb.toFixed(1)} dB / {m.correlation.toFixed(3)}
            </div>
          </div>
        </div>
      </div>

      {/* Full-Recording Audio Players if Audio input selected */}
      {isAudio && audioData ? (
        <FullAudioPlayersCard
          audioData={audioData}
          origUrl={origAudioUrl}
          recUrl={recAudioUrl}
          fullResult={fullAudioResult}
          progress={fullAudioProgress}
          error={fullAudioError}
        />
      ) : isAudio ? (
        <AudioPlaybackComparisonCard
          title="End-to-End Superheterodyne Audio Playback (Original vs. Recovered)"
          subtitle={`Transmitted via ${params.modulationType.toUpperCase()} (${m.rfFreqHz} Hz → IF ${m.ifTargetFreqHz} Hz) through ${params.channelMode.toUpperCase()} channel`}
          channelLabel={audioChannelLabel}
          recoveredLabel={`Superhet Output (${params.modulationType.toUpperCase()})`}
          origUrl={origAudioUrl}
          recUrl={recAudioUrl}
          correlation={m.correlation}
          outputSnrDb={m.outputSnrDb}
          rmse={m.rmse}
        />
      ) : null}

      {/* Synchronized Full-Sequence Video + Embedded Audio Players if Video input selected */}
      {isVideo && videoFrames.length > 0 && onFrameIdxChange && (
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

      {/* Split Layout: System Parameter Controls (Left) + Stage Visualization Console (Right) */}
      <div className="grid grid-cols-1 gap-5 xl:grid-cols-12">
        {/* Left Parameter Console */}
        <div className="space-y-4 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 xl:col-span-4 shadow-[var(--card-shadow)]">
          <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
            {(
              [
                ['tx', '1. Transmitter'],
                ['channel', '2. Channel'],
                ['rf-lo', '3. RF, LNA & LO'],
                ['if-det', '4. IF & Detector'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setControlSection(id)}
                className={`rounded px-2 py-1.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                  controlSection === id
                    ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {controlSection === 'tx' && (
            <div className="space-y-3.5">
              <div className="space-y-1.5">
                <label className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 block">
                  Transmitter Modulation Type
                </label>
                <div className="grid grid-cols-3 gap-1">
                  {(
                    [
                      ['am', 'AM'],
                      ['dsb-sc', 'DSB-SC'],
                      ['ssb-usb', 'SSB-USB'],
                      ['ssb-lsb', 'SSB-LSB'],
                      ['fm', 'FM'],
                      ['pm', 'PM'],
                    ] as [SuperhetModulationType, string][]
                  ).map(([id, label]) => (
                    <button
                      key={id}
                      type="button"
                      onClick={() => patch({ modulationType: id })}
                      className={`rounded border px-2 py-1 text-[11px] font-semibold transition-colors ${
                        params.modulationType === id
                          ? 'border-blue-600 dark:border-sky-400 bg-blue-600 text-white'
                          : 'border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <ControlSlider
                label="Carrier Frequency (f_RF)"
                value={params.carrierFreqHz}
                min={rfMin}
                max={rfMax}
                step={rfStep}
                unit="Hz"
                decimals={0}
                onChange={(v) => patch({ carrierFreqHz: v, rfCenterFreqHz: v })}
              />

              <ControlSlider
                label="Carrier Amplitude (A_c)"
                value={params.carrierAmplitude}
                min={0.5}
                max={4.0}
                step={0.1}
                unit="V"
                decimals={1}
                onChange={(v) => patch({ carrierAmplitude: v })}
              />

              <ControlSlider
                label="Message Amplitude Gain"
                value={params.messageAmplitudeGain}
                min={0.2}
                max={2.5}
                step={0.1}
                unit="×"
                decimals={1}
                onChange={(v) => patch({ messageAmplitudeGain: v })}
              />

              <ControlSlider
                label="Transmission Gain (G_TX)"
                value={params.txGain}
                min={0.2}
                max={2.5}
                step={0.1}
                unit="V/V"
                decimals={1}
                helperText={`TX Power P_TX = ${m.txPowerW.toFixed(3)} W`}
                onChange={(v) => patch({ txGain: v })}
              />

              {params.modulationType === 'am' && (
                <ControlSlider
                  label="AM Modulation Index (μ)"
                  value={params.amModIndex}
                  min={0.1}
                  max={1.3}
                  step={0.05}
                  unit="—"
                  decimals={2}
                  onChange={(v) => patch({ amModIndex: v })}
                />
              )}

              {params.modulationType === 'fm' && (
                <ControlSlider
                  label="FM Peak Deviation (Δf)"
                  value={params.fmDeviationHz}
                  min={isAudio ? 400 : 4}
                  max={isAudio ? 4000 : 40}
                  step={isAudio ? 100 : 1}
                  unit="Hz"
                  decimals={0}
                  onChange={(v) => patch({ fmDeviationHz: v })}
                />
              )}

              {params.modulationType === 'pm' && (
                <ControlSlider
                  label="PM Phase Sensitivity (k_p)"
                  value={params.pmSensitivityRad}
                  min={0.2}
                  max={3.0}
                  step={0.1}
                  unit="rad"
                  decimals={1}
                  onChange={(v) => patch({ pmSensitivityRad: v })}
                />
              )}

              {/* Multi-Signal RF Environment */}
              <div className="space-y-2.5 border-t border-slate-200 dark:border-slate-700/60 pt-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  RF Interference Environment
                </div>
                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Image Frequency Interferer ({m.imageFreqHz.toFixed(0)} Hz)</span>
                  <input
                    type="checkbox"
                    checked={params.imageInterfererEnabled}
                    onChange={(e) => patch({ imageInterfererEnabled: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                  />
                </label>
                {params.imageInterfererEnabled && (
                  <ControlSlider
                    label="Image Interferer Amplitude"
                    value={params.imageAmplitude}
                    min={0.2}
                    max={3.0}
                    step={0.1}
                    unit="V"
                    decimals={1}
                    onChange={(v) => patch({ imageAmplitude: v })}
                  />
                )}

                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Adjacent-Channel Signal ({m.adjacentFreqHz.toFixed(0)} Hz)</span>
                  <input
                    type="checkbox"
                    checked={params.adjacentInterfererEnabled}
                    onChange={(e) => patch({ adjacentInterfererEnabled: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                  />
                </label>
                {params.adjacentInterfererEnabled && (
                  <>
                    <ControlSlider
                      label="Adjacent Offset (Δf_adj)"
                      value={params.adjacentOffsetHz}
                      min={isAudio ? 1000 : 12}
                      max={isAudio ? 6000 : 80}
                      step={isAudio ? 200 : 2}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => patch({ adjacentOffsetHz: v })}
                    />
                    <ControlSlider
                      label="Adjacent Amplitude"
                      value={params.adjacentAmplitude}
                      min={0.2}
                      max={3.0}
                      step={0.1}
                      unit="V"
                      decimals={1}
                      onChange={(v) => patch({ adjacentAmplitude: v })}
                    />
                  </>
                )}
              </div>
            </div>
          )}

          {controlSection === 'channel' && (
            <ChannelControlsCard
              channelMode={params.channelMode}
              onChannelModeChange={(v) => patch({ channelMode: v })}
              channelGain={params.channelGain}
              onChannelGainChange={(v) => patch({ channelGain: v })}
              noiseEnabled={params.noiseEnabled}
              onNoiseEnabledChange={(v) => patch({ noiseEnabled: v })}
              channelSnrDb={params.channelSnrDb}
              onChannelSnrDbChange={(v) => patch({ channelSnrDb: v })}
              bandwidthLimitEnabled={params.channelBandwidthEnabled}
              onBandwidthLimitEnabledChange={(v) => patch({ channelBandwidthEnabled: v })}
              channelBandwidthHz={params.channelBandwidthHz}
              onChannelBandwidthHzChange={(v) => patch({ channelBandwidthHz: v })}
              bwMinHz={isAudio ? 1000 : 20}
              bwMaxHz={isAudio ? 14000 : 280}
              bwStepHz={bwStep}
              phaseDistortionDeg={params.channelPhaseDistortionDeg}
              onPhaseDistortionDegChange={(v) => patch({ channelPhaseDistortionDeg: v })}
              freqSelectiveEnabled={params.channelFreqSelectiveEnabled}
              onFreqSelectiveEnabledChange={(v) => patch({ channelFreqSelectiveEnabled: v })}
              freqSelectiveTiltDb={params.channelFreqSelectiveTiltDb}
              onFreqSelectiveTiltDbChange={(v) => patch({ channelFreqSelectiveTiltDb: v })}
              freqSelectiveNotchDepthDb={params.channelFreqSelectiveNotchDepthDb}
              onFreqSelectiveNotchDepthDbChange={(v) =>
                patch({ channelFreqSelectiveNotchDepthDb: v })
              }
            />
          )}

          {controlSection === 'rf-lo' && (
            <div className="space-y-3.5">
              {/* Stage 1: RF Preselector */}
              <div className="space-y-2.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-3">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    1. RF Preselector Filter
                  </span>
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={params.rfBypass}
                      onChange={(e) => patch({ rfBypass: e.target.checked })}
                      className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                    />
                    Bypass
                  </label>
                </div>

                {!params.rfBypass && (
                  <>
                    <div className="grid grid-cols-2 gap-2">
                      <select
                        value={params.rfFilterType}
                        onChange={(e) =>
                          patch({ rfFilterType: e.target.value as SuperhetFilterType })
                        }
                        className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs"
                      >
                        <option value="butterworth">Butterworth</option>
                        <option value="chebyshev">Chebyshev</option>
                        <option value="ideal">Brick-Wall</option>
                      </select>
                      <select
                        value={params.rfFilterOrder}
                        onChange={(e) => patch({ rfFilterOrder: Number(e.target.value) })}
                        className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs"
                      >
                        {[2, 3, 4, 5, 6, 8].map((ord) => (
                          <option key={ord} value={ord}>
                            Order {ord}
                          </option>
                        ))}
                      </select>
                    </div>
                    <ControlSlider
                      label="RF Center Frequency"
                      value={params.rfCenterFreqHz}
                      min={rfMin}
                      max={rfMax}
                      step={rfStep}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => patch({ rfCenterFreqHz: v })}
                    />
                    <ControlSlider
                      label="RF Bandwidth (B_RF)"
                      value={params.rfBandwidthHz}
                      min={isAudio ? 1500 : 20}
                      max={isAudio ? 16000 : 250}
                      step={bwStep}
                      unit="Hz"
                      decimals={0}
                      helperText={`f_L=${m.rfLowerCutoffHz.toFixed(0)} Hz, f_H=${m.rfUpperCutoffHz.toFixed(0)} Hz`}
                      onChange={(v) => patch({ rfBandwidthHz: v })}
                    />
                    <div className="grid grid-cols-1 gap-2 pt-1 border-t border-slate-200/70 dark:border-slate-700/50">
                      <ControlSlider
                        label="Lower Cutoff (f_L)"
                        value={m.rfLowerCutoffHz}
                        min={isAudio ? 1000 : 10}
                        max={Math.max(isAudio ? 16000 : 260, m.rfUpperCutoffHz - (isAudio ? 800 : 10))}
                        step={bwStep}
                        unit="Hz"
                        decimals={0}
                        onChange={(newFL) => {
                          const minSpan = isAudio ? 800 : 10;
                          const fH = Math.max(newFL + minSpan, m.rfUpperCutoffHz);
                          const bw = fH - newFL;
                          patch({
                            rfCenterFreqHz: newFL + bw / 2,
                            rfBandwidthHz: bw,
                          });
                        }}
                      />
                      <ControlSlider
                        label="Upper Cutoff (f_H)"
                        value={m.rfUpperCutoffHz}
                        min={Math.max(isAudio ? 2500 : 30, m.rfLowerCutoffHz + (isAudio ? 800 : 10))}
                        max={isAudio ? 26000 : 400}
                        step={bwStep}
                        unit="Hz"
                        decimals={0}
                        onChange={(newFH) => {
                          const minSpan = isAudio ? 800 : 10;
                          const fL = Math.max(1, Math.min(newFH - minSpan, m.rfLowerCutoffHz));
                          const bw = newFH - fL;
                          patch({
                            rfCenterFreqHz: fL + bw / 2,
                            rfBandwidthHz: bw,
                          });
                        }}
                      />
                    </div>
                  </>
                )}
              </div>

              {/* Stage 2: LNA */}
              <div className="space-y-2.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  2. Low-Noise Amplifier (LNA)
                </div>
                <ControlSlider
                  label="LNA Gain"
                  value={params.lnaGainDb}
                  min={0}
                  max={30}
                  step={1}
                  unit="dB"
                  decimals={0}
                  onChange={(v) => patch({ lnaGainDb: v })}
                />
                <ControlSlider
                  label="LNA Noise Figure (NF)"
                  value={params.lnaNoiseFigureDb}
                  min={0.5}
                  max={12}
                  step={0.5}
                  unit="dB"
                  decimals={1}
                  onChange={(v) => patch({ lnaNoiseFigureDb: v })}
                />
                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Enable LNA Compression (P1dB)</span>
                  <input
                    type="checkbox"
                    checked={params.lnaCompressionEnabled}
                    onChange={(e) => patch({ lnaCompressionEnabled: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                  />
                </label>
                {params.lnaCompressionEnabled && (
                  <ControlSlider
                    label="LNA P1dB Threshold"
                    value={params.lnaP1dBV}
                    min={0.5}
                    max={8.0}
                    step={0.5}
                    unit="V"
                    decimals={1}
                    onChange={(v) => patch({ lnaP1dBV: v })}
                  />
                )}
              </div>

              {/* Stage 3: Local Oscillator */}
              <div className="space-y-2.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                    3. Local Oscillator (LO)
                  </span>
                  <div className="inline-flex rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => patch({ injectionMode: 'high-side' as SuperhetInjectionMode })}
                      className={`rounded px-2 py-0.5 font-semibold ${
                        params.injectionMode === 'high-side'
                          ? 'bg-teal-700 text-white'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      High-Side
                    </button>
                    <button
                      type="button"
                      onClick={() => patch({ injectionMode: 'low-side' as SuperhetInjectionMode })}
                      className={`rounded px-2 py-0.5 font-semibold ${
                        params.injectionMode === 'low-side'
                          ? 'bg-teal-700 text-white'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Low-Side
                    </button>
                  </div>
                </div>

                <ControlSlider
                  label="Target IF Frequency (f_IF)"
                  value={params.ifTargetFreqHz}
                  min={ifMin}
                  max={ifMax}
                  step={ifStep}
                  unit="Hz"
                  decimals={0}
                  helperText={`Ideal f_LO = ${m.loIdealFreqHz.toFixed(0)} Hz | Image = ${m.imageFreqHz.toFixed(0)} Hz`}
                  onChange={(v) => patch({ ifTargetFreqHz: v, ifCenterFreqHz: v })}
                />
                <ControlSlider
                  label="LO Frequency Offset (Δf_LO)"
                  value={params.loFreqOffsetHz}
                  min={isAudio ? -500 : -12}
                  max={isAudio ? 500 : 12}
                  step={isAudio ? 20 : 0.5}
                  unit="Hz"
                  decimals={1}
                  onChange={(v) => patch({ loFreqOffsetHz: v })}
                />
                <ControlSlider
                  label="LO Frequency Drift"
                  value={params.loDriftHz}
                  min={isAudio ? -300 : -8}
                  max={isAudio ? 300 : 8}
                  step={isAudio ? 20 : 0.5}
                  unit="Hz"
                  decimals={1}
                  onChange={(v) => patch({ loDriftHz: v })}
                />
                <ControlSlider
                  label="LO Amplitude / Phase"
                  value={params.loPhaseDeg}
                  min={-90}
                  max={90}
                  step={5}
                  unit="deg"
                  decimals={0}
                  onChange={(v) => patch({ loPhaseDeg: v })}
                />
                <ControlSlider
                  label="LO Amplitude (A_LO)"
                  value={params.loAmplitude}
                  min={0.5}
                  max={3.0}
                  step={0.1}
                  unit="V"
                  decimals={1}
                  onChange={(v) => patch({ loAmplitude: v })}
                />
              </div>
            </div>
          )}

          {controlSection === 'if-det' && (
            <div className="space-y-3.5">
              {/* Stage 4: Mixer */}
              <div className="space-y-2.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  4. Mixer Stage
                </div>
                <ControlSlider
                  label="Mixer Conversion Gain"
                  value={params.mixerConversionGainDb}
                  min={-8}
                  max={6}
                  step={1}
                  unit="dB"
                  decimals={0}
                  onChange={(v) => patch({ mixerConversionGainDb: v })}
                />
                <ControlSlider
                  label="Mixer Noise Figure"
                  value={params.mixerNoiseFigureDb}
                  min={2}
                  max={12}
                  step={0.5}
                  unit="dB"
                  decimals={1}
                  onChange={(v) => patch({ mixerNoiseFigureDb: v })}
                />
              </div>

              {/* Stage 5: IF Filter */}
              <div className="space-y-2.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  5. Intermediate Frequency (IF) Filter
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <select
                    value={params.ifFilterType}
                    onChange={(e) =>
                      patch({ ifFilterType: e.target.value as SuperhetFilterType })
                    }
                    className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs"
                  >
                    <option value="butterworth">Butterworth</option>
                    <option value="chebyshev">Chebyshev</option>
                    <option value="ideal">Brick-Wall</option>
                  </select>
                  <select
                    value={params.ifFilterOrder}
                    onChange={(e) => patch({ ifFilterOrder: Number(e.target.value) })}
                    className="rounded border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-2 py-1 text-xs"
                  >
                    {[2, 3, 4, 5, 6, 8].map((ord) => (
                      <option key={ord} value={ord}>
                        Order {ord}
                      </option>
                    ))}
                  </select>
                </div>
                <ControlSlider
                  label="IF Center Frequency"
                  value={params.ifCenterFreqHz}
                  min={ifMin}
                  max={ifMax}
                  step={ifStep}
                  unit="Hz"
                  decimals={0}
                  onChange={(v) => patch({ ifCenterFreqHz: v })}
                />
                <ControlSlider
                  label="IF Bandwidth (B_IF)"
                  value={params.ifBandwidthHz}
                  min={isAudio ? 800 : 10}
                  max={isAudio ? 8000 : 120}
                  step={bwStep}
                  unit="Hz"
                  decimals={0}
                  onChange={(v) => patch({ ifBandwidthHz: v })}
                />
                <ControlSlider
                  label="IF Filter Passband Gain"
                  value={params.ifPassbandGainDb}
                  min={-6}
                  max={6}
                  step={1}
                  unit="dB"
                  decimals={0}
                  onChange={(v) => patch({ ifPassbandGainDb: v })}
                />
              </div>

              {/* Stage 6: IF Amplifier */}
              <div className="space-y-2.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  6. IF Amplifier &amp; AGC
                </div>
                <ControlSlider
                  label="IF Amplifier Gain"
                  value={params.ifAmpGainDb}
                  min={0}
                  max={30}
                  step={1}
                  unit="dB"
                  decimals={0}
                  onChange={(v) => patch({ ifAmpGainDb: v })}
                />
                <ControlSlider
                  label="IF Amp Noise Figure"
                  value={params.ifAmpNoiseFigureDb}
                  min={1}
                  max={10}
                  step={0.5}
                  unit="dB"
                  decimals={1}
                  onChange={(v) => patch({ ifAmpNoiseFigureDb: v })}
                />
                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Enable Receiver AGC</span>
                  <input
                    type="checkbox"
                    checked={params.agcEnabled}
                    onChange={(e) => patch({ agcEnabled: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                  />
                </label>
                <label className="flex items-center justify-between text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                  <span>Enable IF Compression (P1dB)</span>
                  <input
                    type="checkbox"
                    checked={params.ifAmpCompressionEnabled}
                    onChange={(e) => patch({ ifAmpCompressionEnabled: e.target.checked })}
                    className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                  />
                </label>
              </div>

              {/* Stage 7 & 8: Detector & Baseband LPF */}
              <div className="space-y-2.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/80 p-3">
                <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                  7–8. Detector &amp; Baseband LPF
                </div>
                {params.modulationType === 'am' ? (
                  <div className="inline-flex w-full rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-0.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => patch({ amDetectorType: 'coherent' as SuperhetAmDetectorType })}
                      className={`flex-1 rounded py-1 font-semibold ${
                        params.amDetectorType === 'coherent'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Coherent Product
                    </button>
                    <button
                      type="button"
                      onClick={() => patch({ amDetectorType: 'envelope' as SuperhetAmDetectorType })}
                      className={`flex-1 rounded py-1 font-semibold ${
                        params.amDetectorType === 'envelope'
                          ? 'bg-blue-600 text-white'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Envelope Detector
                    </button>
                  </div>
                ) : (
                  <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-2.5 py-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300">
                    Matched Detector: {m.detectorUsed}
                  </div>
                )}

                <ControlSlider
                  label="Baseband LPF Cutoff"
                  value={params.basebandLpfCutoffHz}
                  min={lpfMin}
                  max={lpfMax}
                  step={lpfStep}
                  unit="Hz"
                  decimals={0}
                  onChange={(v) => patch({ basebandLpfCutoffHz: v })}
                />
              </div>
            </div>
          )}
        </div>

        {/* Right Stage Visualization Tabs */}
        <div className="space-y-4 xl:col-span-8">
          <div className="flex flex-wrap items-center gap-1 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-1.5 shadow-[var(--card-shadow)]">
            {(
              [
                ['overview', 'Channel & End-to-End'],
                ['rf-lna', 'RF Preselector & LNA'],
                ['lo-mixer', 'Local Oscillator & Mixer'],
                ['if-strip', 'IF Filter & IF Amp'],
                ['detector-output', 'Detector & Output Stage'],
                ['experiments', '10 Receiver Experiments'],
              ] as [ReceiverStageTab, string][]
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setStageTab(id)}
                className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  stageTab === id
                    ? 'bg-slate-900 dark:bg-sky-600 dark:shadow-[0_0_12px_rgba(56,189,248,0.3)] text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {activeExpNote && (
            <div className="rounded-md border border-blue-200 dark:border-sky-400/30 bg-blue-50/70 dark:bg-sky-500/15 px-4 py-2.5 text-xs text-blue-900 dark:text-sky-200">
              <span className="font-semibold">Experiment Guide: </span>
              {activeExpNote}
            </div>
          )}

          {stageTab === 'overview' && (
            <div className="space-y-4">
              <ChannelAnalysisPanel
                title={`Transmitter (${params.modulationType.toUpperCase()}) & Communication Channel`}
                channelMode={params.channelMode}
                t={result.t}
                transmitted={result.transmittedSignal}
                received={result.channelOutput}
                noise={result.channelNoise}
                channelFreqsHz={result.channelFreqsHz}
                channelResponseMag={result.channelResponseMag}
                spectrumTx={result.spectrumTx}
                spectrumRx={result.spectrumChannelRx}
                maxSpectrumFreqHz={rfSpecMax}
                txPowerW={m.txPowerW}
                rxPowerW={m.channelRxPowerW}
                noisePowerW={m.channelNoisePowerW}
                measuredSnrDb={m.channelSnrDb}
                effectiveBandwidthHz={
                  params.channelMode === 'ideal' || !params.channelBandwidthEnabled
                    ? Infinity
                    : params.channelBandwidthHz
                }
                effectiveGain={params.channelMode === 'ideal' ? 1 : params.channelGain}
                phaseDistortionDeg={
                  params.channelMode === 'ideal' ? 0 : params.channelPhaseDistortionDeg
                }
                hasFreqSelective={
                  params.channelMode === 'impaired' && params.channelFreqSelectiveEnabled
                }
              />

              <PlotlyChart
                data={[
                  {
                    x: timeSubset.t,
                    y: timeSubset.orig,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Original Message m(t)',
                    line: { color: SIGNAL_COLORS.originalMessage, width: 2.2 },
                  },
                  {
                    x: timeSubset.t,
                    y: timeSubset.rec,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Superhet Recovered Output m̂(t)',
                    line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.0, dash: 'dash' },
                  },
                ]}
                layout={{
                  title: {
                    text:
                      isAudio || isVideo
                        ? 'Inspection Window: Original vs. Superheterodyne Recovered Output'
                        : 'Original Message vs. Superheterodyne Recovered Output',
                  },
                  xaxis: { title: { text: 'Time / Scan Axis' } },
                  yaxis: { title: { text: 'Amplitude (V)' } },
                }}
                height={300}
              />

              {(isAudio || isVideo) && (fullAudioResult || fullVideoResult) && (
                <MultimediaPerformanceSection
                  fullAudioResult={isAudio ? fullAudioResult : null}
                  fullVideoResult={isVideo ? fullVideoResult : null}
                  selectedFrameIdx={selectedFrameIdx}
                />
              )}
            </div>
          )}

          {stageTab === 'rf-lna' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 sm:grid-cols-4 shadow-[var(--card-shadow)]">
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">RF Passband [f_L, f_H]</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {m.rfLowerCutoffHz.toFixed(0)}–{m.rfUpperCutoffHz.toFixed(0)} Hz
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Image Rejection</div>
                  <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    {m.rfImageRejectionDb.toFixed(1)} dB (@ {m.imageFreqHz.toFixed(0)} Hz)
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">LNA Input → Output Power</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {m.lnaInputPowerW.toFixed(3)} → {m.lnaOutputPowerW.toFixed(3)} W
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Friis Total NF</div>
                  <div className="font-mono text-xs font-semibold text-blue-700 dark:text-sky-300">
                    {m.cascadedNoiseFigureDb.toFixed(2)} dB
                  </div>
                </div>
              </div>

              <PlotlyChart
                data={[
                  {
                    x: result.rfResponseFreqsHz.filter((f) => f <= rfSpecMax),
                    y: result.rfResponseMag.slice(
                      0,
                      result.rfResponseFreqsHz.filter((f) => f <= rfSpecMax).length
                    ),
                    type: 'scatter',
                    mode: 'lines',
                    name: '|H_RF(f)| Preselector Response',
                    line: { color: SIGNAL_COLORS.filterResponse, width: 2.2 },
                    fill: 'tozeroy',
                    fillcolor: 'rgba(71, 85, 105, 0.10)',
                  },
                ]}
                layout={{
                  title: {
                    text: `Stage 1: RF Preselector Frequency Response (${params.rfBypass ? 'BYPASSED' : `${params.rfFilterType}, Order ${params.rfFilterOrder}`})`,
                  },
                  xaxis: { title: { text: 'Frequency (Hz)' } },
                  yaxis: { title: { text: '|H_RF(f)|' }, rangemode: 'tozero' },
                }}
                height={260}
              />

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <PlotlyChart
                  data={[
                    {
                      x: rfPreSpecIn.f,
                      y: rfPreSpecIn.a,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Preselector Input |R(f)|',
                      line: { color: SIGNAL_COLORS.channelOutput, width: 1.8 },
                    },
                    {
                      x: rfPreSpecOut.f,
                      y: rfPreSpecOut.a,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Preselector Output |V_RF(f)|',
                      line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.8, dash: 'dash' },
                    },
                  ]}
                  layout={{
                    title: { text: 'RF Preselector Input vs. Output Spectrum' },
                    xaxis: { title: { text: 'Frequency (Hz)' } },
                    yaxis: { title: { text: 'Amplitude (V)' }, rangemode: 'tozero' },
                  }}
                  height={270}
                />
                <PlotlyChart
                  data={[
                    {
                      x: timeSubset.t,
                      y: timeSubset.chRx,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'RF Antenna Input',
                      line: { color: SIGNAL_COLORS.channelOutput, width: 1.5 },
                    },
                    {
                      x: timeSubset.t,
                      y: timeSubset.lnaOut,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'LNA Output v_LNA(t)',
                      line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.4, dash: 'dot' },
                    },
                  ]}
                  layout={{
                    title: { text: 'Stage 1–2 Time Waveforms: Antenna vs. LNA Output' },
                    xaxis: { title: { text: 'Time (s)' } },
                    yaxis: { title: { text: 'Voltage (V)' } },
                  }}
                  height={270}
                />
              </div>
            </div>
          )}

          {stageTab === 'lo-mixer' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 sm:grid-cols-4 shadow-[var(--card-shadow)]">
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Injection Mode</div>
                  <div className="font-mono text-xs font-semibold text-teal-700 dark:text-teal-300">
                    {params.injectionMode === 'high-side'
                      ? 'High-Side (f_RF + f_IF)'
                      : 'Low-Side (f_RF − f_IF)'}
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Local Oscillator f_LO</div>
                  <div className="font-mono text-xs font-semibold text-teal-700 dark:text-teal-300">
                    {m.loActualFreqHz.toFixed(2)} Hz
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Difference Freq (f_IF)</div>
                  <div className="font-mono text-xs font-semibold text-cyan-800 dark:text-cyan-300">
                    {m.ifActualFreqHz.toFixed(2)} Hz
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Sum Freq (f_RF + f_LO)</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {m.sumFreqHz.toFixed(2)} Hz
                  </div>
                </div>
              </div>

              <PlotlyChart
                data={[
                  {
                    x: mixerSpec.f,
                    y: mixerSpec.a,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Mixer Output |V_mix(f)|',
                    line: { color: SIGNAL_COLORS.ifSignal, width: 2.0 },
                    fill: 'tozeroy',
                    fillcolor: SIGNAL_FILLS.ifSignal,
                  },
                ]}
                layout={{
                  title: {
                    text: `Stage 4: Mixer Output Spectrum (Difference Peak @ ${m.ifActualFreqHz.toFixed(1)} Hz & Sum Peak @ ${m.sumFreqHz.toFixed(1)} Hz)`,
                  },
                  xaxis: { title: { text: 'Frequency (Hz)' } },
                  yaxis: { title: { text: 'Amplitude (V)' }, rangemode: 'tozero' },
                }}
                height={290}
              />

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <PlotlyChart
                  data={[
                    {
                      x: timeSubset.t.slice(0, 260),
                      y: timeSubset.lnaOut.slice(0, 260),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Mixer RF Input (LNA Out)',
                      line: { color: SIGNAL_COLORS.channelOutput, width: 1.5 },
                    },
                    {
                      x: timeSubset.t.slice(0, 260),
                      y: timeSubset.lo.slice(0, 260),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Local Oscillator v_LO(t)',
                      line: { color: SIGNAL_COLORS.localOscillator, width: 1.5, dash: 'dash' },
                    },
                  ]}
                  layout={{
                    title: { text: 'Stage 3–4: Mixer Input Signals (Zoomed)' },
                    xaxis: { title: { text: 'Time (s)' } },
                    yaxis: { title: { text: 'Voltage (V)' } },
                  }}
                  height={260}
                />
                <PlotlyChart
                  data={[
                    {
                      x: timeSubset.t.slice(0, 260),
                      y: timeSubset.mix.slice(0, 260),
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Mixer Output v_mix(t) = K·v_LNA·v_LO',
                      line: { color: SIGNAL_COLORS.ifSignal, width: 1.6 },
                    },
                  ]}
                  layout={{
                    title: { text: 'Stage 4: Mixer Product Waveform (Zoomed)' },
                    xaxis: { title: { text: 'Time (s)' } },
                    yaxis: { title: { text: 'Voltage (V)' } },
                  }}
                  height={260}
                />
              </div>
            </div>
          )}

          {stageTab === 'if-strip' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 sm:grid-cols-4 shadow-[var(--card-shadow)]">
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">IF Passband [f_L, f_H]</div>
                  <div className="font-mono text-xs font-semibold text-cyan-800 dark:text-cyan-300">
                    {m.ifLowerCutoffHz.toFixed(1)}–{m.ifUpperCutoffHz.toFixed(1)} Hz
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Sum Freq Rejection</div>
                  <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    {m.ifSumRejectionDb.toFixed(1)} dB
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Adjacent Channel Rej.</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {m.ifAdjacentRejectionDb.toFixed(1)} dB
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">IF Amp Output Power</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {m.ifAmpOutputPowerW.toFixed(3)} W
                  </div>
                </div>
              </div>

              <PlotlyChart
                data={[
                  {
                    x: result.ifResponseFreqsHz.filter((f) => f <= mixerSpecMax),
                    y: result.ifResponseMag.slice(
                      0,
                      result.ifResponseFreqsHz.filter((f) => f <= mixerSpecMax).length
                    ),
                    type: 'scatter',
                    mode: 'lines',
                    name: '|H_IF(f)| Filter Response',
                    line: { color: SIGNAL_COLORS.filterResponse, width: 2.2 },
                    fill: 'tozeroy',
                    fillcolor: 'rgba(71, 85, 105, 0.10)',
                  },
                ]}
                layout={{
                  title: {
                    text: `Stage 5: IF Bandpass Filter Frequency Response (${params.ifCenterFreqHz} Hz, B_IF = ${params.ifBandwidthHz} Hz)`,
                  },
                  xaxis: { title: { text: 'Frequency (Hz)' } },
                  yaxis: { title: { text: '|H_IF(f)|' }, rangemode: 'tozero' },
                }}
                height={250}
              />

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <PlotlyChart
                  data={[
                    {
                      x: mixerSpec.f,
                      y: mixerSpec.a,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Before IF Filter |V_mix(f)|',
                      line: { color: SIGNAL_COLORS.channelOutput, width: 1.6 },
                    },
                    {
                      x: ifFiltSpec.f,
                      y: ifFiltSpec.a,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'After IF Filter |V_IF(f)|',
                      line: { color: SIGNAL_COLORS.ifSignal, width: 2.0 },
                    },
                  ]}
                  layout={{
                    title: { text: 'Spectrum Before & After IF Filter (Sum & Adjacent Rejection)' },
                    xaxis: { title: { text: 'Frequency (Hz)' } },
                    yaxis: { title: { text: 'Amplitude (V)' }, rangemode: 'tozero' },
                  }}
                  height={270}
                />
                <PlotlyChart
                  data={[
                    {
                      x: timeSubset.t,
                      y: timeSubset.ifFilt,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'IF Filter Output',
                      line: { color: SIGNAL_COLORS.ifSignal, width: 1.6 },
                    },
                    {
                      x: timeSubset.t,
                      y: timeSubset.ifAmp,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'IF Amplifier Output',
                      line: { color: SIGNAL_COLORS.transmittedSignal, width: 1.4, dash: 'dot' },
                    },
                  ]}
                  layout={{
                    title: { text: 'Stage 5–6: IF Filter & IF Amplifier Waveforms' },
                    xaxis: { title: { text: 'Time (s)' } },
                    yaxis: { title: { text: 'Voltage (V)' } },
                  }}
                  height={270}
                />
              </div>
            </div>
          )}

          {stageTab === 'detector-output' && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-3 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 sm:grid-cols-5 shadow-[var(--card-shadow)]">
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Output Amplitude (RMS)</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {Math.sqrt(m.rxOutputPowerW).toFixed(3)} V
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Output SNR</div>
                  <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    {m.outputSnrDb.toFixed(2)} dB
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">RMSE</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {m.rmse.toFixed(4)} V
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Correlation (ρ)</div>
                  <div className="font-mono text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                    {m.correlation.toFixed(4)}
                  </div>
                </div>
                <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5">
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Sensitivity (MDS)</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 dark:text-slate-100">
                    {m.thermalSensitivityDbm.toFixed(1)} dBm
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <PlotlyChart
                  data={[
                    {
                      x: timeSubset.t,
                      y: timeSubset.orig,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Original Message m(t)',
                      line: { color: SIGNAL_COLORS.originalMessage, width: 2.2 },
                    },
                    {
                      x: timeSubset.t,
                      y: timeSubset.rec,
                      type: 'scatter',
                      mode: 'lines',
                      name: 'Recovered Output m̂(t)',
                      line: { color: SIGNAL_COLORS.recoveredSignal, width: 2.0, dash: 'dash' },
                    },
                  ]}
                  layout={{
                    title: { text: 'Stage 9: Original vs. Recovered Baseband Output' },
                    xaxis: { title: { text: 'Time (s)' } },
                    yaxis: { title: { text: 'Amplitude (V)' } },
                  }}
                  height={280}
                />
                <PlotlyChart
                  data={[
                    {
                      x: origSpec.f,
                      y: origSpec.a,
                      type: 'scatter',
                      mode: 'lines',
                      name: '|M(f)| Original',
                      line: { color: SIGNAL_COLORS.originalMessage, width: 2.0 },
                    },
                    {
                      x: recSpec.f,
                      y: recSpec.a,
                      type: 'scatter',
                      mode: 'lines',
                      name: '|M̂(f)| Recovered',
                      line: { color: SIGNAL_COLORS.recoveredSignal, width: 1.8, dash: 'dash' },
                    },
                  ]}
                  layout={{
                    title: { text: 'Recovered Signal Spectrum vs. Original Spectrum' },
                    xaxis: { title: { text: 'Frequency (Hz)' } },
                    yaxis: { title: { text: 'Magnitude (V)' }, rangemode: 'tozero' },
                  }}
                  height={280}
                />
              </div>

              <PlotlyChart
                data={[
                  {
                    x: timeSubset.t,
                    y: timeSubset.err,
                    type: 'scatter',
                    mode: 'lines',
                    name: 'Reconstruction Error e(t) = m̂(t) − m(t)',
                    line: { color: SIGNAL_COLORS.noise, width: 1.6 },
                    fill: 'tozeroy',
                    fillcolor: SIGNAL_FILLS.noise,
                  },
                ]}
                layout={{
                  title: { text: `Output Stage Reconstruction Error e(t) [RMSE = ${m.rmse.toFixed(4)} V]` },
                  xaxis: { title: { text: 'Time (s)' } },
                  yaxis: { title: { text: 'Error (V)' } },
                }}
                height={230}
              />
            </div>
          )}

          {stageTab === 'experiments' && (
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {experiments.map((exp) => (
                <div
                  key={exp.id}
                  className="flex flex-col justify-between rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-4 shadow-[var(--card-shadow)]"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900 dark:text-slate-100">
                      <FlaskConical className="h-3.5 w-3.5 text-blue-600 dark:text-sky-400 shrink-0" />
                      {exp.title}
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{exp.desc}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      exp.apply();
                      setActiveExpNote(exp.note);
                    }}
                    className="mt-3 w-full rounded-md border border-blue-600 dark:border-sky-400 bg-white dark:bg-[#131C2E] px-3 py-1.5 text-xs font-semibold text-blue-700 dark:text-sky-300 hover:bg-blue-50 dark:hover:bg-sky-500/15 transition-colors"
                  >
                    Run Experiment
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
