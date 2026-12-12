import { ControlSlider } from './ControlSlider';
import type { ChannelMode } from '../dsp/channel';

export interface ChannelControlsCardProps {
  channelMode: ChannelMode;
  onChannelModeChange: (mode: ChannelMode) => void;
  channelGain: number;
  onChannelGainChange: (gain: number) => void;
  noiseEnabled: boolean;
  onNoiseEnabledChange: (enabled: boolean) => void;
  channelSnrDb: number;
  onChannelSnrDbChange: (snrDb: number) => void;
  bandwidthLimitEnabled: boolean;
  onBandwidthLimitEnabledChange: (enabled: boolean) => void;
  channelBandwidthHz: number;
  onChannelBandwidthHzChange: (bwHz: number) => void;
  bwMinHz?: number;
  bwMaxHz?: number;
  bwStepHz?: number;
  phaseDistortionDeg: number;
  onPhaseDistortionDegChange: (deg: number) => void;
  showFreqOffset?: boolean;
  freqOffsetHz?: number;
  onFreqOffsetHzChange?: (hz: number) => void;
  freqOffsetMaxHz?: number;
  freqSelectiveEnabled: boolean;
  onFreqSelectiveEnabledChange: (enabled: boolean) => void;
  freqSelectiveTiltDb: number;
  onFreqSelectiveTiltDbChange: (db: number) => void;
  freqSelectiveNotchDepthDb?: number;
  onFreqSelectiveNotchDepthDbChange?: (db: number) => void;
}

export function ChannelControlsCard({
  channelMode,
  onChannelModeChange,
  channelGain,
  onChannelGainChange,
  noiseEnabled,
  onNoiseEnabledChange,
  channelSnrDb,
  onChannelSnrDbChange,
  bandwidthLimitEnabled,
  onBandwidthLimitEnabledChange,
  channelBandwidthHz,
  onChannelBandwidthHzChange,
  bwMinHz = 5,
  bwMaxHz = 4000,
  bwStepHz = 5,
  phaseDistortionDeg,
  onPhaseDistortionDegChange,
  showFreqOffset = false,
  freqOffsetHz = 0,
  onFreqOffsetHzChange,
  freqOffsetMaxHz = 100,
  freqSelectiveEnabled,
  onFreqSelectiveEnabledChange,
  freqSelectiveTiltDb,
  onFreqSelectiveTiltDbChange,
  freqSelectiveNotchDepthDb = 0,
  onFreqSelectiveNotchDepthDbChange,
}: ChannelControlsCardProps) {
  const isIdeal = channelMode === 'ideal';

  return (
    <div className="space-y-3 rounded-lg border border-slate-200 bg-slate-50/70 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
          Channel Model
        </span>
        <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5">
          <button
            type="button"
            onClick={() => onChannelModeChange('ideal')}
            className={`whitespace-nowrap rounded px-2.5 py-1 text-[11px] font-medium transition ${
              isIdeal
                ? 'bg-slate-900 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Ideal Channel
          </button>
          <button
            type="button"
            onClick={() => onChannelModeChange('impaired')}
            className={`whitespace-nowrap rounded px-2.5 py-1 text-[11px] font-medium transition ${
              !isIdeal
                ? 'bg-blue-600 text-white'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Impaired Channel
          </button>
        </div>
      </div>

      {isIdeal ? (
        <p className="text-xs leading-relaxed text-slate-600">
          Ideal lossless channel active: unity gain (<span className="font-mono">g = 1.0</span>), zero AWGN, flat phase response, and unlimited passband bandwidth.
        </p>
      ) : (
        <div className="space-y-3">
          <ControlSlider
            label="Channel Gain / Attenuation (g)"
            value={channelGain}
            min={0.1}
            max={2.0}
            step={0.05}
            unit="V/V"
            decimals={2}
            helperText={channelGain < 1 ? 'Attenuation' : channelGain > 1 ? 'Amplification' : 'Unity'}
            onChange={onChannelGainChange}
          />

          <div className="space-y-2 border-t border-slate-200 pt-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700">
              <span>Add AWGN Noise n(t)</span>
              <input
                type="checkbox"
                checked={noiseEnabled}
                onChange={(e) => onNoiseEnabledChange(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
            </label>
            {noiseEnabled && (
              <ControlSlider
                label="Channel SNR"
                value={channelSnrDb}
                min={-5}
                max={45}
                step={0.5}
                unit="dB"
                decimals={1}
                onChange={onChannelSnrDbChange}
              />
            )}
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700">
              <span>Bandwidth Limitation B_ch</span>
              <input
                type="checkbox"
                checked={bandwidthLimitEnabled}
                onChange={(e) => onBandwidthLimitEnabledChange(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
            </label>
            {bandwidthLimitEnabled && (
              <ControlSlider
                label="Channel Bandwidth (B_ch)"
                value={Math.min(bwMaxHz, Math.max(bwMinHz, channelBandwidthHz))}
                min={bwMinHz}
                max={bwMaxHz}
                step={bwStepHz}
                unit="Hz"
                decimals={bwStepHz < 1 ? 1 : 0}
                onChange={onChannelBandwidthHzChange}
              />
            )}
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-2.5">
            <ControlSlider
              label="Phase Distortion (Δθ_ch)"
              value={phaseDistortionDeg}
              min={-180}
              max={180}
              step={1}
              unit="deg"
              decimals={0}
              onChange={onPhaseDistortionDegChange}
            />

            {showFreqOffset && onFreqOffsetHzChange && (
              <ControlSlider
                label="Carrier Frequency Drift (Δf_ch)"
                value={freqOffsetHz}
                min={-freqOffsetMaxHz}
                max={freqOffsetMaxHz}
                step={1}
                unit="Hz"
                decimals={0}
                onChange={onFreqOffsetHzChange}
              />
            )}
          </div>

          <div className="space-y-2 border-t border-slate-200 pt-2.5">
            <label className="flex cursor-pointer items-center justify-between gap-2 text-xs font-medium text-slate-700">
              <span>Frequency-Selective Fading / Tilt</span>
              <input
                type="checkbox"
                checked={freqSelectiveEnabled}
                onChange={(e) => onFreqSelectiveEnabledChange(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300 text-blue-600 focus:ring-blue-500"
              />
            </label>
            {freqSelectiveEnabled && (
              <>
                <ControlSlider
                  label="Passband Spectral Tilt"
                  value={freqSelectiveTiltDb}
                  min={-12}
                  max={12}
                  step={0.5}
                  unit="dB"
                  decimals={1}
                  onChange={onFreqSelectiveTiltDbChange}
                />
                {onFreqSelectiveNotchDepthDbChange && (
                  <ControlSlider
                    label="Multipath Notch Depth"
                    value={freqSelectiveNotchDepthDb}
                    min={0}
                    max={24}
                    step={0.5}
                    unit="dB"
                    decimals={1}
                    onChange={onFreqSelectiveNotchDepthDbChange}
                  />
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
