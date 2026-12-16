import { BOLTZMANN_K } from './channel';
import { applySelectableLowPass } from './dsbSc';
import { T0_REF_KELVIN, wattsToDbm } from './amRfAnalysis';
import type {
  SsbGenerationMethod,
  SsbLockStatus,
  SsbScParams,
  SsbScResult,
  SsbSideband,
} from './ssbSc';

export type SsbStageId =
  | 'channel'
  | 'coherent-mixer'
  | 'baseband-lpf'
  | 'agc-output';

export interface SsbLinkBudgetRow {
  id: string;
  parameter: string;
  howCalculated: string;
  valueDisplay: string;
  secondaryDisplay: string;
  notes: string;
}

export interface SsbLinkCascadeStep {
  label: string;
  shortLabel: string;
  powerW: number;
  powerDbm: number;
  deltaDb: number;
  kind: 'source' | 'gain' | 'loss' | 'milestone' | 'noise';
}

export interface SsbLinkBudgetSummary {
  // Active simulation mode summary
  activeSideband: SsbSideband;
  generationMethod: SsbGenerationMethod;
  channelMode: 'ideal' | 'impaired';
  carrierFreqHz: number;
  carrierAmplitudeV: number;

  // Transmitted SSB Signal
  messagePowerW: number;
  messageGainLinear: number;
  messageGainDb: number;
  txOutputGainLinear: number;
  txOutputGainDb: number;
  preOutputSsbPowerW: number;
  dsbRefPowerW: number;
  dsbRefPowerDbm: number;
  txPowerW: number;
  txPowerDbm: number;
  txPowerDbw: number;
  ssbToDsbPowerRatio: number;
  sidebandSuppressionDb: number;
  carrierSuppressionDb: number;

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

  // Occupied Bandwidth & Reference Thermal Noise
  messageBandwidthHz: number;
  ssbBandwidthHz: number;
  dsbBandwidthHz: number;
  occupiedBandwidthMeasuredHz: number;
  bandwidthSavingsPct: number;
  referenceTempK: number;
  noiseDensityN0WPerHz: number;
  noiseDensityN0DbmPerHz: number;
  thermalNoiseSsbW: number;
  thermalNoiseSsbDbm: number;
  thermalNoiseDsbW: number;
  thermalNoiseDsbDbm: number;
  thermalNoiseSavingsDb: number;
  thermalSnrInSsbDb: number;

  // Link Margin (evaluated against standard 12 dB coherent SSB recovery reference)
  requiredSnrRefDb: number;
  evaluatedLinkSnrDb: number;
  evaluatedSnrBasis: 'active-channel-snr' | 'thermal-reference';
  linkMarginDb: number;
  marginStatus: 'Acceptable' | 'Marginal' | 'Below Threshold';

  // Step-by-step display structures
  rows: SsbLinkBudgetRow[];
  cascade: SsbLinkCascadeStep[];
}

export interface SsbFriisStageResult {
  index: number;
  id: SsbStageId;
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

export interface SsbNoiseFigureSummary {
  stages: SsbFriisStageResult[];
  totalNoiseFactor: number;
  totalNoiseFigureDb: number;
  totalCascadedGainLinear: number;
  totalCascadedGainDb: number;
  equivalentNoiseTempK: number;
  referenceTempK: number;

  // Individual stage insights
  channelEffectiveGainDb: number;
  mixerConversionGainDb: number;
  mixerImageNoiseFactor: number;
  lpfPassbandGainDb: number;
  lpfExcessNoiseBwRatio: number;
  effectiveLpfNoiseBwHz: number;
  agcNormalizationGainDb: number;

  // Receiver predicted vs actual simulation SNR & quality comparison
  simNoiseActive: boolean;
  simChannelSnrDb: number;
  thermalReferenceInputSnrDb: number;
  receiverOnlyNfDb: number;
  predictedOutputSnrDb: number | null;
  simRecoveredSnrDb: number;
  simRecoveredPowerW: number;
  simRecoveredPowerDbm: number;
  simCorrelation: number;
  simAlignedCorrelation: number;
  simMseV2: number;
  simRmseV: number;
  simRecoveryDelayMs: number;

  // Coherent receiver impairments from existing simulation
  loAmplitudeV: number;
  loPhaseErrorDeg: number;
  loFreqOffsetHz: number;
  phaseMixInPhaseCos: number;
  phaseMixQuadratureSin: number;
  phaseDistortionEquivalentPenaltyDb: number;
  shiftedTone1Hz: number;
  shiftedTone2Hz: number | null;
  lpfTypeLabel: string;
  lpfOrder: number;
  lpfCutoffHz: number;
  agcEnabled: boolean;

  // Carrier recovery comparison
  carrierRecoveryLockStatus: SsbLockStatus;
  carrierRecoverySnrDb: number;
  carrierRecoveryCorrelation: number;
}

export interface SsbRfAnalysisResult {
  linkBudget: SsbLinkBudgetSummary;
  noiseFigure: SsbNoiseFigureSummary;
}

export const COHERENT_SSB_REQUIRED_SNR_REF_DB = 12.0;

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

export function computeSsbRfAnalysis(
  params: SsbScParams,
  sim: SsbScResult
): SsbRfAnalysisResult {
  const { metrics, channelDetail, txStats, channelStats, coherentStats } = sim;

  const fs = Math.max(1000, metrics.sampleRateHz);
  const nyquistHz = 0.5 * fs;
  const fc = Math.max(50, metrics.carrierFrequencyHz);
  const wHz = Math.max(10, metrics.messageBandwidthHz);
  const dsbBwHz = Math.max(20, metrics.dsbBandwidthHz);
  const channelMode = channelDetail.mode;
  const isIdeal = channelMode === 'ideal';

  // --- 1. Transmitted Signal Power & Gains (all from existing SSB-SC TX chain) ---
  const messagePowerW = Math.max(1e-18, txStats.message.meanPowerW);
  const messageGainLinear = params.messageInputGain ?? 1.0;
  const messageGainDb = 20 * Math.log10(Math.max(1e-6, Math.abs(messageGainLinear)));
  const txOutputGainLinear = params.outputGain ?? 1.0;
  const txOutputGainDb = 20 * Math.log10(Math.max(1e-6, Math.abs(txOutputGainLinear)));
  const preOutputSsbPowerW = Math.max(1e-18, txStats.preOutputSsb.meanPowerW);
  const dsbRefPowerW = Math.max(1e-18, txStats.dsbSignal.meanPowerW);
  const dsbRefPowerDbm = wattsToDbm(dsbRefPowerW);

  const txPowerW = Math.max(1e-18, txStats.transmitted.meanPowerW);
  const txPowerDbm = wattsToDbm(txPowerW);
  const txPowerDbw = wattsToDbw(txPowerW);
  const ssbToDsbPowerRatio = txPowerW / dsbRefPowerW;

  // --- 2. Channel Gain, Losses & Active Impairments (from sim.channelStats & channelDetail) ---
  const pChIn = Math.max(1e-18, channelStats.input.meanPowerW);
  const pAfterGain = Math.max(1e-18, channelStats.afterGain.meanPowerW);
  const pAfterBw = Math.max(1e-18, channelStats.afterBandwidth.meanPowerW);
  const pAfterPhase = Math.max(1e-18, channelStats.afterPhase.meanPowerW);

  const channelGainStageLinear = pAfterGain / pChIn;
  const channelGainStageDb = safeDb(channelGainStageLinear);
  const channelFilterTiltLossDb = -safeDb(pAfterBw / pAfterGain); // positive = loss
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

  // --- 3. Occupied Bandwidth & Thermal Noise (B_SSB = W vs B_DSB = 2W) ---
  const referenceTempK = Math.max(1, params.temperatureK ?? T0_REF_KELVIN);
  const noiseDensityN0WPerHz = BOLTZMANN_K * referenceTempK;
  const noiseDensityN0DbmPerHz = wattsToDbm(noiseDensityN0WPerHz);
  const thermalNoiseSsbW = noiseDensityN0WPerHz * wHz;
  const thermalNoiseSsbDbm = wattsToDbm(thermalNoiseSsbW);
  const thermalNoiseDsbW = noiseDensityN0WPerHz * dsbBwHz;
  const thermalNoiseDsbDbm = wattsToDbm(thermalNoiseDsbW);
  const thermalNoiseSavingsDb = thermalNoiseDsbDbm - thermalNoiseSsbDbm; // ~3.01 dB
  const thermalSnrInSsbDb = rxSignalPowerDbm - thermalNoiseSsbDbm;

  // --- 4. Cascaded Receiver Analysis Mapped onto Existing SSB-SC Stages ---
  // Stage 1: Communication Channel (Transmitted Signal -> Clean Received Signal)
  const g1 = Math.max(1e-12, netChannelGainLinear);
  const g1Db = safeDb(g1);
  // Passive lossy channel noise factor F1 = max(1, 1/G1); lossless/unity G1 >= 1 -> F1 = 1
  const f1 = g1 < 1 ? 1 / g1 : 1.0;
  const nf1Db = 10 * Math.log10(f1);

  // Stage 2: Coherent Product Mixer & Local Oscillator (2 * G_mult * r(t) * A'_c * cos(...))
  const loAmp = Math.max(0.1, params.loAmplitude);
  const rxMultGain = Math.max(1e-6, params.rxMultiplierGain ?? 1.0);
  // Baseband conversion gain of 2 * G_mult * A'_c * cos(wLO t) * s_RF(t) after 2fc sum rejection:
  const g2 = Math.max(1e-12, Math.pow(rxMultGain * loAmp, 2));
  const g2Db = safeDb(g2);

  // Measure opposite-sideband noise folding across coherent mixer based on active channel bandwidth limiting
  let oppositeSidebandPassRatio = 1.0;
  if (!isIdeal && params.channelBandwidthEnabled && channelDetail.responseFreqsHz.length > 0) {
    const oppLow =
      params.sideband === 'USB' ? Math.max(1, fc - wHz) : fc + Math.max(2, wHz * 0.08);
    const oppHigh =
      params.sideband === 'USB' ? Math.max(2, fc - wHz * 0.08) : fc + wHz;
    let sumOppSq = 0;
    let countOpp = 0;
    for (let k = 0; k < channelDetail.responseFreqsHz.length; k++) {
      const f = channelDetail.responseFreqsHz[k];
      if (f >= oppLow && f <= oppHigh) {
        const mag = channelDetail.responseMag[k];
        sumOppSq += mag * mag;
        countOpp++;
      }
    }
    if (countOpp > 0) {
      oppositeSidebandPassRatio = Math.min(1.0, Math.max(0.0, sumOppSq / countOpp));
    }
  }
  const f2 = 1.0 + oppositeSidebandPassRatio; // 2.00 (+3.01 dB) unfiltered double-sideband noise fold; approaches 1.0 if image band rejected
  const nf2Db = 10 * Math.log10(f2);

  // Stage 3: Baseband Low-Pass Filter (lpfType, lpfOrder, lpfCutoffHz)
  // Propagate clean received signal through exact coherent mixer + active LPF to measure real passband gain G3
  const N = sim.received.length;
  const cleanRx = channelDetail.afterPhaseSignal;
  const cleanMixed = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    cleanMixed[n] = 2 * rxMultGain * cleanRx[n] * sim.localOscillator[n];
  }
  const cleanLpf = applySelectableLowPass(
    cleanMixed,
    fs,
    params.lpfCutoffHz,
    params.lpfOrder,
    params.lpfType
  );
  const pCleanLpf = meanPower(cleanLpf);
  // Expected lossless baseband power after mixer = G2 * P_rx_sig
  const expectedBasebandPostMixerW = Math.max(1e-18, g2 * rxSignalPowerW);
  const g3 = Math.max(1e-6, Math.min(2.0, pCleanLpf / expectedBasebandPostMixerW));
  const g3Db = safeDb(g3);

  // Effective noise bandwidth ratio passed by the LPF relative to signal bandwidth W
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
      ? Math.max(20, (params.channelBandwidthHz ?? dsbBwHz) * 0.5)
      : nyquistHz;
  const effectiveLpfNoiseBwHz = Math.min(chPassHalfBwHz, lpfCutoffClamped * orderShapeFactor);
  const lpfExcessNoiseBwRatio = Math.max(1.0, effectiveLpfNoiseBwHz / wHz);
  // Filter insertion loss (1/G3 if G3 < 1) times excess noise bandwidth
  const f3 = Math.max(1.0, (g3 < 1 ? 1 / g3 : 1.0) * lpfExcessNoiseBwRatio);
  const nf3Db = 10 * Math.log10(f3);

  // Stage 4: AGC Normalization & Baseband Output Gain (agcEnabled, rxOutputGain)
  const totalLpfOutPowerW = Math.max(1e-18, coherentStats.lpf.meanPowerW);
  const totalRecOutPowerW = Math.max(1e-18, coherentStats.recovered.meanPowerW);
  const g4 = Math.max(1e-12, totalRecOutPowerW / totalLpfOutPowerW);
  const g4Db = safeDb(g4);
  // Linear digital/baseband scaling scales signal and noise together -> F4 = 1.000 (0.00 dB)
  const f4 = 1.0;
  const nf4Db = 0.0;

  // Friis Cascade Evaluation across the 4 existing stages
  const rawStageDefs: Array<{
    id: SsbStageId;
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
      stageNotes:
        oppositeSidebandPassRatio > 0.9
          ? 'Mixes both sideband bands to baseband (+3.01 dB image-band noise folding).'
          : 'Channel selectivity suppresses opposite-sideband image noise before mixing.',
    },
    {
      id: 'baseband-lpf',
      stageName: 'Baseband Low-Pass Filter',
      existingParameters: `${params.lpfType === 'butterworth' ? 'Butterworth' : 'FIR Blackman'} · Order ${params.lpfOrder} · Cutoff ${fmtFreqHz(params.lpfCutoffHz)}`,
      gainLinear: g3,
      gainDb: g3Db,
      noiseFactor: f3,
      noiseFigureDb: nf3Db,
      stageNotes:
        g3 < 0.9
          ? 'Cutoff lies below part of message spectrum, attenuating recovered signal.'
          : lpfExcessNoiseBwRatio > 1.25
            ? `Passes noise across ${fmtFreqHz(effectiveLpfNoiseBwHz)} vs ${fmtFreqHz(wHz)} message bandwidth.`
            : 'Passband well matched to message bandwidth with low excess noise.',
    },
    {
      id: 'agc-output',
      stageName: 'AGC Normalization & Output Gain',
      existingParameters: `AGC ${params.agcEnabled === false ? 'Off' : 'On'} · Output Gain ${(params.rxOutputGain ?? 1.0).toFixed(2)}×`,
      gainLinear: g4,
      gainDb: g4Db,
      noiseFactor: f4,
      noiseFigureDb: nf4Db,
      stageNotes:
        'Rescales baseband signal and noise identically; adds zero excess noise (F = 1.00).',
    },
  ];

  // First pass to compute total Friis F_total & contributions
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

  // Contribution % relative to total noise factor sum (or excess noise when F_total > 1)
  const excessSum = preliminary.reduce(
    (acc, st, i) => acc + (i === 0 ? st.friisTerm - 1.0 : st.friisTerm),
    0
  );
  const stages: SsbFriisStageResult[] = preliminary.map((st, i) => {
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

  // Predicted SNR & Simulation comparison
  // Notice: in simulations with noise enabled, channelNoisePowerW spans the channel noise bandwidth
  // (half-rate Nyquist or limited channel BW). Relating in-band SNR vs receiver NF gives clean comparison:
  const predictedOutputSnrDb = simNoiseActive
    ? measuredChannelSnrDb + 10 * Math.log10(chPassHalfBwHz / effectiveLpfNoiseBwHz) - nf2Db - safeDb(1 / Math.min(1, g3))
    : thermalSnrInSsbDb - receiverOnlyNfDb;

  const evaluatedLinkSnrDb = simNoiseActive ? measuredChannelSnrDb : thermalSnrInSsbDb;
  const evaluatedSnrBasis: 'active-channel-snr' | 'thermal-reference' = simNoiseActive
    ? 'active-channel-snr'
    : 'thermal-reference';
  const linkMarginDb = evaluatedLinkSnrDb - COHERENT_SSB_REQUIRED_SNR_REF_DB;
  const marginStatus: SsbLinkBudgetSummary['marginStatus'] =
    linkMarginDb >= 6
      ? 'Acceptable'
      : linkMarginDb >= 0
        ? 'Marginal'
        : 'Below Threshold';

  // LO Phase Error distortion calculation: cos(phi)*m(t) +/- sin(phi)*m_hat(t)
  const phiRad = (params.loPhaseErrorDeg * Math.PI) / 180;
  const phaseMixInPhaseCos = Math.cos(phiRad);
  const phaseMixQuadratureSin = Math.sin(phiRad);
  const phaseDistortionEquivalentPenaltyDb =
    Math.abs(phaseMixInPhaseCos) > 1e-6
      ? -20 * Math.log10(Math.abs(phaseMixInPhaseCos))
      : 60;

  // --- 5. Step-by-Step Link Budget Rows & Cascade Plot Data ---
  const rows: SsbLinkBudgetRow[] = [
    {
      id: 'message-power',
      parameter: 'Baseband Message Power',
      howCalculated: `Mean squared amplitude of m(t) (${params.messageWaveform}, W = ${fmtFreqHz(wHz)}) with input gain ${messageGainLinear.toFixed(2)}×`,
      valueDisplay: fmtPowerW(messagePowerW),
      secondaryDisplay: `${wattsToDbm(messagePowerW).toFixed(2)} dBm`,
      notes: `Message input gain: ${messageGainDb >= 0 ? '+' : ''}${messageGainDb.toFixed(2)} dB`,
    },
    {
      id: 'tx-ssb-power',
      parameter: 'Transmitted SSB Signal Power',
      howCalculated: `Measured mean power of transmitted ${params.sideband} (${params.method === 'filtering' ? 'Filter' : 'Phase-Shift'}) waveform at fc = ${fmtFreqHz(fc)}`,
      valueDisplay: fmtPowerW(txPowerW),
      secondaryDisplay: `${txPowerDbm.toFixed(2)} dBm (${txPowerDbw.toFixed(2)} dBW)`,
      notes: `${(ssbToDsbPowerRatio * 100).toFixed(1)}% of DSB-SC power (${fmtPowerW(dsbRefPowerW)}) · TX out gain ${txOutputGainDb >= 0 ? '+' : ''}${txOutputGainDb.toFixed(2)} dB`,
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
      howCalculated: 'Measured clean signal power arriving after all active channel gains, filtering, and impairments',
      valueDisplay: fmtPowerW(rxSignalPowerW),
      secondaryDisplay: `${rxSignalPowerDbm.toFixed(2)} dBm (${rxSignalPowerDbw.toFixed(2)} dBW)`,
      notes: simNoiseActive
        ? `Total received (signal + noise): ${fmtPowerW(rxTotalPowerW)} (${rxTotalPowerDbm.toFixed(2)} dBm)`
        : 'Clean channel (no additive noise active)',
    },
    {
      id: 'occupied-bandwidth',
      parameter: 'Occupied SSB Bandwidth',
      howCalculated: `Single-sideband occupancy B_SSB = W (${fmtFreqHz(wHz)}) vs DSB-SC B_DSB = 2W (${fmtFreqHz(dsbBwHz)})`,
      valueDisplay: fmtFreqHz(wHz),
      secondaryDisplay: `${metrics.bandwidthReductionPct.toFixed(0)}% bandwidth saved`,
      notes: `5% threshold spectral occupancy: ${fmtFreqHz(metrics.occupiedBandwidthHz)}`,
    },
    {
      id: 'noise-power',
      parameter: simNoiseActive ? 'Active Channel Noise Power' : 'Reference Thermal Noise Power',
      howCalculated: simNoiseActive
        ? 'Measured mean power of active channel noise & interference waveform'
        : `k · T · B_SSB at T = ${referenceTempK.toFixed(0)} K, B_SSB = ${fmtFreqHz(wHz)} (kTB)`,
      valueDisplay: simNoiseActive && channelNoisePowerDbm !== null
        ? fmtPowerW(channelNoisePowerW)
        : fmtPowerW(thermalNoiseSsbW),
      secondaryDisplay: simNoiseActive && channelNoisePowerDbm !== null
        ? `${channelNoisePowerDbm.toFixed(2)} dBm`
        : `${thermalNoiseSsbDbm.toFixed(2)} dBm`,
      notes: `${thermalNoiseSavingsDb.toFixed(2)} dB lower thermal noise floor than DSB-SC (${thermalNoiseDsbDbm.toFixed(2)} dBm) · N0 = ${noiseDensityN0DbmPerHz.toFixed(2)} dBm/Hz`,
    },
    {
      id: 'snr-and-margin',
      parameter: 'Signal-to-Noise Ratio & Link Margin',
      howCalculated: simNoiseActive
        ? `Measured Channel SNR − ${COHERENT_SSB_REQUIRED_SNR_REF_DB.toFixed(0)} dB standard coherent SSB reference`
        : `Thermal Reference SNR (P_rx / kTB_SSB) − ${COHERENT_SSB_REQUIRED_SNR_REF_DB.toFixed(0)} dB reference`,
      valueDisplay: `${evaluatedLinkSnrDb.toFixed(2)} dB SNR`,
      secondaryDisplay: `${linkMarginDb >= 0 ? '+' : ''}${linkMarginDb.toFixed(2)} dB margin (${marginStatus})`,
      notes: simNoiseActive
        ? `Baseband recovery achieves ${metrics.recoveredSnrDb.toFixed(2)} dB output SNR (ρ = ${metrics.correlation.toFixed(3)})`
        : `Simulation noise is disabled; showing physical kTB_SSB margin`,
    },
  ];

  const cascade: SsbLinkCascadeStep[] = [
    {
      label: 'Transmitted SSB Signal',
      shortLabel: 'TX SSB',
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
      label: simNoiseActive ? 'Active Channel Noise' : 'Thermal Noise (B_SSB = W)',
      shortLabel: simNoiseActive ? 'Ch. Noise' : 'kTB_SSB',
      powerW: simNoiseActive ? channelNoisePowerW : thermalNoiseSsbW,
      powerDbm:
        simNoiseActive && channelNoisePowerDbm !== null
          ? channelNoisePowerDbm
          : thermalNoiseSsbDbm,
      deltaDb: 0,
      kind: 'noise',
    },
  ];

  return {
    linkBudget: {
      activeSideband: params.sideband,
      generationMethod: params.method,
      channelMode,
      carrierFreqHz: fc,
      carrierAmplitudeV: params.carrierAmplitude,
      messagePowerW,
      messageGainLinear,
      messageGainDb,
      txOutputGainLinear,
      txOutputGainDb,
      preOutputSsbPowerW,
      dsbRefPowerW,
      dsbRefPowerDbm,
      txPowerW,
      txPowerDbm,
      txPowerDbw,
      ssbToDsbPowerRatio,
      sidebandSuppressionDb: metrics.sidebandSuppressionDb,
      carrierSuppressionDb: metrics.carrierSuppressionDb,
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
      ssbBandwidthHz: wHz,
      dsbBandwidthHz: dsbBwHz,
      occupiedBandwidthMeasuredHz: metrics.occupiedBandwidthHz,
      bandwidthSavingsPct: metrics.bandwidthReductionPct,
      referenceTempK,
      noiseDensityN0WPerHz,
      noiseDensityN0DbmPerHz,
      thermalNoiseSsbW,
      thermalNoiseSsbDbm,
      thermalNoiseDsbW,
      thermalNoiseDsbDbm,
      thermalNoiseSavingsDb,
      thermalSnrInSsbDb,
      requiredSnrRefDb: COHERENT_SSB_REQUIRED_SNR_REF_DB,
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
      mixerImageNoiseFactor: f2,
      lpfPassbandGainDb: g3Db,
      lpfExcessNoiseBwRatio,
      effectiveLpfNoiseBwHz,
      agcNormalizationGainDb: g4Db,
      simNoiseActive,
      simChannelSnrDb: measuredChannelSnrDb,
      thermalReferenceInputSnrDb: thermalSnrInSsbDb,
      receiverOnlyNfDb,
      predictedOutputSnrDb,
      simRecoveredSnrDb: metrics.recoveredSnrDb,
      simRecoveredPowerW: totalRecOutPowerW,
      simRecoveredPowerDbm: wattsToDbm(totalRecOutPowerW),
      simCorrelation: metrics.correlation,
      simAlignedCorrelation: metrics.alignedCorrelation,
      simMseV2: metrics.mseV2,
      simRmseV: metrics.rmseV,
      simRecoveryDelayMs: metrics.recoveryDelayMs,
      loAmplitudeV: loAmp,
      loPhaseErrorDeg: params.loPhaseErrorDeg,
      loFreqOffsetHz: params.loFreqOffsetHz,
      phaseMixInPhaseCos,
      phaseMixQuadratureSin,
      phaseDistortionEquivalentPenaltyDb,
      shiftedTone1Hz: metrics.shiftedTone1Hz,
      shiftedTone2Hz: metrics.shiftedTone2Hz,
      lpfTypeLabel: params.lpfType === 'butterworth' ? 'Butterworth IIR' : 'FIR Blackman',
      lpfOrder: params.lpfOrder,
      lpfCutoffHz: params.lpfCutoffHz,
      agcEnabled: params.agcEnabled !== false,
      carrierRecoveryLockStatus: sim.carrierRecoveryStage.diagnostics.lockStatus,
      carrierRecoverySnrDb: sim.carrierRecoveryStage.metrics.outputSnrDb,
      carrierRecoveryCorrelation: sim.carrierRecoveryStage.metrics.correlation,
    },
  };
}
