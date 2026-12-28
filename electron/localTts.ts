import { spawn, execFile, type ChildProcess } from 'node:child_process';

export interface LocalVoiceInfo {
  name: string;
  culture: string;
  hindi: boolean;
  indianEnglish?: boolean;
  engine?: 'winrt_onecore' | 'system_speech';
  id?: string | null;
}

export interface LocalTtsStatus {
  available: boolean;
  engine: string;
  voiceName: string | null;
  hindiSupported: boolean;
  hindiSetupRecommended?: boolean;
  setupGuidance?: string | null;
  setupSteps?: string[];
  heeraAvailable?: boolean;
  raviAvailable?: boolean;
  voices: LocalVoiceInfo[];
  reason?: string;
}

export interface LocalTtsSpeakOptions {
  renderAudio?: boolean;
  lang?: 'hi' | 'en' | 'hinglish' | string;
  requestId?: string | null;
  voiceName?: string | null;
  rate?: number;
  volume?: number;
}

export interface LocalTtsSpeakResult {
  audioWavBase64?: string;
  ok: boolean;
  spoken: boolean;
  available: boolean;
  cancelled?: boolean;
  voiceName: string | null;
  reason?: string;
  requestId?: string | null;
}

/**
 * Prepares natural spoken phrasing for Windows local speech engines:
 * - Cleans URLs/brackets
 * - Formats academic year ranges cleanly ("2026-2029" -> "2026 se 2029")
 * - Expands common acronyms ("BCA" -> "B C A", "MCA" -> "M C A") and % signs
 * - Preserves Devanagari when a Hindi voice is used; softens Hinglish markers
 */
function romanizeHindiForWindows(text: string): string {
  const consonants = 'क ख ग घ ङ च छ ज झ ञ ट ठ ड ढ ण त थ द ध न प फ ब भ म य र ल व श ष स ह'.split(' ');
  const sounds = 'k kh g gh ng ch chh j jh ny t th d dh n t th d dh n p ph b bh m y r l v sh sh s h'.split(' ');
  const vowels: Record<string, string> = {
    अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au',
    'ा': 'aa', 'ि': 'i', 'ी': 'ee', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o',
    'ं': 'n', 'ँ': 'n', 'ः': 'h', '़': '', '्': '', '।': '.',
  };
  return text.normalize('NFD').replace(/[\u0900-\u097F]/gu, (character, index, original: string) => {
    const consonant = consonants.indexOf(character);
    if (consonant >= 0) {
      const next = original.slice(index + 1).replace(/^़/, '')[0] ?? '';
      const implicitVowel = /[\u0900-\u097F]/u.test(next) &&
        (!Object.hasOwn(vowels, next) || /[ंँः]/u.test(next));
      return sounds[consonant] + (implicitVowel ? 'a' : '');
    }
    if (/^[०-९]$/u.test(character)) return String(character.charCodeAt(0) - 0x0966);
    return vowels[character] ?? ' ';
  });
}

export function prepareLocalSpeechText(
  rawText: string,
  options: { lang?: string; hasHindiVoice?: boolean } = {}
): string {
  let text = String(rawText ?? '')
    .replace(/\r?\n+/g, ' ')
    .replace(/[[\]{}*_`~]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return '';

  // Year ranges such as 2026-2029 -> natural spoken form
  text = text.replace(/\b(20\d{2})\s*[-–—]\s*(20\d{2})\b/g, '$1 se $2');
  text = text.replace(/(\d+)\s*%/g, '$1 percent');

  // Spell short acronyms cleanly for Windows TTS clarity
  text = text
    .replace(/\bBCA\b/g, 'B C A')
    .replace(/\bMCA\b/g, 'M C A')
    .replace(/\bB\.?Tech\b/gi, 'B Tech')
    .replace(/\bB\.?Sc\b/gi, 'B Sc')
    .replace(/\bM\.?Sc\b/gi, 'M Sc')
    .replace(/\bMBA\b/g, 'M B A')
    .replace(/\bTTS\b/g, 'T T S')
    .replace(/\bUI\b/g, 'U I');

  if (!options.hasHindiVoice) {
    if (/[\u0900-\u097F]/u.test(text)) text = romanizeHindiForWindows(text);
    // Gentle phonetic smoothing for Romanized Hinglish when spoken by en-IN / en-US voices
    text = text
      .replace(/\bmein\b/gi, 'may')
      .replace(/\bhain\b/gi, 'hai')
      .replace(/\bnahi\b/gi, 'nahee')
      .replace(/\bkhatam\b/gi, 'khatm');
  }

  return text.replace(/\s+/g, ' ').trim().slice(0, 240);
}

function encodePsUtf16(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}

const HINDI_SETUP_GUIDANCE =
  'Hindi voice is not installed on Windows yet. Open Windows Settings → Time & language → Speech → Add voices → Hindi (India) for native Devanagari speech; Indian English (en-IN) / Hinglish works locally right now.';

const HINDI_SETUP_STEPS = [
  'Open Windows Settings → Time & language → Speech.',
  'Under Manage voices, click Add voices.',
  'Search for Hindi (India) and install the speech voice pack.',
  'Restart Naina or click Refresh voices to verify Hindi speech.',
];

/**
 * Strictly on-device local speech engine using Windows WinRT OneCore + SAPI / System.Speech.
 * Zero network requests, zero cloud fallback, instant cancellation on barge-in/mute/End.
 */
export class LocalSpeechService {
  private cachedStatus: LocalTtsStatus | null = null;
  private activeChild: ChildProcess | null = null;
  private activeRequestId: string | null = null;
  private modeOverride: string | null;
  private spawnFn: typeof spawn;
  private execFileFn: typeof execFile;

  constructor(options: {
    modeOverride?: string | null;
    spawnImpl?: typeof spawn;
    execFileImpl?: typeof execFile;
  } = {}) {
    this.modeOverride = options.modeOverride ?? process.env.NAINA_LOCAL_TTS_MODE ?? null;
    this.spawnFn = options.spawnImpl ?? spawn;
    this.execFileFn = options.execFileImpl ?? execFile;
  }

  async getStatus(forceRefresh = false): Promise<LocalTtsStatus> {
    if (this.modeOverride === 'unavailable') {
      this.cachedStatus = {
        available: false,
        engine: 'windows_sapi',
        voiceName: null,
        hindiSupported: false,
        hindiSetupRecommended: true,
        setupGuidance: HINDI_SETUP_GUIDANCE,
        voices: [],
        reason: 'Local on-device voice engine unavailable.',
      };
      return this.cachedStatus;
    }
    if (this.modeOverride === 'mock') {
      this.cachedStatus = {
        available: true,
        engine: 'windows_sapi_mock',
        voiceName: 'Microsoft Heera (en-IN)',
        hindiSupported: true,
        hindiSetupRecommended: false,
        setupGuidance: null,
        voices: [
          { name: 'Microsoft Kalpana Mobile', culture: 'hi-IN', hindi: true, engine: 'winrt_onecore' },
          { name: 'Microsoft Heera', culture: 'en-IN', hindi: false, indianEnglish: true, engine: 'winrt_onecore' },
          { name: 'Microsoft David Desktop', culture: 'en-US', hindi: false, engine: 'system_speech' },
        ],
      };
      return this.cachedStatus;
    }

    if (this.cachedStatus && !forceRefresh) {
      return this.cachedStatus;
    }
    if (process.platform !== 'win32') {
      this.cachedStatus = {
        available: false,
        engine: 'windows_sapi',
        voiceName: null,
        hindiSupported: false,
        hindiSetupRecommended: false,
        setupGuidance: null,
        voices: [],
        reason: 'On-device Windows SAPI / OneCore voice is only supported on Windows.',
      };
      return this.cachedStatus;
    }

    const probePs = [
      'Add-Type -AssemblyName System.Speech;',
      '$list = @();',
      'try {',
      '  Add-Type -AssemblyName System.Runtime.WindowsRuntime;',
      '  [void][Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime];',
      '  foreach ($v in [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices) {',
      "    $list += @{ name = $v.DisplayName; culture = $v.Language; engine = 'winrt_onecore'; id = $v.Id };",
      '  }',
      '} catch {}',
      'try {',
      '  $s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
      '  foreach ($v in ($s.GetInstalledVoices() | Where-Object { $_.Enabled })) {',
      "    $list += @{ name = $v.VoiceInfo.Name; culture = $v.VoiceInfo.Culture.Name; engine = 'system_speech'; id = $null };",
      '  }',
      '  $s.Dispose();',
      '} catch {}',
      '$list | ConvertTo-Json -Compress',
    ].join('\n');

    this.cachedStatus = await new Promise<LocalTtsStatus>((resolve) => {
      this.execFileFn(
        'powershell.exe',
        ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePsUtf16(probePs)],
        { timeout: 5000, windowsHide: true },
        (err, stdout) => {
          if (err || !stdout) {
            resolve({
              available: false,
              engine: 'windows_sapi',
              voiceName: null,
              hindiSupported: false,
              hindiSetupRecommended: true,
              setupGuidance: HINDI_SETUP_GUIDANCE,
              voices: [],
              reason: 'No verified on-device speech voice detected.',
            });
            return;
          }
          try {
            const parsed = JSON.parse(stdout.trim());
            const arr = Array.isArray(parsed) ? parsed : [parsed];
            const voices: LocalVoiceInfo[] = arr
              .filter((v) => v && typeof v.name === 'string')
              .map((v) => {
                const culture = String(v.culture || '');
                const name = String(v.name || '');
                const engine = v.engine === 'winrt_onecore' ? 'winrt_onecore' : 'system_speech';
                return {
                  name,
                  culture,
                  hindi: /^hi\b/i.test(culture) || /kalpana|hemant|swara|madhur|hindi/i.test(name),
                  indianEnglish: /^en-in\b/i.test(culture) || /heera|ravi|neerja|prabhat/i.test(name),
                  engine,
                  id: typeof v.id === 'string' ? v.id : null,
                };
              });
            if (voices.length === 0) {
              resolve({
                available: false,
                engine: 'windows_sapi',
                voiceName: null,
                hindiSupported: false,
                hindiSetupRecommended: true,
                setupGuidance: HINDI_SETUP_GUIDANCE,
                voices: [],
                reason: 'No enabled local voices found on this Windows device.',
              });
              return;
            }
            const hindiVoice = voices.find((v) => v.hindi);
            const indianVoice = voices.find((v) => v.indianEnglish);
            const primary = hindiVoice || indianVoice || voices[0];
            const heeraAvailable = voices.some((v) => /heera/i.test(v.name));
            const raviAvailable = voices.some((v) => /ravi/i.test(v.name));
            resolve({
              available: true,
              engine: primary.engine === 'winrt_onecore' ? 'windows_onecore' : 'windows_sapi',
              voiceName: primary.name,
              hindiSupported: Boolean(hindiVoice),
              hindiSetupRecommended: !hindiVoice,
              setupGuidance: hindiVoice ? null : HINDI_SETUP_GUIDANCE,
              setupSteps: hindiVoice ? [] : HINDI_SETUP_STEPS,
              heeraAvailable,
              raviAvailable,
              voices,
            });
          } catch {
            resolve({
              available: false,
              engine: 'windows_sapi',
              voiceName: null,
              hindiSupported: false,
              hindiSetupRecommended: true,
              setupGuidance: HINDI_SETUP_GUIDANCE,
              voices: [],
              reason: 'Could not read local Windows voice inventory.',
            });
          }
        }
      );
    });
    return this.cachedStatus;
  }

  stop(reason = 'stopped'): boolean {
    const hadActive = Boolean(this.activeChild);
    this.activeRequestId = null;
    if (this.activeChild) {
      try {
        this.activeChild.kill();
      } catch {
        // ignore kill error
      }
      this.activeChild = null;
    }
    return hadActive || reason === 'barge_in';
  }

  async preview(
    options: { voiceName?: string | null; rate?: number; volume?: number; text?: string } = {}
  ): Promise<LocalTtsSpeakResult> {
    const status = await this.getStatus();
    const matched = options.voiceName
      ? status.voices.find((v) => v.name === options.voiceName)
      : null;
    const isHindi = Boolean(matched?.hindi || (!options.voiceName && status.hindiSupported));
    const sample =
      options.text?.trim() ||
      (isHindi
        ? 'नमस्ते, मैं नैना हूँ। लोकल वॉइस प्रीव्यू तैयार है।'
        : 'Namaste, main Naina hoon. Local Windows voice preview ready hai.');
    return this.speak(sample, {
      lang: isHindi ? 'hi' : 'hinglish',
      requestId: `preview-${Date.now()}`,
      voiceName: options.voiceName ?? null,
      rate: options.rate,
      volume: options.volume,
    });
  }

  async speak(
    rawText: string,
    options: LocalTtsSpeakOptions = {}
  ): Promise<LocalTtsSpeakResult> {
    const status = await this.getStatus();
    const requestedVoice = options.voiceName
      ? status.voices.find((v) => v.name === options.voiceName) || null
      : null;
    const prefersHindi =
      Boolean(requestedVoice?.hindi) ||
      options.lang === 'hi' ||
      /[\u0900-\u097F]/.test(String(rawText || ''));
    const chosenVoice =
      requestedVoice ||
      (prefersHindi ? status.voices.find((v) => v.hindi) : null) ||
      status.voices.find((v) => v.indianEnglish) ||
      status.voices.find((v) => v.hindi) ||
      status.voices[0];

    const preparedText = prepareLocalSpeechText(rawText, {
      lang: options.lang,
      hasHindiVoice: Boolean(chosenVoice?.hindi ?? status.hindiSupported),
    });
    if (!preparedText) {
      return {
        ok: false,
        spoken: false,
        available: true,
        voiceName: null,
        reason: 'empty_text',
        requestId: options.requestId ?? null,
      };
    }

    if (!status.available) {
      return {
        ok: false,
        spoken: false,
        available: false,
        voiceName: null,
        reason: status.reason || 'Local voice unavailable.',
        requestId: options.requestId ?? null,
      };
    }

    // Cancel any in-flight speech before starting new utterance so responses never overlap
    this.stop('superseded');

    const rate = Number.isFinite(Number(options.rate))
      ? Math.min(1.6, Math.max(0.6, Number(options.rate)))
      : 1.0;
    const volume = Number.isFinite(Number(options.volume))
      ? Math.min(100, Math.max(0, Math.round(Number(options.volume))))
      : 85;
    const winRtRate = rate.toFixed(2);
    const winRtVolume = (volume / 100).toFixed(2);
    const sapiRate = Math.max(-4, Math.min(4, Math.round((rate - 1.0) * 8)));

    const requestId = options.requestId || `tts-${Date.now()}`;
    this.activeRequestId = requestId;

    if (this.modeOverride === 'mock') {
      return {
        ok: true,
        spoken: true,
        available: true,
        voiceName: chosenVoice?.name || status.voiceName,
        requestId,
      };
    }

    const b64Text = Buffer.from(preparedText, 'utf8').toString('base64');
    const b64Voice = Buffer.from(chosenVoice?.name || '', 'utf8').toString('base64');
    const useWinRt = chosenVoice?.engine === 'winrt_onecore';
    const writeWav = '[Console]::Write([Convert]::ToBase64String($ms.ToArray()));';

    const speakPs = useWinRt
      ? [
          'Add-Type -AssemblyName System.Runtime.WindowsRuntime;',
          '[void][Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime];',
          "$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1' })[0];",
          'function AwaitWinRT($t, $rt) { $nt = $asTaskGeneric.MakeGenericMethod($rt).Invoke($null, @($t)); $nt.Wait(-1) | Out-Null; $nt.Result }',
          '$ws = New-Object Windows.Media.SpeechSynthesis.SpeechSynthesizer;',
          `try { $ws.Options.SpeakingRate = ${winRtRate}; $ws.Options.AudioVolume = ${winRtVolume} } catch {}`,
          `$voiceName = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Voice}'));`,
          'if ($voiceName) { $v = [Windows.Media.SpeechSynthesis.SpeechSynthesizer]::AllVoices | Where-Object { $_.DisplayName -eq $voiceName } | Select-Object -First 1; if ($v) { $ws.Voice = $v } }',
          `$msg = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Text}'));`,
          '$stream = AwaitWinRT ($ws.SynthesizeTextToStreamAsync($msg)) ([Windows.Media.SpeechSynthesis.SpeechSynthesisStream]);',
          '$netStream = [System.IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream);',
          '$ms = New-Object System.IO.MemoryStream;',
          '$netStream.CopyTo($ms);',
          '$ms.Position = 0;',
           options.renderAudio ? writeWav : '$player = New-Object System.Media.SoundPlayer($ms); $player.PlaySync(); $player.Dispose();',
           '$ms.Dispose(); $netStream.Dispose(); $stream.Dispose(); $ws.Dispose();',
        ].join('\n')
      : [
          'Add-Type -AssemblyName System.Speech;',
          '$s = New-Object System.Speech.Synthesis.SpeechSynthesizer;',
          `$voiceName = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Voice}'));`,
          'if ($voiceName) { try { $s.SelectVoice($voiceName) } catch {} }',
          `$s.Rate = ${sapiRate};`,
          `$s.Volume = ${volume};`,
          `$msg = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64Text}'));`,
           options.renderAudio
             ? `$ms = New-Object IO.MemoryStream; $s.SetOutputToWaveStream($ms); $s.Speak($msg); $s.SetOutputToNull(); ${writeWav} $ms.Dispose();`
             : '$s.Speak($msg);',
          '$s.Dispose();',
        ].join('\n');

    return await new Promise<LocalTtsSpeakResult>((resolve) => {
      try {
        const child = this.spawnFn(
          'powershell.exe',
          ['-NoProfile', '-NonInteractive', '-EncodedCommand', encodePsUtf16(speakPs)],
           { windowsHide: true, stdio: options.renderAudio ? ['ignore', 'pipe', 'ignore'] : 'ignore' }
         );
        this.activeChild = child;
        let audioWavBase64 = '';
        child.stdout?.on('data', (chunk: Buffer) => {
          audioWavBase64 += chunk.toString('ascii');
          if (audioWavBase64.length > 2_000_000) child.kill();
        });
        let settled = false;
        const finish = (res: LocalTtsSpeakResult) => {
          if (settled) return;
          settled = true;
          if (this.activeChild === child) {
            this.activeChild = null;
          }
          if (this.activeRequestId === requestId) {
            this.activeRequestId = null;
          }
          resolve(res);
        };
        const timer = setTimeout(() => {
          try {
            child.kill();
          } catch {
            // ignore
          }
          finish({
            ok: false,
            spoken: false,
            available: true,
            cancelled: true,
            voiceName: chosenVoice?.name || status.voiceName,
            reason: 'tts_timeout',
            requestId,
          });
        }, 12_000);
        child.once('error', () => {
          clearTimeout(timer);
          finish({
            ok: false,
            spoken: false,
            available: false,
            voiceName: chosenVoice?.name || status.voiceName,
            reason: 'Local speech engine failed to start.',
            requestId,
          });
        });
        child.once('close', (code, signal) => {
          clearTimeout(timer);
          const wasCancelled = signal !== null || this.activeRequestId !== requestId;
          finish({
            ok: !wasCancelled && code === 0 && (!options.renderAudio || Boolean(audioWavBase64)),
            spoken: !options.renderAudio && !wasCancelled && code === 0,
            available: true,
            cancelled: wasCancelled,
            voiceName: chosenVoice?.name || status.voiceName,
            requestId,
            ...(options.renderAudio && !wasCancelled && code === 0 && audioWavBase64
              ? { audioWavBase64 } : {}),
          });
        });
      } catch {
        resolve({
          ok: false,
          spoken: false,
          available: false,
          voiceName: null,
          reason: 'Could not launch local speech synthesizer.',
          requestId,
        });
      }
    });
  }
}

export function isLocalTtsSafeToSpeak(params: {
  localTtsEnabled?: boolean;
  privateSession?: boolean;
  quietModeActive?: boolean;
  outputMuted?: boolean;
  speakable?: boolean;
  text?: string;
}): boolean {
  if (!params.localTtsEnabled) return false;
  if (params.privateSession || params.quietModeActive || params.outputMuted) return false;
  if (params.speakable === false) return false;
  const text = String(params.text || '').trim();
  if (!text || text.length > 240) return false;
  // Never read file paths, tokens, or secrets aloud
  if (/[A-Za-z]:\\|AIza[0-9A-Za-z_-]{8,}|-----BEGIN/i.test(text)) return false;
  return true;
}
