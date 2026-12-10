export function TheoryAndHelpView() {
  return (
    <div className="space-y-6">
      <div className="rounded-lg border border-slate-200 bg-white px-6 py-5">
        <h1 className="text-xl font-bold text-slate-900">
          Theory Reference &amp; Verification Guide
        </h1>
        <p className="mt-1 text-xs leading-relaxed text-slate-600">
          Engineering equations, transform conventions, channel models, and verification procedures
          across all six CommLab Studio laboratories (Signals &amp; Transforms, AM, DSB-SC, SSB-SC,
          Audio Transmission, and Video Frame Transmission).
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Concept 1 & 2: Inputs & Signals */}
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-700">
            1. Continuous-Time Signals &amp; Real Media Inputs
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            11 Mathematical Waveforms, Stereo Audio &amp; HTML5 Video Extraction
          </h2>
          <p className="text-xs leading-relaxed text-slate-600">
            Every laboratory lets you switch seamlessly between Continuous-Time waveforms (Cosine,
            Sine, Square, Triangle, Sawtooth, Rectangular Pulse, Exponential, Unit Step, Impulse,
            Ramp, and Multi-Tone Composite), uploaded stereo/mono audio via Web Audio API, and
            MP4/WebM video frames extracted via HTML5 Video and 2D Canvas.
          </p>

          <div className="space-y-2.5 text-xs">
            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">Waveform Equations</div>
              <div className="mt-1 font-mono text-slate-900 space-y-1">
                <div>Sinusoid: x(t) = A cos(2πft + φ) + C</div>
                <div>Exponential: x(t) = A e^(a(t − t₀)) u(t − t₀) + C</div>
                <div>Rect / Impulse: A rect((t − t₀)/τ) and Gaussian δ_ε(t − t₀)</div>
                <div>Square / Triangle / Sawtooth / Ramp / Unit Step u(t − t₀)</div>
              </div>
            </div>

            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">Media Conversion Pipeline</div>
              <div className="mt-1 font-mono text-slate-900 space-y-1">
                <div>Audio: Mono = 0.5·(L + R) or independent Left / Right interval [t0, t0 + ΔT]</div>
                <div>Video Luma: Y = 0.299R + 0.587G + 0.114B (Horizontal, Vertical, or ROI)</div>
              </div>
            </div>
          </div>
        </section>

        {/* Concept 3: TX, Channel & RX */}
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-700">
            2. Transmitter, AWGN Channel &amp; Receiver Recovery
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            AM, DSB-SC, SSB-SC, FM &amp; Coherent Synchronization
          </h2>
          <p className="text-xs leading-relaxed text-slate-600">
            Every lab passes modulated signals through an attenuated Additive White Gaussian Noise
            channel r(t) = g·s(t) + n(t) calibrated to target Channel SNR before receiver
            demodulation, Automatic Gain Control (AGC), and zero-phase Butterworth low-pass
            filtering.
          </p>

          <div className="space-y-2.5 text-xs">
            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">Modulation &amp; Bandwidth Rules</div>
              <div className="mt-1 font-mono text-slate-900 space-y-1">
                <div>AM: s(t) = Ac[1 + μ·m_n(t)]cos(2πfc t), B = 2W, η ≤ 33.3%</div>
                <div>DSB-SC: s(t) = Ac·m(t)cos(2πfc t), B = 2W, η = 100%</div>
                <div>SSB-SC: s(t) = Ac[m(t)cos(ωc t) ∓ m̂(t)sin(ωc t)], B = W</div>
                <div>FM: B_Carson = 2(Δf + W) with quadrature I/Q discriminator</div>
              </div>
            </div>

            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">Channel Impairment &amp; Recovery</div>
              <p className="mt-1 text-slate-600 leading-relaxed">
                Coherent product detectors scale recovered amplitude by cos(Δφ), causing complete
                quadrature cancellation at Δφ = 90° and envelope fold-over distortion in diode-RC AM
                when μ &gt; 1. Frequency errors Δf introduce cosine beating cos(2πΔft), recoverable
                with Squaring Loop or Costas PLL synchronization.
              </p>
            </div>
          </div>
        </section>

        {/* Concept 4: Transforms */}
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-700">
            3. Fourier &amp; Hilbert Transforms
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            CTFT X(f), Analytic Signal z(t) &amp; Instantaneous Frequency
          </h2>
          <div className="space-y-2.5 text-xs">
            <div className="rounded border border-slate-200 bg-slate-50 p-3">
              <div className="font-semibold text-slate-800">Spectral &amp; Quadrature Transforms</div>
              <div className="mt-1 font-mono text-slate-900 space-y-1">
                <div>CTFT: X(f) = ∫ x(t) e^(−j2πft) dt → |X(f)|, ∠X(f), Re, Im</div>
                <div>Hilbert: H&#123;cos(ωt)&#125; = sin(ωt) (−90° quadrature shift)</div>
                <div>Analytic: z(t) = x(t) + jH&#123;x(t)&#125; → |z(t)|, θ(t), f_i(t)</div>
              </div>
            </div>
            <p className="text-slate-600 leading-relaxed">
              Every laboratory features an interactive Transforms (FT &amp; Hilbert) view comparing
              message and modulated/recovered waveforms across magnitude, phase, real/imaginary
              components, analytic envelope |z(t)|, and unwrapped instantaneous frequency f_i(t).
            </p>
          </div>
        </section>

        {/* Concept 4b: Metrics */}
        <section className="space-y-4 rounded-lg border border-slate-200 bg-white p-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-700">
            4. Quantitative Performance Measurements
          </div>
          <h2 className="text-base font-semibold text-slate-900">
            SNR, MSE, RMSE, Correlation, Power Efficiency &amp; Video PSNR
          </h2>
          <div className="space-y-2.5 text-xs">
            <div className="rounded border border-slate-200 bg-slate-50 p-3 font-mono text-slate-900 space-y-1">
              <div>Channel / Output SNR = 10 log10(P_signal / P_noise_or_error) dB</div>
              <div>MSE = (1/N) Σ (m̂[n] − m[n])²   |   RMSE = √MSE</div>
              <div>Correlation ρ = cov(m, m̂) / (σ_m · σ_m̂)</div>
              <div>Video PSNR = 10 log10(255² / MSE_pixel) dB</div>
            </div>
            <p className="text-slate-600 leading-relaxed">
              Each lab computes metrics strictly from simulated TX/Channel/RX samples alongside an
              in-browser automated Test Suite verifying mathematical identities, media extraction,
              channel noise calibration, and transform accuracy.
            </p>
          </div>
        </section>
      </div>

      {/* How to Verify */}
      <section className="rounded-lg border border-slate-200 bg-white p-6 space-y-3">
        <h2 className="text-base font-semibold text-slate-900">
          How to Verify Simulator Accuracy Across All 6 Labs
        </h2>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3 text-xs text-slate-700 leading-relaxed">
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
            <div className="font-semibold text-slate-900">1. Signals &amp; Transforms (CT + Link)</div>
            <p className="mt-1">
              Generate any of the 11 CT waveforms, open the Channel Stage view to modulate through
              AM / DSB-SC / SSB-USB with AWGN, or execute all 18 tests in the automated Test Suite.
            </p>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
            <div className="font-semibold text-slate-900">2. AM, DSB-SC &amp; SSB-SC Labs</div>
            <p className="mt-1">
              Toggle between Classic Tones and 11 CT Waveforms, upload Stereo Audio or MP4/WebM
              Video, inspect CTFT &amp; Hilbert Transforms, and run each lab’s verification suite.
            </p>
          </div>
          <div className="rounded-md border border-slate-200 bg-slate-50 p-4">
            <div className="font-semibold text-slate-900">3. Audio &amp; Video Transmission Labs</div>
            <p className="mt-1">
              Cross-feed CT waveforms, stereo L/R audio, and scanline video frames across AM,
              DSB-SC, SSB, and FM links, listen/watch synced playback, and run all 10 lab tests.
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
