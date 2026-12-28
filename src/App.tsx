import { OnlineSetup } from './components/OnlineSetup';
import { NightHome } from './components/NightHome';
import { Rail } from './components/Twilight';
import { useEffect, useRef, useState } from 'react';
import { ActionConfirmation } from './components/ActionConfirmation';
import { ActionHistory } from './components/ActionHistory';
import { AgentStatus } from './components/AgentStatus';
import { Controls } from './components/Controls';
import { PCControlSettings } from './components/PCControlSettings';
import { ScreenPreview } from './components/ScreenPreview';
import { ScreenShareControls } from './components/ScreenShareControls';
import { Settings, LANGUAGES, VOICES, type SettingsSectionId } from './components/Settings';
import { TargetPicker } from './components/TargetPicker';
import { WindowCloseChoice } from './components/WindowCloseChoice';
import {
  MemoryProposalCard,
  MemoryUsedIndicator,
  ProactiveSuggestionCard,
  QuietModeBanner,
} from './components/MemoryWidgets';
import { classifyMemoryOrQuietUtterance, MEMORY_INTENTS } from '../server/memory/MemoryIntentClassifier.mjs';
import { SkillResultCard } from './components/SkillResultCard';
import { Companion } from './components/Companion';
import { FloatingCompanionHUD } from './components/FloatingCompanionHUD';
import { WindowTitleBar } from './components/WindowTitleBar';

import { ConversationsPanel } from './components/ConversationsPanel';
import { Icon } from './components/Icon';
import { Modal } from './components/Modal';
import { classifyFloatingVoiceIntent } from './floating/floatingIntent';
import { FileScopeService, type FilesScopeState } from './files/fileScopeService';
import { FilesScopeCard } from './components/FilesScopeCard';
import { BrowserScopeService, type BrowserScopeState } from './browser/browserScopeService';
import {
  loadRoutineTemplates,
  resetRoutineTemplates,
  saveRoutineTemplates,
} from './routines/routinePresets';
import { classifyRoutineVoiceIntent } from './routines/routineIntent';
import { TaskRunner } from './routines/TaskRunner';
import type { RoutineTemplate, TaskExecutionResult, TaskPlan, TaskStep } from './routines/routineTypes';
import { LiveSession } from './LiveSession';
import {
  BROWSER_FALLBACK_STATUS,
  desktopBridge,
  type DesktopStatus,
} from './desktop/desktopBridge';
import {
  DEFAULT_WAKE_SETTINGS,
  WakeWordManager,
  type WakeSettings,
  type WakeSnapshot,
} from './wake/WakeWordManager';
import type { DesktopSecretStatus } from '../electron/types';
import {
  loadCharacterSettings,
  saveCharacterSettings,
  type CharacterSettings,
} from './motion/animationController';
import {
  loadCharacterV2Settings,
  saveCharacterV2Settings,
} from './companion/characterSettings';
import type {
  CharacterFacialExpression,
  CharacterGesturePose,
  CharacterLifecycleState,
  CharacterV2Settings,
  EnvironmentPreference,
} from './companion/characterTypes';
import {
  EXPRESSION_PRESETS,
  type ExpressionState,
} from './motion/emotion';
import {
  analyzeUtteranceForExpression,
  reactionForToolOutcome,
} from './motion/expressionEngine';
import type { Gesture } from './motion/gestureController';
import type {
  AgentStatus as AgentStatusType,
  HotkeyStatus,
  NainaState,
  ScreenShareConfig,
  SessionConfig,
  SessionStatus,
} from './types';

const STATUS_LABELS: Record<SessionStatus, string> = {
  disconnected: 'Ready to talk',
  connecting: 'Connecting to Naina…',
  listening: 'Listening…',
  speaking: 'Naina is speaking',
  mic_testing: 'Testing microphone',
  error: 'Needs attention',
};

const DEFAULT_CONFIG: SessionConfig = {
  apiKey: '',
  aiMode: import.meta.env.VITE_NAINA_STANDALONE === '1' ? 'offline' : 'automatic',
  aiProvider: 'auto',
  language: 'auto',
  voice: 'Aoede',
  captionsEnabled: true,
};

const DEFAULT_SCREEN_CONFIG: ScreenShareConfig = {
  qualityPreset: 'standard',
  intervalMs: 1500,
  showPreview: true,
};

export interface AppProps {
  session?: LiveSession;
}

export function App({ session: injectedSession }: AppProps) {
  const sessionRef = useRef<LiveSession | null>(null);
  if (!sessionRef.current) {
    sessionRef.current = injectedSession ?? new LiveSession();
  }
  const session = sessionRef.current;

  const [state, setState] = useState<NainaState>(() => session.state.getState());
  const [config, setConfig] = useState<SessionConfig>(() => {
    try {
      const mode = localStorage.getItem('naina.ai.mode');
      const provider = localStorage.getItem('naina.ai.provider') as SessionConfig['aiProvider'] | null;
      return {
        ...DEFAULT_CONFIG,
        ...(mode === 'offline' || mode === 'cloud' || mode === 'automatic' ? { aiMode: mode } : {}),
        ...(provider && ['auto', 'gemini', 'openrouter', 'meta', 'omniroute', 'freellmapi', 'gateway'].includes(provider)
          ? { aiProvider: provider }
          : {}),
      };
    } catch { /* storage unavailable */ }
    return DEFAULT_CONFIG;
  });
  const [openRouterUi, setOpenRouterUi] = useState<{
    configured: boolean;
    freeOnly: boolean;
    selectedModel: string;
    status: string;
    models: Array<{ id: string; name: string; isFree: boolean; supportsTools?: boolean; supportsVision?: boolean }>;
    notice: string | null;
    keyDraft: string;
  }>({
    configured: false,
    freeOnly: true,
    selectedModel: 'openrouter/free',
    status: 'not_configured',
    models: [{ id: 'openrouter/free', name: 'OpenRouter Free Router (Auto)', isFree: true }],
    notice: null,
    keyDraft: '',
  });
  const [screenConfig, setScreenConfig] =
    useState<ScreenShareConfig>(DEFAULT_SCREEN_CONFIG);
  const [focused, setFocused] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId>('general');
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [activeConversationHasMore, setActiveConversationHasMore] = useState(false);
  const [alternativeReady, setAlternativeReady] = useState(false);
  const [setupSkipped, setSetupSkipped] = useState(false);
  const [setupRequested, setSetupRequested] = useState(false);
  const [serverHasEnvKey, setServerHasEnvKey] = useState<boolean | null>(null);
  const [desktopStatus, setDesktopStatus] = useState<DesktopStatus>(BROWSER_FALLBACK_STATUS);
  const [characterSettings, setCharacterSettings] = useState<CharacterSettings>(() =>
    loadCharacterSettings()
  );
  const [characterV2Settings, setCharacterV2Settings] = useState<CharacterV2Settings>(() => {
    const base = loadCharacterV2Settings();
    if (typeof window !== 'undefined') {
      const bgParam = new URLSearchParams(window.location.search).get('backgroundMode');
      if (bgParam === 'auto' || bgParam === 'morning' || bgParam === 'night') {
        return { ...base, backgroundMode: bgParam as EnvironmentPreference };
      }
    }
    return base;
  });
  const [previewCharacterState, setPreviewCharacterState] = useState<CharacterLifecycleState | null>(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('previewState');
    const valid = new Set<CharacterLifecycleState>([
      'IDLE', 'LISTENING', 'THINKING', 'SPEAKING', 'HAPPY',
      'CONCERNED', 'SURPRISED', 'GREETING', 'EXPLAINING',
      'QUIET', 'MUTED', 'DISCONNECTED', 'ERROR', 'HIDDEN',
    ]);
    if (raw && valid.has(raw.toUpperCase() as CharacterLifecycleState)) {
      return raw.toUpperCase() as CharacterLifecycleState;
    }
    return null;
  });
  const [previewExpression, setPreviewExpression] = useState<ExpressionState | null>(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('previewExpression');
    return raw && raw in EXPRESSION_PRESETS ? (raw as ExpressionState) : null;
  });
  const [v2ContextualReaction, setV2ContextualReaction] = useState<{
    id: number;
    expression: CharacterFacialExpression;
    gesture?: CharacterGesturePose;
    expiresAt: number;
  } | null>(null);
  const [v2GestureSignal, setV2GestureSignal] = useState<{
    id: number;
    name: CharacterGesturePose;
    replyText?: string;
  } | null>(null);
  const [emergencyStoppedFlag, setEmergencyStoppedFlag] = useState(false);
  const [wasInterrupted, setWasInterrupted] = useState(false);
  const [highlightMemoryReview, setHighlightMemoryReview] = useState(false);
  const [autoExpandFiles, setAutoExpandFiles] = useState(false);
  const [installedAppsFallback, setInstalledAppsFallback] = useState<import('./types').InstalledAppCatalogEntry[]>([]);
  const [installedAppsBusy, setInstalledAppsBusy] = useState(false);
  const refreshInstalledApps = async (forceRefresh = true) => {
    setInstalledAppsBusy(true);
    if (isLive) {
      session.refreshAppCatalog();
    }
    try {
      const resp = await fetch(`/api/apps/catalog${forceRefresh ? '?refresh=1' : ''}`);
      if (resp.ok) {
        const data = (await resp.json()) as { ok?: boolean; apps?: import('./types').InstalledAppCatalogEntry[] };
        if (Array.isArray(data.apps)) {
          setInstalledAppsFallback(data.apps);
          session.state.setInstalledApps(data.apps);
        }
      }
    } catch {
      // ignore non-desktop / unreachable
    } finally {
      setInstalledAppsBusy(false);
    }
  };
  useEffect(() => {
    if (settingsOpen && settingsSection === 'pc_control') {
      void refreshInstalledApps(false);
    }
  }, [settingsOpen, settingsSection, state.agentStatus]);
  const fileScopeServiceRef = useRef<FileScopeService | null>(null);
  if (!fileScopeServiceRef.current) {
    fileScopeServiceRef.current = new FileScopeService({
      pickRoot: () => desktopBridge.files.pickRoot(),
      runTool: (tool, args, requestId) => desktopBridge.files.runTool(tool, args, requestId),
      cancelOp: (requestId) => desktopBridge.files.cancelOp(requestId),
    });
  }
  const fileScopeService = fileScopeServiceRef.current;
  const [fileScopeState, setFileScopeState] = useState<FilesScopeState>(() =>
    fileScopeService.getState()
  );
  const browserScopeServiceRef = useRef<BrowserScopeService | null>(null);
  if (!browserScopeServiceRef.current) {
    browserScopeServiceRef.current = new BrowserScopeService({
      runTool: (tool, args) => desktopBridge.browser.runTool(tool, args),
    });
  }
  const browserScopeService = browserScopeServiceRef.current;
  const [browserScopeState, setBrowserScopeState] = useState<BrowserScopeState>(() =>
    browserScopeService.getState()
  );
  const taskRunnerRef = useRef<TaskRunner | null>(null);
  if (!taskRunnerRef.current) {
    taskRunnerRef.current = new TaskRunner();
  }
  const taskRunner = taskRunnerRef.current;
  const [routineTemplates, setRoutineTemplates] = useState<RoutineTemplate[]>(() =>
    loadRoutineTemplates()
  );
  const [activeTaskPlan, setActiveTaskPlan] = useState<TaskPlan | null>(null);
  const [activeTaskResult, setActiveTaskResult] = useState<TaskExecutionResult | null>(null);
  const [taskRunning, setTaskRunning] = useState(false);
  const routineTemplatesRef = useRef(routineTemplates);
  routineTemplatesRef.current = routineTemplates;
  const lastFileTranscriptRef = useRef<string | null>(null);
  const lastFileRevealRef = useRef<number>(0);
  const [floatingBubbleText, setFloatingBubbleText] = useState<string | null>(null);
  const floatingBubbleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [avatar3dError, setAvatar3dError] = useState<string | null>(null);
  const [secretStatus, setSecretStatus] = useState<DesktopSecretStatus | null>(null);
  const [wakeSnapshot, setWakeSnapshot] = useState<WakeSnapshot>({
    state: 'off',
    settings: DEFAULT_WAKE_SETTINGS,
    engineStatus: null,
    micLevel: 0,
    error: null,
    localTestCount: 0,
    lastDetectedPhrase: null,
    lastDetectedAt: null,
    lastConfidence: null,
    rearmRequired: false,
    generation: 0,
    pushToTalkActive: false,
  });

  const configRef = useRef(config);
  configRef.current = config;
  const wakeManagerRef = useRef<WakeWordManager | null>(null);
  if (!wakeManagerRef.current) {
    wakeManagerRef.current = new WakeWordManager({
      backend: {
        isAvailable: () => desktopBridge.hasDesktopWake(),
        getStatus: () => desktopBridge.wake.getStatus(),
        configure: (opts) => desktopBridge.wake.configure(opts),
        feedPcm: (pcm, gen) => desktopBridge.wake.feedPcm(pcm, gen),
        reset: (gen) => desktopBridge.wake.reset(gen),
        disable: (unload) => desktopBridge.wake.disable(unload),
        setTrayState: (label) => desktopBridge.wake.setTrayState(label),
        onDetected: (listener) => desktopBridge.wake.onDetected(listener),
        onForceStop: (listener) => desktopBridge.wake.onForceStop(listener),
      },
      onWakeActivate: async () => {
        // Wake grants ZERO permissions: start normal conversation flow with PC Control OFF
        await session.startConversation(configRef.current);
      },
    });
  }
  const wakeManager = wakeManagerRef.current;

  const prevStatusRef = useRef<SessionStatus>(state.status);
  const lastCaptionIdRef = useRef<string | null>(null);
  const lastHistoryIdRef = useRef<string | null>(null);
  const lastReviewReqRef = useRef<number | null>(null);
  const proactiveCountRef = useRef(0);
  const lastProactiveShownAtRef = useRef(0);
  const dismissedSuggestionIdsRef = useRef<Set<string>>(new Set());
  const gestureCounterRef = useRef(1);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerReaction = (expr: ExpressionState, durationMs: number, gesture?: Gesture, replyText?: string) => {
    if (reactionTimerRef.current) {
      clearTimeout(reactionTimerRef.current);
      reactionTimerRef.current = null;
    }
    const mappedExpr: CharacterFacialExpression =
      expr === 'happy' || expr === 'excited' || expr === 'playful' || expr === 'success' || expr === 'greeting'
        ? 'happy'
        : expr === 'concerned' || expr === 'sad' || expr === 'error'
          ? 'concerned'
          : expr === 'surprised'
            ? 'surprised'
            : expr === 'thinking' || expr === 'confused'
              ? 'thinking'
              : expr === 'listening'
                ? 'listening'
                : 'neutral';
    const mappedGesture: CharacterGesturePose | undefined =
      gesture === 'wave' || gesture === 'goodbye_wave'
        ? 'greeting'
        : gesture === 'explain' || gesture === 'point'
          ? 'explaining'
          : undefined;

    const nextId = gestureCounterRef.current++;
    setV2ContextualReaction({
      id: nextId,
      expression: mappedExpr,
      gesture: mappedGesture,
      expiresAt: Date.now() + durationMs,
    });
    if (mappedGesture) {
      setV2GestureSignal({ id: nextId, name: mappedGesture, replyText });
    }
    reactionTimerRef.current = setTimeout(() => {
      setV2ContextualReaction(null);
      reactionTimerRef.current = null;
    }, durationMs);
  };

  useEffect(() => {
    const unsubscribe = session.state.subscribe(setState);
    const unsubWake = wakeManager.subscribe(setWakeSnapshot);
    const unsubFiles = fileScopeService.subscribe(setFileScopeState);
    const unsubBrowser = browserScopeService.subscribe(setBrowserScopeState);
    const detachUnload = session.attachUnloadHandlers();

    let lastDesktopAgentOnline = false;
    void desktopBridge.getStatus().then((snap) => {
      setDesktopStatus(snap);
      if (snap.isDesktop && snap.desktopControl) {
        session.state.setDesktopControlSnapshot(snap.desktopControl);
      }
      if (snap.isDesktop && snap.agent.status === 'online') {
        lastDesktopAgentOnline = true;
        if (desktopBridge.hasDesktopWake()) {
          void wakeManager.refreshEngineStatus();
        }
      }
    });
    if (desktopBridge.hasDesktopWake()) {
      void wakeManager.refreshEngineStatus();
    }
    const unsubscribeDesktopStatus = desktopBridge.onStatusChanged((snap) => {
      setDesktopStatus(snap);
      if (snap.isDesktop) {
        session.state.setAgentStatus(snap.agent.status, snap.agent.message);
        if (snap.desktopControl) {
          session.state.setDesktopControlSnapshot(snap.desktopControl);
        }
        const nowOnline = snap.agent.status === 'online';
        if (nowOnline && !lastDesktopAgentOnline && desktopBridge.hasDesktopWake()) {
          lastDesktopAgentOnline = true;
          void wakeManager.refreshEngineStatus();
        } else if (!nowOnline) {
          lastDesktopAgentOnline = false;
        }
      }
    });
    const unsubscribeRevoke = desktopBridge.onRevokeSession((payload) => {
      session.stopScreenShare();
      session.clearTargetWindow();
      const isEmergency = payload?.reason !== 'hide_to_tray';
      if (isEmergency) {
        session.state.setDesktopControlSnapshot({ pcControlEnabled: false, emergencyStopLatched: true });
      }
      session.setPcControlEnabled(false, { persistPreference: false });
      void session.end();
      void fileScopeService.revoke('Session revoked — folder scope cleared.');
      browserScopeService.clearOnDisconnect('Session revoked — browser disconnected.');
      taskRunner.cancelActiveTask('session_revoked');
      setTaskRunning(false);
      if (isEmergency) {
        void wakeManager.forceStopAndRequireRearm(payload?.reason || 'revoked');
      }
    });

    if (desktopBridge.hasDesktopMemory()) {
      void desktopBridge.memory.getState().then((res) => {
        if (res.ok && res.state) {
          session.state.setMemoryState(res.state);
        }
      });
      void desktopBridge.conversations.resumeLast(100).then((res) => {
        if (res.ok !== false && Array.isArray(res.messages) && res.messages.length > 0) {
          const rows = res.messages as Array<Record<string, unknown>>;
          const conv = res.conversation as { id?: string } | null;
          if (conv?.id) setActiveConversationId(conv.id);
          setActiveConversationHasMore(Boolean(res.hasMore));
          // Hydrate persisted conversation history into Live Chat UI without replaying audio or tool actions.
          session.state.hydratePersistedCaptions(
            rows.map((row, idx) => ({
              id: String(row.id || `hist-${idx}`),
              speaker: row.role === 'user' ? 'user' : 'naina',
              text: String(row.content || ''),
              timestamp: Number(row.createdAt || Date.now()),
              final: row.completionState !== 'streaming',
              ...(row.requestId ? { requestId: String(row.requestId) } : {}),
              ...(row.logicalTurnId ? { turnKey: String(row.logicalTurnId) } : {}),
              kind: 'chat',
            }))
          );
        }
      }).catch(() => {});
    }
    const unsubscribeMemoryChanged = desktopBridge.memory.onChanged((payload) => {
      if (payload.state) {
        session.state.setMemoryState(payload.state);
      }
    });

    let unsubscribeSecrets = () => {};
    if (desktopBridge.hasDesktopSecrets()) {
      void desktopBridge.secrets.getStatus().then((sec) => {
        setSecretStatus(sec);
        if (sec.hasSavedKey || sec.source === 'env') {
          setServerHasEnvKey(true);
        }
      });
      unsubscribeSecrets = desktopBridge.secrets.onChanged((sec) => {
        setSecretStatus(sec);
        setServerHasEnvKey(sec.hasSavedKey || sec.source === 'env');
      });
    }

    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            hasEnvKey?: boolean;
            alternativeReady?: boolean;
            agent?: {
              status?: AgentStatusType;
              message?: string;
              approvedLocations?: Record<string, string>;
              hotkey?: HotkeyStatus;
            };
          } | null
        ) => {
          if (data && typeof data.hasEnvKey === 'boolean') {
            setAlternativeReady(Boolean(data.alternativeReady));
            setServerHasEnvKey(data.hasEnvKey);
          }
          if (data?.agent?.status) {
            session.state.setAgentStatus(
              data.agent.status,
              data.agent.message || '',
              data.agent.approvedLocations,
              data.agent.hotkey
            );
          }
        }
      )
      .catch(() => {
        setServerHasEnvKey(null);
      });

    return () => {
      unsubscribe();
      unsubWake();
      unsubFiles();
      unsubBrowser();
      unsubscribeDesktopStatus();
      unsubscribeRevoke();
      unsubscribeMemoryChanged();
      unsubscribeSecrets();
      detachUnload();
      if (reactionTimerRef.current) {
        clearTimeout(reactionTimerRef.current);
      }
      void wakeManager.dispose();
      if (!injectedSession) {
        session.dispose();
      }
    };
  }, [session, injectedSession, wakeManager]);

  // Idle inactivity timer (no-op placeholder kept for clean disconnect reset)
  useEffect(() => {
    if (state.status !== 'disconnected') {
      return;
    }
  }, [state.status]);

  // Barge-in & session status expression tracking
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = state.status;
    if (prev === 'speaking' && state.status === 'listening') {
      setWasInterrupted(true);
      setV2ContextualReaction(null);
      const id = setTimeout(() => setWasInterrupted(false), 1200);
      return () => clearTimeout(id);
    }
    if (state.status === 'speaking' || state.status === 'disconnected') {
      setWasInterrupted(false);
    }
    if (state.status === 'listening' || state.status === 'speaking') {
      setEmergencyStoppedFlag(false);
    }
    if (
      state.status === 'disconnected' &&
      (prev === 'listening' || prev === 'speaking' || prev === 'connecting')
    ) {
      void fileScopeService.revoke('Session ended — folder scope revoked.');
    }
    const mappedWake =
      state.status === 'connecting'
        ? 'connecting'
        : state.status === 'listening' || state.status === 'speaking'
          ? 'live'
          : state.status === 'mic_testing'
            ? 'mic_testing'
            : state.status === 'error'
              ? 'error'
              : 'idle';
    void wakeManager.notifySessionStatus(mappedWake);
  }, [state.status, wakeManager]);

  useEffect(() => {
    void wakeManager.setQuietSuspended(state.quietModeActive);
  }, [state.quietModeActive, wakeManager]);

  // Renderer-local push-to-talk keyboard hold (Space when unfocused from inputs; no global keylogging)
  useEffect(() => {
    if (!wakeSnapshot.settings.pushToTalkEnabled) return;
    const isEditable = (target: EventTarget | null) => {
      if (!(target instanceof HTMLElement)) return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON' || target.isContentEditable;
    };
    let holdingSpace = false;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code !== 'Space' || e.repeat || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return;
      if (settingsOpen || historyOpen || isEditable(e.target)) return;
      e.preventDefault();
      holdingSpace = true;
      void wakeManager.setPushToTalkActive(true).then(() => session.startConversation(configRef.current));
    };
    const release = () => {
      if (!holdingSpace) return;
      holdingSpace = false;
      void wakeManager.setPushToTalkActive(false);
      void session.end();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') release();
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', release);
    document.addEventListener('visibilitychange', release);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', release);
      document.removeEventListener('visibilitychange', release);
    };
  }, [wakeSnapshot.settings.pushToTalkEnabled, settingsOpen, historyOpen, wakeManager, session]);

  useEffect(() => {
    const syncHiddenClass = () => {
      document.body.classList.toggle('naina-doc-hidden', Boolean(document.hidden));
    };
    syncHiddenClass();
    document.addEventListener('visibilitychange', syncHiddenClass);
    return () => {
      document.removeEventListener('visibilitychange', syncHiddenClass);
      document.body.classList.remove('naina-doc-hidden');
    };
  }, []);

  // React smoothly to finalized/live conversation transcripts + explicit floating voice intents
  useEffect(() => {
    const latestCaption = state.captions[state.captions.length - 1];
    if (!latestCaption?.final || latestCaption.id === lastCaptionIdRef.current) return;
    lastCaptionIdRef.current = latestCaption.id;
    const suggestion = analyzeUtteranceForExpression(latestCaption.text, latestCaption.speaker);
    if (suggestion) {
      triggerReaction(suggestion.expression, suggestion.durationMs, suggestion.gesture, latestCaption.text);
    } else if (
      latestCaption.speaker === 'naina' &&
      latestCaption.text.trim().length >= 140
    ) {
      const nextId = gestureCounterRef.current++;
      setV2GestureSignal({ id: nextId, name: 'explaining', replyText: latestCaption.text });
    }

    if (
      latestCaption.speaker === 'naina' &&
      desktopStatus.floating && !state.muted && !state.quietModeActive &&
      (!latestCaption.kind || latestCaption.kind === 'chat') && !latestCaption.sourceMeta &&
      !/^(?:second brain dashboard|naina brain connection test|local memory \(offline\)|memory diagnostics)/i.test(latestCaption.text.trim()) &&
      configRef.current.captionsEnabled &&
      !state.memoryState?.privateSession &&
      desktopStatus.floatingState.showSpeechBubble
    ) {
      const compact = latestCaption.text.trim().slice(0, 140);
      if (compact) {
        setFloatingBubbleText(compact);
        if (floatingBubbleTimerRef.current) clearTimeout(floatingBubbleTimerRef.current);
        floatingBubbleTimerRef.current = setTimeout(() => {
          setFloatingBubbleText(null);
          floatingBubbleTimerRef.current = null;
        }, 6000);
      }
    }

    if (desktopStatus.isDesktop && latestCaption.speaker === 'user') {
      const intent = classifyFloatingVoiceIntent(latestCaption.text, 'user');
      if (intent === 'enter_floating') {
        void desktopBridge.floating.setMode(true);
      } else if (intent === 'exit_floating') {
        void desktopBridge.floating.setMode(false);
      } else if (intent === 'hide_floating') {
        if (desktopStatus.floating) {
          void desktopBridge.floating.setHidden(true, 'voice');
        }
      } else if (intent === 'show_floating') {
        void desktopBridge.floating.setHidden(false);
      }
    }
  }, [
    state.captions,
    state.memoryState?.privateSession,
    desktopStatus.isDesktop,
    desktopStatus.floating,
    desktopStatus.floatingState.showSpeechBubble,
  ]);

  useEffect(() => {
    if (!config.captionsEnabled || state.memoryState?.privateSession) {
      setFloatingBubbleText(null);
    }
  }, [config.captionsEnabled, state.memoryState?.privateSession]);

  useEffect(() => {
    return () => {
      if (floatingBubbleTimerRef.current) {
        clearTimeout(floatingBubbleTimerRef.current);
      }
    };
  }, []);

  // React safely to terminal tool outcomes (never celebrates failures/cancellations/pending)
  useEffect(() => {
    const latestHistory = state.actionHistory[0];
    if (!latestHistory || latestHistory.id === lastHistoryIdRef.current) return;
    lastHistoryIdRef.current = latestHistory.id;
    const suggestion = reactionForToolOutcome(latestHistory.state);
    if (suggestion) {
      triggerReaction(suggestion.expression, suggestion.durationMs, suggestion.gesture);
    }
  }, [state.actionHistory]);

  const handleUpdateCharacterV2Settings = (next: CharacterV2Settings) => {
    setCharacterV2Settings(next);
    saveCharacterV2Settings(next);
  };

  const handleUpdateCharacterSettings = (next: CharacterSettings) => {
    const normalized: CharacterSettings = {
      ...next,
      avatarStyle: 'anime',
      handGestures: false,
      naturalBlinking: false,
      lipSync: false,
      headMovement: false,
    };
    setCharacterSettings(normalized);
    saveCharacterSettings(normalized);
  };

  const handleRetry3DAvatar = () => {
    setAvatar3dError(null);
  };

  const handlePreviewExpression = (expr: ExpressionState | null) => {
    setPreviewExpression(expr);
  };

  // Open local memory review UI when user explicitly asks ("Mere baare mein kya yaad hai?")
  useEffect(() => {
    if (
      state.memoryReviewRequestedAt &&
      state.memoryReviewRequestedAt !== lastReviewReqRef.current
    ) {
      lastReviewReqRef.current = state.memoryReviewRequestedAt;
      setHighlightMemoryReview(true);
      setSettingsSection('privacy');
      setSettingsOpen(true);
    }
  }, [state.memoryReviewRequestedAt]);

  // Brief nod/success reaction ONLY after confirmed memory write
  useEffect(() => {
    if (state.memoryNotice === 'Memory saved.') {
      triggerReaction('success', 1400, 'nod');
    }
  }, [state.memoryNotice]);

  // Proactive idle study suggestion scheduler (cooldown + hard limit 2/session + strict suppression)
  useEffect(() => {
    const candidate = state.memoryState?.proactiveStudyCandidate;
    const sharingNow = state.screenStatus === 'active' || state.screenStatus === 'paused';
    const suppressed =
      !candidate ||
      !state.memoryState?.rememberEnabled ||
      !state.memoryState?.proactiveEnabled ||
      Boolean(state.memoryState?.privateSession) ||
      state.quietModeActive ||
      sharingNow ||
      state.status === 'speaking' ||
      state.status === 'connecting' ||
      state.status === 'mic_testing' ||
      Boolean(state.error) ||
      emergencyStoppedFlag ||
      state.approvalQueue.length > 0 ||
      Boolean(state.executingCallId) ||
      Boolean(state.pendingMemoryProposal) ||
      dismissedSuggestionIdsRef.current.has(candidate.id) ||
      proactiveCountRef.current >= 2;

    if (suppressed) {
      if (state.proactiveSuggestion && (state.quietModeActive || sharingNow || state.status === 'speaking' || state.memoryState?.privateSession || !state.memoryState?.proactiveEnabled || state.approvalQueue.length > 0 || Boolean(state.executingCallId) || emergencyStoppedFlag)) {
        session.state.setProactiveSuggestion(null);
      }
      return;
    }

    if (state.proactiveSuggestion) return;

    const testOverrideMs =
      typeof window !== 'undefined' &&
      typeof (window as unknown as { __nainaProactiveIdleMs?: unknown }).__nainaProactiveIdleMs === 'number'
        ? (window as unknown as { __nainaProactiveIdleMs: number }).__nainaProactiveIdleMs
        : null;
    const idleDelayMs = testOverrideMs ?? 25_000;
    const cooldownMs = testOverrideMs ?? 120_000;
    const elapsedSinceLast = Date.now() - lastProactiveShownAtRef.current;
    const waitMs =
      lastProactiveShownAtRef.current > 0
        ? Math.max(idleDelayMs, cooldownMs - elapsedSinceLast)
        : idleDelayMs;

    const timer = setTimeout(() => {
      proactiveCountRef.current += 1;
      lastProactiveShownAtRef.current = Date.now();
      session.state.setProactiveSuggestion({
        id: candidate.id,
        text: candidate.text,
        detail: candidate.detail,
        createdAt: Date.now(),
      });
    }, waitMs);

    return () => clearTimeout(timer);
  }, [
    state.memoryState?.rememberEnabled,
    state.memoryState?.proactiveEnabled,
    state.memoryState?.privateSession,
    state.memoryState?.proactiveStudyCandidate,
    state.quietModeActive,
    state.screenStatus,
    state.status,
    state.error,
    emergencyStoppedFlag,
    state.approvalQueue.length,
    state.executingCallId,
    state.pendingMemoryProposal,
    state.proactiveSuggestion,
    session,
  ]);

  useEffect(() => {
    if (!desktopStatus.isDesktop) return;
    const hasPending = state.approvalQueue.length > 0;
    void desktopBridge.floating.setApprovalPending(hasPending);
  }, [desktopStatus.isDesktop, state.approvalQueue.length]);

  useEffect(() => {
    if (!desktopStatus.isDesktop) return;
    const active = state.screenStatus === 'active' || state.screenStatus === 'paused';
    desktopBridge.floating.setScreenShareActive(active);
  }, [desktopStatus.isDesktop, state.screenStatus]);

  const isBusy =
    state.status === 'connecting' ||
    state.status === 'listening' ||
    state.status === 'speaking' ||
    state.status === 'mic_testing';

  const isLive = state.status === 'listening' || state.status === 'speaking';

  const statusText =
    state.status === 'listening' && state.muted
      ? 'Microphone muted'
      : STATUS_LABELS[state.status];

  const textSession=useRef(false);
  const needsCloud = state.onlineFirst && desktopStatus.isDesktop &&
    !serverHasEnvKey && !secretStatus?.hasSavedKey && !config.apiKey?.trim() &&
    (!config.aiProvider || config.aiProvider === 'auto' || config.aiProvider === 'gemini') &&
    (config.aiProvider === 'gemini' || (!alternativeReady && !openRouterUi.configured));
  const handleStart = () => {
    if (needsCloud) { setSetupRequested(true); return; }
    textSession.current=false;
    void session.startConversation(config);
  };

  const handleEnd = () => {
    if(queuedText.current){setNightDraft(queuedText.current);queuedText.current=''}
    textSession.current=false;
    void session.end();
  };

  const handleToggleMute = () => {
    if (needsCloud && state.activeEngine === 'local') {
      void session.end().then(()=>setSetupRequested(true));
      return;
    }
    if (textSession.current && isLive) {
      textSession.current=false;
      void session.end().then(()=>session.startConversation(configRef.current));
      return;
    }
    session.setMuted(!state.muted);
  };

  const handleStartMicTest = () => {
    void session.startMicTest();
  };

  const handleUpdateScreenConfig = (patch: Partial<ScreenShareConfig>) => {
    setScreenConfig((prev) => {
      const next = { ...prev, ...patch };
      session.updateScreenConfig(next);
      return next;
    });
  };

  const sharing = state.screenStatus === 'active' || state.screenStatus === 'paused';
  const pending = state.approvalQueue[0];
  const openSettings = (section: SettingsSectionId = 'general') => {
    setSettingsSection(section);
    setSettingsOpen(true);
  };

  // Route fresh finalized user transcripts (works with captions ON and OFF) to FileScopeService
  useEffect(() => {
    const tx = state.lastUserTranscript;
    if (!tx || !desktopStatus.isDesktop) return;
    const key = `${tx.turnId}:${tx.at}:${tx.text}`;
    if (lastFileTranscriptRef.current === key) return;
    lastFileTranscriptRef.current = key;
    const liveNow =
      state.status === 'connecting' ||
      state.status === 'listening' ||
      state.status === 'speaking';
    void fileScopeService.handleUserVoiceTranscript(tx.text, tx.turnId, {
      isLive: liveNow,
      pcControlEnabled: state.pcControlEnabled,
    }).then(async (fileRes) => {
      if (fileRes.handled) return;
      const browserRes = await browserScopeService.handleUserVoiceTranscript(tx.text, tx.turnId);
      if (browserRes.handled) return;
      const morningTpl = routineTemplatesRef.current.find((t) => t.id === 'morning_routine');
      const rIntent = classifyRoutineVoiceIntent(tx.text, {
        morningTriggerEnabled: Boolean(morningTpl?.triggerEnabled),
      });
      if (!rIntent) return;
      const tpl = routineTemplatesRef.current.find((t) => t.id === rIntent.routineId);
      if (!tpl) return;
      const built = taskRunner.buildPlan(tpl, tx.turnId, {
        subjectOverride: rIntent.subject,
        hasFileGrant: Boolean(fileScopeService.getState().rootHandle),
      });
      if (built.ok) {
        setActiveTaskPlan(built.plan);
        setActiveTaskResult(null);
        openSettings('tasks');
      }
    });
  }, [state.lastUserTranscript, state.status, state.pcControlEnabled, desktopStatus.isDesktop, fileScopeService, browserScopeService, taskRunner]);

  useEffect(() => {
    fileScopeService.setPrivateSession(Boolean(state.memoryState?.privateSession));
  }, [state.memoryState?.privateSession, fileScopeService]);

  useEffect(() => {
    if (fileScopeState.panelRevealNonce > lastFileRevealRef.current) {
      lastFileRevealRef.current = fileScopeState.panelRevealNonce;
      if (desktopStatus.floating) {
        void desktopBridge.floating.setMode(false);
      }
    }
  }, [fileScopeState.panelRevealNonce, desktopStatus.floating]);

  const handleUpdateRoutineTemplates = (next: RoutineTemplate[]) => {
    setRoutineTemplates(next);
    saveRoutineTemplates(next);
  };

  const handleResetRoutineTemplates = () => {
    const reset = resetRoutineTemplates();
    setRoutineTemplates(reset);
    setActiveTaskPlan(null);
    setActiveTaskResult(null);
  };

  const handlePreviewRoutine = (template: RoutineTemplate) => {
    const built = taskRunner.buildPlan(template, 0, {
      hasFileGrant: Boolean(fileScopeService.getState().rootHandle),
    });
    if (built.ok) {
      setActiveTaskPlan(built.plan);
      setActiveTaskResult(null);
    }
  };

  const handleCancelTask = () => {
    taskRunner.cancelActiveTask('cancelled_by_user');
    setTaskRunning(false);
  };

  const handleRunRoutine = async (plan: TaskPlan) => {
    setTaskRunning(true);
    setActiveTaskPlan(plan);
    setActiveTaskResult(null);
    if (desktopStatus.isDesktop) {
      void desktopBridge.floating.setApprovalPending(false);
    }
    const result = await taskRunner.runPlan(plan, {
      isPcControlEnabled: () => session.state.getState().pcControlEnabled,
      isFileGrantActive: () => Boolean(fileScopeService.getState().rootHandle),
      isPrivateSession: () => Boolean(session.state.getState().memoryState?.privateSession),
      isQuietMode: () => session.state.getState().quietModeActive,
      hasProjectSelected: () => Boolean(plan.routineId === 'coding_mode' && routineTemplatesRef.current.find((t) => t.id === 'coding_mode')?.projectLabel),
      executeStep: async (step: TaskStep) => {
        if (step.tool === 'get_time_date') {
          const now = new Date();
          return {
            ok: true,
            evidence: now.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }),
          };
        }
        if (step.tool === 'get_battery_status') {
          try {
            const nav = navigator as Navigator & { getBattery?: () => Promise<{ level: number; charging: boolean }> };
            if (typeof nav.getBattery === 'function') {
              const bat = await nav.getBattery();
              return {
                ok: true,
                evidence: `${Math.round(bat.level * 100)}% (${bat.charging ? 'charging' : 'battery'})`,
              };
            }
          } catch {
            // ignore
          }
          return { ok: true, unverified: true, evidence: 'Battery API unavailable on this device.' };
        }
        if (step.tool === 'get_study_summary') {
          const fsState = fileScopeService.getState();
          return fsState.rootHandle
            ? { ok: true, evidence: `Authorized folder: ${fsState.rootLabel || 'Active'}` }
            : { ok: false, reason: 'no_authorized_folder' };
        }
        if (step.tool === 'open_website') {
          const u = String(step.args.url || '');
          const res = await desktopBridge.browser.openExternal(u);
          return res.ok ? { ok: true, evidence: `Opened ${u}` } : { ok: false, reason: String(res.error || 'open_failed') };
        }
        if (step.tool === 'search_files') {
          const ok = await fileScopeService.searchFiles({
            extension: String(step.args.extension || '.pdf'),
            query: typeof step.args.query === 'string' ? step.args.query : undefined,
          });
          const count = fileScopeService.getState().files.length;
          return ok
            ? { ok: true, evidence: `${count} matching PDF(s) found` }
            : { ok: false, reason: 'file_search_failed' };
        }
        if (step.tool === 'open_document_preview') {
          const files = fileScopeService.getState().files;
          if (files.length === 0) return { ok: false, reason: 'no_matching_pdf' };
          if (files.length > 1) return { ok: false, reason: `multiple_matches (${files.length}) — choose explicitly` };
          return { ok: true, evidence: `Ready to view: ${files[0].name}` };
        }
        return { ok: false, reason: 'requires_live_pc_control_turn' };
      },
      onProgress: (_p, res) => {
        setActiveTaskResult(res);
        session.state.setTaskSteps(
          res.steps.map((s) => ({
            id: s.stepId,
            label: s.label,
            status:
              s.status === 'done'
                ? 'completed'
                : s.status === 'running'
                  ? 'in_progress'
                  : s.status === 'failed'
                    ? 'failed'
                    : s.status === 'cancelled' || s.status === 'skipped'
                      ? 'cancelled'
                      : 'pending',
          }))
        );
      },
    });
    setActiveTaskResult(result);
    setTaskRunning(false);
  };

  const handleEmergencyStopAll = () => {
    setEmergencyStoppedFlag(true);
    setV2ContextualReaction(null);
    taskRunner.cancelActiveTask('emergency_stop');
    setTaskRunning(false);
    void fileScopeService.revoke('Emergency stop — folder scope revoked.');
    browserScopeService.clearOnDisconnect('Emergency stop — browser disconnected.');
    void wakeManager.forceStopAndRequireRearm('emergency_stop');
    session.triggerEmergencyStop();
    if (desktopStatus.isDesktop) {
      void desktopBridge.emergencyStop();
    }
  };

  const handleWakeSettingsChange = (patch: Partial<WakeSettings>) => {
    void wakeManager.updateSettings(patch);
  };

  const handleWakeStopCompletely = () => {
    void wakeManager.disableCompletely('user_stop_completely');
  };

  const handlePushToTalkStart = () => {
    void wakeManager.setPushToTalkActive(true).then(() => session.startConversation(configRef.current));
  };

  const handlePushToTalkEnd = () => {
    void wakeManager.setPushToTalkActive(false);
    void session.end();
  };

  const handleHideToTray = () => {
    session.stopScreenShare();
    session.clearTargetWindow();
    session.setPcControlEnabled(false, { persistPreference: false });
    void session.end().finally(() => {
      void desktopBridge.hideToTray();
    });
  };

  const desktopToolbar = desktopStatus.isDesktop ? (
    <>
      <button
        type="button"
        className={`icon-button focus-button ${desktopStatus.floating ? 'active-pill' : ''}`}
        data-testid="desktop-floating-toggle"
        aria-label={desktopStatus.floating ? 'Return to full window' : 'Float Naina on top'}
        title={desktopStatus.floating ? 'Return to full window' : 'Float Naina on top'}
        aria-pressed={desktopStatus.floating}
        onClick={() => void desktopBridge.floating.setMode(!desktopStatus.floating)}
      >
        <Icon name="floating" size={18} />
      </button>
      <button
        type="button"
        className={`icon-button focus-button ${desktopStatus.compact ? 'active-pill' : ''}`}
        data-testid="desktop-compact-toggle"
        aria-label={desktopStatus.compact ? 'Restore full window' : 'Compact floating view'}
        title={desktopStatus.compact ? 'Restore full window' : 'Compact floating view'}
        aria-pressed={desktopStatus.compact}
        onClick={() => void desktopBridge.setCompact(!desktopStatus.compact)}
      >
        <Icon name="compact" size={18} />
      </button>
      <button
        type="button"
        className={`icon-button focus-button ${desktopStatus.alwaysOnTop ? 'active-pill' : ''}`}
        data-testid="desktop-topmost-toggle"
        aria-label={desktopStatus.alwaysOnTop ? 'Unpin from top' : 'Always on top'}
        title={desktopStatus.alwaysOnTop ? 'Unpin from top' : 'Always on top'}
        aria-pressed={desktopStatus.alwaysOnTop}
        onClick={() => void desktopBridge.setAlwaysOnTop(!desktopStatus.alwaysOnTop)}
      >
        <Icon name="pin" size={18} />
      </button>
      <button
        type="button"
        className="icon-button focus-button"
        data-testid="desktop-hide-tray-btn"
        aria-label="Hide to tray and pause session"
        title="Hide to tray and pause session"
        onClick={handleHideToTray}
      >
        <Icon name="tray" size={18} />
      </button>
    </>
  ) : null;

  const modalShareStop = sharing && (
    <button
      type="button"
      className="modal-safety-share"
      data-testid="modal-stop-sharing"
      onClick={() => session.stopScreenShare()}
    >
      {state.screenStatus === 'active' ? 'Sharing screen' : 'Share paused'} · Stop
    </button>
  );

  const modalSafety = (sharing || state.pcControlEnabled) && (
    <div className="modal-safety">
      {modalShareStop}
      {state.pcControlEnabled && (
        <button
          type="button"
          className="danger modal-stop"
          data-testid="modal-emergency-stop"
          onClick={handleEmergencyStopAll}
        >
          Emergency stop
        </button>
      )}
    </div>
  );

  const isFloating = desktopStatus.isDesktop && desktopStatus.floating;
  const isHiddenSurface = desktopStatus.hiddenToTray || desktopStatus.floatingState.hiddenFloating;
  const [tab,setTab]=useState('Home');
  const [nav,setNav]=useState('Home');
  const [displayName,setName]=useState(()=>localStorage.getItem('tn.display') ||
    (import.meta.env.VITE_NAINA_STANDALONE === '1' ? '' : ''));
  const [drawer,setDrawer]=useState(false);
  const [nightPanel,setNightPanel]=useState(false);
  const [nightDraft,setNightDraft]=useState('');
  const queuedText=useRef('');
  const night=!isFloating && !desktopStatus.compact && !focused;
  useEffect(()=>{
    if(state.pendingMemoryProposal || state.proactiveSuggestion) setNightPanel(true);
  },[Boolean(state.pendingMemoryProposal),Boolean(state.proactiveSuggestion)]);
  const reveal=nightPanel;
  useEffect(()=>{
    if (!queuedText.current) return;
    if(state.status==='error' || state.status==='disconnected'){
      setNightDraft(queuedText.current);queuedText.current='';textSession.current=false;setNightPanel(false);setDrawer(false);return
    }
    if(state.setupReady && isLive){
      const msg=queuedText.current;
      queuedText.current='';
      if(!session.sendChatText(msg)){setNightDraft(msg);setNightPanel(false);setDrawer(false)}
    }
  },[state.setupReady,state.status,isLive,session]);
  const goTab=(name:string)=>{
    setTab(name); setFocused(false); setNightPanel(true);
    setDrawer(window.innerWidth<=940);
  };
  const jump=(selector:string, expand=false)=>{
    requestAnimationFrame(()=>requestAnimationFrame(()=>{
      const section=document.querySelector<HTMLElement>(selector);
      if(expand && section?.getAttribute('aria-expanded')==='false') section.click();
      section?.scrollIntoView({block:'start'});
    }));
  };
  const pickNav=(item:string)=>{
    const key = item.toLowerCase();
    setNav(item);
    if(key==='home'){setNightPanel(false);setSettingsOpen(false);setDrawer(false);setTab('Home');setFocused(false);return}
    if(key==='conversations'){setSettingsOpen(false);goTab('History');return}
    if(key==='screen vision'){
      setSettingsOpen(false);
      goTab('Controls');
      jump('[aria-label="Screen sharing controls"]',false);
      return;
    }
    if(key==='apps & windows' || key==='pc control'){openSettings('browser');return}
    if(key==='files'){setAutoExpandFiles(true);openSettings('files');return}
    if(key==='personalization'){openSettings('appearance');return}
    if(key==='tasks'){openSettings('tasks');return}
    if(key==='memory'){openSettings('privacy');return}
    openSettings('general');
  };
  useEffect(()=>{
    if(!settingsOpen) setNav(old=>['tasks','personalization','settings','memory','files','apps & windows'].includes(old.toLowerCase())?'Home':old);
  },[settingsOpen]);
  useEffect(()=>{
    if(state.pendingMemoryProposal || state.proactiveSuggestion || state.taskSteps.some(step=>step.status==='in_progress')) {
      setTab('Controls');
    }
  },[state.pendingMemoryProposal,state.proactiveSuggestion,taskRunning]);
  const tryLocal=async(v:string)=>{
              const trimmed = v.trim();
              if (!trimmed) return false;
              const memCls = classifyMemoryOrQuietUtterance(trimmed);
              const isOfflineMemoryOrRecall =
                !trimmed.startsWith('/') &&
                desktopBridge.hasDesktopMemory() &&
                (memCls.intent !== MEMORY_INTENTS.NONE || memCls.topicReset ||
                  /^(?:naina[,\s]+)?(?:yaad\s+rakho|yaad\s+rakhna|remember\b|note\s+karo|ise\s+obsidian|mujhe\s+obsidian|obsidian\s+connected|memory\s+kahan|but\s+my\s+file\s+not\s+showing|undo\b)/iu.test(trimmed));

              if (isOfflineMemoryOrRecall) {
                const requestId = `offline-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
                session.state.appendCaption('user', trimmed, true, undefined, {
                  requestId,
                  turnKey: requestId,
                  kind: 'chat',
                });
                const res = await desktopBridge.memory.submitTyped(trimmed);
                if (res.state && typeof res.state === 'object') {
                  session.state.setMemoryState(res.state as import('./types').MemoryPublicState);
                }
                if (res.kind === 'proposal' && res.proposal) {
                  session.state.setPendingMemoryProposal(res.proposal as import('./types').MemoryProposal);
                  session.state.appendCaption('naina', String(res.message || 'Confirm karne ke liye niche choose karein.'), true, undefined, {
                    requestId,
                    turnKey: `reply-${requestId}`,
                    kind: 'clarification',
                  });
                } else {
                  const item = res.item as Record<string, unknown> | undefined;
                  const itemsArr = Array.isArray(res.items) ? (res.items as Array<Record<string, unknown>>) : [];
                  const firstItem = item || itemsArr[0];
                  const answerText = String(res.message || res.error || 'Memory action could not be confirmed.');
                  const isSaveLike =
                    res.kind === 'save_direct' ||
                    res.status === 'saved_direct' ||
                    res.kind === 'export_vault' ||
                    Boolean(res.undoToken) ||
                    Boolean(res.canExportToVault) ||
                    Boolean(res.canConnectVault);

                  if (isSaveLike) {
                    session.state.setMemoryNotice(
                      answerText,
                      typeof res.undoToken === 'string' ? res.undoToken : null,
                      {
                        memoryId: (res.memoryId as string) || (item?.id as string) || null,
                        relPath: (res.relPath as string) || (item?.relPath as string) || null,
                        canOpenNote: Boolean(res.diskConfirmed && ((res.memoryId as string) || (item?.id as string))),
                        canConnectVault: Boolean(res.canConnectVault),
                        canExportToVault: Boolean(res.canExportToVault),
                      }
                    );
                  }

                  let localVoiceNote: string | null = null;
                  const memSt = (res.state as import('./types').MemoryPublicState | undefined) || state.memoryState;
                  const shouldSpeakOffline =
                    Boolean(res.speakable) &&
                    Boolean(memSt?.localTtsEnabled) &&
                    !memSt?.privateSession &&
                    !state.quietModeActive &&
                    !state.outputMuted;

                  if (shouldSpeakOffline) {
                    const ttsRes = await session.speakOfflineLocalText(answerText, {
                      lang: /[\u0900-\u097F]/.test(answerText) ? 'hi' : 'hinglish',
                      requestId,
                      voiceName: memSt?.localTtsVoice ?? null,
                      rate: memSt?.localTtsRate ?? 1.0,
                      volume: memSt?.localTtsVolume ?? 85,
                    });
                    if (!ttsRes.available) {
                      localVoiceNote = 'Local voice abhi unavailable hai — jawab text mein dikhaya gaya hai.';
                    }
                  }

                  session.state.appendCaption('naina', answerText, true, undefined, {
                    requestId,
                    turnKey: `reply-${requestId}`,
                    kind:
                      res.kind === 'clarification'
                        ? 'clarification'
                        : isSaveLike
                          ? 'memory_save'
                          : 'memory_recall',
                    localVoiceNote,
                    saveReceipt: isSaveLike
                      ? {
                          memoryId: (res.memoryId as string) || (firstItem?.id as string) || null,
                          relPath: (res.relPath as string) || (firstItem?.relPath as string) || null,
                          undoToken: typeof res.undoToken === 'string' ? res.undoToken : null,
                          canOpenNote: Boolean(res.diskConfirmed && ((res.memoryId as string) || (firstItem?.id as string))),
                          canConnectVault: Boolean(res.canConnectVault),
                          canExportToVault: Boolean(res.canExportToVault),
                        }
                      : null,
                    sourceMeta:
                      !isSaveLike && firstItem
                        ? {
                            memoryId: (firstItem.id as string) || null,
                            label: firstItem.relPath
                              ? `Naina Brain/${String(firstItem.relPath)}`
                              : 'Local SQLite',
                            date: (firstItem.dayKey as string) || null,
                            relPath: (firstItem.relPath as string) || null,
                            excerpt: String(firstItem.displayValue || ''),
                            canOpenNote: Boolean(firstItem.isMirrored && firstItem.relPath),
                          }
                        : null,
                  });
                  if (desktopBridge.hasDesktopMemory()) {
                    void (async () => {
                      try {
                        const savedUser = await desktopBridge.conversations.appendMessage({
                          conversationId: activeConversationId || undefined,
                          logicalTurnId: requestId,
                          requestId,
                          sourceEventId: `user:${requestId}`,
                          role: 'user',
                          content: trimmed,
                          modality: 'text',
                        });
                        const userMsgObj = (savedUser?.message as { conversationId?: string } | undefined);
                        const cid = String(userMsgObj?.conversationId || savedUser?.conversationId || activeConversationId || '');
                        if (cid && !activeConversationId) setActiveConversationId(cid);
                        await desktopBridge.conversations.appendMessage({
                          conversationId: cid || undefined,
                          logicalTurnId: `reply-${requestId}`,
                          requestId,
                          sourceEventId: `assistant:reply-${requestId}`,
                          role: 'assistant',
                          content: answerText,
                          modality: 'text',
                        });
                      } catch {
                        // non-fatal
                      }
                    })();
                  }
                }
                pickNav('Home');
                return true;
              }

              const out = await desktopBridge.skills.query(trimmed, 'typed');
              if (!out?.handled) return false;
              if (out.kind === 'open_catalog') {
                openSettings('skills');
                return true;
              }
              if (out.skillId === 'study-recall') {
                const requestId = out.requestId || `recall-${Date.now()}`;
                session.state.appendCaption('user', trimmed, true, undefined, {
                  requestId,
                  turnKey: requestId,
                  kind: 'chat',
                });
                session.state.appendCaption('naina', out.summary, true, undefined, {
                  requestId,
                  turnKey: `reply-${requestId}`,
                  kind: 'memory_recall',
                });
                pickNav('Home');
                return true;
              }
              session.state.pushSkillResult(out);
              goTab('Results');
              return true;
  };
  const askFromHome=async(v:string)=>{
    if(isLive){
      if(!session.sendChatText(v))return false;
    }else{
      if(await tryLocal(v))return true;
      if(queuedText.current || isBusy || session.state.getState().status!==state.status)return false;
      queuedText.current=v;
      textSession.current=true;
      void session.startConversation({...configRef.current,captionsEnabled:true},false).catch(()=>{
        if(queuedText.current===v){setNightDraft(v);queuedText.current='';textSession.current=false;setNightPanel(false);setDrawer(false)}
      });
    }
    pickNav('Home');
    return true;
  };
  const latestLine=state.captions[state.captions.length-1];
  const captionAllowed=(isLive || latestLine?.speaker==='naina') && !(reveal && tab==='Transcript') && config.captionsEnabled && !state.memoryState?.privateSession;
  const revision=latestLine ? JSON.stringify([latestLine.id,latestLine.text,latestLine.final]) : '';
  const keepCaptionPinned=state.status==='speaking' || Boolean(latestLine && !latestLine.final) || state.playbackLevel > 0.005;
  const seenCaption=useRef(revision);
  const [visibleRevision,setVisibleRevision]=useState('');
  useEffect(()=>{
    const changed=seenCaption.current!==revision;
    seenCaption.current=revision;
    if(!captionAllowed || !revision){setVisibleRevision('');return}
    if(changed) setVisibleRevision(revision);
    if(keepCaptionPinned) return;
    const timer=setTimeout(()=>setVisibleRevision(''),7000);
    return ()=>clearTimeout(timer);
  },[revision,captionAllowed,keepCaptionPinned]);
  const line=captionAllowed && latestLine && revision===visibleRevision ? latestLine.text.trim() : '';
  const captionNode=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const node=captionNode.current;
    if(node && line)node.scrollTop=node.scrollHeight;
  },[line]);
  const workspaceClass = [
    night?'night':'',
    night&&reveal?'night-drawer':'',
    night&&isLive?'night-live':'',
    night&&state.status==='disconnected'?'night-idle':'',
    'workspace',
    !isFloating && !desktopStatus.compact ? 'twilight' : '',
    drawer?'tn-open':'',
    focused ? 'focused' : '',
    desktopStatus.isDesktop && desktopStatus.compact ? 'desktop-compact' : '',
    desktopStatus.isDesktop && !isFloating && !desktopStatus.compact ? 'has-titlebar' : '',
    isFloating ? 'floating-mode' : '',
    isFloating && desktopStatus.floatingState.opaqueFallback ? 'floating-opaque' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <main className={workspaceClass}>
      {!isFloating && !desktopStatus.compact && !settingsOpen && !isLive && !state.emergencyStopLatched &&
        (setupRequested || (needsCloud && serverHasEnvKey === false && secretStatus && !setupSkipped)) &&
        <OnlineSetup protectedStorage={!!secretStatus?.available}
          onDismiss={() => {setSetupSkipped(true);setSetupRequested(false)}}
          onProviders={() => {setSetupSkipped(true);setSetupRequested(false);openSettings('advanced')}}
          onSaved={sec => {setSecretStatus(sec);setServerHasEnvKey(true);setSetupRequested(false);setSetupSkipped(true)}}
          onSession={key => {setConfig(prev=>({...prev,apiKey:key}));setSetupRequested(false);setSetupSkipped(true)}} />}

      {!isFloating && !desktopStatus.compact && <>
        {!desktopStatus.isDesktop && <header className="desktop-titlebar web-only">
         <div className="desktop-titlebar-drag"><img src="/naina-twilight.svg" alt="" /><span className="desktop-titlebar-title">Naina <em>AI</em></span>
         <span className="tn-connected" data-testid="titlebar-connection-badge" data-online={isLive || state.agentStatus==='online'}>{isLive ? (state.agentStatus==='online'?'Live · Agent ready':'Live · Voice only') : (state.agentStatus==='online'?'Agent ready':'Offline')}</span></div>
         <button className="win-btn" aria-label={focused?"Show session controls":"Focus on Naina"} title="Focus mode" onClick={()=>setFocused(v=>!v)}><Icon name={focused?'collapse':'expand'}/></button>
        </header>}
        {night ? <NightHome name={displayName} pick={pickNav} ask={askFromHome}
          change={setNightDraft} value={nightDraft} busy={state.status==='connecting'||state.status==='mic_testing'}
          panel={reveal} selected={reveal?(tab==='History'||tab==='Transcript'?'Conversations':tab==='Controls'?'Screen Vision':''):nav}
          onName={v=>{setName(v);localStorage.setItem('tn.display',v)}}/> :
        <Rail active={nav} onPick={pickNav} name={displayName} onName={v=>{setName(v);localStorage.setItem('tn.display',v)}}/>}
      </>}
      {desktopStatus.isDesktop && !isFloating && !desktopStatus.compact && (
        <WindowTitleBar
          connected={isLive || state.agentStatus==='online'}
          liveCall={isLive}
          engine={state.activeEngine}
          agentOnline={state.agentStatus==='online'}
          toolbar={night ? <>
            {desktopToolbar}
            <button type="button" className="win-btn" title="Open Settings" aria-label="Open settings" onClick={()=>pickNav('Settings')}><Icon name="settings"/></button>
            <button type="button" className="win-btn" title="Open Conversations & History" aria-label="Open history" onClick={()=>pickNav('Conversations')}><Icon name="history"/></button>
          </> : <>{desktopToolbar}<button type="button" className="win-btn tn-focus" aria-label={focused?"Show session controls":"Focus on Naina"} title="Focus mode" onClick={()=>setFocused(v=>!v)}><Icon name={focused?"collapse":"expand"} size={16}/></button></>}
          isMaximized={desktopStatus.isMaximized}
          onMinimize={() => void desktopBridge.windowControl('minimize')}
          onToggleMaximize={() => void desktopBridge.windowControl('toggle_maximize')}
          onClose={() => void desktopBridge.windowControl('close')}
          onEnterFloating={() => void desktopBridge.floating.setMode(true)}
        />
      )}
      {!isFloating && (sharing || state.pcControlEnabled || state.executingCallId || wakeSnapshot.state === 'locally_listening') && (
        <div className="safety">
          {wakeSnapshot.state === 'locally_listening' && (
            <button
              type="button"
              data-testid="header-wake-badge"
              onClick={handleWakeStopCompletely}
            >
              {wakeSnapshot.settings.testMode ? 'Wake test active' : 'Listening locally'} · Stop
            </button>
          )}
          {sharing && (
            <button type="button" data-testid="header-screen-badge" onClick={() => session.stopScreenShare()}>
              {state.screenStatus === 'active' ? 'Sharing screen' : 'Share paused'} · Stop
            </button>
          )}
          {state.executingCallId && (
            <button
              type="button"
              data-testid="cancel-executing-tool"
              onClick={() => state.executingCallId && session.cancelActiveTool(state.executingCallId)}
            >
              Cancel action
            </button>
          )}
          {state.pcControlEnabled && (
            <button type="button" className="danger" onClick={handleEmergencyStopAll}
              data-testid="sticky-emergency-stop">Emergency stop</button>
          )}
        </div>
      )}
      <Companion needsCloud={needsCloud} stageCaption={night && line ? <div className="stage-caption" role="status" aria-live="polite" ref={captionNode}>
        <b>{latestLine.speaker==='user'?'You':'Naina'}</b> {line}
      </div> : null} displayName={displayName} state={state} subscribeAudioLevels={(cb) => session.state.subscribeAudioLevels(cb)} statusText={line && (desktopStatus.compact || focused) ? line.slice(-90) : statusText} focused={focused} readMouth={session.readMouth}
        characterV2Settings={characterV2Settings}
        contextualReaction={v2ContextualReaction}
        gestureSignal={v2GestureSignal}
        previewState={previewCharacterState}
        emergencyStopped={emergencyStoppedFlag}
        interrupted={wasInterrupted}
        desktopToolbar={desktopStatus.compact?desktopToolbar:null}
        floatingMode={isFloating}
        paused={isHiddenSurface}
        floatingHud={
          <FloatingCompanionHUD
            state={state}
            floatingState={desktopStatus.floatingState}
            floatingStyle={characterV2Settings.floatingStyle}
            wakeListening={wakeSnapshot.state === 'locally_listening'}
            captionsEnabled={config.captionsEnabled}
            privateSession={Boolean(state.memoryState?.privateSession)}
            speechBubbleText={state.muted || state.quietModeActive || state.memoryState?.privateSession ? null : floatingBubbleText}
            onHoverInteractiveChange={(interactive) =>
              desktopBridge.floating.setHoverInteractive(interactive)
            }
            onReturnFull={() => void desktopBridge.floating.setMode(false)}
            onHideFloating={() => void desktopBridge.floating.setHidden(true, 'user')}
            onToggleMute={handleToggleMute}
            onToggleQuiet={() => session.setQuietMode(!state.quietModeActive)}
            onStartCall={handleStart}
            onEndCall={handleEnd}
            onStopSharing={() => session.stopScreenShare()}
            onEmergencyStop={handleEmergencyStopAll}
            onCancelTask={handleCancelTask}
            onSnapCorner={(corner) => void desktopBridge.floating.snapCorner(corner)}
            onSetSizePreset={(size) => {
              handleUpdateCharacterV2Settings({ ...characterV2Settings, floatingSize: size });
              void desktopBridge.floating.setSizePreset(size);
            }}
            onSetFloatingStyle={(style) =>
              handleUpdateCharacterV2Settings({ ...characterV2Settings, floatingStyle: style })
            }
            onUpdateOptions={(patch) => void desktopBridge.floating.updateOptions(patch)}
          />
        }
        toggleFocus={() => setFocused(prev => !prev)}>
        {desktopStatus.isDesktop && desktopStatus.relayState === 'degraded_voice_only' && (
          <div className="alert desktop-degraded" role="status" data-testid="desktop-degraded-banner">
            <strong>Voice-only mode</strong>
            <p>{desktopStatus.agent.message || 'Windows automation worker is unavailable; voice conversation remains ready.'}</p>
          </div>
        )}
        {state.error && (
          <div role="alert" className="alert" data-testid="error-banner">
            <strong>{state.error.title}</strong>
            <p>{state.error.message}</p>
            <p>{state.error.action}</p>
            {['missing_key', 'invalid_key'].includes(state.error.code) && (
              <button type="button" onClick={() => state.onlineFirst && !desktopStatus.compact && !isFloating ? setSetupRequested(true) : openSettings('general')}>Connect Gemini</button>
            )}
          </div>
        )}
        {night && !wakeSnapshot.pushToTalkActive && state.status!=='mic_testing' ? <div className="halo-controls">
          <div className="halo-transcript">
          <div role="status" aria-live="polite" aria-atomic="true" className="halo-caption" data-muted={isLive && state.muted} data-idle={!isLive}>
            {isLive && state.onlineFirst && state.activeEngine==='local' ? 'Local controls only' : isLive ? statusText : state.status==='connecting'?'Connecting...':needsCloud?'Tap mic to connect':'Tap the mic to start'}
          </div>
          {isLive && <button className="halo-end" type="button" title="End conversation" aria-label="End call" onClick={handleEnd}><Icon name="phone" size={18}/></button>}
          </div>
          <div className="halo-actions">
            <button type="button" title="Focus message box (Ctrl+K)" aria-label="Chat" onClick={()=>{pickNav('Home');requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('.night-ask input')?.focus())}}><i><Icon name="chat"/></i>Chat</button>
            <button type="button" title={state.screenStatus==='active'||state.screenStatus==='paused'?'Stop sharing your screen':'Share a window or screen with Naina'} aria-pressed={state.screenStatus==='active'||state.screenStatus==='paused'} onClick={()=>{
              if(state.screenStatus==='active'||state.screenStatus==='paused')session.stopScreenShare();
              else if(isLive)void session.startScreenShare(screenConfig);
              else pickNav('Screen Vision');
            }}><i><Icon name="share"/></i>{state.screenStatus==='active'||state.screenStatus==='paused'?'Stop share':'Screen Share'}</button>
            <button type="button" className="halo-mic" data-muted={isLive && state.muted} title={isLive?(state.muted?'Unmute mic':'Mute mic'):state.status==='connecting'?'Cancel':'Start conversation'} aria-label={isLive?(state.muted?'Unmute mic':'Mute mic'):state.status==='connecting'?'Cancel':'Start conversation'} onClick={isLive?handleToggleMute:state.status==='connecting'?handleEnd:handleStart}><i><Icon name={state.status==='connecting'?'stop':isLive&&state.muted?'mute':'mic'}/></i>{state.status==='connecting'?'Cancel':'Microphone'}</button>
            <button type="button" title={state.outputMuted?'Unmute Naina speaker output':'Mute Naina speaker output'} aria-label={state.outputMuted?'Unmute speaker':'Mute speaker'} aria-pressed={state.outputMuted} onClick={()=>session.setOutputMuted(!state.outputMuted)}><i><Icon name="speaker"/></i>{state.outputMuted?'Muted':'Speaker'}</button>
            <details className="halo-more" onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))e.currentTarget.open=false}} onKeyDown={e=>{if(e.key==='Escape'){e.stopPropagation();e.currentTarget.open=false;e.currentTarget.querySelector('summary')?.focus()}}}>
              <summary title="More voice, test, and session options" aria-label="More"><i aria-hidden="true">&#8226;&#8226;&#8226;</i>More</summary>
              <div onClick={e=>{if((e.target as Element).closest('button')) e.currentTarget.closest('details')!.open=false}}>

                <button type="button" title={state.quietModeActive?'Resume normal voice replies':'Silence spoken output while keeping chat working'} onClick={()=>session.setQuietMode(!state.quietModeActive)}>{state.quietModeActive?'Resume':'Quiet mode'}</button>
                <button type="button" title="Open Session & PC Controls panel" onClick={()=>goTab('Controls')}>Session controls</button>
              <button type="button" title="Open PC Action Activity log" onClick={()=>goTab('Activity')}>Activity</button>
              <button type="button" title="Open Skill & Recall Results" onClick={()=>goTab('Results')}>Results</button>
                <button type="button" title={config.captionsEnabled?'Hide on-stage captions':'Show on-stage captions'} onClick={()=>setConfig({...config,captionsEnabled:!config.captionsEnabled})}>{config.captionsEnabled?'Hide captions':'Show captions'}</button>
                {!isBusy && <button type="button" title="Test local microphone level without connecting" onClick={handleStartMicTest}>Test mic</button>}
                <button type="button" title="Expand Naina into full-screen focus view" className="tn-focus" onClick={()=>setFocused(true)}>Focus mode</button>
              </div>
            </details>
          </div>
        </div> : <Controls
          shortcuts={!desktopStatus.compact && !isFloating && !focused ? <div className="tn-shortcuts">
            <button type="button" title="Apps & Windows" aria-label="Open Apps & Windows" onClick={()=>pickNav('Apps & Windows')}><Icon name="pc"/></button>
            <button type="button" title="Screen vision (no silent capture)" aria-label="Open screen sharing" onClick={()=>pickNav('Screen Vision')}><Icon name="camera"/></button>
            <button type="button" title="Message Naina" aria-label="Type a message" onClick={()=>pickNav('Conversations')}><Icon name="keyboard"/></button>
            <button type="button" title={state.outputMuted ? 'Unmute speaker' : 'Mute speaker'} aria-label={state.outputMuted ? 'Unmute speaker' : 'Mute speaker'} aria-pressed={state.outputMuted} onClick={()=>session.setOutputMuted(!state.outputMuted)}><Icon name="speaker"/></button>
          </div> : null}
          status={state.status}
          muted={state.muted}
          outputMuted={state.outputMuted}
          quietModeActive={state.quietModeActive}
          pushToTalkEnabled={wakeSnapshot.settings.pushToTalkEnabled}
          pushToTalkActive={wakeSnapshot.pushToTalkActive}
          onStart={handleStart}
          onEnd={handleEnd}
          onToggleMute={handleToggleMute}
          onToggleOutputMute={() => session.setOutputMuted(!state.outputMuted)}
          onToggleQuietMode={() => session.setQuietMode(!state.quietModeActive)}
          onStartMicTest={handleStartMicTest}
          onStopMicTest={handleEnd}
          onPushToTalkStart={handlePushToTalkStart}
          onPushToTalkEnd={handlePushToTalkEnd}
        />}
        {state.quietModeActive && (
          <QuietModeBanner
            muted={state.muted}
            onResume={() => session.setQuietMode(false)}
          />
        )}
      </Companion>

      <aside className="panel" aria-label={tab} data-tab={tab}>
        <div className="pane-heading"><strong>{tab==='History'?'Conversations':tab==='Controls'?'Session':tab}</strong>
          <button className="tn-dismiss" aria-label="Close panel" onClick={()=>pickNav("Home")}><Icon name="close"/></button>
        </div>
        {tab==='History' && <div className="tn-history min-h-0 flex-1 overflow-hidden">
          <ConversationsPanel
            isDesktop={desktopStatus.isDesktop}
            activeConversationId={activeConversationId}
            onRestoreConversation={(restored) => {
              setActiveConversationId(restored.conversationId);
              setActiveConversationHasMore(Boolean(restored.hasMore));
              session.state.hydratePersistedCaptions(restored.messages);
              goTab('Transcript');
            }}
            onStartNewChat={(created) => {
              setActiveConversationId(created.conversationId);
              setActiveConversationHasMore(false);
              session.clearCaptions();
              pickNav('Home');
            }}
            onClose={() => pickNav('Home')}
          />
        </div>}
        {(tab==='Transcript'||tab==='Results') && <section className="reading-view">
          {state.memoryNotice && (
            <div
              role="status"
              data-testid="memory-chat-receipt"
              className="mx-2 mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/40 bg-inset px-2.5 py-1.5 text-xs text-ink shrink-0"
            >
              <div className="flex flex-col gap-0.5 min-w-0">
                <span>{state.memoryNotice}</span>
                {state.memoryNoticeMeta?.relPath && (
                  <span data-testid="memory-chat-relpath" className="text-[10px] text-soft break-all">
                    Path: Naina Brain/{state.memoryNoticeMeta.relPath}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                {state.memoryUndoToken && (
                  <button
                    type="button"
                    data-testid="memory-chat-undo-btn"
                    onClick={() => session.undoLastMemorySave(state.memoryUndoToken ?? undefined)}
                    className="rounded border border-accent bg-surface px-2 py-0.5 text-[11px] font-medium text-ink"
                  >
                    Undo
                  </button>
                )}
                {state.memoryNoticeMeta?.canOpenNote && state.memoryNoticeMeta.memoryId && (
                  <>
                    <button
                      type="button"
                      data-testid="memory-chat-open-note-btn"
                      onClick={() => {
                        if (state.memoryNoticeMeta?.memoryId) {
                          void desktopBridge.memory.openNote(state.memoryNoticeMeta.memoryId, 'obsidian');
                        }
                      }}
                      className="rounded border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-ink"
                    >
                      Open note
                    </button>
                    <button
                      type="button"
                      data-testid="memory-chat-reveal-note-btn"
                      onClick={() => {
                        if (state.memoryNoticeMeta?.memoryId) {
                          void desktopBridge.memory.openNote(state.memoryNoticeMeta.memoryId, 'reveal');
                        }
                      }}
                      className="rounded border border-line bg-surface px-2 py-0.5 text-[11px] font-medium text-ink"
                    >
                      Reveal
                    </button>
                  </>
                )}
                {state.memoryNoticeMeta?.canExportToVault && state.memoryNoticeMeta.memoryId && (
                  <button
                    type="button"
                    data-testid="memory-chat-export-btn"
                    onClick={() => {
                      const mid = state.memoryNoticeMeta?.memoryId;
                      if (!mid) return;
                      void desktopBridge.memory.exportItem(mid, false).then((res) => {
                        if (res.ok) {
                          session.state.setMemoryNotice('Naina Brain mein note verify ho gaya.', null, {
                            memoryId: mid,
                            canOpenNote: Boolean(res.diskConfirmed),
                          });
                        } else {
                          session.state.setMemoryNotice(String(res.error || 'Export failed.'), null, null);
                        }
                      });
                    }}
                    className="rounded border border-accent bg-surface px-2 py-0.5 text-[11px] font-medium text-ink"
                  >
                    Export to Obsidian
                  </button>
                )}
                {state.memoryNoticeMeta?.canConnectVault && (
                  <button
                    type="button"
                    data-testid="memory-chat-connect-btn"
                    onClick={() => openSettings('privacy')}
                    className="rounded border border-accent bg-surface px-2 py-0.5 text-[11px] font-medium text-ink"
                  >
                    Connect vault
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => session.state.setMemoryNotice(null, null)}
                  className="text-[11px] text-soft underline"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}
          <div>
            {tab==='Transcript' && activeConversationHasMore && activeConversationId && (
              <div className="px-2 pt-2 flex justify-center">
                <button
                  type="button"
                  data-testid="conversations-load-older-btn"
                  onClick={() => {
                    void desktopBridge.conversations
                      .getMessages(activeConversationId, { limit: 500 })
                      .then((res) => {
                        if (Array.isArray(res.messages)) {
                          const rows = res.messages as Array<Record<string, unknown>>;
                          setActiveConversationHasMore(Boolean(res.hasMore));
                          session.state.hydratePersistedCaptions(
                            rows.map((row, idx) => ({
                              id: String(row.id || `hist-${idx}`),
                              speaker: row.role === 'user' ? 'user' : 'naina',
                              text: String(row.content || ''),
                              timestamp: Number(row.createdAt || Date.now()),
                              final: row.completionState !== 'streaming',
                              ...(row.requestId ? { requestId: String(row.requestId) } : {}),
                              ...(row.logicalTurnId ? { turnKey: String(row.logicalTurnId) } : {}),
                              kind: 'chat',
                            }))
                          );
                        }
                      });
                  }}
                  className="rounded border border-line bg-surface px-2.5 py-1 text-[11px] text-soft hover:text-ink"
                >
                  Load earlier messages
                </button>
              </div>
            )}
            {tab==='Results' && (state.creativeJobs?.length ?? 0) > 0 && (
              <div className="shrink-0 px-2 pt-2 pb-1 flex flex-col gap-2" data-testid="creative-result-viewer">
                {(state.creativeJobs || []).map((job, idx) => (
                  <div key={job.jobId || `creative-${idx}`} className="rounded-xl border border-line bg-surface p-3 text-xs space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-ink">
                        Creative {job.kind || 'generation'} · {job.status || 'queued'}
                        {typeof job.progress === 'number' ? ` (${job.progress}%)` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => session.state.dismissCreativeJob(job.jobId || idx)}
                        className="rounded border border-line px-2 py-0.5 text-[10px] text-soft hover:text-ink"
                      >
                        Dismiss
                      </button>
                    </div>
                    {Array.isArray(job.assets) && job.assets.length > 0 && (
                      <div className="flex flex-wrap gap-2">
                        {job.assets.map((asset, aIdx) => {
                          const url = typeof asset === 'string' ? asset : asset?.url;
                          return url ? (
                            <a
                              key={aIdx}
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="underline text-accent text-[11px]"
                            >
                              View / Download Asset {aIdx + 1}
                            </a>
                          ) : null;
                        })}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
            {tab==='Results' && state.skillResults.length > 0 && (
              <div className="shrink-0 px-2 pt-2 pb-1 flex flex-col gap-2" data-testid="chat-skill-results">
                {state.skillResults.map((res, idx) => (
                  <SkillResultCard
                    key={res.resultId || `${res.skillId}-${idx}`}
                    result={res}
                    onQuizAction={(answer, action) => {
                      void desktopBridge.skills.answerQuiz({ sessionId: 'typed', answer, action }).then((next) => {
                        session.state.replaceSkillResult('study-quiz', next);
                      });
                    }}
                    onRestartQuiz={() => {
                      void desktopBridge.skills.query('/skill study-quiz start', 'typed').then((next) => {
                        session.state.replaceSkillResult('study-quiz', next);
                      });
                    }}
                    onPreviewSave={(rid) => desktopBridge.skills.previewSaveToMemory(rid)}
                    onConfirmSave={async (rid) => {
                      const out = await desktopBridge.skills.confirmSaveToMemory(rid);
                      if (out.ok && desktopBridge.hasDesktopMemory()) {
                        const st = await desktopBridge.memory.getState();
                        if (st.ok && st.state) session.state.setMemoryState(st.state);
                      }
                      return out;
                    }}
                    onDismiss={() => session.state.dismissSkillResult(res.resultId || idx)}
                  />
                ))}
              </div>
            )}
            {tab==='Transcript' && state.captions.map(entry=><p key={entry.id}><strong>{entry.speaker==='user'?'You':'Naina'}</strong> {entry.text}</p>)}
          </div>
        </section>}
        {tab==='Activity' && <div className="tn-history">
          <ActionHistory items={state.actionHistory} onClear={()=>session.clearActionHistory()} />
          <button className="close-history" onClick={()=>setHistoryOpen(true)}>Expand activity</button>
        </div>}
        <div hidden={tab!=='Controls'} className="tn-settings">
        <header className="section-title">
          <h2>Session controls</h2>
          <button type="button" aria-label="Session settings" title="Settings" aria-expanded={settingsOpen}
            className="icon-button" onClick={() => openSettings('general')}><Icon name="settings" size={21}/></button>
        </header>
        <div className="panel-body">
          {desktopStatus.isDesktop && (
            <section className="group-box engine-box" aria-label="AI Engine">
              <h3>AI Engine</h3>
              <label className="option">
                <span className="option-text">AI Mode</span>
                <select
                  aria-label="AI Mode"
                  value={config.aiMode}
                  disabled={isBusy}
                  onChange={(e) => {
                    const aiMode = e.target.value as SessionConfig['aiMode'];
                    setConfig({ ...config, aiMode });
                    try { localStorage.setItem('naina.ai.mode', aiMode ?? 'automatic'); } catch { /* storage unavailable */ }
                  }}
                >
                  <option value="automatic">Automatic</option>
                  {!state.onlineFirst && <option value="offline">Offline</option>}
                  <option value="cloud">Cloud</option>
                </select>
              </label>
              <label className="option">
                <span className="option-text">Cloud Provider</span>
                <select
                  aria-label="Cloud Provider"
                  value={config.aiProvider || 'auto'}
                  disabled={isBusy}
                  onChange={(e) => {
                    const aiProvider = e.target.value as SessionConfig['aiProvider'];
                    setConfig({ ...config, aiProvider });
                    try { localStorage.setItem('naina.ai.provider', aiProvider ?? 'auto'); } catch { /* storage unavailable */ }
                  }}
                >
                  <option value="auto">{state.onlineFirst ? 'Auto (OpenRouter / Gemini / Gateway)' : 'Auto (Gemini / OpenRouter / Local)'}</option>
                  <option value="openrouter">OpenRouter</option>
                  <option value="gemini">Gemini Live</option>
                  <option value="meta">Meta Muse</option>
                  <option value="omniroute">OmniRoute</option>
                  <option value="gateway">Naina Cloud Gateway</option>
                </select>
              </label>
              <p role="status">
                Engine: {state.activeEngine === 'local' ? 'Local' : state.activeEngine === 'gemini' ? 'Gemini Live' : state.activeEngine === 'openrouter' ? 'OpenRouter' : state.activeEngine || 'No active session'}
                {' · '}Cloud: {state.activeEngine && state.activeEngine !== 'local' ? `Connected (${state.activeEngine})` : 'Not connected'}
                {!state.onlineFirst && (
                  <>
                    {' · '}Local model: {state.localModelStatus || 'Not checked'}
                    {' · '}Offline voice: {state.offlineVoiceReady ? 'Models detected' : 'Not ready'}
                  </>
                )}
              </p>
              <div className="engine-actions">
                <button type="button" className="icon-button" disabled={isBusy} onClick={() => {
                  goTab('Results');
                  void wakeManager.setPushToTalkActive(true).then(() => session.startConversation(configRef.current, false));
                }}>Start session</button>
                <button type="button" className="icon-button" onClick={() => {
                  void fetch('/api/openrouter/oauth/start', { method: 'POST' })
                    .then((r) => r.json())
                    .then((d) => setOpenRouterUi((u) => ({ ...u, notice: d.ok ? 'Browser opened — complete OpenRouter sign-in.' : (d.error || 'OAuth unavailable') })))
                    .catch(() => setOpenRouterUi((u) => ({ ...u, notice: 'Could not start OpenRouter OAuth.' })));
                }}>Continue with OpenRouter</button>
                <button type="button" className="icon-button" onClick={() => {
                  void Promise.all([
                    fetch('/api/openrouter/status').then((r) => r.json()),
                    fetch(`/api/openrouter/models?refresh=1&freeOnly=${openRouterUi.freeOnly ? '1' : '0'}`).then((r) => r.json()),
                  ]).then(([st, mod]) => {
                    setOpenRouterUi((u) => ({
                      ...u,
                      configured: Boolean(st?.provider?.configured),
                      freeOnly: st?.provider?.freeOnly !== false,
                      selectedModel: st?.provider?.selectedModel || u.selectedModel,
                      status: st?.provider?.status || u.status,
                      models: Array.isArray(mod?.models) && mod.models.length > 0 ? mod.models : u.models,
                      notice: mod?.ok ? `Loaded ${mod.models?.length ?? 0} OpenRouter models.` : (mod?.error || 'Refreshed status.'),
                    }));
                  }).catch(() => {});
                }}>Refresh OpenRouter</button>
              </div>
              <label className="option">
                <span className="option-text">Free models only</span>
                <input
                  type="checkbox"
                  checked={openRouterUi.freeOnly}
                  onChange={(e) => {
                    const freeOnly = e.target.checked;
                    setOpenRouterUi((u) => ({ ...u, freeOnly }));
                    void fetch('/api/openrouter/config', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ freeOnly }),
                    })
                      .then((r) => r.json())
                      .then((d) => setOpenRouterUi((u) => ({
                        ...u,
                        selectedModel: d?.provider?.selectedModel || u.selectedModel,
                        freeOnly: d?.provider?.freeOnly !== false,
                      })))
                      .catch(() => {});
                  }}
                />
              </label>
              <label className="option">
                <span className="option-text">OpenRouter Model</span>
                <select
                  aria-label="OpenRouter Model"
                  value={openRouterUi.selectedModel}
                  onChange={(e) => {
                    const selectedModel = e.target.value;
                    setOpenRouterUi((u) => ({ ...u, selectedModel }));
                    void fetch('/api/openrouter/config', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ selectedModel }),
                    }).catch(() => {});
                  }}
                >
                  {openRouterUi.models.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} {m.isFree ? '(Free)' : ''}
                    </option>
                  ))}
                </select>
              </label>
              <div className="engine-key">
                <input
                  type="password"
                  aria-label="OpenRouter API key"
                  placeholder="OpenRouter API key"
                  value={openRouterUi.keyDraft}
                  onChange={(e) => setOpenRouterUi((u) => ({ ...u, keyDraft: e.target.value }))}
                  style={{ flex: 1 }}
                />
                <button type="button" className="icon-button" onClick={() => {
                  const key = openRouterUi.keyDraft.trim();
                  if (!key) return;
                  void fetch('/api/openrouter/key', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ apiKey: key }),
                  })
                    .then((r) => r.json())
                    .then((d) => setOpenRouterUi((u) => ({
                      ...u,
                      keyDraft: '',
                      configured: Boolean(d?.provider?.configured),
                      status: d?.provider?.status || u.status,
                      notice: d.ok ? 'OpenRouter key saved via Windows DPAPI.' : (d.error || 'Key rejected.'),
                    })))
                    .catch(() => {});
                }}>Save key</button>
              </div>
              {openRouterUi.notice && <p role="note" style={{ fontSize: 12, marginTop: 4 }}>{openRouterUi.notice}</p>}
            </section>
          )}
          <div className="group-box">
            <label className="option">
              <span className="tile voice"><Icon name="wave"/></span>
              <span className="option-text">Voice</span>
              <select aria-label="Voice" disabled={isBusy} value={config.voice}
                onChange={e => setConfig({...config, voice: e.target.value as SessionConfig['voice']})}>
                {VOICES.map(voice => <option key={voice}>{voice}</option>)}
              </select>
              <Icon name="down" size={16}/>
            </label>
            <label className="option">
              <span className="tile language"><Icon name="globe"/></span>
              <span className="option-text">Language</span>
              <select aria-label="Language" disabled={isBusy} value={config.language}
                onChange={e => setConfig({...config, language: e.target.value as SessionConfig['language']})}>
                {LANGUAGES.map(lang => (
                  <option key={lang.value} value={lang.value}>
                    {lang.value === 'auto' ? 'Auto' : lang.label.replace(' primary', '')}
                  </option>
                ))}
              </select>
              <Icon name="down" size={16}/>
            </label>
          </div>

          <div className="group-box">
            {state.memoryState?.privateSession && (
              <div
                data-testid="private-session-pill"
                className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-line bg-inset px-2.5 py-1.5 text-xs text-ink"
              >
                <span>Private session active (saving &amp; recall paused)</span>
                <button
                  type="button"
                  onClick={() => {
                    void desktopBridge.memory.setPrivateSession(false);
                    session.setPrivateSession(false);
                  }}
                  className="rounded border border-line bg-surface px-2 py-0.5 text-[11px]"
                >
                  End
                </button>
              </div>
            )}
            {state.pendingMemoryProposal && (
              <div className="mb-2">
                <MemoryProposalCard
                  proposal={state.pendingMemoryProposal}
                  onConfirm={(proposalId, candidateId) =>
                    session.confirmMemoryProposal(proposalId, candidateId)
                  }
                  onCancel={(proposalId) => session.cancelMemoryProposal(proposalId)}
                />
              </div>
            )}
            {state.memoryUsed.length > 0 && (
              <div className="mb-2">
                <MemoryUsedIndicator items={state.memoryUsed} />
              </div>
            )}
            {state.proactiveSuggestion && (
              <div className="mb-2">
                <ProactiveSuggestionCard
                  suggestion={state.proactiveSuggestion}
                  onDismiss={() => {
                    if (state.proactiveSuggestion) {
                      dismissedSuggestionIdsRef.current.add(state.proactiveSuggestion.id);
                    }
                    session.state.setProactiveSuggestion(null);
                  }}
                />
              </div>
            )}
            {state.memoryNotice && (
              <div
                role="status"
                data-testid="memory-session-notice"
                className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-line bg-inset px-2.5 py-1.5 text-xs text-ink"
              >
                <span>{state.memoryNotice}</span>
                <div className="flex items-center gap-2">
                  {state.memoryUndoToken && (
                    <button
                      type="button"
                      data-testid="memory-undo-notice-btn"
                      onClick={() => session.undoLastMemorySave(state.memoryUndoToken ?? undefined)}
                      className="rounded border border-accent bg-surface px-2 py-0.5 text-[11px] font-medium text-ink"
                    >
                      Undo
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => session.state.setMemoryNotice(null, null)}
                    className="text-[11px] text-soft underline"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            )}
            <PCControlSettings
              isDesktop={desktopStatus.isDesktop}
              isLive={isLive}
              pcControlEnabled={state.pcControlEnabled}
              emergencyStopLatched={Boolean(state.emergencyStopLatched)}
              pcControlSyncStatus={state.pcControlSyncStatus}
              permissionMode={state.permissionMode}
              backendModeSynced={state.backendModeSynced}
              contextSyncState={state.contextSyncState}
              silentRetryCandidate={state.silentRetryCandidate}
              pcControlDiagnostic={state.pcControlDiagnostic}
              pcControlDiagnosticBusy={state.pcControlDiagnosticBusy}
              quickControlsEnabled={state.quickControlsEnabled}
              askBeforeOpeningApps={state.askBeforeOpeningApps}
              agentStatus={state.agentStatus}
              agentMessage={state.agentMessage}
              approvedLocations={state.approvedLocations}
              hotkeyStatus={state.hotkeyStatus}
              toolStatusMessage={state.toolStatusMessage}
              onTogglePcControl={(enabled) => {
                if (desktopStatus.isDesktop) {
                  void desktopBridge.desktopControl.setEnabled(enabled, enabled);
                }
                session.setPcControlEnabled(enabled, { explicitResume: enabled, persistPreference: true });
              }}
              onResumeControls={() => {
                if (desktopStatus.isDesktop) {
                  void desktopBridge.desktopControl.setEnabled(true, true).then((res) => {
                    if (res.ok) session.state.setDesktopControlSnapshot(res);
                  });
                }
                session.setPcControlEnabled(true, { explicitResume: true, persistPreference: true });
              }}
              onToggleQuickControls={(enabled) => session.setQuickControlsEnabled(enabled)}
              onToggleAskBeforeOpenApps={(ask) => session.setAskBeforeOpeningApps(ask)}
              onOpenPcSettings={() => openSettings('pc_control')}
              onEmergencyStop={handleEmergencyStopAll}
              onRunDiagnostic={() => session.runPcControlDiagnostic('check')}
              onTestNotepad={() => session.runPcControlDiagnostic('test_notepad')}
              onRetrySilentOpenApp={(appName, turnId) => session.retrySilentOpenApp(appName, turnId)}
            />
            <ScreenShareControls
              isLive={isLive}
              screenStatus={state.screenStatus}
              screenLabel={state.screenLabel}
              screenError={state.screenError}
              screenStats={state.screenStats}
              screenConfig={screenConfig}
              onStartShare={() => void session.startScreenShare(screenConfig)}
              onStopShare={() => session.stopScreenShare()}
              onPauseShare={() => session.pauseScreenShare()}
              onResumeShare={() => session.resumeScreenShare()}
              onChangeSource={() => void session.changeScreenSource()}
              onTogglePreview={() =>
                handleUpdateScreenConfig({ showPreview: !screenConfig.showPreview })
              }
              onUpdateScreenConfig={handleUpdateScreenConfig}
            />
          </div>

          <ScreenPreview
            stream={session.getScreenStream()}
            screenStatus={state.screenStatus}
            visible={screenConfig.showPreview}
            label={state.screenLabel}
            onHide={() => handleUpdateScreenConfig({ showPreview: false })}
          />
          <WindowCloseChoice
            prompt={state.closeChoicePrompt}
            onChoose={(appName, windowId, callId) =>
              session.selectWindowToClose(appName, windowId, callId)
            }
            onCancel={() => session.dismissCloseChoice()}
          />
          <TargetPicker
            pcControlEnabled={state.pcControlEnabled}
            isLive={isLive}
            uiControlEnabled={state.uiControlEnabled}
            uiSelectionNotice={state.uiSelectionNotice}
            eligibleWindows={state.eligibleWindows}
            selectedWindow={state.selectedTargetWindow}
            targets={state.windowTargets}
            onRefreshWindows={() => session.refreshWindows()}
            onSelectWindow={(win) => session.selectTargetWindow(win.app, win.title, win.window_id)}
            onClearWindow={() => session.clearTargetWindow()}
          />
          {state.taskSteps.length > 0 && (
            <section
              aria-label="Current task progress"
              data-testid="task-progress-panel"
              className="w-full rounded-2xl border border-line bg-surface p-3.5 shadow-xs"
            >
              <div className="mb-2 flex items-center justify-between gap-2">
                <h2 className="text-xs font-semibold tracking-wide text-soft uppercase">
                  Current task progress
                </h2>
                {taskRunning && (
                  <button
                    type="button"
                    data-testid="panel-cancel-task"
                    onClick={handleCancelTask}
                    className="rounded bg-[#9e2a2b] px-2 py-0.5 text-[10px] font-semibold text-white"
                  >
                    Cancel task
                  </button>
                )}
              </div>
              <ul className="space-y-1 text-xs">
                {state.taskSteps.map((step) => (
                  <li key={step.id} className="flex items-center justify-between gap-2">
                    <span className="text-ink">{step.label}</span>
                    <span className="shrink-0 whitespace-nowrap rounded-full bg-raised px-2 py-0.5 text-[10px] font-semibold uppercase text-accent">
                      {step.status.replace(/_/g, ' ')}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          {desktopStatus.isDesktop && (
            <FilesScopeCard
              scopeState={fileScopeState}
              service={fileScopeService}
              onOpenFullTools={() => {
                setAutoExpandFiles(true);
                openSettings('files');
              }}
            />
          )}
        </div>
        <footer>
          <AgentStatus
            agentStatus={state.agentStatus}
            agentMessage={state.agentMessage}
            pcControlEnabled={state.pcControlEnabled}
            uiControlEnabled={state.uiControlEnabled}
            selectedTargetWindow={state.selectedTargetWindow}
            toolState={state.toolState}
            toolStatusMessage={state.toolStatusMessage}
          />
          {state.lastLatencyMs !== null && (
            <small data-testid="latency-readout">{state.lastLatencyMs} ms</small>
          )}
          <button type="button" onClick={() => setHistoryOpen(true)}>
            <Icon name="history" size={17}/>Activity
          </button>
        </footer>
        </div>
      </aside>

      {settingsOpen && (
        <Modal
          label="Settings"
          className="tn-settings-dialog"
          onDismiss={() => {
            setSettingsOpen(false);
            setHighlightMemoryReview(false);
            setAutoExpandFiles(false);
          }}
        >
          {modalSafety}
          <Settings
            open={settingsOpen}
            initialSection={settingsSection}
            disabled={isBusy}
            isLive={isLive}
            agentStatus={state.agentStatus}
            agentMessage={state.agentMessage}
            hotkeyStatus={state.hotkeyStatus}
            config={config}
            screenConfig={screenConfig}
            characterSettings={characterSettings}
            characterV2Settings={characterV2Settings}
            previewCharacterState={previewCharacterState}
            avatar3dError={avatar3dError}
            previewExpression={previewExpression}
            memoryState={state.memoryState}
            highlightMemoryReview={highlightMemoryReview}
            wakeSnapshot={wakeSnapshot}
            isDesktop={desktopStatus.isDesktop}
            fileScopeService={fileScopeService}
            fileScopeState={fileScopeState}
            autoExpandFiles={autoExpandFiles}
            onTrySkillExample={(exampleText) => {
              setSettingsOpen(false);
              goTab('Results');
              void desktopBridge.skills.query(exampleText, 'typed').then((out) => {
                if (out?.handled && out.kind !== 'open_catalog') {
                  session.state.pushSkillResult(out);
                }
              });
            }}
            screenStatus={state.screenStatus}
            screenLabel={state.screenLabel}
            browserService={browserScopeService}
            browserState={browserScopeState}
            routineTemplates={routineTemplates}
            activeTaskPlan={activeTaskPlan}
            activeTaskResult={activeTaskResult}
            taskRunning={taskRunning}
            pcControlEnabled={state.pcControlEnabled}
            pcControlSyncStatus={state.pcControlSyncStatus}
            permissionMode={state.permissionMode}
            askBeforeOpeningApps={state.askBeforeOpeningApps}
            quickControlsPreference={state.quickControlsPreference}
            backendModeSynced={state.backendModeSynced}
            installedApps={state.installedApps.length > 0 ? state.installedApps : installedAppsFallback}
            installedAppsBusy={installedAppsBusy}
            onRefreshInstalledApps={() => void refreshInstalledApps(true)}
            pcControlDiagnostic={state.pcControlDiagnostic}
            pcControlDiagnosticBusy={state.pcControlDiagnosticBusy}
            contextSyncLabel={
              state.contextSyncState
                ? state.contextSyncState.status === 'sent_unconfirmed'
                  ? 'Sent (unconfirmed by live provider)'
                  : state.contextSyncState.status === 'failed'
                    ? `Failed (${state.contextSyncState.reasonCode})`
                    : state.contextSyncState.status === 'unsupported'
                      ? `Unsupported (${state.contextSyncState.reasonCode})`
                      : 'Idle'
                : null
            }
            onTogglePcControl={(enabled) => {
              if (desktopStatus.isDesktop) {
                void desktopBridge.desktopControl.setEnabled(enabled, enabled).then((res) => {
                  if (res.ok) session.state.setDesktopControlSnapshot(res);
                });
              }
              session.setPcControlEnabled(enabled, { explicitResume: enabled, persistPreference: true });
            }}
            onChangePermissionMode={(mode) => session.setPermissionMode(mode)}
            onToggleAskBeforeOpenApps={(ask) => session.setAskBeforeOpeningApps(ask)}
            onToggleQuickControls={(enabled) => session.setQuickControlsEnabled(enabled)}
            onRunDiagnostic={() => session.runPcControlDiagnostic('check')}
            onTestNotepad={() => session.runPcControlDiagnostic('test_notepad')}
            onUpdateRoutineTemplates={handleUpdateRoutineTemplates}
            onResetRoutineTemplates={handleResetRoutineTemplates}
            onPreviewRoutine={handlePreviewRoutine}
            onRunRoutine={(p) => void handleRunRoutine(p)}
            onCancelTask={handleCancelTask}
            onDismissTaskPreview={() => {
              setActiveTaskPlan(null);
              setActiveTaskResult(null);
            }}
            onStopScreenShare={() => session.stopScreenShare()}
            onEmergencyStop={handleEmergencyStopAll}
            serverHasEnvKey={serverHasEnvKey}
            secretStatus={secretStatus}
            onSecretStatusChange={(sec) => {
              setSecretStatus(sec);
              setServerHasEnvKey(sec.hasSavedKey || sec.source === 'env');
            }}
            onWakeSettingsChange={handleWakeSettingsChange}
            onWakeStopCompletely={handleWakeStopCompletely}
            onWakeResetTestCount={() => wakeManager.resetLocalTestCounter()}
            floatingState={desktopStatus.floatingState}
            isFloating={desktopStatus.floating}
            onToggleFloating={(f) => void desktopBridge.floating.setMode(f)}
            onFloatingSizeChange={(s) => void desktopBridge.floating.setSizePreset(s)}
            onFloatingCornerChange={(c) => void desktopBridge.floating.snapCorner(c)}
            onFloatingOptionsChange={(p) => void desktopBridge.floating.updateOptions(p)}
            onChange={setConfig}
            activeEngine={state.activeEngine}
            onlineFirst={state.onlineFirst}
            localModelStatus={state.localModelStatus}
            offlineVoiceReady={state.offlineVoiceReady}
            onScreenConfigChange={handleUpdateScreenConfig}
            onCharacterSettingsChange={handleUpdateCharacterSettings}
            onCharacterV2SettingsChange={handleUpdateCharacterV2Settings}
            onPreviewCharacterState={setPreviewCharacterState}
            onRetry3DAvatar={handleRetry3DAvatar}
            onPreviewExpression={handlePreviewExpression}
            onSyncMemoryState={(nextMem) => session.state.setMemoryState(nextMem)}
            onTogglePrivateSession={(enabled) => session.setPrivateSession(enabled)}
            onStartCleanSession={() => void session.startCleanSession(config)}
            onClose={() => {
              setSettingsOpen(false);
              setHighlightMemoryReview(false);
              setAutoExpandFiles(false);
            }}
          />
        </Modal>
      )}
      {historyOpen && (
        <Modal label="Activity" onDismiss={() => setHistoryOpen(false)}>
          {modalSafety}
          <ActionHistory items={state.actionHistory} onClear={() => session.clearActionHistory()} />
          <button type="button" className="close-history" onClick={() => setHistoryOpen(false)}>Close</button>
        </Modal>
      )}
      {pending && (
        <Modal key={pending.callId} label="Permission required"
          onDismiss={() => session.respondToToolApproval(pending.callId, pending.token, 'cancel')}>
          {sharing && <div className="modal-safety">{modalShareStop}</div>}
          <ActionConfirmation
            queue={state.approvalQueue}
            onAllowOnce={(callId, token) =>
              session.respondToToolApproval(callId, token, 'allow_once')
            }
            onCancel={(callId, token) =>
              session.respondToToolApproval(callId, token, 'cancel')
            }
            onEmergencyStop={handleEmergencyStopAll}
          />
        </Modal>
      )}
    </main>
  );
}

export default App;

