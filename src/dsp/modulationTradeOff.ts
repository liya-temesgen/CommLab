import {
  SCHEME_META,
  type ComparisonCarrierConfig,
  type ComparisonChannelConfig,
  type ComparisonExperimentResult,
  type ComparisonSchemeParams,
  type ModulationSchemeId,
  type SharedMessageConfig,
  type TechniqueComparisonResult,
} from './modulationComparison';
import type { ReceiverArchitectureMode } from './compareSuperhet';

export type ComplexityLevel = 'Low' | 'Medium' | 'High';

export interface ModulationTradeOffRow {
  schemeId: ModulationSchemeId;
  schemeName: string;
  color: string;
  isActive: boolean;
  // 1. Modulation Scheme details
  activeModeTag: string;
  // 2. Theoretical Bandwidth
  theoreticalBwHz: number;
  theoreticalBwText: string;
  theoreticalBwFormula: string;
  // 3. Measured Bandwidth (null if scheme is inactive in simulator)
  measuredBwHz: number | null;
  measuredBwText: string;
  // 4. Transmitted Power
  measuredTxPowerW: number | null;
  measuredTxPowerText: string;
  theoreticalPowerFormula: string;
  // 5. Power Efficiency
  powerEfficiencyBadge: string;
  powerEfficiencyDetail: string;
  // 6. Receiver Complexity
  complexityLevel: ComplexityLevel;
  complexityExplanation: string;
  // 7. Output SNR (null if inactive)
  outputSnrDb: number | null;
  outputSnrText: string;
  snrGainText: string;
  // 8. Noise Immunity
  noiseImmunitySummary: string;
  noiseImmunityDetail: string;
}

export interface EngineeringInterpretation {
  bestBandwidthEfficiency: { schemeLabel: string; summary: string };
  bestMeasuredOutputSnr: { schemeLabel: string; summary: string };
  lowestTransmittedPower: { schemeLabel: string; summary: string };
  simplestReceiver: { schemeLabel: string; summary: string };
  bestOverallTradeOff: { schemeLabel: string; summary: string };
  generalPrinciple: string;
}

export interface ModulationTradeOffSummary {
  rows: ModulationTradeOffRow[];
  interpretation: EngineeringInterpretation;
  fftDfHz: number | null;
}

const ALL_SCHEMES: ModulationSchemeId[] = ['am', 'dsb', 'ssb', 'fm', 'pm'];

function computePmPeakFreqDevHz(
  samples: Float64Array,
  fs: number,
  kp: number
): number {
  if (samples.length < 2 || fs <= 0) return 0;
  let maxSlope = 0;
  for (let i = 1; i < samples.length; i++) {
    const slope = Math.abs(samples[i] - samples[i - 1]) * fs;
    if (slope > maxSlope) maxSlope = slope;
  }
  return (kp / (2 * Math.PI)) * maxSlope;
}

function complexityRank(level: ComplexityLevel): number {
  switch (level) {
    case 'Low':
      return 1;
    case 'Medium':
      return 2;
    case 'High':
      return 3;
  }
}

export function buildModulationTradeOffSummary(input: {
  experiment: ComparisonExperimentResult;
  messageConfig: SharedMessageConfig;
  carrier: ComparisonCarrierConfig;
  schemeParams: ComparisonSchemeParams;
  channel: ComparisonChannelConfig;
  receiverArchitecture: ReceiverArchitectureMode;
}): ModulationTradeOffSummary {
  const {
    experiment,
    messageConfig,
    carrier,
    schemeParams,
    channel,
    receiverArchitecture,
  } = input;

  const { sharedMessage, results } = experiment;
  const resultMap = new Map<ModulationSchemeId, TechniqueComparisonResult>();
  for (const r of results) {
    resultMap.set(r.id, r);
  }

  const W = sharedMessage.bandwidthHz;
  const Am = sharedMessage.peakAmplitudeV;
  const Ac = Math.max(0.2, carrier.carrierAmplitude);
  const normMsgPowerRatio =
    Am > 1e-9 ? Math.min(1, sharedMessage.powerW / (Am * Am)) : 0.5;
  const superhetActive = receiverArchitecture === 'superheterodyne';
  const superhetSuffix = superhetActive ? ' + Superhet IF front-end' : '';

  const rows: ModulationTradeOffRow[] = ALL_SCHEMES.map((schemeId) => {
    const res = resultMap.get(schemeId) ?? null;
    const meta = SCHEME_META[schemeId];
    const isActive = res !== null;

    if (schemeId === 'am') {
      const mu = Math.max(0.1, Math.min(1.8, schemeParams.am.modulationIndex));
      const useCoherent = schemeParams.am.demodulator === 'coherent';
      const theoBw = res?.metrics.theoreticalBandwidthHz ?? 2 * W;
      const effPct =
        ((mu * mu * normMsgPowerRatio) / (1 + mu * mu * normMsgPowerRatio)) * 100;
      const carrierPct = 100 - effPct;
      const theoPowerW = (Ac * Ac * (1 + mu * mu * normMsgPowerRatio)) / 2;

      const complexityLevel: ComplexityLevel = useCoherent ? 'Medium' : 'Low';
      const complexityExplanation = useCoherent
        ? `Product mixer + LPF requiring synchronized LO${superhetSuffix}`
        : `Simple diode + RC envelope detector (no LO needed)${superhetSuffix}`;

      let noiseImmunitySummary = 'Low — AM noise adds directly';
      let noiseImmunityDetail =
        'Vulnerable to amplitude noise & fading; envelope detection tracks noise linearly with no wideband gain';
      if (mu > 1.02 && !useCoherent) {
        noiseImmunitySummary = 'Degraded (μ > 1 over-mod)';
        noiseImmunityDetail =
          'Envelope clipping distorts peaks in addition to direct AM noise sensitivity (phase noise ignored by diode)';
      } else if (useCoherent) {
        noiseImmunitySummary = 'Moderate — rejects quad noise';
        noiseImmunityDetail =
          'Coherent LO cancels quadrature noise component, though in-phase amplitude noise still passes linearly';
      }

      return {
        schemeId,
        schemeName: meta.shortName,
        color: meta.color,
        isActive,
        activeModeTag: `μ=${mu.toFixed(2)} · ${useCoherent ? 'Coherent' : 'Envelope'}`,
        theoreticalBwHz: theoBw,
        theoreticalBwText: `${theoBw.toFixed(0)} Hz`,
        theoreticalBwFormula: `2W = 2×${W.toFixed(0)}`,
        measuredBwHz: res ? res.metrics.measuredBandwidthHz : null,
        measuredBwText: res ? `${res.metrics.measuredBandwidthHz.toFixed(0)} Hz` : '—',
        measuredTxPowerW: res ? res.metrics.transmittedPowerW : null,
        measuredTxPowerText: res ? `${res.metrics.transmittedPowerW.toFixed(3)} W` : '—',
        theoreticalPowerFormula: `Theory ~${theoPowerW.toFixed(3)} W (Pc+Psb)`,
        powerEfficiencyBadge: `${effPct.toFixed(1)}% useful`,
        powerEfficiencyDetail: `${carrierPct.toFixed(1)}% spent on carrier wave; ${effPct.toFixed(1)}% in message sidebands`,
        complexityLevel,
        complexityExplanation,
        outputSnrDb: res ? res.metrics.outputSnrDb : null,
        outputSnrText: res ? `${res.metrics.outputSnrDb.toFixed(1)} dB` : '—',
        snrGainText:
          res && res.metrics.snrGainDb !== null
            ? `${res.metrics.snrGainDb >= 0 ? '+' : ''}${res.metrics.snrGainDb.toFixed(1)} dB vs ch`
            : res
              ? 'Clean channel'
              : 'Inactive',
        noiseImmunitySummary,
        noiseImmunityDetail,
      };
    }

    if (schemeId === 'dsb') {
      const loPhaseErr = schemeParams.dsb.loPhaseErrorDeg;
      const loFreqOff = schemeParams.dsb.loFreqOffsetHz ?? 0;
      const theoBw = res?.metrics.theoreticalBandwidthHz ?? 2 * W;
      const theoPowerW = (Ac * Ac * sharedMessage.powerW) / 2;

      const complexityLevel: ComplexityLevel = superhetActive ? 'Medium' : 'Medium';
      const complexityExplanation = `Coherent product detector + carrier/LO phase recovery (Costas)${superhetSuffix}`;

      const hasLoErr = Math.abs(loPhaseErr) > 1 || Math.abs(loFreqOff) > 0.2;
      const noiseImmunitySummary = hasLoErr
        ? 'Degraded by LO mismatch'
        : 'Linear coherent (quad-reject)';
      const noiseImmunityDetail = hasLoErr
        ? `LO offset (Δφ=${loPhaseErr.toFixed(0)}°, Δf=${loFreqOff.toFixed(1)} Hz) attenuates/beats signal; no AM-noise rejection`
        : 'In-phase LO rejects quadrature noise (~3 dB linear gain), but amplitude noise still adds linearly';

      return {
        schemeId,
        schemeName: meta.shortName,
        color: meta.color,
        isActive,
        activeModeTag: `Δφ=${loPhaseErr.toFixed(0)}°`,
        theoreticalBwHz: theoBw,
        theoreticalBwText: `${theoBw.toFixed(0)} Hz`,
        theoreticalBwFormula: `2W = 2×${W.toFixed(0)}`,
        measuredBwHz: res ? res.metrics.measuredBandwidthHz : null,
        measuredBwText: res ? `${res.metrics.measuredBandwidthHz.toFixed(0)} Hz` : '—',
        measuredTxPowerW: res ? res.metrics.transmittedPowerW : null,
        measuredTxPowerText: res ? `${res.metrics.transmittedPowerW.toFixed(3)} W` : '—',
        theoreticalPowerFormula: `Theory ~${theoPowerW.toFixed(3)} W`,
        powerEfficiencyBadge: '100% useful',
        powerEfficiencyDetail: 'Carrier suppressed: 100% of TX power carries USB + LSB sidebands',
        complexityLevel,
        complexityExplanation,
        outputSnrDb: res ? res.metrics.outputSnrDb : null,
        outputSnrText: res ? `${res.metrics.outputSnrDb.toFixed(1)} dB` : '—',
        snrGainText:
          res && res.metrics.snrGainDb !== null
            ? `${res.metrics.snrGainDb >= 0 ? '+' : ''}${res.metrics.snrGainDb.toFixed(1)} dB vs ch`
            : res
              ? 'Clean channel'
              : 'Inactive',
        noiseImmunitySummary,
        noiseImmunityDetail,
      };
    }

    if (schemeId === 'ssb') {
      const sb = schemeParams.ssb.sideband;
      const methodLabel = schemeParams.ssb.method === 'phase-shift' ? 'Hilbert' : 'BPF';
      const loPhaseErr = schemeParams.ssb.loPhaseErrorDeg ?? 0;
      const loFreqOff = schemeParams.ssb.loFreqOffsetHz ?? 0;
      const theoBw = res?.metrics.theoreticalBandwidthHz ?? W;
      const theoPowerW = (Ac * Ac * sharedMessage.powerW) / 4;

      const complexityLevel: ComplexityLevel = 'High';
      const complexityExplanation = `${methodLabel} single-sideband TX + tight coherent LO sync${superhetSuffix}`;

      const hasLoErr = Math.abs(loPhaseErr) > 1 || Math.abs(loFreqOff) > 0.2;
      const noiseImmunitySummary = hasLoErr
        ? 'Linear · sensitive to LO error'
        : 'Linear · narrowband (B=W)';
      const noiseImmunityDetail = hasLoErr
        ? `No AM-noise rejection; LO Δφ/Δf causes Hilbert quadrature phase distortion or frequency shift`
        : 'Halves RF noise passband (W vs 2W) with no threshold cliff, but sensitive to amplitude noise & LO drift';

      return {
        schemeId,
        schemeName: meta.shortName,
        color: meta.color,
        isActive,
        activeModeTag: `${sb} · ${methodLabel}`,
        theoreticalBwHz: theoBw,
        theoreticalBwText: `${theoBw.toFixed(0)} Hz`,
        theoreticalBwFormula: `W = ${W.toFixed(0)} (50% saved)`,
        measuredBwHz: res ? res.metrics.measuredBandwidthHz : null,
        measuredBwText: res ? `${res.metrics.measuredBandwidthHz.toFixed(0)} Hz` : '—',
        measuredTxPowerW: res ? res.metrics.transmittedPowerW : null,
        measuredTxPowerText: res ? `${res.metrics.transmittedPowerW.toFixed(3)} W` : '—',
        theoreticalPowerFormula: `Theory ~${theoPowerW.toFixed(3)} W`,
        powerEfficiencyBadge: '100% in 1 SB',
        powerEfficiencyDetail: `Carrier & ${sb === 'USB' ? 'LSB' : 'USB'} suppressed: all TX power sits in 1 sideband`,
        complexityLevel,
        complexityExplanation,
        outputSnrDb: res ? res.metrics.outputSnrDb : null,
        outputSnrText: res ? `${res.metrics.outputSnrDb.toFixed(1)} dB` : '—',
        snrGainText:
          res && res.metrics.snrGainDb !== null
            ? `${res.metrics.snrGainDb >= 0 ? '+' : ''}${res.metrics.snrGainDb.toFixed(1)} dB vs ch`
            : res
              ? 'Clean channel'
              : 'Inactive',
        noiseImmunitySummary,
        noiseImmunityDetail,
      };
    }

    if (schemeId === 'fm') {
      const kf = Math.max(5, schemeParams.fm.kf);
      const peakDeltaF = res?.diagnostics?.peakFreqDevHz ?? kf * Am;
      const theoBw = res?.metrics.theoreticalBandwidthHz ?? 2 * (peakDeltaF + W);
      const theoPowerW = (Ac * Ac) / 2;
      const betaEff =
        res?.diagnostics?.beta ??
        (messageConfig.type === 'sinusoid'
          ? peakDeltaF / Math.max(1, messageConfig.frequencyHz)
          : peakDeltaF / Math.max(1, W));
      const isPll = schemeParams.fm.detector === 'pll';
      const emphOn =
        Boolean(schemeParams.fm.preEmphasisEnabled) ||
        Boolean(schemeParams.fm.deEmphasisEnabled);
      const pllUnlocked = isPll && res?.diagnostics?.pllLocked === false;
      const thresholdActive =
        res?.diagnostics?.fmThresholdActive ?? (channel.noiseEnabled && channel.snrDb < 10);

      const complexityLevel: ComplexityLevel = isPll || superhetActive ? 'High' : 'Medium';
      const complexityExplanation = isPll
        ? `Amplitude limiter + Type-2 PLL frequency tracker${emphOn ? ' + De-Emphasis' : ''}${superhetSuffix}`
        : `Amplitude limiter + ${schemeParams.fm.detector} frequency discriminator${emphOn ? ' + De-Emphasis' : ''}${superhetSuffix}`;

      let noiseImmunitySummary =
        betaEff >= 1
          ? 'AM rejected · Wideband FM gain'
          : 'AM rejected · Narrowband (D<1)';
      let noiseImmunityDetail =
        'Limiter rejects amplitude noise; sensitive to phase/freq noise (parabolic f² PSD, reduced by de-emphasis)';
      if (pllUnlocked) {
        noiseImmunitySummary = 'PLL unlocked / cycle slips';
        noiseImmunityDetail =
          'Amplitude noise rejected by limiter, but excessive Δf or narrow loop BW broke PLL tracking lock';
      } else if (thresholdActive) {
        noiseImmunitySummary = 'Below FM threshold (<10 dB)';
        noiseImmunityDetail =
          'Limiter rejects AM noise, but low-CNR phase-noise spikes (“threshold clicks”) degrade output SNR sharply';
      } else if (!channel.noiseEnabled) {
        noiseImmunitySummary = 'Clean · AM-invariant envelope';
        noiseImmunityDetail =
          'Rejects amplitude variations via limiter; clean fidelity bounded by discriminator/LPF & PLL tracking error';
      }

      return {
        schemeId,
        schemeName: meta.shortName,
        color: meta.color,
        isActive,
        activeModeTag: `kf=${kf.toFixed(0)} · β=${betaEff.toFixed(2)}`,
        theoreticalBwHz: theoBw,
        theoreticalBwText: `${theoBw.toFixed(0)} Hz`,
        theoreticalBwFormula: `2(Δf+W), Δf=${peakDeltaF.toFixed(0)}`,
        measuredBwHz: res ? res.metrics.measuredBandwidthHz : null,
        measuredBwText: res ? `${res.metrics.measuredBandwidthHz.toFixed(0)} Hz` : '—',
        measuredTxPowerW: res ? res.metrics.transmittedPowerW : null,
        measuredTxPowerText: res ? `${res.metrics.transmittedPowerW.toFixed(3)} W` : '—',
        theoreticalPowerFormula: `Const Ac²/2 = ${theoPowerW.toFixed(3)} W`,
        powerEfficiencyBadge: 'Constant envelope',
        powerEfficiencyDetail:
          'Fixed Ac²/2 TX power regardless of m(t) amplitude; allows saturated nonlinear RF PAs (Jn sideband split)',
        complexityLevel,
        complexityExplanation,
        outputSnrDb: res ? res.metrics.outputSnrDb : null,
        outputSnrText: res ? `${res.metrics.outputSnrDb.toFixed(1)} dB` : '—',
        snrGainText:
          res && res.metrics.snrGainDb !== null
            ? `${res.metrics.snrGainDb >= 0 ? '+' : ''}${res.metrics.snrGainDb.toFixed(1)} dB vs ch`
            : res
              ? 'Clean channel'
              : 'Inactive',
        noiseImmunitySummary,
        noiseImmunityDetail,
      };
    }

    // PM
    const kp = Math.max(0.1, schemeParams.pm.kp);
    const estPmDeltaF =
      res?.diagnostics?.peakFreqDevHz ??
      computePmPeakFreqDevHz(sharedMessage.samples, sharedMessage.fs, kp);
    const theoBw = res?.metrics.theoreticalBandwidthHz ?? 2 * (estPmDeltaF + W);
    const theoPowerW = (Ac * Ac) / 2;
    const useFreqInt = schemeParams.pm.demodulator === 'freq-int';
    const pllUnlocked = !useFreqInt && res?.diagnostics?.pllLocked === false;
    const phaseEstErr = schemeParams.pm.phaseEstimationErrorDeg ?? 0;

    const complexityLevel: ComplexityLevel = 'High';
    const complexityExplanation = useFreqInt
      ? `Limiter + freq discriminator + integrator${superhetSuffix}`
      : `Limiter + Type-2 PLL phase tracker requiring phase reference${superhetSuffix}`;

    let noiseImmunitySummary = 'AM rejected · Phase-noise sensitive';
    let noiseImmunityDetail =
      'Limiter rejects amplitude noise; flat baseband phase-noise PSD (unlike FM f²), sensitive to phase ref offset/wrapping';
    if (pllUnlocked) {
      noiseImmunitySummary = 'PLL unlock / phase slip';
      noiseImmunityDetail =
        'Amplitude noise is suppressed by the limiter, but steep phase slopes exceeded PLL tracking range';
    } else if (Math.abs(phaseEstErr) > 5) {
      noiseImmunitySummary = `Phase bias (Δθ=${phaseEstErr.toFixed(0)}°)`;
      noiseImmunityDetail =
        'Amplitude noise rejected, but static phase-estimation offset shifts recovered baseline & risks ±π wrapping';
    }

    return {
      schemeId,
      schemeName: meta.shortName,
      color: meta.color,
      isActive,
      activeModeTag: `kp=${kp.toFixed(1)} rad/V · ${useFreqInt ? 'Freq+Int' : 'PLL'}`,
      theoreticalBwHz: theoBw,
      theoreticalBwText: `${theoBw.toFixed(0)} Hz`,
      theoreticalBwFormula: `2(Δf_PM+W), Δf=${estPmDeltaF.toFixed(0)}`,
      measuredBwHz: res ? res.metrics.measuredBandwidthHz : null,
      measuredBwText: res ? `${res.metrics.measuredBandwidthHz.toFixed(0)} Hz` : '—',
      measuredTxPowerW: res ? res.metrics.transmittedPowerW : null,
      measuredTxPowerText: res ? `${res.metrics.transmittedPowerW.toFixed(3)} W` : '—',
      theoreticalPowerFormula: `Const Ac²/2 = ${theoPowerW.toFixed(3)} W`,
      powerEfficiencyBadge: 'Constant envelope',
      powerEfficiencyDetail:
        'Fixed Ac²/2 envelope suited for efficient nonlinear PAs; phase modulation splits power across carrier & Jn(βp) sidebands',
      complexityLevel,
      complexityExplanation,
      outputSnrDb: res ? res.metrics.outputSnrDb : null,
      outputSnrText: res ? `${res.metrics.outputSnrDb.toFixed(1)} dB` : '—',
      snrGainText:
        res && res.metrics.snrGainDb !== null
          ? `${res.metrics.snrGainDb >= 0 ? '+' : ''}${res.metrics.snrGainDb.toFixed(1)} dB vs ch`
          : res
            ? 'Clean channel'
            : 'Inactive',
      noiseImmunitySummary,
      noiseImmunityDetail,
    };
  });

  // Dynamic Engineering Interpretation (computed strictly from active/current data)
  const activeRows = rows.filter((r) => r.isActive);

  // 1. Best bandwidth efficiency
  const bwRow =
    (activeRows.length > 0 ? activeRows : rows).reduce((best, cur) =>
      cur.theoreticalBwHz < best.theoreticalBwHz ? cur : best
    );
  const measBwBestRow = activeRows
    .filter((r) => r.measuredBwHz !== null)
    .reduce<ModulationTradeOffRow | null>(
      (best, cur) =>
        best === null || (cur.measuredBwHz ?? Infinity) < (best.measuredBwHz ?? Infinity)
          ? cur
          : best,
      null
    );
  const bestBandwidthSummary =
    measBwBestRow && measBwBestRow.schemeId !== bwRow.schemeId
      ? `${bwRow.schemeName} has the narrowest theoretical RF footprint (${bwRow.theoreticalBwText} = W, half of AM/DSB-SC), while ${measBwBestRow.schemeName} measured ${measBwBestRow.measuredBwText} under the FFT threshold.`
      : `${bwRow.schemeName} achieves the highest spectral efficiency at ${bwRow.theoreticalBwText} theoretical${
          bwRow.measuredBwText !== '—' ? ` (${bwRow.measuredBwText} measured)` : ''
        }, cutting occupied bandwidth in half relative to AM/DSB-SC (2W = ${(2 * W).toFixed(0)} Hz).`;

  // 2. Best measured output SNR
  const snrRows = activeRows.filter((r) => r.outputSnrDb !== null);
  const bestSnrRow =
    snrRows.length > 0
      ? snrRows.reduce((best, cur) =>
          (cur.outputSnrDb ?? -Infinity) > (best.outputSnrDb ?? -Infinity) ? cur : best
        )
      : null;

  let bestSnrSummary = 'Enable at least one modulation scheme to measure Output SNR.';
  if (bestSnrRow && bestSnrRow.outputSnrDb !== null) {
    const sorted = [...snrRows].sort((a, b) => (b.outputSnrDb ?? -99) - (a.outputSnrDb ?? -99));
    const runnerUp = sorted[1];
    const gapText =
      runnerUp && runnerUp.outputSnrDb !== null
        ? ` (+${(bestSnrRow.outputSnrDb - runnerUp.outputSnrDb).toFixed(1)} dB ahead of ${runnerUp.schemeName} at ${runnerUp.outputSnrText})`
        : '';
    const whyText = !channel.noiseEnabled
      ? 'Under noise-free conditions, linear filtering & PLL tracking accuracy dominate over wideband noise gain.'
      : channel.snrDb < 10 && (bestSnrRow.schemeId === 'dsb' || bestSnrRow.schemeId === 'ssb')
        ? `At low channel SNR (${channel.snrDb.toFixed(0)} dB), coherent linear detection avoids the FM threshold cliff.`
        : bestSnrRow.schemeId === 'fm' || bestSnrRow.schemeId === 'pm'
          ? `Above threshold at ${channel.snrDb.toFixed(0)} dB channel SNR, angle modulation exchanges ${bestSnrRow.theoreticalBwText} RF bandwidth for processing gain.`
          : `At ${channel.snrDb.toFixed(0)} dB channel SNR, its demodulator achieves the cleanest waveform recovery (${bestSnrRow.snrGainText}).`;
    bestSnrSummary = `${bestSnrRow.schemeName} leads with ${bestSnrRow.outputSnrText}${gapText}. ${whyText}`;
  }

  // 3. Lowest transmitted power
  const txPowerRows = activeRows.filter((r) => r.measuredTxPowerW !== null);
  const lowestPowerRow =
    txPowerRows.length > 0
      ? txPowerRows.reduce((best, cur) =>
          (cur.measuredTxPowerW ?? Infinity) < (best.measuredTxPowerW ?? Infinity) ? cur : best
        )
      : null;

  const lowestPowerSummary = lowestPowerRow
    ? `${lowestPowerRow.schemeName} uses the least RF transmit power at ${lowestPowerRow.measuredTxPowerText} (${lowestPowerRow.powerEfficiencyBadge}: ${lowestPowerRow.powerEfficiencyDetail.toLowerCase()}).`
    : 'Run any modulation scheme to measure transmitted RF power.';

  // 4. Simplest receiver
  const candidateRows = activeRows.length > 0 ? activeRows : rows;
  const simplestRow = candidateRows.reduce((best, cur) =>
    complexityRank(cur.complexityLevel) < complexityRank(best.complexityLevel) ? cur : best
  );
  const amRow = rows.find((r) => r.schemeId === 'am');
  const simplestSummary =
    simplestRow.schemeId === 'am' && simplestRow.complexityLevel === 'Low'
      ? `Conventional AM (${simplestRow.complexityLevel}) requires only a diode + RC envelope detector and LPF without local oscillator synchronization${
          schemeParams.am.modulationIndex > 1
            ? ' (note: current μ > 1 causes envelope clipping unless switched to Coherent)'
            : ''
        }.`
      : `${simplestRow.schemeName} (${simplestRow.complexityLevel}) is simplest among active setups: ${simplestRow.complexityExplanation}${
          amRow && !amRow.isActive && schemeParams.am.demodulator !== 'coherent'
            ? ' (Envelope AM is Low complexity when enabled).'
            : ''
        }.`;

  // 5. Best overall trade-off under current simulation conditions
  let bestTradeOffLabel = 'Context-Dependent';
  let bestTradeOffSummary =
    'Select active modulation schemes to evaluate the combined bandwidth, power, SNR, and complexity trade-off.';

  if (activeRows.length > 0) {
    const scored = activeRows.map((r) => {
      const snrScore = r.outputSnrDb ?? 0;
      const bwPenalty = 6 * Math.log2(Math.max(1, r.theoreticalBwHz / Math.max(5, W)));
      const effBonus =
        r.schemeId === 'dsb' || r.schemeId === 'ssb'
          ? 2.5
          : r.schemeId === 'fm' || r.schemeId === 'pm'
            ? 1.5
            : -2.0;
      const compPenalty =
        r.complexityLevel === 'Low' ? 0 : r.complexityLevel === 'Medium' ? 1.5 : 3.0;
      const total = snrScore - bwPenalty + effBonus - compPenalty;
      return { row: r, total };
    });
    scored.sort((a, b) => b.total - a.total);
    const winner = scored[0].row;
    bestTradeOffLabel = winner.schemeName;

    if (winner.schemeId === 'ssb') {
      bestTradeOffSummary = `SSB-SC offers the strongest overall balance right now: narrowest bandwidth (${winner.theoreticalBwText}), 100% sideband power efficiency, and ${winner.outputSnrText} Output SNR, trading off higher coherent/Hilbert receiver complexity.`;
    } else if (winner.schemeId === 'dsb') {
      bestTradeOffSummary = `DSB-SC balances high Output SNR (${winner.outputSnrText}), 100% sideband power efficiency, and moderate bandwidth (${winner.theoreticalBwText}) with medium coherent-LO complexity.`;
    } else if (winner.schemeId === 'fm') {
      bestTradeOffSummary = `FM stands out under current SNR (${
        channel.noiseEnabled ? `${channel.snrDb.toFixed(0)} dB` : 'Clean'
      }): ${winner.outputSnrText} Output SNR with constant-envelope PA efficiency and AM-noise rejection, at the cost of ${winner.theoreticalBwText} Carson bandwidth.`;
    } else if (winner.schemeId === 'pm') {
      bestTradeOffSummary = `PM provides constant-envelope AM immunity and strong fidelity (${winner.outputSnrText}) across ${winner.theoreticalBwText}, trading off phase-reference complexity.`;
    } else {
      bestTradeOffSummary = `Conventional AM remains compelling when minimizing receiver cost (${winner.complexityLevel} complexity) outweighs its lower power efficiency (${winner.powerEfficiencyBadge}) at ${winner.outputSnrText} Output SNR.`;
    }
  }

  const fftDfHz = results[0]?.diagnostics?.fftDfHz ?? null;

  return {
    rows,
    fftDfHz,
    interpretation: {
      bestBandwidthEfficiency: {
        schemeLabel: bwRow.schemeName,
        summary: bestBandwidthSummary,
      },
      bestMeasuredOutputSnr: {
        schemeLabel: bestSnrRow?.schemeName ?? '—',
        summary: bestSnrSummary,
      },
      lowestTransmittedPower: {
        schemeLabel: lowestPowerRow?.schemeName ?? '—',
        summary: lowestPowerSummary,
      },
      simplestReceiver: {
        schemeLabel: simplestRow.schemeName,
        summary: simplestSummary,
      },
      bestOverallTradeOff: {
        schemeLabel: bestTradeOffLabel,
        summary: bestTradeOffSummary,
      },
      generalPrinciple:
        'No single modulation scheme is universally best. The optimal choice depends on system constraints: SSB-SC maximizes spectral efficiency, Conventional AM minimizes receiver cost, DSB-SC/SSB-SC maximize linear power efficiency, FM maximizes above-threshold wideband noise immunity, and PM suits constant-envelope phase-coherent links.',
    },
  };
}
