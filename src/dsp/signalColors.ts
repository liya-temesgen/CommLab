/**
 * Canonical Signal Visualization Color Palette (Part 7)
 * Applied consistently across time-domain, frequency-domain, receiver-stage,
 * comparison charts, legends, and tooltips.
 */
export const SIGNAL_COLORS = {
  originalMessage: '#7c3aed', // Purple / Violet
  transmittedSignal: '#0284c7', // Electric Blue
  channelOutput: '#ea580c', // Coral-Amber
  noise: '#dc2626', // Red
  recoveredSignal: '#059669', // Emerald
  localOscillator: '#0d9488', // Teal
  ifSignal: '#0e7490', // Deep cyan
  // Supporting neutral / analytical tones
  secondaryAccent: '#4f46e5',
  filterResponse: '#475569',
} as const;

export const SIGNAL_FILLS = {
  originalMessage: 'rgba(124, 58, 237, 0.10)',
  transmittedSignal: 'rgba(2, 132, 199, 0.10)',
  channelOutput: 'rgba(234, 88, 12, 0.10)',
  noise: 'rgba(220, 38, 38, 0.08)',
  recoveredSignal: 'rgba(5, 150, 105, 0.10)',
  localOscillator: 'rgba(13, 148, 136, 0.10)',
  ifSignal: 'rgba(14, 116, 144, 0.12)',
} as const;
