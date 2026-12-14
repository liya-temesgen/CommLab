import { jsPDF } from 'jspdf';
import type {
  ComparisonCarrierConfig,
  ComparisonChannelConfig,
  ComparisonExperimentResult,
  ComparisonSchemeParams,
  SharedMessageConfig,
} from './modulationComparison';

export interface ReportConfigBundle {
  messageConfig: SharedMessageConfig;
  carrier: ComparisonCarrierConfig;
  schemeParams: ComparisonSchemeParams;
  channel: ComparisonChannelConfig;
}

export function generateTechnicalObservations(
  experiment: ComparisonExperimentResult,
  config: ReportConfigBundle
): { observations: string[]; conclusions: string[] } {
  const { results, sharedMessage, fmEmphasisAnalysis } = experiment;
  const { channel, schemeParams } = config;
  const observations: string[] = [];
  const conclusions: string[] = [];

  if (results.length === 0) {
    return {
      observations: ['No modulation schemes are currently selected.'],
      conclusions: ['Select at least one modulation technique to generate observations.'],
    };
  }

  const bySnr = [...results].sort((a, b) => b.metrics.outputSnrDb - a.metrics.outputSnrDb);
  const byBw = [...results].sort(
    (a, b) => a.metrics.theoreticalBandwidthHz - b.metrics.theoreticalBandwidthHz
  );
  const byPwr = [...results].sort(
    (a, b) => a.metrics.transmittedPowerW - b.metrics.transmittedPowerW
  );

  observations.push(
    `Best Output SNR: ${bySnr[0].name} achieved ${bySnr[0].metrics.outputSnrDb.toFixed(1)} dB output SNR${
      bySnr[0].metrics.snrGainDb !== null
        ? ` (SNR gain ${bySnr[0].metrics.snrGainDb >= 0 ? '+' : ''}${bySnr[0].metrics.snrGainDb.toFixed(1)} dB)`
        : ''
    } under ${channel.noiseEnabled ? `AWGN channel SNR = ${channel.snrDb.toFixed(0)} dB` : 'a noise-free channel'}.`
  );

  const bestEff = ((sharedMessage.bandwidthHz / Math.max(1e-6, byBw[0].metrics.theoreticalBandwidthHz)) * 100).toFixed(1);
  observations.push(
    `Bandwidth & Spectral Efficiency: ${byBw[0].shortName} required the narrowest theoretical RF bandwidth (${byBw[0].metrics.theoreticalBandwidthHz.toFixed(0)} Hz, W/B = ${bestEff}%; measured FFT span ${byBw[0].metrics.measuredBandwidthHz.toFixed(0)} Hz) for baseband message W = ${sharedMessage.bandwidthHz.toFixed(0)} Hz.`
  );

  observations.push(
    `Transmitted Power Distribution: ${byPwr[0].shortName} used the lowest RF power (${byPwr[0].metrics.transmittedPowerW.toFixed(3)} W — ${byPwr[0].metrics.powerEfficiencyNote}).`
  );

  const am = results.find((r) => r.id === 'am');
  if (am) {
    const mu = schemeParams.am.modulationIndex;
    if (mu > 1.02 && schemeParams.am.demodulator !== 'coherent') {
      observations.push(
        `AM Over-Modulation Distortion: μ = ${mu.toFixed(2)} > 1 caused carrier phase reversals and envelope foldover distortion (output SNR = ${am.metrics.outputSnrDb.toFixed(1)} dB).`
      );
    } else if ((am.diagnostics.diagonalClippingPct ?? 0) > 6) {
      observations.push(
        `AM Diagonal Clipping: Manual/active RC τ = ${(am.diagnostics.envelopeTauUsedMs ?? 0).toFixed(2)} ms exceeded the safe slope-tracking limit (${(am.diagnostics.envelopeTauMaxNoClipMs ?? 0).toFixed(2)} ms), creating ${(am.diagnostics.diagonalClippingPct ?? 0).toFixed(1)}% diagonal clipping.`
      );
    }
  }

  const dsb = results.find((r) => r.id === 'dsb');
  if (dsb && (Math.abs(schemeParams.dsb.loPhaseErrorDeg) > 2 || Math.abs(schemeParams.dsb.loFreqOffsetHz ?? 0) > 0.2)) {
    observations.push(
      `DSB-SC Synchronization Sensitivity: LO phase offset Δφ = ${schemeParams.dsb.loPhaseErrorDeg.toFixed(0)}° and frequency drift Δf = ${(schemeParams.dsb.loFreqOffsetHz ?? 0).toFixed(1)} Hz attenuated coherent recovery (output SNR = ${dsb.metrics.outputSnrDb.toFixed(1)} dB).`
    );
  }

  const fm = results.find((r) => r.id === 'fm');
  if (fm) {
    observations.push(
      `FM Angle Modulation: With kf = ${schemeParams.fm.kf} Hz/V (βf ≈ ${(fm.diagnostics.beta ?? 0).toFixed(2)}, Δf = ${(fm.diagnostics.peakFreqDevHz ?? 0).toFixed(1)} Hz), Carson's rule predicts B = ${fm.metrics.theoreticalBandwidthHz.toFixed(0)} Hz vs. measured ${fm.metrics.measuredBandwidthHz.toFixed(0)} Hz${fm.diagnostics.fmThresholdActive ? ' (operating near/below the ~10 dB FM threshold knee)' : ''}.`
    );
  }

  if (fmEmphasisAnalysis && (fmEmphasisAnalysis.preEmphasisEnabled || fmEmphasisAnalysis.deEmphasisEnabled)) {
    observations.push(
      `FM Pre/De-Emphasis (f_pe = ${fmEmphasisAnalysis.cutoffHz.toFixed(0)} Hz): Output SNR moved from ${fmEmphasisAnalysis.snrWithoutEmphasisDb.toFixed(1)} dB (baseline) to ${fmEmphasisAnalysis.snrActiveDb.toFixed(1)} dB (matched pair improvement: ${fmEmphasisAnalysis.snrImprovementDb >= 0 ? '+' : ''}${fmEmphasisAnalysis.snrImprovementDb.toFixed(2)} dB).`
    );
  }

  observations.push(
    `Theory vs. Measured Bandwidth Note: Measured FFT spans reflect discrete bin spacing Δf = fs / N_fft (≈ ${results[0].diagnostics.fftDfHz.toFixed(2)} Hz), Hann window main-lobe broadening (~4·Δf), and the 2.5% (−32 dB) sideband cutoff threshold.`
  );

  conclusions.push(
    `Linear suppressed-carrier schemes (SSB-SC, DSB-SC) maximize power and spectral efficiency (${byBw[0].shortName} occupies only B = ${byBw[0].metrics.theoreticalBandwidthHz.toFixed(0)} Hz) when coherent LO synchronization is maintained.`
  );
  conclusions.push(
    `Constant-envelope angle modulation (FM/PM) exchanges wider RF spectrum (Carson BW) for strong post-detection noise immunity above the ~10 dB threshold knee, further enhanced by matched FM pre-emphasis and de-emphasis.`
  );
  conclusions.push(
    `Conventional AM trades ≥67% carrier power overhead for low-cost non-coherent diode + RC envelope detection, provided μ ≤ 1 and 1/fc ≪ RC ≪ √(1−μ²)/(2π·fm·μ).`
  );

  return { observations, conclusions };
}

function escapeCsvCell(val: string | number): string {
  const s = String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function exportComparisonCsv(
  experiment: ComparisonExperimentResult,
  config: ReportConfigBundle
): void {
  const { sharedMessage, results } = experiment;
  const { messageConfig, carrier, channel } = config;
  const rows: string[][] = [
    ['End-to-End Communication Systems Laboratory Report CSV'],
    ['Generated At', new Date().toISOString()],
    ['Message Type', messageConfig.type, 'Equation', sharedMessage.equationText],
    ['Message Am (V)', messageConfig.amplitude.toFixed(3), 'fm (Hz)', String(messageConfig.frequencyHz), 'Bandwidth W (Hz)', sharedMessage.bandwidthHz.toFixed(1)],
    ['Carrier fc (Hz)', String(carrier.carrierFrequencyHz), 'Carrier Ac (V)', carrier.carrierAmplitude.toFixed(2)],
    ['AWGN Noise Enabled', String(channel.noiseEnabled), 'Channel Target SNR (dB)', String(channel.snrDb), 'Channel Gain', channel.channelGain.toFixed(2)],
    [],
    [
      'Technique',
      'Demodulator',
      'Modulation Metric',
      'Channel SNR (dB)',
      'Output SNR (dB)',
      'SNR Gain (dB)',
      'Spectral Efficiency W/B (%)',
      'Theoretical BW (Hz)',
      'Measured BW (Hz)',
      'FFT Bin df (Hz)',
      'TX Power (W)',
      'RX Power (W)',
      'Noise Power (W)',
      'Power Distribution',
      'Status Note',
    ],
  ];

  for (const r of results) {
    const specEffPct =
      (sharedMessage.bandwidthHz / Math.max(1e-6, r.metrics.theoreticalBandwidthHz)) * 100;
    rows.push([
      r.name,
      r.demodulatorUsed,
      r.metrics.modulationMetricLabel,
      channel.noiseEnabled && Number.isFinite(r.metrics.channelSnrDb)
        ? r.metrics.channelSnrDb.toFixed(2)
        : 'Clean',
      r.metrics.outputSnrDb.toFixed(2),
      r.metrics.snrGainDb !== null ? r.metrics.snrGainDb.toFixed(2) : 'N/A',
      specEffPct.toFixed(1),
      r.metrics.theoreticalBandwidthHz.toFixed(1),
      r.metrics.measuredBandwidthHz.toFixed(1),
      r.diagnostics.fftDfHz.toFixed(3),
      r.metrics.transmittedPowerW.toFixed(4),
      r.metrics.receivedPowerW.toFixed(4),
      r.metrics.noisePowerW.toExponential(4),
      r.metrics.powerEfficiencyNote,
      r.statusNote,
    ]);
  }

  const csvContent = rows.map((row) => row.map(escapeCsvCell).join(',')).join('\n');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `commlab-comparison-${Date.now()}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

interface PlotSeries {
  label: string;
  color: string;
  x: number[];
  y: number[];
  dash?: boolean;
}

function renderOffscreenPlotPng(
  title: string,
  xLabel: string,
  yLabel: string,
  seriesList: PlotSeries[],
  xRange?: [number, number]
): string {
  const W = 920;
  const H = 360;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Background
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, W, H);

  const padL = 64;
  const padR = 24;
  const padT = 42;
  const padB = 46;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  ctx.fillStyle = '#f8fafc';
  ctx.fillRect(padL, padT, plotW, plotH);
  ctx.strokeStyle = '#cbd5e1';
  ctx.lineWidth = 1;
  ctx.strokeRect(padL, padT, plotW, plotH);

  let xMin = xRange ? xRange[0] : Infinity;
  let xMax = xRange ? xRange[1] : -Infinity;
  let yMin = Infinity;
  let yMax = -Infinity;

  for (const s of seriesList) {
    for (let i = 0; i < s.x.length; i++) {
      const xv = s.x[i];
      const yv = s.y[i];
      if (!xRange) {
        if (xv < xMin) xMin = xv;
        if (xv > xMax) xMax = xv;
      }
      if (xv >= xMin && xv <= xMax && Number.isFinite(yv)) {
        if (yv < yMin) yMin = yv;
        if (yv > yMax) yMax = yv;
      }
    }
  }

  if (!Number.isFinite(xMin) || xMax <= xMin) {
    xMin = 0;
    xMax = 1;
  }
  if (!Number.isFinite(yMin) || !Number.isFinite(yMax) || yMax <= yMin) {
    yMin = -1;
    yMax = 1;
  } else {
    const margin = (yMax - yMin) * 0.08;
    yMin -= margin;
    yMax += margin;
  }

  // Grid lines
  ctx.strokeStyle = '#e2e8f0';
  ctx.lineWidth = 1;
  ctx.font = '11px monospace';
  ctx.fillStyle = '#475569';
  for (let g = 0; g <= 4; g++) {
    const gx = padL + (g / 4) * plotW;
    ctx.beginPath();
    ctx.moveTo(gx, padT);
    ctx.lineTo(gx, padT + plotH);
    ctx.stroke();
    const xv = xMin + (g / 4) * (xMax - xMin);
    ctx.textAlign = 'center';
    ctx.fillText(xv.toFixed(0), gx, padT + plotH + 16);

    const gy = padT + (g / 4) * plotH;
    ctx.beginPath();
    ctx.moveTo(padL, gy);
    ctx.lineTo(padL + plotW, gy);
    ctx.stroke();
    const yv = yMax - (g / 4) * (yMax - yMin);
    ctx.textAlign = 'right';
    ctx.fillText(yv.toFixed(2), padL - 6, gy + 4);
  }

  // Plot lines
  ctx.save();
  ctx.beginPath();
  ctx.rect(padL, padT, plotW, plotH);
  ctx.clip();
  for (const s of seriesList) {
    ctx.strokeStyle = s.color;
    ctx.lineWidth = s.dash ? 1.8 : 2.0;
    ctx.setLineDash(s.dash ? [6, 4] : []);
    ctx.beginPath();
    let started = false;
    for (let i = 0; i < s.x.length; i++) {
      const xv = s.x[i];
      const yv = s.y[i];
      if (xv < xMin || xv > xMax || !Number.isFinite(yv)) continue;
      const px = padL + ((xv - xMin) / (xMax - xMin)) * plotW;
      const py = padT + (1 - (yv - yMin) / (yMax - yMin)) * plotH;
      if (!started) {
        ctx.moveTo(px, py);
        started = true;
      } else {
        ctx.lineTo(px, py);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
  ctx.setLineDash([]);

  // Title & Axis labels
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 14px sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(title, padL, 22);

  // Legend top right
  let lx = W - padR;
  ctx.font = '11px sans-serif';
  for (let i = seriesList.length - 1; i >= 0; i--) {
    const s = seriesList[i];
    const tw = ctx.measureText(s.label).width;
    lx -= tw;
    ctx.fillStyle = '#0f172a';
    ctx.textAlign = 'left';
    ctx.fillText(s.label, lx, 22);
    lx -= 18;
    ctx.strokeStyle = s.color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(lx, 18);
    ctx.lineTo(lx + 14, 18);
    ctx.stroke();
    lx -= 12;
  }

  ctx.fillStyle = '#334155';
  ctx.font = '11px sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText(xLabel, padL + plotW / 2, H - 10);

  ctx.save();
  ctx.translate(14, padT + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillText(yLabel, 0, 0);
  ctx.restore();

  return canvas.toDataURL('image/png');
}

export function generateComparisonPdfReport(
  experiment: ComparisonExperimentResult,
  config: ReportConfigBundle
): void {
  const { sharedMessage, results, fmEmphasisAnalysis } = experiment;
  const { messageConfig, carrier, schemeParams, channel } = config;
  const { observations, conclusions } = generateTechnicalObservations(experiment, config);

  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 40;
  const contentW = pageW - margin * 2;
  let y = 44;

  const ensureSpace = (needed: number) => {
    if (y + needed > pageH - 42) {
      doc.addPage();
      y = 44;
    }
  };

  const addSectionTitle = (title: string) => {
    ensureSpace(34);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(title, margin, y);
    y += 6;
    doc.setDrawColor(203, 213, 225);
    doc.line(margin, y, pageW - margin, y);
    y += 14;
  };

  const addWrappedLines = (text: string, fontSize = 9.5, boldPrefix?: string) => {
    doc.setFontSize(fontSize);
    if (boldPrefix) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      const lines = doc.splitTextToSize(`${boldPrefix} ${text}`, contentW);
      ensureSpace(lines.length * 13 + 4);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      doc.text(lines, margin, y);
      y += lines.length * 13 + 3;
    } else {
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      const lines = doc.splitTextToSize(text, contentW);
      ensureSpace(lines.length * 13 + 4);
      doc.text(lines, margin, y);
      y += lines.length * 13 + 3;
    }
  };

  // Report Header
  doc.setFillColor(15, 23, 42);
  doc.rect(margin, y - 16, contentW, 46, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(255, 255, 255);
  doc.text('Analog Communication Systems Laboratory Report', margin + 12, y + 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(203, 213, 225);
  doc.text(
    `Generated: ${new Date().toLocaleString()}   |   Active Techniques: ${results.map((r) => r.shortName).join(', ')}`,
    margin + 12,
    y + 20
  );
  y += 48;

  // 1. Objectives & Configuration
  addSectionTitle('1. Experiment Objectives & System Configuration');
  addWrappedLines(
    'Compare Conventional AM, DSB-SC, SSB-SC, FM, and PM end-to-end across an identical baseband message m(t) and calibrated AWGN channel, evaluating bandwidth efficiency, transmission power distribution, noise performance (output SNR and SNR gain), and receiver complexity.',
    9.5,
    'Objective:'
  );
  addWrappedLines(
    `Type = ${messageConfig.type}, ${sharedMessage.equationText}, Peak = ${sharedMessage.peakAmplitudeV.toFixed(2)} V, RMS = ${sharedMessage.rmsAmplitudeV.toFixed(3)} V, Bandwidth W = ${sharedMessage.bandwidthHz.toFixed(0)} Hz, Window T = ${messageConfig.durationSec.toFixed(2)} s (fs = ${(sharedMessage.fs / 1000).toFixed(0)} kHz).`,
    9.5,
    'Message Signal:'
  );
  addWrappedLines(
    `fc = ${carrier.carrierFrequencyHz} Hz, Ac = ${carrier.carrierAmplitude.toFixed(2)} V   |   AWGN Noise = ${channel.noiseEnabled ? `Enabled (Target SNR = ${channel.snrDb} dB, Seed = ${channel.noiseSeed})` : 'Disabled'}, Channel Gain g = ${channel.channelGain.toFixed(2)} V/V.`,
    9.5,
    'Carrier & Channel:'
  );
  addWrappedLines(
    `AM (mu=${schemeParams.am.modulationIndex.toFixed(2)}, ${schemeParams.am.demodulator}), DSB (LO err=${schemeParams.dsb.loPhaseErrorDeg} deg, df=${schemeParams.dsb.loFreqOffsetHz ?? 0} Hz), SSB (${schemeParams.ssb.sideband}, ${schemeParams.ssb.method}), FM (kf=${schemeParams.fm.kf} Hz/V, ${schemeParams.fm.detector}, pre=${Boolean(schemeParams.fm.preEmphasisEnabled)}, de=${Boolean(schemeParams.fm.deEmphasisEnabled)}), PM (kp=${schemeParams.pm.kp.toFixed(1)} rad/V, ${schemeParams.pm.demodulator}).`,
    9.5,
    'TX / RX Settings:'
  );

  // 2. Results Comparison Table
  addSectionTitle('2. Modulation Trade-Off & Bandwidth Validation Table');
  const colX = [margin, margin + 78, margin + 150, margin + 196, margin + 244, margin + 296, margin + 342, margin + 404, margin + 454];
  const headers = ['Scheme', 'Index', 'Ch SNR', 'Out SNR', 'SNR Gain', 'W/B (%)', 'BW Th/Ms', 'P_tx (W)', 'Status'];
  ensureSpace(24);
  doc.setFillColor(241, 245, 249);
  doc.rect(margin, y - 10, contentW, 16, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  headers.forEach((h, i) => doc.text(h, colX[i], y));
  y += 14;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  for (const r of results) {
    ensureSpace(16);
    const specEffPct =
      (sharedMessage.bandwidthHz / Math.max(1e-6, r.metrics.theoreticalBandwidthHz)) * 100;
    doc.setTextColor(15, 23, 42);
    doc.text(r.shortName, colX[0], y);
    doc.text(r.metrics.modulationMetricLabel, colX[1], y);
    doc.text(
      channel.noiseEnabled && Number.isFinite(r.metrics.channelSnrDb)
        ? `${r.metrics.channelSnrDb.toFixed(1)} dB`
        : 'Clean',
      colX[2],
      y
    );
    doc.text(`${r.metrics.outputSnrDb.toFixed(1)} dB`, colX[3], y);
    doc.text(
      r.metrics.snrGainDb !== null
        ? `${r.metrics.snrGainDb >= 0 ? '+' : ''}${r.metrics.snrGainDb.toFixed(1)} dB`
        : 'N/A',
      colX[4],
      y
    );
    doc.text(`${specEffPct.toFixed(1)}%`, colX[5], y);
    doc.text(
      `${r.metrics.theoreticalBandwidthHz.toFixed(0)}/${r.metrics.measuredBandwidthHz.toFixed(0)}`,
      colX[6],
      y
    );
    doc.text(r.metrics.transmittedPowerW.toFixed(3), colX[7], y);
    const shortStatus =
      r.statusNote.length > 18 ? `${r.statusNote.slice(0, 17)}...` : r.statusNote;
    doc.text(shortStatus, colX[8], y);
    y += 13;
  }
  y += 8;

  // 3. Embedded Waveform & Spectrum Plots
  addSectionTitle('3. Time-Domain & Frequency-Spectrum Figures');
  const recoveredPng = renderOffscreenPlotPng(
    'Recovered Messages m_hat(t) vs Original m(t)',
    'Time (ms)',
    'Amplitude (V)',
    [
      {
        label: 'Original m(t)',
        color: '#0f172a',
        x: results[0]?.tMs ?? [],
        y: results[0]?.referenceMessage ?? [],
        dash: true,
      },
      ...results.slice(0, 5).map((r) => ({
        label: r.shortName,
        color: r.color,
        x: r.tMs,
        y: r.recovered,
      })),
    ]
  );

  if (recoveredPng) {
    const imgH = (contentW * 360) / 920;
    ensureSpace(imgH + 12);
    doc.addImage(recoveredPng, 'PNG', margin, y, contentW, imgH);
    y += imgH + 12;
  }

  const fc = carrier.carrierFrequencyHz;
  const rfSpan = Math.max(300, ...results.map((r) => r.metrics.theoreticalBandwidthHz * 0.8));
  const rfPng = renderOffscreenPlotPng(
    `RF Passband Spectra |S(f)| Around fc = ${fc} Hz`,
    'Frequency (Hz)',
    'Magnitude (V)',
    results.slice(0, 5).map((r) => ({
      label: r.shortName,
      color: r.color,
      x: Array.from(r.spectrumMod.freqsSingle),
      y: Array.from(r.spectrumMod.ampSingle),
    })),
    [Math.max(0, fc - rfSpan), fc + rfSpan]
  );

  if (rfPng) {
    const imgH = (contentW * 360) / 920;
    ensureSpace(imgH + 12);
    doc.addImage(rfPng, 'PNG', margin, y, contentW, imgH);
    y += imgH + 12;
  }

  // 4. Observations & Conclusions
  addSectionTitle('4. Automated Technical Observations & Conclusions');
  if (fmEmphasisAnalysis) {
    addWrappedLines(
      `FM Pre/De-Emphasis (f_pe = ${fmEmphasisAnalysis.cutoffHz.toFixed(0)} Hz): Baseline = ${fmEmphasisAnalysis.snrWithoutEmphasisDb.toFixed(1)} dB | Active = ${fmEmphasisAnalysis.snrActiveDb.toFixed(1)} dB | Both Active = ${fmEmphasisAnalysis.snrWithBothDb.toFixed(1)} dB.`,
      9,
      'FM Emphasis Summary:'
    );
  }
  for (const obs of observations) {
    addWrappedLines(`• ${obs}`, 9);
  }
  y += 4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  ensureSpace(20);
  doc.text('Engineering Conclusions', margin, y);
  y += 14;
  for (const conc of conclusions) {
    addWrappedLines(`• ${conc}`, 9);
  }

  doc.save(`commlab-report-${Date.now()}.pdf`);
}
