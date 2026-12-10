import { useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CheckCircle2,
  Film,
  Play,
  Radio,
  Sliders,
  Volume2,
  Waves,
  XCircle,
} from 'lucide-react';
import { runMathVerificationSuite } from '../dsp/verification';
import type { VerificationResult } from '../dsp/types';

export type ActiveRoute =
  | 'dashboard'
  | 'signals'
  | 'am'
  | 'dsb'
  | 'ssb'
  | 'audio'
  | 'video'
  | 'theory';

interface DashboardViewProps {
  onNavigate: (route: ActiveRoute) => void;
}

const ROADMAP_STAGES = [
  {
    stage: 'Lab 1',
    title: 'Continuous-Time Signals, Links & Transforms',
    status: 'Active & Verified',
    implemented: true,
    route: 'signals' as ActiveRoute,
    summary:
      'All 11 CT waveforms (sine, cosine, exponential, step, impulse, rect, ramp, square, triangle, sawtooth, composite), audio/video inputs, TX → AWGN Channel → RX links, CTFT X(f), Hilbert H{x(t)}, and 18 verification tests.',
  },
  {
    stage: 'Lab 2',
    title: 'AM Modulation & Demodulation',
    status: 'Active & Verified',
    implemented: true,
    route: 'am' as ActiveRoute,
    summary:
      'Conventional DSB-FC AM across classic & 11 CT waveforms plus audio/video uploads, diode-RC envelope vs. coherent detectors, AWGN channel, CTFT/Hilbert transforms, sideband power & 12 automated tests.',
  },
  {
    stage: 'Lab 3',
    title: 'DSB-SC Modulation & Demodulation',
    status: 'Active & Verified',
    implemented: true,
    route: 'dsb' as ActiveRoute,
    summary:
      'Suppressed-carrier product modulation (B = 2W) across classic & 11 CT waveforms plus audio/video uploads, AWGN channel, LO/Costas/squaring recovery, CTFT/Hilbert transforms, and 22 automated tests.',
  },
  {
    stage: 'Lab 4',
    title: 'SSB-SC Modulation & Demodulation',
    status: 'Active & Verified',
    implemented: true,
    route: 'ssb' as ActiveRoute,
    summary:
      'USB/LSB generation via bandpass & Hilbert phase-shift across classic & 11 CT waveforms plus audio/video uploads, 50% bandwidth savings (B = W), AWGN channel, transforms, and 23 automated tests.',
  },
  {
    stage: 'Lab 5',
    title: 'Audio Input, Modulation & AWGN Channel',
    status: 'Active & Verified',
    implemented: true,
    route: 'audio' as ActiveRoute,
    summary:
      'Uploaded stereo audio (Mono/Left/Right), all 11 CT audio waveforms, or video scanline/ROI waveforms modulated over AM / DSB-SC / SSB / FM with AWGN channel, CTFT/Hilbert transforms, playback, and 10 tests.',
  },
  {
    stage: 'Lab 6',
    title: 'Video Frame Extraction & Reconstruction',
    status: 'Active & Verified',
    implemented: true,
    route: 'video' as ActiveRoute,
    summary:
      'MP4/WebM frame extraction, 11 CT pattern frames, or audio raster frames modulated via AM / DSB-SC / SSB / FM scanline carriers, AWGN channel, PSNR/MSE error maps, transforms, A/V playback, and 10 tests.',
  },
];

export function DashboardView({ onNavigate }: DashboardViewProps) {
  const [runCount, setRunCount] = useState(1);

  const verificationResults = useMemo<VerificationResult[]>(() => {
    void runCount;
    return runMathVerificationSuite();
  }, [runCount]);

  const passedCount = verificationResults.filter((r) => r.passed).length;

  return (
    <div className="space-y-8">
      {/* Hero / Workspace Summary */}
      <section className="grid grid-cols-1 gap-6 lg:grid-cols-12 items-stretch">
        <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-6 lg:col-span-8">
          <div className="space-y-3">
            <div className="text-xs font-medium text-slate-500">
              Analog Communication Systems Simulator · Browser DSP Engine
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl text-balance">
              CommLab Studio: Interactive Waveform, Spectrum &amp; Media Transmission Lab
            </h1>
            <p className="max-w-2xl text-sm leading-relaxed text-slate-600">
              Every laboratory unifies all 11 continuous-time waveforms, real uploaded audio and
              video inputs, full Transmitter → AWGN Channel → Receiver chains, Continuous-Time
              Fourier &amp; Hilbert transforms, and quantitative performance &amp; verification suites.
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
              className="flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Radio className="h-4 w-4 text-blue-600" />
              AM Modulation
            </button>
            <button
              type="button"
              onClick={() => onNavigate('dsb')}
              className="flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Waves className="h-4 w-4 text-indigo-600" />
              DSB-SC Lab
            </button>
            <button
              type="button"
              onClick={() => onNavigate('ssb')}
              className="flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Waves className="h-4 w-4 text-teal-600" />
              SSB-SC Lab
            </button>
            <button
              type="button"
              onClick={() => onNavigate('audio')}
              className="flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Volume2 className="h-4 w-4 text-emerald-600" />
              Audio Transmission
            </button>
            <button
              type="button"
              onClick={() => onNavigate('video')}
              className="flex items-center gap-2 rounded-md border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Film className="h-4 w-4 text-cyan-600" />
              Video Transmission
            </button>
          </div>
        </div>

        {/* Quantitative Status Summary */}
        <div className="flex flex-col justify-between rounded-lg border border-slate-200 bg-white p-6 lg:col-span-4">
          <div className="space-y-1">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Active Laboratories
            </div>
            <div className="font-mono text-2xl font-bold text-slate-900 tabular-nums">
              6 Complete Modules
            </div>
            <p className="text-xs text-slate-600">
              All 6 labs integrate 11 CT waveforms, Audio &amp; Video uploads, TX/Channel/RX links,
              Fourier &amp; Hilbert transforms, and live verification suites.
            </p>
          </div>

          <div className="mt-5 grid grid-cols-2 gap-3 border-t border-slate-100 pt-4">
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                Core Math Suite
              </div>
              <div className="mt-1 font-mono text-lg font-semibold text-emerald-700 tabular-nums">
                {passedCount}/{verificationResults.length} Passed
              </div>
            </div>
            <div>
              <div className="text-[11px] uppercase tracking-wider text-slate-500">
                Audio / Video APIs
              </div>
              <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                Web Audio / Canvas
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Active Laboratories & Development Roadmap */}
      <section className="space-y-4">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            Simulator Curriculum &amp; Laboratory Directory
          </h2>
          <p className="text-xs text-slate-500">
            Every laboratory below is active, verified, and equipped with continuous-time waveforms,
            media inputs, AWGN channel stages, transforms, and automated tests.
          </p>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {ROADMAP_STAGES.map((item) => (
            <div
              key={item.stage}
              className={`flex flex-col justify-between rounded-lg border p-5 ${
                item.implemented
                  ? 'border-slate-200 bg-white'
                  : 'border-slate-200/80 bg-slate-50/70'
              }`}
            >
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-mono font-semibold text-slate-500">{item.stage}</span>
                  <span
                    className={`font-medium ${
                      item.implemented ? 'text-emerald-700' : 'text-slate-500'
                    }`}
                  >
                    {item.implemented ? `● ${item.status}` : `○ ${item.status}`}
                  </span>
                </div>
                <h3 className="text-sm font-semibold text-slate-900">{item.title}</h3>
                <p className="text-xs leading-relaxed text-slate-600">{item.summary}</p>
              </div>

              <div className="mt-4 pt-3 border-t border-slate-100">
                {item.implemented && item.route ? (
                  <button
                    type="button"
                    onClick={() => onNavigate(item.route!)}
                    className="flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:text-blue-800"
                  >
                    <Sliders className="h-3.5 w-3.5" />
                    Launch Laboratory
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                ) : (
                  <span className="text-xs text-slate-400">
                    Pending implementation in upcoming stage
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Live Mathematical Verification Table */}
      <section className="rounded-lg border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Live Mathematical Verification Bench
            </h2>
            <p className="text-xs text-slate-500">
              Executes the real TypeScript DSP functions in-browser and compares theoretical values
              against measured simulation outputs.
            </p>
          </div>
          <button
            type="button"
            onClick={() => setRunCount((c) => c + 1)}
            className="flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <Play className="h-3.5 w-3.5 text-blue-600" />
            Re-run Math Tests
          </button>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-[11px] uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-5 py-3 font-semibold">Test Case</th>
                <th className="px-4 py-3 font-semibold">Category</th>
                <th className="px-4 py-3 font-semibold">Theoretical Value</th>
                <th className="px-4 py-3 font-semibold">Measured Simulation</th>
                <th className="px-4 py-3 font-semibold">Residual / Error</th>
                <th className="px-5 py-3 font-semibold text-right">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {verificationResults.map((row) => (
                <tr key={row.id} className="hover:bg-slate-50/60">
                  <td className="px-5 py-3 font-medium text-slate-900">{row.name}</td>
                  <td className="px-4 py-3 text-slate-600">{row.category}</td>
                  <td className="px-4 py-3 font-mono text-slate-700 tabular-nums">
                    {row.theoretical}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-900 tabular-nums">
                    {row.measured}
                  </td>
                  <td className="px-4 py-3 font-mono text-slate-600 tabular-nums">
                    {row.errorDesc}
                  </td>
                  <td className="px-5 py-3 text-right">
                    {row.passed ? (
                      <span className="inline-flex items-center gap-1 font-mono font-semibold text-emerald-700">
                        <CheckCircle2 className="h-3.5 w-3.5" />
                        PASS
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-mono font-semibold text-rose-700">
                        <XCircle className="h-3.5 w-3.5" />
                        FAIL
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
