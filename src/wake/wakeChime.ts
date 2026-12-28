/**
 * Short gentle local activation cue synthesized via Web Audio.
 * Played ONLY after local wake capture suspends so the cue cannot self-trigger.
 */
export async function playWakeCue(): Promise<void> {
  if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return;
  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioContext();
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(523.25, now); // C5
    osc.frequency.exponentialRampToValueAtTime(783.99, now + 0.09); // G5

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.16);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.18);

    await new Promise((resolve) => setTimeout(resolve, 210));
  } catch {
    // Ignore autoplay/device audio errors cleanly
  } finally {
    if (ctx && ctx.state !== 'closed') {
      try {
        await ctx.close();
      } catch {
        // Ignore
      }
    }
  }
}
