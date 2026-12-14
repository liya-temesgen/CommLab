import { useId } from 'react';

interface ControlSliderProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit: string;
  decimals?: number;
  disabled?: boolean;
  helperText?: string;
  onChange: (value: number) => void;
}

export function ControlSlider({
  label,
  value,
  min,
  max,
  step,
  unit,
  decimals = 2,
  disabled = false,
  helperText,
  onChange,
}: ControlSliderProps) {
  const inputId = useId();
  const formatted = Number.isInteger(step) && decimals === 0 ? value.toFixed(0) : value.toFixed(decimals);

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label
          htmlFor={inputId}
          className="text-xs font-medium text-slate-700 dark:text-slate-300 truncate"
        >
          {label}
        </label>
        <div className="flex items-center gap-1 shrink-0">
          <input
            type="number"
            aria-label={`${label} numeric value`}
            value={Number(formatted)}
            min={min}
            max={max}
            step={step}
            disabled={disabled}
            onChange={(e) => {
              const parsed = parseFloat(e.target.value);
              if (!Number.isNaN(parsed)) {
                onChange(Math.min(max, Math.max(min, parsed)));
              }
            }}
            className="w-20 rounded border border-slate-200/90 bg-slate-50 px-1.5 py-0.5 text-right font-mono text-xs font-medium text-slate-900 tabular-nums transition-all focus:border-sky-500 focus:bg-white focus:shadow-[0_0_12px_rgba(14,165,233,0.35)] focus:outline-none disabled:opacity-50 dark:border-slate-600/60 dark:bg-[#0B101B]/80 dark:text-slate-100 dark:focus:border-sky-400 dark:focus:bg-[#131C2E] dark:focus:shadow-[0_0_12px_rgba(56,189,248,0.38)]"
          />
          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 w-7 text-left tabular-nums">{unit}</span>
        </div>
      </div>

      <input
        id={inputId}
        type="range"
        min={min}
        max={max}
        step={step}
        value={Math.min(max, Math.max(min, value))}
        disabled={disabled}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        className="lab-slider w-full cursor-pointer disabled:cursor-not-allowed disabled:opacity-50"
      />

      <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 dark:text-slate-500 tabular-nums">
        <span>
          {min} {unit}
        </span>
        {helperText && <span className="font-sans text-slate-500 dark:text-slate-400 truncate px-2">{helperText}</span>}
        <span>
          {max} {unit}
        </span>
      </div>
    </div>
  );
}
