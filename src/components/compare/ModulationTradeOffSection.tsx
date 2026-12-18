import { Scale } from 'lucide-react';
import type { ComplexityLevel, ModulationTradeOffSummary } from '../../dsp/modulationTradeOff';
import type { ComparisonChannelConfig } from '../../dsp/modulationComparison';

interface ModulationTradeOffSectionProps {
  summary: ModulationTradeOffSummary;
  channel: ComparisonChannelConfig;
  messageBandwidthHz: number;
}

function getComplexityBadgeClasses(level: ComplexityLevel): string {
  switch (level) {
    case 'Low':
      return 'border-emerald-200 bg-emerald-50 text-emerald-800';
    case 'Medium':
      return 'border-amber-200 bg-amber-50 text-amber-800';
    case 'High':
      return 'border-slate-300 bg-slate-100 text-slate-800';
  }
}

export function ModulationTradeOffSection({
  summary,
  channel,
  messageBandwidthHz,
}: ModulationTradeOffSectionProps) {
  const { rows, interpretation, fftDfHz } = summary;

  return (
    <section
      aria-labelledby="modulation-tradeoff-heading"
      className="rounded-lg border border-slate-200 bg-white p-5 space-y-4"
    >
      {/* Compact Header */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 pb-3">
        <div className="space-y-0.5">
          <h2
            id="modulation-tradeoff-heading"
            className="flex items-center gap-2 text-base font-semibold text-slate-900"
          >
            <Scale className="h-4 w-4 text-blue-600 shrink-0" />
            Modulation Trade-Off Comparison
          </h2>
          <p className="text-xs text-slate-500">
            Side-by-side synthesis of theoretical formulas (W = {messageBandwidthHz.toFixed(0)} Hz)
            and live DSP engine measurements under{' '}
            {channel.noiseEnabled
              ? `AWGN SNR = ${channel.snrDb.toFixed(0)} dB`
              : 'noise-free channel conditions'}
            .
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[10px] font-medium">
          <span className="rounded border border-blue-200 bg-blue-50 px-2 py-0.5 text-blue-800">
            Theory: Closed-Form Model
          </span>
          <span className="rounded border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-emerald-800">
            Measured: Live DSP Engine
            {fftDfHz !== null ? ` (Δf=${fftDfHz.toFixed(1)} Hz)` : ''}
          </span>
        </div>
      </div>

      {/* Compact 8-Column Comparison Table */}
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 bg-slate-50 text-[10px] uppercase tracking-wider text-slate-600">
            <tr>
              <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                Modulation Scheme
              </th>
              <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                Theoretical Bandwidth
                <div className="text-[9px] font-medium normal-case text-blue-700">Theory</div>
              </th>
              <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                Measured Bandwidth
                <div className="text-[9px] font-medium normal-case text-emerald-700">Measured</div>
              </th>
              <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                Transmitted Power
                <div className="text-[9px] font-medium normal-case text-emerald-700">Measured</div>
              </th>
              <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                Power Efficiency
                <div className="text-[9px] font-medium normal-case text-blue-700">Theory</div>
              </th>
              <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                Receiver Complexity
                <div className="text-[9px] font-medium normal-case text-slate-500">Architecture</div>
              </th>
              <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">
                Output SNR
                <div className="text-[9px] font-medium normal-case text-emerald-700">Measured</div>
              </th>
              <th className="px-3 py-2.5 font-semibold whitespace-nowrap">
                Noise Immunity
                <div className="text-[9px] font-medium normal-case text-slate-500">
                  AM vs Phase/Freq
                </div>
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {rows.map((row) => (
              <tr
                key={row.schemeId}
                className={
                  row.isActive ? 'hover:bg-slate-50/70' : 'bg-slate-50/40 opacity-65'
                }
              >
                <td className="px-3 py-2.5 align-top whitespace-nowrap">
                  <div className="flex items-center gap-2 font-semibold text-slate-900">
                    <span
                      className="h-2.5 w-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: row.color }}
                    />
                    <span>{row.schemeName}</span>
                    {!row.isActive && (
                      <span className="rounded bg-slate-200 px-1.5 py-0.5 text-[9px] font-semibold text-slate-600">
                        Off
                      </span>
                    )}
                  </div>
                  <div className="pl-4.5 font-mono text-[10px] text-slate-500">
                    {row.activeModeTag}
                  </div>
                </td>

                <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                  <div className="font-mono font-semibold text-blue-900 tabular-nums">
                    {row.theoreticalBwText}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500">
                    {row.theoreticalBwFormula}
                  </div>
                </td>

                <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                  <div className="font-mono font-semibold text-slate-900 tabular-nums">
                    {row.measuredBwText}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    {row.isActive ? '2.5% FFT span' : 'Inactive'}
                  </div>
                </td>

                <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                  <div className="font-mono font-semibold text-slate-900 tabular-nums">
                    {row.measuredTxPowerText}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500">
                    {row.theoreticalPowerFormula}
                  </div>
                </td>

                <td className="px-3 py-2.5 align-top min-w-[175px] max-w-[225px]">
                  <div className="font-mono text-[11px] font-semibold text-slate-900">
                    {row.powerEfficiencyBadge}
                  </div>
                  <div className="text-[10px] leading-snug text-slate-600">
                    {row.powerEfficiencyDetail}
                  </div>
                </td>

                <td className="px-3 py-2.5 align-top min-w-[175px] max-w-[225px]">
                  <span
                    className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-semibold ${getComplexityBadgeClasses(
                      row.complexityLevel
                    )}`}
                  >
                    {row.complexityLevel}
                  </span>
                  <div className="mt-0.5 text-[10px] leading-snug text-slate-600">
                    {row.complexityExplanation}
                  </div>
                </td>

                <td className="px-3 py-2.5 align-top text-right whitespace-nowrap">
                  <div className="font-mono font-semibold text-slate-900 tabular-nums">
                    {row.outputSnrText}
                  </div>
                  <div className="font-mono text-[10px] text-slate-500">
                    {row.snrGainText}
                  </div>
                </td>

                <td className="px-3 py-2.5 align-top min-w-[200px] max-w-[260px]">
                  <div className="text-[11px] font-semibold text-slate-800">
                    {row.noiseImmunitySummary}
                  </div>
                  <div className="text-[10px] leading-snug text-slate-600">
                    {row.noiseImmunityDetail}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Engineering Interpretation */}
      <div className="rounded-lg border border-slate-200 bg-slate-50/80 p-4 space-y-3">
        <div className="text-xs font-bold uppercase tracking-wider text-slate-700">
          Engineering Interpretation
        </div>

        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 xl:grid-cols-5">
          <div className="rounded border border-slate-200 bg-white p-2.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Best Bandwidth Efficiency
            </div>
            <div className="text-xs font-bold text-slate-900">
              {interpretation.bestBandwidthEfficiency.schemeLabel}
            </div>
            <p className="text-[11px] leading-snug text-slate-600">
              {interpretation.bestBandwidthEfficiency.summary}
            </p>
          </div>

          <div className="rounded border border-slate-200 bg-white p-2.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Best Measured Output SNR
            </div>
            <div className="text-xs font-bold text-slate-900">
              {interpretation.bestMeasuredOutputSnr.schemeLabel}
            </div>
            <p className="text-[11px] leading-snug text-slate-600">
              {interpretation.bestMeasuredOutputSnr.summary}
            </p>
          </div>

          <div className="rounded border border-slate-200 bg-white p-2.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Lowest Transmitted Power
            </div>
            <div className="text-xs font-bold text-slate-900">
              {interpretation.lowestTransmittedPower.schemeLabel}
            </div>
            <p className="text-[11px] leading-snug text-slate-600">
              {interpretation.lowestTransmittedPower.summary}
            </p>
          </div>

          <div className="rounded border border-slate-200 bg-white p-2.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
              Simplest Receiver
            </div>
            <div className="text-xs font-bold text-slate-900">
              {interpretation.simplestReceiver.schemeLabel}
            </div>
            <p className="text-[11px] leading-snug text-slate-600">
              {interpretation.simplestReceiver.summary}
            </p>
          </div>

          <div className="rounded border border-blue-200 bg-blue-50/60 p-2.5 space-y-1">
            <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-700">
              Best Current Trade-Off
            </div>
            <div className="text-xs font-bold text-blue-950">
              {interpretation.bestOverallTradeOff.schemeLabel}
            </div>
            <p className="text-[11px] leading-snug text-slate-700">
              {interpretation.bestOverallTradeOff.summary}
            </p>
          </div>
        </div>

        <p className="border-t border-slate-200/80 pt-2.5 text-[11px] leading-relaxed text-slate-700">
          <strong className="text-slate-900">System Design Takeaway:</strong>{' '}
          {interpretation.generalPrinciple}
        </p>
      </div>
    </section>
  );
}
