import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ArrowRight,
  ChevronRight,
  Pause,
  Play,
  Radio,
  RotateCcw,
  Volume2,
} from 'lucide-react';
import type { Data } from 'plotly.js';
import { PlotlyChart } from '../PlotlyChart';
import {
  computeSuperhetFrequencyPlan,
  type CompareSuperhetConfig,
  type ReceiverArchitectureMode,
  type SuperhetFrequencyPlan,
} from '../../dsp/compareSuperhet';
import type {
  BlockStageData,
  ComparisonCarrierConfig,
  DirectBaselineMetric,
  ModulationSchemeId,
  SharedMessageOutput,
  TechniqueComparisonResult,
} from '../../dsp/modulationComparison';
import { createWavBlobFromMono } from '../../dsp/webAudio';

interface ReceiverStageInspectorProps {
  results: TechniqueComparisonResult[];
  sharedMessage: SharedMessageOutput;
  receiverArchitecture: ReceiverArchitectureMode;
  superhetConfig: CompareSuperhetConfig;
  superhetPlanSummary?: SuperhetFrequencyPlan | null;
  directBaseline?: Partial<Record<ModulationSchemeId, DirectBaselineMetric>>;
  carrier: ComparisonCarrierConfig;
  onArchitectureChange?: (mode: ReceiverArchitectureMode) => void;
}

const CATEGORY_BADGE: Record<string, string> = {
  generator: 'bg-slate-100 text-slate-700 border-slate-300',
  modulator: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  transmitter: 'bg-blue-50 text-blue-700 border-blue-200',
  channel: 'bg-amber-50 text-amber-800 border-amber-200',
  receiver: 'bg-purple-50 text-purple-700 border-purple-200',
  demodulator: 'bg-teal-50 text-teal-700 border-teal-200',
  output: 'bg-emerald-50 text-emerald-700 border-emerald-200',
};

function interpolateAtTime(tMs: number[], values: number[], targetMs: number): number {
  if (tMs.length === 0 || values.length === 0) return 0;
  if (targetMs <= tMs[0]) return values[0];
  const last = tMs.length - 1;
  if (targetMs >= tMs[last]) return values[last];
  const fracIdx = ((targetMs - tMs[0]) / Math.max(1e-9, tMs[last] - tMs[0])) * last;
  const i0 = Math.max(0, Math.min(last, Math.floor(fracIdx)));
  const i1 = Math.min(last, i0 + 1);
  const alpha = fracIdx - i0;
  return values[i0] * (1 - alpha) + values[i1] * alpha;
}

function buildSpectrumTraceData(
  stage: BlockStageData,
  _color: string,
  spanMode: 'focused' | 'full',
  yScale: 'linear' | 'db'
): { x: number[]; y: number[]; xRange?: [number, number]; yTitle: string } {
  const spec = stage.spectrum;
  if (!spec || spec.freqsSingle.length === 0) {
    return { x: [], y: [], yTitle: 'Magnitude' };
  }
  const maxFreq = spec.freqsSingle[spec.freqsSingle.length - 1] || 1000;
  let minHz = 0;
  let maxHz = maxFreq;
  if (spanMode === 'focused' && stage.spectrumFocusHz) {
    minHz = Math.max(0, stage.spectrumFocusHz.minHz);
    maxHz = Math.min(maxFreq, Math.max(minHz + 50, stage.spectrumFocusHz.maxHz));
  }

  const x: number[] = [];
  const y: number[] = [];
  for (let i = 0; i < spec.freqsSingle.length; i++) {
    const f = spec.freqsSingle[i];
    if (f < minHz || f > maxHz) continue;
    x.push(f);
    y.push(yScale === 'db' ? spec.dbSingle[i] : spec.ampSingle[i]);
  }
  return {
    x,
    y,
    xRange: [minHz, maxHz],
    yTitle: yScale === 'db' ? 'Magnitude (dBV)' : 'Magnitude (V)',
  };
}

export function ReceiverStageInspector({
  results,
  sharedMessage,
  receiverArchitecture,
  superhetConfig,
  superhetPlanSummary,
  directBaseline,
  carrier,
  onArchitectureChange,
}: ReceiverStageInspectorProps) {
  const [activeSchemeId, setActiveSchemeId] = useState<ModulationSchemeId>(
    results[0]?.id ?? 'am'
  );
  const [includeTxStages, setIncludeTxStages] = useState(false);
  const [selectedStageId, setSelectedStageId] = useState<string>('');
  const [spectrumSpan, setSpectrumSpan] = useState<'focused' | 'full'>('focused');
  const [spectrumScale, setSpectrumScale] = useState<'linear' | 'db'>('linear');

  const activeResult = useMemo(
    () => results.find((r) => r.id === activeSchemeId) ?? results[0],
    [results, activeSchemeId]
  );

  const allStages = activeResult?.stages ?? [];
  const rxStartIdx = useMemo(() => {
    const idx = allStages.findIndex((s) => s.id === 'awgn-ch');
    return idx >= 0 ? idx : 0;
  }, [allStages]);

  const visibleStages = useMemo(
    () => (includeTxStages ? allStages : allStages.slice(rxStartIdx)),
    [includeTxStages, allStages, rxStartIdx]
  );

  const selectedVisibleIdx = useMemo(() => {
    if (visibleStages.length === 0) return 0;
    const found = visibleStages.findIndex((s) => s.id === selectedStageId);
    if (found >= 0) return found;
    // Default to IF filter / demodulator stage for rich inspection
    const preferIdx = visibleStages.findIndex(
      (s) => s.id === 'if-filter' || s.id === 'demod-out' || s.category === 'demodulator'
    );
    return preferIdx >= 0 ? preferIdx : Math.min(1, visibleStages.length - 1);
  }, [visibleStages, selectedStageId]);

  const selectedStage = visibleStages[selectedVisibleIdx] ?? visibleStages[0];
  const allSelectedIdx = selectedStage
    ? allStages.findIndex((s) => s.id === selectedStage.id)
    : 0;
  const prevStage = allSelectedIdx > 0 ? allStages[allSelectedIdx - 1] : null;

  const totalDurationMs = useMemo(() => {
    if (!activeResult || activeResult.tMs.length === 0) return 160;
    return Math.round(activeResult.tMs[activeResult.tMs.length - 1]);
  }, [activeResult]);

  const [windowMs, setWindowMs] = useState<number>(60);
  const [windowStartMs, setWindowStartMs] = useState<number>(0);
  const [cursorMs, setCursorMs] = useState<number>(20);
  const [isSweeping, setIsSweeping] = useState<boolean>(false);

  const effectiveWindowMs = Math.min(totalDurationMs, Math.max(8, windowMs));
  const maxStartMs = Math.max(0, totalDurationMs - effectiveWindowMs);
  const effectiveStartMs = Math.min(maxStartMs, Math.max(0, windowStartMs));
  const effectiveEndMs = Math.min(totalDurationMs, effectiveStartMs + effectiveWindowMs);

  // Audio playback state for baseband / playable stages
  const stageAudioRef = useRef<HTMLAudioElement | null>(null);
  const [isAudioPlaying, setIsAudioPlaying] = useState(false);

  const stageAudioUrl = useMemo(() => {
    if (!selectedStage?.playableAudio || !selectedStage.playableSampleRate) return null;
    const src = selectedStage.playableAudio;
    const f32 = new Float32Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const v = src[i] * 0.75;
      f32[i] = v > 0.99 ? 0.99 : v < -0.99 ? -0.99 : v;
    }
    const blob = createWavBlobFromMono(f32, selectedStage.playableSampleRate);
    return URL.createObjectURL(blob);
  }, [selectedStage]);

  useEffect(() => {
    setIsAudioPlaying(false);
    return () => {
      if (stageAudioUrl) URL.revokeObjectURL(stageAudioUrl);
    };
  }, [stageAudioUrl]);

  useEffect(() => {
    if (!isSweeping) return;
    const timer = window.setInterval(() => {
      setCursorMs((prev) => {
        const next = prev + 1.5;
        const wrapped = next > totalDurationMs ? 0 : next;
        setWindowStartMs((ws) => {
          if (wrapped < ws || wrapped > ws + effectiveWindowMs) {
            return Math.min(maxStartMs, Math.max(0, wrapped - effectiveWindowMs * 0.2));
          }
          return ws;
        });
        return wrapped;
      });
    }, 60);
    return () => window.clearInterval(timer);
  }, [isSweeping, totalDurationMs, effectiveWindowMs, maxStartMs]);

  const { visT, sliceStart, sliceEnd } = useMemo(() => {
    const tArr = activeResult?.tMs ?? [];
    if (tArr.length === 0) return { visT: [] as number[], sliceStart: 0, sliceEnd: 0 };
    let s = 0;
    while (s < tArr.length - 1 && tArr[s] < effectiveStartMs) s++;
    let e = s;
    while (e < tArr.length && tArr[e] <= effectiveEndMs) e++;
    return {
      visT: tArr.slice(s, Math.max(s + 2, e)),
      sliceStart: s,
      sliceEnd: Math.max(s + 2, e),
    };
  }, [activeResult, effectiveStartMs, effectiveEndMs]);

  const activePlan = useMemo(
    () =>
      activeResult?.diagnostics.superhetPlan ??
      superhetPlanSummary ??
      computeSuperhetFrequencyPlan(carrier.carrierFrequencyHz, superhetConfig),
    [activeResult, superhetPlanSummary, carrier.carrierFrequencyHz, superhetConfig]
  );

  if (!activeResult || !selectedStage) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600">
        Enable at least one modulation technique to inspect receiver and superheterodyne stages.
      </div>
    );
  }

  const stageValuesVis = selectedStage.values.slice(sliceStart, sliceEnd);
  const prevValuesVis = prevStage ? prevStage.values.slice(sliceStart, sliceEnd) : [];
  const cursorVal = interpolateAtTime(activeResult.tMs, selectedStage.values, cursorMs);

  const stageTimeData: Data[] = [
    {
      x: visT,
      y: stageValuesVis,
      type: 'scatter',
      mode: 'lines',
      name: `${selectedStage.signalLabel} (${selectedStage.signalUnit})`,
      line: { color: activeResult.color, width: 1.75 },
    },
  ];

  const specBuilt = buildSpectrumTraceData(
    selectedStage,
    activeResult.color,
    spectrumSpan,
    spectrumScale
  );
  const stageSpecData: Data[] = [
    {
      x: specBuilt.x,
      y: specBuilt.y,
      type: 'scatter',
      mode: 'lines',
      fill: spectrumScale === 'linear' ? 'tozeroy' : undefined,
      name: `${selectedStage.shortLabel} Spectrum`,
      line: { color: activeResult.color, width: 1.6 },
    },
  ];

  const sameUnitPrev = prevStage ? prevStage.signalUnit === selectedStage.signalUnit : false;
  const ioCompareData: Data[] = prevStage
    ? sameUnitPrev
      ? [
          {
            x: visT,
            y: prevValuesVis,
            type: 'scatter',
            mode: 'lines',
            name: `Input (${prevStage.shortLabel})`,
            line: { color: '#64748b', width: 1.5, dash: 'dot' },
          },
          {
            x: visT,
            y: stageValuesVis,
            type: 'scatter',
            mode: 'lines',
            name: `Output (${selectedStage.shortLabel})`,
            line: { color: activeResult.color, width: 1.8 },
          },
        ]
      : [
          {
            x: visT,
            y: prevValuesVis,
            type: 'scatter',
            mode: 'lines',
            name: `Input (${prevStage.shortLabel})`,
            xaxis: 'x',
            yaxis: 'y',
            line: { color: '#475569', width: 1.5 },
          },
          {
            x: visT,
            y: stageValuesVis,
            type: 'scatter',
            mode: 'lines',
            name: `Output (${selectedStage.shortLabel})`,
            xaxis: 'x',
            yaxis: 'y2',
            line: { color: activeResult.color, width: 1.8 },
          },
        ]
    : [];

  return (
    <div className="space-y-4">
      {/* Architecture Banner & Frequency Conversion Summary */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="flex items-center gap-1.5 text-sm font-semibold text-slate-900">
              <Radio className="h-4 w-4 text-blue-600" />
              Interactive Receiver &amp; Superheterodyne Stage-by-Stage Inspector
            </h2>
            <p className="text-[11px] text-slate-500">
              Inspect real DSP waveforms, FFT spectra, equations, frequencies, and Direct vs
              Superheterodyne performance at every receiver block
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {onArchitectureChange && (
              <div className="flex rounded border border-slate-300 overflow-hidden text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => onArchitectureChange('direct')}
                  className={`px-2.5 py-1 transition-colors ${
                    receiverArchitecture === 'direct'
                      ? 'bg-slate-900 text-white'
                      : 'bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Direct Demodulation
                </button>
                <button
                  type="button"
                  onClick={() => onArchitectureChange('superheterodyne')}
                  className={`px-2.5 py-1 transition-colors ${
                    receiverArchitecture === 'superheterodyne'
                      ? 'bg-blue-600 text-white'
                      : 'bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  Superheterodyne Front-End
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Receiver Chain Flow */}
        <div className="flex flex-wrap items-center gap-1.5 rounded border border-slate-200/80 bg-slate-50 px-3 py-2 text-[11px] text-slate-700">
          <span className="font-semibold text-slate-900">Active Receiver Path:</span>
          {receiverArchitecture === 'superheterodyne' ? (
            <>
              <span>Antenna / AWGN Rx</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span>RF Amplifier</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span>Mixer + LO</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span>IF Filter/Amp</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="font-semibold text-blue-700">{activeResult.demodulatorUsed}</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span>LPF → Recovered m̂(t)</span>
            </>
          ) : (
            <>
              <span>Antenna / AWGN Rx</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="font-semibold text-slate-900">{activeResult.demodulatorUsed}</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span>LPF → Recovered m̂(t)</span>
            </>
          )}
        </div>

        {/* Superhet Frequency Conversion Equation Strip */}
        {receiverArchitecture === 'superheterodyne' ? (
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-6 rounded border border-blue-200 bg-blue-50/60 p-2.5 text-[11px]">
            <div>
              <div className="text-slate-500">RF Carrier fc</div>
              <div className="font-mono font-bold text-slate-900">
                {activePlan.rfCarrierHz.toFixed(0)} Hz
              </div>
            </div>
            <div>
              <div className="text-slate-500">Local Oscillator f_LO</div>
              <div className="font-mono font-bold text-slate-900">
                {activePlan.loFreqHz.toFixed(0)} Hz
              </div>
            </div>
            <div>
              <div className="text-blue-700 font-medium">f_IF = |f_LO − fc|</div>
              <div className="font-mono font-bold text-blue-900">
                {activePlan.ifActualFreqHz.toFixed(0)} Hz
              </div>
            </div>
            <div>
              <div className="text-slate-500">IF Filter Center</div>
              <div className="font-mono font-bold text-slate-900">
                {activePlan.ifTargetFreqHz.toFixed(0)} Hz
              </div>
            </div>
            <div>
              <div className="text-slate-500">Sum f_LO + fc</div>
              <div className="font-mono font-bold text-slate-900">
                {activePlan.sumFreqHz.toFixed(0)} Hz
              </div>
            </div>
            <div>
              <div className="text-slate-500">Image Frequency</div>
              <div className="font-mono font-bold text-slate-900">
                {activePlan.imageFreqHz.toFixed(0)} Hz
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] text-slate-600">
            <span>
              Currently inspecting <strong>Direct Demodulation</strong> at fc ={' '}
              <span className="font-mono font-semibold text-slate-900">
                {carrier.carrierFrequencyHz.toFixed(0)} Hz
              </span>
              . Switch to <strong>Superheterodyne Front-End</strong> to insert the RF Preselector +
              Mixer/LO + IF Filter/Amplifier before each preserved demodulator.
            </span>
          </div>
        )}

        {/* Scheme Selector + Include TX Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap gap-1.5">
            {results.map((r) => {
              const active = r.id === activeResult.id;
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setActiveSchemeId(r.id)}
                  className={`inline-flex items-center gap-1.5 rounded border px-2.5 py-1 text-xs font-semibold transition-colors ${
                    active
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
              );
            })}
          </div>

          <label className="flex items-center gap-1.5 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={includeTxStages}
              onChange={(e) => setIncludeTxStages(e.target.checked)}
              className="rounded border-slate-300 text-blue-600"
            />
            Include Transmitter Stages
          </label>
        </div>

        {/* Clickable Receiver Blocks Strip */}
        <div className="flex items-stretch gap-2 overflow-x-auto pb-2 pt-1">
          {visibleStages.map((stage, idx) => {
            const isSelected = stage.id === selectedStage.id;
            const badgeClass =
              CATEGORY_BADGE[stage.category] ?? 'bg-slate-100 text-slate-700 border-slate-300';
            return (
              <div key={stage.id} className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setSelectedStageId(stage.id)}
                  className={`w-48 rounded-lg border p-2.5 text-left transition-all ${
                    isSelected
                      ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-500/20'
                      : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[10px] font-semibold text-slate-500">
                      BLOCK {idx + 1}
                    </span>
                    <span
                      className={`rounded border px-1.5 py-0.5 text-[9px] font-semibold uppercase ${badgeClass}`}
                    >
                      {stage.category}
                    </span>
                  </div>
                  <div className="mt-1.5 text-xs font-semibold text-slate-900 line-clamp-1">
                    {stage.title}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-blue-700 truncate">
                    Out: {stage.signalLabel}
                  </div>
                  {stage.frequencies && stage.frequencies[0] ? (
                    <div className="mt-1.5 border-t border-slate-200/70 pt-1 font-mono text-[10px] text-slate-600 truncate">
                      {stage.frequencies[0].label}: {stage.frequencies[0].value}
                    </div>
                  ) : (
                    stage.params[0] && (
                      <div className="mt-1.5 border-t border-slate-200/70 pt-1 font-mono text-[10px] text-slate-600 truncate">
                        {stage.params[0].label}: {stage.params[0].value}
                      </div>
                    )
                  )}
                </button>
                {idx < visibleStages.length - 1 && (
                  <ArrowRight className="h-4 w-4 text-slate-400 shrink-0" />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Time Window & Play/Pause Sweep Controls */}
      <div className="rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsSweeping((p) => !p)}
              className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-semibold transition-colors ${
                isSweeping
                  ? 'border-amber-600 bg-amber-600 text-white'
                  : 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
              }`}
            >
              {isSweeping ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {isSweeping ? 'Pause' : 'Play Sweep'}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsSweeping(false);
                setCursorMs(0);
                setWindowStartMs(0);
              }}
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" /> t = 0
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-slate-600">Zoom Window:</span>
              <input
                type="range"
                min={8}
                max={totalDurationMs}
                step={2}
                value={effectiveWindowMs}
                onChange={(e) => setWindowMs(Number(e.target.value))}
                className="w-24 cursor-pointer"
              />
              <span className="font-mono text-[11px] text-slate-800 w-12 tabular-nums">
                {effectiveWindowMs} ms
              </span>
            </label>

            <label className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-slate-600">Pan Start:</span>
              <input
                type="range"
                min={0}
                max={maxStartMs}
                step={2}
                disabled={maxStartMs === 0}
                value={effectiveStartMs}
                onChange={(e) => setWindowStartMs(Number(e.target.value))}
                className="w-24 cursor-pointer"
              />
              <span className="font-mono text-[11px] text-slate-800 w-12 tabular-nums">
                {effectiveStartMs.toFixed(0)} ms
              </span>
            </label>

            <label className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-slate-600">Cursor:</span>
              <input
                type="range"
                min={0}
                max={totalDurationMs}
                step={0.5}
                value={cursorMs}
                onChange={(e) => setCursorMs(Number(e.target.value))}
                className="w-24 cursor-pointer"
              />
              <span className="font-mono text-[11px] text-blue-700 font-semibold w-14 tabular-nums">
                {cursorMs.toFixed(1)} ms
              </span>
            </label>
          </div>
        </div>
      </div>

      {/* Selected Block Inspection: Details + Time Waveform + Real FFT Spectrum */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-3">
          <div className="space-y-1 max-w-2xl">
            <div className="flex flex-wrap items-center gap-2">
              <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
                {selectedStage.category.toUpperCase()}
              </span>
              <h3 className="text-sm font-semibold text-slate-900">{selectedStage.title}</h3>
              <span className="font-mono text-xs text-slate-500">
                ({activeResult.shortName})
              </span>
            </div>
            <p className="text-xs leading-relaxed text-slate-600">{selectedStage.purpose}</p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {stageAudioUrl && (
              <div className="flex items-center gap-1.5 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5">
                <Volume2 className="h-3.5 w-3.5 text-emerald-700" />
                <button
                  type="button"
                  onClick={() => {
                    const el = stageAudioRef.current;
                    if (!el) return;
                    if (isAudioPlaying) {
                      el.pause();
                      setIsAudioPlaying(false);
                    } else {
                      if (el.ended) el.currentTime = 0;
                      void el
                        .play()
                        .then(() => setIsAudioPlaying(true))
                        .catch(() => setIsAudioPlaying(false));
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-emerald-800"
                >
                  {isAudioPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  {isAudioPlaying ? 'Pause' : 'Listen Stage'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const el = stageAudioRef.current;
                    if (!el) return;
                    el.currentTime = 0;
                    void el
                      .play()
                      .then(() => setIsAudioPlaying(true))
                      .catch(() => setIsAudioPlaying(false));
                  }}
                  className="rounded border border-emerald-300 bg-white px-1.5 py-0.5 text-[10px] font-medium text-emerald-800 hover:bg-emerald-100"
                >
                  Restart
                </button>
                <audio
                  ref={stageAudioRef}
                  src={stageAudioUrl}
                  onPause={() => setIsAudioPlaying(false)}
                  onEnded={() => setIsAudioPlaying(false)}
                  className="hidden"
                />
              </div>
            )}

            <div className="rounded border border-slate-200 bg-slate-50 px-3 py-1.5 text-right font-mono text-xs tabular-nums">
              <div className="text-[10px] uppercase text-slate-500">
                Value @ {cursorMs.toFixed(1)} ms
              </div>
              <div className="font-bold text-slate-900">
                {selectedStage.signalLabel} = {cursorVal.toFixed(4)} {selectedStage.signalUnit}
              </div>
            </div>
          </div>
        </div>

        {/* Equation, Frequencies & Parameters */}
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-3">
          <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Block Equation
            </div>
            <div className="font-mono text-xs text-slate-900 break-words">
              {selectedStage.equation}
            </div>
          </div>

          <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Characteristic Frequencies
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(selectedStage.frequencies && selectedStage.frequencies.length > 0
                ? selectedStage.frequencies
                : [
                    { label: 'fc', value: `${carrier.carrierFrequencyHz.toFixed(0)} Hz` },
                    { label: 'fs', value: `${(sharedMessage.fs / 1000).toFixed(1)} kHz` },
                  ]
              ).map((f) => (
                <span
                  key={f.label}
                  className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-800"
                >
                  <span className="text-slate-500">{f.label}:</span>{' '}
                  <strong>{f.value}</strong>
                </span>
              ))}
            </div>
          </div>

          <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1.5">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Measured Parameters
            </div>
            <div className="flex flex-wrap gap-1.5">
              {selectedStage.params.map((p) => (
                <span
                  key={p.label}
                  className="rounded border border-slate-200 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-800"
                >
                  <span className="text-slate-500">{p.label}:</span>{' '}
                  <strong>{p.value}</strong>
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Synchronized Time-Domain Waveform + Real FFT Spectrum */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded border border-slate-200 p-2">
            <PlotlyChart
              data={stageTimeData}
              layout={{
                title: {
                  text: `Time-Domain Waveform: ${selectedStage.title} (${effectiveStartMs.toFixed(0)}–${effectiveEndMs.toFixed(0)} ms)`,
                  font: { size: 12.5 },
                },
                xaxis: {
                  title: { text: 'Time (ms)' },
                  range: [effectiveStartMs, effectiveEndMs],
                },
                yaxis: {
                  title: { text: `${selectedStage.signalLabel} (${selectedStage.signalUnit})` },
                },
                shapes:
                  cursorMs >= effectiveStartMs && cursorMs <= effectiveEndMs
                    ? [
                        {
                          type: 'line',
                          x0: cursorMs,
                          x1: cursorMs,
                          y0: 0,
                          y1: 1,
                          yref: 'paper',
                          line: { color: '#ef4444', width: 1.5, dash: 'dot' },
                        },
                      ]
                    : [],
                margin: { l: 52, r: 14, t: 38, b: 40 },
              }}
              height={265}
            />
          </div>

          <div className="rounded border border-slate-200 p-2 space-y-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
              <span className="flex items-center gap-1 text-xs font-semibold text-slate-800">
                <Activity className="h-3.5 w-3.5 text-blue-600" />
                Stage FFT Frequency Spectrum
              </span>
              <div className="flex items-center gap-1.5 text-[11px]">
                <div className="flex rounded border border-slate-200 overflow-hidden">
                  {(['focused', 'full'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setSpectrumSpan(m)}
                      className={`px-2 py-0.5 capitalize ${
                        spectrumSpan === m
                          ? 'bg-slate-900 text-white font-semibold'
                          : 'bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {m === 'focused' ? 'Band Focus' : 'Full Span'}
                    </button>
                  ))}
                </div>
                <div className="flex rounded border border-slate-200 overflow-hidden">
                  {(['linear', 'db'] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSpectrumScale(s)}
                      className={`px-2 py-0.5 uppercase ${
                        spectrumScale === s
                          ? 'bg-blue-600 text-white font-semibold'
                          : 'bg-white text-slate-700 hover:bg-slate-50'
                      }`}
                    >
                      {s}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {specBuilt.x.length > 0 ? (
              <PlotlyChart
                data={stageSpecData}
                layout={{
                  title: {
                    text: `${selectedStage.shortLabel} Frequency Spectrum`,
                    font: { size: 12.5 },
                  },
                  xaxis: {
                    title: { text: 'Frequency (Hz)' },
                    range: specBuilt.xRange,
                  },
                  yaxis: { title: { text: specBuilt.yTitle } },
                  margin: { l: 52, r: 14, t: 34, b: 40 },
                }}
                height={240}
              />
            ) : (
              <div className="flex h-[240px] items-center justify-center text-xs text-slate-500">
                No spectrum data available for this stage.
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Input vs Output Stage Comparison */}
      {prevStage && (
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-slate-900">
              Block Input vs Output Transformation: {prevStage.shortLabel} →{' '}
              {selectedStage.shortLabel}
            </h3>
            <span className="font-mono text-[11px] text-slate-500">
              Synchronized Time Window ({effectiveStartMs.toFixed(0)}–{effectiveEndMs.toFixed(0)} ms)
            </span>
          </div>
          {sameUnitPrev ? (
            <PlotlyChart
              data={ioCompareData}
              layout={{
                xaxis: {
                  title: { text: 'Time (ms)' },
                  range: [effectiveStartMs, effectiveEndMs],
                },
                yaxis: { title: { text: `Amplitude (${selectedStage.signalUnit})` } },
                margin: { l: 52, r: 14, t: 20, b: 40 },
                legend: { orientation: 'h', y: -0.22 },
              }}
              height={240}
            />
          ) : (
            <PlotlyChart
              data={ioCompareData}
              layout={{
                xaxis: {
                  title: { text: 'Time (ms)' },
                  range: [effectiveStartMs, effectiveEndMs],
                },
                yaxis: {
                  title: { text: `${prevStage.signalLabel} (${prevStage.signalUnit})` },
                  domain: [0.55, 1],
                },
                yaxis2: {
                  title: { text: `${selectedStage.signalLabel} (${selectedStage.signalUnit})` },
                  domain: [0, 0.42],
                  anchor: 'x',
                },
                margin: { l: 56, r: 16, t: 20, b: 42 },
              }}
              height={310}
            />
          )}
        </div>
      )}

      {/* Direct Demodulation vs Superheterodyne Quantitative Comparison Table */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Direct Demodulation vs Superheterodyne Path Comparison
            </h3>
            <p className="text-[11px] text-slate-500">
              Compares every scheme&apos;s preserved demodulator running at fc (Direct) vs at f_IF ={' '}
              {activePlan.ifActualFreqHz.toFixed(0)} Hz (Superheterodyne RF → Mixer/LO → IF BPF)
            </p>
          </div>
          <span className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-700">
            Active Mode: <strong>{receiverArchitecture === 'superheterodyne' ? 'Superheterodyne' : 'Direct'}</strong>
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                <th className="py-2 px-2.5">Scheme</th>
                <th className="py-2 px-2.5">Preserved Demodulator</th>
                <th className="py-2 px-2.5 text-right">Direct SNR</th>
                <th className="py-2 px-2.5 text-right">
                  {receiverArchitecture === 'superheterodyne' ? 'Superhet SNR' : 'Active SNR'}
                </th>
                <th className="py-2 px-2.5 text-right">ΔSNR</th>
                <th className="py-2 px-2.5 text-right">SNR Gain</th>
                <th className="py-2 px-2.5 text-right">Theory BW</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {results.map((r) => {
                const base = directBaseline?.[r.id];
                const directSnr =
                  receiverArchitecture === 'direct'
                    ? r.metrics.outputSnrDb
                    : base?.outputSnrDb ?? r.metrics.outputSnrDb;
                const activeSnr = r.metrics.outputSnrDb;
                const deltaSnr = activeSnr - directSnr;
                return (
                  <tr key={r.id} className="hover:bg-slate-50/70">
                    <td className="py-2 px-2.5 font-semibold text-slate-900">
                      <span className="inline-flex items-center gap-1.5">
                        <span
                          className="h-2.5 w-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: r.color }}
                        />
                        {r.shortName}
                      </span>
                    </td>
                    <td className="py-2 px-2.5 text-slate-700">{r.demodulatorUsed}</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                      {directSnr.toFixed(2)} dB
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono font-semibold text-slate-900 tabular-nums">
                      {activeSnr.toFixed(2)} dB
                    </td>
                    <td
                      className={`py-2 px-2.5 text-right font-mono font-semibold tabular-nums ${
                        deltaSnr > 0.25
                          ? 'text-emerald-700'
                          : deltaSnr < -0.5
                            ? 'text-rose-700'
                            : 'text-slate-600'
                      }`}
                    >
                      {receiverArchitecture === 'superheterodyne'
                        ? `${deltaSnr >= 0 ? '+' : ''}${deltaSnr.toFixed(2)} dB`
                        : '0.00 dB (ref)'}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                      {r.metrics.snrGainDb !== null
                        ? `${r.metrics.snrGainDb >= 0 ? '+' : ''}${r.metrics.snrGainDb.toFixed(1)} dB`
                        : 'Clean'}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                      {r.metrics.theoreticalBandwidthHz.toFixed(0)} Hz
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
