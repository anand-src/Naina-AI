import type {
  CharacterFacialExpression,
  CharacterGesturePose,
  CharacterLifecycleState,
} from './characterTypes';

export interface StateMachineInput {
  hidden: boolean;
  hasCriticalError: boolean;
  emergencyStopped: boolean;
  quietModeActive: boolean;
  sessionStatus: 'disconnected' | 'connecting' | 'listening' | 'speaking' | 'mic_testing' | 'error';
  micMuted: boolean;
  outputMuted: boolean;
  interrupted: boolean;
  pendingApprovalCount: number;
  isExecutingTool: boolean;
  contextualReaction: {
    id: number;
    expression: CharacterFacialExpression;
    gesture?: CharacterGesturePose;
    expiresAt: number;
  } | null;
  activeGesture: {
    name: CharacterGesturePose;
    expiresAt: number;
  } | null;
  previewState?: CharacterLifecycleState | null;
  nowMs?: number;
}

export interface StateMachineOutput {
  lifecycleState: CharacterLifecycleState;
  facialExpression: CharacterFacialExpression;
  gesture: CharacterGesturePose;
  allowLipSync: boolean;
  allowBlinking: boolean;
}

export function mapLifecycleToExpression(
  state: CharacterLifecycleState
): CharacterFacialExpression {
  switch (state) {
    case 'LISTENING':
      return 'listening';
    case 'THINKING':
      return 'thinking';
    case 'HAPPY':
      return 'happy';
    case 'CONCERNED':
    case 'ERROR':
      return 'concerned';
    case 'SURPRISED':
      return 'surprised';
    case 'GREETING':
      return 'happy';
    case 'EXPLAINING':
      return 'listening';
    case 'SPEAKING':
    case 'IDLE':
    case 'QUIET':
    case 'MUTED':
    case 'DISCONNECTED':
    case 'HIDDEN':
    default:
      return 'neutral';
  }
}

export class CharacterStateMachine {
  private lastState: CharacterLifecycleState = 'IDLE';
  private lastReactionId = -1;
  private greetingPlayedForSession = false;
  private lastExplainAt = -100_000;
  private lastGestureAt = -100_000;
  private activeGesture: CharacterGesturePose = 'none';
  private activeGestureUntil = 0;

  resetSessionGuards(): void {
    this.greetingPlayedForSession = false;
    this.activeGesture = 'none';
    this.activeGestureUntil = 0;
  }

  canTriggerGreeting(nowMs: number): boolean {
    if (this.greetingPlayedForSession) return false;
    if (nowMs - this.lastGestureAt < 3000) return false;
    return true;
  }

  markGreetingTriggered(nowMs: number, durationMs = 2400): void {
    this.greetingPlayedForSession = true;
    this.activeGesture = 'greeting';
    this.activeGestureUntil = nowMs + durationMs;
    this.lastGestureAt = nowMs;
  }

  canTriggerExplaining(nowMs: number, cooldownMs = 18_000): boolean {
    if (nowMs - this.lastExplainAt < cooldownMs) return false;
    if (nowMs - this.lastGestureAt < 4000) return false;
    return true;
  }

  markExplainingTriggered(nowMs: number, durationMs = 2600): void {
    this.lastExplainAt = nowMs;
    this.activeGesture = 'explaining';
    this.activeGestureUntil = nowMs + durationMs;
    this.lastGestureAt = nowMs;
  }

  clearGestures(): void {
    this.activeGesture = 'none';
    this.activeGestureUntil = 0;
  }

  resolve(input: StateMachineInput): StateMachineOutput {
    const now = input.nowMs ?? Date.now();

    if (input.hidden) {
      this.lastState = 'HIDDEN';
      return {
        lifecycleState: 'HIDDEN',
        facialExpression: 'neutral',
        gesture: 'none',
        allowLipSync: false,
        allowBlinking: false,
      };
    }

    if (input.hasCriticalError || input.emergencyStopped || input.sessionStatus === 'error') {
      this.clearGestures();
      this.lastState = 'ERROR';
      return {
        lifecycleState: 'ERROR',
        facialExpression: 'concerned',
        gesture: 'none',
        allowLipSync: false,
        allowBlinking: true,
      };
    }

    if (input.quietModeActive) {
      this.clearGestures();
      this.lastState = 'QUIET';
      return {
        lifecycleState: 'QUIET',
        facialExpression: 'neutral',
        gesture: 'none',
        allowLipSync: false,
        allowBlinking: true,
      };
    }

    if (input.previewState) {
      const p = input.previewState;
      const g: CharacterGesturePose =
        p === 'GREETING' ? 'greeting' : p === 'EXPLAINING' ? 'explaining' : 'none';
      return {
        lifecycleState: p,
        facialExpression: mapLifecycleToExpression(p),
        gesture: g,
        allowLipSync: p === 'SPEAKING',
        allowBlinking: p !== 'HIDDEN',
      };
    }

    if (input.sessionStatus === 'disconnected') {
      this.resetSessionGuards();
      if (input.micMuted) {
        this.lastState = 'MUTED';
        return {
          lifecycleState: 'MUTED',
          facialExpression: 'neutral',
          gesture: 'none',
          allowLipSync: false,
          allowBlinking: true,
        };
      }
      // Allow brief post-call contextual reaction if still valid? No: when disconnected, stay calm IDLE
      this.lastState = 'IDLE';
      return {
        lifecycleState: 'IDLE',
        facialExpression: 'neutral',
        gesture: 'none',
        allowLipSync: false,
        allowBlinking: true,
      };
    }

    if (input.interrupted) {
      this.clearGestures();
      this.lastState = 'LISTENING';
      return {
        lifecycleState: 'LISTENING',
        facialExpression: 'listening',
        gesture: 'none',
        allowLipSync: false,
        allowBlinking: true,
      };
    }

    if (input.pendingApprovalCount > 0) {
      this.clearGestures();
      this.lastState = 'CONCERNED';
      return {
        lifecycleState: 'CONCERNED',
        facialExpression: 'concerned',
        gesture: 'none',
        allowLipSync: false,
        allowBlinking: true,
      };
    }

    if (input.isExecutingTool || input.sessionStatus === 'connecting') {
      this.clearGestures();
      this.lastState = 'THINKING';
      return {
        lifecycleState: 'THINKING',
        facialExpression: 'thinking',
        gesture: 'none',
        allowLipSync: false,
        allowBlinking: true,
      };
    }

    // Track contextual reaction without restarting on re-renders
    let reactionExpr: CharacterFacialExpression | null = null;
    if (input.contextualReaction && now < input.contextualReaction.expiresAt) {
      reactionExpr = input.contextualReaction.expression;
      if (input.contextualReaction.id !== this.lastReactionId) {
        this.lastReactionId = input.contextualReaction.id;
      }
    }

    // Active gesture expiration check
    let currentGesture: CharacterGesturePose = 'none';
    if (input.activeGesture && now < input.activeGesture.expiresAt) {
      currentGesture = input.activeGesture.name;
    } else if (this.activeGesture !== 'none' && now < this.activeGestureUntil) {
      currentGesture = this.activeGesture;
    } else {
      this.activeGesture = 'none';
    }

    const isSpeaking = input.sessionStatus === 'speaking';
    if (isSpeaking) {
      this.lastState =
        currentGesture === 'greeting'
          ? 'GREETING'
          : currentGesture === 'explaining'
            ? 'EXPLAINING'
            : 'SPEAKING';
      return {
        lifecycleState: this.lastState,
        facialExpression: reactionExpr ?? 'neutral',
        gesture: currentGesture,
        allowLipSync: true,
        allowBlinking: true,
      };
    }

    // Suppress gestures when listening, idle, or muted
    this.clearGestures();

    if (input.micMuted) {
      this.lastState = 'MUTED';
      return {
        lifecycleState: 'MUTED',
        facialExpression: reactionExpr ?? 'neutral',
        gesture: 'none',
        allowLipSync: false,
        allowBlinking: true,
      };
    }

    if (reactionExpr && reactionExpr !== 'neutral') {
      const mappedState: CharacterLifecycleState =
        reactionExpr === 'happy'
          ? 'HAPPY'
          : reactionExpr === 'concerned'
            ? 'CONCERNED'
            : reactionExpr === 'surprised'
              ? 'SURPRISED'
              : reactionExpr === 'thinking'
                ? 'THINKING'
                : 'LISTENING';
      this.lastState = mappedState;
      return {
        lifecycleState: mappedState,
        facialExpression: reactionExpr,
        gesture: 'none',
        allowLipSync: false,
        allowBlinking: true,
      };
    }

    if (input.sessionStatus === 'listening' || input.sessionStatus === 'mic_testing') {
      this.lastState = 'LISTENING';
      return {
        lifecycleState: 'LISTENING',
        facialExpression: 'listening',
        gesture: 'none',
        allowLipSync: false,
        allowBlinking: true,
      };
    }

    this.lastState = 'IDLE';
    return {
      lifecycleState: 'IDLE',
      facialExpression: 'neutral',
      gesture: 'none',
      allowLipSync: false,
      allowBlinking: true,
    };
  }

  getLastState(): CharacterLifecycleState {
    return this.lastState;
  }
}
