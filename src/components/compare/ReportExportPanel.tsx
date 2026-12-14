import { useMemo } from 'react';
import { Download, FileSpreadsheet, FileText } from 'lucide-react';
import {
  exportComparisonCsv,
  generateComparisonPdfReport,
  generateTechnicalObservations,
  type ReportConfigBundle,
} from '../../dsp/comparisonReport';
import type { ComparisonExperimentResult } from '../../dsp/modulationComparison';

interface ReportExportPanelProps {
  experiment: ComparisonExperimentResult;
  config: ReportConfigBundle;
}

export function ReportExportPanel({ experiment, config }: ReportExportPanelProps) {
  const { observations, conclusions } = useMemo(
    () => generateTechnicalObservations(experiment, config),
    [experiment, config]
  );

  const { sharedMessage, results, fmEmphasisAnalysis } = experiment;
  const { messageConfig, carrier, channel } = config;

  return (
    <div className="space-y-4">
      {/* Header & Download Actions */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Automatic Laboratory Report &amp; Data Export
            </h2>
            <p className="text-[11px] text-slate-500">
              Generates a complete PDF engineering report with embedded live waveform/spectrum
              figures, configuration parameters, comparison metrics, and automated observations.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportComparisonCsv(experiment, config)}
              className="inline-flex items-center gap-1.5 rounded border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 text-emerald-700" />
              Export Measurements CSV
            </button>
            <button
              type="button"
              onClick={() => generateComparisonPdfReport(experiment, config)}
              className="inline-flex items-center gap-1.5 rounded border border-blue-600 bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
            >
              <Download className="h-3.5 w-3.5" />
              Download PDF Lab Report
            </button>
          </div>
        </div>

        {/* Report Configuration Summary Cards */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3 text-xs">
          <div className="rounded border border-slate-200 bg-slate-50/70 p-3 space-y-1">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900">
              <FileText className="h-3.5 w-3.5 text-blue-600" />
              Message &amp; Carrier
            </div>
            <div className="font-mono text-[11px] text-slate-700 break-all">
              {sharedMessage.equationText}
            </div>
            <div className="text-[11px] text-slate-600 font-mono tabular-nums">
              W = {sharedMessage.bandwidthHz.toFixed(0)} Hz · fc = {carrier.carrierFrequencyHz} Hz · Ac ={' '}
              {carrier.carrierAmplitude.toFixed(1)} V
            </div>
          </div>

          <div className="rounded border border-slate-200 bg-slate-50/70 p-3 space-y-1">
            <div className="font-semibold text-slate-900">Channel &amp; Receivers</div>
            <div className="font-mono text-[11px] text-slate-700 tabular-nums">
              {channel.noiseEnabled
                ? `AWGN SNR = ${channel.snrDb} dB (Seed ${channel.noiseSeed})`
                : 'Noise-Free Ideal Channel'}
            </div>
            <div className="font-mono text-[11px] text-slate-600 tabular-nums">
              Gain g = {channel.channelGain.toFixed(2)} V/V · {results.length} Active Techniques
            </div>
          </div>

          <div className="rounded border border-slate-200 bg-slate-50/70 p-3 space-y-1">
            <div className="font-semibold text-slate-900">Report Package Contents</div>
            <ul className="text-[11px] text-slate-600 space-y-0.5">
              <li>• Objectives, TX/RX settings &amp; equations</li>
              <li>• Live Time &amp; RF Spectrum figures</li>
              <li>• BW Efficiency, TX Power, SNR &amp; RX Complexity</li>
              <li>• Automated Observations &amp; Conclusions</li>
            </ul>
          </div>
        </div>
      </div>

      {/* Live Report Observations & Conclusions Preview */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
            Automated Technical Observations
          </h3>
          <ul className="space-y-2 text-xs leading-relaxed text-slate-700">
            {observations.map((obs, idx) => (
              <li key={idx} className="rounded border border-slate-200/80 bg-slate-50/60 p-2.5">
                {obs}
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
          <h3 className="text-sm font-semibold text-slate-900 border-b border-slate-100 pb-2">
            Engineering Conclusions &amp; Summary
          </h3>
          <ul className="space-y-2 text-xs leading-relaxed text-slate-700">
            {conclusions.map((c, idx) => (
              <li key={idx} className="rounded border border-blue-200/70 bg-blue-50/40 p-2.5">
                {c}
              </li>
            ))}
          </ul>

          {fmEmphasisAnalysis && (
            <div className="rounded border border-emerald-200 bg-emerald-50/60 p-3 text-xs text-slate-700">
              <strong className="text-slate-900">FM Pre/De-Emphasis Record:</strong> Baseline SNR{' '}
              <span className="font-mono">{fmEmphasisAnalysis.snrWithoutEmphasisDb.toFixed(1)} dB</span>{' '}
              vs. Matched Pre+De SNR{' '}
              <span className="font-mono">{fmEmphasisAnalysis.snrWithBothDb.toFixed(1)} dB</span> (Net
              gain:{' '}
              <span className="font-mono font-semibold text-emerald-800">
                {fmEmphasisAnalysis.snrImprovementDb >= 0 ? '+' : ''}
                {fmEmphasisAnalysis.snrImprovementDb.toFixed(2)} dB
              </span>
              ) at <span className="font-mono">f_pe = {fmEmphasisAnalysis.cutoffHz.toFixed(0)} Hz</span>.
            </div>
          )}

          <div className="rounded border border-slate-200 bg-slate-50 p-3 font-mono text-[11px] text-slate-600">
            Window: T = {messageConfig.durationSec.toFixed(2)} s · Baseband fs ={' '}
            {(sharedMessage.fs / 1000).toFixed(0)} kHz · Schemes:{' '}
            {results.map((r) => r.shortName).join(' | ')}
          </div>
        </div>
      </div>
    </div>
  );
}
