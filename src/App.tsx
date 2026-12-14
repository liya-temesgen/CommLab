import { ExperimentComparisonLab } from './labs/ExperimentComparisonLab';

export default function App() {
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="border-b border-slate-200 bg-white px-6 py-4">
        <div className="mx-auto max-w-[1440px]">
          <h1 className="text-lg font-bold">
            Communication Systems — Compare Lab
          </h1>
          <p className="text-xs text-slate-500">
            AM · DSB-SC · SSB-SC · FM · PM
          </p>
        </div>
      </header>

      <main className="mx-auto w-full max-w-[1440px] px-6 py-6">
        <ExperimentComparisonLab />
      </main>
    </div>
  );
}