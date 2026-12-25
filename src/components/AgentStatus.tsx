import type {
  AgentStatus as AgentStatusType,
  EligibleWindow,
  ToolExecutionState,
} from '../types';

interface AgentStatusProps {
  agentStatus: AgentStatusType;
  agentMessage: string;
  pcControlEnabled: boolean;
  uiControlEnabled: boolean;
  selectedTargetWindow: EligibleWindow | null;
  toolState: ToolExecutionState;
  toolStatusMessage: string | null;
}

const AGENT_LABEL: Record<AgentStatusType, string> = {
  online: 'Agent Online',
  starting: 'Agent starting…',
  offline: 'Agent offline',
  error: 'Agent offline',
};

const TOOL_STATE_LABEL: Record<ToolExecutionState, string | null> = {
  idle: null,
  proposed: 'Proposed',
  waiting_approval: 'Waiting for approval',
  executing: 'Executing',
  verified: 'Verified',
  completed: 'Completed',
  needs_user_choice: 'Needs your input',
  failed: 'Failed',
  partial: 'Partial',
  cancelled: 'Cancelled',
};

export function AgentStatus({
  agentStatus,
  agentMessage,
  pcControlEnabled,
  uiControlEnabled,
  selectedTargetWindow,
  toolState,
  toolStatusMessage,
}: AgentStatusProps) {
  const toolLabel = TOOL_STATE_LABEL[toolState];
  return (
    <div className="agent" aria-live="polite">
      <span title={agentMessage} data-testid="agent-status-badge" data-agent={agentStatus}>
        {AGENT_LABEL[agentStatus]}
      </span>
      <span className="sr-only" data-testid="pc-control-badge">
        {pcControlEnabled ? 'PC Control Enabled' : 'PC Control Disabled'}
      </span>
      {uiControlEnabled && selectedTargetWindow && (
        <span data-testid="ui-window-badge">UI: {selectedTargetWindow.display_name}</span>
      )}
      {toolLabel && <span title={toolStatusMessage || undefined} data-testid="tool-state-badge">{toolLabel}</span>}
    </div>
  );
}
