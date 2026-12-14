import { CheckCircle2, Clock, Play, RotateCcw, XCircle } from 'lucide-react';
import type { LabTestReportRow } from '../dsp/dsbScTests';

interface TestReportPanelProps {
  title: string;
  subtitle: string;
  rows: LabTestReportRow[];
  onExecute: () => void;
  onReset: () => void;
}

export function TestReportPanel({
  title,
  subtitle,
  rows,
  onExecute,
  onReset,
}: TestReportPanelProps) {
  const passed = rows.filter((r) => r.status === 'PASS').length;
  const failed = rows.filter((r) => r.status === 'FAIL').length;
  const notTested = rows.filter((r) => r.status === 'NOT TESTED').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-4 py-3">
        <div className="space-y-0.5">
          <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">{title}</div>
          <div className="text-[11px] text-slate-500 dark:text-slate-400">{subtitle}</div>
          <div className="flex flex-wrap items-center gap-4 pt-1 text-xs font-mono tabular-nums">
            <span className="font-semibold text-emerald-700 dark:text-emerald-300">PASS: {passed}</span>
            <span className="font-semibold text-rose-700 dark:text-rose-300">FAIL: {failed}</span>
            <span className="font-semibold text-slate-600 dark:text-slate-400">NOT TESTED: {notTested}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onExecute}
            className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
          >
            <Play className="h-3.5 w-3.5" />
            Execute All {rows.length} Tests
          </button>
          <button
            type="button"
            onClick={onReset}
            className="flex items-center gap-1.5 rounded-md border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B] transition-colors whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Clear (NOT TESTED)
          </button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-md border border-slate-200 dark:border-slate-700/60">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
            <tr>
              <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Test ID</th>
              <th className="px-3 py-2.5 font-semibold">Test Name</th>
              <th className="px-3 py-2.5 font-semibold whitespace-nowrap">Category</th>
              <th className="px-3 py-2.5 font-semibold">Input Parameters</th>
              <th className="px-3 py-2.5 font-semibold">Theoretical Result</th>
              <th className="px-3 py-2.5 font-semibold">Measured Result</th>
              <th className="px-3 py-2.5 font-semibold">Error / Deviation</th>
              <th className="px-3 py-2.5 font-semibold">Acceptance Criteria</th>
              <th className="px-3 py-2.5 font-semibold text-right whitespace-nowrap">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-700/60 bg-white dark:bg-[#131C2E]">
            {rows.map((row) => (
              <tr key={row.id} className="hover:bg-slate-50/70 dark:hover:bg-[#1B263B]/80 align-top">
                <td className="px-3 py-2.5 font-mono font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                  {row.id}
                </td>
                <td className="px-3 py-2.5 font-medium text-slate-900 dark:text-slate-100 min-w-[155px]">
                  {row.name}
                </td>
                <td className="px-3 py-2.5 text-slate-600 dark:text-slate-400 whitespace-nowrap">{row.category}</td>
                <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300 min-w-[175px]">
                  {row.inputParams}
                </td>
                <td className="px-3 py-2.5 font-mono text-[11px] text-slate-700 dark:text-slate-300 min-w-[175px]">
                  {row.theoretical}
                </td>
                <td className="px-3 py-2.5 font-mono text-[11px] text-slate-900 dark:text-slate-100 min-w-[185px]">
                  {row.measured}
                </td>
                <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-400 min-w-[140px]">
                  {row.errorDesc}
                </td>
                <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 dark:text-slate-400 min-w-[165px]">
                  {row.acceptanceCriteria}
                </td>
                <td className="px-3 py-2.5 text-right whitespace-nowrap">
                  {row.status === 'PASS' ? (
                    <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      PASS
                    </span>
                  ) : row.status === 'FAIL' ? (
                    <span className="inline-flex items-center gap-1 font-mono font-semibold text-rose-700 dark:text-rose-300">
                      <XCircle className="h-3.5 w-3.5" />
                      FAIL
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-mono font-semibold text-slate-500 dark:text-slate-400">
                      <Clock className="h-3.5 w-3.5" />
                      NOT TESTED
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
