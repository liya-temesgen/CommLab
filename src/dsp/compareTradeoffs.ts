import { besselJ } from './angleMod';
import type { CompareSuperhetConfig, ReceiverArchitectureMode, SuperhetFrequencyPlan } from './compareSuperhet';
import type {
  ComparisonCarrierConfig,
  ComparisonChannelConfig,
  ComparisonExperimentResult,
  ComparisonSchemeParams,
  DirectBaselineMetric,
  ModulationSchemeId,
  SharedMessageConfig,
  TechniqueComparisonResult,
} from './modulationComparison';

export interface TradeoffMetricItem {
  label: string;
  value: string;
}

export interface TradeoffCellData {
  measured: TradeoffMetricItem[];
  theoryExplanation: string;
}

export interface ModulationTradeoffColumn {
  schemeId: ModulationSchemeId;
  name: string;
  shortName: string;
  color: string;
  category: 'Linear AM' | 'Angle Modulation';
  isActiveInPlots: boolean;
  equation: string;
  bandwidth: TradeoffCellData;
  transmissionPower: TradeoffCellData;
  noisePerformance: TradeoffCellData;
  receiverComplexity: TradeoffCellData;
}

export interface TradeoffInterpretationItem {
  schemeId: ModulationSchemeId;
  shortName: string;
  color: string;
  headline: string;
  summary: string;
}

export interface ModulationTradeoffSummary {
  columns: ModulationTradeoffColumn[];
  interpretations: TradeoffInterpretationItem[];
  experimentContextNote: string;
}

function formatDb(val: number): string {
  return Number.isFinite(val) ? `${val.toFixed(1)} dB` : 'Clean';
}

function formatSignedDb(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return 'N/A (Clean)';
  return `${val >= 0 ? '+' : ''}${val.toFixed(1)} dB`;
}

export function buildModulationTradeoffSummary(input: {
  allFiveExperiment: ComparisonExperimentResult;
  activeSchemes: ModulationSchemeId[];
  messageConfig: SharedMessageConfig;
  carrier: ComparisonCarrierConfig;
  schemeParams: ComparisonSchemeParams;
  channel: ComparisonChannelConfig;
  receiverArchitecture: ReceiverArchitectureMode;
  superhetConfig: CompareSuperhetConfig;
  superhetPlan: SuperhetFrequencyPlan;
  directBaseline?: Partial<Record<ModulationSchemeId, DirectBaselineMetric>>;
}): ModulationTradeoffSummary {
  const {
    allFiveExperiment,
    activeSchemes,
    carrier,
    schemeParams,
    channel,
    receiverArchitecture,
    superhetConfig,
    superhetPlan,
    directBaseline,
  } = input;

  const { sharedMessage, results } = allFiveExperiment;
  const W = sharedMessage.bandwidthHz;
  const fc = carrier.carrierFrequencyHz;
  const Ac = carrier.carrierAmplitude;
  const unmodulatedCarrierPowerW = (Ac * Ac) / 2;

  const order: ModulationSchemeId[] = ['am', 'dsb', 'ssb', 'fm', 'pm'];
  const resultMap = new Map<ModulationSchemeId, TechniqueComparisonResult>();
  for (const r of results) {
    resultMap.set(r.id, r);
  }

  const columns: ModulationTradeoffColumn[] = [];
  const interpretations: TradeoffInterpretationItem[] = [];

  for (const id of order) {
    const res = resultMap.get(id);
    if (!res) continue;

    const isActiveInPlots = activeSchemes.includes(id);
    const thBw = Math.max(1e-6, res.metrics.theoreticalBandwidthHz);
    const measBw = Math.max(0, res.metrics.measuredBandwidthHz);
    const spectralEffTheoryPct = (W / thBw) * 100;
    const spectralEffMeasPct = measBw > 1e-6 ? (W / measBw) * 100 : 0;
    const chSnrLabel =
      channel.noiseEnabled && Number.isFinite(res.metrics.channelSnrDb)
        ? formatDb(res.metrics.channelSnrDb)
        : 'Clean (No AWGN)';

    const baseDirect = directBaseline?.[id];
    const superhetDeltaDb =
      receiverArchitecture === 'superheterodyne' && baseDirect
        ? res.metrics.outputSnrDb - baseDirect.outputSnrDb
        : null;

    if (id === 'am') {
      const mu = schemeParams.am.modulationIndex;
      const useCoherent = schemeParams.am.demodulator === 'coherent';
      const etaPctMatch = res.metrics.powerEfficiencyNote.match(/([\d.]+)%/);
      const etaPct = etaPctMatch ? Number(etaPctMatch[1]) : ((mu * mu) / (2 + mu * mu)) * 100;
      const carrierPct = Math.max(0, 100 - etaPct);
      const tauUsed = res.diagnostics.envelopeTauUsedMs;
      const diagClip = res.diagnostics.diagonalClippingPct ?? 0;

      const bandwidth: TradeoffCellData = {
        measured: [
          { label: 'Measured BW (−32 dB FFT)', value: `${measBw.toFixed(0)} Hz` },
          { label: 'Theoretical BW (2W)', value: `${thBw.toFixed(0)} Hz` },
          {
            label: 'Spectral Efficiency (W/B)',
            value: `${spectralEffTheoryPct.toFixed(1)}% th · ${spectralEffMeasPct.toFixed(1)}% meas`,
          },
          { label: 'Modulation Index', value: `μ = ${mu.toFixed(2)}` },
        ],
        theoryExplanation: `Requires B = 2W = ${(2 * W).toFixed(0)} Hz to carry both upper and lower sidebands around fc = ${fc.toFixed(0)} Hz. Spectral efficiency is 50% relative to baseband because USB and LSB mirror identical information.`,
      };

      const transmissionPower: TradeoffCellData = {
        measured: [
          { label: 'Measured TX Power', value: `${res.metrics.transmittedPowerW.toFixed(3)} W` },
          { label: 'Sideband Power Share (η)', value: `${etaPct.toFixed(1)}%` },
          { label: 'Carrier Power Overhead', value: `${carrierPct.toFixed(1)}% (P_c ≈ ${unmodulatedCarrierPowerW.toFixed(3)} W)` },
        ],
        theoryExplanation: `Transmits an unmodulated carrier term Ac·cos(2πfct) regardless of m(t). For sinusoidal modulation with μ ≤ 1, η = μ²/(2+μ²) caps useful sideband power at ≤33.3%, leaving ≥66.7% in the carrier.${mu > 1 ? ' Note: μ > 1 raises sideband power share at the expense of envelope phase reversals.' : ''}`,
      };

      const noisePerformance: TradeoffCellData = {
        measured: [
          { label: 'Output SNR', value: `${res.metrics.outputSnrDb.toFixed(1)} dB` },
          { label: 'Channel SNR', value: chSnrLabel },
          { label: 'SNR Gain (Out − Ch)', value: formatSignedDb(res.metrics.snrGainDb) },
          ...(superhetDeltaDb !== null
            ? [{ label: 'Superhet vs Direct', value: formatSignedDb(superhetDeltaDb) }]
            : []),
        ],
        theoryExplanation: `${
          mu > 1.02 && !useCoherent
            ? 'Over-modulation (μ > 1) causes envelope zero-crossings and 180° phase reversals, producing severe rectification distortion in the diode envelope detector.'
            : !useCoherent && diagClip > 8
              ? `RC time constant τ = ${tauUsed?.toFixed(1) ?? '—'} ms is causing ${diagClip.toFixed(0)}% diagonal clipping distortion.`
              : `Power wasted in the carrier lowers sideband energy per watt; output SNR degrades linearly with channel SNR${channel.noiseEnabled && channel.snrDb < 10 && !useCoherent ? ' and suffers envelope-detector threshold distortion at low CNR' : ''}.`
        }`,
      };

      const receiverComplexity: TradeoffCellData = {
        measured: [
          {
            label: 'Front-End',
            value:
              receiverArchitecture === 'superheterodyne'
                ? `Superhet (IF ${superhetPlan.ifActualFreqHz.toFixed(0)} Hz, B_IF ${superhetConfig.ifBandwidthHz} Hz)`
                : `Direct RF @ ${fc.toFixed(0)} Hz`,
          },
          { label: 'Active Demodulator', value: res.demodulatorUsed },
          {
            label: 'Sync / Tuning',
            value: useCoherent
              ? `Coherent LO (Δφ=${(schemeParams.am.loPhaseErrorDeg ?? 0).toFixed(0)}°)`
              : `No LO sync · RC τ = ${tauUsed?.toFixed(1) ?? 'auto'} ms`,
          },
        ],
        theoryExplanation: useCoherent
          ? 'Coherent AM mode adds a synchronized local oscillator, product mixer, and LPF, increasing circuit complexity to recover over-modulated (μ > 1) signals.'
          : 'Simplest receiver architecture: requires only a half-wave diode rectifier, RC discharge network (1/fc ≪ RC ≪ 1/(2πW)), DC blocker, and baseband LPF—no carrier phase recovery needed.',
      };

      columns.push({
        schemeId: 'am',
        name: res.name,
        shortName: res.shortName,
        color: res.color,
        category: 'Linear AM',
        isActiveInPlots,
        equation: res.equation,
        bandwidth,
        transmissionPower,
        noisePerformance,
        receiverComplexity,
      });

      interpretations.push({
        schemeId: 'am',
        shortName: res.shortName,
        color: res.color,
        headline: useCoherent
          ? 'Envelope-capable carrier overhead with coherent fallback'
          : 'Simple non-coherent envelope detection at the cost of carrier power overhead',
        summary: `In this run (μ = ${mu.toFixed(2)}), Conventional AM places ${carrierPct.toFixed(1)}% of its ${res.metrics.transmittedPowerW.toFixed(3)} W TX power into the carrier and ${etaPct.toFixed(1)}% into the 2W = ${thBw.toFixed(0)} Hz sidebands, achieving ${res.metrics.outputSnrDb.toFixed(1)} dB output SNR${useCoherent ? ' using a synchronous product detector' : ' with a diode + RC envelope detector requiring no LO synchronization'}.`,
      });
    } else if (id === 'dsb') {
      const loPhi = schemeParams.dsb.loPhaseErrorDeg;
      const loDf = schemeParams.dsb.loFreqOffsetHz ?? 0;

      const bandwidth: TradeoffCellData = {
        measured: [
          { label: 'Measured BW (−34 dB FFT)', value: `${measBw.toFixed(0)} Hz` },
          { label: 'Theoretical BW (2W)', value: `${thBw.toFixed(0)} Hz` },
          {
            label: 'Spectral Efficiency (W/B)',
            value: `${spectralEffTheoryPct.toFixed(1)}% th · ${spectralEffMeasPct.toFixed(1)}% meas`,
          },
          { label: 'Residual Carrier Peak', value: `${res.diagnostics.carrierPeakV.toFixed(4)} V` },
        ],
        theoryExplanation: `Occupies B = 2W = ${(2 * W).toFixed(0)} Hz (symmetric USB + LSB around suppressed fc). Same RF bandwidth as Conventional AM, so spectral efficiency remains 50%.`,
      };

      const transmissionPower: TradeoffCellData = {
        measured: [
          { label: 'Measured TX Power', value: `${res.metrics.transmittedPowerW.toFixed(3)} W` },
          { label: 'Sideband Power Share', value: '100.0% (USB + LSB)' },
          { label: 'Carrier Power Overhead', value: '0% (Suppressed)' },
        ],
        theoryExplanation:
          'Balanced product modulation eliminates the unmodulated carrier term, dedicating 100% of transmitted power to the message sidebands—eliminating AM’s ≥66.7% carrier power loss.',
      };

      const noisePerformance: TradeoffCellData = {
        measured: [
          { label: 'Output SNR', value: `${res.metrics.outputSnrDb.toFixed(1)} dB` },
          { label: 'Channel SNR', value: chSnrLabel },
          { label: 'SNR Gain (Out − Ch)', value: formatSignedDb(res.metrics.snrGainDb) },
          ...(superhetDeltaDb !== null
            ? [{ label: 'Superhet vs Direct', value: formatSignedDb(superhetDeltaDb) }]
            : []),
        ],
        theoryExplanation:
          Math.abs(loDf) > 0.2 || Math.abs(loPhi) > 1
            ? `Coherent LO mismatch (Δφ = ${loPhi.toFixed(0)}°, Δf = ${loDf.toFixed(1)} Hz) attenuates recovered amplitude by cos(Δφ) = ${Math.cos((loPhi * Math.PI) / 180).toFixed(2)} and introduces Δf beating, degrading output SNR.`
            : 'Coherent product detection rejects the quadrature channel noise component and channels 100% of TX power into message sidebands, giving a theoretical +3 dB SNR improvement over 100%-modulated AM at the same total TX power.',
      };

      const receiverComplexity: TradeoffCellData = {
        measured: [
          {
            label: 'Front-End',
            value:
              receiverArchitecture === 'superheterodyne'
                ? `Superhet (IF ${superhetPlan.ifActualFreqHz.toFixed(0)} Hz, B_IF ${superhetConfig.ifBandwidthHz} Hz)`
                : `Direct RF @ ${fc.toFixed(0)} Hz`,
          },
          { label: 'Active Demodulator', value: res.demodulatorUsed },
          { label: 'Sync Requirement', value: `Coherent LO (Δφ=${loPhi.toFixed(0)}°, Δf=${loDf.toFixed(1)} Hz)` },
        ],
        theoryExplanation:
          'Moderate-to-high complexity: envelope detection fails due to phase reversals at every zero-crossing of m(t), so the receiver needs carrier recovery (Costas or squaring loop), a coherent product mixer, and a sharp baseband LPF.',
      };

      columns.push({
        schemeId: 'dsb',
        name: res.name,
        shortName: res.shortName,
        color: res.color,
        category: 'Linear AM',
        isActiveInPlots,
        equation: res.equation,
        bandwidth,
        transmissionPower,
        noisePerformance,
        receiverComplexity,
      });

      interpretations.push({
        schemeId: 'dsb',
        shortName: res.shortName,
        color: res.color,
        headline: '100% sideband power efficiency, requiring coherent carrier recovery',
        summary: `DSB-SC eliminates carrier overhead (${res.metrics.transmittedPowerW.toFixed(3)} W total, 100% in sidebands across 2W = ${thBw.toFixed(0)} Hz) and yields ${res.metrics.outputSnrDb.toFixed(1)} dB output SNR, but requires a phase- and frequency-locked local oscillator (currently Δφ = ${loPhi.toFixed(0)}°, Δf = ${loDf.toFixed(1)} Hz).`,
      });
    } else if (id === 'ssb') {
      const loPhi = schemeParams.ssb.loPhaseErrorDeg ?? 0;
      const loDf = schemeParams.ssb.loFreqOffsetHz ?? 0;
      const sb = schemeParams.ssb.sideband;
      const methodLabel =
        schemeParams.ssb.method === 'phase-shift' ? 'Hilbert Phase-Shift' : 'Sharp Bandpass Filter';

      const bandwidth: TradeoffCellData = {
        measured: [
          { label: 'Measured BW (−32 dB FFT)', value: `${measBw.toFixed(0)} Hz` },
          { label: 'Theoretical BW (W)', value: `${thBw.toFixed(0)} Hz` },
          {
            label: 'Spectral Efficiency (W/B)',
            value: `${spectralEffTheoryPct.toFixed(1)}% th · ${spectralEffMeasPct.toFixed(1)}% meas`,
          },
          { label: 'Sideband & TX Method', value: `${sb} · ${methodLabel}` },
        ],
        theoryExplanation: `Highest linear spectral efficiency (B = W = ${W.toFixed(0)} Hz): suppresses both the carrier and the redundant ${sb === 'USB' ? 'lower' : 'upper'} sideband, cutting RF bandwidth by 50% compared to AM and DSB-SC.`,
      };

      const transmissionPower: TradeoffCellData = {
        measured: [
          { label: 'Measured TX Power', value: `${res.metrics.transmittedPowerW.toFixed(3)} W` },
          { label: 'Power Distribution', value: `100% in ${sb} sideband` },
          { label: 'Carrier Power Overhead', value: '0% (Suppressed)' },
        ],
        theoryExplanation:
          'All transmitted power resides in a single sideband with zero carrier waste and zero redundant sideband power, maximizing information delivered per watt and per hertz.',
      };

      const noisePerformance: TradeoffCellData = {
        measured: [
          { label: 'Output SNR', value: `${res.metrics.outputSnrDb.toFixed(1)} dB` },
          { label: 'Channel SNR', value: chSnrLabel },
          { label: 'SNR Gain (Out − Ch)', value: formatSignedDb(res.metrics.snrGainDb) },
          ...(superhetDeltaDb !== null
            ? [{ label: 'Superhet vs Direct', value: formatSignedDb(superhetDeltaDb) }]
            : []),
        ],
        theoryExplanation:
          Math.abs(loDf) > 0.2 || Math.abs(loPhi) > 1
            ? `LO sync error (Δφ = ${loPhi.toFixed(0)}°, Δf = ${loDf.toFixed(1)} Hz) leaks the Hilbert quadrature term m̂_H(t)·sin(Δφ) and shifts baseband frequencies by Δf, distorting phase/pitch.`
            : 'Pre-detection bandwidth B = W admits half the RF noise power of DSB-SC (at the same signal power, baseband output SNR matches DSB-SC and outperforms AM by ~3 dB without linear threshold effects).',
      };

      const receiverComplexity: TradeoffCellData = {
        measured: [
          {
            label: 'Front-End',
            value:
              receiverArchitecture === 'superheterodyne'
                ? `Superhet (IF ${superhetPlan.ifActualFreqHz.toFixed(0)} Hz, B_IF ${superhetConfig.ifBandwidthHz} Hz)`
                : `Direct RF @ ${fc.toFixed(0)} Hz`,
          },
          { label: 'Active Demodulator', value: res.demodulatorUsed },
          { label: 'Sync Requirement', value: `Strict LO (Δφ=${loPhi.toFixed(0)}°, Δf=${loDf.toFixed(1)} Hz)` },
        ],
        theoryExplanation:
          'High synchronization & filtering complexity: without a carrier or symmetric sideband for Costas locking, SSB-SC demands very stable LO frequency/phase synchronization plus sharp sideband filtering or wideband 90° Hilbert phase-shift networks.',
      };

      columns.push({
        schemeId: 'ssb',
        name: res.name,
        shortName: res.shortName,
        color: res.color,
        category: 'Linear AM',
        isActiveInPlots,
        equation: res.equation,
        bandwidth,
        transmissionPower,
        noisePerformance,
        receiverComplexity,
      });

      interpretations.push({
        schemeId: 'ssb',
        shortName: res.shortName,
        color: res.color,
        headline: 'Maximum spectral efficiency (B = W), demanding tight LO synchronization',
        summary: `SSB-SC (${sb}, ${methodLabel}) transmits only ${thBw.toFixed(0)} Hz of theoretical RF bandwidth (${res.metrics.measuredBandwidthHz.toFixed(0)} Hz measured) at ${res.metrics.transmittedPowerW.toFixed(3)} W and ${res.metrics.outputSnrDb.toFixed(1)} dB output SNR, trading sharp sideband separation and strict LO frequency/phase precision for 50% bandwidth savings.`,
      });
    } else if (id === 'fm') {
      const beta = res.diagnostics.beta ?? 0;
      const peakDev = res.diagnostics.peakFreqDevHz ?? 0;
      const j0SqPct = besselJ(0, beta) ** 2 * 100;
      const sidebandPct = Math.max(0, 100 - j0SqPct);
      const limiterOn = schemeParams.fm.limiterEnabled !== false;
      const preOn = Boolean(schemeParams.fm.preEmphasisEnabled);
      const deOn = Boolean(schemeParams.fm.deEmphasisEnabled);

      const bandwidth: TradeoffCellData = {
        measured: [
          { label: 'Measured BW (−32 dB FFT)', value: `${measBw.toFixed(0)} Hz` },
          { label: 'Carson BW 2(Δf+W)', value: `${thBw.toFixed(0)} Hz` },
          {
            label: 'Spectral Efficiency (W/B)',
            value: `${spectralEffTheoryPct.toFixed(1)}% th · ${spectralEffMeasPct.toFixed(1)}% meas`,
          },
          { label: 'Deviation & Index', value: `Δf = ${peakDev.toFixed(1)} Hz · βf = ${beta.toFixed(2)}` },
        ],
        theoryExplanation: `Non-linear angle modulation generates an infinite series of Bessel sidebands Jn(βf) at fc ± n·fm. Carson's rule (~98% power) predicts B ≈ 2(Δf + W) = ${thBw.toFixed(0)} Hz—trading ${(thBw / Math.max(1, W)).toFixed(1)}× baseband bandwidth for noise suppression.`,
      };

      const transmissionPower: TradeoffCellData = {
        measured: [
          { label: 'Measured TX Power', value: `${res.metrics.transmittedPowerW.toFixed(3)} W` },
          { label: 'Envelope Property', value: `Constant (Ac²/2 = ${unmodulatedCarrierPowerW.toFixed(3)} W)` },
          { label: 'Bessel Power Split (J₀²)', value: `${j0SqPct.toFixed(1)}% @ fc · ${sidebandPct.toFixed(1)}% sidebands` },
        ],
        theoryExplanation:
          'Constant-envelope modulation fixes total TX power at Ac²/2 independent of m(t) or kf, permitting saturated non-linear RF amplifiers; higher kf redistributes fixed power from the carrier J₀²(βf) into higher-order sidebands.',
      };

      const noisePerformance: TradeoffCellData = {
        measured: [
          { label: 'Output SNR', value: `${res.metrics.outputSnrDb.toFixed(1)} dB` },
          { label: 'Channel SNR', value: chSnrLabel },
          { label: 'SNR Gain (Out − Ch)', value: formatSignedDb(res.metrics.snrGainDb) },
          ...(superhetDeltaDb !== null
            ? [{ label: 'Superhet vs Direct', value: formatSignedDb(superhetDeltaDb) }]
            : []),
        ],
        theoryExplanation: res.diagnostics.fmThresholdActive
          ? `Operating near/below the ~10 dB FM threshold knee (${res.diagnostics.pllLocked === false ? 'PLL cycle slips active' : 'phase-click noise active'}): noise spikes exceed carrier amplitude and degrade SNR rapidly.`
          : `Above the ~10 dB threshold knee, ${limiterOn ? 'amplitude limiting strips AM noise and ' : ''}quadratic baseband noise suppression scales output SNR with βf² (βf = ${beta.toFixed(2)}).${preOn && deOn ? ' Matched Pre/De-Emphasis further attenuates high-frequency f² noise.' : ''}`,
      };

      const receiverComplexity: TradeoffCellData = {
        measured: [
          {
            label: 'Front-End',
            value:
              receiverArchitecture === 'superheterodyne'
                ? `Superhet (IF ${superhetPlan.ifActualFreqHz.toFixed(0)} Hz, B_IF ${superhetConfig.ifBandwidthHz} Hz)`
                : `Direct RF @ ${fc.toFixed(0)} Hz`,
          },
          { label: 'Active Demodulator', value: res.demodulatorUsed },
          {
            label: 'Stages & Lock',
            value: `${limiterOn ? 'Limiter + ' : 'AGC + '}${schemeParams.fm.detector.toUpperCase()}${res.diagnostics.pllLocked !== undefined ? (res.diagnostics.pllLocked ? ' (Locked)' : ' (Unlocked)') : ''}`,
          },
        ],
        theoryExplanation:
          'Moderate-to-high RF/IF complexity: requires a wider bandpass filter (Carson BW), hard bandpass amplitude limiter, and frequency discriminator or closed-loop VCO/PLL (plus optional de-emphasis filter), without needing absolute carrier phase lock.',
      };

      columns.push({
        schemeId: 'fm',
        name: res.name,
        shortName: res.shortName,
        color: res.color,
        category: 'Angle Modulation',
        isActiveInPlots,
        equation: res.equation,
        bandwidth,
        transmissionPower,
        noisePerformance,
        receiverComplexity,
      });

      interpretations.push({
        schemeId: 'fm',
        shortName: res.shortName,
        color: res.color,
        headline: 'Wideband noise immunity above threshold, at the expense of RF bandwidth',
        summary: `With kf = ${schemeParams.fm.kf} Hz/V (βf = ${beta.toFixed(2)}), FM expands Carson bandwidth to ${thBw.toFixed(0)} Hz (${measBw.toFixed(0)} Hz measured) at constant ${res.metrics.transmittedPowerW.toFixed(3)} W TX power, yielding ${res.metrics.outputSnrDb.toFixed(1)} dB output SNR${res.diagnostics.fmThresholdActive ? ' (currently degraded near/below the ~10 dB FM threshold knee)' : ' via constant-envelope limiting and frequency discrimination'}.`,
      });
    } else if (id === 'pm') {
      const betaP = res.diagnostics.peakPhaseDevRad ?? res.diagnostics.beta ?? 0;
      const peakFreqDev = res.diagnostics.peakFreqDevHz ?? 0;
      const j0SqPct = besselJ(0, betaP) ** 2 * 100;
      const sidebandPct = Math.max(0, 100 - j0SqPct);
      const limiterOn = schemeParams.pm.limiterEnabled !== false;
      const phaseErrDeg = schemeParams.pm.phaseEstimationErrorDeg ?? 0;

      const bandwidth: TradeoffCellData = {
        measured: [
          { label: 'Measured BW (−32 dB FFT)', value: `${measBw.toFixed(0)} Hz` },
          { label: 'Carson BW 2(Δf_p+W)', value: `${thBw.toFixed(0)} Hz` },
          {
            label: 'Spectral Efficiency (W/B)',
            value: `${spectralEffTheoryPct.toFixed(1)}% th · ${spectralEffMeasPct.toFixed(1)}% meas`,
          },
          { label: 'Phase & Freq Dev', value: `βp = ${betaP.toFixed(2)} rad · Δf_p = ${peakFreqDev.toFixed(1)} Hz` },
        ],
        theoryExplanation: `Direct phase modulation fixes βp = kp·Am independent of fm, while peak frequency deviation Δf_p = (kp/2π)·max|dm/dt| grows with higher-frequency content—making Carson bandwidth B = ${thBw.toFixed(0)} Hz sensitive to baseband frequency transitions.`,
      };

      const transmissionPower: TradeoffCellData = {
        measured: [
          { label: 'Measured TX Power', value: `${res.metrics.transmittedPowerW.toFixed(3)} W` },
          { label: 'Envelope Property', value: `Constant (Ac²/2 = ${unmodulatedCarrierPowerW.toFixed(3)} W)` },
          { label: 'Bessel Power Split (J₀²)', value: `${j0SqPct.toFixed(1)}% @ fc · ${sidebandPct.toFixed(1)}% sidebands` },
        ],
        theoryExplanation:
          'Constant-envelope carrier keeps total transmitted power fixed at Ac²/2 regardless of kp or m(t), redistributing fixed energy from carrier J₀²(βp) into sidebands Jn²(βp).',
      };

      const noisePerformance: TradeoffCellData = {
        measured: [
          { label: 'Output SNR', value: `${res.metrics.outputSnrDb.toFixed(1)} dB` },
          { label: 'Channel SNR', value: chSnrLabel },
          { label: 'SNR Gain (Out − Ch)', value: formatSignedDb(res.metrics.snrGainDb) },
          ...(superhetDeltaDb !== null
            ? [{ label: 'Superhet vs Direct', value: formatSignedDb(superhetDeltaDb) }]
            : []),
        ],
        theoryExplanation:
          Math.abs(phaseErrDeg) > 0.5
            ? `Uncompensated carrier phase estimation error (Δθ = ${phaseErrDeg.toFixed(0)}°) adds a DC offset Δθ/kp and triggers ±π phase-wrap distortion where |kp·m(t)+Δθ| > π.`
            : `Above threshold, limiting suppresses AM noise and phase demodulation yields flat baseband noise (without FM's f² boost at high frequencies), scaling output SNR with βp² = ${betaP.toFixed(2)}² rad² unless |kp·m(t)| approaches ±π wrapping.`,
      };

      const receiverComplexity: TradeoffCellData = {
        measured: [
          {
            label: 'Front-End',
            value:
              receiverArchitecture === 'superheterodyne'
                ? `Superhet (IF ${superhetPlan.ifActualFreqHz.toFixed(0)} Hz, B_IF ${superhetConfig.ifBandwidthHz} Hz)`
                : `Direct RF @ ${fc.toFixed(0)} Hz`,
          },
          { label: 'Active Demodulator', value: res.demodulatorUsed },
          {
            label: 'Phase Tracking',
            value: `${limiterOn ? 'Limiter + ' : ''}${schemeParams.pm.demodulator === 'pll' ? (res.diagnostics.pllLocked ? 'Type-2 PLL Locked' : 'Type-2 PLL Unlocked') : 'Freq Disc + Integrator'} (Δθ=${phaseErrDeg.toFixed(0)}°)`,
          },
        ],
        theoryExplanation:
          'High synchronization complexity: unlike FM, PM demodulation requires an absolute carrier phase reference (Type-2 PLL or frequency discriminator + drift-stabilized integrator) and must guard against ±π phase ambiguity when βp is large.',
      };

      columns.push({
        schemeId: 'pm',
        name: res.name,
        shortName: res.shortName,
        color: res.color,
        category: 'Angle Modulation',
        isActiveInPlots,
        equation: res.equation,
        bandwidth,
        transmissionPower,
        noisePerformance,
        receiverComplexity,
      });

      interpretations.push({
        schemeId: 'pm',
        shortName: res.shortName,
        color: res.color,
        headline: 'Constant-envelope phase encoding with flat noise PSD and phase-reference constraints',
        summary: `PM (kp = ${schemeParams.pm.kp.toFixed(1)} rad/V, βp = ${betaP.toFixed(2)} rad, Δf_p = ${peakFreqDev.toFixed(1)} Hz) occupies ${thBw.toFixed(0)} Hz Carson bandwidth at constant ${res.metrics.transmittedPowerW.toFixed(3)} W TX power and produces ${res.metrics.outputSnrDb.toFixed(1)} dB output SNR, requiring ${schemeParams.pm.demodulator === 'pll' ? 'a Type-2 PLL carrier-phase reference' : 'a discriminator + integrator'} and remaining bounded below ±π phase-wrap limits.`,
      });
    }
  }

  const experimentContextNote = `Evaluated under identical baseband signal m(t) (W = ${W.toFixed(0)} Hz, RMS = ${sharedMessage.rmsAmplitudeV.toFixed(3)} V), carrier fc = ${fc.toFixed(0)} Hz (Ac = ${Ac.toFixed(1)} V), ${
    channel.noiseEnabled ? `AWGN channel SNR = ${channel.snrDb.toFixed(1)} dB` : 'noise-free channel'
  } (gain g = ${channel.channelGain.toFixed(2)}), and ${
    receiverArchitecture === 'superheterodyne'
      ? `Superheterodyne receiver front-end (f_IF = ${superhetPlan.ifActualFreqHz.toFixed(0)} Hz, B_IF = ${superhetConfig.ifBandwidthHz} Hz)`
      : 'Direct demodulation receiver path'
  }. No single technique dominates every criterion simultaneously—each trades RF bandwidth, carrier power overhead, noise immunity, and receiver synchronization complexity differently.`;

  return {
    columns,
    interpretations,
    experimentContextNote,
  };
}
