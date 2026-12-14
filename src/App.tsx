import { useEffect, useState } from 'react';
import { Moon, Sun } from 'lucide-react';
import { AMModulationLab } from './labs/AMModulationLab';
import { DashboardView, type ActiveRoute } from './labs/DashboardView';
import { DsbScLab } from './labs/DsbScLab';
import { ExperimentComparisonLab } from './labs/ExperimentComparisonLab';
import { FmLab } from './labs/FmLab';
import { PmLab } from './labs/PmLab';
import { SignalGeneratorLab } from './labs/SignalGeneratorLab';
import { SsbScLab } from './labs/SsbScLab';
import { TheoryAndHelpView } from './labs/TheoryAndHelpView';

const NAV_ITEMS: { id: ActiveRoute; label: string }[] = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'signals', label: 'Signals & Transforms' },
  { id: 'am', label: 'AM Modulation' },
  { id: 'dsb', label: 'DSB-SC' },
  { id: 'ssb', label: 'SSB-SC' },
  { id: 'pm', label: 'PM' },
  { id: 'fm', label: 'FM' },
  { id: 'comparison', label: 'Compare Lab' },
  { id: 'theory', label: 'Theory & Tests' },
];

export default function App() {
  const [route, setRoute] = useState<ActiveRoute>('dashboard');
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', isDark);
  }, [isDark]);

  return (
    <div className="min-h-screen flex flex-col bg-gradient-to-b from-[#F4F7FB] to-[#F8FAFC] text-[#0F172A] dark:from-[#0B101B] dark:to-[#111827] dark:text-[#F1F5F9] transition-colors duration-200">
      {/* Three-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 border-b border-slate-900/8 bg-white/90 backdrop-blur-md shadow-[0_1px_12px_rgba(15,23,42,0.04)] dark:border-slate-400/15 dark:bg-[#0B101B]/90 dark:shadow-[0_1px_16px_rgba(2,6,23,0.45)] transition-colors duration-200">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-4 px-5 py-3">
          {/* Zone 1: Single text wordmark */}
          <button
            type="button"
            onClick={() => setRoute('dashboard')}
            className="text-sm sm:text-base font-bold tracking-tight text-[#0F172A] dark:text-[#F1F5F9] whitespace-nowrap shrink-0 hover:text-sky-600 dark:hover:text-sky-400 transition-colors"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            End-to-End Communication Systems Simulator
          </button>

          {/* Zone 2: Concise single-line nav links */}
          <nav
            aria-label="Primary simulator navigation"
            className="flex items-center gap-3.5 overflow-x-auto text-xs sm:text-sm font-medium"
          >
            {NAV_ITEMS.map((item) => {
              const active = route === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setRoute(item.id)}
                  className={`py-1 whitespace-nowrap shrink-0 border-b-2 transition-all ${
                    active
                      ? 'border-sky-600 text-[#0F172A] font-semibold shadow-[0_6px_12px_-6px_rgba(14,165,233,0.45)] dark:border-sky-400 dark:text-sky-300 dark:shadow-[0_6px_14px_-6px_rgba(56,189,248,0.5)]'
                      : 'border-transparent text-[#475569] hover:text-[#0F172A] hover:border-slate-300 dark:text-[#94A3B8] dark:hover:text-[#F1F5F9] dark:hover:border-slate-600'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Theme Toggle + Primary Action */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setIsDark((prev) => !prev)}
              aria-label={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              title={isDark ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-900/10 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-sky-500/50 hover:text-sky-700 hover:shadow-[0_0_12px_rgba(14,165,233,0.32)] dark:border-slate-400/20 dark:bg-[#131C2E] dark:text-slate-200 dark:hover:border-sky-400/60 dark:hover:text-sky-300 dark:hover:shadow-[0_0_12px_rgba(56,189,248,0.36)] transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isDark ? (
                <>
                  <Sun className="h-3.5 w-3.5 text-amber-400" />
                  <span className="hidden sm:inline">Light</span>
                </>
              ) : (
                <>
                  <Moon className="h-3.5 w-3.5 text-indigo-600" />
                  <span className="hidden sm:inline">Dark</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => setRoute(route === 'theory' ? 'signals' : 'theory')}
              className="hidden lg:inline-flex items-center rounded-md bg-gradient-to-r from-[#0284C7] to-[#4F46E5] px-4 py-1.5 text-xs font-semibold text-white shadow-sm hover:shadow-[0_0_14px_rgba(14,165,233,0.4)] dark:from-sky-500 dark:to-indigo-500 dark:hover:shadow-[0_0_16px_rgba(56,189,248,0.45)] transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              {route === 'theory' ? 'Signals Lab' : 'Theory & Tests'}
            </button>
          </div>
        </div>
      </header>

      {/* Main Simulator Stage */}
      <main className="mx-auto w-full max-w-[1440px] flex-1 px-6 py-6">
        {route === 'dashboard' && <DashboardView onNavigate={setRoute} />}
        {route === 'signals' && <SignalGeneratorLab />}
        {route === 'am' && <AMModulationLab />}
        {route === 'dsb' && <DsbScLab />}
        {route === 'ssb' && <SsbScLab />}
        {route === 'pm' && <PmLab />}
        {route === 'fm' && <FmLab />}
        {route === 'comparison' && <ExperimentComparisonLab />}
        {route === 'theory' && <TheoryAndHelpView />}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-900/8 bg-white/85 dark:border-slate-400/15 dark:bg-[#0B101B]/85 transition-colors duration-200">
        <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-4 px-6 py-3.5 text-xs text-[#475569] dark:text-[#94A3B8]">
          <span>
            End-to-End Communication Systems Simulator · Browser DSP Engine
          </span>
          <span>
            Browser DSP Engine · Signals &amp; Transforms, AM Superheterodyne, DSB-SC, SSB-SC, PM &amp; FM
          </span>
        </div>
      </footer>
    </div>
  );
}
