import { useEffect, useMemo, useState } from 'react';
import { RotateCcw } from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { ControlSlider } from '../components/ControlSlider';
import { ChannelAnalysisPanel } from '../components/ChannelAnalysisPanel';
import { ChannelControlsCard } from '../components/ChannelControlsCard';
import { CtSignalControls } from '../components/CtSignalControls';
import { LabEducationalPanel } from '../components/LabEducationalPanel';
import {
  AudioPlaybackComparisonCard,
  AudioSourceControls,
  InputSourceSelector,
  VideoSourceControls,
  VideoTransmissionStageCard,
  type LabInputSource,
} from '../components/MediaInputPanel';
import { PerformanceAnalysisPanel } from '../components/PerformanceAnalysisPanel';
import { PlotlyChart } from '../components/PlotlyChart';
import { TestReportPanel } from '../components/TestReportPanel';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
  type CtMessageConfig,
} from '../dsp/ctMessageAdapter';
import {
  simulateAM,
  simulateAmAudioPlayback,
  simulateAmVideoFrame,
} from '../dsp/am';
import {
  createNotTestedAmReport,
  runAmLabTestSuite,
} from '../dsp/amTests';
import type { LabTestReportRow } from '../dsp/dsbScTests';
import {
  decodeMultiChannelAudioFile,
  extractAudioInterval,
  extractFrameScanline,
  extractTemporalVideoSignal,
  extractVideoFramesFromFile,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
  getAudioChannelArray,
  type AudioChannelChoice,
  type ExtractedVideoFrameData,
  type ExtractedVideoMetadata,
  type MultiChannelAudioData,
  type VideoComponentChoice,
  type VideoExtractionMode,
} from '../dsp/mediaInputs';
import type { AMParams, WindowType } from '../dsp/types';
import { createWavBlobFromMono } from '../dsp/webAudio';

export type AMInputSource = LabInputSource;

export const DEFAULT_AM_PARAMS: AMParams = {
  messageWaveform: 'sinusoid',
  messageAmplitude: 1.0,
  messageFrequency: 25,
  carrierAmplitude: 2.0,
  carrierFrequency: 400,
  modulationIndex: 0.5,
  linkModulationIndex: true,
  samplingRate: 8000,
  duration: 0.12,
  envelopeTauMs: 10, // Optimal near 1000 / sqrt(400 * 25) = 10 ms
  loPhaseErrorDeg: 0,
  loFreqOffsetHz: 0,
  windowType: 'hann',
  channelMode: 'impaired',
  channelGain: 1.0,
  noiseEnabled: false,
  channelSnrDb: 25,
  channelBandwidthEnabled: false,
  channelBandwidthHz: 160,
  channelPhaseDisturbanceDeg: 0,
  channelFreqSelectiveEnabled: false,
  channelFreqSelectiveTiltDb: 0,
  channelFreqSelectiveNotchDepthDb: 0,
  agcEnabled: true,
  lpfCutoffHz: 240,
  messageBandwidthHz: 1500,
};

export function AMModulationLab() {
  const [inputSource, setInputSource] = useState<AMInputSource>('math');
  const [mathMode, setMathMode] = useState<'classic' | 'ct'>('classic');
  const [ctConfig, setCtConfig] = useState<CtMessageConfig>(() => ({
    ...DEFAULT_CT_MESSAGE_CONFIG,
    signalType: 'sawtooth',
    amplitude: 1.0,
    frequencyHz: 25,
  }));
  const [params, setParams] = useState<AMParams>(DEFAULT_AM_PARAMS);
  const [activeStageTab, setActiveStageTab] = useState<
    'mod' | 'spectrum' | 'channel' | 'demod' | 'performance' | 'tests'
  >('mod');
  const [perfDetector, setPerfDetector] = useState<'coherent' | 'envelope'>('coherent');

  // Plot overlays
  const [showCarrierTrace, setShowCarrierTrace] = useState(false);
  const [showReceivedTrace, setShowReceivedTrace] = useState(true);
  const [showIdealEnvelope, setShowIdealEnvelope] = useState(true);
  const [showTargetMessage, setShowTargetMessage] = useState(true);
  const [showEnvelopeTrace, setShowEnvelopeTrace] = useState(true);
  const [showCoherentTrace, setShowCoherentTrace] = useState(true);
  const [showRawDiodeCap, setShowRawDiodeCap] = useState(false);
  const [zoomRfWindow, setZoomRfWindow] = useState(true);
  const [spectrumScale, setSpectrumScale] = useState<'linear' | 'db'>('linear');

  // Audio Input State
  const [audioData, setAudioData] = useState<MultiChannelAudioData>(() =>
    generateSyntheticStereoTestAudio(44100, 1.5)
  );
  const [audioChannel, setAudioChannel] = useState<AudioChannelChoice>('mono');
  const [audioStartSec, setAudioStartSec] = useState(0.05);
  const [audioIntervalDurSec, setAudioIntervalDurSec] = useState(0.03);
  const [audioPlaybackDemod, setAudioPlaybackDemod] = useState<
    'envelope' | 'coherent'
  >('coherent');
  const [audioError, setAudioError] = useState<string | null>(null);
  const [origAudioUrl, setOrigAudioUrl] = useState<string | null>(null);
  const [recAudioUrl, setRecAudioUrl] = useState<string | null>(null);

  // Video Input State
  const [videoFrames, setVideoFrames] = useState<ExtractedVideoFrameData[]>(
    () => generateSyntheticVideoFrames(160, 120, 12).frames
  );
  const [videoMeta, setVideoMeta] = useState<ExtractedVideoMetadata>(
    () => generateSyntheticVideoFrames(160, 120, 12).metadata
  );
  const [videoObjectUrl, setVideoObjectUrl] = useState<string | null>(null);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [extractionMode, setExtractionMode] =
    useState<VideoExtractionMode>('horizontal');
  const [scanPosIndex, setScanPosIndex] = useState(84);
  const [roiX, setRoiX] = useState(80);
  const [roiY, setRoiY] = useState(86);
  const [roiRadius, setRoiRadius] = useState(3);
  const [videoComponent, setVideoComponent] =
    useState<VideoComponentChoice>('luminance');
  const [videoFrameDemod, setVideoFrameDemod] = useState<
    'envelope' | 'coherent'
  >('coherent');
  const [isSteppingFrames, setIsSteppingFrames] = useState(false);
  const [videoProgress, setVideoProgress] = useState<number | null>(null);
  const [videoError, setVideoError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (videoObjectUrl) URL.revokeObjectURL(videoObjectUrl);
    };
  }, [videoObjectUrl]);

  // Test suite state
  const [testRows, setTestRows] = useState<LabTestReportRow[]>(() =>
    createNotTestedAmReport()
  );

  // Switch source with sensible RF/baseband defaults
  const handleSelectInputSource = (nextSource: AMInputSource) => {
    setIsSteppingFrames(false);
    setInputSource(nextSource);
    if (nextSource === 'math') {
      setParams((p) => ({
        ...DEFAULT_AM_PARAMS,
        channelGain: p.channelGain,
        noiseEnabled: p.noiseEnabled,
        channelSnrDb: p.channelSnrDb,
        agcEnabled: p.agcEnabled,
      }));
    } else if (nextSource === 'audio') {
      setParams((p) => ({
        ...p,
        messageAmplitude: 1.5,
        carrierAmplitude: 2.0,
        modulationIndex: p.linkModulationIndex ? 0.75 : p.modulationIndex,
        carrierFrequency: 6000,
        samplingRate: 36000,
        messageBandwidthHz: 1800,
        lpfCutoffHz: 2200,
        envelopeTauMs: 0.4,
        duration: audioIntervalDurSec,
      }));
      setShowCarrierTrace(true);
    } else {
      setParams((p) => ({
        ...p,
        messageAmplitude: 1.5,
        carrierAmplitude: 2.0,
        modulationIndex: p.linkModulationIndex ? 0.75 : p.modulationIndex,
        carrierFrequency: 800,
        samplingRate: 8000,
        messageBandwidthHz: 140,
        lpfCutoffHz: 160,
        envelopeTauMs: 5.0,
        duration: 0.25,
      }));
      setShowCarrierTrace(true);
    }
  };

  // Keep audio duration synced cleanly when in audio mode
  const audioInterval = useMemo(() => {
    if (inputSource !== 'audio') return null;
    return extractAudioInterval(
      audioData,
      audioChannel,
      audioStartSec,
      audioIntervalDurSec,
      4096
    );
  }, [inputSource, audioData, audioChannel, audioStartSec, audioIntervalDurSec]);

  // Extract active video frame and scanline or temporal ROI
  const activeFrame =
    videoFrames[Math.min(selectedFrameIdx, Math.max(0, videoFrames.length - 1))];

  const maxScanPos = activeFrame
    ? extractionMode === 'vertical'
      ? activeFrame.width - 1
      : activeFrame.height - 1
    : 0;
  const clampedScanPos = Math.max(0, Math.min(maxScanPos, scanPosIndex));

  const videoExtracted = useMemo(() => {
    if (inputSource !== 'video' || !activeFrame) return null;
    if (extractionMode === 'temporal-roi') {
      const temporal = extractTemporalVideoSignal(
        videoFrames,
        roiX,
        roiY,
        roiRadius,
        videoComponent,
        false
      );
      return { kind: 'temporal' as const, samples: temporal.signal };
    }
    const scan = extractFrameScanline(
      activeFrame,
      extractionMode,
      clampedScanPos,
      videoComponent,
      false
    );
    return { kind: 'scan' as const, samples: scan.signal };
  }, [
    inputSource,
    activeFrame,
    extractionMode,
    videoFrames,
    roiX,
    roiY,
    roiRadius,
    clampedScanPos,
    videoComponent,
  ]);

  // Effective simulation parameters combining user controls with active source samples
  const effectiveParams = useMemo<AMParams>(() => {
    if (inputSource === 'audio' && audioInterval) {
      const fc = Math.max(1500, params.carrierFrequency);
      const fs = Math.max(params.samplingRate, Math.ceil(4.5 * (fc + (params.messageBandwidthHz ?? 1800))));
      return {
        ...params,
        carrierFrequency: fc,
        samplingRate: fs,
        duration: Math.max(
          0.008,
          audioInterval.actualEndSec - audioInterval.actualStartSec
        ),
        rawMessageSamples: audioInterval.rawSamples,
        rawMessageSampleRate: audioData.sampleRate,
        noiseSeed: 7331,
      };
    }
    if (inputSource === 'video' && videoExtracted) {
      const fc = Math.max(200, params.carrierFrequency);
      const bw = params.messageBandwidthHz ?? 140;
      const fs = Math.max(params.samplingRate, Math.ceil(5 * (fc + bw)));
      return {
        ...params,
        carrierFrequency: fc,
        samplingRate: fs,
        duration: 0.25,
        rawMessageSamples: Float64Array.from(videoExtracted.samples),
        noiseSeed: 5150 + selectedFrameIdx * 17,
      };
    }
    if (inputSource === 'math' && mathMode === 'ct') {
      const ctGen = generateCtMessageSamples(
        ctConfig,
        params.samplingRate,
        params.duration
      );
      return {
        ...params,
        messageAmplitude: ctConfig.amplitude,
        modulationIndex: params.linkModulationIndex
          ? ctConfig.amplitude / params.carrierAmplitude
          : params.modulationIndex,
        messageBandwidthHz: ctGen.bandwidthHz,
        rawMessageSamples: ctGen.samples,
        rawMessageSampleRate: params.samplingRate,
        noiseSeed: 1991,
      };
    }
    return {
      ...params,
      rawMessageSamples: null,
      noiseSeed: 1991,
    };
  }, [
    inputSource,
    mathMode,
    ctConfig,
    params,
    audioInterval,
    audioData.sampleRate,
    videoExtracted,
    selectedFrameIdx,
  ]);

  const sim = useMemo(() => simulateAM(effectiveParams), [effectiveParams]);
  const { metrics } = sim;

  const effectiveMu = effectiveParams.linkModulationIndex
    ? effectiveParams.messageAmplitude / effectiveParams.carrierAmplitude
    : effectiveParams.modulationIndex;

  // Full-clip audio playback reconstruction (up to 2.0 s) when in Audio mode
  const audioPlaybackResult = useMemo(() => {
    if (inputSource !== 'audio') return null;
    const chArr = getAudioChannelArray(audioData, audioChannel);
    return simulateAmAudioPlayback(chArr, audioData.sampleRate, {
      carrierAmplitude: params.carrierAmplitude,
      carrierFrequency: Math.max(2000, params.carrierFrequency),
      modulationIndex: effectiveMu,
      messageBandwidthHz: params.messageBandwidthHz ?? 1800,
      channelGain: params.channelGain ?? 1.0,
      noiseEnabled: params.noiseEnabled ?? false,
      channelSnrDb: params.channelSnrDb ?? 25,
      demodulator: audioPlaybackDemod,
      envelopeTauMs: params.envelopeTauMs,
      loPhaseErrorDeg: params.loPhaseErrorDeg,
      loFreqOffsetHz: params.loFreqOffsetHz,
      lpfCutoffHz: params.lpfCutoffHz ?? 2200,
      agcEnabled: params.agcEnabled ?? true,
      maxDurationSec: 2.0,
      noiseSeed: 8421,
    });
  }, [
    inputSource,
    audioData,
    audioChannel,
    params.carrierAmplitude,
    params.carrierFrequency,
    params.messageBandwidthHz,
    params.channelGain,
    params.noiseEnabled,
    params.channelSnrDb,
    params.envelopeTauMs,
    params.loPhaseErrorDeg,
    params.loFreqOffsetHz,
    params.lpfCutoffHz,
    params.agcEnabled,
    effectiveMu,
    audioPlaybackDemod,
  ]);

  useEffect(() => {
    if (!audioPlaybackResult) {
      setOrigAudioUrl(null);
      setRecAudioUrl(null);
      return;
    }
    const origBlob = createWavBlobFromMono(
      audioPlaybackResult.originalAudio,
      audioPlaybackResult.sampleRate
    );
    const recBlob = createWavBlobFromMono(
      audioPlaybackResult.recoveredAudio,
      audioPlaybackResult.sampleRate
    );
    const origUrl = URL.createObjectURL(origBlob);
    const recUrl = URL.createObjectURL(recBlob);
    setOrigAudioUrl(origUrl);
    setRecAudioUrl(recUrl);
    return () => {
      URL.revokeObjectURL(origUrl);
      URL.revokeObjectURL(recUrl);
    };
  }, [audioPlaybackResult]);

  // Full-frame AM video reconstruction when in Video mode
  const videoFrameResult = useMemo(() => {
    if (inputSource !== 'video' || !activeFrame) return null;
    const frameComp = videoComponent === 'rgb' ? 'rgb' : 'luminance';
    return simulateAmVideoFrame(activeFrame, frameComp, {
      carrierAmplitude: params.carrierAmplitude,
      carrierFrequency: Math.max(200, params.carrierFrequency),
      modulationIndex: effectiveMu,
      messageBandwidthHz: params.messageBandwidthHz ?? 140,
      channelGain: params.channelGain ?? 1.0,
      noiseEnabled: params.noiseEnabled ?? false,
      channelSnrDb: params.channelSnrDb ?? 25,
      demodulator: videoFrameDemod,
      envelopeTauMs: params.envelopeTauMs,
      loPhaseErrorDeg: params.loPhaseErrorDeg,
      loFreqOffsetHz: params.loFreqOffsetHz,
      lpfCutoffHz: params.lpfCutoffHz ?? 160,
      agcEnabled: params.agcEnabled ?? true,
      scanDurationSec: 0.25,
      noiseSeed: 4000 + selectedFrameIdx * 97,
    });
  }, [
    inputSource,
    activeFrame,
    videoComponent,
    params.carrierAmplitude,
    params.carrierFrequency,
    params.messageBandwidthHz,
    params.channelGain,
    params.noiseEnabled,
    params.channelSnrDb,
    params.envelopeTauMs,
    params.loPhaseErrorDeg,
    params.loFreqOffsetHz,
    params.lpfCutoffHz,
    params.agcEnabled,
    effectiveMu,
    videoFrameDemod,
    selectedFrameIdx,
  ]);



  // Successive frame stepping animation in Video mode
  useEffect(() => {
    if (!isSteppingFrames || inputSource !== 'video' || videoFrames.length <= 1) {
      return;
    }
    const timer = window.setInterval(() => {
      setSelectedFrameIdx((idx) => (idx + 1) % videoFrames.length);
    }, 550);
    return () => window.clearInterval(timer);
  }, [isSteppingFrames, inputSource, videoFrames.length]);

  const handleAmChange = (newAm: number) => {
    setParams((prev) => ({
      ...prev,
      messageAmplitude: newAm,
      modulationIndex: prev.linkModulationIndex
        ? newAm / prev.carrierAmplitude
        : prev.modulationIndex,
    }));
  };

  const handleAcChange = (newAc: number) => {
    setParams((prev) => ({
      ...prev,
      carrierAmplitude: newAc,
      modulationIndex: prev.linkModulationIndex
        ? prev.messageAmplitude / newAc
        : prev.modulationIndex,
    }));
  };

  const handleMuChange = (newMu: number) => {
    setParams((prev) => ({
      ...prev,
      modulationIndex: newMu,
      messageAmplitude: prev.linkModulationIndex
        ? Number((newMu * prev.carrierAmplitude).toFixed(3))
        : prev.messageAmplitude,
    }));
  };

  const toggleLink = (linked: boolean) => {
    setParams((prev) => ({
      ...prev,
      linkModulationIndex: linked,
      modulationIndex: linked
        ? prev.messageAmplitude / prev.carrierAmplitude
        : prev.modulationIndex,
    }));
  };

  const handleAudioUpload = async (file: File) => {
    setAudioError(null);
    try {
      const decoded = await decodeMultiChannelAudioFile(file);
      setAudioData(decoded);
      setAudioStartSec(0);
      setAudioIntervalDurSec(Math.min(0.03, Math.max(0.01, decoded.durationSec)));
      if (decoded.channels < 2 && audioChannel === 'right') {
        setAudioChannel('mono');
      }
      setInputSource('audio');
    } catch (err) {
      setAudioError(
        err instanceof Error ? err.message : 'Failed to decode uploaded audio.'
      );
    }
  };

  const handleLoadSampleAudio = () => {
    setAudioData(generateSyntheticStereoTestAudio(44100, 1.5));
    setAudioStartSec(0.05);
    setAudioIntervalDurSec(0.03);
    setAudioError(null);
    setInputSource('audio');
  };

  const handleVideoUpload = async (file: File) => {
    setVideoError(null);
    setIsSteppingFrames(false);
    setVideoProgress(0);
    const url = URL.createObjectURL(file);
    try {
      const extracted = await extractVideoFramesFromFile(
        url,
        file.name,
        160,
        24,
        (pct) => setVideoProgress(pct)
      );
      setVideoObjectUrl(url);
      setVideoMeta(extracted.metadata);
      setVideoFrames(extracted.frames);
      setSelectedFrameIdx(0);
      setScanPosIndex(Math.floor(extracted.metadata.extractHeight / 2));
      setRoiX(Math.floor(extracted.metadata.extractWidth / 2));
      setRoiY(Math.floor(extracted.metadata.extractHeight / 2));
      setInputSource('video');
    } catch (err) {
      URL.revokeObjectURL(url);
      setVideoError(
        err instanceof Error ? err.message : 'Failed to extract video frames.'
      );
    } finally {
      setVideoProgress(null);
    }
  };

  const handleLoadSampleVideo = () => {
    setIsSteppingFrames(false);
    const syn = generateSyntheticVideoFrames(160, 120, 12);
    setVideoObjectUrl(null);
    setVideoMeta(syn.metadata);
    setVideoFrames(syn.frames);
    setSelectedFrameIdx(0);
    setScanPosIndex(84);
    setRoiX(80);
    setRoiY(86);
    setVideoError(null);
    setInputSource('video');
  };

  const tMs = useMemo(() => Array.from(sim.t, (v) => v * 1000), [sim.t]);

  // Separate Baseband Message Trace (Stage 1 & 2 for Audio/Video)
  const basebandTraces = useMemo<Data[]>(() => {
    const traces: Data[] = [
      {
        x: tMs,
        y: Array.from(sim.rawMessage),
        type: 'scatter',
        mode: 'lines',
        name:
          inputSource === 'audio'
            ? `Original Audio (${audioChannel})`
            : inputSource === 'video'
              ? extractionMode === 'temporal-roi'
                ? `Temporal ROI (${roiX},${roiY}) (${videoComponent})`
                : `Extracted Scanline (${videoComponent})`
              : 'Raw Message',
        line: { color: '#64748b', width: 1.5 },
        hovertemplate: 't = %{x:.2f} ms<br>raw = %{y:.3f}<extra></extra>',
      },
      {
        x: tMs,
        y: Array.from(sim.message),
        type: 'scatter',
        mode: 'lines',
        name: 'Conditioned Message m(t)',
        line: { color: '#059669', width: 2 },
        hovertemplate: 't = %{x:.2f} ms<br>m(t) = %{y:.3f} V<extra></extra>',
      },
    ];
    return traces;
  }, [
    tMs,
    sim.rawMessage,
    sim.message,
    inputSource,
    audioChannel,
    extractionMode,
    roiX,
    roiY,
    videoComponent,
  ]);

  const basebandLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text:
          inputSource === 'audio'
            ? `1 & 2. Original Audio (${audioChannel}) & Conditioned Baseband m(t)`
            : extractionMode === 'temporal-roi'
              ? `1 & 2. Video Temporal ROI (${roiX}, ${roiY}) & Conditioned Baseband m(t)`
              : `1 & 2. Extracted Video Scanline & Conditioned Baseband m(t)`,
      },
      xaxis: { title: { text: 'Time t (ms)' } },
      yaxis: { title: { text: 'Amplitude (V / norm)' } },
    }),
    [inputSource, audioChannel, extractionMode, roiX, roiY]
  );

  // 1. Modulation & Channel Stage Time-Domain Traces (Stages 3, 4, 5)
  const modulationTraces = useMemo<Data[]>(() => {
    const maxPts =
      inputSource !== 'math' && zoomRfWindow && effectiveParams.carrierFrequency > 1500
        ? Math.min(sim.t.length, Math.round(effectiveParams.samplingRate * 0.004))
        : sim.t.length;

    const xSlice = tMs.slice(0, maxPts);
    const traces: Data[] = [
      {
        x: xSlice,
        y: Array.from(sim.modulated.subarray(0, maxPts)),
        type: 'scatter',
        mode: 'lines',
        name: 'AM Modulated s(t)',
        line: { color: '#2563eb', width: 1.4 },
        hovertemplate: 't = %{x:.2f} ms<br>s(t) = %{y:.3f} V<extra></extra>',
      },
    ];

    if (showReceivedTrace && (params.noiseEnabled || Math.abs((params.channelGain ?? 1) - 1) > 1e-4)) {
      traces.push({
        x: xSlice,
        y: Array.from(sim.received.subarray(0, maxPts)),
        type: 'scatter',
        mode: 'lines',
        name: 'Received r(t) = g·s(t) + n(t)',
        line: { color: '#7c3aed', width: 1.2 },
        opacity: 0.78,
        hovertemplate: 't = %{x:.2f} ms<br>r(t) = %{y:.3f} V<extra></extra>',
      });
    }

    if (inputSource === 'math') {
      traces.push({
        x: xSlice,
        y: Array.from(sim.message.subarray(0, maxPts)),
        type: 'scatter',
        mode: 'lines',
        name: 'Original Message m(t)',
        line: { color: '#059669', width: 2 },
        hovertemplate: 't = %{x:.2f} ms<br>m(t) = %{y:.3f} V<extra></extra>',
      });
    }

    if (showCarrierTrace) {
      traces.push({
        x: xSlice,
        y: Array.from(sim.carrier.subarray(0, maxPts)),
        type: 'scatter',
        mode: 'lines',
        name: 'Carrier c(t)',
        line: { color: '#94a3b8', width: 1, dash: 'dot' },
      });
    }

    if (showIdealEnvelope) {
      traces.push(
        {
          x: xSlice,
          y: Array.from(sim.idealEnvelopeUpper.subarray(0, maxPts)),
          type: 'scatter',
          mode: 'lines',
          name: 'Upper Envelope |Ac(1 + μ·m_n)|',
          line: { color: '#dc2626', width: 2, dash: 'dash' },
        },
        {
          x: xSlice,
          y: Array.from(sim.idealEnvelopeLower.subarray(0, maxPts)),
          type: 'scatter',
          mode: 'lines',
          name: 'Lower Envelope',
          line: { color: '#dc2626', width: 1.5, dash: 'dash' },
          showlegend: false,
        }
      );
    }

    return traces;
  }, [
    tMs,
    sim,
    inputSource,
    zoomRfWindow,
    effectiveParams.carrierFrequency,
    effectiveParams.samplingRate,
    showCarrierTrace,
    showReceivedTrace,
    showIdealEnvelope,
    params.noiseEnabled,
    params.channelGain,
  ]);

  const modulationLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text:
          inputSource === 'math'
            ? `AM Modulated Waveform & Envelope (μ = ${effectiveMu.toFixed(2)} · ${metrics.modulationRegime})`
            : `3, 4 & 5. Carrier c(t), AM Modulated s(t) & Received Channel Signal r(t) (μ = ${effectiveMu.toFixed(2)})`,
      },
      xaxis: { title: { text: 'Time t (ms)' } },
      yaxis: { title: { text: 'Voltage (V)' } },
    }),
    [inputSource, effectiveMu, metrics.modulationRegime]
  );

  // 2. RF & Baseband Frequency Spectrum Traces
  const spectrumTraces = useMemo<Data[]>(() => {
    const freqs = Array.from(sim.spectrumModulated.freqsSingle);
    const modY =
      spectrumScale === 'linear'
        ? Array.from(sim.spectrumModulated.ampSingle)
        : Array.from(sim.spectrumModulated.dbSingle);
    const msgY =
      spectrumScale === 'linear'
        ? Array.from(sim.spectrumMessage.ampSingle)
        : Array.from(sim.spectrumMessage.dbSingle);

    return [
      {
        x: freqs,
        y: modY,
        type: 'scatter',
        mode: 'lines',
        name: 'Received AM Spectrum |R(f)|',
        line: { color: '#2563eb', width: 2 },
        fill: spectrumScale === 'linear' ? 'tozeroy' : undefined,
        fillcolor: 'rgba(37, 99, 235, 0.10)',
        hovertemplate:
          spectrumScale === 'linear'
            ? 'f = %{x:.2f} Hz<br>|R(f)| = %{y:.4f} V<extra></extra>'
            : 'f = %{x:.2f} Hz<br>|R(f)| = %{y:.2f} dBV<extra></extra>',
      },
      {
        x: freqs,
        y: msgY,
        type: 'scatter',
        mode: 'lines',
        name: 'Baseband Message |M(f)|',
        line: { color: '#059669', width: 1.8, dash: 'dot' },
        hovertemplate:
          spectrumScale === 'linear'
            ? 'f = %{x:.2f} Hz<br>|M(f)| = %{y:.4f} V<extra></extra>'
            : 'f = %{x:.2f} Hz<br>|M(f)| = %{y:.2f} dBV<extra></extra>',
      },
    ];
  }, [sim.spectrumModulated, sim.spectrumMessage, spectrumScale]);

  const spectrumLayout = useMemo<Partial<Layout>>(() => {
    const fc = effectiveParams.carrierFrequency;
    const bw =
      inputSource === 'math'
        ? params.messageFrequency
        : (params.messageBandwidthHz ?? 200);
    const maxSpan = Math.min(
      effectiveParams.samplingRate / 2,
      Math.max(fc + bw * 2.5, 150)
    );

    const yVal = (v: number) =>
      spectrumScale === 'linear' ? v : 20 * Math.log10(Math.max(v, 1e-12));

    const annotations =
      inputSource === 'math'
        ? [
            {
              x: fc,
              y: yVal(metrics.measuredCarrierPeakV),
              text: `Carrier<br>${fc} Hz (${metrics.measuredCarrierPeakV.toFixed(2)} V)`,
              showarrow: true,
              arrowhead: 2,
              ax: 0,
              ay: -36,
              font: {
                family: 'IBM Plex Mono, monospace',
                size: 10,
                color: '#0f172a',
              },
              bgcolor: '#ffffff',
              bordercolor: '#cbd5e1',
              borderpad: 3,
            },
            {
              x: Math.max(0, fc - bw),
              y: yVal(metrics.measuredLowerSidebandV),
              text: `LSB (${Math.max(0, fc - bw)} Hz)`,
              showarrow: true,
              arrowhead: 2,
              ax: -42,
              ay: -24,
              font: {
                family: 'IBM Plex Mono, monospace',
                size: 10,
                color: '#1d4ed8',
              },
              bgcolor: '#ffffff',
              bordercolor: '#bfdbfe',
              borderpad: 3,
            },
            {
              x: fc + bw,
              y: yVal(metrics.measuredUpperSidebandV),
              text: `USB (${fc + bw} Hz)`,
              showarrow: true,
              arrowhead: 2,
              ax: 42,
              ay: -24,
              font: {
                family: 'IBM Plex Mono, monospace',
                size: 10,
                color: '#1d4ed8',
              },
              bgcolor: '#ffffff',
              bordercolor: '#bfdbfe',
              borderpad: 3,
            },
          ]
        : [
            {
              x: fc,
              y: yVal(metrics.measuredCarrierPeakV),
              text: `Carrier fc = ${fc} Hz`,
              showarrow: true,
              arrowhead: 2,
              ax: 0,
              ay: -32,
              font: {
                family: 'IBM Plex Mono, monospace',
                size: 10,
                color: '#0f172a',
              },
              bgcolor: '#ffffff',
              bordercolor: '#cbd5e1',
              borderpad: 3,
            },
          ];

    return {
      title: {
        text: `AM Frequency Spectrum — Carrier (fc = ${fc} Hz) & Sidebands (BAM = 2W = ${(2 * bw).toFixed(0)} Hz)`,
      },
      xaxis: {
        title: { text: 'Frequency f (Hz)' },
        range: [0, maxSpan],
      },
      yaxis: {
        title: {
          text: spectrumScale === 'linear' ? 'Amplitude (V)' : 'Magnitude (dBV)',
        },
        range: spectrumScale === 'db' ? [-85, 20] : undefined,
      },
      annotations,
    };
  }, [
    effectiveParams.carrierFrequency,
    effectiveParams.samplingRate,
    inputSource,
    params.messageFrequency,
    params.messageBandwidthHz,
    spectrumScale,
    metrics,
  ]);

  // 3. Demodulation Comparison Time-Domain Traces (Stage 6)
  const demodTraces = useMemo<Data[]>(() => {
    const expectedScale = params.carrierAmplitude * effectiveMu;
    const expectedMsg = Array.from(
      sim.normalizedMessage,
      (mn) => expectedScale * mn
    );

    const traces: Data[] = [];

    if (showEnvelopeTrace) {
      traces.push({
        x: tMs,
        y: Array.from(sim.demodEnvelope),
        type: 'scatter',
        mode: 'lines',
        name: `Envelope Detector (RC τ=${params.envelopeTauMs.toFixed(1)} ms)`,
        line: { color: '#d97706', width: 2.2 },
        hovertemplate: 't = %{x:.2f} ms<br>Envelope = %{y:.3f} V<extra></extra>',
      });
    }

    if (showCoherentTrace) {
      traces.push({
        x: tMs,
        y: Array.from(sim.demodCoherent),
        type: 'scatter',
        mode: 'lines',
        name: `Coherent Detector (Δφ=${params.loPhaseErrorDeg}°)`,
        line: { color: '#059669', width: 2.4 },
        hovertemplate: 't = %{x:.2f} ms<br>Coherent = %{y:.3f} V<extra></extra>',
      });
    }

    if (showRawDiodeCap) {
      traces.push({
        x: tMs,
        y: Array.from(sim.diodeEnvelopeRaw),
        type: 'scatter',
        mode: 'lines',
        name: 'Diode Capacitor Voltage (pre-DC block)',
        line: { color: '#94a3b8', width: 1.5 },
        hovertemplate: 't = %{x:.2f} ms<br>V_cap = %{y:.3f} V<extra></extra>',
      });
    }

    if (showTargetMessage) {
      traces.push({
        x: tMs,
        y: expectedMsg,
        type: 'scatter',
        mode: 'lines',
        name: 'Target Message (Ac·μ·m_n(t))',
        line: { color: '#0f172a', width: 2.4, dash: 'dash' },
        hovertemplate: 't = %{x:.2f} ms<br>Target = %{y:.3f} V<extra></extra>',
      });
    }

    return traces;
  }, [
    tMs,
    sim,
    params.carrierAmplitude,
    params.envelopeTauMs,
    params.loPhaseErrorDeg,
    effectiveMu,
    showTargetMessage,
    showEnvelopeTrace,
    showCoherentTrace,
    showRawDiodeCap,
  ]);

  const demodLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text:
          inputSource === 'math'
            ? 'Demodulated Message Comparison: Diode + RC Envelope vs. Coherent Detector'
            : '6. Demodulated Waveform Comparison: Envelope vs. Coherent Detector',
      },
      xaxis: { title: { text: 'Time t (ms)' } },
      yaxis: { title: { text: 'Recovered Amplitude (V)' } },
    }),
    [inputSource]
  );

  // Demodulated Spectra
  const demodSpectrumTraces = useMemo<Data[]>(() => {
    const freqs = Array.from(sim.spectrumEnvelope.freqsSingle);
    const msgScale =
      params.messageAmplitude > 0
        ? (params.carrierAmplitude * effectiveMu) / params.messageAmplitude
        : 1;

    return [
      {
        x: freqs,
        y: Array.from(sim.spectrumEnvelope.ampSingle),
        type: 'scatter',
        mode: 'lines',
        name: 'Envelope Output |M_env(f)|',
        line: { color: '#d97706', width: 2.2 },
      },
      {
        x: freqs,
        y: Array.from(sim.spectrumCoherent.ampSingle),
        type: 'scatter',
        mode: 'lines',
        name: 'Coherent Output |M_coh(f)|',
        line: { color: '#059669', width: 2.2 },
      },
      {
        x: freqs,
        y: Array.from(sim.spectrumMessage.ampSingle, (v) => v * msgScale),
        type: 'scatter',
        mode: 'lines',
        name: 'Target Message |M(f)|',
        line: { color: '#0f172a', width: 2, dash: 'dash' },
      },
    ];
  }, [
    sim.spectrumEnvelope,
    sim.spectrumCoherent,
    sim.spectrumMessage,
    params.messageAmplitude,
    params.carrierAmplitude,
    effectiveMu,
  ]);

  const demodSpectrumLayout = useMemo<Partial<Layout>>(() => {
    const bw =
      inputSource === 'math'
        ? params.messageFrequency
        : (params.messageBandwidthHz ?? 200);
    return {
      title: {
        text: 'Baseband Output Spectra (Shows Harmonic Distortion & Noise Floor)',
      },
      xaxis: {
        title: { text: 'Frequency f (Hz)' },
        range: [0, Math.min(effectiveParams.samplingRate / 2, bw * 6)],
      },
      yaxis: { title: { text: 'Amplitude (V)' } },
    };
  }, [
    inputSource,
    params.messageFrequency,
    params.messageBandwidthHz,
    effectiveParams.samplingRate,
  ]);

  return (
    <div className="space-y-6">
      {/* Header & Regime Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            AM Modulation &amp; Demodulation Laboratory
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            Explore conventional DSB-FC amplitude modulation with mathematical waveforms,
            decoded audio signals, or video scanlines through AWGN channels and envelope/coherent receivers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            className={`rounded-md border px-3 py-1.5 text-xs font-medium tabular-nums ${
              metrics.modulationRegime === 'Over-modulated'
                ? 'border-rose-200 bg-rose-50 text-rose-900'
                : metrics.modulationRegime === 'Critical (100%)'
                  ? 'border-blue-200 bg-blue-50 text-blue-900'
                  : 'border-emerald-200 bg-emerald-50 text-emerald-800'
            }`}
          >
            {metrics.modulationRegime === 'Over-modulated'
              ? `▲ Over-modulated (μ = ${effectiveMu.toFixed(2)} > 1.0)`
              : metrics.modulationRegime === 'Critical (100%)'
                ? `● 100% Modulation (μ = ${effectiveMu.toFixed(2)})`
                : `● Under-modulated (μ = ${effectiveMu.toFixed(2)} < 1.0)`}
          </div>

          <button
            type="button"
            onClick={() => {
              setInputSource('math');
              setParams(DEFAULT_AM_PARAMS);
              setIsSteppingFrames(false);
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </button>
        </div>
      </div>

      {/* Input Source Selector + Quick Regimes + Visualization Stage Switch */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-700 mr-1">
            Input Source:
          </span>
          <InputSourceSelector
            value={inputSource}
            onChange={handleSelectInputSource}
            compact
          />
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-slate-700">Regimes:</span>
          <button
            type="button"
            onClick={() => handleMuChange(0.5)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              Math.abs(effectiveMu - 0.5) < 0.05
                ? 'border-blue-600 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            μ = 0.50
          </button>
          <button
            type="button"
            onClick={() => handleMuChange(1.0)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              Math.abs(effectiveMu - 1.0) < 0.04
                ? 'border-blue-600 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            μ = 1.00
          </button>
          <button
            type="button"
            onClick={() => handleMuChange(1.5)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              effectiveMu > 1.05
                ? 'border-rose-600 bg-rose-50 text-rose-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            μ = 1.50 (Over)
          </button>
        </div>

        {/* Visualization Stage Switch */}
        <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setActiveStageTab('mod')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'mod'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            {inputSource === 'math' ? 'Modulation & Envelope' : 'AM Signal Chain'}
          </button>
          <button
            type="button"
            onClick={() => setActiveStageTab('spectrum')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'spectrum'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Frequency Spectrum
          </button>
          <button
            type="button"
            onClick={() => setActiveStageTab('channel')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'channel'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Channel
          </button>
          <button
            type="button"
            onClick={() => setActiveStageTab('demod')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'demod'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Receiver Systems
          </button>
          <button
            type="button"
            onClick={() => setActiveStageTab('performance')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'performance'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Performance Analysis
          </button>
          <button
            type="button"
            onClick={() => setActiveStageTab('tests')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'tests'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Test Suite ({testRows.length})
          </button>
        </div>
      </div>

      {/* Main Split Console */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Controls Column */}
        <aside className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
          {/* Source-specific Input Controls */}
          {inputSource === 'math' && (
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  Mathematical Message m(t)
                </span>
                <div className="flex items-center gap-1 rounded bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setMathMode('classic')}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                      mathMode === 'classic'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Preset (3)
                  </button>
                  <button
                    type="button"
                    onClick={() => setMathMode('ct')}
                    className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                      mathMode === 'ct'
                        ? 'bg-white text-blue-700 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    All 11 CT
                  </button>
                </div>
              </div>

              {mathMode === 'classic' ? (
                <>
                  <div className="grid grid-cols-3 gap-1 rounded bg-slate-100 p-0.5">
                    {(['sinusoid', 'triangle', 'square'] as const).map((wf) => (
                      <button
                        key={wf}
                        type="button"
                        onClick={() =>
                          setParams((p) => ({ ...p, messageWaveform: wf }))
                        }
                        className={`rounded px-2 py-0.5 text-[11px] font-medium capitalize ${
                          params.messageWaveform === wf
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {wf === 'sinusoid' ? 'Sine' : wf}
                      </button>
                    ))}
                  </div>

                  <ControlSlider
                    label="Message Frequency (fm)"
                    value={params.messageFrequency}
                    min={5}
                    max={150}
                    step={1}
                    unit="Hz"
                    decimals={0}
                    onChange={(v) =>
                      setParams((p) => ({ ...p, messageFrequency: v }))
                    }
                  />
                </>
              ) : (
                <CtSignalControls
                  config={ctConfig}
                  onChange={(next) => {
                    setCtConfig(next);
                    setParams((p) => ({
                      ...p,
                      messageAmplitude: next.amplitude,
                      messageFrequency: next.frequencyHz,
                      modulationIndex: p.linkModulationIndex
                        ? next.amplitude / p.carrierAmplitude
                        : p.modulationIndex,
                    }));
                  }}
                  freqRange={{ min: 5, max: 150, step: 1 }}
                  amplitudeRange={{ min: 0.2, max: 4.0, step: 0.1 }}
                  label="Continuous-Time Message m(t)"
                />
              )}
            </div>
          )}

          {inputSource === 'audio' && (
            <AudioSourceControls
              audioData={audioData}
              audioChannel={audioChannel}
              onChannelChange={setAudioChannel}
              audioStartSec={audioStartSec}
              onStartSecChange={setAudioStartSec}
              audioIntervalSec={audioIntervalDurSec}
              onIntervalSecChange={setAudioIntervalDurSec}
              maxIntervalSec={0.15}
              onUploadFile={handleAudioUpload}
              onLoadSample={handleLoadSampleAudio}
              audioError={audioError}
              origPlayUrl={origAudioUrl}
              messageBandwidthHz={params.messageBandwidthHz ?? 1800}
              onMessageBandwidthChange={(v) =>
                setParams((p) => ({ ...p, messageBandwidthHz: v }))
              }
            />
          )}

          {inputSource === 'video' && (
            <VideoSourceControls
              videoMeta={videoMeta}
              frames={videoFrames}
              selectedFrameIdx={selectedFrameIdx}
              onFrameIdxChange={setSelectedFrameIdx}
              extractionMode={extractionMode}
              onExtractionModeChange={setExtractionMode}
              scanPosition={clampedScanPos}
              onScanPositionChange={setScanPosIndex}
              roiX={roiX}
              onRoiXChange={setRoiX}
              roiY={roiY}
              onRoiYChange={setRoiY}
              roiRadius={roiRadius}
              onRoiRadiusChange={setRoiRadius}
              videoComponent={videoComponent}
              onVideoComponentChange={setVideoComponent}
              onUploadFile={handleVideoUpload}
              onLoadSample={handleLoadSampleVideo}
              videoProgress={videoProgress}
              videoError={videoError}
              messageBandwidthHz={params.messageBandwidthHz ?? 140}
              onMessageBandwidthChange={(v) =>
                setParams((p) => ({ ...p, messageBandwidthHz: v }))
              }
            />
          )}

          {/* Modulator & Carrier Controls */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              AM Modulator &amp; Carrier
            </span>

            <ControlSlider
              label="Message Amplitude (Am)"
              value={params.messageAmplitude}
              min={0.1}
              max={6.0}
              step={0.05}
              unit="V"
              decimals={2}
              onChange={handleAmChange}
            />
            <ControlSlider
              label="Carrier Amplitude (Ac)"
              value={params.carrierAmplitude}
              min={0.5}
              max={5.0}
              step={0.1}
              unit="V"
              decimals={2}
              onChange={handleAcChange}
            />
            <ControlSlider
              label="Carrier Frequency (fc)"
              value={params.carrierFrequency}
              min={inputSource === 'audio' ? 2000 : 100}
              max={inputSource === 'audio' ? 24000 : 2000}
              step={inputSource === 'audio' ? 250 : 10}
              unit="Hz"
              decimals={0}
              onChange={(v) =>
                setParams((p) => ({ ...p, carrierFrequency: v }))
              }
            />

            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Modulation Index (μ)
                </span>
                <label className="flex items-center gap-1.5 text-[11px] text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={params.linkModulationIndex}
                    onChange={(e) => toggleLink(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600"
                  />
                  <span>Link μ = Am / Ac</span>
                </label>
              </div>
              <ControlSlider
                label="Index μ"
                value={effectiveMu}
                min={0.0}
                max={2.2}
                step={0.05}
                unit="—"
                decimals={2}
                helperText={`${(effectiveMu * 100).toFixed(0)}% mod`}
                onChange={handleMuChange}
              />
            </div>
          </div>

          {/* Communication Channel Controls */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 block">
              06. Communication Channel
            </span>
            <ChannelControlsCard
              channelMode={params.channelMode ?? 'impaired'}
              onChannelModeChange={(m) => setParams((p) => ({ ...p, channelMode: m }))}
              channelGain={params.channelGain ?? 1.0}
              onChannelGainChange={(v) => setParams((p) => ({ ...p, channelGain: v }))}
              noiseEnabled={params.noiseEnabled ?? false}
              onNoiseEnabledChange={(v) => setParams((p) => ({ ...p, noiseEnabled: v }))}
              channelSnrDb={params.channelSnrDb ?? 25}
              onChannelSnrDbChange={(v) => setParams((p) => ({ ...p, channelSnrDb: v }))}
              bandwidthLimitEnabled={params.channelBandwidthEnabled ?? false}
              onBandwidthLimitEnabledChange={(v) =>
                setParams((p) => ({ ...p, channelBandwidthEnabled: v }))
              }
              channelBandwidthHz={params.channelBandwidthHz ?? 160}
              onChannelBandwidthHzChange={(v) =>
                setParams((p) => ({ ...p, channelBandwidthHz: v }))
              }
              bwMinHz={inputSource === 'audio' ? 500 : 20}
              bwMaxHz={inputSource === 'audio' ? 12000 : 1200}
              bwStepHz={inputSource === 'audio' ? 100 : 10}
              phaseDistortionDeg={params.channelPhaseDisturbanceDeg ?? 0}
              onPhaseDistortionDegChange={(v) =>
                setParams((p) => ({ ...p, channelPhaseDisturbanceDeg: v }))
              }
              freqSelectiveEnabled={params.channelFreqSelectiveEnabled ?? false}
              onFreqSelectiveEnabledChange={(v) =>
                setParams((p) => ({ ...p, channelFreqSelectiveEnabled: v }))
              }
              freqSelectiveTiltDb={params.channelFreqSelectiveTiltDb ?? 0}
              onFreqSelectiveTiltDbChange={(v) =>
                setParams((p) => ({ ...p, channelFreqSelectiveTiltDb: v }))
              }
              freqSelectiveNotchDepthDb={params.channelFreqSelectiveNotchDepthDb ?? 0}
              onFreqSelectiveNotchDepthDbChange={(v) =>
                setParams((p) => ({ ...p, channelFreqSelectiveNotchDepthDb: v }))
              }
            />

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={params.agcEnabled ?? true}
                onChange={(e) =>
                  setParams((p) => ({ ...p, agcEnabled: e.target.checked }))
                }
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Receiver AGC (compensate channel gain 1/g)</span>
            </label>
          </div>

          {/* Demodulator Controls */}
          <div className="space-y-4 border-t border-slate-100 pt-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                Demodulator Parameters
              </span>
              <button
                type="button"
                onClick={() =>
                  setParams((p) => ({
                    ...p,
                    envelopeTauMs: Number(metrics.recommendedTauMs.toFixed(2)),
                  }))
                }
                className="text-[11px] font-medium text-blue-700 hover:underline"
              >
                Auto RC τ ({metrics.recommendedTauMs.toFixed(2)} ms)
              </button>
            </div>

            <ControlSlider
              label="Envelope RC Constant (τ)"
              value={params.envelopeTauMs}
              min={inputSource === 'audio' ? 0.1 : 0.5}
              max={inputSource === 'audio' ? 10 : 60}
              step={inputSource === 'audio' ? 0.1 : 0.5}
              unit="ms"
              decimals={1}
              helperText={`Opt: ${metrics.recommendedTauMs.toFixed(2)} ms`}
              onChange={(v) => setParams((p) => ({ ...p, envelopeTauMs: v }))}
            />

            <ControlSlider
              label="Coherent LO Phase Error (Δφ)"
              value={params.loPhaseErrorDeg}
              min={-180}
              max={180}
              step={5}
              unit="deg"
              decimals={0}
              helperText={`Gain: cos(Δφ)=${Math.cos((params.loPhaseErrorDeg * Math.PI) / 180).toFixed(2)}`}
              onChange={(v) => setParams((p) => ({ ...p, loPhaseErrorDeg: v }))}
            />

            <ControlSlider
              label="Coherent LO Freq Offset (Δf)"
              value={params.loFreqOffsetHz}
              min={-25}
              max={25}
              step={1}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, loFreqOffsetHz: v }))}
            />

            <ControlSlider
              label="Coherent LPF Cutoff (f_LPF)"
              value={params.lpfCutoffHz ?? Math.round(metrics.lpfCutoffUsedHz)}
              min={inputSource === 'audio' ? 300 : 20}
              max={inputSource === 'audio' ? 6000 : 800}
              step={inputSource === 'audio' ? 100 : 10}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, lpfCutoffHz: v }))}
            />
          </div>

          {/* Sampling & Window */}
          <div className="space-y-4 border-t border-slate-100 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Simulation Grid
            </span>
            <ControlSlider
              label="Sampling Rate (fs)"
              value={effectiveParams.samplingRate}
              min={inputSource === 'audio' ? 16000 : 2000}
              max={inputSource === 'audio' ? 120000 : 20000}
              step={inputSource === 'audio' ? 2000 : 500}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, samplingRate: v }))}
            />
            <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
              {(['hann', 'rectangular'] as WindowType[]).map((w) => (
                <button
                  key={w}
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, windowType: w }))}
                  className={`rounded px-2 py-1 text-xs font-medium capitalize ${
                    params.windowType === w
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {w} FFT
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Plots, Media Views & Metrics Column */}
        <div className="space-y-5 lg:col-span-8">
          {!metrics.nyquistCarrierValid && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              ▲ Sampling warning: f<sub>s</sub> ({effectiveParams.samplingRate} Hz)
              should exceed 2(f<sub>c</sub> + W) to prevent RF carrier aliasing.
            </div>
          )}

          {/* Stage 7 in Audio Mode: Original vs Reconstructed Audio Playback */}
          {inputSource === 'audio' &&
            activeStageTab !== 'tests' &&
            audioPlaybackResult && (
              <div className="space-y-2">
                <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs">
                  <span className="font-semibold text-slate-800">
                    Playback Receiver Demodulator:
                  </span>
                  <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
                    {(['coherent', 'envelope'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setAudioPlaybackDemod(mode)}
                        className={`rounded px-2.5 py-1 text-xs font-medium capitalize ${
                          audioPlaybackDemod === mode
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {mode} Output
                      </button>
                    ))}
                  </div>
                </div>
                <AudioPlaybackComparisonCard
                  title="7. Reconstructed Audio Playback & Listening Comparison"
                  subtitle={`End-to-end 2.0 s audio segment modulated onto ${Math.max(2000, params.carrierFrequency)} Hz AM carrier, transmitted over the configured channel, and demodulated for listening.`}
                  channelLabel={audioChannel}
                  recoveredLabel={`Reconstructed AM Audio (${audioPlaybackDemod})`}
                  origUrl={origAudioUrl}
                  recUrl={recAudioUrl}
                  correlation={audioPlaybackResult.correlation}
                  outputSnrDb={audioPlaybackResult.outputSnrDb}
                  rmse={audioPlaybackResult.rmse}
                />
              </div>
            )}

          {/* Stage 1 & 7 in Video Mode: HTML5 Playback, Original & Reconstructed Frame */}
          {inputSource === 'video' &&
            activeStageTab !== 'tests' &&
            activeFrame && (
              <div className="space-y-2">
                <div className="flex items-center justify-between rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs">
                  <span className="font-semibold text-slate-800">
                    Video Frame Receiver Demodulator:
                  </span>
                  <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
                    {(['coherent', 'envelope'] as const).map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        onClick={() => setVideoFrameDemod(mode)}
                        className={`rounded px-2.5 py-1 text-xs font-medium capitalize ${
                          videoFrameDemod === mode
                            ? 'bg-white text-slate-900 shadow-xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        {mode}
                      </button>
                    ))}
                  </div>
                </div>
                <VideoTransmissionStageCard
                  title="1 & 7. Video Frame Transmission, HTML5 Playback & AM Reconstruction"
                  subtitle={
                    extractionMode === 'temporal-roi'
                      ? `Temporal ROI (${roiX}, ${roiY}) r=${roiRadius} px across ${videoFrames.length} frames modulates the active AM waveform, while full-frame scanline reconstruction verifies spatial recovery.`
                      : `Extracts ${extractionMode === 'horizontal' ? `row y=${clampedScanPos}` : `column x=${clampedScanPos}`} (${videoComponent}) and reconstructs the entire frame via ${videoFrameDemod} AM demodulation.`
                  }
                  videoObjectUrl={videoObjectUrl}
                  activeFrame={activeFrame}
                  framesLength={videoFrames.length}
                  selectedFrameIdx={selectedFrameIdx}
                  onFrameIdxChange={setSelectedFrameIdx}
                  isSteppingFrames={isSteppingFrames}
                  onToggleStepping={() => setIsSteppingFrames((s) => !s)}
                  extractionMode={extractionMode}
                  scanPosition={clampedScanPos}
                  roiX={roiX}
                  roiY={roiY}
                  roiRadius={roiRadius}
                  videoComponent={videoComponent}
                  reconstructedRgba={videoFrameResult?.reconstructedRgba}
                  reconstructedLabel={`Reconstructed Frame (${videoFrameDemod}, ${videoComponent === 'rgb' ? 'RGB' : 'Luminance'})`}
                  frameMse={videoFrameResult?.mse}
                  framePsnrDb={videoFrameResult?.psnrDb}
                  frameCorrelation={videoFrameResult?.correlation}
                />
              </div>
            )}

          {activeStageTab === 'mod' && (
            <div className="space-y-4">
              {/* Plot A: Original & Conditioned Message for Audio/Video modes */}
              {inputSource !== 'math' && (
                <PlotlyChart
                  data={basebandTraces}
                  layout={basebandLayout}
                  height={250}
                />
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">
                  Time-Domain Overlays
                </span>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showIdealEnvelope}
                      onChange={(e) => setShowIdealEnvelope(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Ideal Envelope ±Ac|1 + μ·m_n(t)|</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showCarrierTrace}
                      onChange={(e) => setShowCarrierTrace(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Carrier c(t)</span>
                  </label>
                  {(params.noiseEnabled ||
                    Math.abs((params.channelGain ?? 1) - 1) > 1e-4) && (
                    <label className="flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showReceivedTrace}
                        onChange={(e) => setShowReceivedTrace(e.target.checked)}
                        className="rounded border-slate-300 text-purple-600"
                      />
                      <span>Received r(t)</span>
                    </label>
                  )}
                  {inputSource !== 'math' &&
                    effectiveParams.carrierFrequency > 1500 && (
                      <label className="flex items-center gap-1.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={zoomRfWindow}
                          onChange={(e) => setZoomRfWindow(e.target.checked)}
                          className="rounded border-slate-300 text-blue-600"
                        />
                        <span>Zoom 4 ms RF Window</span>
                      </label>
                    )}
                </div>
              </div>

              <PlotlyChart
                data={modulationTraces}
                layout={modulationLayout}
                height={360}
              />

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">
                  Demodulated Trace Visibility
                </span>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showTargetMessage}
                      onChange={(e) => setShowTargetMessage(e.target.checked)}
                      className="rounded border-slate-300 text-slate-900"
                    />
                    <span>Target Message (Dashed)</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showEnvelopeTrace}
                      onChange={(e) => setShowEnvelopeTrace(e.target.checked)}
                      className="rounded border-slate-300 text-amber-600"
                    />
                    <span>Envelope Detector</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showCoherentTrace}
                      onChange={(e) => setShowCoherentTrace(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span>Coherent Detector</span>
                  </label>
                </div>
              </div>

              <PlotlyChart
                data={demodTraces}
                layout={demodLayout}
                height={300}
              />
            </div>
          )}

          {activeStageTab === 'spectrum' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs">
                <div className="flex items-center gap-2 text-slate-600">
                  <span className="font-semibold text-slate-900">
                    AM Bandwidth Check
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Theory B<sub>AM</sub> = 2W ={' '}
                    {metrics.theoreticalBandwidthHz.toFixed(0)} Hz
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    Measured Span = {metrics.measuredBandwidthHz.toFixed(1)} Hz
                  </span>
                </div>

                <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setSpectrumScale('linear')}
                    className={`rounded px-2.5 py-1 text-xs font-medium ${
                      spectrumScale === 'linear'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Linear (V)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSpectrumScale('db')}
                    className={`rounded px-2.5 py-1 text-xs font-medium ${
                      spectrumScale === 'db'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Log (dBV)
                  </button>
                </div>
              </div>

              <PlotlyChart
                data={spectrumTraces}
                layout={spectrumLayout}
                height={420}
              />
            </div>
          )}

          {activeStageTab === 'channel' && (
            <ChannelAnalysisPanel
              title="06. Communication Channel — AM Passband Link"
              channelMode={params.channelMode ?? 'impaired'}
              t={sim.t}
              transmitted={sim.modulated}
              received={sim.received}
              noise={sim.noise}
              channelFreqsHz={sim.channelFreqsHz}
              channelResponseMag={sim.channelResponseMag}
              spectrumTx={sim.spectrumModulated}
              spectrumRx={sim.spectrumReceived}
              minSpectrumFreqHz={Math.max(0, effectiveParams.carrierFrequency - (inputSource === 'audio' ? 5000 : 250))}
              maxSpectrumFreqHz={Math.min(
                effectiveParams.samplingRate * 0.5,
                effectiveParams.carrierFrequency + (inputSource === 'audio' ? 5000 : 250)
              )}
              txPowerW={metrics.measuredTotalPowerW}
              rxPowerW={metrics.channelReceivedPowerW}
              noisePowerW={metrics.channelNoisePowerW}
              measuredSnrDb={metrics.channelMeasuredSnrDb}
              effectiveBandwidthHz={metrics.channelEffectiveBandwidthHz}
              effectiveGain={(params.channelMode ?? 'impaired') === 'ideal' ? 1 : params.channelGain ?? 1}
              phaseDistortionDeg={
                (params.channelMode ?? 'impaired') === 'ideal'
                  ? 0
                  : params.channelPhaseDisturbanceDeg ?? 0
              }
              hasFreqSelective={
                (params.channelMode ?? 'impaired') === 'impaired' &&
                Boolean(params.channelFreqSelectiveEnabled)
              }
            />
          )}

          {activeStageTab === 'demod' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">
                  07. Receiver Systems — Envelope vs. Coherent Detector
                </span>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showTargetMessage}
                      onChange={(e) => setShowTargetMessage(e.target.checked)}
                      className="rounded border-slate-300 text-slate-900"
                    />
                    <span>Target Message (Dashed)</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showEnvelopeTrace}
                      onChange={(e) => setShowEnvelopeTrace(e.target.checked)}
                      className="rounded border-slate-300 text-amber-600"
                    />
                    <span>Envelope</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showCoherentTrace}
                      onChange={(e) => setShowCoherentTrace(e.target.checked)}
                      className="rounded border-slate-300 text-emerald-600"
                    />
                    <span>Coherent</span>
                  </label>
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showRawDiodeCap}
                      onChange={(e) => setShowRawDiodeCap(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Diode Capacitor (pre-DC)</span>
                  </label>
                </div>
              </div>

              <PlotlyChart
                data={demodTraces}
                layout={demodLayout}
                height={340}
              />
              <PlotlyChart
                data={demodSpectrumTraces}
                layout={demodSpectrumLayout}
                height={310}
              />
            </div>
          )}

          {activeStageTab === 'performance' && (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs">
                <span className="font-semibold text-slate-900">
                  Evaluate AM Receiver Output:
                </span>
                <div className="flex items-center gap-1 rounded-md bg-slate-100 p-0.5">
                  <button
                    type="button"
                    onClick={() => setPerfDetector('coherent')}
                    className={`rounded px-2.5 py-1 text-xs font-medium ${
                      perfDetector === 'coherent'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Coherent Synchronous
                  </button>
                  <button
                    type="button"
                    onClick={() => setPerfDetector('envelope')}
                    className={`rounded px-2.5 py-1 text-xs font-medium ${
                      perfDetector === 'envelope'
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Diode Envelope Detector
                  </button>
                </div>
              </div>

              <PerformanceAnalysisPanel
                title="08. Performance Analysis — AM Modulation & Recovery Fidelity"
                t={sim.t}
                originalSignal={sim.normalizedMessage.map(
                  (mn) => effectiveParams.carrierAmplitude * effectiveMu * mn
                )}
                recoveredSignal={
                  perfDetector === 'coherent' ? sim.demodCoherent : sim.demodEnvelope
                }
                originalLabel="Expected Demodulated Ac·μ·m_n(t)"
                recoveredLabel={
                  perfDetector === 'coherent'
                    ? 'Coherent Detector Output'
                    : 'Envelope Detector Output'
                }
                transmittedPowerW={metrics.measuredTotalPowerW}
                receivedPowerW={metrics.channelReceivedPowerW}
                noisePowerW={metrics.channelNoisePowerW}
                channelSnrDb={metrics.channelMeasuredSnrDb}
                theoreticalBandwidthHz={metrics.theoreticalBandwidthHz}
                measuredBandwidthHz={metrics.measuredBandwidthHz}
                extraMetrics={[
                  {
                    label: 'Modulation Index (μ)',
                    value: effectiveMu.toFixed(3),
                    sublabel: metrics.modulationRegime,
                  },
                  {
                    label: 'Carrier Power (Pc)',
                    value: `${metrics.carrierPowerW.toFixed(3)} W`,
                    sublabel: `Peak = ${metrics.measuredCarrierPeakV.toFixed(3)} V`,
                  },
                  {
                    label: 'Sideband Power (Psb)',
                    value: `${metrics.sidebandPowerW.toFixed(3)} W`,
                    sublabel: `USB = ${metrics.measuredUpperSidebandV.toFixed(3)} V`,
                  },
                  {
                    label: 'Power Efficiency (η)',
                    value: `${metrics.powerEfficiencyPct.toFixed(2)}%`,
                    sublabel: 'Max 33.33% for single-tone',
                  },
                  {
                    label: 'Env vs Coh RMSE',
                    value: `${metrics.envelopeRmseV.toFixed(3)} / ${metrics.coherentRmseV.toFixed(3)} V`,
                    sublabel: `ρ = ${metrics.envelopeCorrelation.toFixed(3)} / ${metrics.coherentCorrelation.toFixed(3)}`,
                  },
                ]}
                tableRows={[
                  {
                    parameter: 'Modulation Index (μ)',
                    measured: effectiveMu.toFixed(3),
                    expected: '≤ 1.000 for envelope',
                    unit: '—',
                    notes: metrics.modulationRegime,
                  },
                  {
                    parameter: 'Carrier / Sideband / Total Power',
                    measured: `${metrics.carrierPowerW.toFixed(3)} / ${metrics.sidebandPowerW.toFixed(3)} / ${metrics.measuredTotalPowerW.toFixed(3)}`,
                    expected: `${metrics.theoreticalTotalPowerW.toFixed(3)} W total`,
                    unit: 'W',
                    notes: `AM efficiency η = ${metrics.powerEfficiencyPct.toFixed(2)}%`,
                  },
                  ...(audioPlaybackResult
                    ? [
                        {
                          parameter: 'Audio Reconstruction Quality',
                          measured: `SNR ${audioPlaybackResult.outputSnrDb.toFixed(2)} dB · ρ=${audioPlaybackResult.correlation.toFixed(3)}`,
                          expected: 'High fidelity',
                          unit: 'dB',
                          notes: `RMSE = ${audioPlaybackResult.rmse.toFixed(4)}`,
                        },
                      ]
                    : []),
                  ...(videoFrameResult
                    ? [
                        {
                          parameter: 'Video Frame Reconstruction PSNR',
                          measured: `${videoFrameResult.psnrDb.toFixed(2)} dB · ρ=${videoFrameResult.correlation.toFixed(3)}`,
                          expected: '> 25 dB',
                          unit: 'dB',
                          notes: `MSE = ${videoFrameResult.mse.toExponential(2)}`,
                        },
                      ]
                    : []),
                ]}
              />
            </div>
          )}

          {activeStageTab === 'tests' && (
            <div className="rounded-lg border border-slate-200 bg-white p-5">
              <TestReportPanel
                title="AM Modulation & Demodulation Lab Verification Suite"
                subtitle="Validates mathematical AM, continuous-time waveforms, over-modulation, quadrature null, audio/video extraction, audio/video AM transmission, and channel noise effects."
                rows={testRows}
                onExecute={() => setTestRows(runAmLabTestSuite())}
                onReset={() => setTestRows(createNotTestedAmReport())}
              />
            </div>
          )}

          {/* Quantitative Telemetry Card */}
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <h2 className="text-sm font-semibold text-slate-900">
                AM Power, Channel &amp; Demodulation Telemetry
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                η = {metrics.powerEfficiencyPct.toFixed(2)}%
                {params.noiseEnabled &&
                  Number.isFinite(metrics.channelMeasuredSnrDb) &&
                  ` · Channel SNR = ${metrics.channelMeasuredSnrDb.toFixed(1)} dB`}
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Bandwidth (2W)
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {metrics.theoreticalBandwidthHz.toFixed(0)}{' '}
                  <span className="text-xs font-normal text-slate-500">Hz</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Measured: {metrics.measuredBandwidthHz.toFixed(1)} Hz
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Total Power (P<sub>t</sub>)
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {metrics.measuredTotalPowerW.toFixed(3)}{' '}
                  <span className="text-xs font-normal text-slate-500">W</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Theory: {metrics.theoreticalTotalPowerW.toFixed(3)} W
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Sideband Amp (USB/LSB)
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {metrics.measuredUpperSidebandV.toFixed(3)}{' '}
                  <span className="text-xs font-normal text-slate-500">V</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Theory (Ac·μ/2): {metrics.theoreticalSidebandV.toFixed(3)} V
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Detector Correlation (ρ)
                </div>
                <div className="mt-1 font-mono text-sm font-semibold text-slate-900 tabular-nums">
                  Env: {metrics.envelopeCorrelation.toFixed(3)}
                </div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-emerald-700 tabular-nums">
                  Coh: {metrics.coherentCorrelation.toFixed(3)}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Educational Theory & Experiments */}
      <LabEducationalPanel
        title="Conventional AM Theory, Audio/Video Inputs & Detection"
        summary="In conventional Amplitude Modulation (DSB-FC), the instantaneous carrier envelope varies linearly with the normalized message signal m_n(t) — whether generated mathematically, decoded from an audio file, or extracted from a video scanline. When μ ≤ 1, a diode-RC peak detector accurately recovers m(t); when μ > 1, envelope fold-over distortion requires coherent synchronous detection."
        equations={[
          {
            label: 'Conventional AM Time-Domain Signal',
            formula:
              's(t) = Ac [1 + μ·m_n(t)] cos(2πfc t)   |   r(t) = g·s(t) + n(t)',
            description:
              'Carrier amplitude Ac, modulation index μ = Am/Ac (when linked), channel gain g, and AWGN n(t).',
          },
          {
            label: 'AM Bandwidth & Power Distribution',
            formula:
              'BAM = 2W   |   Pt = Pc (1 + μ²·P_mn),   Pc = Ac²/2,   η = Psb / Pt',
            description:
              'Two symmetric sidebands occupy [fc − W, fc + W]; single-tone sine efficiency peaks at 33.33% when μ = 1.',
          },
          {
            label: 'Envelope RC Constraint & Coherent Product',
            formula:
              '1/fc ≪ τ = RC ≪ 1/W   |   v_coh(t) = LPF{ r(t) · 2 cos(2πfc t + Δφ) } − DC',
            description:
              'Coherent output scales by cos(Δφ); Δφ = 90° produces the quadrature null.',
          },
        ]}
        parameterNotes={[
          {
            name: 'Message Amplitude (Am)',
            unit: 'V',
            role: 'Peak amplitude of conditioned baseband message m(t).',
          },
          {
            name: 'Carrier Amplitude (Ac)',
            unit: 'V',
            role: 'Unmodulated carrier peak voltage; sets Pc = Ac²/2.',
          },
          {
            name: 'Modulation Index (μ)',
            unit: '—',
            role: 'Depth of modulation. μ < 1 under, μ = 1 critical, μ > 1 over-modulated.',
          },
          {
            name: 'Channel Gain (g) & SNR',
            unit: '× / dB',
            role: 'Simulates path attenuation and additive white Gaussian noise.',
          },
          {
            name: 'Envelope τ & LO Δφ',
            unit: 'ms / deg',
            role: 'Controls RC diagonal clipping vs. coherent synchronous phase alignment.',
          },
        ]}
        experiments={[
          {
            title: '1. Over-modulation Distortion (μ = 1.5)',
            goal: 'Set μ = 1.5 and compare the Diode Envelope Detector against the Coherent Detector.',
            expectedObservation:
              'The AM envelope folds over at 180° carrier phase reversals. The envelope detector suffers strong harmonic distortion (ρ drops, RMSE spikes), while the coherent detector still recovers a clean waveform (ρ ≈ 1.000).',
            onApply: () => {
              setIsSteppingFrames(false);
              setInputSource('math');
              setParams({
                ...DEFAULT_AM_PARAMS,
                messageAmplitude: 3.0,
                carrierAmplitude: 2.0,
                modulationIndex: 1.5,
                linkModulationIndex: true,
              });
              setActiveStageTab('demod');
            },
          },
          {
            title: '2. Audio AM Transmission Under AWGN',
            goal: 'Switch to Audio Input, enable AWGN at 12 dB SNR, and compare Envelope vs. Coherent audio playback.',
            expectedObservation:
              'Both time-domain traces and audio playback reveal audible background noise floor and clearer coherent recovery at lower SNR.',
            onApply: () => {
              handleSelectInputSource('audio');
              setParams((p) => ({
                ...p,
                noiseEnabled: true,
                channelSnrDb: 12,
                channelGain: 0.75,
                modulationIndex: 0.85,
                messageAmplitude: 1.7,
                carrierAmplitude: 2.0,
                carrierFrequency: 6000,
                samplingRate: 36000,
                messageBandwidthHz: 1800,
                lpfCutoffHz: 2200,
                envelopeTauMs: 0.4,
              }));
              setActiveStageTab('mod');
            },
          },
          {
            title: '3. Video Scanline & Frame Reconstruction',
            goal: 'Switch to Video Input and process a video frame in Luminance or RGB with μ = 0.8.',
            expectedObservation:
              'Scanline features (color-bar steps, spatial grating, moving disc) modulate the AM carrier and reconstruct into the recovered frame canvas.',
            onApply: () => {
              handleSelectInputSource('video');
              setParams((p) => ({
                ...p,
                noiseEnabled: true,
                channelSnrDb: 28,
                channelGain: 0.9,
                modulationIndex: 0.8,
                messageAmplitude: 1.6,
                carrierAmplitude: 2.0,
                carrierFrequency: 800,
                samplingRate: 8000,
                messageBandwidthHz: 140,
                lpfCutoffHz: 160,
                envelopeTauMs: 5.0,
              }));
              setActiveStageTab('mod');
            },
          },
        ]}
        helpSteps={[
          'Select Math Signal, Audio Input, or Video Input at the top to choose your message source m(t).',
          'In Audio or Video mode, upload your own file or use the built-in sample, adjust carrier, μ, channel SNR, and detector parameters, and inspect all 7 stages.',
          'Open the Test Suite tab to run automated verification checks across mathematical, audio, and video AM transmission.',
        ]}
      />
    </div>
  );
}
