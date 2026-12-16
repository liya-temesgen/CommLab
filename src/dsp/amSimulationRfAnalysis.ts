import {
  computeSignalStats,
  type AmEndToEndConfig,
  type AmEndToEndResult,
} from './amEndToEnd';
import { BOLTZMANN_K } from './channel';
import { computeFFT } from './fft';
import { T0_REF_KELVIN, wattsToDbm } from './amRfAnalysis';

export const AM_SIM_LOAD_OHMS = 1.0;
export const AM_REQUIRED_SNR_REF_DB = 12.0;

export interface AmLinkBudgetRow {
  id: string;
  parameter: string;
  howCalculated: string;
  valueDisplay: string;
  secondaryDisplay: string;
  notes: string;
}

export interface AmLinkCascadeStep {
  label: string;
  shortLabel: string;
  powerW: number;
  powerDbm: number;
  deltaDb: number;
  kind: 'source' | 'gain' | 'loss' | 'milestone' | 'noise';
}

export interface AmLinkBudgetSummary {
  // Simulation context
  modulatorMethod: 'square-law' | 'switching';
  receiverMethod: 'envelope' | 'superhet';
  inputSource: 'math' | 'audio' | 'video';
  waveformLabel: string;
  channelMode: 'ideal' | 'impaired';
  carrierFreqHz: number;
  carrierAmplitudeV: number;
  effectiveCarrierAmpV: number;
  effectiveModIndex: number;
  loadResistanceOhms: number;

  // A. Transmitted AM signal & Carrier/USB/LSB decomposition
  messagePowerW: number;
  messageNormMeanSq: number;
  txPowerW: number;
  txPowerDbm: number;
  txPowerDbw: number;
  carrierPowerW: number;
  carrierPowerDbm: number;
  carrierSharePct: number;
  lsbPowerW: number;
  lsbPowerDbm: number;
  lsbSharePct: number;
  usbPowerW: number;
  usbPowerDbm: number;
  usbSharePct: number;
  totalSidebandPowerW: number;
  totalSidebandPowerDbm: number;
  modulationEfficiencyPct: number;

  // Single-tone vs general waveform benchmark
  singleToneTheoryApplicable: boolean;
  theoCarrierPowerW: number;
  theoSidebandTotalW: number;
  theoTotalAmPowerW: number;
  theoEfficiencyPct: number;

  // B. Channel gain & losses
  channelGainSettingLinear: number;
  channelGainStageLinear: number;
  channelGainStageDb: number;
  channelBwLimitLossDb: number;
  channelFilterTiltLossDb: number;
  channelPhaseFreqImpactDb: number;
  netChannelGainLinear: number;
  netChannelGainDb: number;
  netChannelLossDb: number;
  theoreticalGainOnlyRxPowerW: number;
  channelBandwidthEnabled: boolean;
  channelBandwidthHz: number;
  channelFreqSelectiveEnabled: boolean;
  channelTiltDb: number;
  channelNotchDepthDb: number;
  channelPhaseDisturbanceDeg: number;
  isSidebandClippedByChannel: boolean;

  // C. Received AM signal power
  rxCleanSignalPowerW: number;
  rxCleanSignalPowerDbm: number;
  rxCleanSignalPowerDbw: number;
  rxTotalPowerW: number;
  rxTotalPowerDbm: number;
  rxAntennaPowerWithInterferersW: number | null;
  deltaPowerDb: number;

  // D. Occupied bandwidth & noise power
  messageBandwidthHz: number;
  amOccupiedBandwidthHz: number;
  rfBpfBandwidthHz: number;
  lsbRangeHz: [number, number];
  usbRangeHz: [number, number];
  rxNoiseBandwidthHz: number;
  rxBandwidthLabel: string;
  referenceTempK: number;
  noiseDensityN0WPerHz: number;
  noiseDensityN0DbmPerHz: number;
  thermalNoiseAmBwW: number;
  thermalNoiseAmBwDbm: number;
  thermalNoiseRxBwW: number;
  thermalNoiseRxBwDbm: number;

  // Active channel noise breakdown
  simNoiseActive: boolean;
  configuredSnrDb: number | null;
  awgnPowerW: number;
  thermalChannelNoisePowerW: number;
  impulseNoisePowerW: number;
  interferencePowerW: number;
  channelNoisePowerW: number;
  channelNoisePowerDbm: number | null;
  measuredChannelSnrDb: number;
  thermalReferenceSnrDb: number;

  // Link margin
  requiredSnrRefDb: number;
  evaluatedLinkSnrDb: number;
  evaluatedSnrBasis: 'active-channel-snr' | 'thermal-reference';
  linkMarginDb: number;
  marginStatus: 'Acceptable' | 'Marginal' | 'Below Threshold';

  rows: AmLinkBudgetRow[];
  cascade: AmLinkCascadeStep[];
}

export interface AmRxStageRow {
  index: number;
  stageName: string;
  existingParameters: string;
  inputPowerW: number;
  outputPowerW: number;
  stageGainLinear: number;
  stageGainDb: number;
  measuredPowerGainDb: number;
  noiseFigureDb: number | null;
  noiseFactor: number | null;
  friisTerm: number | null;
  contributionPct: number | null;
  cumNoiseFigureDb: number | null;
  stageNotes: string;
}

export interface AmNoiseFigureSummary {
  receiverMethod: 'envelope' | 'superhet';
  receiverLabel: string;
  detectorTypeLabel: string;
  stages: AmRxStageRow[];

  // Component-level Friis status (only when Superhet active)
  componentFriisDeterminable: boolean;
  componentFriisNotice: string;
  fullFrontEndNfDb: number | null;
  fullFrontEndNoiseFactor: number | null;
  activeBlocksOnlyNfDb: number | null;
  activeBlocksOnlyNoiseFactor: number | null;
  equivalentNoiseTempK: number | null;
  superhetSensitivityDbm: number | null;
  superhetImageRejectionDb: number | null;
  superhetAdjacentRejectionDb: number | null;

  // Effective end-to-end SNR change (distinguished from component NF)
  simNoiseActive: boolean;
  channelInputSnrDb: number;
  channelOutputSnrDb: number;
  receiverInputSnrDb: number;
  recoveredMessageSnrDb: number;
  effectiveDetectionSnrDiffDb: number | null;

  // Performance metrics
  channelNoisePowerW: number;
  recoveredPowerW: number;
  recoveredPowerDbm: number;
  mseV2: number;
  rmseV: number;
  peakErrorV: number;
  correlation: number;

  // AM-specific detection diagnostics (overmodulation, RC, threshold effect)
  effectiveModIndex: number;
  isOvermodulated: boolean;
  envelopeRcCondition: string | null;
  envelopeRcDiagnostic: string | null;
  envelopeLoadOhms: number | null;
  envelopeTauMs: number | null;
  detectionInsight: string;
}

export interface AmSimulationRfAnalysisResult {
  linkBudget: AmLinkBudgetSummary;
  noiseFigure: AmNoiseFigureSummary;
}

export interface AmSimulationRfAnalysisInput {
  e2e: AmEndToEndResult;
  config: AmEndToEndConfig;
  inputSource: 'math' | 'audio' | 'video';
  isClassicSinusoid?: boolean;
}

function safeDb(ratio: number, floorDb = -120): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return floorDb;
  return 10 * Math.log10(ratio);
}

function wattsToDbw(w: number): number {
  if (!Number.isFinite(w) || w <= 0) return -Infinity;
  return 10 * Math.log10(w);
}

function arrayMeanPower(arr: ArrayLike<number>): number {
  const N = arr.length;
  if (N === 0) return 0;
  let sum = 0;
  for (let i = 0; i < N; i++) {
    sum += arr[i] * arr[i];
  }
  return sum / N;
}

function fmtPowerW(w: number): string {
  if (!Number.isFinite(w) || w <= 0) return '0.000 W';
  if (w >= 1) return `${w.toFixed(4)} W`;
  if (w >= 1e-3) return `${(w * 1e3).toFixed(3)} mW`;
  if (w >= 1e-6) return `${(w * 1e6).toFixed(3)} uW`;
  return `${w.toExponential(3)} W`;
}

function fmtFreqHz(hz: number): string {
  if (!Number.isFinite(hz)) return '—';
  if (Math.abs(hz) >= 1e6) return `${(hz / 1e6).toFixed(3)} MHz`;
  if (Math.abs(hz) >= 1e3) return `${(hz / 1e3).toFixed(2)} kHz`;
  return `${hz.toFixed(1)} Hz`;
}

/**
 * Decomposes the actual transmitted AM waveform s_tx(t) into exact Carrier, LSB, and USB
 * power components using orthogonal least-squares projection onto cos(2*pi*fc*t) & sin(2*pi*fc*t)
 * followed by Parseval FFT sideband partitioning on the residual s_sb(t) = s_tx(t) - c_meas(t).
 * This guarantees P_c + P_LSB + P_USB === P_tx for any message waveform (sinusoid, square,
 * triangle, CT expression, audio, or video) and any TX duration.
 */
function decomposeAmTransmittedPower(
  transmitted: Float64Array,
  tInternal: Float64Array,
  fsInternal: number,
  fcHz: number,
  totalTxPowerW: number
): {
  carrierPowerW: number;
  lsbPowerW: number;
  usbPowerW: number;
  totalSidebandPowerW: number;
} {
  const N = transmitted.length;
  if (N < 4 || totalTxPowerW <= 1e-18) {
    return {
      carrierPowerW: 0,
      lsbPowerW: 0,
      usbPowerW: 0,
      totalSidebandPowerW: 0,
    };
  }

  let a00 = 0;
  let a01 = 0;
  let a11 = 0;
  let b0 = 0;
  let b1 = 0;
  const twoPiFc = 2 * Math.PI * fcHz;

  for (let i = 0; i < N; i++) {
    const ph = twoPiFc * tInternal[i];
    const c = Math.cos(ph);
    const s = Math.sin(ph);
    const y = transmitted[i];
    a00 += c * c;
    a01 += c * s;
    a11 += s * s;
    b0 += y * c;
    b1 += y * s;
  }

  const det = a00 * a11 - a01 * a01;
  let iHat = 0;
  let qHat = 0;
  if (Math.abs(det) > 1e-12) {
    iHat = (b0 * a11 - b1 * a01) / det;
    qHat = (a00 * b1 - a01 * b0) / det;
  }

  const residualSb = new Float64Array(N);
  let carrierPowSum = 0;
  for (let i = 0; i < N; i++) {
    const ph = twoPiFc * tInternal[i];
    const cProj = iHat * Math.cos(ph) + qHat * Math.sin(ph);
    carrierPowSum += cProj * cProj;
    residualSb[i] = transmitted[i] - cProj;
  }

  const rawCarrierW = Math.min(totalTxPowerW, carrierPowSum / N);
  const rawSbW = Math.max(0, totalTxPowerW - rawCarrierW);

  // Split residual sideband energy into LSB (< fc) and USB (> fc) via rectangular Parseval FFT
  const { re, im, fftSize } = computeFFT(residualSb, 'rectangular', Math.max(2048, N));
  const halfN = fftSize >> 1;
  const df = fsInternal / fftSize;

  let lsbEnergy = 0;
  let usbEnergy = 0;
  for (let k = 1; k < halfN; k++) {
    const f = k * df;
    const pBin = re[k] * re[k] + im[k] * im[k];
    if (f < fcHz) {
      lsbEnergy += pBin;
    } else if (f > fcHz) {
      usbEnergy += pBin;
    } else {
      lsbEnergy += 0.5 * pBin;
      usbEnergy += 0.5 * pBin;
    }
  }

  const sbEnergySum = lsbEnergy + usbEnergy;
  const lsbFrac = sbEnergySum > 1e-24 ? lsbEnergy / sbEnergySum : 0.5;
  const usbFrac = sbEnergySum > 1e-24 ? usbEnergy / sbEnergySum : 0.5;

  return {
    carrierPowerW: rawCarrierW,
    lsbPowerW: rawSbW * lsbFrac,
    usbPowerW: rawSbW * usbFrac,
    totalSidebandPowerW: rawSbW,
  };
}

export function computeAmSimulationRfAnalysis({
  e2e,
  config,
  inputSource,
  isClassicSinusoid,
}: AmSimulationRfAnalysisInput): AmSimulationRfAnalysisResult {
  const { stage1Tx, stage3Channel, stage4Receiver } = e2e;
  const chRaw = stage3Channel.rawChannel;
  const txCfg = config.tx;
  const chCfg = config.channel;
  const isIdealChannel = chCfg.mode === 'ideal';
  const fc = Math.max(20, txCfg.carrierFrequencyHz);
  const wHz = Math.max(1, stage1Tx.messageBandwidthHz);

  const singleToneTheoryApplicable =
    isClassicSinusoid ??
    (inputSource === 'math' && txCfg.messageWaveform === 'sinusoid');

  const waveformLabel =
    inputSource === 'audio'
      ? 'Audio Input'
      : inputSource === 'video'
        ? 'Video Input'
        : singleToneTheoryApplicable
          ? 'Sine Tone'
          : txCfg.messageWaveform === 'square'
            ? 'Square Wave'
            : txCfg.messageWaveform === 'triangle'
              ? 'Triangle Wave'
              : 'Continuous-Time Expr';

  // --- A. Transmitted AM Signal Power & Decomposition ---
  const messagePowerW = stage1Tx.stats.message.meanPowerW;
  const messageNormMeanSq = arrayMeanPower(stage1Tx.messageNorm);
  const txPowerW = Math.max(1e-18, stage1Tx.stats.transmitted.meanPowerW);
  const txPowerDbm = wattsToDbm(txPowerW);
  const txPowerDbw = wattsToDbw(txPowerW);

  const decomp = decomposeAmTransmittedPower(
    stage1Tx.transmitted,
    stage1Tx.tInternal,
    stage1Tx.fsInternal,
    fc,
    txPowerW
  );

  const carrierPowerW = decomp.carrierPowerW;
  const lsbPowerW = decomp.lsbPowerW;
  const usbPowerW = decomp.usbPowerW;
  const totalSidebandPowerW = decomp.totalSidebandPowerW;

  const carrierSharePct = (carrierPowerW / txPowerW) * 100;
  const lsbSharePct = (lsbPowerW / txPowerW) * 100;
  const usbSharePct = (usbPowerW / txPowerW) * 100;
  const modulationEfficiencyPct = (totalSidebandPowerW / txPowerW) * 100;

  const effAc = stage1Tx.effectiveCarrierAmpV;
  const effMu = stage1Tx.effectiveModIndex;
  const theoCarrierPowerW = (effAc * effAc) / (2 * AM_SIM_LOAD_OHMS);
  const theoSidebandTotalW = theoCarrierPowerW * ((effMu * effMu) / 2);
  const theoTotalAmPowerW = theoCarrierPowerW + theoSidebandTotalW;
  const theoEfficiencyPct =
    theoTotalAmPowerW > 0 ? (theoSidebandTotalW / theoTotalAmPowerW) * 100 : 0;

  // --- B. Channel Gain & Losses ---
  const pChIn = Math.max(1e-18, stage3Channel.stats.input.meanPowerW);
  const pAfterGain = Math.max(1e-18, stage3Channel.stats.afterGain.meanPowerW);
  const pAfterBw = Math.max(1e-18, stage3Channel.stats.afterBandwidth.meanPowerW);
  const pAfterPhase = Math.max(1e-18, stage3Channel.stats.afterPhase.meanPowerW);

  const channelGainSettingLinear = chRaw.effectiveGain;
  const channelGainStageLinear = pAfterGain / pChIn;
  const channelGainStageDb = safeDb(channelGainStageLinear);
  const channelBwLimitLossDb = -safeDb(pAfterBw / pAfterGain);
  const channelFilterTiltLossDb = -safeDb(pAfterPhase / pAfterGain);
  const channelPhaseFreqImpactDb = -safeDb(pAfterPhase / pAfterBw);

  const rxCleanSignalPowerW = Math.max(1e-18, chRaw.attenuatedSignalPowerW);
  const rxCleanSignalPowerDbm = wattsToDbm(rxCleanSignalPowerW);
  const rxCleanSignalPowerDbw = wattsToDbw(rxCleanSignalPowerW);

  const netChannelGainLinear = rxCleanSignalPowerW / pChIn;
  const netChannelGainDb = safeDb(netChannelGainLinear);
  const netChannelLossDb = -netChannelGainDb;
  const theoreticalGainOnlyRxPowerW =
    txPowerW * channelGainSettingLinear * channelGainSettingLinear;

  const channelBandwidthEnabled = Boolean(
    !isIdealChannel && chCfg.bandwidthLimitEnabled
  );
  const channelBandwidthHz = chCfg.bandwidthHz ?? 2 * wHz;
  const amOccupiedBandwidthHz = 2 * wHz;
  const isSidebandClippedByChannel =
    channelBandwidthEnabled && channelBandwidthHz < amOccupiedBandwidthHz * 0.98;

  // --- C. Received AM Signal Power ---
  const rxTotalPowerW = Math.max(1e-18, stage3Channel.stats.finalOutput.meanPowerW);
  const rxTotalPowerDbm = wattsToDbm(rxTotalPowerW);
  const rxAntennaPowerWithInterferersW =
    stage4Receiver.method === 'superhet'
      ? stage4Receiver.superhet.metrics.rxInputPowerW
      : null;
  const deltaPowerDb = rxCleanSignalPowerDbm - txPowerDbm;

  // --- D. Occupied Bandwidth & Noise Power ---
  const rxNoiseBandwidthHz =
    config.receiver.method === 'superhet'
      ? Math.max(1, config.receiver.superhet.ifBandwidthHz)
      : Math.max(1, config.receiver.envelope.lpfCutoffHz);
  const rxBandwidthLabel =
    config.receiver.method === 'superhet'
      ? 'Superhet IF BPF Bandwidth'
      : 'Envelope Baseband LPF Cutoff';

  const referenceTempK = Math.max(
    1,
    !isIdealChannel && chCfg.temperatureK ? chCfg.temperatureK : T0_REF_KELVIN
  );
  const noiseDensityN0WPerHz = BOLTZMANN_K * referenceTempK;
  const noiseDensityN0DbmPerHz = wattsToDbm(noiseDensityN0WPerHz);
  const thermalNoiseAmBwW = noiseDensityN0WPerHz * amOccupiedBandwidthHz;
  const thermalNoiseAmBwDbm = wattsToDbm(thermalNoiseAmBwW);
  const thermalNoiseRxBwW = noiseDensityN0WPerHz * rxNoiseBandwidthHz;
  const thermalNoiseRxBwDbm = wattsToDbm(thermalNoiseRxBwW);

  const channelNoisePowerW = Math.max(0, chRaw.noisePowerW);
  const simNoiseActive = channelNoisePowerW > 1e-18;
  const channelNoisePowerDbm = simNoiseActive ? wattsToDbm(channelNoisePowerW) : null;
  const measuredChannelSnrDb = simNoiseActive
    ? 10 * Math.log10(rxCleanSignalPowerW / channelNoisePowerW)
    : Infinity;
  const configuredSnrDb =
    !isIdealChannel && chCfg.noiseEnabled && (chCfg.awgnMode ?? 'snr') === 'snr'
      ? chCfg.snrDb
      : null;

  const thermalReferenceSnrDb = rxCleanSignalPowerDbm - thermalNoiseAmBwDbm;
  const evaluatedLinkSnrDb = simNoiseActive
    ? measuredChannelSnrDb
    : thermalReferenceSnrDb;
  const evaluatedSnrBasis: 'active-channel-snr' | 'thermal-reference' =
    simNoiseActive ? 'active-channel-snr' : 'thermal-reference';
  const linkMarginDb = evaluatedLinkSnrDb - AM_REQUIRED_SNR_REF_DB;
  const marginStatus: AmLinkBudgetSummary['marginStatus'] =
    linkMarginDb >= 6
      ? 'Acceptable'
      : linkMarginDb >= 0
        ? 'Marginal'
        : 'Below Threshold';

  const linkRows: AmLinkBudgetRow[] = [
    {
      id: 'tx-am-power',
      parameter: 'Transmitted AM Signal Power (P_AM)',
      howCalculated: `Mean squared voltage v²/R (R = ${AM_SIM_LOAD_OHMS} Ω convention) of ${txCfg.method === 'square-law' ? 'Square-Law' : 'Switching'} + RF BPF output s_tx(t)`,
      valueDisplay: fmtPowerW(txPowerW),
      secondaryDisplay: `${txPowerDbm.toFixed(2)} dBm (${txPowerDbw.toFixed(2)} dBW)`,
      notes: singleToneTheoryApplicable
        ? `Single-tone theory: P_AM = Pc(1 + μ²/2) = ${fmtPowerW(theoTotalAmPowerW)} (μ_eff = ${effMu.toFixed(3)})`
        : `Waveform-specific power (E[m_norm²] = ${messageNormMeanSq.toFixed(3)}, μ_eff = ${effMu.toFixed(3)})`,
    },
    {
      id: 'carrier-vs-sidebands',
      parameter: 'Carrier vs. Sideband Power Split',
      howCalculated: `Carrier projection at fc = ${fmtFreqHz(fc)} + Parseval FFT split across LSB [${fmtFreqHz(Math.max(0, fc - wHz))}, fc) and USB (fc, ${fmtFreqHz(fc + wHz)}]`,
      valueDisplay: `Pc ${fmtPowerW(carrierPowerW)} · PSB ${fmtPowerW(totalSidebandPowerW)}`,
      secondaryDisplay: `${carrierSharePct.toFixed(1)}% Carrier / ${modulationEfficiencyPct.toFixed(1)}% Sidebands`,
      notes: `LSB = ${fmtPowerW(lsbPowerW)} (${lsbSharePct.toFixed(1)}%) · USB = ${fmtPowerW(usbPowerW)} (${usbSharePct.toFixed(1)}%) · Efficiency η = ${modulationEfficiencyPct.toFixed(2)}%`,
    },
    {
      id: 'channel-gain-loss',
      parameter: 'Channel Gain / Attenuation & Filtering',
      howCalculated: isIdealChannel
        ? 'Ideal lossless channel selected (g = 1.00×, 0.00 dB loss)'
        : `Gain g = ${channelGainSettingLinear.toFixed(2)}× (${channelGainStageDb >= 0 ? '+' : ''}${channelGainStageDb.toFixed(2)} dB)${channelBandwidthEnabled ? ` + BW ${fmtFreqHz(channelBandwidthHz)}` : ''}${chCfg.freqSelectiveEnabled ? ' + Tilt/Notch' : ''}`,
      valueDisplay: `${netChannelGainDb >= 0 ? '+' : ''}${netChannelGainDb.toFixed(2)} dB`,
      secondaryDisplay: `${netChannelGainLinear.toFixed(4)}× power ratio`,
      notes: `Gain-only P_tx·g² = ${fmtPowerW(theoreticalGainOnlyRxPowerW)} vs measured clean RX = ${fmtPowerW(rxCleanSignalPowerW)} (Filter/tilt loss: ${channelFilterTiltLossDb.toFixed(2)} dB)`,
    },
    {
      id: 'rx-am-power',
      parameter: 'Received AM Signal Power (P_rx)',
      howCalculated: 'Measured clean AM signal power vs. total Signal + Noise power at Stage 3 output (1 Ω normalized)',
      valueDisplay: fmtPowerW(rxCleanSignalPowerW),
      secondaryDisplay: `${rxCleanSignalPowerDbm.toFixed(2)} dBm (${rxCleanSignalPowerDbw.toFixed(2)} dBW)`,
      notes: simNoiseActive
        ? `Clean Signal = ${fmtPowerW(rxCleanSignalPowerW)} · Noise = ${fmtPowerW(channelNoisePowerW)} · Total (S+N) = ${fmtPowerW(rxTotalPowerW)} (${rxTotalPowerDbm.toFixed(2)} dBm)`
        : `ΔP = ${deltaPowerDb >= 0 ? '+' : ''}${deltaPowerDb.toFixed(2)} dB · Total (S+N) = ${fmtPowerW(rxTotalPowerW)} (zero additive noise)`,
    },
    {
      id: 'occupied-bandwidth',
      parameter: 'Occupied AM Bandwidth (2W) & RX BW',
      howCalculated: `Conventional AM occupies B_AM = 2W = 2 × ${fmtFreqHz(wHz)} around fc = ${fmtFreqHz(fc)}; TX RF BPF = ${fmtFreqHz(txCfg.rfBpfBandwidthHz)}`,
      valueDisplay: fmtFreqHz(amOccupiedBandwidthHz),
      secondaryDisplay: `RX BW: ${fmtFreqHz(rxNoiseBandwidthHz)}`,
      notes: `LSB [${fmtFreqHz(Math.max(0, fc - wHz))}, ${fmtFreqHz(fc)}] · USB [${fmtFreqHz(fc)}, ${fmtFreqHz(fc + wHz)}] · ${rxBandwidthLabel}${isSidebandClippedByChannel ? ' (Channel BW clips sidebands!)' : ''}`,
    },
    {
      id: 'noise-power',
      parameter: simNoiseActive ? 'Active Channel Noise Power' : 'Channel Noise Power (Inactive) & Ref kTB',
      howCalculated: simNoiseActive
        ? 'Measured mean power of active channel noise (AWGN / thermal / impulse / narrowband)'
        : `Channel noise OFF (0.000 W injected). Physical k·T·B ref at T = ${referenceTempK.toFixed(0)} K over B_AM = ${fmtFreqHz(amOccupiedBandwidthHz)}`,
      valueDisplay:
        simNoiseActive && channelNoisePowerDbm !== null
          ? fmtPowerW(channelNoisePowerW)
          : '0.000 W (Off)',
      secondaryDisplay:
        simNoiseActive && channelNoisePowerDbm !== null
          ? `${channelNoisePowerDbm.toFixed(2)} dBm`
          : `Ref kTB: ${thermalNoiseAmBwDbm.toFixed(2)} dBm`,
      notes: `N0 = ${noiseDensityN0DbmPerHz.toFixed(2)} dBm/Hz · RX BW kTB = ${thermalNoiseRxBwDbm.toFixed(2)} dBm${configuredSnrDb !== null ? ` · Configured AWGN SNR = ${configuredSnrDb.toFixed(1)} dB` : ''}`,
    },
    {
      id: 'link-margin',
      parameter: 'Sim Channel SNR & 12 dB Ref Margin',
      howCalculated: simNoiseActive
        ? `Measured 1 Ω Channel SNR − ${AM_REQUIRED_SNR_REF_DB.toFixed(0)} dB AM detection threshold (distinct from RF FSPL sensitivity margin)`
        : `Physical k·T·(2W) thermal reference SNR − ${AM_REQUIRED_SNR_REF_DB.toFixed(0)} dB threshold (channel noise off)`,
      valueDisplay: `${evaluatedLinkSnrDb.toFixed(2)} dB SNR`,
      secondaryDisplay: `${linkMarginDb >= 0 ? '+' : ''}${linkMarginDb.toFixed(2)} dB (${marginStatus})`,
      notes: simNoiseActive
        ? `Recovered m̂(t) output SNR = ${e2e.metrics.outputSnrDb.toFixed(2)} dB (ρ = ${e2e.metrics.correlation.toFixed(4)})`
        : 'Channel noise disabled; margin uses analytical P_rx / (k·T·2W) floor over 1 Ω ref',
    },
  ];

  const cascade: AmLinkCascadeStep[] = [
    {
      label: 'Transmitted AM Signal (Pc + PSB)',
      shortLabel: 'TX AM',
      powerW: txPowerW,
      powerDbm: txPowerDbm,
      deltaDb: 0,
      kind: 'source',
    },
    {
      label: 'After Channel Gain',
      shortLabel: 'Ch. Gain',
      powerW: pAfterGain,
      powerDbm: wattsToDbm(pAfterGain),
      deltaDb: channelGainStageDb,
      kind: channelGainStageDb >= 0 ? 'gain' : 'loss',
    },
    {
      label: 'Clean Received AM Signal',
      shortLabel: 'RX Clean',
      powerW: rxCleanSignalPowerW,
      powerDbm: rxCleanSignalPowerDbm,
      deltaDb: -channelFilterTiltLossDb,
      kind: channelFilterTiltLossDb > 0.01 ? 'loss' : 'milestone',
    },
    {
      label: simNoiseActive ? 'Active Channel Noise' : 'Thermal Noise (k·T·2W)',
      shortLabel: simNoiseActive ? 'Ch. Noise' : 'kTB (2W)',
      powerW: simNoiseActive ? channelNoisePowerW : thermalNoiseAmBwW,
      powerDbm:
        simNoiseActive && channelNoisePowerDbm !== null
          ? channelNoisePowerDbm
          : thermalNoiseAmBwDbm,
      deltaDb: 0,
      kind: 'noise',
    },
  ];

  // --- SECTION 2: ADAPTIVE NOISE FIGURE & RECEIVER STAGE ANALYSIS ---
  const isOvermodulated = effMu > 1.02;
  const effectiveDetectionSnrDiffDb =
    simNoiseActive &&
    Number.isFinite(measuredChannelSnrDb) &&
    Number.isFinite(e2e.metrics.outputSnrDb)
      ? measuredChannelSnrDb - e2e.metrics.outputSnrDb
      : null;

  let stages: AmRxStageRow[] = [];
  let componentFriisDeterminable = false;
  let componentFriisNotice = '';
  let fullFrontEndNfDb: number | null = null;
  let fullFrontEndNoiseFactor: number | null = null;
  let activeBlocksOnlyNfDb: number | null = null;
  let activeBlocksOnlyNoiseFactor: number | null = null;
  let equivalentNoiseTempK: number | null = null;
  let superhetSensitivityDbm: number | null = null;
  let superhetImageRejectionDb: number | null = null;
  let superhetAdjacentRejectionDb: number | null = null;
  let receiverInputSnrDb = measuredChannelSnrDb;
  let detectorTypeLabel = '';
  let envelopeRcCondition: string | null = null;
  let envelopeRcDiagnostic: string | null = null;
  let envelopeLoadOhms: number | null = null;
  let envelopeTauMs: number | null = null;
  let detectionInsight = '';

  if (stage4Receiver.method === 'envelope') {
    const env = stage4Receiver;
    const envCfg = config.receiver.envelope;
    detectorTypeLabel = 'Half-Wave Diode + RC Envelope Detector';
    envelopeRcCondition = env.rcCondition;
    envelopeRcDiagnostic = env.rcDiagnosticText;
    envelopeLoadOhms = env.rOhms;
    envelopeTauMs = env.tauMs;
    componentFriisDeterminable = false;
    componentFriisNotice =
      'Component-level Friis Noise Figure cannot be determined for the Envelope Detector because its simulation blocks (AGC conditioning, diode rectifier Vγ, RC load R·C, and baseband Butterworth LPF) do not specify component noise figures or noise temperatures. Only measured stage powers, gains/losses, and effective end-to-end SNR change are reported below.';

    const pRxIn = Math.max(1e-18, arrayMeanPower(env.receivedInput));
    const pCond = Math.max(1e-18, env.stats.input.meanPowerW);
    const pCap = Math.max(1e-18, env.stats.envelopeCap.meanPowerW);
    const pRec = Math.max(1e-18, env.stats.recovered.meanPowerW);

    const gCh = rxCleanSignalPowerW / txPowerW;
    const gAgc = pCond / pRxIn;
    const gDiodeRc = pCap / pCond;
    const gLpf = pRec / pCap;

    stages = [
      {
        index: 1,
        stageName: 'Communication Channel',
        existingParameters: `${isIdealChannel ? 'Ideal' : 'Impaired'} · g = ${channelGainSettingLinear.toFixed(2)}×${channelBandwidthEnabled ? ` · BW ${fmtFreqHz(channelBandwidthHz)}` : ''}`,
        inputPowerW: txPowerW,
        outputPowerW: rxTotalPowerW,
        stageGainLinear: gCh,
        stageGainDb: safeDb(gCh),
        measuredPowerGainDb: safeDb(rxTotalPowerW / txPowerW),
        noiseFigureDb: null,
        noiseFactor: null,
        friisTerm: null,
        contributionPct: null,
        cumNoiseFigureDb: null,
        stageNotes: simNoiseActive
          ? `Adds ${fmtPowerW(channelNoisePowerW)} noise to ${fmtPowerW(rxCleanSignalPowerW)} clean signal (Total = ${fmtPowerW(rxTotalPowerW)}, SNR = ${measuredChannelSnrDb.toFixed(2)} dB).`
          : 'No additive channel noise active; signal scaled/filtered only.',
      },
      {
        index: 2,
        stageName: 'Receiver Front-End AGC Conditioning',
        existingParameters: `AGC ${envCfg.agcEnabled ? 'Enabled' : 'Disabled'}`,
        inputPowerW: pRxIn,
        outputPowerW: pCond,
        stageGainLinear: gAgc,
        stageGainDb: safeDb(gAgc),
        measuredPowerGainDb: safeDb(gAgc),
        noiseFigureDb: null,
        noiseFactor: null,
        friisTerm: null,
        contributionPct: null,
        cumNoiseFigureDb: null,
        stageNotes: envCfg.agcEnabled
          ? 'Rescales received signal + noise identically to match nominal TX RMS before diode conduction.'
          : 'Bypassed (unity gain 1.00×; weak signals below Vγ may suffer diode cutoff).',
      },
      {
        index: 3,
        stageName: 'Diode Rectifier & RC Peak Detector',
        existingParameters: `Vγ = ${env.diodeThresholdV.toFixed(2)} V · R = ${env.rOhms.toFixed(0)} Ω · C = ${env.cMicroFarads.toFixed(2)} µF (τ = ${env.tauMs.toFixed(2)} ms)`,
        inputPowerW: pCond,
        outputPowerW: pCap,
        stageGainLinear: gDiodeRc,
        stageGainDb: safeDb(gDiodeRc),
        measuredPowerGainDb: safeDb(gDiodeRc),
        noiseFigureDb: null,
        noiseFactor: null,
        friisTerm: null,
        contributionPct: null,
        cumNoiseFigureDb: null,
        stageNotes: `${env.rcDiagnosticText} (Physical load R = ${env.rOhms.toFixed(0)} Ω; normalized DSP power uses 1 Ω ref).`,
      },
      {
        index: 4,
        stageName: 'Baseband LPF & DC Blocking',
        existingParameters: `Butterworth Order ${env.lpfOrder} · Cutoff ${fmtFreqHz(env.lpfCutoffHz)}`,
        inputPowerW: pCap,
        outputPowerW: pRec,
        stageGainLinear: gLpf,
        stageGainDb: safeDb(gLpf),
        measuredPowerGainDb: safeDb(gLpf),
        noiseFigureDb: null,
        noiseFactor: null,
        friisTerm: null,
        contributionPct: null,
        cumNoiseFigureDb: null,
        stageNotes:
          env.lpfCutoffHz < wHz
            ? `Cutoff (${fmtFreqHz(env.lpfCutoffHz)}) lies below message bandwidth (${fmtFreqHz(wHz)}), attenuating message highs.`
            : 'Strips DC carrier component & residual RF carrier ripple, leaving recovered m̂(t).',
      },
    ];

    detectionInsight = isOvermodulated
      ? `Overmodulation detected (μ_eff = ${effMu.toFixed(2)} > 1.0): non-coherent diode envelope detection clips negative envelope troughs (phase reversals), degrading correlation (ρ = ${e2e.metrics.correlation.toFixed(3)}) and recovered SNR even at high input SNR. Switch to Coherent Superheterodyne for bipolar recovery.`
      : simNoiseActive && measuredChannelSnrDb < 10
        ? `Low RF SNR (${measuredChannelSnrDb.toFixed(1)} dB): half-wave envelope detection enters the nonlinear threshold regime where noise beats with itself (rectified noise floor), causing steeper output SNR loss than coherent detection.`
        : `Envelope detector tracks |Ac(1 + μ·m_norm(t))| cleanly above threshold (τ = ${env.tauMs.toFixed(2)} ms, ρ = ${e2e.metrics.correlation.toFixed(4)}). Note that envelope detection cannot distinguish carrier phase inversion and lacks coherent sideband noise rejection outside [0, W].`;
  } else {
    // 9-Stage Superheterodyne Receiver Active
    const sh = stage4Receiver.superhet;
    const shP = config.receiver.superhet;
    componentFriisDeterminable = true;
    detectorTypeLabel = sh.metrics.detectorUsed;
    componentFriisNotice =
      'Cascaded Friis Noise Figure is computed directly from the explicit Superheterodyne RF/IF gain and noise-figure parameters (RF Preselector insertion loss, LNA, Mixer, IF Filter passband gain/loss, and IF Amplifier).';

    // Interferer impact at antenna input if adjacent/image enabled
    const interfererPow = Math.max(
      0,
      sh.metrics.rxInputPowerW - rxCleanSignalPowerW - channelNoisePowerW
    );
    if (simNoiseActive || interfererPow > 1e-12) {
      const denom = channelNoisePowerW + interfererPow;
      receiverInputSnrDb =
        denom > 1e-18 ? 10 * Math.log10(rxCleanSignalPowerW / denom) : Infinity;
    }

    // Friis parameters from active SuperhetParams
    const rfInsertionLossDb = sh.metrics.rfInsertionLossDb;
    const gRf = Math.pow(10, -rfInsertionLossDb / 10);
    const fRf = 1 / Math.max(1e-6, gRf);
    const nfRfDb = 10 * Math.log10(fRf);

    const gLna = Math.pow(10, shP.lnaGainDb / 10);
    const fLna = Math.pow(10, Math.max(0, shP.lnaNoiseFigureDb) / 10);
    const nfLnaDb = Math.max(0, shP.lnaNoiseFigureDb);

    const gMix = Math.pow(10, shP.mixerConversionGainDb / 10);
    const fMix = Math.pow(10, Math.max(0, shP.mixerNoiseFigureDb) / 10);
    const nfMixDb = Math.max(0, shP.mixerNoiseFigureDb);

    const gIfFilt = Math.pow(10, shP.ifPassbandGainDb / 10);
    const fIfFilt = gIfFilt < 1 ? 1 / Math.max(1e-6, gIfFilt) : 1.0;
    const nfIfFiltDb = 10 * Math.log10(fIfFilt);

    const gIfAmp = Math.pow(10, shP.ifAmpGainDb / 10);
    const fIfAmp = Math.pow(10, Math.max(0, shP.ifAmpNoiseFigureDb) / 10);
    const nfIfAmpDb = Math.max(0, shP.ifAmpNoiseFigureDb);

    // 3-Stage active gain-block Friis (LNA -> Mixer -> IF Amp)
    const activeF =
      fLna + (fMix - 1) / Math.max(1e-9, gLna) + (fIfAmp - 1) / Math.max(1e-9, gLna * gMix);
    activeBlocksOnlyNoiseFactor = Math.max(1, activeF);
    activeBlocksOnlyNfDb = 10 * Math.log10(activeBlocksOnlyNoiseFactor);

    // 5-Stage Full RF/IF Front-End Friis (RF Preselector -> LNA -> Mixer -> IF Filter -> IF Amp)
    const pMixerOut = arrayMeanPower(sh.mixerOut);
    const pIfFilterOut = arrayMeanPower(sh.ifFilterOut);
    const rfCascadeDefs = [
      {
        name: 'RF Preselector Filter (Stage 1)',
        params: `${shP.rfBypass ? 'Bypassed' : `${shP.rfFilterType} Ord ${shP.rfFilterOrder}`} · Center ${fmtFreqHz(shP.rfCenterFreqHz)} · BW ${fmtFreqHz(shP.rfBandwidthHz)} · IL ${rfInsertionLossDb.toFixed(2)} dB`,
        inW: sh.metrics.rxInputPowerW,
        outW: arrayMeanPower(sh.rfPreselectorOut),
        gainLin: gRf,
        gainDb: -rfInsertionLossDb,
        f: fRf,
        nfDb: nfRfDb,
        notes: `Image rej ${sh.metrics.rfImageRejectionDb.toFixed(1)} dB · Adjacent rej ${sh.metrics.rfAdjacentRejectionDb.toFixed(1)} dB (Measured ΔP = ${safeDb(arrayMeanPower(sh.rfPreselectorOut) / Math.max(1e-18, sh.metrics.rxInputPowerW)).toFixed(2)} dB incl. out-of-band noise rejection).`,
      },
      {
        name: 'Low-Noise Amplifier — LNA (Stage 2)',
        params: `Gain ${shP.lnaGainDb.toFixed(1)} dB · NF ${nfLnaDb.toFixed(2)} dB${shP.lnaCompressionEnabled ? ` · P1dB ${shP.lnaP1dBV.toFixed(1)} V` : ''}`,
        inW: sh.metrics.lnaInputPowerW,
        outW: sh.metrics.lnaOutputPowerW,
        gainLin: gLna,
        gainDb: shP.lnaGainDb,
        f: fLna,
        nfDb: nfLnaDb,
        notes: `Measured ΔP = ${safeDb(sh.metrics.lnaOutputPowerW / Math.max(1e-18, sh.metrics.lnaInputPowerW)).toFixed(2)} dB (design ${shP.lnaGainDb.toFixed(1)} dB + amplified LNA excess noise).`,
      },
      {
        name: 'Local Oscillator & Mixer (Stages 3–4)',
        params: `${shP.injectionMode === 'high-side' ? 'High-Side' : 'Low-Side'} LO (${fmtFreqHz(sh.metrics.loActualFreqHz)}) · IF Conv Gain ${shP.mixerConversionGainDb.toFixed(1)} dB · NF ${nfMixDb.toFixed(2)} dB`,
        inW: sh.metrics.lnaOutputPowerW,
        outW: pMixerOut,
        gainLin: gMix,
        gainDb: shP.mixerConversionGainDb,
        f: fMix,
        nfDb: nfMixDb,
        notes: `IF product gain = ${shP.mixerConversionGainDb.toFixed(1)} dB; broadband output includes equal-power sum sideband (f_RF + f_LO = ${fmtFreqHz(sh.metrics.sumFreqHz)}), so total broadband ΔP = +${safeDb(pMixerOut / Math.max(1e-18, sh.metrics.lnaOutputPowerW)).toFixed(2)} dB (+3.01 dB).`,
      },
      {
        name: 'IF Bandpass Filter (Stage 5)',
        params: `${shP.ifFilterType} Ord ${shP.ifFilterOrder} · Center ${fmtFreqHz(shP.ifCenterFreqHz)} · BW ${fmtFreqHz(shP.ifBandwidthHz)} · Passband Gain ${shP.ifPassbandGainDb.toFixed(1)} dB`,
        inW: pMixerOut,
        outW: pIfFilterOut,
        gainLin: gIfFilt,
        gainDb: shP.ifPassbandGainDb,
        f: fIfFilt,
        nfDb: nfIfFiltDb,
        notes: `Strips the −3.01 dB sum product (${fmtFreqHz(sh.metrics.sumFreqHz)}, rej ${sh.metrics.ifSumRejectionDb.toFixed(1)} dB) & out-of-band noise; measured broadband ΔP = ${safeDb(pIfFilterOut / Math.max(1e-18, pMixerOut)).toFixed(2)} dB.`,
      },
      {
        name: 'IF Amplifier (Stage 6)',
        params: `Gain ${shP.ifAmpGainDb.toFixed(1)} dB · NF ${nfIfAmpDb.toFixed(2)} dB${shP.ifAmpCompressionEnabled ? ` · P1dB ${shP.ifAmpP1dBV.toFixed(1)} V` : ''}`,
        inW: pIfFilterOut,
        outW: sh.metrics.ifAmpOutputPowerW,
        gainLin: gIfAmp,
        gainDb: shP.ifAmpGainDb,
        f: fIfAmp,
        nfDb: nfIfAmpDb,
        notes: `Measured ΔP = ${safeDb(sh.metrics.ifAmpOutputPowerW / Math.max(1e-18, pIfFilterOut)).toFixed(2)} dB (design ${shP.ifAmpGainDb.toFixed(1)} dB + IF noise); excess noise divided by preceding RF+LNA+Mixer gain.`,
      },
    ];

    let cumGainBefore = 1.0;
    let runningF = 0.0;
    const friisPrelim = rfCascadeDefs.map((st, idx) => {
      const friisTerm =
        idx === 0 ? st.f : (st.f - 1.0) / Math.max(1e-15, cumGainBefore);
      runningF += friisTerm;
      const cumNfDb = 10 * Math.log10(Math.max(1, runningF));
      cumGainBefore *= st.gainLin;
      return { ...st, friisTerm, cumNfDb };
    });

    fullFrontEndNoiseFactor = Math.max(1, runningF);
    fullFrontEndNfDb = 10 * Math.log10(fullFrontEndNoiseFactor);
    equivalentNoiseTempK = T0_REF_KELVIN * (fullFrontEndNoiseFactor - 1.0);
    superhetSensitivityDbm =
      -174 +
      10 * Math.log10(Math.max(1, shP.ifBandwidthHz)) +
      fullFrontEndNfDb +
      10;
    superhetImageRejectionDb = sh.metrics.rfImageRejectionDb;
    superhetAdjacentRejectionDb = sh.metrics.rfAdjacentRejectionDb;

    const totalExcessF = friisPrelim.reduce(
      (acc, st, i) => acc + (i === 0 ? st.friisTerm - 1.0 : st.friisTerm),
      0
    );

    const pDetOut = Math.max(1e-18, arrayMeanPower(sh.detectorOut));
    const pLpfOut = Math.max(1e-18, arrayMeanPower(sh.lpfOut ?? sh.recoveredOutput));
    const pAudioOut = Math.max(1e-18, sh.metrics.rxOutputPowerW);
    const gCh = rxCleanSignalPowerW / txPowerW;

    stages = [
      {
        index: 0,
        stageName: 'Communication Channel',
        existingParameters: `${isIdealChannel ? 'Ideal' : 'Impaired'} · g = ${channelGainSettingLinear.toFixed(2)}×${channelBandwidthEnabled ? ` · BW ${fmtFreqHz(channelBandwidthHz)}` : ''}`,
        inputPowerW: txPowerW,
        outputPowerW: sh.metrics.rxInputPowerW,
        stageGainLinear: gCh,
        stageGainDb: safeDb(gCh),
        measuredPowerGainDb: safeDb(sh.metrics.rxInputPowerW / txPowerW),
        noiseFigureDb: null,
        noiseFactor: null,
        friisTerm: null,
        contributionPct: null,
        cumNoiseFigureDb: null,
        stageNotes: simNoiseActive
          ? `Delivers ${fmtPowerW(rxCleanSignalPowerW)} clean signal + ${fmtPowerW(channelNoisePowerW)} noise to RF antenna.`
          : 'Clean propagation to Superheterodyne RF Preselector input.',
      },
      ...friisPrelim.map((st, idx) => {
        const excess = idx === 0 ? st.friisTerm - 1.0 : st.friisTerm;
        const sharePct =
          totalExcessF > 1e-12 ? Math.max(0, (excess / totalExcessF) * 100) : 0;
        return {
          index: idx + 1,
          stageName: st.name,
          existingParameters: st.params,
          inputPowerW: st.inW,
          outputPowerW: st.outW,
          stageGainLinear: st.gainLin,
          stageGainDb: st.gainDb,
          measuredPowerGainDb: safeDb(st.outW / Math.max(1e-18, st.inW)),
          noiseFigureDb: st.nfDb,
          noiseFactor: st.f,
          friisTerm: st.friisTerm,
          contributionPct: sharePct,
          cumNoiseFigureDb: st.cumNfDb,
          stageNotes: st.notes,
        };
      }),
      {
        index: 6,
        stageName: 'AM Detector & Baseband LPF (Stages 7–8)',
        existingParameters: `${shP.amDetectorType === 'coherent' ? 'Coherent IF Product' : shP.useDiodeRcEnvelope ? 'Diode-RC Envelope' : 'Analytic Envelope'} · LPF ${fmtFreqHz(shP.basebandLpfCutoffHz)}`,
        inputPowerW: sh.metrics.ifAmpOutputPowerW,
        outputPowerW: pLpfOut,
        stageGainLinear: pLpfOut / Math.max(1e-18, sh.metrics.ifAmpOutputPowerW),
        stageGainDb: safeDb(pLpfOut / Math.max(1e-18, sh.metrics.ifAmpOutputPowerW)),
        measuredPowerGainDb: safeDb(pLpfOut / Math.max(1e-18, sh.metrics.ifAmpOutputPowerW)),
        noiseFigureDb: null,
        noiseFactor: null,
        friisTerm: null,
        contributionPct: null,
        cumNoiseFigureDb: null,
        stageNotes: `Includes IF AGC normalization before demodulation (${fmtPowerW(pDetOut)} → ${fmtPowerW(pLpfOut)}); demodulator stage has no separate NF parameter.`,
      },
      {
        index: 7,
        stageName: 'Audio Output Amplifier (Stage 9)',
        existingParameters: `AGC ${shP.agcEnabled ? 'On' : 'Off'} · Audio Gain ${(shP.audioAmpGainDb ?? 0).toFixed(1)} dB`,
        inputPowerW: pLpfOut,
        outputPowerW: pAudioOut,
        stageGainLinear: pAudioOut / pLpfOut,
        stageGainDb: shP.audioAmpGainDb ?? 0,
        measuredPowerGainDb: safeDb(pAudioOut / pLpfOut),
        noiseFigureDb: null,
        noiseFactor: null,
        friisTerm: null,
        contributionPct: null,
        cumNoiseFigureDb: null,
        stageNotes: 'Rescales signal and in-band noise equally to output stage.',
      },
    ];

    detectionInsight =
      shP.amDetectorType === 'coherent'
        ? `Coherent IF product detection rejects quadrature noise and recovers full bipolar modulation even under overmodulation (μ_eff = ${effMu.toFixed(2)}, ρ = ${e2e.metrics.correlation.toFixed(4)}). Note that LO phase mismatch (φ_LO = ${shP.loPhaseDeg.toFixed(0)}°) scales recovered amplitude by cos(φ).`
        : isOvermodulated
          ? `Superhet is set to Envelope detector while μ_eff = ${effMu.toFixed(2)} > 1.0: negative envelope clipping degrades recovery compared to Coherent IF detection.`
          : `Superhet IF Bandpass Filter (${fmtFreqHz(shP.ifBandwidthHz)}) rejects out-of-band noise before envelope detection; compare against Coherent IF detector for low-SNR threshold resilience.`;
  }

  return {
    linkBudget: {
      modulatorMethod: txCfg.method,
      receiverMethod: config.receiver.method,
      inputSource,
      waveformLabel,
      channelMode: chCfg.mode,
      carrierFreqHz: fc,
      carrierAmplitudeV: txCfg.carrierAmplitude,
      effectiveCarrierAmpV: effAc,
      effectiveModIndex: effMu,
      loadResistanceOhms: AM_SIM_LOAD_OHMS,
      messagePowerW,
      messageNormMeanSq,
      txPowerW,
      txPowerDbm,
      txPowerDbw,
      carrierPowerW,
      carrierPowerDbm: wattsToDbm(Math.max(1e-18, carrierPowerW)),
      carrierSharePct,
      lsbPowerW,
      lsbPowerDbm: wattsToDbm(Math.max(1e-18, lsbPowerW)),
      lsbSharePct,
      usbPowerW,
      usbPowerDbm: wattsToDbm(Math.max(1e-18, usbPowerW)),
      usbSharePct,
      totalSidebandPowerW,
      totalSidebandPowerDbm: wattsToDbm(Math.max(1e-18, totalSidebandPowerW)),
      modulationEfficiencyPct,
      singleToneTheoryApplicable,
      theoCarrierPowerW,
      theoSidebandTotalW,
      theoTotalAmPowerW,
      theoEfficiencyPct,
      channelGainSettingLinear,
      channelGainStageLinear,
      channelGainStageDb,
      channelBwLimitLossDb,
      channelFilterTiltLossDb,
      channelPhaseFreqImpactDb,
      netChannelGainLinear,
      netChannelGainDb,
      netChannelLossDb,
      theoreticalGainOnlyRxPowerW,
      channelBandwidthEnabled,
      channelBandwidthHz,
      channelFreqSelectiveEnabled: Boolean(
        !isIdealChannel && chCfg.freqSelectiveEnabled
      ),
      channelTiltDb: isIdealChannel ? 0 : (chCfg.freqSelectiveTiltDb ?? 0),
      channelNotchDepthDb: isIdealChannel
        ? 0
        : (chCfg.freqSelectiveNotchDepthDb ?? 0),
      channelPhaseDisturbanceDeg: isIdealChannel
        ? 0
        : (chCfg.phaseDistortionDeg ?? 0),
      isSidebandClippedByChannel,
      rxCleanSignalPowerW,
      rxCleanSignalPowerDbm,
      rxCleanSignalPowerDbw,
      rxTotalPowerW,
      rxTotalPowerDbm,
      rxAntennaPowerWithInterferersW,
      deltaPowerDb,
      messageBandwidthHz: wHz,
      amOccupiedBandwidthHz,
      rfBpfBandwidthHz: txCfg.rfBpfBandwidthHz,
      lsbRangeHz: [Math.max(0, fc - wHz), fc],
      usbRangeHz: [fc, fc + wHz],
      rxNoiseBandwidthHz,
      rxBandwidthLabel,
      referenceTempK,
      noiseDensityN0WPerHz,
      noiseDensityN0DbmPerHz,
      thermalNoiseAmBwW,
      thermalNoiseAmBwDbm,
      thermalNoiseRxBwW,
      thermalNoiseRxBwDbm,
      simNoiseActive,
      configuredSnrDb,
      awgnPowerW: chRaw.awgnPowerW,
      thermalChannelNoisePowerW: chRaw.thermalNoisePowerW,
      impulseNoisePowerW: chRaw.impulsePowerW,
      interferencePowerW: chRaw.interferencePowerW,
      channelNoisePowerW,
      channelNoisePowerDbm,
      measuredChannelSnrDb,
      thermalReferenceSnrDb,
      requiredSnrRefDb: AM_REQUIRED_SNR_REF_DB,
      evaluatedLinkSnrDb,
      evaluatedSnrBasis,
      linkMarginDb,
      marginStatus,
      rows: linkRows,
      cascade,
    },
    noiseFigure: {
      receiverMethod: stage4Receiver.method,
      receiverLabel:
        stage4Receiver.method === 'envelope'
          ? 'Physical Envelope Detector (Diode + RC + LPF)'
          : '9-Stage Superheterodyne Receiver',
      detectorTypeLabel,
      stages,
      componentFriisDeterminable,
      componentFriisNotice,
      fullFrontEndNfDb,
      fullFrontEndNoiseFactor,
      activeBlocksOnlyNfDb,
      activeBlocksOnlyNoiseFactor,
      equivalentNoiseTempK,
      superhetSensitivityDbm,
      superhetImageRejectionDb,
      superhetAdjacentRejectionDb,
      simNoiseActive,
      channelInputSnrDb: chRaw.inputSnrDb,
      channelOutputSnrDb: chRaw.outputSnrDb,
      receiverInputSnrDb,
      recoveredMessageSnrDb: e2e.metrics.outputSnrDb,
      effectiveDetectionSnrDiffDb,
      channelNoisePowerW,
      recoveredPowerW: e2e.metrics.recoveredMessagePowerW,
      recoveredPowerDbm: wattsToDbm(
        Math.max(1e-18, e2e.metrics.recoveredMessagePowerW)
      ),
      mseV2: e2e.metrics.mseV2,
      rmseV: e2e.metrics.rmseV,
      peakErrorV: e2e.metrics.peakAbsErrorV,
      correlation: e2e.metrics.correlation,
      effectiveModIndex: effMu,
      isOvermodulated,
      envelopeRcCondition,
      envelopeRcDiagnostic,
      envelopeLoadOhms,
      envelopeTauMs,
      detectionInsight,
    },
  };
}
