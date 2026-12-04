import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Pause,
  Play,
  RotateCcw,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';
import type { Data, Layout } from 'plotly.js';
import { ControlSlider } from '../components/ControlSlider';
import { LabEducationalPanel } from '../components/LabEducationalPanel';
import { PlotlyChart } from '../components/PlotlyChart';
import {
  processAudioTransmission,
  type AudioAMDemodType,
  type AudioModulationType,
  type AudioTxParams,
} from '../dsp/audioTx';
import {
  createWavBlobFromMono,
  decodeMediaAudioFile,
  generateSampleTestAudio,
  type DecodedAudioInfo,
} from '../dsp/webAudio';

const DEFAULT_AUDIO_PARAMS: AudioTxParams = {
  modulation: 'AM',
  amDemodulator: 'envelope',
  basebandBandwidthHz: 4500,
  carrierFrequencyHz: 24000,
  carrierAmplitude: 1.0,
  modulationIndex: 0.75,
  fmDeviationHz: 8000,
  channelGain: 0.85,
  channelSnrDb: 22,
  agcEnabled: true,
  loPhaseErrorDeg: 0,
};

interface AudioPlayerBarProps {
  label: string;
  samples: Float32Array | null;
  sampleRate: number;
  accentClass: string;
  downloadName?: string;
}

function AudioBufferPlayer({
  label,
  samples,
  sampleRate,
  accentClass,
  downloadName,
}: AudioPlayerBarProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const [progressSec, setProgressSec] = useState(0);
  const [playbackRate, setPlaybackRate] = useState(1.0);
  const [volume, setVolume] = useState(0.8);

  const ctxRef = useRef<AudioContext | null>(null);
  const sourceRef = useRef<AudioBufferSourceNode | null>(null);
  const gainRef = useRef<GainNode | null>(null);
  const startWallRef = useRef(0);
  const offsetRef = useRef(0);
  const rafRef = useRef<number | null>(null);

  const durationSec = samples ? samples.length / sampleRate : 0;

  const stopPlayback = (resetOffset = true) => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (sourceRef.current) {
      try {
        sourceRef.current.onended = null;
        sourceRef.current.stop();
        sourceRef.current.disconnect();
      } catch {
        // ignore if already stopped
      }
      sourceRef.current = null;
    }
    setIsPlaying(false);
    if (resetOffset) {
      offsetRef.current = 0;
      setProgressSec(0);
    }
  };

  useEffect(() => {
    stopPlayback(true);
    return () => {
      stopPlayback(true);
      if (ctxRef.current) {
        void ctxRef.current.close().catch(() => undefined);
        ctxRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [samples, sampleRate]);

  useEffect(() => {
    if (gainRef.current) {
      gainRef.current.gain.value = volume;
    }
  }, [volume]);

  useEffect(() => {
    if (sourceRef.current) {
      sourceRef.current.playbackRate.value = playbackRate;
    }
  }, [playbackRate]);

  const handleTogglePlay = async () => {
    if (!samples || samples.length === 0) return;

    if (isPlaying) {
      const elapsed =
        ((ctxRef.current?.currentTime ?? startWallRef.current) - startWallRef.current) *
        playbackRate;
      offsetRef.current = Math.min(durationSec, offsetRef.current + elapsed);
      setProgressSec(offsetRef.current);
      stopPlayback(false);
      return;
    }

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!ctxRef.current || ctxRef.current.state === 'closed') {
      ctxRef.current = new AudioCtx();
    }
    const ctx = ctxRef.current;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }

    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(new Float32Array(samples), 0);

    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.playbackRate.value = playbackRate;

    const gainNode = ctx.createGain();
    gainNode.gain.value = volume;

    src.connect(gainNode);
    gainNode.connect(ctx.destination);

    if (offsetRef.current >= durationSec - 0.02) {
      offsetRef.current = 0;
    }

    startWallRef.current = ctx.currentTime;
    const startOffset = offsetRef.current;

    src.onended = () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      sourceRef.current = null;
      offsetRef.current = 0;
      setProgressSec(0);
      setIsPlaying(false);
    };

    src.start(0, startOffset);
    sourceRef.current = src;
    gainRef.current = gainNode;
    setIsPlaying(true);

    const tick = () => {
      if (!ctxRef.current || !sourceRef.current) return;
      const cur = Math.min(
        durationSec,
        startOffset + (ctxRef.current.currentTime - startWallRef.current) * playbackRate
      );
      setProgressSec(cur);
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
  };

  const handleDownloadWav = () => {
    if (!samples || !downloadName) return;
    const blob = createWavBlobFromMono(samples, sampleRate);
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = downloadName;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="rounded-md border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="text-xs font-semibold text-slate-900">{label}</div>
        <div className="font-mono text-[11px] text-slate-500 tabular-nums">
          {progressSec.toFixed(2)} s / {durationSec.toFixed(2)} s · {sampleRate} Hz
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!samples}
          onClick={() => void handleTogglePlay()}
          className={`flex items-center gap-1.5 rounded px-3 py-1.5 text-xs font-semibold text-white transition-colors disabled:opacity-40 whitespace-nowrap shrink-0 ${accentClass}`}
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          {isPlaying ? 'Pause' : 'Play'}
        </button>

        <button
          type="button"
          disabled={!samples}
          onClick={() => stopPlayback(true)}
          aria-label={`Stop ${label}`}
          className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
        >
          <Square className="h-3.5 w-3.5" />
        </button>

        <div className="flex-1 min-w-[100px] h-1.5 rounded bg-slate-200 overflow-hidden">
          <div
            className="h-full bg-blue-600 transition-all duration-75"
            style={{ width: `${durationSec > 0 ? (progressSec / durationSec) * 100 : 0}%` }}
          />
        </div>

        <label className="flex items-center gap-1 text-[11px] text-slate-600">
          <span>Speed</span>
          <select
            value={playbackRate}
            onChange={(e) => setPlaybackRate(parseFloat(e.target.value))}
            className="rounded border border-slate-200 bg-white px-1.5 py-0.5 font-mono text-[11px]"
          >
            <option value={0.75}>0.75×</option>
            <option value={1}>1.0×</option>
            <option value={1.25}>1.25×</option>
          </select>
        </label>

        <label className="flex items-center gap-1 text-[11px] text-slate-600">
          <Volume2 className="h-3.5 w-3.5" />
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={volume}
            onChange={(e) => setVolume(parseFloat(e.target.value))}
            aria-label={`${label} volume`}
            className="w-14 accent-blue-600"
          />
        </label>

        {downloadName && samples && (
          <button
            type="button"
            onClick={handleDownloadWav}
            title="Download WAV"
            className="rounded border border-slate-300 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  );
}

export function AudioTransmissionLab() {
  const [audioInfo, setAudioInfo] = useState<DecodedAudioInfo>(() => generateSampleTestAudio());
  const [params, setParams] = useState<AudioTxParams>(DEFAULT_AUDIO_PARAMS);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [isDecoding, setIsDecoding] = useState(false);
  const [activePlotTab, setActivePlotTab] = useState<'baseband' | 'rf' | 'spectrum'>('baseband');
  const [spectrumScale, setSpectrumScale] = useState<'linear' | 'db'>('db');
  const [noiseSeed, setNoiseSeed] = useState(101);

  const txResult = useMemo(
    () =>
      processAudioTransmission(
        audioInfo.monoSamples,
        audioInfo.sampleRate,
        params,
        8,
        noiseSeed
      ),
    [audioInfo, params, noiseSeed]
  );

  const { metrics } = txResult;

  const handleFileUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploadError(null);
    setIsDecoding(true);
    try {
      const decoded = await decodeMediaAudioFile(file);
      if (decoded.monoSamples.length < 100) {
        throw new Error('Decoded audio file is empty or too short.');
      }
      setAudioInfo(decoded);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Failed to decode audio file.');
    } finally {
      setIsDecoding(false);
    }
  };

  // Waveform Comparison Plot (Original vs Recovered)
  const audioWaveTraces = useMemo<Data[]>(
    () => [
      {
        x: txResult.audioWindowTimeMs,
        y: txResult.recoveredWindow,
        type: 'scatter',
        mode: 'lines',
        name: `Recovered Audio (${params.modulation})`,
        line: { color: '#059669', width: 1.8 },
      },
      {
        x: txResult.audioWindowTimeMs,
        y: txResult.originalWindow,
        type: 'scatter',
        mode: 'lines',
        name: 'Original Audio m(t)',
        line: { color: '#0f172a', width: 1.6, dash: 'dash' },
      },
    ],
    [txResult, params.modulation]
  );

  const audioWaveLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Audio Baseband Comparison (250 ms Detail Window)' },
      xaxis: { title: { text: 'Time t (ms)' } },
      yaxis: { title: { text: 'Normalized Amplitude' } },
    }),
    []
  );

  // Modulated & Noisy Received RF Waveform Plot
  const rfWaveTraces = useMemo<Data[]>(
    () => [
      {
        x: txResult.rfWindowTimeMs,
        y: txResult.receivedRfWindow,
        type: 'scatter',
        mode: 'lines',
        name: `Received r(t) = g·s(t) + n(t) (SNR=${metrics.measuredChannelSnrDb.toFixed(1)} dB)`,
        line: { color: '#d97706', width: 1.3 },
      },
      {
        x: txResult.rfWindowTimeMs,
        y: txResult.modulatedRfWindow,
        type: 'scatter',
        mode: 'lines',
        name: `Transmitted ${params.modulation} s(t)`,
        line: { color: '#2563eb', width: 1.5 },
      },
    ],
    [txResult, metrics.measuredChannelSnrDb, params.modulation]
  );

  const rfWaveLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `RF Carrier & Noisy Channel Signal (fc = ${(params.carrierFrequencyHz / 1000).toFixed(
          1
        )} kHz, fs_RF = ${(metrics.rfSampleRate / 1000).toFixed(0)} kHz)`,
      },
      xaxis: { title: { text: 'Time t (ms)' } },
      yaxis: { title: { text: 'RF Voltage (V)' } },
    }),
    [params.carrierFrequencyHz, metrics.rfSampleRate]
  );

  // Audio Spectrum Comparison
  const audioSpectrumTraces = useMemo<Data[]>(() => {
    const freqs = Array.from(txResult.spectrumOriginal.freqsSingle);
    const origY =
      spectrumScale === 'linear'
        ? Array.from(txResult.spectrumOriginal.ampSingle)
        : Array.from(txResult.spectrumOriginal.dbSingle);
    const recY =
      spectrumScale === 'linear'
        ? Array.from(txResult.spectrumRecovered.ampSingle)
        : Array.from(txResult.spectrumRecovered.dbSingle);

    return [
      {
        x: freqs,
        y: recY,
        type: 'scatter',
        mode: 'lines',
        name: 'Recovered Spectrum |M_hat(f)|',
        line: { color: '#059669', width: 1.8 },
      },
      {
        x: freqs,
        y: origY,
        type: 'scatter',
        mode: 'lines',
        name: 'Original Spectrum |M(f)|',
        line: { color: '#0f172a', width: 1.6, dash: 'dash' },
      },
    ];
  }, [txResult.spectrumOriginal, txResult.spectrumRecovered, spectrumScale]);

  const audioSpectrumLayout = useMemo<Partial<Layout>>(
    () => ({
      title: { text: 'Baseband Audio Spectrum: Original vs. Demodulated Output' },
      xaxis: {
        title: { text: 'Frequency f (Hz)' },
        range: [0, txResult.basebandRate / 2],
      },
      yaxis: {
        title: { text: spectrumScale === 'linear' ? 'Amplitude (V)' : 'Magnitude (dBV)' },
        range: spectrumScale === 'db' ? [-95, 5] : undefined,
      },
    }),
    [txResult.basebandRate, spectrumScale]
  );

  // RF Channel Spectrum
  const rfSpectrumTraces = useMemo<Data[]>(() => {
    const freqsKHz = Array.from(txResult.spectrumRf.freqsSingle, (f) => f / 1000);
    const yVals =
      spectrumScale === 'linear'
        ? Array.from(txResult.spectrumRf.ampSingle)
        : Array.from(txResult.spectrumRf.dbSingle);
    return [
      {
        x: freqsKHz,
        y: yVals,
        type: 'scatter',
        mode: 'lines',
        name: `Received RF Spectrum |R(f)| (${params.modulation})`,
        line: { color: '#2563eb', width: 1.6 },
      },
    ];
  }, [txResult.spectrumRf, spectrumScale, params.modulation]);

  const rfSpectrumLayout = useMemo<Partial<Layout>>(
    () => ({
      title: {
        text: `Received RF Channel Spectrum (Carrier fc = ${(
          params.carrierFrequencyHz / 1000
        ).toFixed(1)} kHz, BW ≈ ${(metrics.theoreticalBandwidthHz / 1000).toFixed(1)} kHz)`,
      },
      xaxis: {
        title: { text: 'Frequency f (kHz)' },
        range: [0, Math.min(metrics.rfSampleRate / 2000, (params.carrierFrequencyHz * 2.2) / 1000)],
      },
      yaxis: {
        title: { text: spectrumScale === 'linear' ? 'Amplitude (V)' : 'Magnitude (dBV)' },
        range: spectrumScale === 'db' ? [-95, 10] : undefined,
      },
    }),
    [params.carrierFrequencyHz, metrics.rfSampleRate, metrics.theoreticalBandwidthHz, spectrumScale]
  );

  const isCoherentMod =
    params.modulation === 'DSB-SC' ||
    params.modulation === 'SSB-USB' ||
    params.modulation === 'SSB-LSB' ||
    (params.modulation === 'AM' && params.amDemodulator === 'coherent');

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-lg border border-slate-200 bg-white px-5 py-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Audio Input, Transmission &amp; Reconstruction Lab
          </h1>
          <p className="mt-0.5 text-xs text-slate-600">
            Decode real audio via Web Audio API, bandlimit and oversample for alias-free AM / DSB-SC
            / SSB / FM modulation, inject AWGN channel impairment, and play back the demodulated
            output.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setNoiseSeed((s) => s + 1)}
            className="rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            New Noise Realization
          </button>
          <button
            type="button"
            onClick={() => {
              setParams(DEFAULT_AUDIO_PARAMS);
              setAudioInfo(generateSampleTestAudio());
              setUploadError(null);
            }}
            className="flex items-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
        </div>
      </div>

      {/* Upload + Audio Metadata + Dual Playback Strip */}
      <section className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 rounded-md bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer transition-colors whitespace-nowrap">
              <Upload className="h-3.5 w-3.5" />
              {isDecoding ? 'Decoding Audio…' : 'Upload Audio File'}
              <input
                type="file"
                accept="audio/*,video/mp4,video/webm"
                className="hidden"
                onChange={(e) => void handleFileUpload(e.target.files?.[0])}
              />
            </label>

            <button
              type="button"
              onClick={() => {
                setUploadError(null);
                setAudioInfo(generateSampleTestAudio());
              }}
              className="rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              Load Sample Test Clip
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600 font-mono tabular-nums">
            <span className="font-sans font-semibold text-slate-900">{audioInfo.fileName}</span>
            <span aria-hidden="true">·</span>
            <span>{audioInfo.durationSec.toFixed(2)} s (proc: {metrics.processedDurationSec.toFixed(2)} s)</span>
            <span aria-hidden="true">·</span>
            <span>{audioInfo.sampleRate} Hz</span>
            <span aria-hidden="true">·</span>
            <span>{audioInfo.channels} ch</span>
          </div>
        </div>

        {uploadError && (
          <div className="rounded-md border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs text-rose-800">
            ✖ {uploadError}
          </div>
        )}

        {audioInfo.durationSec > 8 && (
          <div className="rounded-md border border-slate-200 bg-slate-50 px-3.5 py-2 text-xs text-slate-600">
            Note: To keep browser RF oversampling ({(metrics.rfSampleRate / 1000).toFixed(0)} kHz)
            responsive in real time, the first 8.0 seconds of longer files are processed through the
            modulation/channel chain.
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <AudioBufferPlayer
            label="Original Decoded Audio (Baseband m(t))"
            samples={txResult.originalBaseband}
            sampleRate={txResult.basebandRate}
            accentClass="bg-slate-800 hover:bg-slate-900"
          />
          <AudioBufferPlayer
            label={`Recovered Receiver Output (${params.modulation})`}
            samples={txResult.recoveredBaseband}
            sampleRate={txResult.basebandRate}
            accentClass="bg-emerald-600 hover:bg-emerald-700"
            downloadName={`commlab_recovered_${params.modulation.toLowerCase()}.wav`}
          />
        </div>
      </section>

      {/* Main Controls & Plots */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <aside className="space-y-5 rounded-lg border border-slate-200 bg-white p-5 lg:col-span-4">
          <div className="space-y-2">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Modulation Scheme
            </span>
            <div className="grid grid-cols-2 gap-1.5 rounded-md bg-slate-100 p-1">
              {(
                [
                  { id: 'AM', label: 'AM (DSB-FC)' },
                  { id: 'DSB-SC', label: 'DSB-SC' },
                  { id: 'SSB-USB', label: 'SSB (USB)' },
                  { id: 'SSB-LSB', label: 'SSB (LSB)' },
                  { id: 'FM', label: 'FM' },
                ] as { id: AudioModulationType; label: string }[]
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setParams((p) => ({ ...p, modulation: m.id }))}
                  className={`rounded px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                    params.modulation === m.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
          </div>

          {params.modulation === 'AM' && (
            <div className="space-y-1.5">
              <span className="text-xs font-medium text-slate-700">AM Receiver Detector</span>
              <div className="grid grid-cols-2 gap-1 rounded-md bg-slate-100 p-1">
                {(
                  [
                    { id: 'envelope', label: 'Envelope (RC)' },
                    { id: 'coherent', label: 'Coherent' },
                  ] as { id: AudioAMDemodType; label: string }[]
                ).map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => setParams((p) => ({ ...p, amDemodulator: d.id }))}
                    className={`rounded px-2 py-1 text-xs font-medium ${
                      params.amDemodulator === d.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {d.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-4 border-t border-slate-100 pt-4">
            <ControlSlider
              label="Audio Bandwidth (W)"
              value={params.basebandBandwidthHz}
              min={1500}
              max={6500}
              step={250}
              unit="Hz"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, basebandBandwidthHz: v }))}
            />
            <ControlSlider
              label="Carrier Frequency (fc)"
              value={params.carrierFrequencyHz}
              min={10000}
              max={48000}
              step={1000}
              unit="Hz"
              decimals={0}
              helperText={`fs_RF = ${(metrics.rfSampleRate / 1000).toFixed(0)} kHz`}
              onChange={(v) => setParams((p) => ({ ...p, carrierFrequencyHz: v }))}
            />
            <ControlSlider
              label="Carrier Amplitude (Ac)"
              value={params.carrierAmplitude}
              min={0.2}
              max={3.0}
              step={0.1}
              unit="V"
              decimals={2}
              onChange={(v) => setParams((p) => ({ ...p, carrierAmplitude: v }))}
            />

            {params.modulation === 'AM' && (
              <ControlSlider
                label="Modulation Index (μ = ka·max|m|)"
                value={params.modulationIndex}
                min={0.1}
                max={1.5}
                step={0.05}
                unit="—"
                decimals={2}
                onChange={(v) => setParams((p) => ({ ...p, modulationIndex: v }))}
              />
            )}

            {params.modulation === 'FM' && (
              <ControlSlider
                label="Peak Freq Deviation (Δf)"
                value={params.fmDeviationHz}
                min={1000}
                max={16000}
                step={500}
                unit="Hz"
                decimals={0}
                helperText={`β ≈ ${(params.fmDeviationHz / params.basebandBandwidthHz).toFixed(2)}`}
                onChange={(v) => setParams((p) => ({ ...p, fmDeviationHz: v }))}
              />
            )}
          </div>

          <div className="space-y-4 border-t border-slate-100 pt-4">
            <span className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              AWGN Communication Channel
            </span>
            <ControlSlider
              label="Channel Gain (g)"
              value={params.channelGain}
              min={0.1}
              max={1.5}
              step={0.05}
              unit="—"
              decimals={2}
              helperText={`${(20 * Math.log10(params.channelGain)).toFixed(1)} dB`}
              onChange={(v) => setParams((p) => ({ ...p, channelGain: v }))}
            />
            <ControlSlider
              label="Channel SNR"
              value={params.channelSnrDb}
              min={-5}
              max={45}
              step={1}
              unit="dB"
              decimals={0}
              onChange={(v) => setParams((p) => ({ ...p, channelSnrDb: v }))}
            />

            {isCoherentMod && (
              <ControlSlider
                label="Receiver LO Phase Error (Δφ)"
                value={params.loPhaseErrorDeg}
                min={-90}
                max={90}
                step={5}
                unit="deg"
                decimals={0}
                onChange={(v) => setParams((p) => ({ ...p, loPhaseErrorDeg: v }))}
              />
            )}

            <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={params.agcEnabled}
                onChange={(e) => setParams((p) => ({ ...p, agcEnabled: e.target.checked }))}
                className="rounded border-slate-300 text-blue-600"
              />
              <span>Receiver AGC (normalize channel gain g·Ac)</span>
            </label>
          </div>
        </aside>

        {/* Right Visualizations & Quantitative Comparison */}
        <div className="space-y-5 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-4 py-2.5">
            <div className="flex items-center gap-1 rounded-md bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setActivePlotTab('baseband')}
                className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
                  activePlotTab === 'baseband'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Audio Waveforms
              </button>
              <button
                type="button"
                onClick={() => setActivePlotTab('rf')}
                className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
                  activePlotTab === 'rf'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                RF Modulated &amp; Noisy Rx
              </button>
              <button
                type="button"
                onClick={() => setActivePlotTab('spectrum')}
                className={`rounded px-3 py-1 text-xs font-medium whitespace-nowrap ${
                  activePlotTab === 'spectrum'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Frequency Spectra
              </button>
            </div>

            {activePlotTab === 'spectrum' && (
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
            )}
          </div>

          {activePlotTab === 'baseband' && (
            <div className="space-y-4">
              <PlotlyChart data={audioWaveTraces} layout={audioWaveLayout} height={330} />
              <PlotlyChart data={audioSpectrumTraces} layout={audioSpectrumLayout} height={300} />
            </div>
          )}

          {activePlotTab === 'rf' && (
            <div className="space-y-4">
              <PlotlyChart data={rfWaveTraces} layout={rfWaveLayout} height={330} />
              <PlotlyChart data={audioWaveTraces} layout={audioWaveLayout} height={300} />
            </div>
          )}

          {activePlotTab === 'spectrum' && (
            <div className="space-y-4">
              <PlotlyChart data={audioSpectrumTraces} layout={audioSpectrumLayout} height={320} />
              <PlotlyChart data={rfSpectrumTraces} layout={rfSpectrumLayout} height={320} />
            </div>
          )}

          {/* Quantitative Measurements */}
          <div className="rounded-lg border border-slate-200 bg-white p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
              <h2 className="text-sm font-semibold text-slate-900">
                Channel &amp; Reconstruction Measurements
              </h2>
              <span className="font-mono text-xs text-emerald-700 tabular-nums">
                ● Alias-Free RF Grid: f_RF = {(metrics.rfSampleRate / 1000).toFixed(0)} kHz ({metrics.oversampleFactor}× oversampled)
              </span>
            </div>

            <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Measured Channel SNR
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {metrics.measuredChannelSnrDb.toFixed(2)}{' '}
                  <span className="text-xs font-normal text-slate-500">dB</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Noise: {metrics.noisePowerW.toExponential(2)} W
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Recovered Audio SNR
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {metrics.recoveredOutputSnrDb.toFixed(2)}{' '}
                  <span className="text-xs font-normal text-slate-500">dB</span>
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Post-detection baseband
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Mean Squared Error
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-slate-900 tabular-nums">
                  {metrics.mse.toExponential(2)}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  Original vs. recovered
                </div>
              </div>

              <div className="rounded-md bg-slate-50 p-3">
                <div className="text-[11px] uppercase tracking-wider text-slate-500">
                  Waveform Correlation
                </div>
                <div className="mt-1 font-mono text-lg font-semibold text-emerald-700 tabular-nums">
                  {metrics.correlation.toFixed(4)}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-slate-500 tabular-nums">
                  RF BW: {(metrics.theoreticalBandwidthHz / 1000).toFixed(1)} kHz
                </div>
              </div>
            </div>

            <div className="rounded-md border border-slate-200 bg-slate-50 p-3.5 text-xs leading-relaxed text-slate-700">
              <span className="font-semibold text-slate-900">Sampling &amp; Anti-Aliasing Method: </span>
              Uploaded audio ({audioInfo.sampleRate} Hz) is downmixed to mono, filtered with a
              4th-order zero-phase Butterworth anti-aliasing low-pass filter at W ={' '}
              {params.basebandBandwidthHz} Hz, and resampled to a baseband rate of{' '}
              {metrics.basebandSampleRate} Hz. Before modulation, the baseband message is upsampled
              by {metrics.oversampleFactor}× to f<sub>RF</sub> ={' '}
              {(metrics.rfSampleRate / 1000).toFixed(0)} kHz so the carrier ({params.carrierFrequencyHz}{' '}
              Hz), FM Carson bandwidth, and 2f<sub>c</sub> product terms remain strictly below the
              Nyquist limit ({(metrics.rfSampleRate / 2000).toFixed(0)} kHz).
            </div>
          </div>
        </div>
      </div>

      {/* Educational Panel */}
      <LabEducationalPanel
        title="Audio Modulation, Bandlimited Resampling & AWGN Recovery"
        summary="Real audio recordings contain frequencies up to ~20 kHz, requiring a carrier frequency fc > W and an internal simulation sampling rate f_RF > 2(fc + BW/2) to avoid carrier aliasing. Passing the modulated RF signal s(t) through an AWGN channel r(t) = g·s(t) + n(t) lets you listen to and measure how AM, DSB-SC, SSB, and FM trade bandwidth for noise immunity."
        equations={[
          {
            label: 'Conventional AM & DSB-SC',
            formula: 's_AM(t) = Ac[1 + ka·m(t)]cos(2πfc t)   |   s_DSB(t) = Ac·m(t)cos(2πfc t)',
            description: 'ka scales normalized audio so max|ka·m(t)| = μ.',
          },
          {
            label: 'SSB via Hilbert Transform',
            formula: 's_USB/LSB(t) = Ac[m(t)cos(2πfc t) ∓ m_hat(t)sin(2πfc t)]',
            description: 'm_hat(t) = H{m(t)} suppresses the unwanted sideband, halving RF bandwidth to W.',
          },
          {
            label: 'FM & AWGN Channel Model',
            formula: 's_FM(t) = Ac cos(2πfc t + 2πkf ∫m(τ)dτ)   |   r(t) = g·s(t) + n(t),  SNR = 10log10(P_s/P_n)',
            description: 'Quadrature I/Q FM discriminator exhibits real wideband noise gain and low-SNR threshold clicks.',
          },
        ]}
        parameterNotes={[
          { name: 'Audio Bandwidth (W)', unit: 'Hz', role: 'Anti-aliasing baseband cutoff applied before modulation and after detection.' },
          { name: 'Carrier Frequency (fc)', unit: 'Hz', role: 'RF carrier center frequency; f_RF scales automatically to prevent aliasing.' },
          { name: 'FM Deviation (Δf)', unit: 'Hz', role: 'Peak frequency excursion; larger Δf widens Carson bandwidth and boosts FM SNR.' },
          { name: 'Channel SNR', unit: 'dB', role: 'Controls Gaussian noise variance σ² = g²P_tx / 10^(SNR/10).' },
        ]}
        experiments={[
          {
            title: '1. FM Noise Immunity vs. AM',
            goal: 'Compare Conventional AM vs. Wideband FM (Δf = 12 kHz) at low Channel SNR = 6 dB.',
            expectedObservation:
              'Listen to both recovered clips: AM exhibits audible background hiss, while wideband FM suppresses in-band noise and achieves higher output SNR.',
            onApply: () => {
              setParams({
                ...DEFAULT_AUDIO_PARAMS,
                modulation: 'FM',
                fmDeviationHz: 12000,
                carrierFrequencyHz: 32000,
                channelSnrDb: 6,
              });
            },
          },
          {
            title: '2. SSB Bandwidth Efficiency',
            goal: 'Switch to SSB-USB and inspect the RF Frequency Spectrum.',
            expectedObservation:
              'Only the upper sideband [fc, fc + W] is transmitted (half the bandwidth of AM/DSB-SC) with the carrier completely suppressed.',
            onApply: () => {
              setParams({
                ...DEFAULT_AUDIO_PARAMS,
                modulation: 'SSB-USB',
                carrierFrequencyHz: 24000,
                channelSnrDb: 20,
              });
              setActivePlotTab('spectrum');
            },
          },
          {
            title: '3. AM Over-modulation Audio Distortion',
            goal: 'Set AM modulation index μ = 1.45 with Envelope Detector, then switch to Coherent Detector.',
            expectedObservation:
              'Envelope detection clips and buzzes on negative peaks (MSE rises, correlation drops), whereas Coherent detection cleanly restores the audio.',
            onApply: () => {
              setParams({
                ...DEFAULT_AUDIO_PARAMS,
                modulation: 'AM',
                amDemodulator: 'envelope',
                modulationIndex: 1.45,
                channelSnrDb: 30,
              });
              setActivePlotTab('baseband');
            },
          },
        ]}
        helpSteps={[
          'Upload any browser-supported audio file (WAV, MP3, OGG, M4A) or use the built-in harmonic test clip.',
          'Listen to Original Decoded Audio, then select AM, DSB-SC, SSB-USB/LSB, or FM and adjust Channel SNR and Attenuation.',
          'Play the Recovered Receiver Output and compare its waveform, spectrum, MSE, and correlation against the original.',
        ]}
      />
    </div>
  );
}
