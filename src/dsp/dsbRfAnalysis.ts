import { BOLTZMANN_K } from './channel';
import {
  applySelectableLowPass,
  type CostasLockStatus,
  type DsbScParams,
  type DsbScResult,
} from './dsbSc';
import { T0_REF_KELVIN, wattsToDbm } from './amRfAnalysis';

export type DsbStageId =
  | 'channel'
  | 'coherent-mixer'
  | 'baseband-lpf'
  | 'agc-output';

export interface DsbLinkBudgetRow {
  id: string;
  parameter: string;
  howCalculated: string;
  valueDisplay: string;
  secondaryDisplay: string;
  notes: string;
}

export interface DsbLinkCascadeStep {
  label: string;
  shortLabel: string;
  powerW: number;
  powerDbm: number;
  deltaDb: number;
  kind: 'source' | 'gain' | 'loss' | 'milestone' | 'noise';
}

export interface DsbLinkBudgetSummary {
  // Active simulation mode summary
  messageWaveform: string;
  channelMode: 'ideal' | 'impaired';
  carrierFreqHz: number;
  carrierAmplitudeV: number;

  // Transmitted DSB-SC Signal (100% power split equally in LSB + USB, carrier suppressed)
  messagePowerW: number;
  messageGainLinear: number;
  messageGainDb: number;
  carrierGainLinear: number;
  modulatorGainLinear: number;
  txOutputScaleLinear: number;
  txTotalGainLinear: number;
  txTotalGainDb: number;
  productModPowerW: number;
  txPowerW: number;
  txPowerDbm: number;
  txPowerDbw: number;
  carrierSuppressionDb: number;
  usbPeakV: number;
  lsbPeakV: number;
  residualCarrierV: number;

  // Channel Gain & Losses (from active channel stage stats)
  effectiveChannelGainLinear: number;
  channelGainStageLinear: number;
  channelGainStageDb: number;
  channelFilterTiltLossDb: number;
  channelPhaseFreqImpactDb: number;
  netChannelGainLinear: number;
  netChannelGainDb: number;
  netChannelLossDb: number;
  channelBandwidthEnabled: boolean;
  channelBandwidthHz: number;
  channelFreqSelectiveEnabled: boolean;
  channelTiltDb: number;
  channelNotchDepthDb: number;
  channelPhaseDisturbanceDeg: number;
  channelFreqOffsetHz: number;

  // Received Signal Power (from actual received signal & clean channel output)
  rxSignalPowerW: number;
  rxSignalPowerDbm: number;
  rxSignalPowerDbw: number;
  rxTotalPowerW: number;
  rxTotalPowerDbm: number;

  // Active Channel Noise & Impairments
  simNoiseActive: boolean;
  awgnPowerW: number;
  thermalChannelNoisePowerW: number;
  impulseNoisePowerW: number;
  interferencePowerW: number;
  channelNoisePowerW: number;
  channelNoisePowerDbm: number | null;
  measuredChannelSnrDb: number;

  // Occupied Bandwidth & Reference Thermal Noise (B_DSB = 2W)
  messageBandwidthHz: number;
  dsbBandwidthHz: number;
  occupiedBandwidthMeasuredHz: number;
  referenceTempK: number;
  noiseDensityN0WPerHz: number;
  noiseDensityN0DbmPerHz: number;
  thermalNoiseDsbW: number;
  thermalNoiseDsbDbm: number;
  thermalNoiseBasebandW: number;
  thermalNoiseBasebandDbm: number;
  thermalSnrInDsbDb: number;

  // Link Margin (evaluated against standard 12 dB coherent DSB-SC recovery reference)
  requiredSnrRefDb: number;
  evaluatedLinkSnrDb: number;
  evaluatedSnrBasis: 'active-channel-snr' | 'thermal-reference';
  linkMarginDb: number;
  marginStatus: 'Acceptable' | 'Marginal' | 'Below Threshold';

  // Step-by-step display structures
  rows: DsbLinkBudgetRow[];
  cascade: DsbLinkCascadeStep[];
}

export interface DsbFriisStageResult {
  index: number;
  id: DsbStageId;
  stageName: string;
  existingParameters: string;
  gainLinear: number;
  gainDb: number;
  noiseFactor: number;
  noiseFigureDb: number;
  cumGainBeforeLinear: number;
  cumGainAfterLinear: number;
  cumGainAfterDb: number;
  friisTerm: number;
  contributionPct: number;
  cumNoiseFactor: number;
  cumNoiseFigureDb: number;
  stageNotes: string;
}

export interface DsbNoiseFigureSummary {
  stages: DsbFriisStageResult[];
  totalNoiseFactor: number;
  totalNoiseFigureDb: number;
  totalCascadedGainLinear: number;
  totalCascadedGainDb: number;
  equivalentNoiseTempK: number;
  referenceTempK: number;

  // Individual stage insights
  channelEffectiveGainDb: number;
  mixerConversionGainDb: number;
  lpfPassbandGainDb: number;
  lpfExcessNoiseBwRatio: number;
  effectiveLpfNoiseBwHz: number;
  agcNormalizationGainDb: number;

  // Receiver predicted vs actual simulation SNR & quality comparison
  simNoiseActive: boolean;
  simChannelSnrDb: number;
  thermalReferenceInputSnrDb: number;
  receiverOnlyNfDb: number;
  predictedOutputSnrDb: number;
  simRecoveredSnrDb: number;
  simRecoveredPowerW: number;
  simRecoveredPowerDbm: number;
  simCorrelation: number;
  simMseV2: number;
  simRmseV: number;
  simRecoveryDelayMs: number;

  // Coherent receiver LO impairments from existing simulation
  loAmplitudeV: number;
  loPhaseErrorDeg: number;
  effectivePhaseMismatchDeg: number;
  loFreqOffsetHz: number;
  phaseScaleCosPhi: number;
  phaseFadePenaltyDb: number;
  isQuadratureNull: boolean;
  lpfTypeLabel: string;
  lpfOrder: number;
  lpfCutoffHz: number;
  agcEnabled: boolean;

  // Closed-loop Costas Loop Carrier Recovery comparison
  costasLockStatus: CostasLockStatus;
  costasSnrDb: number;
  costasCorrelation: number;
  costasResidualFreqErrHz: number;
  costasPhaseErrMod180Deg: number;
  costasPhasePolarityDeg: 0 | 180;
  costasLockTimeMs: number | null;
}

export interface DsbRfAnalysisResult {
  linkBudget: DsbLinkBudgetSummary;
  noiseFigure: DsbNoiseFigureSummary;
}

export const COHERENT_DSB_REQUIRED_SNR_REF_DB = 12.0;

function safeDb(ratio: number, floorDb = -120): number {
  if (!Number.isFinite(ratio) || ratio <= 0) return floorDb;
  return 10 * Math.log10(ratio);
}

function meanPower(arr: Float64Array): number {
  if (arr.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    sum += arr[i] * arr[i];
  }
  return sum / arr.length;
}

function wattsToDbw(w: number): number {
  if (!Number.isFinite(w) || w <= 0) return -Infinity;
  return 10 * Math.log10(w);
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

export function computeDsbRfAnalysis(
  params: DsbScParams,
  sim: DsbScResult
): DsbRfAnalysisResult {
  const { metrics, channelDetail, txStats, channelStats, coherentStats } = sim;

  const fs = Math.max(1000, metrics.sampleRateHz);
  const nyquistHz = 0.5 * fs;
  const fc = Math.max(20, metrics.carrierFrequencyHz);
  const wHz = Math.max(10, metrics.messageBandwidthHz);
  const dsbBwHz = Math.max(20, metrics.transmittedBandwidthHz);
  const channelMode = channelDetail.mode;
  const isIdeal = channelMode === 'ideal';

  // --- 1. Transmitted DSB-SC Signal Power & Gains (from existing TX chain) ---
  const messagePowerW = Math.max(1e-18, txStats.message.meanPowerW);
  const messageGainLinear = params.messageInputGain ?? 1.0;
  const messageGainDb = 20 * Math.log10(Math.max(1e-6, Math.abs(messageGainLinear)));
  const carrierGainLinear = params.carrierInputGain ?? 1.0;
  const modulatorGainLinear = params.productModulatorGain ?? 1.0;
  const txOutputScaleLinear = params.modulatorScalingFactor ?? 1.0;
  const txTotalGainLinear =
    messageGainLinear * carrierGainLinear * modulatorGainLinear * txOutputScaleLinear;
  const txTotalGainDb = 20 * Math.log10(Math.max(1e-6, Math.abs(txTotalGainLinear)));

  const productModPowerW = Math.max(1e-18, txStats.productModOutput.meanPowerW);
  const txPowerW = Math.max(1e-18, txStats.transmitted.meanPowerW);
  const txPowerDbm = wattsToDbm(txPowerW);
  const txPowerDbw = wattsToDbw(txPowerW);

  // --- 2. Channel Gain, Losses & Active Impairments (from sim.channelStats & channelDetail) ---
  const pChIn = Math.max(1e-18, channelStats.input.meanPowerW);
  const pAfterGain = Math.max(1e-18, channelStats.afterGain.meanPowerW);
  const pAfterBw = Math.max(1e-18, channelStats.afterBandwidth.meanPowerW);
  const pAfterPhase = Math.max(1e-18, channelStats.afterPhase.meanPowerW);

  const channelGainStageLinear = pAfterGain / pChIn;
  const channelGainStageDb = safeDb(channelGainStageLinear);
  const channelFilterTiltLossDb = -safeDb(pAfterBw / pAfterGain);
  const channelPhaseFreqImpactDb = -safeDb(pAfterPhase / pAfterBw);

  const rxSignalPowerW = Math.max(1e-18, channelDetail.attenuatedSignalPowerW);
  const rxSignalPowerDbm = wattsToDbm(rxSignalPowerW);
  const rxSignalPowerDbw = wattsToDbw(rxSignalPowerW);

  const netChannelGainLinear = rxSignalPowerW / pChIn;
  const netChannelGainDb = safeDb(netChannelGainLinear);
  const netChannelLossDb = -netChannelGainDb;

  const rxTotalPowerW = Math.max(1e-18, coherentStats.received.meanPowerW);
  const rxTotalPowerDbm = wattsToDbm(rxTotalPowerW);

  // Active simulation noise components
  const channelNoisePowerW = Math.max(0, channelDetail.noisePowerW);
  const simNoiseActive = channelNoisePowerW > 1e-18;
  const channelNoisePowerDbm = simNoiseActive ? wattsToDbm(channelNoisePowerW) : null;
  const measuredChannelSnrDb = simNoiseActive
    ? 10 * Math.log10(rxSignalPowerW / channelNoisePowerW)
    : Infinity;

  // --- 3. Occupied Bandwidth & Thermal Noise (B_DSB = 2W) ---
  const referenceTempK = Math.max(1, params.temperatureK ?? T0_REF_KELVIN);
  const noiseDensityN0WPerHz = BOLTZMANN_K * referenceTempK;
  const noiseDensityN0DbmPerHz = wattsToDbm(noiseDensityN0WPerHz);
  const thermalNoiseDsbW = noiseDensityN0WPerHz * dsbBwHz;
  const thermalNoiseDsbDbm = wattsToDbm(thermalNoiseDsbW);
  const thermalNoiseBasebandW = noiseDensityN0WPerHz * wHz;
  const thermalNoiseBasebandDbm = wattsToDbm(thermalNoiseBasebandW);
  const thermalSnrInDsbDb = rxSignalPowerDbm - thermalNoiseDsbDbm;

  // --- 4. Cascaded Friis Receiver Analysis Mapped onto Existing DSB-SC Stages ---
  // Stage 1: Communication Channel (Transmitted Signal -> Clean Received Signal)
  const g1 = Math.max(1e-12, netChannelGainLinear);
  const g1Db = safeDb(g1);
  // Passive lossy channel noise factor F1 = max(1, 1/G1); lossless/unity G1 >= 1 -> F1 = 1
  const f1 = g1 < 1 ? 1 / g1 : 1.0;
  const nf1Db = 10 * Math.log10(f1);

  // Stage 2: Coherent Product Mixer & Local Oscillator (2 * G_mult * r(t) * A'_c * cos(...))
  const loAmp = Math.max(0.1, params.loAmplitude);
  const rxMultGain = Math.max(1e-6, params.rxMultiplierGain ?? 1.0);
  // Ideal DSB-SC coherent mixing adds the two correlated sidebands in voltage (+3.01 dB power gain
  // per unit mixer gain vs RF input, so nominal baseband power gain G2 = 2 * (G_mult * A'_c)^2).
  const g2 = Math.max(1e-12, 2.0 * Math.pow(rxMultGain * loAmp, 2));
  const g2Db = safeDb(g2);

  // When phase-aligned, coherent DSB-SC detection folds uncorrelated noise over 2W into [0, W]
  // while combining the two correlated message sidebands coherently (2x coherent gain vs 2x noise fold -> F2 = 1.00).
  // Any channel band-limiting asymmetry or LO carrier phase mismatch adds effective noise/SNR factor.
  const effChPhaseDeg = isIdeal ? 0 : params.channelPhaseDisturbanceDeg;
  const loNomPhaseDeg = params.loPhaseDeg ?? 0;
  const txPhaseDeg = params.carrierPhaseDeg;
  const netLoPhaseErrorDeg = loNomPhaseDeg + params.loPhaseErrorDeg - txPhaseDeg + effChPhaseDeg;
  const phiRad = (netLoPhaseErrorDeg * Math.PI) / 180;
  const phaseScaleCosPhi = Math.cos(phiRad);
  const absCosPhi = Math.abs(phaseScaleCosPhi);
  const isQuadratureNull = absCosPhi < 0.05;
  const phaseFadePenaltyDb = absCosPhi > 1e-4 ? -20 * Math.log10(absCosPhi) : 80;
  // Cap mixer phase-noise-figure penalty safely while reflecting actual coherent mismatch impact
  const phaseNoiseFactor = Math.min(1000, 1.0 / Math.max(1e-3, absCosPhi * absCosPhi));
  const f2 = Math.max(1.0, phaseNoiseFactor);
  const nf2Db = 10 * Math.log10(f2);

  // Stage 3: Baseband Low-Pass Filter (lpfType, lpfOrder, lpfCutoffHz)
  // Mix clean received signal with a phase-aligned LO reference at the received carrier frequency
  // so G3 strictly measures LPF passband attenuation vs signal bandwidth (isolated from LO quadrature null).
  const N = sim.received.length;
  const cleanRx = channelDetail.afterPhaseSignal;
  const effChFreqOffset = isIdeal ? 0 : (params.channelFreqOffsetHz ?? 0);
  const alignedRxFreq = fc + effChFreqOffset;
  const alignedRxPhaseRad = ((txPhaseDeg - effChPhaseDeg) * Math.PI) / 180;
  const alignedMixed = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const loAligned = loAmp * Math.cos(2 * Math.PI * alignedRxFreq * sim.t[n] + alignedRxPhaseRad);
    alignedMixed[n] = 2 * rxMultGain * cleanRx[n] * loAligned;
  }
  const cleanLpf = applySelectableLowPass(
    alignedMixed,
    fs,
    params.lpfCutoffHz,
    params.lpfOrder,
    params.lpfType
  );
  const pCleanLpf = meanPower(cleanLpf);
  const expectedBasebandPostMixerW = Math.max(1e-18, g2 * rxSignalPowerW);
  const g3 = Math.max(1e-6, Math.min(2.0, pCleanLpf / expectedBasebandPostMixerW));
  const g3Db = safeDb(g3);

  const lpfCutoffClamped = Math.min(nyquistHz * 0.95, Math.max(10, params.lpfCutoffHz));
  const orderShapeFactor =
    params.lpfType === 'fir-blackman'
      ? 1.04
      : params.lpfOrder <= 2
        ? Math.PI / (2 * Math.SQRT2) // ~1.111
        : params.lpfOrder <= 4
          ? 1.026
          : 1.008;
  const chPassHalfBwHz =
    !isIdeal && params.channelBandwidthEnabled
      ? Math.max(15, (params.channelBandwidthHz ?? dsbBwHz) * 0.5)
      : nyquistHz;
  const effectiveLpfNoiseBwHz = Math.min(chPassHalfBwHz, lpfCutoffClamped * orderShapeFactor);
  const lpfExcessNoiseBwRatio = Math.max(1.0, effectiveLpfNoiseBwHz / wHz);
  const f3 = Math.max(1.0, (g3 < 1 ? 1 / g3 : 1.0) * lpfExcessNoiseBwRatio);
  const nf3Db = 10 * Math.log10(f3);

  // Stage 4: AGC Normalization & Baseband Output Gain (agcEnabled, rxOutputGain)
  const totalLpfOutPowerW = coherentStats.lpf.meanPowerW;
  const totalRecOutPowerW = Math.max(1e-18, coherentStats.recovered.meanPowerW);
  const effChGain = channelDetail.effectiveGain;
  const agcGainFactor = params.agcEnabled === false ? 1 : effChGain;
  const rxOutGain = params.rxOutputGain ?? 1.0;
  const expectedNormRatio =
    rxOutGain /
    Math.max(
      1e-6,
      agcGainFactor * txTotalGainLinear * Math.max(0.1, params.carrierAmplitude) * loAmp * rxMultGain
    );
  const g4 =
    totalLpfOutPowerW > 1e-12
      ? Math.max(1e-12, totalRecOutPowerW / totalLpfOutPowerW)
      : Math.max(1e-12, expectedNormRatio * expectedNormRatio);
  const g4Db = safeDb(g4);
  const f4 = 1.0;
  const nf4Db = 0.0;

  const rawStageDefs: Array<{
    id: DsbStageId;
    stageName: string;
    existingParameters: string;
    gainLinear: number;
    gainDb: number;
    noiseFactor: number;
    noiseFigureDb: number;
    stageNotes: string;
  }> = [
    {
      id: 'channel',
      stageName: 'Communication Channel',
      existingParameters: `${isIdeal ? 'Ideal' : 'Impaired'} · Gain ${params.channelGain.toFixed(2)}×${
        !isIdeal && params.channelBandwidthEnabled
          ? ` · BW ${fmtFreqHz(params.channelBandwidthHz ?? dsbBwHz)}`
          : ''
      }${!isIdeal && params.channelFreqSelectiveEnabled ? ' · Tilt/Notch' : ''}`,
      gainLinear: g1,
      gainDb: g1Db,
      noiseFactor: f1,
      noiseFigureDb: nf1Db,
      stageNotes:
        g1 < 0.999
          ? 'Channel attenuation & passband loss reduce signal level before coherent mixing.'
          : 'Unity channel power transfer (0 dB insertion loss).',
    },
    {
      id: 'coherent-mixer',
      stageName: 'Coherent Product Mixer & LO',
      existingParameters: `LO ${loAmp.toFixed(2)} V · Mult ${rxMultGain.toFixed(2)}× · Δφ ${params.loPhaseErrorDeg.toFixed(0)}° · Δf ${params.loFreqOffsetHz.toFixed(0)} Hz`,
      gainLinear: g2,
      gainDb: g2Db,
      noiseFactor: f2,
      noiseFigureDb: nf2Db,
      stageNotes: isQuadratureNull
        ? 'Quadrature null (cos φ ≈ 0): desired baseband component cancels while noise passes.'
        : Math.abs(netLoPhaseErrorDeg) > 1.0
          ? `Coherent LO phase mismatch (${netLoPhaseErrorDeg.toFixed(1)}°) scales signal by cos(φ) = ${phaseScaleCosPhi.toFixed(3)}.`
          : 'Phase-locked coherent mixing combines LSB & USB signals constructively (+3.01 dB gain).',
    },
    {
      id: 'baseband-lpf',
      stageName: 'Baseband Low-Pass Filter',
      existingParameters: `${params.lpfType === 'butterworth' ? 'Butterworth IIR' : 'FIR Blackman'} · Order ${params.lpfOrder} · Cutoff ${fmtFreqHz(params.lpfCutoffHz)}`,
      gainLinear: g3,
      gainDb: g3Db,
      noiseFactor: f3,
      noiseFigureDb: nf3Db,
      stageNotes:
        g3 < 0.9
          ? 'Cutoff lies below part of message spectrum, attenuating recovered signal.'
          : lpfExcessNoiseBwRatio > 1.25
            ? `Passes noise across ${fmtFreqHz(effectiveLpfNoiseBwHz)} vs ${fmtFreqHz(wHz)} message bandwidth.`
            : 'Passband closely matched to message bandwidth W with minimal excess noise.',
    },
    {
      id: 'agc-output',
      stageName: 'AGC Normalization & Output Gain',
      existingParameters: `AGC ${params.agcEnabled === false ? 'Off' : 'On'} · Output Gain ${rxOutGain.toFixed(2)}×`,
      gainLinear: g4,
      gainDb: g4Db,
      noiseFactor: f4,
      noiseFigureDb: nf4Db,
      stageNotes:
        'Rescales baseband signal and noise identically; adds zero excess noise (F = 1.00).',
    },
  ];

  // Friis Cascade Calculation
  let runningGain = 1.0;
  let runningF = 0.0;
  const preliminary = rawStageDefs.map((st, idx) => {
    const cumGainBeforeLinear = runningGain;
    const friisTerm =
      idx === 0 ? st.noiseFactor : (st.noiseFactor - 1.0) / Math.max(1e-18, cumGainBeforeLinear);
    runningF += friisTerm;
    runningGain *= st.gainLinear;
    return {
      ...st,
      index: idx + 1,
      cumGainBeforeLinear,
      cumGainAfterLinear: runningGain,
      cumGainAfterDb: safeDb(runningGain),
      friisTerm,
      cumNoiseFactor: runningF,
      cumNoiseFigureDb: 10 * Math.log10(Math.max(1, runningF)),
    };
  });

  const totalNoiseFactor = Math.max(1.0, runningF);
  const totalNoiseFigureDb = 10 * Math.log10(totalNoiseFactor);
  const totalCascadedGainLinear = runningGain;
  const totalCascadedGainDb = safeDb(runningGain);
  const equivalentNoiseTempK = T0_REF_KELVIN * (totalNoiseFactor - 1.0);

  const excessSum = preliminary.reduce(
    (acc, st, i) => acc + (i === 0 ? st.friisTerm - 1.0 : st.friisTerm),
    0
  );
  const stages: DsbFriisStageResult[] = preliminary.map((st, i) => {
    const stageExcess = i === 0 ? st.friisTerm - 1.0 : st.friisTerm;
    const contributionPct =
      excessSum > 1e-12 ? Math.max(0, (stageExcess / excessSum) * 100) : i === 0 ? 100 : 0;
    return {
      ...st,
      contributionPct,
    };
  });

  // Receiver-only cascaded NF (starting at channel output r(t) through mixer -> LPF -> AGC)
  const receiverOnlyNoiseFactor =
    f2 + (f3 - 1.0) / Math.max(1e-12, g2) + (f4 - 1.0) / Math.max(1e-12, g2 * g3);
  const receiverOnlyNfDb = 10 * Math.log10(Math.max(1, receiverOnlyNoiseFactor));

  // Coherent DSB-SC processing gain (+3.01 dB when channel passes 2W noise vs LPF bandwidth W)
  const coherentBwRatioDb = 10 * Math.log10(Math.max(0.1, (2 * chPassHalfBwHz) / effectiveLpfNoiseBwHz));
  const predictedOutputSnrDb = simNoiseActive
    ? measuredChannelSnrDb + coherentBwRatioDb - nf2Db - safeDb(1 / Math.min(1, g3))
    : thermalSnrInDsbDb + 3.0103 - receiverOnlyNfDb;

  const evaluatedLinkSnrDb = simNoiseActive ? measuredChannelSnrDb : thermalSnrInDsbDb;
  const evaluatedSnrBasis: 'active-channel-snr' | 'thermal-reference' = simNoiseActive
    ? 'active-channel-snr'
    : 'thermal-reference';
  const linkMarginDb = evaluatedLinkSnrDb - COHERENT_DSB_REQUIRED_SNR_REF_DB;
  const marginStatus: DsbLinkBudgetSummary['marginStatus'] =
    linkMarginDb >= 6
      ? 'Acceptable'
      : linkMarginDb >= 0
        ? 'Marginal'
        : 'Below Threshold';

  // --- 5. Step-by-Step Link Budget Rows & Cascade Plot Data ---
  const rows: DsbLinkBudgetRow[] = [
    {
      id: 'message-power',
      parameter: 'Baseband Message Power',
      howCalculated: `Mean squared voltage of m(t) (${params.messageWaveform}, W = ${fmtFreqHz(wHz)}) with input gain ${messageGainLinear.toFixed(2)}×`,
      valueDisplay: fmtPowerW(messagePowerW),
      secondaryDisplay: `${wattsToDbm(messagePowerW).toFixed(2)} dBm`,
      notes: `Message gain: ${messageGainDb >= 0 ? '+' : ''}${messageGainDb.toFixed(2)} dB`,
    },
    {
      id: 'tx-dsb-power',
      parameter: 'Transmitted DSB-SC Signal Power',
      howCalculated: `Measured mean power of suppressed-carrier waveform at fc = ${fmtFreqHz(fc)} (K_tx = ${txTotalGainLinear.toFixed(2)}×, Ac = ${params.carrierAmplitude.toFixed(2)} V)`,
      valueDisplay: fmtPowerW(txPowerW),
      secondaryDisplay: `${txPowerDbm.toFixed(2)} dBm (${txPowerDbw.toFixed(2)} dBW)`,
      notes: `100% power in LSB + USB (${metrics.measuredLsbPeakV.toFixed(2)} V / ${metrics.measuredUsbPeakV.toFixed(2)} V); carrier suppressed ${metrics.carrierSuppressionDb.toFixed(1)} dB`,
    },
    {
      id: 'channel-gain-loss',
      parameter: 'Channel Gain / Loss',
      howCalculated: isIdeal
        ? 'Ideal channel selected: lossless unity propagation (0.00 dB loss)'
        : `Channel gain (${params.channelGain.toFixed(2)}×)${params.channelBandwidthEnabled ? ' + BW limit' : ''}${params.channelFreqSelectiveEnabled ? ' + tilt/notch' : ''}`,
      valueDisplay: `${netChannelGainDb >= 0 ? '+' : ''}${netChannelGainDb.toFixed(2)} dB`,
      secondaryDisplay: `${netChannelGainLinear.toFixed(4)}× power ratio`,
      notes: `Gain block: ${channelGainStageDb >= 0 ? '+' : ''}${channelGainStageDb.toFixed(2)} dB · Filter/notch loss: ${channelFilterTiltLossDb.toFixed(2)} dB`,
    },
    {
      id: 'rx-signal-power',
      parameter: 'Received Signal Power',
      howCalculated: 'Measured clean DSB-SC signal power arriving after all active channel gains, filtering, and impairments',
      valueDisplay: fmtPowerW(rxSignalPowerW),
      secondaryDisplay: `${rxSignalPowerDbm.toFixed(2)} dBm (${rxSignalPowerDbw.toFixed(2)} dBW)`,
      notes: simNoiseActive
        ? `Total received (signal + noise): ${fmtPowerW(rxTotalPowerW)} (${rxTotalPowerDbm.toFixed(2)} dBm)`
        : 'Clean channel (no additive noise active)',
    },
    {
      id: 'occupied-bandwidth',
      parameter: 'Occupied DSB-SC Bandwidth',
      howCalculated: `Symmetric upper + lower sidebands around fc: B_DSB = 2W = 2 × ${fmtFreqHz(wHz)}`,
      valueDisplay: fmtFreqHz(dsbBwHz),
      secondaryDisplay: `Measured: ${fmtFreqHz(metrics.measuredBandwidthHz)}`,
      notes: `Spans [${fmtFreqHz(metrics.lsbRangeHz[0])}, ${fmtFreqHz(metrics.usbRangeHz[1])}]`,
    },
    {
      id: 'noise-power',
      parameter: simNoiseActive ? 'Active Channel Noise Power' : 'Reference Thermal Noise Power',
      howCalculated: simNoiseActive
        ? 'Measured mean power of active channel noise & interference waveform'
        : `k · T · B_DSB at T = ${referenceTempK.toFixed(0)} K, B_DSB = ${fmtFreqHz(dsbBwHz)} (kTB)`,
      valueDisplay:
        simNoiseActive && channelNoisePowerDbm !== null
          ? fmtPowerW(channelNoisePowerW)
          : fmtPowerW(thermalNoiseDsbW),
      secondaryDisplay:
        simNoiseActive && channelNoisePowerDbm !== null
          ? `${channelNoisePowerDbm.toFixed(2)} dBm`
          : `${thermalNoiseDsbDbm.toFixed(2)} dBm`,
      notes: `N0 = ${noiseDensityN0DbmPerHz.toFixed(2)} dBm/Hz · Baseband kTW floor: ${thermalNoiseBasebandDbm.toFixed(2)} dBm`,
    },
    {
      id: 'snr-and-margin',
      parameter: 'Signal-to-Noise Ratio & Link Margin',
      howCalculated: simNoiseActive
        ? `Measured Channel SNR − ${COHERENT_DSB_REQUIRED_SNR_REF_DB.toFixed(0)} dB standard coherent DSB-SC reference`
        : `Thermal Reference SNR (P_rx / kTB_DSB) − ${COHERENT_DSB_REQUIRED_SNR_REF_DB.toFixed(0)} dB reference`,
      valueDisplay: `${evaluatedLinkSnrDb.toFixed(2)} dB SNR`,
      secondaryDisplay: `${linkMarginDb >= 0 ? '+' : ''}${linkMarginDb.toFixed(2)} dB margin (${marginStatus})`,
      notes: simNoiseActive
        ? `Coherent out SNR: ${metrics.recoveredSnrDb.toFixed(2)} dB · Costas out SNR: ${metrics.costasComparison.outputSnrDb.toFixed(2)} dB`
        : `Simulation noise is disabled; showing physical kTB_DSB margin`,
    },
  ];

  const cascade: DsbLinkCascadeStep[] = [
    {
      label: 'Transmitted DSB-SC Signal',
      shortLabel: 'TX DSB-SC',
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
      label: 'After Channel Filtering / Impairments',
      shortLabel: 'Ch. Filter',
      powerW: rxSignalPowerW,
      powerDbm: rxSignalPowerDbm,
      deltaDb: -channelFilterTiltLossDb - channelPhaseFreqImpactDb,
      kind: channelFilterTiltLossDb > 0.01 ? 'loss' : 'milestone',
    },
    {
      label: simNoiseActive ? 'Active Channel Noise' : 'Thermal Noise (B_DSB = 2W)',
      shortLabel: simNoiseActive ? 'Ch. Noise' : 'kTB_DSB',
      powerW: simNoiseActive ? channelNoisePowerW : thermalNoiseDsbW,
      powerDbm:
        simNoiseActive && channelNoisePowerDbm !== null
          ? channelNoisePowerDbm
          : thermalNoiseDsbDbm,
      deltaDb: 0,
      kind: 'noise',
    },
  ];

  return {
    linkBudget: {
      messageWaveform: params.messageWaveform,
      channelMode,
      carrierFreqHz: fc,
      carrierAmplitudeV: params.carrierAmplitude,
      messagePowerW,
      messageGainLinear,
      messageGainDb,
      carrierGainLinear,
      modulatorGainLinear,
      txOutputScaleLinear,
      txTotalGainLinear,
      txTotalGainDb,
      productModPowerW,
      txPowerW,
      txPowerDbm,
      txPowerDbw,
      carrierSuppressionDb: metrics.carrierSuppressionDb,
      usbPeakV: metrics.measuredUsbPeakV,
      lsbPeakV: metrics.measuredLsbPeakV,
      residualCarrierV: metrics.residualCarrierV,
      effectiveChannelGainLinear: channelDetail.effectiveGain,
      channelGainStageLinear,
      channelGainStageDb,
      channelFilterTiltLossDb,
      channelPhaseFreqImpactDb,
      netChannelGainLinear,
      netChannelGainDb,
      netChannelLossDb,
      channelBandwidthEnabled: Boolean(!isIdeal && params.channelBandwidthEnabled),
      channelBandwidthHz: params.channelBandwidthHz ?? dsbBwHz,
      channelFreqSelectiveEnabled: Boolean(!isIdeal && params.channelFreqSelectiveEnabled),
      channelTiltDb: isIdeal ? 0 : (params.channelFreqSelectiveTiltDb ?? 0),
      channelNotchDepthDb: isIdeal ? 0 : (params.channelFreqSelectiveNotchDepthDb ?? 0),
      channelPhaseDisturbanceDeg: isIdeal ? 0 : params.channelPhaseDisturbanceDeg,
      channelFreqOffsetHz: isIdeal ? 0 : (params.channelFreqOffsetHz ?? 0),
      rxSignalPowerW,
      rxSignalPowerDbm,
      rxSignalPowerDbw,
      rxTotalPowerW,
      rxTotalPowerDbm,
      simNoiseActive,
      awgnPowerW: channelDetail.awgnPowerW,
      thermalChannelNoisePowerW: channelDetail.thermalNoisePowerW,
      impulseNoisePowerW: channelDetail.impulsePowerW,
      interferencePowerW: channelDetail.interferencePowerW,
      channelNoisePowerW,
      channelNoisePowerDbm,
      measuredChannelSnrDb,
      messageBandwidthHz: wHz,
      dsbBandwidthHz: dsbBwHz,
      occupiedBandwidthMeasuredHz: metrics.measuredBandwidthHz,
      referenceTempK,
      noiseDensityN0WPerHz,
      noiseDensityN0DbmPerHz,
      thermalNoiseDsbW,
      thermalNoiseDsbDbm,
      thermalNoiseBasebandW,
      thermalNoiseBasebandDbm,
      thermalSnrInDsbDb,
      requiredSnrRefDb: COHERENT_DSB_REQUIRED_SNR_REF_DB,
      evaluatedLinkSnrDb,
      evaluatedSnrBasis,
      linkMarginDb,
      marginStatus,
      rows,
      cascade,
    },
    noiseFigure: {
      stages,
      totalNoiseFactor,
      totalNoiseFigureDb,
      totalCascadedGainLinear,
      totalCascadedGainDb,
      equivalentNoiseTempK,
      referenceTempK,
      channelEffectiveGainDb: g1Db,
      mixerConversionGainDb: g2Db,
      lpfPassbandGainDb: g3Db,
      lpfExcessNoiseBwRatio,
      effectiveLpfNoiseBwHz,
      agcNormalizationGainDb: g4Db,
      simNoiseActive,
      simChannelSnrDb: measuredChannelSnrDb,
      thermalReferenceInputSnrDb: thermalSnrInDsbDb,
      receiverOnlyNfDb,
      predictedOutputSnrDb,
      simRecoveredSnrDb: metrics.recoveredSnrDb,
      simRecoveredPowerW: totalRecOutPowerW,
      simRecoveredPowerDbm: wattsToDbm(totalRecOutPowerW),
      simCorrelation: metrics.correlation,
      simMseV2: metrics.mseV2,
      simRmseV: metrics.rmseV,
      simRecoveryDelayMs: metrics.coherentComparison.recoveryDelayMs,
      loAmplitudeV: loAmp,
      loPhaseErrorDeg: params.loPhaseErrorDeg,
      effectivePhaseMismatchDeg: netLoPhaseErrorDeg,
      loFreqOffsetHz: params.loFreqOffsetHz,
      phaseScaleCosPhi,
      phaseFadePenaltyDb,
      isQuadratureNull,
      lpfTypeLabel: params.lpfType === 'butterworth' ? 'Butterworth IIR' : 'FIR Blackman',
      lpfOrder: params.lpfOrder,
      lpfCutoffHz: params.lpfCutoffHz,
      agcEnabled: params.agcEnabled !== false,
      costasLockStatus: metrics.costasLockStatus,
      costasSnrDb: metrics.costasComparison.outputSnrDb,
      costasCorrelation: metrics.costasComparison.correlation,
      costasResidualFreqErrHz: metrics.costasResidualFreqErrHz,
      costasPhaseErrMod180Deg: metrics.costasPhaseErrMod180Deg,
      costasPhasePolarityDeg: metrics.costasPhasePolarityDeg,
      costasLockTimeMs: metrics.costasLockTimeMs,
    },
  };
}
