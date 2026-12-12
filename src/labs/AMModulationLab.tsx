import { useEffect, useMemo, useRef, useState } from 'react';
import { Radio, RotateCcw } from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { AmSamplingAliasingPanel } from '../components/AmSamplingAliasingPanel';
import { AmSuperhetReceiverPanel } from '../components/AmSuperhetReceiverPanel';
import { ChannelAnalysisPanel } from '../components/ChannelAnalysisPanel';
import { ChannelControlsCard } from '../components/ChannelControlsCard';
import { ControlSlider } from '../components/ControlSlider';
import { CtSignalControls } from '../components/CtSignalControls';
import { LabEducationalPanel } from '../components/LabEducationalPanel';
import {
  AudioSourceControls,
  InputSourceSelector,
  VideoSourceControls,
  type LabInputSource,
} from '../components/MediaInputPanel';
import { MultimediaPerformanceSection } from '../components/MultimediaSuperhetPanel';
import { PerformanceAnalysisPanel } from '../components/PerformanceAnalysisPanel';
import { PlotlyChart } from '../components/PlotlyChart';
import { TestReportPanel } from '../components/TestReportPanel';
import { simulateAM } from '../dsp/am';
import { createNotTestedAmReport, runAmLabTestSuite } from '../dsp/amTests';
import {
  DEFAULT_CT_MESSAGE_CONFIG,
  generateCtMessageSamples,
  type CtMessageConfig,
} from '../dsp/ctMessageAdapter';
import type { LabTestReportRow } from '../dsp/dsbScTests';
import {
  decodeMultiChannelAudioFile,
  extractAudioInterval,
  extractAudioTrackFromVideoFile,
  extractFrameScanline,
  extractTemporalVideoSignal,
  extractVideoFramesFromFile,
  generateSyntheticStereoTestAudio,
  generateSyntheticVideoFrames,
  type AudioChannelChoice,
  type ExtractedVideoFrameData,
  type ExtractedVideoMetadata,
  type MultiChannelAudioData,
  type VideoComponentChoice,
  type VideoExtractionMode,
} from '../dsp/mediaInputs';
import {
  processFullAudioSuperhet,
  processFullVideoSuperhet,
  type FullAudioSuperhetResult,
  type FullVideoSuperhetResult,
} from '../dsp/superhetMedia';
import {
  createDefaultSuperhetParams,
  simulateSuperheterodyneLink,
  type SuperhetParams,
} from '../dsp/superheterodyne';
import type { AMParams, WindowType } from '../dsp/types';
import { createWavBlobFromMono, createWavBlobFromStereo } from '../dsp/webAudio';

export type AMInputSource = LabInputSource;

type AmStageTab = 'tx' | 'sampling' | 'channel' | 'receiver' | 'performance' | 'tests';

export const DEFAULT_AM_PARAMS: AMParams = {
  messageWaveform: 'sinusoid',
  messageAmplitude: 1.0,
  messageFrequency: 25,
  carrierAmplitude: 2.0,
  carrierFrequency: 400,
  modulationIndex: 0.5,
  linkModulationIndex: true,
  samplingRate: 8000,
  duration: 0.16,
  envelopeTauMs: 10,
  loPhaseErrorDeg: 0,
  loFreqOffsetHz: 0,
  windowType: 'hann',
  channelMode: 'impaired',
  channelGain: 0.9,
  noiseEnabled: false,
  channelSnrDb: 25,
  channelBandwidthEnabled: false,
  channelBandwidthHz: 240,
  channelPhaseDisturbanceDeg: 0,
  channelFreqSelectiveEnabled: false,
  channelFreqSelectiveTiltDb: 0,
  channelFreqSelectiveNotchDepthDb: 0,
  agcEnabled: true,
  lpfCutoffHz: 240,
  messageBandwidthHz: 1500,
};

function createAmSuperhetDefaults(source: AMInputSource): SuperhetParams {
  const base = createDefaultSuperhetParams(source === 'audio');
  if (source === 'audio') {
    return {
      ...base,
      modulationType: 'am',
      carrierFreqHz: 12000,
      carrierAmplitude: 2.0,
      amModIndex: 0.75,
      channelMode: 'impaired',
      channelGain: 0.9,
      noiseEnabled: false,
      channelSnrDb: 25,
      awgnMode: 'snr',
      awgnPowerW: 0.005,
      thermalNoiseEnabled: false,
      temperatureK: 290,
      noiseBandwidthHz: 4000,
      thermalPreampGainDb: 110,
      impulseNoiseEnabled: false,
      impulseAmplitude: 1.2,
      impulseRatePerSec: 12,
      impulseDurationMs: 1.5,
      narrowbandInterfererEnabled: false,
      narrowbandFreqHz: 12800,
      narrowbandAmplitude: 0.4,
      rfCenterFreqHz: 12000,
      rfBandwidthHz: 5000,
      ifTargetFreqHz: 3000,
      ifCenterFreqHz: 3000,
      ifBandwidthHz: 4200,
      amDetectorType: 'coherent',
      useDiodeRcEnvelope: true,
      envelopeTauMs: 0.5,
      basebandLpfCutoffHz: 2200,
      basebandLpfOrder: 4,
      basebandLpfType: 'butterworth',
      audioAmpGainDb: 0,
    };
  }
  if (source === 'video') {
    return {
      ...base,
      modulationType: 'am',
      carrierFreqHz: 800,
      carrierAmplitude: 2.0,
      amModIndex: 0.75,
      channelMode: 'impaired',
      channelGain: 0.9,
      noiseEnabled: false,
      channelSnrDb: 26,
      awgnMode: 'snr',
      awgnPowerW: 0.005,
      thermalNoiseEnabled: false,
      temperatureK: 290,
      noiseBandwidthHz: 400,
      thermalPreampGainDb: 110,
      impulseNoiseEnabled: false,
      impulseAmplitude: 1.0,
      impulseRatePerSec: 12,
      impulseDurationMs: 1.5,
      narrowbandInterfererEnabled: false,
      narrowbandFreqHz: 860,
      narrowbandAmplitude: 0.35,
      rfCenterFreqHz: 800,
      rfBandwidthHz: 360,
      ifTargetFreqHz: 200,
      ifCenterFreqHz: 200,
      ifBandwidthHz: 300,
      amDetectorType: 'coherent',
      useDiodeRcEnvelope: true,
      envelopeTauMs: 5.0,
      basebandLpfCutoffHz: 140,
      basebandLpfOrder: 4,
      basebandLpfType: 'butterworth',
      audioAmpGainDb: 0,
    };
  }
  return {
    ...base,
    modulationType: 'am',
    carrierFreqHz: 400,
    carrierAmplitude: 2.0,
    amModIndex: 0.5,
    channelMode: 'impaired',
    channelGain: 0.9,
    noiseEnabled: false,
    channelSnrDb: 25,
    awgnMode: 'snr',
    awgnPowerW: 0.005,
    thermalNoiseEnabled: false,
    temperatureK: 290,
    noiseBandwidthHz: 240,
    thermalPreampGainDb: 110,
    impulseNoiseEnabled: false,
    impulseAmplitude: 1.0,
    impulseRatePerSec: 15,
    impulseDurationMs: 1.5,
    narrowbandInterfererEnabled: false,
    narrowbandFreqHz: 440,
    narrowbandAmplitude: 0.35,
    rfCenterFreqHz: 400,
    rfBandwidthHz: 180,
    rfFilterOrder: 4,
    ifTargetFreqHz: 100,
    ifCenterFreqHz: 100,
    ifBandwidthHz: 120,
    ifFilterOrder: 5,
    amDetectorType: 'coherent',
    useDiodeRcEnvelope: true,
    envelopeTauMs: 10.0,
    basebandLpfCutoffHz: 80,
    basebandLpfOrder: 4,
    basebandLpfType: 'butterworth',
    audioAmpGainDb: 0,
  };
}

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
  const [superhetParams, setSuperhetParams] = useState<SuperhetParams>(() =>
    createAmSuperhetDefaults('math')
  );
  const [activeStageTab, setActiveStageTab] = useState<AmStageTab>('tx');
  const [samplingDemoRateHz, setSamplingDemoRateHz] = useState(1600);

  // Transmitter Plot Overlays
  const [showCarrierTrace, setShowCarrierTrace] = useState(false);
  const [showIdealEnvelope, setShowIdealEnvelope] = useState(true);
  const [zoomRfWindow, setZoomRfWindow] = useState(true);
  const [spectrumScale, setSpectrumScale] = useState<'linear' | 'db'>('linear');

  // Audio Input State (full duration end-to-end processing)
  const [audioData, setAudioData] = useState<MultiChannelAudioData>(() =>
    generateSyntheticStereoTestAudio(44100, 1.5)
  );
  const [audioChannel, setAudioChannel] = useState<AudioChannelChoice>('mono');
  const [preserveStereo, setPreserveStereo] = useState(true);
  const [audioStartSec, setAudioStartSec] = useState(0.05);
  const [audioIntervalDurSec, setAudioIntervalDurSec] = useState(0.03);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [origAudioUrl, setOrigAudioUrl] = useState<string | null>(null);
  const [recAudioUrl, setRecAudioUrl] = useState<string | null>(null);
  const [fullAudioResult, setFullAudioResult] =
    useState<FullAudioSuperhetResult | null>(null);
  const [fullAudioProgress, setFullAudioProgress] = useState<{
    pct: number;
    detail: string;
  } | null>(null);
  const audioRunIdRef = useRef(0);

  // Video Input State (full frame sequence processing)
  const [videoFrames, setVideoFrames] = useState<ExtractedVideoFrameData[]>(
    () => generateSyntheticVideoFrames(160, 120, 12, 2.0).frames
  );
  const [videoMeta, setVideoMeta] = useState<ExtractedVideoMetadata>(
    () => generateSyntheticVideoFrames(160, 120, 12, 2.0).metadata
  );
  const [videoAudioTrack, setVideoAudioTrack] =
    useState<MultiChannelAudioData | null>(null);
  const [selectedFrameIdx, setSelectedFrameIdx] = useState(0);
  const [extractionMode, setExtractionMode] =
    useState<VideoExtractionMode>('horizontal');
  const [scanPosIndex, setScanPosIndex] = useState(84);
  const [roiX, setRoiX] = useState(80);
  const [roiY, setRoiY] = useState(86);
  const [roiRadius, setRoiRadius] = useState(3);
  const [videoComponent, setVideoComponent] =
    useState<VideoComponentChoice>('luminance');
  const [videoExtractProgress, setVideoExtractProgress] = useState<number | null>(
    null
  );
  const [videoError, setVideoError] = useState<string | null>(null);
  const [fullVideoResult, setFullVideoResult] =
    useState<FullVideoSuperhetResult | null>(null);
  const [fullVideoProgress, setFullVideoProgress] = useState<{
    pct: number;
    detail: string;
  } | null>(null);
  const [videoRecAudioUrl, setVideoRecAudioUrl] = useState<string | null>(null);
  const videoRunIdRef = useRef(0);

  // Test suite state
  const [testRows, setTestRows] = useState<LabTestReportRow[]>(() =>
    createNotTestedAmReport()
  );

  // Switch source with calibrated AM RF/IF/Sampling defaults
  const handleSelectInputSource = (nextSource: AMInputSource) => {
    setInputSource(nextSource);
    const nextSh = createAmSuperhetDefaults(nextSource);
    setSuperhetParams(nextSh);
    if (nextSource === 'math') {
      setParams(DEFAULT_AM_PARAMS);
    } else if (nextSource === 'audio') {
      setParams((p) => ({
        ...p,
        messageAmplitude: 1.5,
        carrierAmplitude: 2.0,
        modulationIndex: p.linkModulationIndex ? 0.75 : p.modulationIndex,
        carrierFrequency: 12000,
        samplingRate: 48000,
        messageBandwidthHz: 2000,
        lpfCutoffHz: 2200,
        envelopeTauMs: 0.5,
        duration: audioIntervalDurSec,
        channelGain: nextSh.channelGain,
        noiseEnabled: nextSh.noiseEnabled,
        channelSnrDb: nextSh.channelSnrDb,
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
        lpfCutoffHz: 140,
        envelopeTauMs: 5.0,
        duration: 0.25,
        channelGain: nextSh.channelGain,
        noiseEnabled: nextSh.noiseEnabled,
        channelSnrDb: nextSh.channelSnrDb,
      }));
      setShowCarrierTrace(true);
    }
  };

  // Preview audio interval for real-time RF/Channel/9-stage oscilloscope inspection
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

  const effectiveMu = params.linkModulationIndex
    ? params.messageAmplitude / Math.max(0.1, params.carrierAmplitude)
    : params.modulationIndex;

  // Effective AM TX parameters combining active source + user TX/channel controls
  const effectiveParams = useMemo<AMParams>(() => {
    if (inputSource === 'audio' && audioInterval) {
      const fc = Math.max(2000, params.carrierFrequency);
      const fs = Math.max(
        params.samplingRate,
        Math.ceil(4.5 * (fc + (params.messageBandwidthHz ?? 2000)))
      );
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
      const targetFs = Math.max(
        params.samplingRate,
        ctConfig.samplingRateHz ?? params.samplingRate
      );
      const ctGen = generateCtMessageSamples(
        ctConfig,
        targetFs,
        params.duration
      );
      return {
        ...params,
        samplingRate: targetFs,
        messageAmplitude: ctConfig.amplitude,
        modulationIndex: params.linkModulationIndex
          ? ctConfig.amplitude / params.carrierAmplitude
          : params.modulationIndex,
        messageBandwidthHz: ctGen.bandwidthHz,
        rawMessageSamples: ctGen.samples,
        rawMessageSampleRate: targetFs,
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

  // 1) AM Transmitter simulation (Stage 1: Conventional DSB-FC TX)
  const sim = useMemo(() => simulateAM(effectiveParams), [effectiveParams]);
  const { metrics } = sim;

  // Synced Superheterodyne parameters (Stage 2 Channel + Stage 3 9-Stage Receiver)
  const syncedSuperhetParams = useMemo<SuperhetParams>(() => {
    const fc = effectiveParams.carrierFrequency;
    return {
      ...superhetParams,
      modulationType: 'am',
      carrierFreqHz: fc,
      carrierAmplitude: effectiveParams.carrierAmplitude,
      amModIndex: effectiveMu,
    };
  }, [superhetParams, effectiveParams.carrierFrequency, effectiveParams.carrierAmplitude, effectiveMu]);

  // 2) Full Channel + 9-Stage Superheterodyne Simulation (Real DSP on exact time vector)
  const superhetResult = useMemo(() => {
    const tArr = Array.from(sim.t);
    const mArr = Array.from(sim.message);
    return simulateSuperheterodyneLink(tArr, mArr, syncedSuperhetParams);
  }, [sim.t, sim.message, syncedSuperhetParams]);

  // Full-duration Original Audio Blob URL (never capped!)
  useEffect(() => {
    if (inputSource !== 'audio') {
      setOrigAudioUrl(null);
      return;
    }
    const blob =
      preserveStereo && audioData.channels >= 2
        ? createWavBlobFromStereo(audioData.left, audioData.right, audioData.sampleRate)
        : createWavBlobFromMono(
            audioChannel === 'left'
              ? audioData.left
              : audioChannel === 'right'
                ? audioData.right
                : audioData.mono,
            audioData.sampleRate
          );
    const url = URL.createObjectURL(blob);
    setOrigAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [inputSource, audioData, audioChannel, preserveStereo]);

  // Full-duration End-to-End Audio Superheterodyne Pipeline (no 2s cap!)
  useEffect(() => {
    if (inputSource !== 'audio') return;
    const runId = ++audioRunIdRef.current;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        setFullAudioProgress({ pct: 2, detail: 'Initializing full-duration AM link…' });
        const res = await processFullAudioSuperhet(
          audioData,
          audioChannel,
          preserveStereo,
          syncedSuperhetParams,
          {
            yieldToUi: true,
            abortSignal: controller.signal,
            onProgress: (pct, detail) => {
              if (audioRunIdRef.current === runId) {
                setFullAudioProgress({ pct, detail });
              }
            },
          }
        );
        if (audioRunIdRef.current !== runId || controller.signal.aborted) return;
        setFullAudioResult(res);
        setFullAudioProgress(null);
        setAudioError(null);
      } catch (err) {
        if (controller.signal.aborted || audioRunIdRef.current !== runId) return;
        setFullAudioProgress(null);
        setAudioError(
          err instanceof Error ? err.message : 'Full audio superheterodyne simulation failed.'
        );
      }
    }, 160);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [inputSource, audioData, audioChannel, preserveStereo, syncedSuperhetParams]);

  useEffect(() => {
    if (!fullAudioResult) {
      setRecAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(fullAudioResult.recoveredWavBlob);
    setRecAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [fullAudioResult]);

  // Full-sequence Video Superheterodyne Pipeline (all frames + optional audio track)
  useEffect(() => {
    if (inputSource !== 'video' || videoFrames.length === 0) return;
    const runId = ++videoRunIdRef.current;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        setFullVideoProgress({
          pct: 2,
          detail: `Processing ${videoFrames.length} frames through AM Superheterodyne…`,
        });
        const res = await processFullVideoSuperhet(
          videoFrames,
          videoMeta,
          syncedSuperhetParams,
          {
            scanMode: extractionMode,
            component: videoComponent,
            scanPosition: clampedScanPos,
            videoAudio: videoAudioTrack,
            yieldToUi: true,
            abortSignal: controller.signal,
            onProgress: (pct, detail) => {
              if (videoRunIdRef.current === runId) {
                setFullVideoProgress({ pct, detail });
              }
            },
          }
        );
        if (videoRunIdRef.current !== runId || controller.signal.aborted) return;
        setFullVideoResult(res);
        setFullVideoProgress(null);
        setVideoError(null);
      } catch (err) {
        if (controller.signal.aborted || videoRunIdRef.current !== runId) return;
        setFullVideoProgress(null);
        setVideoError(
          err instanceof Error ? err.message : 'Full video superheterodyne reconstruction failed.'
        );
      }
    }, 180);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [
    inputSource,
    videoFrames,
    videoMeta,
    videoAudioTrack,
    syncedSuperhetParams,
    extractionMode,
    videoComponent,
    clampedScanPos,
  ]);

  useEffect(() => {
    if (!fullVideoResult?.audioResult) {
      setVideoRecAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(fullVideoResult.audioResult.recoveredWavBlob);
    setVideoRecAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [fullVideoResult]);

  // Synchronized Modulation Index & Depth Handlers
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
    const clampedMu = Math.max(0, Math.min(2.2, newMu));
    setParams((prev) => ({
      ...prev,
      modulationIndex: clampedMu,
      messageAmplitude: prev.linkModulationIndex
        ? Number((clampedMu * prev.carrierAmplitude).toFixed(3))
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

  const handleCarrierFreqChange = (fc: number) => {
    setParams((p) => ({ ...p, carrierFrequency: fc }));
    setSuperhetParams((sp) => ({
      ...sp,
      carrierFreqHz: fc,
      rfCenterFreqHz: fc,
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
      handleSelectInputSource('audio');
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
    handleSelectInputSource('audio');
  };

  const handleVideoUpload = async (file: File) => {
    setVideoError(null);
    setVideoExtractProgress(0);
    const url = URL.createObjectURL(file);
    try {
      const [extracted, embeddedAudio] = await Promise.all([
        extractVideoFramesFromFile(url, file.name, 160, 72, (pct) =>
          setVideoExtractProgress(pct)
        ),
        extractAudioTrackFromVideoFile(file),
      ]);
      setVideoMeta({
        ...extracted.metadata,
        hasAudioTrack: Boolean(embeddedAudio),
      });
      setVideoFrames(extracted.frames);
      setVideoAudioTrack(embeddedAudio);
      setSelectedFrameIdx(0);
      setScanPosIndex(Math.floor(extracted.metadata.extractHeight / 2));
      setRoiX(Math.floor(extracted.metadata.extractWidth / 2));
      setRoiY(Math.floor(extracted.metadata.extractHeight / 2));
      handleSelectInputSource('video');
    } catch (err) {
      setVideoError(
        err instanceof Error ? err.message : 'Failed to extract video frames.'
      );
    } finally {
      URL.revokeObjectURL(url);
      setVideoExtractProgress(null);
    }
  };

  const handleLoadSampleVideo = () => {
    const syn = generateSyntheticVideoFrames(160, 120, 12, 2.0);
    setVideoMeta(syn.metadata);
    setVideoFrames(syn.frames);
    setVideoAudioTrack(null);
    setSelectedFrameIdx(0);
    setScanPosIndex(84);
    setRoiX(80);
    setRoiY(86);
    setVideoError(null);
    handleSelectInputSource('video');
  };

  const tMs = useMemo(() => Array.from(sim.t, (v) => v * 1000), [sim.t]);

  const basebandTraces = useMemo<Data[]>(() => {
    return [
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
                ? `Temporal ROI (${roiX},${roiY})`
                : `Extracted Scanline (${videoComponent})`
              : 'Raw Message',
        line: { color: '#64748b', width: 1.5 },
      },
      {
        x: tMs,
        y: Array.from(sim.message),
        type: 'scatter',
        mode: 'lines',
        name: 'Conditioned Message m(t)',
        line: { color: '#059669', width: 2 },
      },
    ];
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
        name: 'AM Modulated s(t) = Ac[1 + μ·m_n(t)]cos(2πfct)',
        line: { color: '#2563eb', width: 1.4 },
      },
    ];

    if (inputSource === 'math') {
      traces.push({
        x: xSlice,
        y: Array.from(sim.message.subarray(0, maxPts)),
        type: 'scatter',
        mode: 'lines',
        name: 'Baseband Message m(t)',
        line: { color: '#059669', width: 2 },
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
    showIdealEnvelope,
  ]);

  const txSpectrumTraces = useMemo<Data[]>(() => {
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
        name: 'AM Transmitter Spectrum |S(f)|',
        line: { color: '#2563eb', width: 2 },
        fill: spectrumScale === 'linear' ? 'tozeroy' : undefined,
        fillcolor: 'rgba(37, 99, 235, 0.10)',
      },
      {
        x: freqs,
        y: msgY,
        type: 'scatter',
        mode: 'lines',
        name: 'Baseband Message |M(f)|',
        line: { color: '#059669', width: 1.8, dash: 'dot' },
      },
    ];
  }, [sim.spectrumModulated, sim.spectrumMessage, spectrumScale]);

  const txSpectrumLayout = useMemo<Partial<Layout>>(() => {
    const fc = effectiveParams.carrierFrequency;
    const bw =
      inputSource === 'math'
        ? params.messageFrequency
        : (params.messageBandwidthHz ?? 200);
    const maxSpan = Math.min(
      effectiveParams.samplingRate / 2,
      Math.max(fc + bw * 2.5, 150)
    );
    return {
      title: {
        text: `Stage 1 AM RF Spectrum — Carrier fc=${fc} Hz & Sidebands (B_AM = 2W = ${(2 * bw).toFixed(0)} Hz)`,
      },
      xaxis: { title: { text: 'Frequency f (Hz)' }, range: [0, maxSpan] },
      yaxis: {
        title: { text: spectrumScale === 'linear' ? 'Amplitude (V)' : 'Magnitude (dBV)' },
        range: spectrumScale === 'db' ? [-85, 20] : undefined,
      },
    };
  }, [
    effectiveParams.carrierFrequency,
    effectiveParams.samplingRate,
    inputSource,
    params.messageFrequency,
    params.messageBandwidthHz,
    spectrumScale,
  ]);

  const shMetrics = superhetResult.metrics;

  return (
    <div className="space-y-6">
      {/* Header & Regime Telemetry */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700">
            <Radio className="h-3.5 w-3.5" />
            <span>End-to-End Communication Systems Simulator · Conventional AM (DSB-FC)</span>
          </div>
          <h1 className="mt-0.5 text-xl font-bold text-slate-900">
            AM Modulation, Multi-Noise Channel &amp; 9-Stage Superheterodyne Lab
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            Complete 3-stage conventional amplitude modulation architecture: AM Transmitter (math, full-duration audio,
            or full-sequence video) → Multi-Noise Communication Channel → Interactive 9-Stage Superheterodyne Receiver.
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
              ? `▲ Over-modulated (μ = ${effectiveMu.toFixed(2)} · ${(effectiveMu * 100).toFixed(0)}%)`
              : metrics.modulationRegime === 'Critical (100%)'
                ? `● Critical 100% (μ = ${effectiveMu.toFixed(2)})`
                : `● Under-modulated (μ = ${effectiveMu.toFixed(2)} · ${(effectiveMu * 100).toFixed(0)}%)`}
          </div>

          <button
            type="button"
            onClick={() => {
              setInputSource('math');
              setParams(DEFAULT_AM_PARAMS);
              setSuperhetParams(createAmSuperhetDefaults('math'));
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </button>
        </div>
      </div>

      {/* Input Source + Modulation Depth Quick Regimes + Explicit 3-Stage Pipeline Tabs */}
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
          <span className="text-xs font-semibold text-slate-700">AM Regimes:</span>
          <button
            type="button"
            onClick={() => handleMuChange(0.5)}
            className={`rounded-md border px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
              Math.abs(effectiveMu - 0.5) < 0.05
                ? 'border-blue-600 bg-blue-50 text-blue-800'
                : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
            }`}
          >
            Under (μ=0.50 / 50%)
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
            Critical (μ=1.00 / 100%)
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
            Over (μ=1.50 / 150%)
          </button>
        </div>

        {/* 3-Stage Architecture Navigation */}
        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 p-1">
          <button
            type="button"
            onClick={() => setActiveStageTab('tx')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'tx'
                ? 'bg-white text-slate-900 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            1. AM Transmitter
          </button>
          <button
            type="button"
            onClick={() => setActiveStageTab('sampling')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'sampling'
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            Sampling &amp; Aliasing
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
            2. Communication Channel
          </button>
          <button
            type="button"
            onClick={() => setActiveStageTab('receiver')}
            className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
              activeStageTab === 'receiver'
                ? 'bg-white text-blue-700 shadow-xs'
                : 'text-slate-600 hover:text-slate-900'
            }`}
          >
            3. 9-Stage Superhet Receiver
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
        {/* Left Controls Sidebar */}
        <aside className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
          {/* Source Controls */}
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
                    All CT &amp; Expr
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
                    max={250}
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
                      samplingRate: next.samplingRateHz ?? p.samplingRate,
                      modulationIndex: p.linkModulationIndex
                        ? next.amplitude / p.carrierAmplitude
                        : p.modulationIndex,
                    }));
                  }}
                  freqRange={{ min: 5, max: 150, step: 1 }}
                  amplitudeRange={{ min: 0.2, max: 4.0, step: 0.1 }}
                  showSamplingControl
                  label="Continuous-Time / Expression m(t)"
                />
              )}
            </div>
          )}

          {inputSource === 'audio' && (
            <div className="space-y-3">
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
                messageBandwidthHz={params.messageBandwidthHz ?? 2000}
                onMessageBandwidthChange={(v) =>
                  setParams((p) => ({ ...p, messageBandwidthHz: v }))
                }
              />
              {audioData.channels >= 2 && (
                <label className="flex items-center justify-between gap-2 rounded border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-700 cursor-pointer">
                  <span>Preserve Full Stereo (L + R) Recovery</span>
                  <input
                    type="checkbox"
                    checked={preserveStereo}
                    onChange={(e) => setPreserveStereo(e.target.checked)}
                    className="h-4 w-4 rounded border-slate-300 text-blue-600"
                  />
                </label>
              )}
            </div>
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
              videoProgress={videoExtractProgress}
              videoError={videoError}
              messageBandwidthHz={params.messageBandwidthHz ?? 140}
              onMessageBandwidthChange={(v) =>
                setParams((p) => ({ ...p, messageBandwidthHz: v }))
              }
            />
          )}

          {/* Stage 1: Conventional AM Modulator & Synchronized Modulation Depth */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              1. Conventional AM Modulator (DSB-FC)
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
              min={inputSource === 'audio' ? 2000 : 120}
              max={inputSource === 'audio' ? 24000 : 1500}
              step={inputSource === 'audio' ? 250 : 10}
              unit="Hz"
              decimals={0}
              onChange={handleCarrierFreqChange}
            />

            <div className="rounded-md border border-slate-200 bg-slate-50 p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-800">
                  Modulation Index &amp; Depth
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
                label="Modulation Index (μ)"
                value={effectiveMu}
                min={0.0}
                max={2.2}
                step={0.05}
                unit="—"
                decimals={2}
                onChange={handleMuChange}
              />
              <ControlSlider
                label="Modulation Depth (%)"
                value={effectiveMu * 100}
                min={0}
                max={220}
                step={5}
                unit="%"
                decimals={0}
                onChange={(pct) => handleMuChange(pct / 100)}
              />
            </div>
          </div>

          {/* Stage 2: Multi-Noise Communication Channel */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 block">
              2. Communication Channel
            </span>
            <ChannelControlsCard
              showMultiNoise
              channelMode={superhetParams.channelMode}
              onChannelModeChange={(m) => {
                setSuperhetParams((p) => ({ ...p, channelMode: m }));
                setParams((p) => ({ ...p, channelMode: m }));
              }}
              channelGain={superhetParams.channelGain}
              onChannelGainChange={(v) => {
                setSuperhetParams((p) => ({ ...p, channelGain: v }));
                setParams((p) => ({ ...p, channelGain: v }));
              }}
              noiseEnabled={superhetParams.noiseEnabled}
              onNoiseEnabledChange={(v) => {
                setSuperhetParams((p) => ({ ...p, noiseEnabled: v }));
                setParams((p) => ({ ...p, noiseEnabled: v }));
              }}
              awgnMode={superhetParams.awgnMode ?? 'snr'}
              onAwgnModeChange={(mode) =>
                setSuperhetParams((p) => ({ ...p, awgnMode: mode }))
              }
              channelSnrDb={superhetParams.channelSnrDb}
              onChannelSnrDbChange={(v) => {
                setSuperhetParams((p) => ({ ...p, channelSnrDb: v }));
                setParams((p) => ({ ...p, channelSnrDb: v }));
              }}
              awgnPowerW={superhetParams.awgnPowerW ?? 0.005}
              onAwgnPowerWChange={(v) =>
                setSuperhetParams((p) => ({ ...p, awgnPowerW: v }))
              }
              thermalNoiseEnabled={Boolean(superhetParams.thermalNoiseEnabled)}
              onThermalNoiseEnabledChange={(v) =>
                setSuperhetParams((p) => ({ ...p, thermalNoiseEnabled: v }))
              }
              temperatureK={superhetParams.temperatureK ?? 290}
              onTemperatureKChange={(v) =>
                setSuperhetParams((p) => ({ ...p, temperatureK: v }))
              }
              noiseBandwidthHz={superhetParams.noiseBandwidthHz ?? 240}
              onNoiseBandwidthHzChange={(v) =>
                setSuperhetParams((p) => ({ ...p, noiseBandwidthHz: v }))
              }
              thermalPreampGainDb={superhetParams.thermalPreampGainDb ?? 110}
              onThermalPreampGainDbChange={(v) =>
                setSuperhetParams((p) => ({ ...p, thermalPreampGainDb: v }))
              }
              impulseNoiseEnabled={Boolean(superhetParams.impulseNoiseEnabled)}
              onImpulseNoiseEnabledChange={(v) =>
                setSuperhetParams((p) => ({ ...p, impulseNoiseEnabled: v }))
              }
              impulseAmplitude={superhetParams.impulseAmplitude ?? 1.0}
              onImpulseAmplitudeChange={(v) =>
                setSuperhetParams((p) => ({ ...p, impulseAmplitude: v }))
              }
              impulseRatePerSec={superhetParams.impulseRatePerSec ?? 15}
              onImpulseRatePerSecChange={(v) =>
                setSuperhetParams((p) => ({ ...p, impulseRatePerSec: v }))
              }
              impulseDurationMs={superhetParams.impulseDurationMs ?? 1.5}
              onImpulseDurationMsChange={(v) =>
                setSuperhetParams((p) => ({ ...p, impulseDurationMs: v }))
              }
              narrowbandInterfererEnabled={Boolean(
                superhetParams.narrowbandInterfererEnabled
              )}
              onNarrowbandInterfererEnabledChange={(v) =>
                setSuperhetParams((p) => ({ ...p, narrowbandInterfererEnabled: v }))
              }
              narrowbandFreqHz={superhetParams.narrowbandFreqHz ?? 440}
              onNarrowbandFreqHzChange={(v) =>
                setSuperhetParams((p) => ({ ...p, narrowbandFreqHz: v }))
              }
              narrowbandFreqMaxHz={Math.round(effectiveParams.samplingRate * 0.45)}
              narrowbandAmplitude={superhetParams.narrowbandAmplitude ?? 0.35}
              onNarrowbandAmplitudeChange={(v) =>
                setSuperhetParams((p) => ({ ...p, narrowbandAmplitude: v }))
              }
              bandwidthLimitEnabled={superhetParams.channelBandwidthEnabled}
              onBandwidthLimitEnabledChange={(v) =>
                setSuperhetParams((p) => ({ ...p, channelBandwidthEnabled: v }))
              }
              channelBandwidthHz={superhetParams.channelBandwidthHz}
              onChannelBandwidthHzChange={(v) =>
                setSuperhetParams((p) => ({ ...p, channelBandwidthHz: v }))
              }
              bwMinHz={inputSource === 'audio' ? 500 : 20}
              bwMaxHz={inputSource === 'audio' ? 12000 : 1200}
              bwStepHz={inputSource === 'audio' ? 100 : 10}
              phaseDistortionDeg={superhetParams.channelPhaseDistortionDeg}
              onPhaseDistortionDegChange={(v) =>
                setSuperhetParams((p) => ({ ...p, channelPhaseDistortionDeg: v }))
              }
              freqSelectiveEnabled={superhetParams.channelFreqSelectiveEnabled}
              onFreqSelectiveEnabledChange={(v) =>
                setSuperhetParams((p) => ({ ...p, channelFreqSelectiveEnabled: v }))
              }
              freqSelectiveTiltDb={superhetParams.channelFreqSelectiveTiltDb}
              onFreqSelectiveTiltDbChange={(v) =>
                setSuperhetParams((p) => ({ ...p, channelFreqSelectiveTiltDb: v }))
              }
              freqSelectiveNotchDepthDb={
                superhetParams.channelFreqSelectiveNotchDepthDb
              }
              onFreqSelectiveNotchDepthDbChange={(v) =>
                setSuperhetParams((p) => ({
                  ...p,
                  channelFreqSelectiveNotchDepthDb: v,
                }))
              }
            />
          </div>

          {/* Sampling & Window */}
          <div className="space-y-3 border-t border-slate-100 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Simulation Grid
            </span>
            <ControlSlider
              label="Sampling Rate (fs)"
              value={effectiveParams.samplingRate}
              min={inputSource === 'audio' ? 16000 : 2000}
              max={inputSource === 'audio' ? 96000 : 20000}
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

        {/* Right Visualization Workspace */}
        <div className="space-y-5 lg:col-span-8">
          {!metrics.nyquistCarrierValid && activeStageTab !== 'sampling' && (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-2.5 text-xs text-amber-900">
              ▲ Sampling warning: f<sub>s</sub> ({effectiveParams.samplingRate} Hz) should exceed
              2(f<sub>c</sub> + W) to prevent RF carrier aliasing.
            </div>
          )}

          {/* STAGE 1: AM TRANSMITTER */}
          {activeStageTab === 'tx' && (
            <div className="space-y-4">
              {inputSource !== 'math' && (
                <div className="rounded-lg border border-slate-200 bg-white p-3">
                  <PlotlyChart
                    data={basebandTraces}
                    layout={{
                      title: {
                        text:
                          inputSource === 'audio'
                            ? `Baseband Audio Preview (${audioChannel}) & Conditioned m(t)`
                            : `Video ${extractionMode === 'temporal-roi' ? 'Temporal ROI' : 'Scanline'} & Conditioned m(t)`,
                      },
                      xaxis: { title: { text: 'Time t (ms)' } },
                      yaxis: { title: { text: 'Amplitude (V / norm)' } },
                    }}
                    height={240}
                  />
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
                <span className="font-semibold text-slate-900">
                  Stage 1 — AM Transmitter Waveform &amp; Envelope
                </span>
                <div className="flex flex-wrap items-center gap-4">
                  <label className="flex items-center gap-1.5 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={showIdealEnvelope}
                      onChange={(e) => setShowIdealEnvelope(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600"
                    />
                    <span>Envelope ±Ac|1 + μ·m_n(t)|</span>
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
                  {inputSource !== 'math' && effectiveParams.carrierFrequency > 1500 && (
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

              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <PlotlyChart
                  data={modulationTraces}
                  layout={{
                    title: {
                      text: `AM Transmitter s(t) = Ac[1 + μ·m_n(t)]cos(2πfct)  [μ=${effectiveMu.toFixed(2)} · ${(effectiveMu * 100).toFixed(0)}%]`,
                    },
                    xaxis: { title: { text: 'Time t (ms)' } },
                    yaxis: { title: { text: 'Voltage (V)' } },
                  }}
                  height={350}
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs">
                <div className="font-mono text-slate-700 tabular-nums">
                  Theory B<sub>AM</sub> = 2W = {metrics.theoreticalBandwidthHz.toFixed(0)} Hz ·
                  Measured Span = {metrics.measuredBandwidthHz.toFixed(1)} Hz ·
                  P<sub>c</sub> = {metrics.carrierPowerW.toFixed(2)} W ·
                  P<sub>sb</sub> = {metrics.sidebandPowerW.toFixed(2)} W ·
                  η = {metrics.powerEfficiencyPct.toFixed(2)}%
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

              <div className="rounded-lg border border-slate-200 bg-white p-3">
                <PlotlyChart
                  data={txSpectrumTraces}
                  layout={txSpectrumLayout}
                  height={340}
                />
              </div>
            </div>
          )}

          {/* SAMPLING & ALIASING DEMONSTRATION */}
          {activeStageTab === 'sampling' && (
            <AmSamplingAliasingPanel
              fm={params.messageFrequency}
              fc={params.carrierFrequency}
              fs={samplingDemoRateHz}
              ac={params.carrierAmplitude}
              mu={effectiveMu}
              windowType={params.windowType}
              inputSourceNote={
                inputSource !== 'math'
                  ? 'Note: Sampling & Aliasing uses the conventional single-tone AM formula s(t) = Ac[1 + μcos(2πfmt)]cos(2πfct) with the parameters below.'
                  : null
              }
              onFmChange={(v) => setParams((p) => ({ ...p, messageFrequency: v }))}
              onFcChange={handleCarrierFreqChange}
              onFsChange={setSamplingDemoRateHz}
              onAcChange={handleAcChange}
              onMuChange={handleMuChange}
              onApplyPreset={(preset) => {
                setInputSource('math');
                setMathMode('classic');
                setParams((p) => ({
                  ...p,
                  messageWaveform: 'sinusoid',
                  messageFrequency: preset.fm,
                  carrierFrequency: preset.fc,
                  carrierAmplitude: preset.ac,
                  modulationIndex: preset.mu,
                  messageAmplitude: Number((preset.mu * preset.ac).toFixed(3)),
                  linkModulationIndex: true,
                }));
                setSuperhetParams((sp) => ({
                  ...sp,
                  carrierFreqHz: preset.fc,
                  rfCenterFreqHz: preset.fc,
                  carrierAmplitude: preset.ac,
                  amModIndex: preset.mu,
                }));
                setSamplingDemoRateHz(preset.fs);
              }}
            />
          )}

          {/* STAGE 2: COMMUNICATION CHANNEL */}
          {activeStageTab === 'channel' && (
            <ChannelAnalysisPanel
              title="Stage 2 — Communication Channel (Multi-Noise, Fading, Phase & Passband)"
              channelMode={superhetParams.channelMode}
              t={superhetResult.t}
              transmitted={superhetResult.transmittedSignal}
              received={superhetResult.channelOnlySignal}
              noise={superhetResult.channelNoise}
              thermalNoise={superhetResult.channelThermalNoise}
              awgnNoise={superhetResult.channelAwgnNoise}
              impulseNoise={superhetResult.channelImpulseNoise}
              narrowbandNoise={superhetResult.channelNarrowbandNoise}
              channelFreqsHz={superhetResult.channelFreqsHz}
              channelResponseMag={superhetResult.channelResponseMag}
              spectrumTx={superhetResult.spectrumTx}
              spectrumRx={superhetResult.spectrumChannelRx}
              minSpectrumFreqHz={Math.max(
                0,
                effectiveParams.carrierFrequency - (inputSource === 'audio' ? 5000 : 300)
              )}
              maxSpectrumFreqHz={Math.min(
                shMetrics.fsUsedHz * 0.5,
                effectiveParams.carrierFrequency + (inputSource === 'audio' ? 5000 : 300)
              )}
              txPowerW={shMetrics.txPowerW}
              rxPowerW={shMetrics.channelRxPowerW}
              noisePowerW={shMetrics.channelNoisePowerW}
              measuredSnrDb={shMetrics.channelSnrDb}
              inputSnrDb={shMetrics.channelInputSnrDb}
              outputSnrDb={shMetrics.channelOutputSnrDb}
              thermalTheoreticalPowerW={shMetrics.channelThermalTheoreticalW}
              thermalNoisePowerDbm={shMetrics.channelThermalDbm}
              thermalNoisePowerW={shMetrics.channelThermalPowerW}
              awgnPowerW={shMetrics.channelAwgnPowerW}
              impulsePowerW={shMetrics.channelImpulsePowerW}
              interferencePowerW={shMetrics.channelInterferencePowerW}
              effectiveBandwidthHz={
                superhetParams.channelMode === 'impaired' &&
                superhetParams.channelBandwidthEnabled
                  ? superhetParams.channelBandwidthHz
                  : Infinity
              }
              effectiveGain={
                superhetParams.channelMode === 'ideal' ? 1 : superhetParams.channelGain
              }
              phaseDistortionDeg={
                superhetParams.channelMode === 'ideal'
                  ? 0
                  : superhetParams.channelPhaseDistortionDeg
              }
              hasFreqSelective={
                superhetParams.channelMode === 'impaired' &&
                superhetParams.channelFreqSelectiveEnabled
              }
            />
          )}

          {/* STAGE 3: 9-STAGE SUPERHETERODYNE RECEIVER + FULL AUDIO/VIDEO OUTPUT */}
          {activeStageTab === 'receiver' && (
            <AmSuperhetReceiverPanel
              params={syncedSuperhetParams}
              onChange={(next) => {
                setSuperhetParams(next);
                setParams((p) => ({
                  ...p,
                  carrierFrequency: next.carrierFreqHz,
                  carrierAmplitude: next.carrierAmplitude,
                  modulationIndex: next.amModIndex,
                  loPhaseErrorDeg: next.loPhaseDeg,
                  loFreqOffsetHz: next.loFreqOffsetHz,
                  agcEnabled: next.agcEnabled,
                  lpfCutoffHz: next.basebandLpfCutoffHz,
                  envelopeTauMs: next.envelopeTauMs ?? p.envelopeTauMs,
                }));
              }}
              result={superhetResult}
              inputSource={inputSource}
              audioData={audioData}
              origAudioUrl={origAudioUrl}
              recAudioUrl={recAudioUrl}
              fullAudioResult={fullAudioResult}
              fullAudioProgress={fullAudioProgress}
              fullAudioError={audioError}
              videoFrames={videoFrames}
              selectedFrameIdx={selectedFrameIdx}
              onFrameIdxChange={setSelectedFrameIdx}
              extractionMode={extractionMode}
              scanPosition={clampedScanPos}
              roiX={roiX}
              roiY={roiY}
              roiRadius={roiRadius}
              videoComponent={videoComponent}
              fullVideoResult={fullVideoResult}
              fullVideoProgress={fullVideoProgress}
              fullVideoError={videoError}
              videoRecAudioUrl={videoRecAudioUrl}
            />
          )}

          {/* PERFORMANCE ANALYSIS */}
          {activeStageTab === 'performance' && (
            <div className="space-y-5">
              <PerformanceAnalysisPanel
                title="End-to-End AM Superheterodyne Performance Analysis"
                t={superhetResult.t}
                originalSignal={superhetResult.originalMessage}
                recoveredSignal={superhetResult.recoveredOutput}
                originalLabel="Transmitted Message m(t)"
                recoveredLabel={`Superhet Stage 9 Output (${shMetrics.detectorUsed})`}
                transmittedPowerW={shMetrics.txPowerW}
                receivedPowerW={shMetrics.channelRxPowerW}
                noisePowerW={shMetrics.channelNoisePowerW}
                channelSnrDb={shMetrics.channelSnrDb}
                theoreticalBandwidthHz={metrics.theoreticalBandwidthHz}
                measuredBandwidthHz={metrics.measuredBandwidthHz}
                extraMetrics={[
                  {
                    label: 'Modulation Index (μ)',
                    value: `${effectiveMu.toFixed(2)} (${(effectiveMu * 100).toFixed(0)}%)`,
                    sublabel: metrics.modulationRegime,
                  },
                  {
                    label: 'Power Efficiency (η)',
                    value: `${metrics.powerEfficiencyPct.toFixed(2)}%`,
                    sublabel: `Pc=${metrics.carrierPowerW.toFixed(2)}W, Psb=${metrics.sidebandPowerW.toFixed(2)}W`,
                  },
                  {
                    label: 'Friis Noise Figure',
                    value: `${shMetrics.cascadedNoiseFigureDb.toFixed(2)} dB`,
                    sublabel: `Sensitivity ${shMetrics.thermalSensitivityDbm.toFixed(1)} dBm`,
                  },
                  {
                    label: 'Conv. Gain / Image Rej',
                    value: `${shMetrics.conversionGainDb.toFixed(1)} / ${shMetrics.rfImageRejectionDb.toFixed(1)} dB`,
                    sublabel: `IF Adj Rej = ${shMetrics.ifAdjacentRejectionDb.toFixed(1)} dB`,
                  },
                ]}
                tableRows={[
                  {
                    parameter: 'Modulation Index & Depth',
                    measured: `μ = ${effectiveMu.toFixed(3)} (${(effectiveMu * 100).toFixed(1)}%)`,
                    expected: '≤ 1.000 (100%) for envelope',
                    unit: '—',
                    notes: metrics.modulationRegime,
                  },
                  {
                    parameter: 'RF / LO / IF Plan',
                    measured: `${shMetrics.rfFreqHz.toFixed(0)} / ${shMetrics.loActualFreqHz.toFixed(0)} / ${shMetrics.ifActualFreqHz.toFixed(0)}`,
                    expected: `f_image = ${shMetrics.imageFreqHz.toFixed(0)} Hz`,
                    unit: 'Hz',
                    notes: superhetParams.injectionMode === 'high-side' ? 'High-side LO' : 'Low-side LO',
                  },
                  {
                    parameter: 'Friis Cascaded Noise Figure',
                    measured: shMetrics.cascadedNoiseFigureDb.toFixed(3),
                    expected: 'Dominated by RF + LNA',
                    unit: 'dB',
                    notes: `F_total = ${shMetrics.cascadedNoiseFactor.toFixed(3)}`,
                  },
                ]}
              />

              {(inputSource === 'audio' || inputSource === 'video') && (
                <MultimediaPerformanceSection
                  fullAudioResult={inputSource === 'audio' ? fullAudioResult : null}
                  fullVideoResult={inputSource === 'video' ? fullVideoResult : null}
                  selectedFrameIdx={selectedFrameIdx}
                />
              )}
            </div>
          )}

          {/* TEST SUITE */}
          {activeStageTab === 'tests' && (
            <div className="rounded-lg border border-slate-200 bg-white p-5">
              <TestReportPanel
                title="Conventional AM &amp; Superheterodyne Verification Suite"
                subtitle="Validates conventional AM sidebands, power efficiency, over-modulation, quadrature null, audio/video extraction, multi-noise channel effects, and 9-stage superheterodyne recovery."
                rows={testRows}
                onExecute={() => setTestRows(runAmLabTestSuite())}
                onReset={() => setTestRows(createNotTestedAmReport())}
              />
            </div>
          )}

          {/* Compact Telemetry Strip */}
          <div className="rounded-lg border border-slate-200 bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <h2 className="text-sm font-semibold text-slate-900">
                End-to-End AM Link Telemetry
              </h2>
              <span className="font-mono text-xs text-slate-500 tabular-nums">
                η = {metrics.powerEfficiencyPct.toFixed(2)}% · Friis NF ={' '}
                {shMetrics.cascadedNoiseFigureDb.toFixed(2)} dB · Output SNR ={' '}
                {shMetrics.outputSnrDb.toFixed(1)} dB
              </span>
            </div>

            <div className="mt-3 grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  TX Bandwidth (2W)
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
                  P<sub>c</sub>={metrics.carrierPowerW.toFixed(2)}W · P<sub>sb</sub>=
                  {metrics.sidebandPowerW.toFixed(2)}W
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Superhet IF / Image
                </div>
                <div className="mt-1 font-mono text-base font-semibold text-slate-900 tabular-nums">
                  {shMetrics.ifActualFreqHz.toFixed(0)} / {shMetrics.imageFreqHz.toFixed(0)} Hz
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Img Rej: {shMetrics.rfImageRejectionDb.toFixed(1)} dB
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Link Fidelity (ρ / RMSE)
                </div>
                <div className="mt-1 font-mono text-base font-semibold text-emerald-700 tabular-nums">
                  ρ = {shMetrics.correlation.toFixed(4)}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  RMSE = {shMetrics.rmse.toFixed(4)} V
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Educational Theory & Guided Experiments */}
      <LabEducationalPanel
        title="Conventional AM (DSB-FC) & Superheterodyne Receiver Theory"
        summary="In Conventional Amplitude Modulation, the transmitter generates s(t) = Ac[1 + μ·m_n(t)]cos(2πfct). After propagating through an impaired multi-noise channel (Thermal kTB, AWGN, Impulse bursts, Narrowband interference, bandwidth limiting, and fading), the 9-stage Superheterodyne receiver selects the RF channel, amplifies via a low-noise LNA, downconverts with an LO/Mixer to a fixed Intermediate Frequency (IF), filters adjacent stations, and recovers m(t) via Envelope or Coherent detection."
        equations={[
          {
            label: 'Conventional AM Transmitter & Sidebands',
            formula:
              's(t) = Ac [1 + μ·m_n(t)] cos(2πfc t)   |   BAM = 2W   |   Pt = Pc (1 + μ²·P_mn)',
            description:
              'Modulation index μ = Am/Ac (or depth 100·μ%). Envelope distortion occurs above μ = 1.0 (100%).',
          },
          {
            label: 'Multi-Source Channel & Thermal Floor',
            formula:
              'N_thermal = k·T·B   |   r(t) = H_ch{s(t)} + n_thermal(t) + n_awgn(t) + n_imp(t) + i_nb(t)',
            description:
              'Combines Boltzmann thermal noise, calibrated AWGN, random impulse bursts, and narrowband interference.',
          },
          {
            label: 'Superheterodyne Mixing & Friis NF',
            formula:
              'f_LO = f_RF ± f_IF   |   f_image = f_RF ± 2f_IF   |   F_tot = F1 + (F2−1)/G1 + (F3−1)/(G1 G2) + …',
            description:
              'RF preselector suppresses f_image before mixing; narrow IF filter rejects adjacent-channel interferers.',
          },
        ]}
        parameterNotes={[
          {
            name: 'Modulation Index (μ) / Depth (%)',
            unit: '— / %',
            role: 'Controls AM envelope depth; μ > 1 causes envelope phase reversal distortion.',
          },
          {
            name: 'Thermal Noise (k·T·B) & AWGN',
            unit: 'K / Hz / dB',
            role: 'Models physical front-end thermal floor alongside broadband Gaussian channel noise.',
          },
          {
            name: '9-Stage Superheterodyne Plan',
            unit: 'Hz / dB',
            role: 'Click Stages 1–9 in the Receiver tab to adjust RF/IF filters, LO injection, LNA NF, Diode-RC/Coherent detector, and Stage 9 Audio Gain.',
          },
        ]}
        experiments={[
          {
            title: '1. Over-modulation (μ = 1.50): Diode Envelope vs. Coherent',
            goal: 'Set μ = 1.50 (150%), open Stage 7 in the 9-Stage Superheterodyne Receiver, and switch between Diode-RC Envelope and Coherent Product detection.',
            expectedObservation:
              'The Diode-RC envelope detector distorts during carrier phase reversals, while Coherent Product detection faithfully recovers m(t).',
            onApply: () => {
              setInputSource('math');
              const sh = createAmSuperhetDefaults('math');
              setParams({
                ...DEFAULT_AM_PARAMS,
                messageAmplitude: 3.0,
                carrierAmplitude: 2.0,
                modulationIndex: 1.5,
                linkModulationIndex: true,
              });
              setSuperhetParams({
                ...sh,
                amModIndex: 1.5,
                amDetectorType: 'envelope',
                useDiodeRcEnvelope: true,
              });
              setActiveStageTab('receiver');
            },
          },
          {
            title: '2. Full-Duration Audio AM Through Multi-Noise Channel',
            goal: 'Switch to Audio Input with AWGN + Impulse noise enabled and listen to Original vs. Superheterodyne Recovered WAV players.',
            expectedObservation:
              'The entire audio clip plays end-to-end with zero 2-second cap, exhibiting realistic channel noise and IF/LPF noise suppression.',
            onApply: () => {
              handleSelectInputSource('audio');
              setSuperhetParams((p) => ({
                ...p,
                channelMode: 'impaired',
                noiseEnabled: true,
                channelSnrDb: 14,
                impulseNoiseEnabled: true,
                impulseAmplitude: 0.9,
                impulseRatePerSec: 12,
              }));
              setActiveStageTab('receiver');
            },
          },
          {
            title: '3. Full-Sequence Video AM Frame Reconstruction',
            goal: 'Switch to Video Input and step or play the synchronized Original vs. Superheterodyne Recovered video canvases.',
            expectedObservation:
              'Every frame is modulated, propagated, demodulated, and played back in order at matching FPS with PSNR and SSIM telemetry.',
            onApply: () => {
              handleSelectInputSource('video');
              setSuperhetParams((p) => ({
                ...p,
                channelMode: 'impaired',
                noiseEnabled: true,
                channelSnrDb: 26,
              }));
              setActiveStageTab('receiver');
            },
          },
        ]}
        helpSteps={[
          'Select Mathematical Signal (including Continuous-Time & Custom Expressions), Full-Duration Audio, or Full-Sequence Video.',
          'Configure Stage 1 (AM Transmitter μ / Ac / fc), Stage 2 (Thermal / AWGN / Impulse / Narrowband Channel), and click Stages 1–9 in Stage 3 (Superheterodyne Receiver).',
          'Open Performance Analysis for SNR/MSE/Friis NF/audio-video fidelity metrics, or run the automated Test Suite.',
        ]}
      />
    </div>
  );
}
