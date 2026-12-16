import { useEffect, useMemo, useRef, useState } from 'react';
import { Radio, RotateCcw } from 'lucide-react';
import {
  AmChannelStagePanel,
  AmEnvelopeReceiverPanel,
  AmReceiverComparisonPanel,
  AmSamplingStagePanel,
  AmTransmitterStagePanel,
} from '../components/AmPipelineStagePanels';
import {
  AmLinkBudgetControls,
  AmLinkBudgetResultsPanel,
} from '../components/AmLinkBudgetPanel';
import {
  AmNoiseFigureControls,
  AmNoiseFigureResultsPanel,
} from '../components/AmNoiseFigurePanel';
import {
  AmSimulationRfPanel,
  type AmQuickJumpTarget,
} from '../components/AmSimulationRfPanel';
import { AmSuperhetReceiverPanel } from '../components/AmSuperhetReceiverPanel';
import { ChannelControlsCard } from '../components/ChannelControlsCard';
import { ControlSlider } from '../components/ControlSlider';
import { CtSignalControls } from '../components/CtSignalControls';
import { ExpandableDspBlock } from '../components/ExpandableDspBlock';
import { LabEducationalPanel } from '../components/LabEducationalPanel';
import {
  AudioSourceControls,
  InputSourceSelector,
  VideoSourceControls,
  type LabInputSource,
} from '../components/MediaInputPanel';
import { TestReportPanel } from '../components/TestReportPanel';
import {
  buildReceiverMetadataFromTx,
  buildSyncedSuperhetParamsForMedia,
  computeSignalStats,
  createDefaultAmEndToEndConfig,
  runAmChannelStage,
  runAmEnvelopeDetectorStage,
  runAmSamplingStage,
  runAmSuperhetReceiverOnStage3,
  runAmTransmitterStage,
  type AmEndToEndConfig,
  type AmEndToEndResult,
  type AmModulatorMethod,
  type AmReceiverMethod,
  type AmReceiverStageResult,
  type AmSamplingMode,
  type MathMessageWaveform,
} from '../dsp/amEndToEnd';
import {
  computeLinkBudget,
  computeNoiseFigureAnalysis,
  createDefaultLinkBudgetConfig,
  createDefaultNoiseFigureConfig,
  wattsToDbm,
  type LinkBudgetConfig,
  type NoiseFigureConfig,
} from '../dsp/amRfAnalysis';
import { computeAmSimulationRfAnalysis } from '../dsp/amSimulationRfAnalysis';
import { computePerformanceComparison } from '../dsp/performance';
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
import type { ReconstructionMethod } from '../dsp/nyquistSampling';
import {
  processFullAudioSuperhet,
  processFullVideoSuperhet,
  type FullAudioSuperhetResult,
  type FullVideoSuperhetResult,
} from '../dsp/superhetMedia';
import { createWavBlobFromMono, createWavBlobFromStereo } from '../dsp/webAudio';

export type AMInputSource = LabInputSource;

type AmPipelineTab =
  | 'tx'
  | 'sampling'
  | 'channel'
  | 'receiver'
  | 'rf-analysis'
  | 'link-budget'
  | 'noise-figure'
  | 'tests';

export function AMModulationLab() {
  const [inputSource, setInputSource] = useState<AMInputSource>('math');
  const [mathMode, setMathMode] = useState<'classic' | 'ct'>('classic');
  const [ctConfig, setCtConfig] = useState<CtMessageConfig>(() => ({
    ...DEFAULT_CT_MESSAGE_CONFIG,
    signalType: 'sawtooth',
    amplitude: 1.0,
    frequencyHz: 25,
  }));

  const [config, setConfig] = useState<AmEndToEndConfig>(() =>
    createDefaultAmEndToEndConfig('math')
  );
  const [activeTab, setActiveTab] = useState<AmPipelineTab>('tx');
  const [eduTabRequest, setEduTabRequest] = useState<{
    tab: 'theory' | 'experiments';
    nonce: number;
  } | null>(null);
  const stageWorkspaceRef = useRef<HTMLDivElement | null>(null);
  const bottomSectionRef = useRef<HTMLDivElement | null>(null);
  const [linkBudgetConfig, setLinkBudgetConfig] = useState<LinkBudgetConfig>(() => ({
    ...createDefaultLinkBudgetConfig(createDefaultAmEndToEndConfig('math').tx.carrierFrequencyHz),
    syncTxPower: true,
    syncRxSensitivity: true,
  }));
  const [noiseFigureConfig, setNoiseFigureConfig] = useState<NoiseFigureConfig>(() => {
    const def = createDefaultAmEndToEndConfig('math');
    return {
      ...createDefaultNoiseFigureConfig(
        def.receiver.method === 'superhet'
          ? def.receiver.superhet.ifBandwidthHz
          : def.receiver.envelope.lpfCutoffHz
      ),
      syncSuperhetNf: true,
    };
  });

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

  // Verification Suite State
  const [testRows, setTestRows] = useState<LabTestReportRow[]>(() =>
    createNotTestedAmReport()
  );

  // Source switching with calibrated defaults for each domain
  const handleSelectInputSource = (nextSource: AMInputSource) => {
    setInputSource(nextSource);
    const defaults = createDefaultAmEndToEndConfig(nextSource);
    setConfig((prev) => ({
      ...defaults,
      tx: {
        ...defaults.tx,
        method: prev.tx.method,
      },
      receiver: {
        ...defaults.receiver,
        method: prev.receiver.method,
      },
    }));
  };

  // Preview audio interval for waveform/spectrum stage inspection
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

  // Resolve active baseband samples & synchronized effective TX config
  const { effectiveConfig, externalSamples } = useMemo(() => {
    if (inputSource === 'audio' && audioInterval) {
      const dur = Math.max(
        0.008,
        audioInterval.actualEndSec - audioInterval.actualStartSec
      );
      return {
        effectiveConfig: {
          ...config,
          tx: { ...config.tx, durationSec: dur },
          sampling: { ...config.sampling, durationSec: dur },
        },
        externalSamples: audioInterval.rawSamples,
      };
    }

    if (inputSource === 'video' && videoExtracted) {
      return {
        effectiveConfig: config,
        externalSamples: Float64Array.from(videoExtracted.samples),
      };
    }

    if (inputSource === 'math' && mathMode === 'ct') {
      const ctFs = Math.max(4000, ctConfig.samplingRateHz ?? 8000);
      const ctGen = generateCtMessageSamples(
        ctConfig,
        ctFs,
        config.tx.durationSec
      );
      return {
        effectiveConfig: {
          ...config,
          tx: {
            ...config.tx,
            messageAmplitude: ctConfig.amplitude,
            messageFrequencyHz: ctConfig.frequencyHz,
            messageBandwidthHz: ctGen.bandwidthHz,
          },
        },
        externalSamples: ctGen.samples,
      };
    }

    return {
      effectiveConfig: {
        ...config,
        tx: {
          ...config.tx,
          messageBandwidthHz: config.tx.messageFrequencyHz,
        },
      },
      externalSamples: null,
    };
  }, [inputSource, mathMode, ctConfig, config, audioInterval, videoExtracted]);

  // Stage 1: AM Transmitter (Zero channel controls, drives BOTH parallel Sampling and Channel)
  const stage1Tx = useMemo(
    () =>
      runAmTransmitterStage(effectiveConfig.tx, effectiveConfig.tx.durationSec, {
        rawMessageSamples: externalSamples,
        isAudioSource: inputSource === 'audio',
      }),
    [effectiveConfig.tx, externalSamples, inputSource]
  );

  // Branch A (Parallel Experiment): Sampling System (completely isolated from Channel & Receiver)
  const stage2Sampling = useMemo(
    () => runAmSamplingStage(stage1Tx, effectiveConfig.tx, effectiveConfig.sampling),
    [stage1Tx, effectiveConfig.tx, effectiveConfig.sampling]
  );

  // Branch B (Main Link Stage 3): Communication Channel directly receives Stage 1 TX s_tx(t)
  const stage3Channel = useMemo(
    () =>
      runAmChannelStage(
        stage1Tx,
        effectiveConfig.channel,
        effectiveConfig.tx.carrierFrequencyHz
      ),
    [stage1Tx, effectiveConfig.channel, effectiveConfig.tx.carrierFrequencyHz]
  );

  // Stage 4: Receiver System processes strictly Stage 3 channel output (never reads TX message)
  const { stage4Receiver, recoveredMessage, errorWaveform, linkPerf } = useMemo(() => {
    const rxMeta = buildReceiverMetadataFromTx(stage1Tx, effectiveConfig.tx);
    const rxRes: AmReceiverStageResult =
      effectiveConfig.receiver.method === 'envelope'
        ? runAmEnvelopeDetectorStage(
            stage3Channel,
            rxMeta,
            effectiveConfig.receiver.envelope
          )
        : runAmSuperhetReceiverOnStage3(
            stage3Channel,
            rxMeta,
            effectiveConfig.receiver.superhet,
            {
              message: stage1Tx.message,
              transmitted: stage1Tx.transmitted,
              messageSpectrum: stage1Tx.spectra.message,
              txSpectrum: stage1Tx.spectra.transmitted,
            }
          );

    const recMsg =
      rxRes.method === 'envelope'
        ? rxRes.recoveredMessage
        : Float64Array.from(rxRes.superhet.recoveredOutput);

    const N = stage1Tx.message.length;
    const err = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      err[i] = recMsg[i] - stage1Tx.message[i];
    }
    const perf = computePerformanceComparison(stage1Tx.message, recMsg, 0.05);
    return {
      stage4Receiver: rxRes,
      recoveredMessage: recMsg,
      errorWaveform: err,
      linkPerf: perf,
    };
  }, [stage1Tx, stage3Channel, effectiveConfig.tx, effectiveConfig.receiver]);

  const e2e = useMemo<AmEndToEndResult>(() => {
    const txPow = stage1Tx.stats.transmitted.meanPowerW;
    const rxChPow = stage3Channel.stats.finalOutput.meanPowerW;
    const linkAttenDb =
      txPow > 1e-15 && stage3Channel.rawChannel.attenuatedSignalPowerW > 1e-15
        ? 10 * Math.log10(txPow / stage3Channel.rawChannel.attenuatedSignalPowerW)
        : 0;
    const txMethodLabel =
      effectiveConfig.tx.method === 'square-law'
        ? 'Square-Law Modulator + RF BPF'
        : `Switching Modulator (D=${(effectiveConfig.tx.switchingDutyCycle * 100).toFixed(0)}%) + RF BPF`;
    const rxMethodLabel =
      stage4Receiver.method === 'envelope'
        ? `Envelope Detector (R=${effectiveConfig.receiver.envelope.rOhms}Ω, C=${effectiveConfig.receiver.envelope.cMicroFarads}µF, Vγ=${effectiveConfig.receiver.envelope.diodeThresholdV.toFixed(2)}V)`
        : `9-Stage Superheterodyne (${stage4Receiver.superhet.metrics.detectorUsed})`;

    return {
      stage1Tx,
      stage2Sampling,
      stage3Channel,
      stage4Receiver,
      recoveredMessage,
      errorWaveform,
      metrics: {
        originalMessagePowerW: stage1Tx.stats.message.meanPowerW,
        transmittedSignalPowerW: txPow,
        receivedChannelPowerW: rxChPow,
        recoveredMessagePowerW: computeSignalStats(recoveredMessage).meanPowerW,
        channelInputSnrDb: stage3Channel.rawChannel.inputSnrDb,
        channelOutputSnrDb: stage3Channel.rawChannel.outputSnrDb,
        channelNoisePowerW: stage3Channel.rawChannel.noisePowerW,
        linkAttenuationDb: linkAttenDb,
        rmseV: linkPerf.rmse,
        mseV2: linkPerf.mse,
        outputSnrDb: linkPerf.outputSnrDb,
        correlation: linkPerf.correlation,
        peakAbsErrorV: linkPerf.peakError,
        processingDurationMs: 0.5,
        effectiveModIndex: stage1Tx.effectiveModIndex,
        txMethodLabel,
        rxMethodLabel,
      },
    };
  }, [
    stage1Tx,
    stage2Sampling,
    stage3Channel,
    stage4Receiver,
    recoveredMessage,
    errorWaveform,
    linkPerf,
    effectiveConfig.tx,
    effectiveConfig.receiver.envelope,
  ]);

  // Synced SuperhetParams for full-duration Audio & Video links (never depends on Sampling!)
  const syncedMediaParams = useMemo(
    () =>
      buildSyncedSuperhetParamsForMedia({
        tx: effectiveConfig.tx,
        channel: effectiveConfig.channel,
        receiver: effectiveConfig.receiver,
      }),
    [effectiveConfig.tx, effectiveConfig.channel, effectiveConfig.receiver]
  );

  // Full-duration Original Audio URL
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

  // Full-duration End-to-End Audio Link (no 2s cap)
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
          syncedMediaParams,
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
          err instanceof Error ? err.message : 'Full audio AM simulation failed.'
        );
      }
    }, 160);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [inputSource, audioData, audioChannel, preserveStereo, syncedMediaParams]);

  useEffect(() => {
    if (!fullAudioResult) {
      setRecAudioUrl(null);
      return;
    }
    const url = URL.createObjectURL(fullAudioResult.recoveredWavBlob);
    setRecAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [fullAudioResult]);

  // Full-sequence Video Pipeline
  useEffect(() => {
    if (inputSource !== 'video' || videoFrames.length === 0) return;
    const runId = ++videoRunIdRef.current;
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        setFullVideoProgress({
          pct: 2,
          detail: `Processing ${videoFrames.length} frames through AM link…`,
        });
        const res = await processFullVideoSuperhet(
          videoFrames,
          videoMeta,
          syncedMediaParams,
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
          err instanceof Error ? err.message : 'Full video AM reconstruction failed.'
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
    syncedMediaParams,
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

  // File handlers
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

  // Parameter Helpers (Strict TX separation — zero channel properties mutated here!)
  const effMu = e2e.stage1Tx.effectiveModIndex;
  const modulationRegime =
    effMu > 1.02 ? 'Over-modulated' : Math.abs(effMu - 1.0) <= 0.03 ? 'Critical (100%)' : 'Under-modulated';

  const patchTx = (partial: Partial<AmEndToEndConfig['tx']>) => {
    setConfig((prev) => {
      const nextTx = { ...prev.tx, ...partial };
      const shNext =
        partial.carrierFrequencyHz !== undefined
          ? {
              ...prev.receiver.superhet,
              carrierFreqHz: partial.carrierFrequencyHz,
              rfCenterFreqHz: partial.carrierFrequencyHz,
            }
          : prev.receiver.superhet;
      return {
        ...prev,
        tx: nextTx,
        receiver: { ...prev.receiver, superhet: shNext },
      };
    });
  };

  const handleMuChange = (muTarget: number) => {
    const clamped = Math.max(0.05, Math.min(2.2, muTarget));
    setConfig((prev) => {
      const a1 = Math.max(0.05, prev.tx.squareLawA1);
      const a2 = Math.max(0.01, prev.tx.squareLawA2);
      const nextAm = prev.tx.linkModulationIndex
        ? prev.tx.method === 'square-law'
          ? Number(((clamped * a1) / (2 * a2)).toFixed(3))
          : Number((clamped * prev.tx.carrierAmplitude).toFixed(3))
        : prev.tx.messageAmplitude;
      return {
        ...prev,
        tx: {
          ...prev.tx,
          modulationIndex: clamped,
          messageAmplitude: nextAm,
        },
      };
    });
  };

  const patchSampling = (partial: Partial<AmEndToEndConfig['sampling']>) => {
    setConfig((prev) => ({ ...prev, sampling: { ...prev.sampling, ...partial } }));
  };

  const patchChannel = (partial: Partial<AmEndToEndConfig['channel']>) => {
    setConfig((prev) => ({ ...prev, channel: { ...prev.channel, ...partial } }));
  };

  const patchEnvelope = (partial: Partial<AmEndToEndConfig['receiver']['envelope']>) => {
    setConfig((prev) => ({
      ...prev,
      receiver: {
        ...prev.receiver,
        envelope: { ...prev.receiver.envelope, ...partial },
      },
    }));
  };

  const isAudio = inputSource === 'audio';
  const fc = config.tx.carrierFrequencyHz;
  const fNyquistMin = 2 * e2e.stage2Sampling.fMaxSignalHz;

  const amRxBandwidthInfo = useMemo(() => {
    if (effectiveConfig.receiver.method === 'superhet') {
      return {
        bwHz: effectiveConfig.receiver.superhet.ifBandwidthHz,
        label: 'Superhet IF BW',
      };
    }
    return {
      bwHz: effectiveConfig.receiver.envelope.lpfCutoffHz,
      label: 'Envelope LPF Cutoff',
    };
  }, [effectiveConfig.receiver]);

  const superhetCascadedNfDb = useMemo(() => {
    if (effectiveConfig.receiver.method !== 'superhet') return null;
    const sh = effectiveConfig.receiver.superhet;
    const f0 = Math.pow(10, Math.max(0, -(sh.rfPassGainDb ?? -0.8)) / 10);
    const g0 = Math.pow(10, (sh.rfPassGainDb ?? -0.8) / 10);
    const f1 = Math.pow(10, Math.max(0, sh.lnaNoiseFigureDb) / 10);
    const g1 = Math.pow(10, sh.lnaGainDb / 10);
    const f2 = Math.pow(10, Math.max(0, sh.mixerNoiseFigureDb) / 10);
    const g2 = Math.pow(10, sh.mixerConversionGainDb / 10);
    const fIfFlt = Math.pow(10, Math.max(0, -(sh.ifPassbandGainDb ?? 0)) / 10);
    const gIfFlt = Math.pow(10, (sh.ifPassbandGainDb ?? 0) / 10);
    const f3 = Math.pow(10, Math.max(0, sh.ifAmpNoiseFigureDb) / 10);
    const gProd0 = sh.rfBypass ? 1 : g0;
    const fTotal =
      (sh.rfBypass ? 1 : f0) +
      (f1 - 1) / Math.max(1e-6, gProd0) +
      (f2 - 1) / Math.max(1e-6, gProd0 * g1) +
      (fIfFlt - 1) / Math.max(1e-6, gProd0 * g1 * g2) +
      (f3 - 1) / Math.max(1e-6, gProd0 * g1 * g2 * gIfFlt);
    return 10 * Math.log10(Math.max(1, fTotal));
  }, [effectiveConfig.receiver]);

  const amRxSensitivityRef = useMemo(() => {
    if (e2e.stage4Receiver.method === 'superhet') {
      return {
        dbm: e2e.stage4Receiver.superhet.metrics.thermalSensitivityDbm,
        label: 'Superhet 10 dB SNR',
      };
    }
    const bw = Math.max(1, amRxBandwidthInfo.bwHz);
    const nfRef = 6.0;
    return {
      dbm: -174 + 10 * Math.log10(bw) + nfRef + 10,
      label: 'Envelope Thermal Ref',
    };
  }, [e2e.stage4Receiver, amRxBandwidthInfo.bwHz]);

  // Independent RF Link Budget & Noise Figure Analysis (reads TX Pt, fc, RX BW, NF & Sensitivity)
  const effectiveLinkBudgetConfig = useMemo<LinkBudgetConfig>(() => {
    const txFc = effectiveConfig.tx.carrierFrequencyHz;
    const txMeanW = e2e.stage1Tx.stats.transmitted.meanPowerW;
    return {
      ...linkBudgetConfig,
      ...(linkBudgetConfig.syncTxCarrierFreq
        ? {
            carrierFreqHz: txFc,
            carrierFreqUnit: txFc >= 1e6 ? 'MHz' : txFc >= 1e3 ? 'kHz' : 'Hz',
          }
        : {}),
      ...(linkBudgetConfig.syncTxPower && txMeanW > 0
        ? { txPowerDbm: Number(wattsToDbm(txMeanW).toFixed(2)) }
        : {}),
      ...(linkBudgetConfig.syncRxSensitivity
        ? { rxSensitivityDbm: Number(amRxSensitivityRef.dbm.toFixed(1)) }
        : {}),
    };
  }, [
    linkBudgetConfig,
    effectiveConfig.tx.carrierFrequencyHz,
    e2e.stage1Tx.stats.transmitted.meanPowerW,
    amRxSensitivityRef.dbm,
  ]);

  const linkBudgetResult = useMemo(
    () => computeLinkBudget(effectiveLinkBudgetConfig),
    [effectiveLinkBudgetConfig]
  );

  const effectiveNoiseFigureConfig = useMemo<NoiseFigureConfig>(() => {
    const rxBw = Math.max(1, amRxBandwidthInfo.bwHz);
    return {
      ...noiseFigureConfig,
      ...(noiseFigureConfig.syncRxBandwidth
        ? {
            bandwidthHz: rxBw,
            bandwidthUnit: rxBw >= 1e6 ? 'MHz' : rxBw >= 1e3 ? 'kHz' : 'Hz',
          }
        : {}),
      ...(noiseFigureConfig.syncSuperhetNf && superhetCascadedNfDb !== null
        ? { noiseFigureDb: Number(superhetCascadedNfDb.toFixed(2)) }
        : {}),
    };
  }, [noiseFigureConfig, amRxBandwidthInfo.bwHz, superhetCascadedNfDb]);

  const noiseFigureResult = useMemo(
    () =>
      computeNoiseFigureAnalysis(
        effectiveNoiseFigureConfig,
        linkBudgetResult.receivedPowerDbm
      ),
    [effectiveNoiseFigureConfig, linkBudgetResult.receivedPowerDbm]
  );

  const simRfAnalysis = useMemo(
    () =>
      computeAmSimulationRfAnalysis({
        e2e,
        config: effectiveConfig,
        inputSource,
        isClassicSinusoid:
          inputSource === 'math' &&
          mathMode === 'classic' &&
          effectiveConfig.tx.messageWaveform === 'sinusoid',
      }),
    [e2e, effectiveConfig, inputSource, mathMode]
  );

  const handleJumpFromRf = (target: AmQuickJumpTarget) => {
    const scrollTo = (el: HTMLElement | null) => {
      if (!el) return;
      window.requestAnimationFrame(() => {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    };
    if (target === 'tx-spectrum') {
      setActiveTab('tx');
      scrollTo(stageWorkspaceRef.current);
    } else if (target === 'sampling') {
      setActiveTab('sampling');
      scrollTo(stageWorkspaceRef.current);
    } else if (target === 'channel-rx') {
      setActiveTab('channel');
      scrollTo(stageWorkspaceRef.current);
    } else if (target === 'receiver' || target === 'all-plots') {
      setActiveTab('receiver');
      scrollTo(stageWorkspaceRef.current);
    } else if (target === 'bottom-tests') {
      setActiveTab('tests');
      scrollTo(stageWorkspaceRef.current);
    } else if (target === 'bottom-experiments') {
      setEduTabRequest((prev) => ({
        tab: 'experiments',
        nonce: (prev?.nonce ?? 0) + 1,
      }));
      scrollTo(bottomSectionRef.current);
    } else if (target === 'bottom-theory') {
      setEduTabRequest((prev) => ({
        tab: 'theory',
        nonce: (prev?.nonce ?? 0) + 1,
      }));
      scrollTo(bottomSectionRef.current);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-5 py-4 shadow-[var(--card-shadow)]">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-blue-700 dark:text-sky-300">
            <Radio className="h-3.5 w-3.5" />
            <span>AM Modulation, Sampling, Channel &amp; Receiver Laboratory</span>
          </div>
          <h1 className="mt-0.5 text-xl font-bold text-slate-900 dark:text-slate-100">
            AM Modulation, Parallel Sampling, Impaired Channel &amp; Receiver Lab
          </h1>
          <p className="mt-0.5 text-xs text-slate-600 dark:text-slate-400">
            Input m(t) → 1. AM Transmitter s_tx(t) → [2. Sampling (Parallel)] &amp; [3. Communication Channel → 4. Receiver m̂(t)].
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <div
            className={`rounded-md border px-3 py-1.5 text-xs font-medium tabular-nums ${
              modulationRegime === 'Over-modulated'
                ? 'border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 text-rose-900 dark:text-rose-200'
                : modulationRegime === 'Critical (100%)'
                  ? 'border-blue-200 dark:border-sky-400/30 bg-blue-50 dark:bg-sky-500/12 text-blue-900 dark:text-sky-200'
                  : 'border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 text-emerald-800 dark:text-emerald-300'
            }`}
          >
            {modulationRegime} (μ_eff = {effMu.toFixed(2)} · {(effMu * 100).toFixed(0)}%)
          </div>

          <button
            type="button"
            onClick={() => {
              const def = createDefaultAmEndToEndConfig('math');
              setInputSource('math');
              setMathMode('classic');
              setConfig(def);
              setLinkBudgetConfig({
                ...createDefaultLinkBudgetConfig(def.tx.carrierFrequencyHz),
                syncTxPower: true,
                syncRxSensitivity: true,
              });
              setNoiseFigureConfig({
                ...createDefaultNoiseFigureConfig(
                  def.receiver.method === 'superhet'
                    ? def.receiver.superhet.ifBandwidthHz
                    : def.receiver.envelope.lpfCutoffHz
                ),
                syncSuperhetNf: true,
              });
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-[#1B263B] whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Defaults
          </button>
        </div>
      </div>

      {/* Stage Navigation */}
      <div
        ref={stageWorkspaceRef}
        className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-3 ${
          activeTab === 'tx'
            ? 'stage-panel-tx'
            : activeTab === 'channel'
              ? 'stage-panel-channel'
              : activeTab === 'sampling' || activeTab === 'tests'
                ? 'stage-panel-display'
                : 'stage-panel-receiver'
        }`}
      >
        <div className="text-xs font-medium text-slate-700 dark:text-slate-300">
          {activeTab === 'tx' && 'Stage 1: Input Message & AM Transmitter'}
          {activeTab === 'sampling' && 'Stage 2: Sampling (Fed by AM Transmitter Output)'}
          {activeTab === 'channel' && 'Stage 3: Communication Channel (Fed by AM Transmitter Output)'}
          {activeTab === 'receiver' && 'Stage 4: Receiver System (Fed by Communication Channel Output)'}
          {activeTab === 'rf-analysis' &&
            'Simulation RF Analysis: Link Budget & Receiver-Adaptive Noise Figure'}
          {activeTab === 'link-budget' && 'RF Analysis: Link Budget Analyzer (FSPL, Power Cascade & Margin)'}
          {activeTab === 'noise-figure' && 'RF Analysis: Noise Figure Analyzer (Thermal Noise, Floor & SNR)'}
          {activeTab === 'tests' && 'Automated AM Verification Suite'}
        </div>

        <div className="flex flex-wrap items-center gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
          {(
            [
              { id: 'tx', label: '1. AM Transmitter' },
              { id: 'sampling', label: '2. Sampling' },
              { id: 'channel', label: '3. Communication Channel' },
              { id: 'receiver', label: '4. Receiver System' },
              { id: 'rf-analysis', label: 'Link Budget & Noise Figure' },
              { id: 'link-budget', label: 'Link Budget' },
              { id: 'noise-figure', label: 'Noise Figure' },
              { id: 'tests', label: `Test Suite (${testRows.length})` },
            ] as { id: AmPipelineTab; label: string }[]
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap transition-colors ${
                activeTab === tab.id
                  ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Split Workspace */}
      {activeTab === 'rf-analysis' ? (
        <AmSimulationRfPanel result={simRfAnalysis} onJumpToSection={handleJumpFromRf} />
      ) : (
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left Controls Sidebar — Strictly Stage-Scoped */}
        <aside
          className={`space-y-5 rounded-xl border p-5 lg:col-span-4 ${
            activeTab === 'tx'
              ? 'stage-panel-tx'
              : activeTab === 'channel'
                ? 'stage-panel-channel'
                : activeTab === 'sampling' || activeTab === 'tests'
                  ? 'stage-panel-display'
                  : 'stage-panel-receiver'
          }`}
        >
          {/* Input Message Source Configuration — Exclusively in AM Transmitter */}
          {activeTab === 'tx' && (
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-300">
                Input Message
              </span>
              <span className="stage-badge-tx rounded-full px-2.5 py-0.5 font-mono text-[10px] font-semibold">
                TX Source
              </span>
            </div>
            <InputSourceSelector
              value={inputSource}
              onChange={handleSelectInputSource}
              compact
            />

            {inputSource === 'math' && (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">Waveform Mode</span>
                  <div className="flex items-center gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
                    <button
                      type="button"
                      onClick={() => setMathMode('classic')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        mathMode === 'classic'
                          ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      Preset (3)
                    </button>
                    <button
                      type="button"
                      onClick={() => setMathMode('ct')}
                      className={`rounded px-2 py-0.5 text-[11px] font-medium ${
                        mathMode === 'ct'
                          ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      All CT &amp; Expr
                    </button>
                  </div>
                </div>

                {mathMode === 'classic' ? (
                  <>
                    <div className="grid grid-cols-3 gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
                      {(['sinusoid', 'triangle', 'square'] as MathMessageWaveform[]).map(
                        (wf) => (
                          <button
                            key={wf}
                            type="button"
                            onClick={() => patchTx({ messageWaveform: wf })}
                            className={`rounded px-2 py-0.5 text-[11px] font-medium capitalize ${
                              config.tx.messageWaveform === wf
                                ? 'bg-white dark:bg-[#131C2E] text-slate-900 dark:text-slate-100 shadow-xs'
                                : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                            }`}
                          >
                            {wf === 'sinusoid' ? 'Sine' : wf}
                          </button>
                        )
                      )}
                    </div>
                    <ControlSlider
                      label="Message Frequency (fm)"
                      value={config.tx.messageFrequencyHz}
                      min={5}
                      max={150}
                      step={1}
                      unit="Hz"
                      decimals={0}
                      onChange={(v) => patchTx({ messageFrequencyHz: v })}
                    />
                  </>
                ) : (
                  <CtSignalControls
                    config={ctConfig}
                    onChange={(next) => {
                      setCtConfig(next);
                      patchTx({
                        messageAmplitude: next.amplitude,
                        messageFrequencyHz: next.frequencyHz,
                      });
                    }}
                    freqRange={{ min: 5, max: 150, step: 1 }}
                    amplitudeRange={{ min: 0.2, max: 4.0, step: 0.1 }}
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
                  maxIntervalSec={0.12}
                  onUploadFile={handleAudioUpload}
                  onLoadSample={handleLoadSampleAudio}
                  audioError={audioError}
                  origPlayUrl={origAudioUrl}
                  messageBandwidthHz={config.tx.messageBandwidthHz}
                  onMessageBandwidthChange={(v) => patchTx({ messageBandwidthHz: v })}
                />
                {audioData.channels >= 2 && (
                  <label className="flex items-center justify-between gap-2 rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-3 py-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                    <span>Preserve Full Stereo (L + R) Recovery</span>
                    <input
                      type="checkbox"
                      checked={preserveStereo}
                      onChange={(e) => setPreserveStereo(e.target.checked)}
                      className="h-4 w-4 rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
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
                messageBandwidthHz={config.tx.messageBandwidthHz}
                onMessageBandwidthChange={(v) => patchTx({ messageBandwidthHz: v })}
              />
            )}
          </div>
          )}

          {activeTab === 'sampling' && (
            <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Connected Input: AM Transmitter Output s_tx(t)
              </div>
              <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Source: {inputSource.toUpperCase()} · fc={fc} Hz · μ_eff={effMu.toFixed(2)} · RMS={e2e.stage1Tx.stats.transmitted.rmsV.toFixed(3)} V
              </div>
            </div>
          )}

          {activeTab === 'channel' && (
            <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Connected Input: AM Transmitter Output s_tx(t)
              </div>
              <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Direct TX → Channel · P_tx={e2e.stage1Tx.stats.transmitted.meanPowerW.toFixed(4)} W · fc={fc} Hz
              </div>
            </div>
          )}

          {activeTab === 'receiver' && (
            <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-700 dark:text-slate-300 space-y-1">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Connected Input: Communication Channel Output r(t)
              </div>
              <div className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                Channel → RX · P_rx={e2e.stage3Channel.stats.finalOutput.meanPowerW.toFixed(4)} W · g={e2e.stage3Channel.rawChannel.effectiveGain.toFixed(2)}×
              </div>
            </div>
          )}

          {/* STAGE 1 SIDEBAR: STRICTLY TRANSMITTER ONLY (ZERO CHANNEL CONTROLS!) */}
          {activeTab === 'tx' && (
            <div className="space-y-3 border-t border-slate-100 dark:border-slate-700/50 pt-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  1. AM Transmitter (No Channel)
                </span>
                <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-sky-300">
                  Stage 1
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
                {(
                  [
                    { id: 'square-law', label: 'Square-Law' },
                    { id: 'switching', label: 'Switching' },
                  ] as { id: AmModulatorMethod; label: string }[]
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => patchTx({ method: m.id })}
                    className={`rounded px-2 py-1 text-xs font-medium transition-colors ${
                      config.tx.method === m.id
                        ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <ControlSlider
                label="Message Amplitude (Am)"
                value={config.tx.messageAmplitude}
                min={0.1}
                max={4.0}
                step={0.05}
                unit="V"
                decimals={2}
                onChange={(v) =>
                  patchTx({
                    messageAmplitude: v,
                    modulationIndex: config.tx.linkModulationIndex
                      ? config.tx.method === 'square-law'
                        ? (2 * config.tx.squareLawA2 * v) / Math.max(0.05, config.tx.squareLawA1)
                        : v / Math.max(0.1, config.tx.carrierAmplitude)
                      : config.tx.modulationIndex,
                  })
                }
              />
              <ControlSlider
                label="Carrier Amplitude (Ac)"
                value={config.tx.carrierAmplitude}
                min={0.5}
                max={5.0}
                step={0.1}
                unit="V"
                decimals={2}
                onChange={(v) => patchTx({ carrierAmplitude: v })}
              />
              <ControlSlider
                label="Carrier Frequency (fc)"
                value={config.tx.carrierFrequencyHz}
                min={isAudio ? 2000 : 120}
                max={isAudio ? 24000 : 1500}
                step={isAudio ? 250 : 10}
                unit="Hz"
                decimals={0}
                onChange={(v) => patchTx({ carrierFrequencyHz: v, switchingFreqHz: v })}
              />

              {config.tx.method === 'square-law' ? (
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                  <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                    Square-Law Coefficients (a1·v + a2·v²)
                  </div>
                  <ControlSlider
                    label="Linear Gain (a1)"
                    value={config.tx.squareLawA1}
                    min={0.2}
                    max={2.5}
                    step={0.05}
                    unit="—"
                    decimals={2}
                    onChange={(v) =>
                      patchTx({
                        squareLawA1: v,
                        modulationIndex: config.tx.linkModulationIndex
                          ? (2 * config.tx.squareLawA2 * config.tx.messageAmplitude) / v
                          : config.tx.modulationIndex,
                      })
                    }
                  />
                  <ControlSlider
                    label="Quadratic Coeff (a2)"
                    value={config.tx.squareLawA2}
                    min={0.05}
                    max={1.2}
                    step={0.05}
                    unit="1/V"
                    decimals={2}
                    onChange={(v) =>
                      patchTx({
                        squareLawA2: v,
                        modulationIndex: config.tx.linkModulationIndex
                          ? (2 * v * config.tx.messageAmplitude) / Math.max(0.05, config.tx.squareLawA1)
                          : config.tx.modulationIndex,
                      })
                    }
                  />
                </div>
              ) : (
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                  <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-200">
                    Switching Modulator Parameters
                  </div>
                  <ControlSlider
                    label="Switching Freq (f_sw)"
                    value={config.tx.switchingFreqHz}
                    min={isAudio ? 2000 : 120}
                    max={isAudio ? 24000 : 1500}
                    step={isAudio ? 250 : 10}
                    unit="Hz"
                    decimals={0}
                    onChange={(v) => patchTx({ switchingFreqHz: v })}
                  />
                  <ControlSlider
                    label="Duty Cycle (D)"
                    value={config.tx.switchingDutyCycle * 100}
                    min={15}
                    max={85}
                    step={5}
                    unit="%"
                    decimals={0}
                    onChange={(pct) => patchTx({ switchingDutyCycle: pct / 100 })}
                  />
                </div>
              )}

              <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                    Modulation Depth &amp; RF BPF
                  </span>
                  <label className="flex items-center gap-1.5 text-[11px] text-slate-600 dark:text-slate-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={config.tx.linkModulationIndex}
                      onChange={(e) => patchTx({ linkModulationIndex: e.target.checked })}
                      className="rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                    />
                    <span>Link μ</span>
                  </label>
                </div>
                <ControlSlider
                  label="Target Modulation Index (μ)"
                  value={config.tx.modulationIndex}
                  min={0.1}
                  max={2.0}
                  step={0.05}
                  unit="—"
                  decimals={2}
                  onChange={handleMuChange}
                />
                <div className="grid grid-cols-3 gap-1">
                  {[
                    { label: '50%', val: 0.5 },
                    { label: '100%', val: 1.0 },
                    { label: '150%', val: 1.5 },
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      onClick={() => handleMuChange(preset.val)}
                      className={`rounded border px-2 py-1 text-[11px] font-medium ${
                        Math.abs(config.tx.modulationIndex - preset.val) < 0.04
                          ? 'border-blue-600 dark:border-sky-400 bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300'
                          : 'border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      }`}
                    >
                      μ={preset.val.toFixed(1)} ({preset.label})
                    </button>
                  ))}
                </div>
                <ControlSlider
                  label="TX RF BPF Bandwidth"
                  value={config.tx.rfBpfBandwidthHz}
                  min={isAudio ? 1000 : 40}
                  max={isAudio ? 12000 : 600}
                  step={isAudio ? 250 : 10}
                  unit="Hz"
                  decimals={0}
                  onChange={(v) => patchTx({ rfBpfBandwidthHz: v })}
                />
              </div>
            </div>
          )}

          {activeTab === 'sampling' && (
            <div className="space-y-3 border-t border-slate-100 dark:border-slate-700/50 pt-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  2. Sampling Branch Controls
                </span>
                <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-sky-300">
                  Parallel Branch
                </span>
              </div>

              <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-3 py-2">
                <div className="text-xs font-medium text-slate-800 dark:text-slate-200">
                  Experiment Status:{' '}
                  <span
                    className={
                      config.sampling.enabled
                        ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                        : 'font-semibold text-slate-500 dark:text-slate-400'
                    }
                  >
                    {config.sampling.enabled ? 'Active' : 'Stopped'}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => patchSampling({ enabled: !config.sampling.enabled })}
                  className={`rounded px-2.5 py-1 text-xs font-semibold transition-colors ${
                    config.sampling.enabled
                      ? 'border border-slate-300 dark:border-slate-600/70 bg-white dark:bg-[#131C2E] text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                      : 'bg-blue-600 text-white hover:bg-blue-700'
                  }`}
                >
                  {config.sampling.enabled ? 'Stop Sampling' : 'Start Sampling'}
                </button>
              </div>

              <ControlSlider
                label="Sampling Frequency (fs)"
                value={config.sampling.samplingRateHz}
                min={isAudio ? 4000 : 80}
                max={isAudio ? 60000 : 8000}
                step={isAudio ? 500 : 20}
                unit="Hz"
                decimals={0}
                helperText={`Nyquist rate = ${fNyquistMin.toFixed(0)} Hz`}
                onChange={(v) => patchSampling({ samplingRateHz: v })}
              />

              {!isAudio && (
                <ControlSlider
                  label="Sampling Inspection Window"
                  value={Math.min(config.sampling.durationSec, effectiveConfig.tx.durationSec)}
                  min={0.04}
                  max={effectiveConfig.tx.durationSec}
                  step={0.01}
                  unit="s"
                  decimals={2}
                  onChange={(v) => patchSampling({ durationSec: v })}
                />
              )}

              <ControlSlider
                label="Sampling Phase Offset"
                value={config.sampling.samplingPhaseDeg}
                min={-180}
                max={180}
                step={5}
                unit="deg"
                decimals={0}
                onChange={(v) => patchSampling({ samplingPhaseDeg: v })}
              />

              <div>
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">Sampling Mode</div>
                <div className="grid grid-cols-2 gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
                  {(
                    [
                      { id: 'instantaneous', label: 'Instantaneous' },
                      { id: 'sample-and-hold', label: 'Sample & Hold' },
                    ] as { id: AmSamplingMode; label: string }[]
                  ).map((sm) => (
                    <button
                      key={sm.id}
                      type="button"
                      onClick={() => patchSampling({ samplingMode: sm.id })}
                      className={`rounded px-2 py-1 text-[11px] font-medium ${
                        config.sampling.samplingMode === sm.id
                          ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {sm.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                  Reconstruction Preview Method
                </div>
                <div className="grid grid-cols-3 gap-1 rounded bg-slate-100 dark:bg-[#1E293B] p-0.5">
                  {(['sinc', 'linear', 'zoh'] as ReconstructionMethod[]).map((rm) => (
                    <button
                      key={rm}
                      type="button"
                      onClick={() => patchSampling({ reconstructionMethod: rm })}
                      className={`rounded px-2 py-1 text-[11px] font-medium uppercase ${
                        config.sampling.reconstructionMethod === rm
                          ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      {rm}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5 pt-1">
                <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  Quick Sampling Presets
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      patchSampling({
                        samplingRateHz: Math.round(fNyquistMin * 2.0),
                        reconstructionMethod: 'sinc',
                      })
                    }
                    className="rounded border border-emerald-200 dark:border-emerald-400/30 bg-emerald-50 dark:bg-emerald-500/12 px-2 py-1 text-[11px] font-medium text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-500/25"
                  >
                    Oversampled (2× Nyq: {Math.round(fNyquistMin * 2.0)} Hz)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      patchSampling({
                        samplingRateHz: Math.round(fNyquistMin),
                        reconstructionMethod: 'sinc',
                      })
                    }
                    className="rounded border border-amber-200 dark:border-amber-400/30 bg-amber-50 dark:bg-amber-500/12 px-2 py-1 text-[11px] font-medium text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-500/25"
                  >
                    Critical ({Math.round(fNyquistMin)} Hz)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      patchSampling({
                        samplingRateHz: Math.max(80, Math.round(fc * 1.45)),
                        reconstructionMethod: 'sinc',
                      })
                    }
                    className="rounded border border-rose-200 dark:border-rose-400/30 bg-rose-50 dark:bg-rose-500/12 px-2 py-1 text-[11px] font-medium text-rose-800 dark:text-rose-300 hover:bg-rose-100 dark:hover:bg-rose-500/25"
                  >
                    Undersampled ({Math.max(80, Math.round(fc * 1.45))} Hz)
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      patchSampling({
                        samplingRateHz: Math.max(80, Math.round(fc * 0.75)),
                        reconstructionMethod: 'sinc',
                      })
                    }
                    className="rounded border border-rose-300 dark:border-rose-400/40 bg-rose-100 dark:bg-rose-500/20 px-2 py-1 text-[11px] font-medium text-rose-900 dark:text-rose-200 hover:bg-rose-200 dark:hover:bg-rose-500/30"
                  >
                    Severe Alias ({Math.max(80, Math.round(fc * 0.75))} Hz)
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* STAGE 3 SIDEBAR: COMMUNICATION CHANNEL */}
          {activeTab === 'channel' && (
            <div className="space-y-3 border-t border-slate-100 dark:border-slate-700/50 pt-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  3. Communication Channel
                </span>
                <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-sky-300">
                  Stage 3
                </span>
              </div>
              <ChannelControlsCard
                showMultiNoise
                channelMode={config.channel.mode}
                onChannelModeChange={(mode) => patchChannel({ mode })}
                channelGain={config.channel.gain}
                onChannelGainChange={(gain) => patchChannel({ gain })}
                noiseEnabled={config.channel.noiseEnabled}
                onNoiseEnabledChange={(noiseEnabled) => patchChannel({ noiseEnabled })}
                awgnMode={config.channel.awgnMode ?? 'snr'}
                onAwgnModeChange={(awgnMode) => patchChannel({ awgnMode })}
                channelSnrDb={config.channel.snrDb}
                onChannelSnrDbChange={(snrDb) => patchChannel({ snrDb })}
                awgnPowerW={config.channel.awgnPowerW ?? 0.005}
                onAwgnPowerWChange={(awgnPowerW) => patchChannel({ awgnPowerW })}
                thermalNoiseEnabled={Boolean(config.channel.thermalNoiseEnabled)}
                onThermalNoiseEnabledChange={(thermalNoiseEnabled) =>
                  patchChannel({ thermalNoiseEnabled })
                }
                temperatureK={config.channel.temperatureK ?? 290}
                onTemperatureKChange={(temperatureK) => patchChannel({ temperatureK })}
                noiseBandwidthHz={config.channel.noiseBandwidthHz ?? 240}
                onNoiseBandwidthHzChange={(noiseBandwidthHz) =>
                  patchChannel({ noiseBandwidthHz })
                }
                thermalPreampGainDb={config.channel.thermalPreampGainDb ?? 110}
                onThermalPreampGainDbChange={(thermalPreampGainDb) =>
                  patchChannel({ thermalPreampGainDb })
                }
                impulseNoiseEnabled={Boolean(config.channel.impulseNoiseEnabled)}
                onImpulseNoiseEnabledChange={(impulseNoiseEnabled) =>
                  patchChannel({ impulseNoiseEnabled })
                }
                impulseAmplitude={config.channel.impulseAmplitude ?? 1.0}
                onImpulseAmplitudeChange={(impulseAmplitude) =>
                  patchChannel({ impulseAmplitude })
                }
                impulseRatePerSec={config.channel.impulseRatePerSec ?? 15}
                onImpulseRatePerSecChange={(impulseRatePerSec) =>
                  patchChannel({ impulseRatePerSec })
                }
                impulseDurationMs={config.channel.impulseDurationMs ?? 1.5}
                onImpulseDurationMsChange={(impulseDurationMs) =>
                  patchChannel({ impulseDurationMs })
                }
                narrowbandInterfererEnabled={Boolean(
                  config.channel.narrowbandInterfererEnabled
                )}
                onNarrowbandInterfererEnabledChange={(narrowbandInterfererEnabled) =>
                  patchChannel({ narrowbandInterfererEnabled })
                }
                narrowbandFreqHz={config.channel.narrowbandFreqHz ?? fc + 40}
                onNarrowbandFreqHzChange={(narrowbandFreqHz) =>
                  patchChannel({ narrowbandFreqHz })
                }
                narrowbandFreqMaxHz={Math.round(e2e.stage1Tx.fsInternal * 0.45)}
                narrowbandAmplitude={config.channel.narrowbandAmplitude ?? 0.35}
                onNarrowbandAmplitudeChange={(narrowbandAmplitude) =>
                  patchChannel({ narrowbandAmplitude })
                }
                narrowbandPhaseDeg={config.channel.narrowbandPhaseDeg ?? 0}
                onNarrowbandPhaseDegChange={(narrowbandPhaseDeg) =>
                  patchChannel({ narrowbandPhaseDeg })
                }
                bandwidthLimitEnabled={Boolean(config.channel.bandwidthLimitEnabled)}
                onBandwidthLimitEnabledChange={(bandwidthLimitEnabled) =>
                  patchChannel({ bandwidthLimitEnabled })
                }
                channelBandwidthHz={config.channel.bandwidthHz ?? 240}
                onChannelBandwidthHzChange={(bandwidthHz) => patchChannel({ bandwidthHz })}
                bwMinHz={isAudio ? 500 : 20}
                bwMaxHz={isAudio ? 12000 : 1200}
                bwStepHz={isAudio ? 100 : 10}
                phaseDistortionDeg={config.channel.phaseDistortionDeg ?? 0}
                onPhaseDistortionDegChange={(phaseDistortionDeg) =>
                  patchChannel({ phaseDistortionDeg })
                }
                freqSelectiveEnabled={Boolean(config.channel.freqSelectiveEnabled)}
                onFreqSelectiveEnabledChange={(freqSelectiveEnabled) =>
                  patchChannel({ freqSelectiveEnabled })
                }
                freqSelectiveTiltDb={config.channel.freqSelectiveTiltDb ?? 0}
                onFreqSelectiveTiltDbChange={(freqSelectiveTiltDb) =>
                  patchChannel({ freqSelectiveTiltDb })
                }
                freqSelectiveNotchDepthDb={
                  config.channel.freqSelectiveNotchDepthDb ?? 0
                }
                onFreqSelectiveNotchDepthDbChange={(freqSelectiveNotchDepthDb) =>
                  patchChannel({ freqSelectiveNotchDepthDb })
                }
              />
            </div>
          )}

          {/* STAGE 4 SIDEBAR: RECEIVER ARCHITECTURE */}
          {activeTab === 'receiver' && (
            <div className="space-y-3 border-t border-slate-100 dark:border-slate-700/50 pt-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  4. Receiver Architecture
                </span>
                <span className="rounded bg-blue-50 dark:bg-sky-500/12 px-2 py-0.5 font-mono text-[10px] font-semibold text-blue-700 dark:text-sky-300">
                  Stage 4
                </span>
              </div>

              <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 dark:bg-[#1E293B] p-1">
                {(
                  [
                    { id: 'envelope', label: 'Envelope (R·C·Vγ)' },
                    { id: 'superhet', label: '9-Stage Superhet' },
                  ] as { id: AmReceiverMethod; label: string }[]
                ).map((rm) => (
                  <button
                    key={rm.id}
                    type="button"
                    onClick={() =>
                      setConfig((prev) => ({
                        ...prev,
                        receiver: { ...prev.receiver, method: rm.id },
                      }))
                    }
                    className={`rounded px-2 py-1 text-xs font-medium transition-colors ${
                      config.receiver.method === rm.id
                        ? 'bg-white dark:bg-[#131C2E] text-blue-700 dark:text-sky-300 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {rm.label}
                  </button>
                ))}
              </div>

              {config.receiver.method === 'envelope' ? (
                <div className="space-y-3">
                  <ControlSlider
                    label="Load Resistance (R)"
                    value={config.receiver.envelope.rOhms}
                    min={200}
                    max={10000}
                    step={100}
                    unit="Ω"
                    decimals={0}
                    onChange={(rOhms) => patchEnvelope({ rOhms })}
                  />
                  <ControlSlider
                    label="Capacitor Value (C)"
                    value={config.receiver.envelope.cMicroFarads}
                    min={isAudio ? 0.05 : 0.2}
                    max={isAudio ? 5.0 : 30.0}
                    step={isAudio ? 0.05 : 0.2}
                    unit="µF"
                    decimals={2}
                    helperText={`τ = R·C = ${(config.receiver.envelope.rOhms * config.receiver.envelope.cMicroFarads * 1e-3).toFixed(2)} ms`}
                    onChange={(cMicroFarads) => patchEnvelope({ cMicroFarads })}
                  />
                  <ControlSlider
                    label="Diode Threshold (Vγ)"
                    value={config.receiver.envelope.diodeThresholdV}
                    min={0.0}
                    max={1.2}
                    step={0.05}
                    unit="V"
                    decimals={2}
                    helperText="0.0V ideal · 0.3V Schottky · 0.7V Silicon"
                    onChange={(diodeThresholdV) => patchEnvelope({ diodeThresholdV })}
                  />
                  <ControlSlider
                    label="Output LPF Cutoff"
                    value={config.receiver.envelope.lpfCutoffHz}
                    min={isAudio ? 200 : 15}
                    max={isAudio ? 6000 : 400}
                    step={isAudio ? 100 : 5}
                    unit="Hz"
                    decimals={0}
                    onChange={(lpfCutoffHz) => patchEnvelope({ lpfCutoffHz })}
                  />
                  <ControlSlider
                    label="Output LPF Order"
                    value={config.receiver.envelope.lpfOrder}
                    min={1}
                    max={8}
                    step={1}
                    unit="pole"
                    decimals={0}
                    onChange={(lpfOrder) => patchEnvelope({ lpfOrder })}
                  />
                  <label className="flex cursor-pointer items-center justify-between gap-2 rounded border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] px-3 py-2 text-xs text-slate-700 dark:text-slate-300">
                    <span>Receiver AGC Front-End Compensation</span>
                    <input
                      type="checkbox"
                      checked={config.receiver.envelope.agcEnabled}
                      onChange={(e) => patchEnvelope({ agcEnabled: e.target.checked })}
                      className="h-4 w-4 rounded border-slate-300 dark:border-slate-600/70 text-blue-600 dark:text-sky-400"
                    />
                  </label>
                </div>
              ) : (
                <div className="rounded-md border border-slate-200 dark:border-slate-700/60 bg-slate-50 dark:bg-[#162033] p-3 text-xs text-slate-600 dark:text-slate-400 space-y-2">
                  <div className="font-semibold text-slate-800 dark:text-slate-200">
                    9-Stage Superheterodyne Active
                  </div>
                  <p className="text-[11px] leading-relaxed">
                    Click any of Stages 1–9 in the right-hand diagram (RF Preselector → LNA → LO → Mixer → IF Filter → IF Amp → Detector → LPF → Audio Out) to tune parameters stage by stage.
                  </p>
                  <ControlSlider
                    label="Audio Output Gain"
                    value={config.receiver.superhet.audioAmpGainDb ?? 0}
                    min={-15}
                    max={15}
                    step={0.5}
                    unit="dB"
                    decimals={1}
                    onChange={(audioAmpGainDb) =>
                      setConfig((prev) => ({
                        ...prev,
                        receiver: {
                          ...prev.receiver,
                          superhet: { ...prev.receiver.superhet, audioAmpGainDb },
                        },
                      }))
                    }
                  />
                </div>
              )}
            </div>
          )}

          {activeTab === 'link-budget' && (
            <AmLinkBudgetControls
              config={effectiveLinkBudgetConfig}
              onChange={setLinkBudgetConfig}
              txCarrierFreqHz={effectiveConfig.tx.carrierFrequencyHz}
              txMeasuredPowerW={e2e.stage1Tx.stats.transmitted.meanPowerW}
              rxSensitivityRefDbm={amRxSensitivityRef.dbm}
              rxSensitivityRefLabel={amRxSensitivityRef.label}
            />
          )}

          {activeTab === 'noise-figure' && (
            <AmNoiseFigureControls
              config={effectiveNoiseFigureConfig}
              onChange={setNoiseFigureConfig}
              linkedRxPowerDbm={linkBudgetResult.receivedPowerDbm}
              amRxBandwidthHz={amRxBandwidthInfo.bwHz}
              amRxBandwidthLabel={amRxBandwidthInfo.label}
              superhetCascadedNfDb={superhetCascadedNfDb}
            />
          )}

          {/* Active Signal Flow Summary */}
          <div
            className={`space-y-1.5 text-[11px] text-slate-600 dark:text-slate-400 ${
              activeTab === 'tests' ? '' : 'border-t border-slate-100 dark:border-slate-700/50 pt-3'
            }`}
          >
            <div className="font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
              Signal Flow Architecture Summary
            </div>
            <div className="font-mono space-y-1">
              <div>
                1. TX: {config.tx.method === 'square-law' ? 'Square-Law' : 'Switching'} (fc={fc} Hz)
              </div>
              <div>
                ├─ 2. Sampling (Parallel):{' '}
                {e2e.stage2Sampling.enabled
                  ? `fs=${e2e.stage2Sampling.fsUserHz} Hz (${e2e.stage2Sampling.status})`
                  : 'STOPPED'}
              </div>
              <div>
                └─ 3. Channel (← TX): {config.channel.mode.toUpperCase()} (g={e2e.stage3Channel.rawChannel.effectiveGain.toFixed(2)}×)
              </div>
              <div>
                {'   '}└─ 4. RX (← Ch): {config.receiver.method === 'envelope' ? 'Envelope RC' : '9-Stage Superhet'} (ρ={e2e.metrics.correlation.toFixed(3)})
              </div>
            </div>

            <div className="pt-2 border-t border-slate-100 dark:border-slate-700/50 space-y-1">
              <div className="font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                Connected RF Analysis Tools
              </div>
              <div className="font-mono space-y-0.5 text-[10px]">
                <button
                  type="button"
                  onClick={() => setActiveTab('link-budget')}
                  className="block w-full text-left hover:text-blue-700 dark:hover:text-sky-300"
                >
                  • Link Budget: Pr={linkBudgetResult.receivedPowerDbm.toFixed(1)} dBm · Margin{' '}
                  {linkBudgetResult.linkMarginDb >= 0 ? '+' : ''}
                  {linkBudgetResult.linkMarginDb.toFixed(1)} dB ({linkBudgetResult.linkStatus})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('noise-figure')}
                  className="block w-full text-left hover:text-blue-700 dark:hover:text-sky-300"
                >
                  • Noise Figure: NF={noiseFigureResult.noiseFigureDb.toFixed(1)} dB · SNR_out=
                  {noiseFigureResult.snrOutDb.toFixed(1)} dB
                </button>
              </div>
            </div>
          </div>
        </aside>

        {/* Right Workspace */}
        <div className="space-y-5 lg:col-span-8">
          {activeTab === 'tx' && (
            <AmTransmitterStagePanel
              config={effectiveConfig}
              stage1={e2e.stage1Tx}
              inputSource={inputSource}
              audioChannel={audioChannel}
              extractionMode={extractionMode}
              videoComponent={videoComponent}
              roiX={roiX}
              roiY={roiY}
            />
          )}

          {activeTab === 'sampling' && (
            <AmSamplingStagePanel
              config={effectiveConfig}
              stage1={e2e.stage1Tx}
              stage2={e2e.stage2Sampling}
              onToggleEnabled={() => patchSampling({ enabled: !config.sampling.enabled })}
            />
          )}

          {activeTab === 'channel' && (
            <AmChannelStagePanel
              config={effectiveConfig}
              stage3={e2e.stage3Channel}
              inputSource={inputSource}
            />
          )}

          {activeTab === 'receiver' && (
            <div className="space-y-5">
              {e2e.stage4Receiver.method === 'envelope' ? (
                <AmEnvelopeReceiverPanel
                  stage1={e2e.stage1Tx}
                  envResult={e2e.stage4Receiver}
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
              ) : (
                <>
                  <AmSuperhetReceiverPanel
                    params={effectiveConfig.receiver.superhet}
                    onChange={(nextSh) =>
                      setConfig((prev) => ({
                        ...prev,
                        receiver: { ...prev.receiver, superhet: nextSh },
                      }))
                    }
                    result={e2e.stage4Receiver.superhet}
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

                  {/* Expandable Block Overview across key Superheterodyne Stages */}
                  <div className="space-y-2">
                    <div className="text-xs font-semibold uppercase tracking-wider text-slate-600 dark:text-slate-400">
                      Expandable Superheterodyne Block Cascade
                    </div>
                    {(() => {
                      const sh = e2e.stage4Receiver.superhet;
                      const tArr = Float64Array.from(sh.t);
                      const fsSh = sh.metrics.fsUsedHz;
                      const fMaxRf = Math.min(fsSh * 0.49, Math.max(sh.metrics.rfFreqHz, sh.metrics.loActualFreqHz) * 1.35);
                      const fMaxMix = Math.min(fsSh * 0.49, Math.max(sh.metrics.sumFreqHz * 1.15, sh.metrics.ifActualFreqHz * 3));
                      const makeBlock = (
                        label: string,
                        title: string,
                        sub: string,
                        inArr: number[],
                        outArr: number[],
                        inLabel: string,
                        outLabel: string,
                        inSpec: typeof sh.spectrumChannelRx,
                        outSpec: typeof sh.spectrumRfOut,
                        maxHz: number
                      ) => {
                        const iF = Float64Array.from(inArr);
                        const oF = Float64Array.from(outArr);
                        return (
                          <ExpandableDspBlock
                            key={label}
                            stepLabel={label}
                            title={title}
                            subtitle={sub}
                            tSec={tArr}
                            inputWave={iF}
                            outputWave={oF}
                            inputLabel={inLabel}
                            outputLabel={outLabel}
                            inputSpectrum={inSpec}
                            outputSpectrum={outSpec}
                            spectrumMaxHz={maxHz}
                            inputStats={computeSignalStats(iF)}
                            outputStats={computeSignalStats(oF)}
                          />
                        );
                      };
                      return (
                        <div className="space-y-2">
                          {makeBlock(
                            'SH-1/2',
                            'RF Preselector & LNA Front-End',
                            'Rejects image frequency and amplifies weak RF above noise floor',
                            sh.channelOutput,
                            sh.lnaOut,
                            'RX Antenna',
                            'LNA Out',
                            sh.spectrumChannelRx,
                            sh.spectrumLnaOut ?? sh.spectrumRfOut,
                            fMaxRf
                          )}
                          {makeBlock(
                            'SH-3/4/5',
                            'Mixer & IF Filter Downconversion',
                            'Translates RF to fixed IF and strips sum product & adjacent channels',
                            sh.lnaOut,
                            sh.ifFilterOut,
                            'LNA Out',
                            'IF Filter Out',
                            sh.spectrumLnaOut ?? sh.spectrumRfOut,
                            sh.spectrumIfFiltered,
                            fMaxMix
                          )}
                          {makeBlock(
                            'SH-6/7/8/9',
                            'IF Amp, Detector & Baseband Recovery',
                            'Applies AGC, demodulates IF carrier, and filters recovered message',
                            sh.ifAmpOut,
                            sh.recoveredOutput,
                            'IF Amp Out',
                            'Recovered Output',
                            sh.spectrumIfAmpOut ?? sh.spectrumIfFiltered,
                            sh.spectrumRecovered,
                            fMaxMix
                          )}
                        </div>
                      );
                    })()}
                  </div>
                </>
              )}

              <AmReceiverComparisonPanel
                stage1={e2e.stage1Tx}
                stage3={e2e.stage3Channel}
                config={effectiveConfig}
              />
            </div>
          )}

          {activeTab === 'link-budget' && (
            <AmLinkBudgetResultsPanel
              result={linkBudgetResult}
              config={effectiveLinkBudgetConfig}
              onJumpToNoiseFigure={() => setActiveTab('noise-figure')}
            />
          )}

          {activeTab === 'noise-figure' && (
            <AmNoiseFigureResultsPanel
              result={noiseFigureResult}
              config={effectiveNoiseFigureConfig}
              channelAwgnEnabled={
                effectiveConfig.channel.mode === 'impaired' &&
                effectiveConfig.channel.noiseEnabled
              }
              channelThermalEnabled={
                effectiveConfig.channel.mode === 'impaired' &&
                Boolean(effectiveConfig.channel.thermalNoiseEnabled)
              }
              superhetStageNfCurve={
                simRfAnalysis.noiseFigure.componentFriisDeterminable
                  ? simRfAnalysis.noiseFigure.stages
                      .filter((s) => s.cumNoiseFigureDb !== null)
                      .map((s) => ({
                        stageName: s.stageName,
                        noiseFigureDb: s.noiseFigureDb,
                        cumNoiseFigureDb: s.cumNoiseFigureDb,
                      }))
                  : []
              }
              onJumpToLinkBudget={() => setActiveTab('link-budget')}
            />
          )}

          {activeTab === 'tests' && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-700/60 bg-white dark:bg-[#131C2E] p-5 shadow-[var(--card-shadow)]">
              <TestReportPanel
                title="Conventional AM &amp; Superheterodyne Verification Suite"
                subtitle="Validates AM sidebands, over-modulation, quadrature null, audio/video links, multi-noise channel effects, sampling/aliasing, and 9-stage superheterodyne recovery."
                rows={testRows}
                onExecute={() => setTestRows(runAmLabTestSuite())}
                onReset={() => setTestRows(createNotTestedAmReport())}
              />
            </div>
          )}
        </div>
      </div>
      )}

      {/* Educational Theory & Guided Pipeline Experiments */}
      <div ref={bottomSectionRef}>
        <LabEducationalPanel
          requestedTab={eduTabRequest?.tab}
          requestNonce={eduTabRequest?.nonce}
          title="Connected AM Transmitter, Parallel Sampling, Channel & Receiver Flow"
        summary="Stage 1 modulates the selected input message via Square-Law or Switching AM with zero channel impairments. The transmitter output s_tx(t) drives BOTH branches automatically: the independent Sampling component (at user rate fs, which can be tuned or stopped anytime) and the Communication Channel → Receiver link. Changing or stopping Sampling never interrupts or alters the channel or receiver."
        equations={[
          {
            label: 'Square-Law vs. Switching TX + RF BPF',
            formula:
              'Square-Law: a1(c+m) + a2(c+m)²  |  Switching: [c(t)+m(t)]·s_sw(t)  →  RF BPF @ fc',
            description:
              'Bandpass filtering around fc isolates carrier and AM sidebands while stripping DC, baseband m(t), and 2fc/3fc harmonics.',
          },
          {
            label: 'Parallel Sampling & Aliasing Branch',
            formula:
              'fmax = fc + W   |   fs ≥ 2(fc + W)   |   f_alias = |f − fs·round(f/fs)|',
            description:
              'Demonstrates discrete sampling and spectral folding directly on s_tx(t) in parallel without inserting distortion into the Channel.',
          },
          {
            label: 'Physical Envelope Detector (R, C, Vγ)',
            formula:
              '1/fc ≪ τ = R·C ≪ 1/(2π·W·μ)   |   v_rect = max(0, v_in − Vγ)',
            description:
              'Stage 4 processes strictly the final output of Stage 3 Channel, demonstrating diagonal clipping, carrier ripple, and diode cutoff.',
          },
        ]}
        parameterNotes={[
          {
            name: 'Square-Law (a1, a2) vs. Switching (D)',
            unit: '— / %',
            role: 'Switching duty cycle D controls fundamental-to-DC ratio and harmonic content pre-BPF.',
          },
          {
            name: 'Parallel Sampling Rate (fs)',
            unit: 'Hz',
            role: 'Runs off s_tx(t) as a parallel analysis branch; changing or stopping fs never alters Channel or Receiver outputs.',
          },
          {
            name: 'Diode Vγ & RC Time Constant',
            unit: 'V / ms',
            role: 'Demonstrates real physical rectifier conduction threshold and capacitor discharge tracking.',
          },
        ]}
        experiments={[
          {
            title: '1. Square-Law vs. Switching Harmonic Filtering',
            goal: 'Compare pre-BPF vs. post-BPF spectra on Stage 1 when toggling between Square-Law and Switching (D=30% vs 50%).',
            expectedObservation:
              'Pre-BPF shows baseband and 2fc/3fc switching harmonics; RF BPF cleanly isolates fc ± fm.',
            onApply: () => {
              setInputSource('math');
              patchTx({ method: 'switching', switchingDutyCycle: 0.35 });
              setActiveTab('tx');
            },
          },
          {
            title: '2. Parallel Undersampling Isolation Check',
            goal: 'Lower Sampling fs below 2(fc+W) to trigger aliasing on the Sampling branch, then verify Channel & Receiver remain unaffected.',
            expectedObservation:
              'Red aliasing indicator and folded spectrum appear in Sampling tab while Stage 3 Channel & Stage 4 Receiver preserve full fidelity.',
            onApply: () => {
              setInputSource('math');
              patchSampling({ enabled: true, samplingRateHz: 600, reconstructionMethod: 'sinc' });
              setActiveTab('sampling');
            },
          },
          {
            title: '3. Envelope Detector Diagonal Clipping (Large R·C)',
            goal: 'Increase Capacitor C to 25 µF (τ = 25 ms > 1/(2π·fm·μ)) in Stage 4 Envelope Detector.',
            expectedObservation:
              'Capacitor discharges slower than the AM envelope slope, visibly clipping falling edges and lowering ρ.',
            onApply: () => {
              setInputSource('math');
              setConfig((prev) => ({
                ...prev,
                receiver: {
                  ...prev.receiver,
                  method: 'envelope',
                  envelope: { ...prev.receiver.envelope, rOhms: 1000, cMicroFarads: 25 },
                },
              }));
              setActiveTab('receiver');
            },
          },
        ]}
        helpSteps={[
          'Select Message Source (Math, Audio, or Video) and configure Stage 1 AM Transmitter (Square-Law or Switching) with zero channel interference.',
          'Optionally open 2. Sampling to explore AM sampling, Nyquist rate, or Stop Sampling—the TX → Channel → Receiver link never pauses.',
          'Configure impairments in 3. Communication Channel and inspect the recovered message m̂(t) in 4. Receiver System (Envelope RC or 9-Stage Superheterodyne).',
        ]}
      />
      </div>
    </div>
  );
}
