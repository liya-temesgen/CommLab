import {
  Activity,
  ArrowRight,
  Radio,
  Sliders,
  Waves,
} from 'lucide-react';

export type ActiveRoute =
  | 'dashboard'
  | 'signals'
  | 'am'
  | 'dsb'
  | 'ssb'
  | 'pm'
  | 'fm'
  | 'comparison';

interface DashboardViewProps {
  onNavigate: (route: ActiveRoute) => void;
}

const ROADMAP_STAGES = [
  {
    stage: 'Lab 1',
    title: 'Signal & Transform Library',
    status: 'Active & Verified',
    implemented: true,
    route: 'signals' as ActiveRoute,
    summary:
      'Mathematical waveforms (sine, cosine, square, triangle, sawtooth, user-defined math expressions, composites), uploaded audio & video inputs; Fourier Series, Continuous-Time Fourier Transform (CTFT/IFFT), and Hilbert Transform with full-duration audio & video reconstructions.',
  },
  {
    stage: 'Lab 2',
    title: 'AM Modulation & Superheterodyne Receiver',
    status: 'Active & Verified',
    implemented: true,
    route: 'am' as ActiveRoute,
    summary:
      'Conventional DSB-FC AM transmitter with modulation depth control, multi-impairment physical channel (Thermal kTB, AWGN, Impulse, Narrowband interference), and interactive 9-stage Superheterodyne Receiver with stage-by-stage waveform & spectrum inspection.',
  },
  {
    stage: 'Lab 3',
    title: 'DSB-SC Modulation & Demodulation',
    status: 'Active & Verified',
    implemented: true,
    route: 'dsb' as ActiveRoute,
    summary:
      'Product modulation with math, audio, and video inputs, suppressed carrier spectrum (B = 2W), coherent detection, phase/frequency errors, squaring-loop & Costas-loop recovery.',
  },
  {
    stage: 'Lab 4',
    title: 'SSB-SC Modulation & Demodulation',
    status: 'Active & Verified',
    implemented: true,
    route: 'ssb' as ActiveRoute,
    summary:
      'USB/LSB generation via bandpass filtering and Hilbert phase-shift methods with math, audio, and video inputs, 50% bandwidth savings (B = W), and coherent recovery.',
  },
  {
    stage: 'Lab 5',
    title: 'PM Modulation & Demodulation',
    status: 'Active & Verified',
    implemented: true,
    route: 'pm' as ActiveRoute,
    summary:
      'Direct phase modulation (Δφ = kpAm) with math, audio, and video inputs, instantaneous frequency, Bessel sidebands & J0 nulls, Carson bandwidth, amplitude limiter, and PLL recovery.',
  },
  {
    stage: 'Lab 6',
    title: 'FM Modulation & Demodulation',
    status: 'Active & Verified',
    implemented: true,
    route: 'fm' as ActiveRoute,
    summary:
      'Direct VCO & Armstrong indirect FM with math, audio, and video inputs, Bessel tables, deviation ratio D, Slope / Balanced / Quadrature / PLL detectors, and threshold cliff analysis.',
  },
  {
    stage: 'Lab 7',
    title: 'End-to-End Experiment & Performance Comparison',
    status: 'Active & Verified',
    implemented: true,
    route: 'comparison' as ActiveRoute,
    summary:
      'Single continuous workspace comparing Conventional AM, DSB-SC, SSB-SC, FM, and PM side by side from shared message signal through AWGN channel and automatic demodulation to SNR, MSE, RMSE, correlation, bandwidth, and power.',
  },
];

export function DashboardView({ onNavigate }: DashboardViewProps) {
  return (
    <div className="space-y-8">
      {/* Hero / Workspace Summary */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
        <div className="stage-panel-tx flex flex-col justify-between rounded-xl border p-6 lg:col-span-8">
          <div className="space-y-3">
            <div className="inline-flex w-fit items-center rounded-full stage-badge-tx px-3 py-0.5 text-xs font-semibold">
              Interactive Analog Signal &amp; Communication Systems Laboratory
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 sm:text-3xl text-balance">
              End-to-End Communication Systems Simulator
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-slate-600 dark:text-slate-400">
              An Interactive Browser-Based Platform for Continuous-Time Signal Analysis and
              End-to-End Communication System Simulation — featuring Signal &amp; Transform Analysis
              (Fourier Series, CTFT/IFFT, Hilbert Transform), Conventional AM with a 9-Stage
              Superheterodyne Receiver, and DSB-SC, SSB-SC, PM, and FM laboratories.
            </p>
          </div>

          <div className="mt-6 flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={() => onNavigate('signals')}
              className="flex items-center gap-2 rounded-md bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-700 transition-colors whitespace-nowrap shrink-0"
            >
              <Activity className="h-4 w-4" />
              Signals &amp; Transforms
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('am')}
              className="flex items-center gap-2 rounded-md border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B263B] transition-colors whitespace-nowrap shrink-0"
            >
              <Radio className="h-4 w-4 text-blue-600 dark:text-sky-400" />
              AM Modulation
            </button>
            <button
              type="button"
              onClick={() => onNavigate('dsb')}
              className="flex items-center gap-2 rounded-md border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B263B] transition-colors whitespace-nowrap shrink-0"
            >
              <Waves className="h-4 w-4 text-indigo-600 dark:text-indigo-400" />
              DSB-SC Lab
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ssb')}
              className="flex items-center gap-2 rounded-md border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B263B] transition-colors whitespace-nowrap shrink-0"
            >
              <Waves className="h-4 w-4 text-teal-600 dark:text-teal-400" />
              SSB-SC Lab
            </button>
            <button
              type="button"
              onClick={() => onNavigate('pm')}
              className="flex items-center gap-2 rounded-md border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B263B] transition-colors whitespace-nowrap shrink-0"
            >
              <Radio className="h-4 w-4 text-violet-600 dark:text-violet-400" />
              PM Lab
            </button>
            <button
              type="button"
              onClick={() => onNavigate('fm')}
              className="flex items-center gap-2 rounded-md border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B263B] transition-colors whitespace-nowrap shrink-0"
            >
              <Radio className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
              FM Lab
            </button>
            <button
              type="button"
              onClick={() => onNavigate('comparison')}
              className="flex items-center gap-2 rounded-md border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] px-4 py-2 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-[#1B263B] transition-colors whitespace-nowrap shrink-0"
            >
              <Sliders className="h-4 w-4 text-slate-700 dark:text-slate-300" />
              Compare Lab
            </button>
          </div>
        </div>

        {/* Quantitative Status Summary */}
        <div className="stage-panel-receiver flex flex-col justify-between rounded-xl border p-6 lg:col-span-4">
          <div className="space-y-1">
            <div className="inline-flex rounded-full stage-badge-receiver px-2.5 py-0.5 text-[11px] font-semibold uppercase tracking-wider">
              Active Laboratories
            </div>
            <div className="font-mono text-2xl font-bold text-slate-900 dark:text-slate-100 tabular-nums">
              7 Active Modules
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Signals &amp; Transforms, Conventional AM, DSB-SC, SSB-SC, PM, FM, and End-to-End
              Comparison Lab — supporting mathematical waveforms, audio, and video inputs.
            </p>
          </div>

          <div className="mt-5 border-t border-slate-100 dark:border-slate-700/50 pt-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Input Sources
            </div>
            <div className="mt-1 font-mono text-lg font-semibold text-slate-900 dark:text-slate-100 tabular-nums">
              Math / Audio / Video
            </div>
          </div>
        </div>
      </section>

      {/* Active Laboratories */}
      <section className="space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Analog Communication Laboratories
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            All six laboratories are active and verified, supporting built-in mathematical signals,
            real Web Audio clips, and HTML5/Canvas video frame extraction.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {ROADMAP_STAGES.map((item, idx) => {
            const cardStage =
              idx === 0
                ? 'tx'
                : idx <= 3
                  ? 'receiver'
                  : idx <= 5
                    ? 'display'
                    : 'channel';
            return (
            <div
              key={item.stage}
              className={`stage-panel-${cardStage} flex flex-col justify-between rounded-xl border p-5`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className={`stage-badge-${cardStage} rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold`}>
                    {item.stage}
                  </span>
                  <span
                    className={`font-medium ${
                      item.implemented ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    {item.implemented ? `● ${item.status}` : `○ ${item.status}`}
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{item.title}</h3>
                <p className="text-xs leading-relaxed text-slate-600 dark:text-slate-400">{item.summary}</p>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-700/50">
                {item.implemented && item.route ? (
                  <button
                    type="button"
                    onClick={() => onNavigate(item.route!)}
                    className="flex items-center gap-1.5 text-xs font-semibold text-blue-700 dark:text-sky-300 hover:text-blue-800 dark:hover:text-sky-200"
                  >
                    <Sliders className="h-3.5 w-3.5" />
                    Launch Laboratory
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <span className="text-xs text-slate-400 dark:text-slate-400">
                    Pending implementation in upcoming stage
                  </span>
                )}
              </div>
            </div>
            );
          })}
        </div>
      </section>
    </div>
  );
}
