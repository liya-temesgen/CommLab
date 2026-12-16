import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Info,
  Link2,
  Radio,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { ControlSlider } from './ControlSlider';
import { PlotlyChart } from './PlotlyChart';
import {
  dbmToWatts,
  distUnitScale,
  formatHzSI,
  formatMetersSI,
  formatWattsSI,
  freqUnitScale,
  wattsToDbm,
  type DistanceUnit,
  type FrequencyUnit,
  type LinkBudgetConfig,
  type LinkBudgetResult,
  type PowerUnit,
  type PropagationModel,
} from '../dsp/amRfAnalysis';

interface AmLinkBudgetControlsProps {
  config: LinkBudgetConfig;
  onChange: (next: LinkBudgetConfig) => void;
  txCarrierFreqHz: number;
  txMeasuredPowerW: number;
  rxSensitivityRefDbm?: number;
  rxSensitivityRefLabel?: string;
}

export function AmLinkBudgetControls({
  config,
  onChange,
  txCarrierFreqHz,
  txMeasuredPowerW,
  rxSensitivityRefDbm,
  rxSensitivityRefLabel = 'Active Receiver Sensitivity',
}: AmLinkBudgetControlsProps) {
  const [powerInputError, setPowerInputError] = useState<string | null>(null);
  const [freqInputError, setFreqInputError] = useState<string | null>(null);
  const [distInputError, setDistInputError] = useState<string | null>(null);

  const patch = (partial: Partial<LinkBudgetConfig>) => {
    onChange({ ...config, ...partial });
  };

  // Power display value in active unit
  const txPowerWatts = dbmToWatts(config.txPowerDbm);
  const fcScale = freqUnitScale(config.carrierFreqUnit);
  const fcDisplay = config.carrierFreqHz / fcScale;
  const distScale = distUnitScale(config.distanceUnit);
  const distDisplay = config.distanceMeters / distScale;

  const fcRange =
    config.carrierFreqUnit === 'MHz'
      ? { min: 0.1, max: 1000, step: 0.5, decimals: 3 }
      : config.carrierFreqUnit === 'kHz'
        ? { min: 1, max: 5000, step: 10, decimals: 2 }
        : { min: 50, max: 50000, step: 50, decimals: 0 };

  const distRange =
    config.distanceUnit === 'km'
      ? { min: 0.01, max: 200, step: 0.1, decimals: 2 }
      : { min: 1, max: 10000, step: 10, decimals: 0 };

  const stage1TxDbm = txMeasuredPowerW > 0 ? wattsToDbm(txMeasuredPowerW) : 0;

  return (
    <div className="space-y-4">
      {/* Connected Source Summary */}
      <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold text-slate-900 dark:text-slate-100">
            Connected AM Transmitter Reference
          </span>
          <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-sky-300">
            RF Analysis
          </span>
        </div>
        <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
          TX fc = {formatHzSI(txCarrierFreqHz)} · Stage 1 P_tx = {txMeasuredPowerW.toFixed(4)} W ({stage1TxDbm.toFixed(1)} dBm)
        </div>
        <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
          <button
            type="button"
            onClick={() => {
              if (txMeasuredPowerW > 0) {
                setPowerInputError(null);
                patch({ txPowerDbm: wattsToDbm(txMeasuredPowerW) });
              }
            }}
            className="rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-sky-400"
            title="Copy mean RF output power from Stage 1 AM Transmitter"
          >
            Pull Stage 1 P_tx
          </button>
          <button
            type="button"
            onClick={() => {
              setFreqInputError(null);
              patch({
                syncTxCarrierFreq: true,
                carrierFreqHz: txCarrierFreqHz,
                carrierFreqUnit:
                  txCarrierFreqHz >= 1e6 ? 'MHz' : txCarrierFreqHz >= 1e3 ? 'kHz' : 'Hz',
              });
            }}
            className="rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-2 py-0.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 hover:border-sky-400"
            title="Re-synchronize carrier frequency fc with Stage 1 AM Transmitter"
          >
            Sync AM TX fc
          </button>
        </div>
      </div>

      {/* Transmitter Parameters */}
      <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            Transmitter Parameters
          </span>
          <div className="inline-flex rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-0.5">
            {(['dBm', 'W'] as PowerUnit[]).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => {
                  setPowerInputError(null);
                  patch({ txPowerUnit: u });
                }}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  config.txPowerUnit === u
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {u}
              </button>
            ))}
          </div>
        </div>

        <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
          <input
            type="checkbox"
            checked={Boolean(config.syncTxPower)}
            onChange={(e) => {
              const nextSync = e.target.checked;
              setPowerInputError(null);
              patch({
                syncTxPower: nextSync,
                txPowerDbm:
                  nextSync && txMeasuredPowerW > 0
                    ? Number(wattsToDbm(txMeasuredPowerW).toFixed(2))
                    : config.txPowerDbm,
              });
            }}
            className="rounded border-slate-300 dark:border-slate-600/70"
          />
          <span>Auto-sync Pt from AM TX ({stage1TxDbm.toFixed(1)} dBm)</span>
        </label>

        {config.txPowerUnit === 'dBm' ? (
          <ControlSlider
            label="Transmitted Power (Pt)"
            value={config.txPowerDbm}
            min={-20}
            max={60}
            step={0.5}
            unit="dBm"
            decimals={1}
            helperText={`= ${formatWattsSI(txPowerWatts)}`}
            onChange={(v) => {
              setPowerInputError(null);
              patch({ syncTxPower: false, txPowerDbm: v });
            }}
          />
        ) : (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-medium text-slate-700 dark:text-slate-300">
                Transmitted Power (Pt)
              </label>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  aria-label="Transmitted Power in Watts"
                  min={0.0001}
                  max={100000}
                  step="any"
                  value={Number(txPowerWatts.toPrecision(4))}
                  onChange={(e) => {
                    const parsed = parseFloat(e.target.value);
                    if (Number.isNaN(parsed) || parsed <= 0) {
                      setPowerInputError('Power in Watts must be > 0.');
                      return;
                    }
                    setPowerInputError(null);
                    patch({ syncTxPower: false, txPowerDbm: wattsToDbm(parsed) });
                  }}
                  className="w-24 rounded border border-slate-200/90 bg-white px-1.5 py-0.5 text-right font-mono text-xs font-medium text-slate-900 tabular-nums dark:border-slate-600/60 dark:bg-[#0B101B]/80 dark:text-slate-100"
                />
                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 w-7">
                  W
                </span>
              </div>
            </div>
            <input
              type="range"
              min={0.001}
              max={100}
              step={0.05}
              value={Math.min(100, Math.max(0.001, txPowerWatts))}
              onChange={(e) => {
                setPowerInputError(null);
                patch({ syncTxPower: false, txPowerDbm: wattsToDbm(parseFloat(e.target.value)) });
              }}
              className="lab-slider w-full cursor-pointer"
            />
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
              <span>0.001 W</span>
              <span className="font-sans text-slate-500 dark:text-slate-400">
                = {config.txPowerDbm.toFixed(2)} dBm
              </span>
              <span>100 W</span>
            </div>
            {powerInputError && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400">{powerInputError}</p>
            )}
          </div>
        )}

        <ControlSlider
          label="TX Antenna Gain (Gt)"
          value={config.txAntennaGainDbi}
          min={-10}
          max={45}
          step={0.5}
          unit="dBi"
          decimals={1}
          helperText="Isotropic gain (0 dBi = isotropic, 2.15 dBi = dipole)"
          onChange={(v) => patch({ txAntennaGainDbi: v })}
        />

        {/* Carrier Frequency (auto-synced with AM TX by default, independently adjustable) */}
        <div className="space-y-2 border-t border-slate-200 dark:border-slate-700/60 pt-2.5">
          <div className="flex items-center justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={config.syncTxCarrierFreq}
                onChange={(e) => {
                  const nextSync = e.target.checked;
                  setFreqInputError(null);
                  patch({
                    syncTxCarrierFreq: nextSync,
                    carrierFreqHz: nextSync ? txCarrierFreqHz : config.carrierFreqHz,
                    carrierFreqUnit: nextSync
                      ? txCarrierFreqHz >= 1e6
                        ? 'MHz'
                        : txCarrierFreqHz >= 1e3
                          ? 'kHz'
                          : 'Hz'
                      : config.carrierFreqUnit,
                  });
                }}
                className="rounded border-slate-300 dark:border-slate-600/70"
              />
              <span>Auto-sync fc from AM TX</span>
            </label>
            <div className="inline-flex rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-0.5">
              {(['Hz', 'kHz', 'MHz'] as FrequencyUnit[]).map((u) => (
                <button
                  key={u}
                  type="button"
                  onClick={() => patch({ carrierFreqUnit: u })}
                  className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    config.carrierFreqUnit === u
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
              Carrier Frequency (fc)
            </span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                aria-label="Link Budget Carrier Frequency"
                min={0.0001}
                step="any"
                value={Number(fcDisplay.toPrecision(5))}
                onChange={(e) => {
                  const parsed = parseFloat(e.target.value);
                  if (Number.isNaN(parsed) || parsed <= 0) {
                    setFreqInputError('Carrier frequency must be > 0.');
                    return;
                  }
                  setFreqInputError(null);
                  patch({
                    syncTxCarrierFreq: false,
                    carrierFreqHz: parsed * fcScale,
                  });
                }}
                className="w-24 rounded border border-slate-200/90 bg-white px-1.5 py-0.5 text-right font-mono text-xs font-medium text-slate-900 tabular-nums dark:border-slate-600/60 dark:bg-[#0B101B]/80 dark:text-slate-100"
              />
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 w-7">
                {config.carrierFreqUnit}
              </span>
            </div>
          </div>
          <input
            type="range"
            min={fcRange.min}
            max={fcRange.max}
            step={fcRange.step}
            value={Math.min(fcRange.max, Math.max(fcRange.min, fcDisplay))}
            onChange={(e) => {
              setFreqInputError(null);
              patch({
                syncTxCarrierFreq: false,
                carrierFreqHz: parseFloat(e.target.value) * fcScale,
              });
            }}
            className="lab-slider w-full cursor-pointer"
          />
          {freqInputError && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">{freqInputError}</p>
          )}
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[10px] text-slate-500 dark:text-slate-400 mr-1">
              RF Presets:
            </span>
            {[
              { label: '1 MHz (AM)', hz: 1e6, unit: 'MHz' as FrequencyUnit },
              { label: '27 MHz', hz: 27e6, unit: 'MHz' as FrequencyUnit },
              { label: '100 MHz', hz: 100e6, unit: 'MHz' as FrequencyUnit },
              { label: '433 MHz', hz: 433e6, unit: 'MHz' as FrequencyUnit },
            ].map((p) => (
              <button
                key={p.label}
                type="button"
                onClick={() => {
                  setFreqInputError(null);
                  patch({
                    syncTxCarrierFreq: false,
                    carrierFreqHz: p.hz,
                    carrierFreqUnit: p.unit,
                  });
                }}
                className="rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-1.5 py-0.5 text-[10px] font-mono text-slate-700 dark:text-slate-300 hover:border-sky-400"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Propagation Parameters */}
      <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
            Propagation Parameters
          </span>
          <div className="inline-flex rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-0.5">
            {(['m', 'km'] as DistanceUnit[]).map((u) => (
              <button
                key={u}
                type="button"
                onClick={() => {
                  setDistInputError(null);
                  patch({ distanceUnit: u });
                }}
                className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                  config.distanceUnit === u
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {u}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1">
          <label
            htmlFor="lb-prop-model"
            className="text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            Propagation Model
          </label>
          <select
            id="lb-prop-model"
            value={config.propagationModel}
            onChange={(e) => patch({ propagationModel: e.target.value as PropagationModel })}
            className="w-full rounded border border-slate-200 dark:border-slate-600/70 bg-white dark:bg-[#0B101B]/80 px-2.5 py-1.5 text-xs font-medium text-slate-800 dark:text-slate-100"
          >
            <option value="fspl">Free-Space Path Loss (FSPL)</option>
          </select>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Transmission Distance (d)
            </span>
            <div className="flex items-center gap-1">
              <input
                type="number"
                aria-label="Transmission Distance"
                min={0.0001}
                step="any"
                value={Number(distDisplay.toPrecision(5))}
                onChange={(e) => {
                  const parsed = parseFloat(e.target.value);
                  if (Number.isNaN(parsed) || parsed <= 0) {
                    setDistInputError('Distance must be strictly positive (> 0).');
                    return;
                  }
                  setDistInputError(null);
                  patch({ distanceMeters: parsed * distScale });
                }}
                className="w-24 rounded border border-slate-200/90 bg-white px-1.5 py-0.5 text-right font-mono text-xs font-medium text-slate-900 tabular-nums dark:border-slate-600/60 dark:bg-[#0B101B]/80 dark:text-slate-100"
              />
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 w-7">
                {config.distanceUnit}
              </span>
            </div>
          </div>
          <input
            type="range"
            min={distRange.min}
            max={distRange.max}
            step={distRange.step}
            value={Math.min(distRange.max, Math.max(distRange.min, distDisplay))}
            onChange={(e) => {
              setDistInputError(null);
              patch({ distanceMeters: parseFloat(e.target.value) * distScale });
            }}
            className="lab-slider w-full cursor-pointer"
          />
          <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
            <span>
              {distRange.min} {config.distanceUnit}
            </span>
            <span className="font-sans text-slate-500 dark:text-slate-400">
              = {formatMetersSI(config.distanceMeters)}
            </span>
            <span>
              {distRange.max} {config.distanceUnit}
            </span>
          </div>
          {distInputError && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400">{distInputError}</p>
          )}
        </div>

        <ControlSlider
          label="TX Cable Loss (L_tx)"
          value={config.txCableLossDb}
          min={0}
          max={20}
          step={0.1}
          unit="dB"
          decimals={1}
          onChange={(v) => patch({ txCableLossDb: Math.max(0, v) })}
        />
        <ControlSlider
          label="RX Cable Loss (L_rx)"
          value={config.rxCableLossDb}
          min={0}
          max={20}
          step={0.1}
          unit="dB"
          decimals={1}
          onChange={(v) => patch({ rxCableLossDb: Math.max(0, v) })}
        />
        <ControlSlider
          label="Additional Path Loss (L_add)"
          value={config.additionalPathLossDb}
          min={0}
          max={60}
          step={0.5}
          unit="dB"
          decimals={1}
          helperText="Fade margin, atmospheric, or obstruction loss"
          onChange={(v) => patch({ additionalPathLossDb: Math.max(0, v) })}
        />
      </div>

      {/* Receiver Parameters */}
      <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-3">
        <span className="block text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
          Receiver Parameters
        </span>

        <ControlSlider
          label="RX Antenna Gain (Gr)"
          value={config.rxAntennaGainDbi}
          min={-10}
          max={45}
          step={0.5}
          unit="dBi"
          decimals={1}
          onChange={(v) => patch({ rxAntennaGainDbi: v })}
        />
        {rxSensitivityRefDbm !== undefined && (
          <label className="flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(config.syncRxSensitivity)}
              onChange={(e) => {
                const nextSync = e.target.checked;
                patch({
                  syncRxSensitivity: nextSync,
                  rxSensitivityDbm: nextSync
                    ? Number(rxSensitivityRefDbm.toFixed(1))
                    : config.rxSensitivityDbm,
                });
              }}
              className="rounded border-slate-300 dark:border-slate-600/70"
            />
            <span>
              Auto-sync S_rx ({rxSensitivityRefLabel}: {rxSensitivityRefDbm.toFixed(1)} dBm)
            </span>
          </label>
        )}
        <ControlSlider
          label="Receiver Sensitivity (S_rx)"
          value={config.rxSensitivityDbm}
          min={-140}
          max={-20}
          step={1}
          unit="dBm"
          decimals={1}
          helperText={`= ${formatWattsSI(dbmToWatts(config.rxSensitivityDbm))}`}
          onChange={(v) => patch({ syncRxSensitivity: false, rxSensitivityDbm: v })}
        />
      </div>
    </div>
  );
}

export function AmLinkBudgetResultsPanel({
  result,
  config,
  onJumpToNoiseFigure,
}: {
  result: LinkBudgetResult;
  config: LinkBudgetConfig;
  onJumpToNoiseFigure?: () => void;
}) {
  const [equationsExpanded, setEquationsExpanded] = useState(true);
  const isAcceptable = result.linkStatus === 'Acceptable';

  const waterfallData = useMemo<Data[]>(() => {
    const labels = result.cascade.map((c) => c.shortLabel);
    const levels = result.cascade.map((c) => c.levelDbm);
    const sensLine = labels.map(() => result.rxSensitivityDbm);

    return [
      {
        x: labels,
        y: levels,
        type: 'scatter',
        mode: 'text+lines+markers',
        name: 'Signal Power Level (dBm)',
        text: levels.map((v) => `${v.toFixed(1)} dBm`),
        textposition: 'top center',
        textfont: { size: 10, family: 'Fira Code, monospace' },
        line: { color: '#0284c7', width: 2.5, shape: 'hv' },
        marker: {
          size: 8,
          color: result.cascade.map((c) =>
            c.kind === 'gain'
              ? '#059669'
              : c.kind === 'loss'
                ? '#ea580c'
                : c.kind === 'milestone'
                  ? isAcceptable
                    ? '#059669'
                    : '#dc2626'
                  : '#0284c7'
          ),
        },
      },
      {
        x: labels,
        y: sensLine,
        type: 'scatter',
        mode: 'lines',
        name: `RX Sensitivity (${result.rxSensitivityDbm.toFixed(1)} dBm)`,
        line: { color: '#dc2626', width: 1.8, dash: 'dash' },
      },
    ];
  }, [result.cascade, result.rxSensitivityDbm, isAcceptable]);

  const waterfallLayout = useMemo<Partial<Layout>>(() => {
    const allY = [
      ...result.cascade.map((c) => c.levelDbm),
      result.rxSensitivityDbm,
    ];
    const minY = Math.min(...allY);
    const maxY = Math.max(...allY);
    const pad = Math.max(8, (maxY - minY) * 0.16);
    return {
      title: {
        text: `Link Budget Power Cascade (Pt → EIRP → FSPL → Pr vs. Sensitivity)`,
      },
      xaxis: { title: { text: 'Link Stage' } },
      yaxis: {
        title: { text: 'Power Level (dBm)' },
        range: [minY - pad, maxY + pad],
      },
    };
  }, [result.cascade, result.rxSensitivityDbm]);

  return (
    <div className="space-y-4">
      {/* Header Summary Card */}
      <div className="stage-panel-receiver rounded-xl border p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <Link2 className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Link Budget Analyzer — Free-Space RF Power &amp; Margin Assessment
              </h2>
            </div>
            <p className="mt-0.5 text-[11px] font-mono text-slate-600 dark:text-slate-400">
              fc = {formatHzSI(result.carrierFreqHz)} ({config.syncTxCarrierFreq ? 'Synced with AM TX' : 'Independent'}) · d = {formatMetersSI(result.distanceMeters)} · Model: FSPL
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-mono text-xs font-semibold tabular-nums ${
                isAcceptable
                  ? 'border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                  : 'border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 text-rose-800 dark:text-rose-200'
              }`}
            >
              {isAcceptable ? (
                <ShieldCheck className="h-3.5 w-3.5" />
              ) : (
                <ShieldAlert className="h-3.5 w-3.5" />
              )}
              Link Status: {result.linkStatus} (Margin {result.linkMarginDb >= 0 ? '+' : ''}
              {result.linkMarginDb.toFixed(2)} dB)
            </span>

            {onJumpToNoiseFigure && (
              <button
                type="button"
                onClick={onJumpToNoiseFigure}
                className="rounded-md border border-blue-200 dark:border-sky-400/30 bg-blue-50 dark:bg-sky-500/12 px-2.5 py-1 text-xs font-medium text-blue-700 dark:text-sky-300 hover:bg-blue-100 dark:hover:bg-sky-500/20"
              >
                Analyze Pr in Noise Figure →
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

        {/* Required Metrics Grid */}
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 font-mono text-[11px] tabular-nums">
          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Free-Space Path Loss (FSPL)
            </div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {result.fsplDb.toFixed(2)} dB
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {result.isNearFieldClamped
                ? `Raw ${result.fsplRawDb.toFixed(2)} dB (clamped)`
                : `λ = ${formatMetersSI(result.wavelengthM)}`}
            </div>
          </div>

          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Total Transmission Losses
            </div>
            <div className="font-semibold text-amber-700 dark:text-amber-300">
              {result.totalLossDb.toFixed(2)} dB
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              FSPL + {(result.txCableLossDb + result.rxCableLossDb + result.additionalPathLossDb).toFixed(1)} dB cables/add
            </div>
          </div>

          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Transmitted Power (Pt)
            </div>
            <div className="font-semibold text-blue-700 dark:text-sky-300">
              {result.txPowerDbm.toFixed(2)} dBm
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {formatWattsSI(result.txPowerWatts)} · EIRP {result.eirpDbm.toFixed(1)} dBm
            </div>
          </div>

          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Received Power (Pr)
            </div>
            <div
              className={`font-semibold ${
                isAcceptable
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-700 dark:text-rose-300'
              }`}
            >
              {result.receivedPowerDbm.toFixed(2)} dBm
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {formatWattsSI(result.receivedPowerWatts)}
            </div>
          </div>

          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Receiver Sensitivity (S_rx)
            </div>
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              {result.rxSensitivityDbm.toFixed(2)} dBm
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {formatWattsSI(dbmToWatts(result.rxSensitivityDbm))}
            </div>
          </div>

          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Link Margin (Pr − S_rx)
            </div>
            <div
              className={`font-semibold ${
                isAcceptable
                  ? 'text-emerald-700 dark:text-emerald-300'
                  : 'text-rose-700 dark:text-rose-300'
              }`}
            >
              {result.linkMarginDb >= 0 ? '+' : ''}
              {result.linkMarginDb.toFixed(2)} dB
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              {isAcceptable ? 'Above threshold' : 'Below sensitivity'}
            </div>
          </div>

          <div className="rounded bg-slate-50 dark:bg-[#162033] p-2.5 border border-slate-200 dark:border-slate-700/60 col-span-2">
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Link Status &amp; Antenna Gains
            </div>
            <div className="flex items-center gap-2 font-semibold">
              {isAcceptable ? (
                <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-300">
                  <CheckCircle2 className="h-3.5 w-3.5" /> Acceptable
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-rose-700 dark:text-rose-300">
                  <AlertTriangle className="h-3.5 w-3.5" /> Unacceptable
                </span>
              )}
              <span className="text-slate-400">·</span>
              <span className="text-slate-700 dark:text-slate-300">
                Gt = {result.txAntennaGainDbi.toFixed(1)} dBi, Gr = {result.rxAntennaGainDbi.toFixed(1)} dBi
              </span>
            </div>
            <div className="text-[10px] text-slate-500 dark:text-slate-400">
              Feeds Noise Figure Analyzer Pr automatically when linked
            </div>
          </div>
        </div>
      </div>

      {/* Visual Link Budget Diagram (Stage Strip + Waterfall Chart) */}
      <div className="stage-panel-display rounded-xl border p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Radio className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-700 dark:text-slate-200">
              Visual Link Budget Cascade Diagram (TX → Channel → RX)
            </h3>
          </div>
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
            Net Gain/Loss: {(result.receivedPowerDbm - result.txPowerDbm).toFixed(2)} dB
          </span>
        </div>

        {/* Visual Block Diagram Strip */}
        <div className="overflow-x-auto pb-1">
          <div className="flex min-w-[740px] items-stretch gap-1.5">
            {result.cascade.map((step, i) => {
              const badgeClass =
                step.kind === 'gain'
                  ? 'border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
                  : step.kind === 'loss'
                    ? 'border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 text-amber-800 dark:text-amber-300'
                    : step.kind === 'milestone'
                      ? isAcceptable
                        ? 'border-emerald-300 dark:border-emerald-400/40 bg-emerald-50 dark:bg-emerald-500/15 text-emerald-900 dark:text-emerald-200'
                        : 'border-rose-300 dark:border-rose-400/40 bg-rose-50 dark:bg-rose-500/15 text-rose-900 dark:text-rose-200'
                      : 'border-blue-200 dark:border-sky-400/30 bg-blue-50 dark:bg-sky-500/12 text-blue-800 dark:text-sky-300';

              return (
                <div key={step.stage} className="flex flex-1 items-center gap-1.5">
                  <div
                    className={`flex-1 rounded-md border p-2 text-center font-mono tabular-nums ${badgeClass}`}
                  >
                    <div className="text-[10px] font-semibold truncate" title={step.stage}>
                      {step.stage}
                    </div>
                    <div className="mt-1 text-xs font-bold">
                      {step.kind === 'source'
                        ? `${step.levelDbm.toFixed(1)} dBm`
                        : step.kind === 'milestone'
                          ? `${step.levelDbm.toFixed(1)} dBm`
                          : `${step.deltaDb >= 0 ? '+' : ''}${step.deltaDb.toFixed(2)} dB`}
                    </div>
                    <div className="mt-0.5 text-[10px] opacity-80">
                      {step.kind === 'milestone'
                        ? `Sens ${result.rxSensitivityDbm.toFixed(0)} dBm`
                        : `→ ${step.levelDbm.toFixed(1)} dBm`}
                    </div>
                  </div>
                  {i < result.cascade.length - 1 && (
                    <span className="text-xs font-bold text-slate-400 dark:text-slate-500 shrink-0">
                      →
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>

        {/* Interactive Power Cascade Chart */}
        <PlotlyChart height={300} data={waterfallData} layout={waterfallLayout} />
      </div>

      {/* Expandable Equations & Isolation Note */}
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
              Link Budget Equations &amp; Architecture Integration Notes
            </span>
          </div>
          <span className="rounded bg-slate-100 dark:bg-[#1E293B] px-2 py-0.5 font-mono text-[10px] text-slate-600 dark:text-slate-400">
            Analytical RF Layer
          </span>
        </button>

        {equationsExpanded && (
          <div className="border-t border-slate-100 dark:border-slate-700/50 bg-slate-50/70 dark:bg-[#162033]/70 p-4 space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 font-mono text-[11px] tabular-nums">
              <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-1">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  1. Free-Space Path Loss (FSPL)
                </div>
                <div className="text-slate-600 dark:text-slate-400">
                  FSPL(dB) = 32.44 + 20·log₁₀(f_MHz) + 20·log₁₀(d_km)
                </div>
                <div className="text-blue-700 dark:text-sky-300">
                  = 32.44 + 20·log₁₀({result.carrierFreqMHz.toPrecision(4)}) + 20·log₁₀({result.distanceKm.toPrecision(4)}) = {result.fsplRawDb.toFixed(2)} dB
                  {result.isNearFieldClamped ? ' (clamped to 0.00 dB)' : ''}
                </div>
              </div>

              <div className="rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 space-y-1">
                <div className="font-semibold text-slate-800 dark:text-slate-200">
                  2. Total Losses &amp; Received Power
                </div>
                <div className="text-slate-600 dark:text-slate-400">
                  L_total = FSPL + L_tx + L_rx + L_add = {result.totalLossDb.toFixed(2)} dB
                </div>
                <div className="text-blue-700 dark:text-sky-300">
                  Pr = {result.txPowerDbm.toFixed(2)} + {result.txAntennaGainDbi.toFixed(1)} + {result.rxAntennaGainDbi.toFixed(1)} − {result.totalLossDb.toFixed(2)} = {result.receivedPowerDbm.toFixed(2)} dBm
                </div>
              </div>
            </div>

            <div className="flex items-start gap-2 rounded border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-3 text-[11px] text-slate-600 dark:text-slate-400">
              <Info className="h-4 w-4 text-blue-600 dark:text-sky-400 shrink-0 mt-0.5" />
              <span>
                <strong>Physical RF Propagation vs. 1 Ω DSP Sim:</strong> This Link Budget Analyzer models free-space electromagnetic propagation (FSPL + antennas + cables + receiver sensitivity margin Pr − S_rx), while syncing Pt, fc, and S_rx from your active AM lab when enabled. For the time-domain 1 Ω DSP waveform channel margin, view the <em>Link Budget &amp; Noise Figure</em> tab.
              </span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
