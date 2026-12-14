import type {
  ModulationTradeoffColumn,
  ModulationTradeoffSummary,
  TradeoffCellData,
} from '../../dsp/compareTradeoffs';

interface ModulationTradeoffTableProps {
  summary: ModulationTradeoffSummary;
}

interface CriterionRowDef {
  id: 'bandwidth' | 'transmissionPower' | 'noisePerformance' | 'receiverComplexity';
  title: string;
  subtitle: string;
  accessor: (col: ModulationTradeoffColumn) => TradeoffCellData;
}

const CRITERION_ROWS: CriterionRowDef[] = [
  {
    id: 'bandwidth',
    title: '1. Bandwidth Efficiency',
    subtitle: 'Required RF transmission bandwidth and baseband-to-passband spectral efficiency (W / B).',
    accessor: (col) => col.bandwidth,
  },
  {
    id: 'transmissionPower',
    title: '2. Transmission Power',
    subtitle: 'Total TX power, carrier overhead, and sideband energy distribution.',
    accessor: (col) => col.transmissionPower,
  },
  {
    id: 'noisePerformance',
    title: '3. Noise Performance',
    subtitle: 'Channel noise sensitivity, output SNR, SNR gain, and distortion/threshold regimes.',
    accessor: (col) => col.noisePerformance,
  },
  {
    id: 'receiverComplexity',
    title: '4. Receiver Complexity',
    subtitle: 'Required front-end architecture, carrier/phase synchronization, filtering, and circuit stages.',
    accessor: (col) => col.receiverComplexity,
  },
];

export function ModulationTradeoffTable({ summary }: ModulationTradeoffTableProps) {
  const { columns, interpretations, experimentContextNote } = summary;

  return (
    <div className="space-y-5">
      {/* Legend distinguishing measured values vs theoretical explanation */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5 text-xs text-slate-600">
        <div className="flex flex-wrap items-center gap-4">
          <span className="font-semibold text-slate-800">Side-by-Side Comparison Key:</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-xs border border-blue-300 bg-blue-50" />
            <span className="font-medium text-slate-700">Measured (Sim)</span> — live values from active DSP run
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-xs border border-slate-300 bg-white" />
            <span className="font-medium text-slate-700">Theory &amp; Mechanism</span> — underlying analytical reason
          </span>
        </div>
        <span className="text-[11px] text-slate-500">
          All 5 techniques evaluated simultaneously on identical m(t), channel, and receiver settings
        </span>
      </div>

      {/* Unified Comprehensive Modulation Trade-off Comparison Table */}
      <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white">
        <table className="w-full min-w-[1080px] table-fixed border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-slate-200 bg-slate-50">
              <th className="w-48 px-3.5 py-3 align-top text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                Criterion
                <div className="mt-1 font-normal normal-case tracking-normal text-[11px] text-slate-500">
                  Measured simulation output vs. theoretical trade-off
                </div>
              </th>
              {columns.map((col) => (
                <th
                  key={col.schemeId}
                  className="px-3.5 py-3 align-top border-l border-slate-200"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: col.color }}
                      />
                      <span className="text-xs font-bold text-slate-900">{col.name}</span>
                    </div>
                    {!col.isActiveInPlots && (
                      <span className="text-[10px] font-medium text-slate-400 shrink-0">
                        Hidden in plots
                      </span>
                    )}
                  </div>
                  <div className="mt-0.5 pl-4.5 text-[11px] font-medium text-slate-500">
                    {col.category}
                  </div>
                  <div className="mt-1 pl-4.5 font-mono text-[10px] font-normal text-slate-500 truncate" title={col.equation}>
                    {col.equation}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200">
            {CRITERION_ROWS.map((row) => (
              <tr key={row.id} className="align-top">
                <th
                  scope="row"
                  className="bg-slate-50/40 px-3.5 py-3.5 text-left align-top font-semibold text-slate-900"
                >
                  <div className="text-xs font-semibold text-slate-900">{row.title}</div>
                  <p className="mt-1 text-[11px] font-normal leading-relaxed text-slate-500">
                    {row.subtitle}
                  </p>
                </th>
                {columns.map((col) => {
                  const cell = row.accessor(col);
                  return (
                    <td
                      key={`${row.id}-${col.schemeId}`}
                      className="border-l border-slate-200 px-3.5 py-3.5 align-top"
                    >
                      <div className="space-y-2.5">
                        {/* Measured simulation results */}
                        <div className="rounded-md border border-slate-200/80 bg-slate-50/70 p-2.5 space-y-1.5">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-blue-700">
                            Measured (Simulation)
                          </div>
                          <dl className="space-y-1">
                            {cell.measured.map((item) => (
                              <div
                                key={item.label}
                                className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 border-b border-slate-200/50 pb-1 last:border-b-0 last:pb-0"
                              >
                                <dt className="text-[10.5px] text-slate-500">{item.label}</dt>
                                <dd className="font-mono text-[11px] font-semibold text-slate-900 tabular-nums text-right">
                                  {item.value}
                                </dd>
                              </div>
                            ))}
                          </dl>
                        </div>

                        {/* Theoretical & architectural explanation */}
                        <div>
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                            Theory &amp; Explanation
                          </div>
                          <p className="mt-1 text-[11.5px] leading-relaxed text-slate-700">
                            {cell.theoryExplanation}
                          </p>
                        </div>
                      </div>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Concise Practical Trade-Offs Interpretation Section */}
      <div className="rounded-lg border border-slate-200 bg-slate-50/60 p-4 space-y-3.5">
        <div className="space-y-1">
          <h3 className="text-sm font-semibold text-slate-900">
            Practical Trade-Off Interpretation (Current Experiment)
          </h3>
          <p className="text-xs leading-relaxed text-slate-600">{experimentContextNote}</p>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-5">
          {interpretations.map((item) => (
            <div
              key={item.schemeId}
              className="rounded-md border border-slate-200 bg-white p-3 space-y-1.5"
            >
              <div className="flex items-center gap-2">
                <span
                  className="h-2.5 w-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: item.color }}
                />
                <span className="text-xs font-bold text-slate-900">{item.shortName}</span>
              </div>
              <div className="text-[11px] font-semibold leading-snug text-slate-800">
                {item.headline}
              </div>
              <p className="text-[11px] leading-relaxed text-slate-600">{item.summary}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
