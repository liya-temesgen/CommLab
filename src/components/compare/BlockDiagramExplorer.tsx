import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, ChevronRight, Pause, Play, RotateCcw, Volume2 } from 'lucide-react';
import type { Data } from 'plotly.js';
import { PlotlyChart } from '../PlotlyChart';
import type {
  ModulationSchemeId,
  SharedMessageOutput,
  TechniqueComparisonResult,
} from '../../dsp/modulationComparison';
import { createWavBlobFromMono } from '../../dsp/webAudio';

interface BlockDiagramExplorerProps {
  results: TechniqueComparisonResult[];
  sharedMessage: SharedMessageOutput;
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

export function BlockDiagramExplorer({ results, sharedMessage }: BlockDiagramExplorerProps) {
  const [activeSchemeId, setActiveSchemeId] = useState<ModulationSchemeId>(
    results[0]?.id ?? 'am'
  );
  const [selectedStageIdx, setSelectedStageIdx] = useState<number>(2);
  const [compareIdxA, setCompareIdxA] = useState<number>(2);
  const [compareIdxB, setCompareIdxB] = useState<number>(3);
  const [compareLayoutMode, setCompareLayoutMode] = useState<'stacked' | 'overlay'>('stacked');

  const activeResult = useMemo(
    () => results.find((r) => r.id === activeSchemeId) ?? results[0],
    [results, activeSchemeId]
  );

  const totalDurationMs = useMemo(() => {
    if (!activeResult || activeResult.tMs.length === 0) return 160;
    return Math.round(activeResult.tMs[activeResult.tMs.length - 1]);
  }, [activeResult]);

  const [windowMs, setWindowMs] = useState<number>(60);
  const [windowStartMs, setWindowStartMs] = useState<number>(0);
  const [cursorMs, setCursorMs] = useState<number>(20);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<number>(1);
  const [stagePlotMode, setStagePlotMode] = useState<'waveform' | 'spectrum'>('waveform');
  const [isStageAudioPlaying, setIsStageAudioPlaying] = useState<boolean>(false);
  const stageAudioRef = useRef<HTMLAudioElement | null>(null);

  const effectiveWindowMs = Math.min(totalDurationMs, Math.max(10, windowMs));
  const maxStartMs = Math.max(0, totalDurationMs - effectiveWindowMs);
  const effectiveStartMs = Math.min(maxStartMs, Math.max(0, windowStartMs));
  const effectiveEndMs = Math.min(totalDurationMs, effectiveStartMs + effectiveWindowMs);

  // Clamp stage indices if scheme changes
  const stages = activeResult?.stages ?? [];
  const safeSelectedIdx = Math.min(Math.max(0, selectedStageIdx), Math.max(0, stages.length - 1));
  const safeCompareA = Math.min(Math.max(0, compareIdxA), Math.max(0, stages.length - 1));
  const safeCompareB = Math.min(Math.max(0, compareIdxB), Math.max(0, stages.length - 1));

  // Animation loop for Play / Pause cursor sweep
  useEffect(() => {
    if (!isPlaying) return;
    const interval = window.setInterval(() => {
      setCursorMs((prev) => {
        const next = prev + 1.5 * playbackSpeed;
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
    return () => window.clearInterval(interval);
  }, [isPlaying, playbackSpeed, totalDurationMs, effectiveWindowMs, maxStartMs]);

  // Slice visible time indices cleanly (always invoked unconditionally before early return)
  const { visT, sliceStart, sliceEnd } = useMemo(() => {
    const tArr = activeResult?.tMs ?? [];
    if (tArr.length === 0) {
      return { visT: [] as number[], sliceStart: 0, sliceEnd: 0 };
    }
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

  const selectedStageObj = stages[safeSelectedIdx];
  const stageAudioUrl = useMemo(() => {
    if (!selectedStageObj?.playableAudio || !selectedStageObj.playableSampleRate) return null;
    const src = selectedStageObj.playableAudio;
    const f32 = new Float32Array(src.length);
    for (let i = 0; i < src.length; i++) {
      const v = src[i] * 0.75;
      f32[i] = v > 0.99 ? 0.99 : v < -0.99 ? -0.99 : v;
    }
    return URL.createObjectURL(createWavBlobFromMono(f32, selectedStageObj.playableSampleRate));
  }, [selectedStageObj]);

  useEffect(() => {
    setIsStageAudioPlaying(false);
    return () => {
      if (stageAudioUrl) URL.revokeObjectURL(stageAudioUrl);
    };
  }, [stageAudioUrl]);

  if (!activeResult || stages.length === 0) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6 text-sm text-slate-600">
        Select at least one modulation technique to inspect the transmitter-to-receiver block diagram.
      </div>
    );
  }

  const selectedStage = stages[safeSelectedIdx];
  const isSuperhetChain = stages.some((s) => s.id === 'mixer-lo' || s.id === 'if-filter');
  const stageA = stages[safeCompareA];
  const stageB = stages[safeCompareB];
  const sameCompareUnit = stageA.signalUnit === stageB.signalUnit;

  const stageValuesVis = selectedStage.values.slice(sliceStart, sliceEnd);
  const stageAValuesVis = stageA.values.slice(sliceStart, sliceEnd);
  const stageBValuesVis = stageB.values.slice(sliceStart, sliceEnd);

  const cursorYSelected = interpolateAtTime(activeResult.tMs, selectedStage.values, cursorMs);
  const cursorYA = interpolateAtTime(activeResult.tMs, stageA.values, cursorMs);
  const cursorYB = interpolateAtTime(activeResult.tMs, stageB.values, cursorMs);

  const selectedStageChartData: Data[] = [
    {
      x: visT,
      y: stageValuesVis,
      type: 'scatter',
      mode: 'lines',
      name: `${selectedStage.signalLabel} (${selectedStage.signalUnit})`,
      line: { color: activeResult.color, width: 1.8 },
    },
  ];

  const compareChartData: Data[] =
    sameCompareUnit && compareLayoutMode === 'overlay'
      ? [
          {
            x: visT,
            y: stageAValuesVis,
            type: 'scatter',
            mode: 'lines',
            name: `Stage ${safeCompareA + 1}: ${stageA.shortLabel}`,
            line: { color: '#0f172a', width: 1.6 },
          },
          {
            x: visT,
            y: stageBValuesVis,
            type: 'scatter',
            mode: 'lines',
            name: `Stage ${safeCompareB + 1}: ${stageB.shortLabel}`,
            line: { color: activeResult.color, width: 1.7 },
          },
        ]
      : [
          {
            x: visT,
            y: stageAValuesVis,
            type: 'scatter',
            mode: 'lines',
            name: `Stage ${safeCompareA + 1}: ${stageA.shortLabel}`,
            xaxis: 'x',
            yaxis: 'y',
            line: { color: '#0f172a', width: 1.6 },
          },
          {
            x: visT,
            y: stageBValuesVis,
            type: 'scatter',
            mode: 'lines',
            name: `Stage ${safeCompareB + 1}: ${stageB.shortLabel}`,
            xaxis: 'x',
            yaxis: 'y2',
            line: { color: activeResult.color, width: 1.7 },
          },
        ];

  const handleSelectStage = (idx: number) => {
    setSelectedStageIdx(idx);
    setCompareIdxA(idx);
    setCompareIdxB(idx < stages.length - 1 ? idx + 1 : Math.max(0, idx - 1));
  };

  return (
    <div className="space-y-4">
      {/* Header & Scheme Selector */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Interactive Transmitter-to-Receiver Block Diagram
            </h2>
            <p className="text-[11px] text-slate-500">
              Click any block to inspect its real DSP waveform, mathematical equation, function, and
              parameters. Synchronize consecutive stages below.
            </p>
          </div>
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
        </div>

        {/* High-level Signal Chain Banner */}
        <div className="flex flex-wrap items-center gap-1.5 rounded bg-slate-50 px-3 py-2 text-[11px] font-medium text-slate-600 border border-slate-200/80">
          <span className="font-semibold text-slate-800">Signal Chain:</span>
          <span>Message Generator</span>
          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          <span>Modulator</span>
          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          <span>Transmitter</span>
          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          <span>AWGN Channel</span>
          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          {isSuperhetChain ? (
            <>
              <span className="text-blue-700 font-semibold">RF Amp</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-blue-700 font-semibold">Mixer + LO</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
              <span className="text-blue-700 font-semibold">IF Filter</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            </>
          ) : (
            <>
              <span>Receiver</span>
              <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
            </>
          )}
          <span>Demodulator</span>
          <ChevronRight className="h-3.5 w-3.5 text-slate-400" />
          <span>Recovered Message</span>
        </div>

        {/* Interactive Clickable Block Pipeline */}
        <div className="flex items-stretch gap-2 overflow-x-auto pb-2 pt-1">
          {stages.map((stage, idx) => {
            const isSelected = idx === safeSelectedIdx;
            const isCompared = idx === safeCompareA || idx === safeCompareB;
            const badgeClass =
              CATEGORY_BADGE[stage.category] ?? 'bg-slate-100 text-slate-700 border-slate-300';
            return (
              <div key={stage.id} className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => handleSelectStage(idx)}
                  className={`w-44 rounded-lg border p-2.5 text-left transition-all ${
                    isSelected
                      ? 'border-blue-600 bg-blue-50/70 ring-2 ring-blue-500/20'
                      : isCompared
                        ? 'border-slate-400 bg-slate-50'
                        : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1">
                    <span className="font-mono text-[10px] font-semibold text-slate-500">
                      STAGE {idx + 1}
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
                  <div className="mt-0.5 font-mono text-[11px] text-blue-700">
                    Out: {stage.signalLabel}
                  </div>
                  {stage.params[0] && (
                    <div className="mt-1.5 border-t border-slate-200/70 pt-1 font-mono text-[10px] text-slate-600 tabular-nums">
                      {stage.params[0].label}: {stage.params[0].value}
                    </div>
                  )}
                </button>
                {idx < stages.length - 1 && (
                  <ArrowRight className="h-4 w-4 text-slate-400 shrink-0" />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {/* Synchronized Playback & Time Window Bar */}
      <div className="rounded-lg border border-slate-200 bg-white p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsPlaying((p) => !p)}
              className={`inline-flex items-center gap-1.5 rounded border px-3 py-1.5 text-xs font-semibold transition-colors ${
                isPlaying
                  ? 'border-amber-600 bg-amber-600 text-white'
                  : 'border-blue-600 bg-blue-600 text-white hover:bg-blue-700'
              }`}
            >
              {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
              {isPlaying ? 'Pause' : 'Play Sweep'}
            </button>
            <button
              type="button"
              onClick={() => {
                setIsPlaying(false);
                setCursorMs(0);
                setWindowStartMs(0);
              }}
              className="inline-flex items-center gap-1 rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              t = 0
            </button>
            <select
              aria-label="Playback speed"
              value={playbackSpeed}
              onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
              className="rounded border border-slate-200 bg-white px-2 py-1 text-xs font-mono text-slate-700"
            >
              <option value={0.5}>0.5x</option>
              <option value={1}>1x</option>
              <option value={2}>2x</option>
            </select>
          </div>

          <div className="flex flex-wrap items-center gap-4 text-xs">
            <label className="flex items-center gap-2">
              <span className="text-[11px] font-medium text-slate-600 whitespace-nowrap">
                Time Zoom:
              </span>
              <input
                type="range"
                min={10}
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
              <span className="text-[11px] font-medium text-slate-600 whitespace-nowrap">
                Pan Start:
              </span>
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
              <span className="text-[11px] font-medium text-slate-600 whitespace-nowrap">
                Cursor:
              </span>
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

      {/* Selected Block Details + Waveform */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-slate-100 pb-3">
          <div className="space-y-1 max-w-2xl">
            <div className="flex items-center gap-2">
              <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[10px] font-semibold text-white">
                STAGE {safeSelectedIdx + 1} / {stages.length}
              </span>
              <h3 className="text-sm font-semibold text-slate-900">{selectedStage.title}</h3>
              <span className="font-mono text-xs text-slate-500">
                ({activeResult.shortName})
              </span>
            </div>
            <p className="text-xs leading-relaxed text-slate-600">{selectedStage.purpose}</p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {stageAudioUrl && (
              <div className="flex items-center gap-1.5 rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5">
                <Volume2 className="h-3.5 w-3.5 text-emerald-700" />
                <button
                  type="button"
                  onClick={() => {
                    const el = stageAudioRef.current;
                    if (!el) return;
                    if (isStageAudioPlaying) {
                      el.pause();
                      setIsStageAudioPlaying(false);
                    } else {
                      if (el.ended) el.currentTime = 0;
                      void el
                        .play()
                        .then(() => setIsStageAudioPlaying(true))
                        .catch(() => setIsStageAudioPlaying(false));
                    }
                  }}
                  className="inline-flex items-center gap-1 rounded bg-emerald-700 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-emerald-800"
                >
                  {isStageAudioPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  {isStageAudioPlaying ? 'Pause' : 'Play Stage'}
                </button>
                <audio
                  ref={stageAudioRef}
                  src={stageAudioUrl}
                  onPause={() => setIsStageAudioPlaying(false)}
                  onEnded={() => setIsStageAudioPlaying(false)}
                  className="hidden"
                />
              </div>
            )}

            <div className="rounded border border-slate-200 bg-slate-50 px-3 py-2 text-right font-mono text-xs tabular-nums">
              <div className="text-[10px] uppercase text-slate-500">
                Instantaneous @ {cursorMs.toFixed(1)} ms
              </div>
              <div className="font-bold text-slate-900">
                {selectedStage.signalLabel} = {cursorYSelected.toFixed(4)} {selectedStage.signalUnit}
              </div>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="lg:col-span-4 space-y-3">
            <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-1">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Mathematical Equation
              </div>
              <div className="font-mono text-xs text-slate-900 break-words">
                {selectedStage.equation}
              </div>
            </div>

            {selectedStage.frequencies && selectedStage.frequencies.length > 0 && (
              <div className="rounded border border-blue-200 bg-blue-50/50 p-3 space-y-1.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-800">
                  Frequency Breakdown
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedStage.frequencies.map((f) => (
                    <span
                      key={f.label}
                      className="rounded border border-blue-200 bg-white px-2 py-0.5 font-mono text-[11px] text-slate-900"
                    >
                      <span className="text-slate-500">{f.label}:</span>{' '}
                      <strong>{f.value}</strong>
                    </span>
                  ))}
                </div>
              </div>
            )}

            <div className="rounded border border-slate-200 bg-slate-50 p-3 space-y-2">
              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Stage Signal Parameters
              </div>
              <div className="grid grid-cols-2 gap-2">
                {selectedStage.params.map((p) => (
                  <div
                    key={p.label}
                    className="rounded border border-slate-200 bg-white px-2.5 py-1.5"
                  >
                    <div className="text-[10px] text-slate-500">{p.label}</div>
                    <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {p.value}
                    </div>
                  </div>
                ))}
                <div className="rounded border border-slate-200 bg-white px-2.5 py-1.5">
                  <div className="text-[10px] text-slate-500">Sample Rate</div>
                  <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                    {(sharedMessage.fs / 1000).toFixed(0)} kHz+
                  </div>
                </div>
              </div>
            </div>
          </div>

          <div className="lg:col-span-8 space-y-2">
            {selectedStage.spectrum && (
              <div className="flex items-center justify-end gap-1">
                {(['waveform', 'spectrum'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setStagePlotMode(m)}
                    className={`rounded border px-2.5 py-1 text-[11px] font-semibold capitalize ${
                      stagePlotMode === m
                        ? 'border-slate-900 bg-slate-900 text-white'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {m === 'waveform' ? 'Time Waveform' : 'FFT Frequency Spectrum'}
                  </button>
                ))}
              </div>
            )}

            {stagePlotMode === 'spectrum' && selectedStage.spectrum ? (
              <PlotlyChart
                data={[
                  {
                    x: Array.from(selectedStage.spectrum.freqsSingle),
                    y: Array.from(selectedStage.spectrum.ampSingle),
                    type: 'scatter',
                    mode: 'lines',
                    fill: 'tozeroy',
                    name: `${selectedStage.shortLabel} Spectrum`,
                    line: { color: activeResult.color, width: 1.7 },
                  },
                ]}
                layout={{
                  title: {
                    text: `Stage ${safeSelectedIdx + 1}: ${selectedStage.title} — FFT Magnitude Spectrum`,
                    font: { size: 13 },
                  },
                  xaxis: {
                    title: { text: 'Frequency (Hz)' },
                    range: selectedStage.spectrumFocusHz
                      ? [
                          selectedStage.spectrumFocusHz.minHz,
                          selectedStage.spectrumFocusHz.maxHz,
                        ]
                      : undefined,
                  },
                  yaxis: { title: { text: 'Magnitude (V)' } },
                  margin: { l: 54, r: 16, t: 40, b: 42 },
                }}
                height={260}
              />
            ) : (
              <PlotlyChart
                data={selectedStageChartData}
                layout={{
                  title: {
                    text: `Stage ${safeSelectedIdx + 1}: ${selectedStage.title} — ${selectedStage.signalLabel} (${effectiveStartMs.toFixed(0)}–${effectiveEndMs.toFixed(0)} ms)`,
                    font: { size: 13 },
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
                  margin: { l: 54, r: 16, t: 40, b: 42 },
                }}
                height={260}
              />
            )}
          </div>
        </div>
      </div>

      {/* Synchronized Consecutive Stage Comparison */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900">
              Synchronized Consecutive Stage Comparison
            </h3>
            <p className="text-[11px] text-slate-500">
              Compare input and output of any two stages on locked time axes ({effectiveStartMs.toFixed(0)}–
              {effectiveEndMs.toFixed(0)} ms).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Stage A selection"
              value={safeCompareA}
              onChange={(e) => setCompareIdxA(Number(e.target.value))}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
            >
              {stages.map((s, idx) => (
                <option key={s.id} value={idx}>
                  Stage {idx + 1}: {s.shortLabel}
                </option>
              ))}
            </select>
            <span className="text-xs font-semibold text-slate-400">vs</span>
            <select
              aria-label="Stage B selection"
              value={safeCompareB}
              onChange={(e) => setCompareIdxB(Number(e.target.value))}
              className="rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-800"
            >
              {stages.map((s, idx) => (
                <option key={s.id} value={idx}>
                  Stage {idx + 1}: {s.shortLabel}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => {
                const nextA = safeCompareA + 1 >= stages.length - 1 ? 0 : safeCompareA + 1;
                setCompareIdxA(nextA);
                setCompareIdxB(Math.min(stages.length - 1, nextA + 1));
                setSelectedStageIdx(nextA);
              }}
              className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-100"
            >
              Next Pair →
            </button>

            {sameCompareUnit && (
              <div className="flex rounded border border-slate-200 overflow-hidden">
                {(['stacked', 'overlay'] as const).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setCompareLayoutMode(m)}
                    className={`px-2 py-1 text-[11px] font-medium capitalize ${
                      compareLayoutMode === m
                        ? 'bg-slate-900 text-white'
                        : 'bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4 rounded bg-slate-50 px-3 py-1.5 font-mono text-[11px] text-slate-700 tabular-nums border border-slate-200/80">
          <span>
            Stage {safeCompareA + 1} ({stageA.signalLabel}):{' '}
            <strong className="text-slate-900">
              {cursorYA.toFixed(4)} {stageA.signalUnit}
            </strong>
          </span>
          <span className="text-slate-300">|</span>
          <span>
            Stage {safeCompareB + 1} ({stageB.signalLabel}):{' '}
            <strong style={{ color: activeResult.color }}>
              {cursorYB.toFixed(4)} {stageB.signalUnit}
            </strong>
          </span>
          {sameCompareUnit && (
            <>
              <span className="text-slate-300">|</span>
              <span>
                Δ(B − A): <strong>{(cursorYB - cursorYA).toFixed(4)} {stageA.signalUnit}</strong>
              </span>
            </>
          )}
        </div>

        {sameCompareUnit && compareLayoutMode === 'overlay' ? (
          <PlotlyChart
            data={compareChartData}
            layout={{
              title: {
                text: `Overlay: ${stageA.shortLabel} vs ${stageB.shortLabel}`,
                font: { size: 13 },
              },
              xaxis: {
                title: { text: 'Time (ms)' },
                range: [effectiveStartMs, effectiveEndMs],
              },
              yaxis: { title: { text: `Amplitude (${stageA.signalUnit})` } },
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
              margin: { l: 54, r: 16, t: 40, b: 42 },
            }}
            height={300}
          />
        ) : (
          <PlotlyChart
            data={compareChartData}
            layout={{
              title: {
                text: `Synchronized Subplots: Stage ${safeCompareA + 1} (${stageA.shortLabel}) & Stage ${safeCompareB + 1} (${stageB.shortLabel})`,
                font: { size: 13 },
              },
              xaxis: {
                title: { text: 'Synchronized Time (ms)' },
                range: [effectiveStartMs, effectiveEndMs],
              },
              yaxis: {
                title: { text: `${stageA.signalLabel} (${stageA.signalUnit})` },
                domain: [0.55, 1],
              },
              yaxis2: {
                title: { text: `${stageB.signalLabel} (${stageB.signalUnit})` },
                domain: [0, 0.42],
                anchor: 'x',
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
              margin: { l: 58, r: 18, t: 42, b: 44 },
            }}
            height={360}
          />
        )}
      </div>
    </div>
  );
}
