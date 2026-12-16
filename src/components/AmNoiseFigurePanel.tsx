import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Info,
  Waves,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { ControlSlider } from './ControlSlider';
import { PlotlyChart } from './PlotlyChart';
import {
  formatHzSI,
  formatWattsSI,
  freqUnitScale,
  generateNoiseVsBandwidthCurve,
  generateSnrVsNoiseFigureCurve,
  T0_REF_KELVIN,
  type FrequencyUnit,
  type NoiseFigureConfig,
  type NoiseFigureResult,
} from '../dsp/amRfAnalysis';

interface AmNoiseFigureControlsProps {
  config: NoiseFigureConfig;
  onChange: (next: NoiseFigureConfig) => void;
  linkedRxPowerDbm: number;
  amRxBandwidthHz: number;
  amRxBandwidthLabel: string;
  superhetCascadedNfDb?: number | null;
}

export function AmNoiseFigureControls({
  config,
  onChange,
  linkedRxPowerDbm,
  amRxBandwidthHz,
  amRxBandwidthLabel,
  superhetCascadedNfDb = null,
}: AmNoiseFigureControlsProps) {
  const [bwInputError, setBwInputError] = useState<string | null>(null);
  const [tempInputError, setTempInputError] = useState<string | null>(null);

  const patch = (partial: Partial<NoiseFigureConfig>) => {
    onChange({ ...config, ...partial });
  };

  const bwScale = freqUnitScale(config.bandwidthUnit);
  const bwDisplay = config.bandwidthHz / bwScale;
  const bwRange =
    config.bandwidthUnit === 'MHz'
      ? { min: 0.001, max: 50, step: 0.05 }
      : config.bandwidthUnit === 'kHz'
        ? { min: 0.05, max: 1000, step: 0.5 }
        : { min: 10, max: 25000, step: 10 };

  return (
    <div className="space-y-4">
      {/* Connected Inputs Reference */}
      <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            Connected Link &amp; AM Receiver Inputs
          </span>
          <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-sky-300">
            RF Analysis
          </span>
        </div>
        <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
          Link Budget Pr = {linkedRxPowerDbm.toFixed(2)} dBm · {amRxBandwidthLabel} ={' '}
          {formatHzSI(amRxBandwidthHz)}
        </div>
        {superhetCascadedNfDb !== null && (
          <div className="space-y-1.5 pt-0.5">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(config.syncSuperhetNf)}
                onChange={(e) => {
                  const nextSync = e.target.checked;
                  patch({
                    syncSuperhetNf: nextSync,
                    noiseFigureDb: nextSync
                      ? Number(superhetCascadedNfDb.toFixed(2))
                      : config.noiseFigureDb,
                  });
                }}
                className="rounded border-slate-300 dark:border-slate-600/70"
              />
              <span>
                Auto-sync NF from Superhet ({superhetCascadedNfDb.toFixed(2)} dB)
              </span>
            </label>
          </div>
        )}
      </div>

      {/* Receiver Parameters */}
      <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-3">
        <span className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
          Receiver Parameters
        </span>

        <ControlSlider
          label="Receiver Noise Figure (NF)"
          value={config.noiseFigureDb}
          min={0}
          max={25}
          step={0.1}
          unit="dB"
          decimals={1}
          helperText={`Noise factor F = ${Math.pow(10, Math.max(0, config.noiseFigureDb) / 10).toFixed(2)}`}
          onChange={(v) => patch({ syncSuperhetNf: false, noiseFigureDb: Math.max(0, v) })}
        />

        {/* Receiver Noise Bandwidth B */}
        <div className="space-y-2 border-t border-slate-200 dark:border-slate-700/60 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.syncRxBandwidth}
                onChange={(e) => {
                  const nextSync = e.target.checked;
                  setBwInputError(null);
                  patch({
                    syncRxBandwidth: nextSync,
                    bandwidthHz: nextSync ? amRxBandwidthHz : config.bandwidthHz,
                    bandwidthUnit: nextSync
                      ? amRxBandwidthHz >= 1e6
                        ? 'MHz'
                        : amRxBandwidthHz >= 1e3
                          ? 'kHz'
                          : 'Hz'
                      : config.bandwidthUnit,
                  });
                }}
                className="rounded border-slate-300 dark:border-slate-600/70"
              />
              <span>Sync B with AM Receiver</span>
            </label>
            <div className="inline-flex rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-0.5">
              {(['Hz', 'kHz', 'MHz'] as FrequencyUnit[]).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => patch({ bandwidthUnit: u })}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    config.bandwidthUnit === u
                      ? 'bg-blue-600 text-white'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {u}
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Noise Bandwidth (B)
            </span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                aria-label="Receiver Noise Bandwidth"
                min={0.0001}
                step="any"
                value={Number(bwDisplay.toPrecision(5))}
                onChange={(e) => {
                  const parsed = parseFloat(e.target.value);
                  if (Number.isNaN(parsed) || parsed <= 0) {
                    setBwInputError('Bandwidth must be strictly positive (> 0).');
                    return;
                  }
                  setBwInputError(null);
                  patch({
                    syncRxBandwidth: false,
                    bandwidthHz: parsed * bwScale,
                  });
                }}
                className="w-24 rounded border border-slate-200/90 bg-white px-1.5 py-0.5 text-right font-mono text-xs font-medium text-slate-900 tabular-nums dark:border-slate-600/60 dark:bg-[#0B101B]/80 dark:text-slate-100"
              />
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 w-7">
                {config.bandwidthUnit}
              </span>
            </div>
          </div>

          <input
            type="range"
            min={bwRange.min}
            max={bwRange.max}
            step={bwRange.step}
            value={Math.min(bwRange.max, Math.max(bwRange.min, bwDisplay))}
            onChange={(e) => {
              setBwInputError(null);
              patch({
                syncRxBandwidth: false,
                bandwidthHz: parseFloat(e.target.value) * bwScale,
              });
            }}
            className="lab-slider w-full cursor-pointer"
          />
          {bwInputError && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">{bwInputError}</p>
          )}
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] text-slate-500 dark:text-slate-400 mr-1">
              Presets:
            </span>
            {[
              { label: '10 kHz (AM)', hz: 10e3, unit: 'kHz' as FrequencyUnit },
              { label: '200 kHz', hz: 200e3, unit: 'kHz' as FrequencyUnit },
              { label: '1 MHz', hz: 1e6, unit: 'MHz' as FrequencyUnit },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setBwInputError(null);
                  patch({
                    syncRxBandwidth: false,
                    bandwidthHz: p.hz,
                    bandwidthUnit: p.unit,
                  });
                }}
                className="rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-1.5 py-0.5 text-[10px] font-mono text-slate-700 dark:text-slate-300 hover:border-sky-400"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {/* Reference Temperature T */}
        <div className="space-y-1.5 border-t border-slate-200 dark:border-slate-700/60 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Reference Temperature (T)
            </span>
            <div className="flex items-center gap-1.5">
              {Math.abs(config.temperatureK - T0_REF_KELVIN) > 0.1 && (
                <button
                  type="button"
                  onClick={() => {
                    setTempInputError(null);
                    patch({ temperatureK: T0_REF_KELVIN });
                  }}
                  className="rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-1.5 py-0.5 text-[10px] font-mono text-blue-700 dark:text-sky-300"
                >
                  290 K
                </button>
              )}
              <input
                type="number"
                aria-label="Reference Temperature in Kelvin"
                min={1}
                max={5000}
                step={5}
                value={config.temperatureK}
                onChange={(e) => {
                  const parsed = parseFloat(e.target.value);
                  if (Number.isNaN(parsed) || parsed <= 0) {
                    setTempInputError('Temperature must be > 0 K.');
                    return;
                  }
                  setTempInputError(null);
                  patch({ temperatureK: parsed });
                }}
                className="w-20 rounded border border-slate-200/90 bg-white px-1.5 py-0.5 text-right font-mono text-xs font-medium text-slate-900 tabular-nums dark:border-slate-600/60 dark:bg-[#0B101B]/80 dark:text-slate-100"
              />
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 w-4">
                K
              </span>
            </div>
          </div>
          <input
            type="range"
            min={10}
            max={1200}
            step={5}
            value={Math.min(1200, Math.max(10, config.temperatureK))}
            onChange={(e) => {
              setTempInputError(null);
              patch({ temperatureK: parseFloat(e.target.value) });
            }}
            className="lab-slider w-full cursor-pointer"
          />
          {tempInputError && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">{tempInputError}</p>
          )}
        </div>

        {/* Optional Receiver Gain */}
        <ControlSlider
          label="Receiver Gain (G_rx, optional)"
          value={config.rxGainDb}
          min={-10}
          max={80}
          step={1}
          unit="dB"
          decimals={1}
          helperText="Shifts P_out and N_out equally (SNR_out invariant)"
          onChange={(v) => patch({ rxGainDb: v })}
        />
      </div>

      {/* Input Parameters */}
      <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            Input Parameters
          </span>
          <div className="inline-flex rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-0.5">
            {(
              [
                { id: 'link-budget', label: 'Link Budget' },
                { id: 'manual', label: 'Manual Pr' },
              ] as const
            ).map((src) => (
              <button
                key={src.id}
                type="button"
                onClick={() => patch({ rxPowerSource: src.id })}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  config.rxPowerSource === src.id
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {src.label}
              </button>
            ))}
          </div>
        </div>

        {config.rxPowerSource === 'link-budget' ? (
          <div className="rounded border border-blue-200 dark:border-sky-400/30 bg-blue-50/70 dark:bg-sky-500/10 px-3 py-2 text-xs text-slate-700 dark:text-slate-300 space-y-0.5">
            <div className="font-medium text-blue-900 dark:text-sky-200">
              Auto-fed from Link Budget Analyzer
            </div>
            <div className="font-mono text-[11px] tabular-nums">
              Pr = {linkedRxPowerDbm.toFixed(2)} dBm
            </div>
          </div>
        ) : (
          <ControlSlider
            label="Manual Received Power (Pr)"
            value={config.manualRxPowerDbm}
            min={-150}
            max={10}
            step={0.5}
            unit="dBm"
            decimals={1}
            onChange={(v) => patch({ manualRxPowerDbm: v })}
          />
        )}

        <div className="space-y-2 border-t border-slate-200 dark:border-slate-700/60 pt-2.5">
          <label className="flex items-center justify-between gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <span>External Input Noise (N_ext, optional)</span>
            <input
              type="checkbox"
              checked={config.externalNoiseEnabled}
              onChange={(e) => patch({ externalNoiseEnabled: e.target.checked })}
              className="h-4 w-4 rounded border-slate-300 dark:border-slate-600/70"
            />
          </label>
          {config.externalNoiseEnabled && (
            <ControlSlider
              label="External Noise Power (N_ext)"
              value={config.externalNoiseDbm}
              min={-170}
              max={-40}
              step={1}
              unit="dBm"
              decimals={1}
              helperText="Added linearly (W) to thermal kTB at RX input"
              onChange={(v) => patch({ externalNoiseDbm: v })}
            />
          )}
        </div>
      </div>
    </div>
  );
}

export function AmNoiseFigureResultsPanel({
  result,
  config,
  channelAwgnEnabled,
  channelThermalEnabled,
  superhetStageNfCurve = [],
  onJumpToLinkBudget,
}: {
  result: NoiseFigureResult;
  config: NoiseFigureConfig;
  channelAwgnEnabled: boolean;
  channelThermalEnabled: boolean;
  superhetStageNfCurve?: Array<{
    stageName: string;
    noiseFigureDb: number | null;
    cumNoiseFigureDb: number | null;
  }>;
  onJumpToLinkBudget?: () => void;
}) {
  const [equationsExpanded, setEquationsExpanded] = useState(true);

  const bwCurve = useMemo(
    () => generateNoiseVsBandwidthCurve(config, result.receivedPowerDbm),
    [config, result.receivedPowerDbm]
  );
  const nfCurve = useMemo(
    () => generateSnrVsNoiseFigureCurve(config, result.receivedPowerDbm),
    [config, result.receivedPowerDbm]
  );

  const noiseVsBwData = useMemo<Data[]>(() => {
    const traces: Data[] = [
      {
        x: bwCurve.map((p) => p.bandwidthHz),
        y: bwCurve.map((p) => p.thermalNoiseDbm),
        type: 'scatter',
        mode: 'lines',
        name: `Thermal Noise N_thermal (${result.temperatureK.toFixed(0)} K)`,
        line: { color: '#0284c7', width: 2.0 },
      },
      {
        x: bwCurve.map((p) => p.bandwidthHz),
        y: bwCurve.map((p) => p.receiverNoiseFloorDbm),
        type: 'scatter',
        mode: 'lines',
        name: `Receiver-Equivalent Noise Floor (NF=${result.noiseFigureDb.toFixed(1)} dB)`,
        line: { color: '#ea580c', width: 2.2 },
      },
      {
        x: [result.bandwidthHz],
        y: [result.receiverNoiseFloorDbm],
        type: 'scatter',
        mode: 'markers',
        name: `Operating Point (${formatHzSI(result.bandwidthHz)})`,
        marker: { color: '#dc2626', size: 9, symbol: 'circle' },
      },
    ];

    if (result.externalNoiseEnabled) {
      traces.splice(1, 0, {
        x: bwCurve.map((p) => p.bandwidthHz),
        y: bwCurve.map((p) => p.totalInputNoiseDbm),
        type: 'scatter',
        mode: 'lines',
        name: 'Total Input Noise (Thermal + External)',
        line: { color: '#7c3aed', width: 1.6, dash: 'dot' },
      });
    }

    return traces;
  }, [bwCurve, result]);

  const noiseVsBwLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Noise Power vs. Receiver Bandwidth (B)' },
      xaxis: {
        title: { text: 'Receiver Noise Bandwidth B (Hz, log scale)' },
        type: 'log',
      },
      yaxis: { title: { text: 'Noise Power (dBm)' } },
    }),
    []
  );

  const snrVsNfData = useMemo<Data[]>(() => {
    const nfVals = nfCurve.map((p) => p.noiseFigureDb);
    return [
      {
        x: nfVals,
        y: nfCurve.map((p) => p.snrOutDb),
        type: 'scatter',
        mode: 'lines',
        name: 'Output SNR (SNR_out)',
        line: { color: '#059669', width: 2.2 },
      },
      {
        x: nfVals,
        y: nfVals.map(() => result.snrInDb),
        type: 'scatter',
        mode: 'lines',
        name: `Input SNR Ceiling (${result.snrInDb.toFixed(2)} dB)`,
        line: { color: '#0284c7', width: 1.6, dash: 'dash' },
      },
      {
        x: [result.noiseFigureDb],
        y: [result.snrOutDb],
        type: 'scatter',
        mode: 'markers',
        name: `Current NF = ${result.noiseFigureDb.toFixed(1)} dB`,
        marker: { color: '#dc2626', size: 9 },
      },
    ];
  }, [nfCurve, result.snrInDb, result.noiseFigureDb, result.snrOutDb]);

  const snrVsNfLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Output SNR vs. Receiver Noise Figure (NF)' },
      xaxis: { title: { text: 'Receiver Noise Figure NF (dB)' } },
      yaxis: { title: { text: 'Signal-to-Noise Ratio (dB)' } },
    }),
    []
  );

  return (
    <div className="space-y-4">
      {/* Header Summary Card */}
      <div className="stage-panel-receiver rounded-xl border p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Waves className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Noise Figure Analyzer — Thermal Floor, Equivalent Noise &amp; SNR Degradation
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-400">
              B = {formatHzSI(result.bandwidthHz)} · T = {result.temperatureK.toFixed(1)} K · NF = {result.noiseFigureDb.toFixed(2)} dB (F = {result.noiseFactorLinear.toFixed(3)}) · Pr = {result.receivedPowerDbm.toFixed(2)} dBm
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`rounded-md border px-2.5 py-1 font-mono text-xs font-semibold tabular-nums ${
                result.snrOutDb >= 10
                  ? 'border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                  : result.snrOutDb >= 0
                    ? 'border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300'
                    : 'border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 text-rose-800 dark:text-rose-200'
              }`}
            >
              SNR_out = {result.snrOutDb.toFixed(2)} dB
            </span>

            {onJumpToLinkBudget && config.rxPowerSource === 'link-budget' && (
              <button
                type="button"
                onClick={onJumpToLinkBudget}
                className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-300 hover:border-sky-400"
              >
                ← Edit Link Budget Pr
              </button>
            )}
          </div>
        </div>

        {/* Warnings */}
        {result.warnings.length > 0 && (
          <div className="space-y-1.5">
            {result.warnings.map((w, idx) => (
              <div
                key={idx}
                className="flex items-start gap-2 rounded-md border border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 px-3 py-2 text-xs text-amber-900 dark:text-amber-200"
              >
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <span>{w}</span>
              </div>
            ))}
          </div>
        )}

        {/* Required Noise Figure Metrics Grid */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 font-mono text-[11px] tabular-nums">
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Thermal Noise Power (N = kTB)
            </div>
            <div className="font-semibold text-blue-700 dark:text-sky-300">
              {result.thermalNoiseDbm.toFixed(2)} dBm
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {formatWattsSI(result.thermalNoiseWatts)} @ {result.temperatureK.toFixed(0)} K
            </div>
          </div>

          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Receiver Noise Figure (NF)
            </div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {result.noiseFigureDb.toFixed(2)} dB
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              T_e = {result.equivalentNoiseTempK.toFixed(1)} K
            </div>
          </div>

          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Linear Noise Factor (F)
            </div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {result.noiseFactorLinear.toFixed(4)}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              F = 10^(NF/10)
            </div>
          </div>

          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Receiver-Equivalent Noise Floor
            </div>
            <div className="font-semibold text-amber-700 dark:text-amber-300">
              {result.receiverNoiseFloorDbm.toFixed(2)} dBm
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {formatWattsSI(result.receiverNoiseFloorWatts)} (Input-referred total)
            </div>
          </div>

          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Input SNR (SNR_in)
            </div>
            <div className="font-semibold text-blue-700 dark:text-sky-300">
              {result.snrInDb.toFixed(2)} dB
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Pr − N_in ({result.totalInputNoiseDbm.toFixed(1)} dBm)
            </div>
          </div>

          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Output SNR (SNR_out)
            </div>
            <div
              className={`font-semibold ${
                result.snrOutDb >= 10
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-700 dark:text-rose-300'
              }`}
            >
              {result.snrOutDb.toFixed(2)} dB
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Degradation: −{result.noiseDegradationDb.toFixed(2)} dB
            </div>
          </div>
        </div>

        {/* Distinct Input vs Receiver Noise Contribution & Gain-Stage Breakdown */}
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 font-mono text-[11px] tabular-nums">
          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/70 p-2.5">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              RX Internal Added Noise (F−1)·k·T₀·B
            </div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {result.rxAddedNoiseDbm !== null
                ? `${result.rxAddedNoiseDbm.toFixed(2)} dBm`
                : '−∞ dBm (Noiseless)'}
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {formatWattsSI(result.rxAddedNoiseWatts)} (separate from input kTB)
            </div>
          </div>

          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/70 p-2.5">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Output Signal Power (Pr + G_rx)
            </div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {result.outputSignalPowerDbm.toFixed(2)} dBm
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              With G_rx = {result.rxGainDb >= 0 ? '+' : ''}
              {result.rxGainDb.toFixed(1)} dB
            </div>
          </div>

          <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50/70 dark:bg-[#162033]/70 p-2.5">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Output Noise Power (N_rx + G_rx)
            </div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {result.outputNoisePowerDbm.toFixed(2)} dBm
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              P_out − N_out = {result.snrOutDb.toFixed(2)} dB
            </div>
          </div>
        </div>
      </div>

      {/* Interactive Graphs */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="stage-panel-display rounded-xl border p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
            <Activity className="h-3.5 w-3.5 text-sky-600 dark:text-sky-400" />
            <span>Graph 1: Noise Power vs. Receiver Bandwidth</span>
          </div>
          <PlotlyChart height={310} data={noiseVsBwData} layout={noiseVsBwLayout} />
        </div>

        <div className="stage-panel-display rounded-xl border p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
            <Activity className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
            <span>Graph 2: Output SNR vs. Receiver Noise Figure</span>
          </div>
          <PlotlyChart height={310} data={snrVsNfData} layout={snrVsNfLayout} />
        </div>
      </div>

      {superhetStageNfCurve.length > 0 && (
        <div className="stage-panel-display rounded-xl border p-3">
          <div className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200">
            <Activity className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
            <span>Graph 3: Cumulative Friis Noise Figure Progression (Active 9-Stage Superheterodyne)</span>
          </div>
          <PlotlyChart
            height={250}
            data={[
              {
                x: superhetStageNfCurve.map((s) => s.stageName),
                y: superhetStageNfCurve.map((s) => s.cumNoiseFigureDb ?? 0),
                type: 'scatter',
                mode: 'lines+markers',
                name: 'Cumulative Cascaded NF (dB)',
                line: { color: '#4f46e5', width: 2.3 },
                marker: { size: 8 },
              },
              {
                x: superhetStageNfCurve.map((s) => s.stageName),
                y: superhetStageNfCurve.map((s) => s.noiseFigureDb ?? 0),
                type: 'bar',
                name: 'Individual Stage NF (dB)',
                marker: { color: 'rgba(2, 132, 199, 0.35)' },
              },
            ]}
            layout={{
              title: { text: 'Cascaded Friis Noise Figure Across Receiver Front-End Stages' },
              xaxis: { title: { text: 'Superheterodyne Stage' } },
              yaxis: { title: { text: 'Noise Figure (dB)' }, rangemode: 'tozero' },
            }}
          />
        </div>
      )}

      {/* Expandable Equations & Noise Accounting */}
      <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] overflow-hidden shadow-[var(--card-shadow)]">
        <button
          type="button"
          onClick={() => setEquationsExpanded((v) => !v)}
          className="w-full flex items-center justify-between gap-3 px-4 py-3 text-left hover:bg-slate-50 dark:hover:bg-[#1B263B] transition-colors"
        >
          <div className="flex items-center gap-2">
            {equationsExpanded ? (
              <ChevronDown className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            ) : (
              <ChevronRight className="h-4 w-4 text-slate-500 dark:text-slate-400" />
            )}
            <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
              Noise Figure Equations &amp; Noise Accounting Separation
            </span>
          </div>
          <span className="rounded bg-slate-100 dark:bg-[#1E293B] px-2 py-0.5 font-mono text-[10px] text-slate-600 dark:text-slate-400">
            No Double-Counting
          </span>
        </button>

        {equationsExpanded && (
          <div className="border-t border-slate-100 dark:border-slate-700/50 bg-slate-50/70 dark:bg-[#162033]/70 p-4 space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 font-mono text-[11px] tabular-nums">
              <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-1">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  1. Thermal Noise Power (N = kTB)
                </div>
                <div className="text-slate-600 dark:text-slate-400">
                  {result.isStandardTemp290K
                    ? 'At 290 K: N_thermal(dBm) = −174 + 10·log₁₀(B)'
                    : `At ${result.temperatureK.toFixed(1)} K: N_thermal(dBm) = 10·log₁₀(k·T·B·1000)`}
                </div>
                <div className="text-blue-700 dark:text-sky-300">
                  N_thermal = {formatWattsSI(result.thermalNoiseWatts)} ({result.thermalNoiseDbm.toFixed(2)} dBm)
                </div>
              </div>

              <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-1">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  2. Receiver-Equivalent Floor &amp; SNR
                </div>
                <div className="text-slate-600 dark:text-slate-400">
                  {result.isStandardTemp290K && !result.externalNoiseEnabled
                    ? 'N_rx = −174 + 10·log₁₀(B) + NF  |  SNR_out = SNR_in − NF'
                    : 'N_rx = N_thermal + N_ext + (F−1)·k·T₀·B  (summed linearly in W)'}
                </div>
                <div className="text-emerald-700 dark:text-emerald-300">
                  N_rx = {result.receiverNoiseFloorDbm.toFixed(2)} dBm · SNR_in = {result.snrInDb.toFixed(2)} dB → SNR_out = {result.snrOutDb.toFixed(2)} dB
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2 rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 text-[11px] text-slate-600 dark:text-slate-400">
              <Info className="h-4 w-4 text-blue-600 dark:text-sky-400 shrink-0 mt-0.5" />
              <span>
                <strong>Noise Accounting:</strong> Input thermal noise (kTB) and receiver-internal noise ((F−1)·k·T₀·B) are accounted separately without double-counting. This analytical Noise Figure Analyzer does not inject additional noise into the Stage 3 Communication Channel waveform (currently{' '}
                <span className="font-mono">
                  AWGN {channelAwgnEnabled ? 'ON' : 'OFF'}, Channel Thermal {channelThermalEnabled ? 'ON' : 'OFF'}
                </span>
                ).
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
