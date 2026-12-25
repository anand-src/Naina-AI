import { useEffect, useRef, useState } from 'react';
import { ActionConfirmation } from './components/ActionConfirmation';
import { ActionHistory } from './components/ActionHistory';
import { AgentStatus } from './components/AgentStatus';
import { Controls } from './components/Controls';
import { PCControlSettings } from './components/PCControlSettings';
import { ScreenPreview } from './components/ScreenPreview';
import { ScreenShareControls } from './components/ScreenShareControls';
import { Settings, LANGUAGES, VOICES } from './components/Settings';
import { TargetPicker } from './components/TargetPicker';
import {
  MemoryLocalRecallCard,
  MemoryProposalCard,
  MemoryUsedIndicator,
  ProactiveSuggestionCard,
  QuietModeBanner,
} from './components/MemoryWidgets';
import { Companion, type CompanionImportedAvatar } from './components/Companion';
import { Captions } from './components/Captions';
import { Icon } from './components/Icon';
import { Modal } from './components/Modal';
import { LiveSession } from './LiveSession';
import {
  BROWSER_FALLBACK_STATUS,
  desktopBridge,
  type DesktopStatus,
} from './desktop/desktopBridge';
import type { AvatarCatalogState, DesktopSecretStatus } from '../electron/types';
import {
  loadCharacterSettings,
  saveCharacterSettings,
  type CharacterSettings,
} from './motion/animationController';
import {
  EXPRESSION_PRESETS,
  resolveExpressionPriority,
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
  const [config, setConfig] = useState<SessionConfig>(DEFAULT_CONFIG);
  const [screenConfig, setScreenConfig] =
    useState<ScreenShareConfig>(DEFAULT_SCREEN_CONFIG);
  const [focused, setFocused] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [serverHasEnvKey, setServerHasEnvKey] = useState<boolean | null>(null);
  const [desktopStatus, setDesktopStatus] = useState<DesktopStatus>(BROWSER_FALLBACK_STATUS);
  const [characterSettings, setCharacterSettings] = useState<CharacterSettings>(() =>
    loadCharacterSettings()
  );
  const [previewExpression, setPreviewExpression] = useState<ExpressionState | null>(() => {
    if (typeof window === 'undefined') return null;
    const raw = new URLSearchParams(window.location.search).get('previewExpression');
    return raw && raw in EXPRESSION_PRESETS ? (raw as ExpressionState) : null;
  });
  const [contextualReaction, setContextualReaction] = useState<ExpressionState | null>(null);
  const [gestureSignal, setGestureSignal] = useState<{ id: number; name: Gesture } | null>(null);
  const [isIdleInactive, setIsIdleInactive] = useState(false);
  const [emergencyStoppedFlag, setEmergencyStoppedFlag] = useState(false);
  const [wasInterrupted, setWasInterrupted] = useState(false);
  const [highlightMemoryReview, setHighlightMemoryReview] = useState(false);
  const [avatar3dError, setAvatar3dError] = useState<string | null>(null);
  const [avatar3dRetryNonce, setAvatar3dRetryNonce] = useState(0);
  const [avatar3dAvailable, setAvatar3dAvailable] = useState(true);
  const [portraitAvailable, setPortraitAvailable] = useState(true);
  const [avatarCatalog, setAvatarCatalog] = useState<AvatarCatalogState | null>(null);
  const [previewAvatarId, setPreviewAvatarId] = useState<string | null>(null);
  const [explicitVoiceOrb, setExplicitVoiceOrb] = useState(false);
  const [importedAvatar, setImportedAvatar] = useState<CompanionImportedAvatar | null>(null);
  const [secretStatus, setSecretStatus] = useState<DesktopSecretStatus | null>(null);
  const avatar3dConfirmedRef = useRef(characterSettings.avatarStyle === '3d');
  const characterSettingsRef = useRef(characterSettings);
  characterSettingsRef.current = characterSettings;

  const prevStatusRef = useRef<SessionStatus>(state.status);
  const lastCaptionIdRef = useRef<string | null>(null);
  const lastHistoryIdRef = useRef<string | null>(null);
  const lastReviewReqRef = useRef<number | null>(null);
  const proactiveCountRef = useRef(0);
  const lastProactiveShownAtRef = useRef(0);
  const dismissedSuggestionIdsRef = useRef<Set<string>>(new Set());
  const gestureCounterRef = useRef(1);
  const reactionTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const triggerReaction = (expr: ExpressionState, durationMs: number, gesture?: Gesture) => {
    if (reactionTimerRef.current) {
      clearTimeout(reactionTimerRef.current);
      reactionTimerRef.current = null;
    }
    setContextualReaction(expr);
    if (gesture) {
      const nextId = gestureCounterRef.current++;
      setGestureSignal({ id: nextId, name: gesture });
    }
    reactionTimerRef.current = setTimeout(() => {
      setContextualReaction(null);
      reactionTimerRef.current = null;
    }, durationMs);
  };

  useEffect(() => {
    const unsubscribe = session.state.subscribe(setState);
    const detachUnload = session.attachUnloadHandlers();

    void desktopBridge.getStatus().then((snap) => {
      setDesktopStatus(snap);
    });
    const unsubscribeDesktopStatus = desktopBridge.onStatusChanged((snap) => {
      setDesktopStatus(snap);
      if (snap.isDesktop) {
        session.state.setAgentStatus(snap.agent.status, snap.agent.message);
      }
    });
    const unsubscribeRevoke = desktopBridge.onRevokeSession(() => {
      session.stopScreenShare();
      session.clearTargetWindow();
      session.setPcControlEnabled(false);
      void session.end();
    });

    if (desktopBridge.hasDesktopMemory()) {
      void desktopBridge.memory.getState().then((res) => {
        if (res.ok && res.state) {
          session.state.setMemoryState(res.state);
        }
      });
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

    let unsubscribeAvatars = () => {};
    if (desktopBridge.hasDesktopAvatars()) {
      void desktopBridge.avatar.getCatalog().then((cat) => {
        setAvatarCatalog(cat);
      });
      unsubscribeAvatars = desktopBridge.avatar.onChanged((cat) => {
        setAvatarCatalog(cat);
      });
    }

    fetch('/api/health')
      .then((res) => (res.ok ? res.json() : null))
      .then(
        (
          data: {
            hasEnvKey?: boolean;
            avatar3dAvailable?: boolean;
            portraitAvailable?: boolean;
            agent?: {
              status?: AgentStatusType;
              message?: string;
              approvedLocations?: Record<string, string>;
              hotkey?: HotkeyStatus;
            };
          } | null
        ) => {
          if (data && typeof data.hasEnvKey === 'boolean') {
            setServerHasEnvKey(data.hasEnvKey);
          }
          if (data && typeof data.avatar3dAvailable === 'boolean') {
            setAvatar3dAvailable(data.avatar3dAvailable);
          }
          if (data && typeof data.portraitAvailable === 'boolean') {
            setPortraitAvailable(data.portraitAvailable);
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
      unsubscribeDesktopStatus();
      unsubscribeRevoke();
      unsubscribeMemoryChanged();
      unsubscribeSecrets();
      unsubscribeAvatars();
      detachUnload();
      if (reactionTimerRef.current) {
        clearTimeout(reactionTimerRef.current);
      }
      if (!injectedSession) {
        session.dispose();
      }
    };
  }, [session, injectedSession]);

  // Idle inactivity timer (25s disconnected/quiet -> calmer idle expression)
  useEffect(() => {
    if (state.status !== 'disconnected') {
      setIsIdleInactive(false);
      return;
    }
    const timer = setTimeout(() => {
      setIsIdleInactive(true);
    }, 25_000);
    return () => clearTimeout(timer);
  }, [state.status, state.captions.length, state.actionHistory.length, previewExpression]);

  // Barge-in & session status expression tracking
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = state.status;
    if (prev === 'speaking' && state.status === 'listening') {
      setWasInterrupted(true);
      setContextualReaction(null);
      const id = setTimeout(() => setWasInterrupted(false), 1200);
      return () => clearTimeout(id);
    }
    if (state.status === 'listening' || state.status === 'speaking') {
      setEmergencyStoppedFlag(false);
    }
  }, [state.status]);

  // React smoothly to finalized/live conversation transcripts
  useEffect(() => {
    const latestCaption = state.captions[state.captions.length - 1];
    if (!latestCaption || latestCaption.id === lastCaptionIdRef.current) return;
    lastCaptionIdRef.current = latestCaption.id;
    const suggestion = analyzeUtteranceForExpression(latestCaption.text, latestCaption.speaker);
    if (suggestion) {
      triggerReaction(suggestion.expression, suggestion.durationMs, suggestion.gesture);
    }
  }, [state.captions]);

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

  // Resolve imported local 2D / 3D / VoiceOrb asset Blob URLs cleanly from Electron userData
  useEffect(() => {
    if (!desktopBridge.hasDesktopAvatars() || !avatarCatalog) {
      setImportedAvatar(null);
      return;
    }

    const effectiveId = previewAvatarId ?? avatarCatalog.activeId;
    const item = avatarCatalog.items.find((i) => i.id === effectiveId);
    if (!item || item.kind === 'voiceorb') {
      if (previewAvatarId === 'voiceorb' || explicitVoiceOrb) {
        setImportedAvatar({ id: 'voiceorb', kind: 'voiceorb', name: 'VoiceOrb' });
      } else {
        setImportedAvatar(null);
      }
      return;
    }

    let active = true;
    const createdUrls: string[] = [];

    void (async () => {
      try {
        if (item.kind === '3d') {
          const res = await desktopBridge.avatar.readAsset(item.id, 'glb');
          if (!active) return;
          if (!res.ok || !res.bytes) {
            throw new Error(res.error || 'Imported 3D GLB file could not be read.');
          }
          const copy = new Uint8Array(res.bytes.byteLength);
          copy.set(res.bytes);
          const glbUrl = URL.createObjectURL(new Blob([copy], { type: res.mimeType || 'model/gltf-binary' }));
          createdUrls.push(glbUrl);
          setImportedAvatar({
            id: item.id,
            kind: '3d',
            name: item.name,
            glbUrl,
          });
          setAvatar3dError(null);
          return;
        }

        const roles: Array<'face' | 'hands' | 'room'> = ['face', 'hands', 'room'];
        const results = await Promise.all(roles.map((r) => desktopBridge.avatar.readAsset(item.id, r)));
        if (!active) return;
        const blobs = results.map((res, idx) => {
          if (!res.ok || !res.bytes) {
            throw new Error(res.error || `Missing 2D layer (${roles[idx]}).`);
          }
          const copy = new Uint8Array(res.bytes.byteLength);
          copy.set(res.bytes);
          const url = URL.createObjectURL(new Blob([copy], { type: res.mimeType || 'image/png' }));
          createdUrls.push(url);
          return url;
        });

        setImportedAvatar({
          id: item.id,
          kind: '2d',
          name: item.name,
          classicUrls: {
            face: blobs[0],
            hands: blobs[1],
            room: blobs[2],
          },
        });
        setAvatar3dError(null);
      } catch (err) {
        if (!active) return;
        const msg = err instanceof Error ? err.message : 'Imported character assets missing or corrupted.';
        setAvatar3dError(msg);
        setPreviewAvatarId(null);
        setImportedAvatar(null);
        if (!previewAvatarId) {
          void desktopBridge.avatar.restoreDefault().then((catRes) => {
            setAvatarCatalog(catRes.catalog);
          });
        }
      }
    })();

    return () => {
      active = false;
      for (const u of createdUrls) {
        URL.revokeObjectURL(u);
      }
    };
  }, [avatarCatalog, previewAvatarId, explicitVoiceOrb]);

  const handle3DAvatarThumbnail = (avatarId: string, dataUrl: string) => {
    if (!desktopBridge.hasDesktopAvatars()) return;
    const item = avatarCatalog?.items.find((i) => i.id === avatarId);
    if (!item || item.builtin || item.thumbnailDataUrl) return;
    void desktopBridge.avatar.saveThumbnail(avatarId, dataUrl).then((res) => {
      if (res.ok) setAvatarCatalog(res.catalog);
    });
  };

  const handleUpdateCharacterSettings = (next: CharacterSettings) => {
    setExplicitVoiceOrb(false);
    setCharacterSettings(next);
    if (next.avatarStyle === '2d') {
      avatar3dConfirmedRef.current = false;
      setAvatar3dError(null);
      saveCharacterSettings(next);
    } else if (avatar3dConfirmedRef.current) {
      setAvatar3dError(null);
      saveCharacterSettings(next);
    } else {
      // Hold off persisting '3d' until the first 3D frame renders cleanly
      setAvatar3dError(null);
      saveCharacterSettings({ ...next, avatarStyle: '2d' });
    }
  };

  const handle3DAvatarFirstRender = () => {
    avatar3dConfirmedRef.current = true;
    setAvatar3dError(null);
    const cur = characterSettingsRef.current;
    if (cur.avatarStyle === '3d') {
      saveCharacterSettings(cur);
    }
  };

  const handle3DAvatarFailure = (reason: string) => {
    avatar3dConfirmedRef.current = false;
    setAvatar3dError(reason);
    if (importedAvatar?.kind === '3d') {
      setPreviewAvatarId(null);
      setImportedAvatar(null);
      if (desktopBridge.hasDesktopAvatars()) {
        void desktopBridge.avatar.restoreDefault().then((res) => {
          setAvatarCatalog(res.catalog);
        });
      }
      return;
    }
    setCharacterSettings((prev) => {
      const reverted: CharacterSettings = { ...prev, avatarStyle: '2d' };
      saveCharacterSettings(reverted);
      return reverted;
    });
  };

  const handleRetry3DAvatar = () => {
    avatar3dConfirmedRef.current = false;
    setAvatar3dError(null);
    setAvatar3dRetryNonce((n) => n + 1);
    setCharacterSettings((prev) => ({ ...prev, avatarStyle: '3d' }));
  };

  const handlePreviewExpression = (expr: ExpressionState | null) => {
    setPreviewExpression(expr);
    if (expr === 'greeting') {
      const nextId = gestureCounterRef.current++;
      setGestureSignal({ id: nextId, name: 'wave' });
    } else if (expr === 'playful') {
      const nextId = gestureCounterRef.current++;
      setGestureSignal({ id: nextId, name: 'wink' });
    }
  };

  // Open local memory review UI when user explicitly asks ("Mere baare mein kya yaad hai?")
  useEffect(() => {
    if (
      state.memoryReviewRequestedAt &&
      state.memoryReviewRequestedAt !== lastReviewReqRef.current
    ) {
      lastReviewReqRef.current = state.memoryReviewRequestedAt;
      setHighlightMemoryReview(true);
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
    if (desktopStatus.isDesktop && desktopStatus.compact && state.approvalQueue.length > 0) {
      void desktopBridge.setCompact(false);
    }
  }, [desktopStatus.isDesktop, desktopStatus.compact, state.approvalQueue.length]);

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

  const handleStart = () => {
    void session.startConversation(config);
  };

  const handleEnd = () => {
    void session.end();
  };

  const handleToggleMute = () => {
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
  const openSettings = () => setSettingsOpen(true);

  const handleEmergencyStopAll = () => {
    setEmergencyStoppedFlag(true);
    setContextualReaction(null);
    session.triggerEmergencyStop();
    if (desktopStatus.isDesktop) {
      void desktopBridge.emergencyStop();
    }
  };

  const resolvedExpression = resolveExpressionPriority({
    previewExpression,
    hasCriticalError: Boolean(state.error),
    emergencyStopped: emergencyStoppedFlag,
    isMuted: state.muted,
    interrupted: wasInterrupted,
    sessionStatus: state.status,
    pendingApprovalCount: state.approvalQueue.length,
    isExecutingTool: Boolean(state.executingCallId),
    contextualReaction,
    speakingEmotion: contextualReaction,
    isIdleInactive,
  });

  const handleHideToTray = () => {
    session.stopScreenShare();
    session.clearTargetWindow();
    session.setPcControlEnabled(false);
    void session.end().finally(() => {
      void desktopBridge.hideToTray();
    });
  };

  const desktopToolbar = desktopStatus.isDesktop ? (
    <>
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

  const workspaceClass = [
    'workspace',
    focused ? 'focused' : '',
    desktopStatus.isDesktop && desktopStatus.compact ? 'desktop-compact' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <main className={workspaceClass}>
      {(sharing || state.pcControlEnabled || state.executingCallId) && (
        <div className="safety">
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
      <Companion state={state} statusText={statusText} focused={focused} readMouth={session.readMouth}
        expression={resolvedExpression} gestureSignal={gestureSignal} characterSettings={characterSettings}
        avatar3dAvailable={avatar3dAvailable}
        portraitAvailable={portraitAvailable}
        importedAvatar={importedAvatar}
        avatar3dRetryNonce={avatar3dRetryNonce}
        on3DAvatarFirstRender={handle3DAvatarFirstRender}
        on3DAvatarThumbnail={handle3DAvatarThumbnail}
        on3DAvatarFailure={handle3DAvatarFailure}
        desktopToolbar={desktopToolbar}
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
              <button type="button" onClick={openSettings}>Open settings</button>
            )}
          </div>
        )}
        <Controls
          status={state.status}
          muted={state.muted}
          quietModeActive={state.quietModeActive}
          onStart={handleStart}
          onEnd={handleEnd}
          onToggleMute={handleToggleMute}
          onToggleQuietMode={() => session.setQuietMode(!state.quietModeActive)}
          onStartMicTest={handleStartMicTest}
          onStopMicTest={handleEnd}
        />
        {state.quietModeActive && (
          <QuietModeBanner
            muted={state.muted}
            onResume={() => session.setQuietMode(false)}
          />
        )}
      </Companion>

      <aside className="panel" aria-label="Session controls">
        <header className="section-title">
          <h2>Session controls</h2>
          <button type="button" aria-label="Settings" title="Settings" aria-expanded={settingsOpen}
            className="icon-button" onClick={openSettings}><Icon name="settings" size={21}/></button>
        </header>
        <div className="panel-body">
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
            {state.memoryLocalRecall && (
              <div className="mb-2">
                <MemoryLocalRecallCard
                  recall={state.memoryLocalRecall}
                  onDismiss={() => session.state.setMemoryLocalRecall(null)}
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
                className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-line bg-inset px-2.5 py-1.5 text-xs text-ink"
              >
                <span>{state.memoryNotice}</span>
                <button
                  type="button"
                  onClick={() => session.state.setMemoryNotice(null)}
                  className="text-[11px] text-soft underline"
                >
                  Dismiss
                </button>
              </div>
            )}
            <PCControlSettings
              isLive={isLive}
              pcControlEnabled={state.pcControlEnabled}
              pcControlSyncStatus={state.pcControlSyncStatus}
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
              onTogglePcControl={(enabled) => session.setPcControlEnabled(enabled)}
              onToggleQuickControls={(enabled) => session.setQuickControlsEnabled(enabled)}
              onToggleAskBeforeOpenApps={(ask) => session.setAskBeforeOpeningApps(ask)}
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
              <h2 className="mb-2 text-xs font-semibold tracking-wide text-soft uppercase">
                Current task progress
              </h2>
              <ul className="space-y-1 text-xs">
                {state.taskSteps.map((step) => (
                  <li key={step.id} className="flex items-center justify-between gap-2">
                    <span className="text-ink">{step.label}</span>
                    <span className="rounded-full bg-raised px-2 py-0.5 text-[10px] font-semibold uppercase text-accent">
                      {step.status.replace(/_/g, ' ')}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
          <Captions entries={state.captions} enabled={config.captionsEnabled} locked={isBusy}
            onToggle={() => setConfig({...config, captionsEnabled: !config.captionsEnabled})}
            onClear={() => session.clearCaptions()}/>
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
      </aside>

      {settingsOpen && (
        <Modal
          label="Settings"
          onDismiss={() => {
            setSettingsOpen(false);
            setHighlightMemoryReview(false);
          }}
        >
          {modalSafety}
          <Settings
            open={settingsOpen}
            disabled={isBusy}
            isLive={isLive}
            config={config}
            screenConfig={screenConfig}
            characterSettings={characterSettings}
            avatar3dAvailable={avatar3dAvailable}
            portraitAvailable={portraitAvailable}
            avatar3dError={avatar3dError}
            avatarCatalog={avatarCatalog}
            previewAvatarId={previewAvatarId}
            previewExpression={previewExpression}
            memoryState={state.memoryState}
            highlightMemoryReview={highlightMemoryReview}
            serverHasEnvKey={serverHasEnvKey}
            secretStatus={secretStatus}
            onSecretStatusChange={(sec) => {
              setSecretStatus(sec);
              setServerHasEnvKey(sec.hasSavedKey || sec.source === 'env');
            }}
            onAvatarCatalogChange={(nextCat) => {
              if (nextCat.activeId !== 'voiceorb') setExplicitVoiceOrb(false);
              setAvatarCatalog(nextCat);
            }}
            onPreviewAvatar={(id) => setPreviewAvatarId(id)}
            onRestoreDefaultAvatar={() => {
              setPreviewAvatarId(null);
              setExplicitVoiceOrb(true);
            }}
            onChange={setConfig}
            onScreenConfigChange={handleUpdateScreenConfig}
            onCharacterSettingsChange={handleUpdateCharacterSettings}
            onRetry3DAvatar={handleRetry3DAvatar}
            onPreviewExpression={handlePreviewExpression}
            onSyncMemoryState={(nextMem) => session.state.setMemoryState(nextMem)}
            onTogglePrivateSession={(enabled) => session.setPrivateSession(enabled)}
            onStartCleanSession={() => void session.startCleanSession(config)}
            onClose={() => {
              setSettingsOpen(false);
              setHighlightMemoryReview(false);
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
