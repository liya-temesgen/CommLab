import type { Data } from 'plotly.js';
import { ControlSlider } from '../ControlSlider';
import { PlotlyChart } from '../PlotlyChart';
import type {
  ComparisonChannelConfig,
  ComparisonExperimentResult,
  ComparisonSchemeParams,
  ModulationSchemeId,
  SharedMessageConfig,
} from '../../dsp/modulationComparison';

interface FmEmphasisPanelProps {
  experiment: ComparisonExperimentResult;
  messageConfig: SharedMessageConfig;
  setMessageConfig: React.Dispatch<React.SetStateAction<SharedMessageConfig>>;
  selectedSchemes: ModulationSchemeId[];
  setSelectedSchemes: React.Dispatch<React.SetStateAction<ModulationSchemeId[]>>;
  schemeParams: ComparisonSchemeParams;
  setSchemeParams: React.Dispatch<React.SetStateAction<ComparisonSchemeParams>>;
  channel: ComparisonChannelConfig;
  setChannel: React.Dispatch<React.SetStateAction<ComparisonChannelConfig>>;
}

export function FmEmphasisPanel({
  experiment,
  messageConfig,
  setMessageConfig,
  selectedSchemes,
  setSelectedSchemes,
  schemeParams,
  setSchemeParams,
  channel,
  setChannel,
}: FmEmphasisPanelProps) {
  const fmEnabled = selectedSchemes.includes('fm');
  const analysis = experiment.fmEmphasisAnalysis;

  const preOn = schemeParams.fm.preEmphasisEnabled === true;
  const deOn = schemeParams.fm.deEmphasisEnabled === true;
  const cutoffHz =
    schemeParams.fm.emphasisCutoffHz ?? Math.max(18, Math.round(messageConfig.frequencyHz * 0.85));

  const applyDemoPreset = () => {
    setSelectedSchemes((prev) => (prev.includes('fm') ? prev : [...prev, 'fm']));
    setMessageConfig((prev) => ({
      ...prev,
      type: 'composite',
      amplitude: 1.0,
      frequencyHz: 25,
      comp2Amplitude: 0.45,
      comp2FrequencyHz: 75,
    }));
    setSchemeParams((prev) => ({
      ...prev,
      fm: {
        ...prev.fm,
        kf: 140,
        detector: 'pll',
        preEmphasisEnabled: true,
        deEmphasisEnabled: true,
        emphasisCutoffHz: 22,
      },
    }));
    setChannel((prev) => ({ ...prev, noiseEnabled: true, snrDb: 12 }));
  };

  if (!fmEnabled || !analysis) {
    return (
      <div className="rounded-lg border border-slate-200 bg-white p-6 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">
          FM Pre-Emphasis &amp; De-Emphasis Workspace
        </h2>
        <p className="text-xs text-slate-600">
          Frequency Modulation must be active in the Modulation selector to inspect pre-emphasis
          and de-emphasis filtering.
        </p>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setSelectedSchemes((prev) => (prev.includes('fm') ? prev : [...prev, 'fm']))}
            className="rounded border border-emerald-600 bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            Enable FM
          </button>
          <button
            type="button"
            onClick={applyDemoPreset}
            className="rounded border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100"
          >
            Load Pre/De-Emphasis Demo Preset
          </button>
        </div>
      </div>
    );
  }

  const timeWaveformData: Data[] = [
    {
      x: analysis.tMs,
      y: analysis.originalMsg,
      type: 'scatter',
      mode: 'lines',
      name: 'Original m(t)',
      line: { color: '#0f172a', width: 1.6, dash: 'dash' },
    },
    {
      x: analysis.tMs,
      y: analysis.preEmphasizedMsg,
      type: 'scatter',
      mode: 'lines',
      name: preOn ? 'TX Pre-Emphasized m_pre(t)' : 'TX Unemphasized m(t)',
      line: { color: '#7c3aed', width: 1.4 },
    },
    {
      x: analysis.tMs,
      y: analysis.demodBeforeDeEmphasis,
      type: 'scatter',
      mode: 'lines',
      name: 'Noisy RX Demod (Pre-De)',
      line: { color: '#94a3b8', width: 1.2 },
    },
    {
      x: analysis.tMs,
      y: analysis.recoveredWithConfig,
      type: 'scatter',
      mode: 'lines',
      name: deOn ? 'Recovered (With De-Emphasis)' : 'Recovered (No De-Emphasis)',
      line: { color: '#059669', width: 1.9 },
    },
  ];

  const freqRespData: Data[] = [
    {
      x: analysis.respFreqsHz,
      y: analysis.preMagDb,
      type: 'scatter',
      mode: 'lines',
      name: '|H_pre(f)| (dB)',
      line: { color: '#7c3aed', width: 1.8 },
    },
    {
      x: analysis.respFreqsHz,
      y: analysis.deMagDb,
      type: 'scatter',
      mode: 'lines',
      name: '|H_de(f)| (dB)',
      line: { color: '#2563eb', width: 1.8 },
    },
    {
      x: analysis.respFreqsHz,
      y: analysis.combinedMagDb,
      type: 'scatter',
      mode: 'lines',
      name: 'Net |H_pre · H_de| (dB)',
      line: { color: '#059669', width: 2.0, dash: 'dash' },
    },
  ];

  const maxNoiseSpecHz = Math.max(220, Math.round(experiment.sharedMessage.bandwidthHz * 4));
  const sliceSpec = (spec: typeof analysis.spectrumRecoveredActive) => {
    const x: number[] = [];
    const y: number[] = [];
    for (let i = 0; i < spec.freqsSingle.length; i++) {
      if (spec.freqsSingle[i] > maxNoiseSpecHz) break;
      x.push(spec.freqsSingle[i]);
      y.push(spec.dbSingle[i]);
    }
    return { x, y };
  };

  const baseSpec = sliceSpec(analysis.spectrumRecoveredBaseline);
  const demodSpec = sliceSpec(analysis.spectrumDemodBeforeDe);
  const activeSpec = sliceSpec(analysis.spectrumRecoveredActive);

  const noiseSpecData: Data[] = [
    {
      x: baseSpec.x,
      y: baseSpec.y,
      type: 'scatter',
      mode: 'lines',
      name: 'Baseline FM Recovered (No Emphasis)',
      line: { color: '#64748b', width: 1.4, dash: 'dot' },
    },
    {
      x: demodSpec.x,
      y: demodSpec.y,
      type: 'scatter',
      mode: 'lines',
      name: 'Demod Before De-Emphasis',
      line: { color: '#d97706', width: 1.4 },
    },
    {
      x: activeSpec.x,
      y: activeSpec.y,
      type: 'scatter',
      mode: 'lines',
      name: 'Active Recovered Output',
      line: { color: '#059669', width: 1.9 },
    },
  ];

  return (
    <div className="space-y-4">
      {/* Configuration Header */}
      <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              FM Pre-Emphasis (TX) &amp; De-Emphasis (RX) High-Frequency Noise Reduction
            </h2>
            <p className="text-[11px] text-slate-500">
              First-order pre-emphasis <span className="font-mono">H_pre(f) = 1 + j(f/f_pe)</span>{' '}
              matched with RMS-constant TX deviation normalization and RX de-emphasis{' '}
              <span className="font-mono">H_de(f) = 1 / (1 + j(f/f_pe))</span>.
            </p>
          </div>
          <button
            type="button"
            onClick={applyDemoPreset}
            className="rounded border border-emerald-600 bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
          >
            Load Multi-Tone Noise Suppression Demo
          </button>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 items-start">
          <div className="space-y-2 rounded border border-slate-200 bg-slate-50/70 p-3">
            <label className="flex items-center justify-between text-xs font-medium text-slate-800 cursor-pointer">
              <span>TX Pre-Emphasis Filter</span>
              <input
                type="checkbox"
                checked={preOn}
                onChange={(e) =>
                  setSchemeParams((prev) => ({
                    ...prev,
                    fm: { ...prev.fm, preEmphasisEnabled: e.target.checked },
                  }))
                }
                className="h-4 w-4 rounded border-slate-300 text-purple-600"
              />
            </label>
            <label className="flex items-center justify-between text-xs font-medium text-slate-800 cursor-pointer">
              <span>RX De-Emphasis Filter</span>
              <input
                type="checkbox"
                checked={deOn}
                onChange={(e) =>
                  setSchemeParams((prev) => ({
                    ...prev,
                    fm: { ...prev.fm, deEmphasisEnabled: e.target.checked },
                  }))
                }
                className="h-4 w-4 rounded border-slate-300 text-emerald-600"
              />
            </label>
            <div className="flex gap-1.5 pt-1">
              <button
                type="button"
                onClick={() =>
                  setSchemeParams((prev) => ({
                    ...prev,
                    fm: { ...prev.fm, preEmphasisEnabled: true, deEmphasisEnabled: true },
                  }))
                }
                className="flex-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                Enable Both
              </button>
              <button
                type="button"
                onClick={() =>
                  setSchemeParams((prev) => ({
                    ...prev,
                    fm: { ...prev.fm, preEmphasisEnabled: false, deEmphasisEnabled: false },
                  }))
                }
                className="flex-1 rounded border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-100"
              >
                Bypass Both
              </button>
            </div>
          </div>

          <div className="rounded border border-slate-200 bg-slate-50/70 p-3 space-y-2">
            <ControlSlider
              label="Break Frequency f_pe"
              value={cutoffHz}
              min={10}
              max={120}
              step={2}
              unit="Hz"
              decimals={0}
              onChange={(v) =>
                setSchemeParams((prev) => ({
                  ...prev,
                  fm: { ...prev.fm, emphasisCutoffHz: v },
                }))
              }
            />
            <div className="flex items-center justify-between font-mono text-[11px] text-slate-600">
              <span>Time Constant τ = 1/(2πf_pe)</span>
              <strong className="text-slate-900">{analysis.tauMs.toFixed(2)} ms</strong>
            </div>
          </div>

          {/* A/B SNR Improvement Metrics */}
          <div className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
            <div className="rounded border border-slate-200 bg-slate-50 p-2.5">
              <div className="text-[10px] text-slate-500">Baseline (No Emp)</div>
              <div className="font-bold text-slate-900">
                {analysis.snrWithoutEmphasisDb.toFixed(1)} dB
              </div>
              <div className="text-[10px] text-slate-500">
                RMSE {analysis.rmseBaselineV.toFixed(4)} V
              </div>
            </div>
            <div className="rounded border border-emerald-200 bg-emerald-50/70 p-2.5">
              <div className="text-[10px] text-emerald-800">Active Output SNR</div>
              <div className="font-bold text-emerald-700">
                {analysis.snrActiveDb.toFixed(1)} dB
              </div>
              <div className="text-[10px] text-emerald-800">
                RMSE {analysis.rmseActiveV.toFixed(4)} V
              </div>
            </div>
            <div className="col-span-2 rounded border border-slate-200 bg-white px-3 py-2 flex items-center justify-between">
              <span className="font-sans text-[11px] font-medium text-slate-600">
                Both On vs. No Emphasis SNR Gain:
              </span>
              <span
                className={`font-bold ${
                  analysis.snrImprovementDb >= 0 ? 'text-emerald-700' : 'text-rose-700'
                }`}
              >
                {analysis.snrImprovementDb >= 0 ? '+' : ''}
                {analysis.snrImprovementDb.toFixed(2)} dB (Both:{' '}
                {analysis.snrWithBothDb.toFixed(1)} dB)
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Waveforms Plot */}
      <div className="rounded-lg border border-slate-200 bg-white p-4">
        <PlotlyChart
          data={timeWaveformData}
          layout={{
            title: {
              text: 'Time-Domain Comparison: Original m(t), Pre-Emphasized TX, Noisy Demod & De-Emphasized Output',
              font: { size: 12 },
            },
            xaxis: { title: { text: 'Time (ms)' } },
            yaxis: { title: { text: 'Amplitude (V)' } },
            margin: { l: 50, r: 16, t: 38, b: 40 },
          }}
          height={290}
        />
      </div>

      {/* Frequency Response + Noise Spectrum */}
      <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <PlotlyChart
            data={freqRespData}
            layout={{
              title: {
                text: `Pre-Emphasis & De-Emphasis Frequency Responses (f_pe = ${analysis.cutoffHz.toFixed(0)} Hz)`,
                font: { size: 12 },
              },
              xaxis: { title: { text: 'Baseband Frequency (Hz)' } },
              yaxis: { title: { text: 'Magnitude Response (dB)' } },
              margin: { l: 50, r: 16, t: 38, b: 40 },
            }}
            height={275}
          />
        </div>

        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <PlotlyChart
            data={noiseSpecData}
            layout={{
              title: {
                text: `Recovered Baseband & Noise Spectrum (0–${maxNoiseSpecHz} Hz)`,
                font: { size: 12 },
              },
              xaxis: { title: { text: 'Frequency (Hz)' } },
              yaxis: { title: { text: 'Magnitude (dBV)' } },
              margin: { l: 50, r: 16, t: 38, b: 40 },
            }}
            height={275}
          />
        </div>
      </div>

      {/* Physical Insight Banner */}
      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-xs leading-relaxed text-slate-700">
        <strong className="text-slate-900">Why FM Pre/De-Emphasis Improves High-Frequency SNR:</strong>{' '}
        Because an FM frequency discriminator differentiates instantaneous phase, flat RF channel
        white noise becomes a parabolic (<span className="font-mono">S_n(f) ∝ f²</span>)
        baseband noise power spectral density that corrupts high-frequency message components.
        Boosting high frequencies at the transmitter (<span className="font-mono">1 + jf/f_pe</span>)
        and rolling them back down at the receiver (<span className="font-mono">1/(1 + jf/f_pe)</span>)
        keeps net signal response flat (<span className="font-mono">0 dB</span>) while attenuating
        the demodulated parabolic noise tail above <span className="font-mono">f_pe</span>. Notice
        that enabling only Pre-Emphasis or only De-Emphasis distorts the message amplitude balance
        unless both matched filters are active.
      </div>
    </div>
  );
}
