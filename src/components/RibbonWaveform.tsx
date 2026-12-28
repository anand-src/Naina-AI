interface RibbonWaveformProps {
  mode: 'idle' | 'listening' | 'speaking';
  /** Normalized real audio power in [0, 1] from micLevel (listening) or playbackLevel (speaking). */
  power: number;
}

const BAR_WEIGHTS = [
  0.08, 0.12, 0.1, 0.18, 0.25, 0.16, 0.34, 0.22, 0.42, 0.3, 0.56, 0.4, 0.72,
  0.48, 0.86, 0.62, 1.0, 0.7, 0.88, 0.58, 0.74, 0.46, 0.6, 0.36, 0.48, 0.28,
  0.34, 0.2, 0.24, 0.14, 0.16, 0.1, 0.08,
];

/**
 * Flowing pink, lilac and cyan ribbon waveform matching the approved Twilight anime layout.
 * - At rest: completely still decorative ribbon curve (zero timers or simulated speech).
 * - Listening: driven directly by real microphone level.
 * - Speaking: driven directly by real assistant playback level.
 */
export function RibbonWaveform({ mode, power }: RibbonWaveformProps) {
  const active = mode !== 'idle';
  const amp = active ? Math.max(0.18, Math.min(1, power)) : 0;
  const ribbonScale = active ? 0.85 + amp * 0.95 : 1;

  // Build smooth symmetric ribbon wave paths scaled by real audio amplitude
  const cY = 36;
  const peakA = 16 * ribbonScale;
  const peakB = 11 * ribbonScale;
  const peakC = 7 * ribbonScale;

  const p1 = `M 0 ${cY} C 95 ${cY + 1}, 145 ${cY - peakA}, 220 ${cY - peakA * 0.82} S 300 ${cY + peakA * 0.85}, 380 ${cY + peakB * 0.55} S 475 ${cY - peakA * 0.75}, 560 ${cY} C 580 ${cY}, 592 ${cY}, 600 ${cY}`;
  const p2 = `M 0 ${cY} C 90 ${cY - 1}, 150 ${cY + peakB * 0.7}, 230 ${cY - peakB * 0.65} S 320 ${cY - peakA * 0.55}, 405 ${cY + peakA * 0.62} S 490 ${cY - peakC * 1.1}, 600 ${cY}`;
  const p3 = `M 0 ${cY} C 100 ${cY + 2}, 160 ${cY - peakC}, 250 ${cY + peakB * 0.9} S 345 ${cY - peakB * 0.7}, 430 ${cY + peakC * 0.8} S 515 ${cY - peakC * 0.4}, 600 ${cY}`;

  return (
    <div
      className="ribbon-waveform"
      data-testid="ribbon-waveform"
      data-mode={mode}
      data-active={active ? 'true' : 'false'}
      data-power={power.toFixed(3)}
      aria-hidden="true"
    >
      <svg viewBox="0 0 600 72" fill="none" preserveAspectRatio="xMidYMid meet">
        <defs>
          <linearGradient id="tnRibbonPinkCyan" x1="0" y1="0" x2="600" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#8b5cf6" stopOpacity="0" />
            <stop offset="16%" stopColor="#ec4899" stopOpacity="0.88" />
            <stop offset="44%" stopColor="#c084fc" stopOpacity="0.98" />
            <stop offset="70%" stopColor="#38bdf8" stopOpacity="0.96" />
            <stop offset="88%" stopColor="#6366f1" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#38bdf8" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="tnRibbonGlow" x1="0" y1="0" x2="600" y2="0" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#a855f7" stopOpacity="0" />
            <stop offset="28%" stopColor="#f472b6" stopOpacity="0.65" />
            <stop offset="52%" stopColor="#c4b5fd" stopOpacity="0.82" />
            <stop offset="76%" stopColor="#22d3ee" stopOpacity="0.72" />
            <stop offset="100%" stopColor="#6366f1" stopOpacity="0" />
          </linearGradient>
          <linearGradient id="tnRibbonFill" x1="300" y1="12" x2="300" y2="60" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#d8b4fe" stopOpacity="0.34" />
            <stop offset="50%" stopColor="#60a5fa" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#7c3aed" stopOpacity="0.28" />
          </linearGradient>
          <filter id="tnRibbonBlur" x="-10%" y="-40%" width="120%" height="180%">
            <feGaussianBlur stdDeviation="4" />
          </filter>
        </defs>

        {/* Soft glow ribbon behind */}
        <path d={p1} stroke="url(#tnRibbonGlow)" strokeWidth="6" filter="url(#tnRibbonBlur)" />
        <path d={p2} stroke="url(#tnRibbonGlow)" strokeWidth="4.5" filter="url(#tnRibbonBlur)" />

        {/* Subtle vertical spectrum ticks driven strictly by real level */}
        <g opacity={active ? 0.55 + amp * 0.4 : 0.42}>
          {BAR_WEIGHTS.map((w, i) => {
            const x = 196 + i * 6.5;
            const half = active ? (3 + w * 22 * (0.28 + amp * 0.92)) : 2.5 + w * 8.5;
            const color = i < 12 ? '#e879f9' : i < 21 ? '#c4b5fd' : '#67e8f9';
            return (
              <line
                key={i}
                x1={x}
                y1={cY - half}
                x2={x}
                y2={cY + half}
                stroke={color}
                strokeWidth="2"
                strokeLinecap="round"
                opacity="0.72"
              />
            );
          })}
        </g>

        {/* Primary crisp intersecting ribbon curves */}
        <path d={p1} stroke="url(#tnRibbonPinkCyan)" strokeWidth="2.8" strokeLinecap="round" />
        <path d={p2} stroke="url(#tnRibbonPinkCyan)" strokeWidth="2.2" strokeLinecap="round" opacity="0.92" />
        <path d={p3} stroke="#e0f2fe" strokeWidth="1.25" strokeLinecap="round" opacity="0.62" />
      </svg>
    </div>
  );
}
