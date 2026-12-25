import { Type } from '@google/genai';

export const ALLOWED_APPS = [
  'chrome',
  'edge',
  'notepad',
  'calculator',
  'explorer',
  'vscode',
  'antigravity',
  'settings',
  'paint',
];

export const ALLOWED_SHORTCUTS = [
  'Home',
  'End',
  'PageUp',
  'PageDown',
  'Ctrl+Home',
  'Ctrl+End',
];

export const UI_INTERACTION_TOOLS = new Set([
  'click_element',
  'type_text',
  'scroll_view',
  'press_shortcut',
  'calculate_in_calculator',
]);

export const CATEGORY_A_ROUTINE_DEVICE_TOOLS = new Set([
  'get_volume',
  'set_volume',
  'increase_volume',
  'decrease_volume',
  'mute_volume',
  'unmute_volume',
  'get_brightness',
  'set_brightness',
  'increase_brightness',
  'decrease_brightness',
  'get_battery_status',
  'get_charging_status',
  'get_system_info',
  'get_media_status',
  'media_play',
  'media_pause',
  'media_next',
  'media_previous',
  'focus_app',
]);

export const CATEGORY_B_POWER_TOOLS = new Set([
  'restart_computer',
  'shutdown_computer',
]);

const DIGIT_BUTTON_NAMES = [
  'Zero',
  'One',
  'Two',
  'Three',
  'Four',
  'Five',
  'Six',
  'Seven',
  'Eight',
  'Nine',
];

const OPERATOR_BUTTON_NAMES = {
  '+': 'Plus',
  '-': 'Minus',
  '*': 'Multiply by',
  '/': 'Divide by',
};

/**
 * Deterministic, bounded arithmetic parser & button planner (zero eval).
 * Converts a simple positive expression like "7 + 5 =" into ordered Windows Calculator buttons.
 */
export function parseCalculatorExpression(rawExpr) {
  if (typeof rawExpr !== 'string') {
    throw new Error("Invalid argument 'expression': expected arithmetic string.");
  }
  const trimmed = rawExpr.trim();
  if (!trimmed || trimmed.length > 40) {
    throw new Error("Invalid argument 'expression': must be 1–40 characters.");
  }

  const normalizedChars = trimmed
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/=/g, '')
    .trim();

  if (!/^\d+(?:\.\d+)?(?:\s*[+\-*/]\s*\d+(?:\.\d+)?)+$/.test(normalizedChars)) {
    throw new Error(
      "Invalid argument 'expression': only simple arithmetic with numbers and +, -, *, / is allowed."
    );
  }

  const tokens = normalizedChars.match(/\d+(?:\.\d+)?|[+\-*/]/g) || [];
  if (tokens.length < 3 || tokens.length > 9 || tokens.length % 2 === 0) {
    throw new Error("Invalid argument 'expression': expected 2 to 5 operands separated by operators.");
  }

  const buttons = [];
  const prettyTokens = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    if (i % 2 === 0) {
      if (tok.replace('.', '').length > 12) {
        throw new Error('Calculator operand exceeds 12 digit safety bound.');
      }
      prettyTokens.push(tok);
      for (const ch of tok) {
        if (ch === '.') {
          buttons.push('Decimal separator');
        } else {
          buttons.push(DIGIT_BUTTON_NAMES[Number(ch)]);
        }
      }
    } else {
      const btn = OPERATOR_BUTTON_NAMES[tok];
      if (!btn) {
        throw new Error(`Unsupported Calculator operator '${tok}'.`);
      }
      prettyTokens.push(tok);
      buttons.push(btn);
    }
  }
  buttons.push('Equals');

  // Evaluate left-to-right or standard precedence without eval? Note Windows Standard Calculator
  // evaluates standard or immediate; use Shunting-yard for exact arithmetic check on single/standard ops
  // Note: Windows 11 Standard Calculator uses immediate execution left-to-right! For single binary ops
  // like "7 + 5 =" both match cleanly; compute standard immediate-mode result for Calculator parity.
  let acc = Number(tokens[0]);
  for (let i = 1; i < tokens.length; i += 2) {
    const op = tokens[i];
    const rhs = Number(tokens[i + 1]);
    if (op === '+') acc += rhs;
    else if (op === '-') acc -= rhs;
    else if (op === '*') acc *= rhs;
    else if (op === '/') {
      if (rhs === 0) {
        throw new Error('Division by zero is not permitted.');
      }
      acc /= rhs;
    }
  }
  if (!Number.isFinite(acc)) {
    throw new Error('Calculator expression did not produce a finite number.');
  }
  const rounded = Number.isInteger(acc) ? String(acc) : String(Number(acc.toPrecision(12)));

  return {
    normalizedExpression: `${prettyTokens.join(' ')} =`,
    buttons,
    expectedResult: rounded,
  };
}

export const TOOL_SPECS = {
  get_pc_control_status: {
    name: 'get_pc_control_status',
    category: 'read',
    description:
      'Read the current session Windows PC Control capability state (pc_control_enabled, agent_online, ask_before_opening_apps, direct_app_launch_available, screen_sharing_active, target_window_selected). Read-only, performs zero Windows actions, and never grants permission. Call only when uncertain about session capabilities.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  open_app: {
    name: 'open_app',
    category: 'app',
    description:
      'Open or bring forward an approved Windows application (Google Chrome, Microsoft Edge, Notepad, Calculator, File Explorer, Visual Studio Code, Antigravity, Windows Settings, or Paint). Always call open_app directly to open or reuse/focus an app—do not call list_running_apps, check_app_status, or focus_app beforehand.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        app_name: {
          type: Type.STRING,
          description: 'Name or common alias of the approved application to open.',
        },
      },
      required: ['app_name'],
    },
  },
  close_app: {
    name: 'close_app',
    category: 'close',
    description:
      'Gracefully close an approved running Windows application window (never force-kills unsaved work or Windows shell).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        app_name: {
          type: Type.STRING,
          description: 'Name of the approved application to close gracefully.',
        },
      },
      required: ['app_name'],
    },
  },
  list_running_apps: {
    name: 'list_running_apps',
    category: 'read',
    description:
      'List all currently running approved Windows applications only when the user broadly asks which apps are open. Never call before open_app or for a single-app status question.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  check_app_status: {
    name: 'check_app_status',
    category: 'read',
    description:
      'Check ONLY whether one named approved application (e.g. "chrome", "notepad", "calculator") is currently running or not running when Anand explicitly asks a status question.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        app_name: {
          type: Type.STRING,
          description: 'Single approved application name asked about by Anand.',
        },
      },
      required: ['app_name'],
    },
  },
  focus_app: {
    name: 'focus_app',
    category: 'app',
    description:
      'Bring an already running app window forward ONLY when the user specifically asks to switch/focus without opening. To open or reuse an app ("Chrome kholo", "Notepad open karo"), always use open_app instead.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        app_name: {
          type: Type.STRING,
          description: 'Name of the approved application to focus.',
        },
      },
      required: ['app_name'],
    },
  },
  get_volume: {
    name: 'get_volume',
    category: 'read',
    description: 'Get the current Windows system speaker volume percentage (0-100) and mute state.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  set_volume: {
    name: 'set_volume',
    category: 'volume',
    description: 'Set the Windows system speaker volume to an exact integer percentage between 0 and 100.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        level: {
          type: Type.INTEGER,
          description: 'Target speaker volume percentage from 0 to 100.',
        },
      },
      required: ['level'],
    },
  },
  increase_volume: {
    name: 'increase_volume',
    category: 'volume',
    description: 'Increase Windows system speaker volume by an integer percentage amount (default 10).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        amount: {
          type: Type.INTEGER,
          description: 'Percentage points to increase (1-100, default 10).',
        },
      },
    },
  },
  decrease_volume: {
    name: 'decrease_volume',
    category: 'volume',
    description: 'Decrease Windows system speaker volume by an integer percentage amount (default 10).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        amount: {
          type: Type.INTEGER,
          description: 'Percentage points to decrease (1-100, default 10).',
        },
      },
    },
  },
  mute_volume: {
    name: 'mute_volume',
    category: 'volume',
    description: 'Mute Windows system speaker output.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  unmute_volume: {
    name: 'unmute_volume',
    category: 'volume',
    description: 'Unmute Windows system speaker output.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  get_brightness: {
    name: 'get_brightness',
    category: 'brightness',
    description: 'Read current Windows hardware display brightness percentage (0-100).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        display: {
          type: Type.STRING,
          description: 'Optional display selector (index or monitor name).',
        },
      },
    },
  },
  set_brightness: {
    name: 'set_brightness',
    category: 'brightness',
    description:
      'Set Windows hardware display brightness to an integer percentage (bounded safely with hardware minimum floor).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        level: {
          type: Type.INTEGER,
          description: 'Target display brightness percentage from 0 to 100.',
        },
        display: {
          type: Type.STRING,
          description: 'Optional display selector.',
        },
      },
      required: ['level'],
    },
  },
  increase_brightness: {
    name: 'increase_brightness',
    category: 'brightness',
    description: 'Increase Windows hardware display brightness by an integer percentage step (default 10).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        amount: {
          type: Type.INTEGER,
          description: 'Percentage points to increase (1-100, default 10).',
        },
        display: {
          type: Type.STRING,
          description: 'Optional display selector.',
        },
      },
    },
  },
  decrease_brightness: {
    name: 'decrease_brightness',
    category: 'brightness',
    description: 'Decrease Windows hardware display brightness by an integer percentage step (default 10).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        amount: {
          type: Type.INTEGER,
          description: 'Percentage points to decrease (1-100, default 10).',
        },
        display: {
          type: Type.STRING,
          description: 'Optional display selector.',
        },
      },
    },
  },
  get_battery_status: {
    name: 'get_battery_status',
    category: 'read',
    description: 'Read current Windows laptop battery percentage and charging status.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  get_charging_status: {
    name: 'get_charging_status',
    category: 'read',
    description: 'Check whether the Windows computer is currently plugged in and charging.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  get_system_info: {
    name: 'get_system_info',
    category: 'read',
    description: 'Read minimal local time, date, battery, CPU usage, and RAM usage.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  get_media_status: {
    name: 'get_media_status',
    category: 'read',
    description: 'Check current Windows media playback status (playing, paused, or no active session).',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  media_play: {
    name: 'media_play',
    category: 'media',
    description: 'Resume or start playback on the active Windows media session without pausing an already playing track.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  media_pause: {
    name: 'media_pause',
    category: 'media',
    description: 'Pause the active Windows media playback session without resuming an already paused track.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  media_next: {
    name: 'media_next',
    category: 'media',
    description: 'Skip to the next media track in the active Windows playback session.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  media_previous: {
    name: 'media_previous',
    category: 'media',
    description: 'Return to the previous media track in the active Windows playback session.',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  restart_computer: {
    name: 'restart_computer',
    category: 'power',
    description: 'Request a graceful Windows restart (always requires explicit confirmation and countdown).',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  shutdown_computer: {
    name: 'shutdown_computer',
    category: 'power',
    description: 'Request a graceful Windows shutdown (always requires explicit confirmation and countdown).',
    parameters: {
      type: Type.OBJECT,
      properties: {},
    },
  },
  create_file: {
    name: 'create_file',
    category: 'write',
    description:
      'Create a new non-executable text file inside an approved location (Desktop, Documents, Downloads, or Naina Workspace) without overwriting existing files.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        directory: {
          type: Type.STRING,
          description: 'Approved folder name or subpath (e.g. "Desktop", "Documents/BCA Notes", "Downloads", "Naina Workspace").',
        },
        filename: {
          type: Type.STRING,
          description: 'Single-segment file name (e.g. "notes.txt"). Executables are blocked.',
        },
        content: {
          type: Type.STRING,
          description: 'Text content to write into the new file.',
        },
      },
      required: ['directory', 'filename', 'content'],
    },
  },
  create_folder: {
    name: 'create_folder',
    category: 'write',
    description:
      'Create a new subfolder inside an approved location (Desktop, Documents, Downloads, or Naina Workspace).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        directory: {
          type: Type.STRING,
          description: 'Approved parent folder (e.g. "Documents", "Desktop", "Naina Workspace").',
        },
        folder_name: {
          type: Type.STRING,
          description: 'Name of the new folder to create.',
        },
      },
      required: ['directory', 'folder_name'],
    },
  },
  open_folder: {
    name: 'open_folder',
    category: 'app',
    description: 'Open an approved folder (Desktop, Documents, Downloads, Naina Workspace, or subpath) in File Explorer.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        directory: {
          type: Type.STRING,
          description: 'Approved folder to open in File Explorer.',
        },
      },
      required: ['directory'],
    },
  },
  list_files: {
    name: 'list_files',
    category: 'read',
    description: 'List files and subfolders inside an approved directory.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        directory: {
          type: Type.STRING,
          description: 'Approved folder to inspect.',
        },
      },
      required: ['directory'],
    },
  },
  open_website: {
    name: 'open_website',
    category: 'browser',
    description: 'Open a validated HTTP/HTTPS website URL in the default browser.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: {
          type: Type.STRING,
          description: 'HTTP or HTTPS website URL (e.g. "https://github.com" or "github").',
        },
      },
      required: ['url'],
    },
  },
  search_google: {
    name: 'search_google',
    category: 'browser',
    description: 'Open a Google search results page in the browser for a query.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Search query text.',
        },
      },
      required: ['query'],
    },
  },
  search_youtube: {
    name: 'search_youtube',
    category: 'browser',
    description: 'Open a YouTube search results page in the browser for a query.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'YouTube search query text.',
        },
      },
      required: ['query'],
    },
  },
  list_window_targets: {
    name: 'list_window_targets',
    category: 'read',
    description:
      'Refresh and list interactive UI elements (buttons, editable documents, scrollable views) inside the window already explicitly selected by Anand in Target Picker. Never selects or switches windows; returns needs_user_choice if no window is selected or it changed.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        app_name: {
          type: Type.STRING,
          description: 'Optional allowlisted app verification filter matching the selected window.',
        },
        window_title: {
          type: Type.STRING,
          description: 'Optional exact window title verification matching the selected window.',
        },
      },
    },
  },
  click_element: {
    name: 'click_element',
    category: 'ui_click',
    description:
      'Click or double-click an approved, visible UI control identified by an opaque target_id from list_window_targets.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        target_id: {
          type: Type.STRING,
          description: 'Opaque target_id returned by list_window_targets.',
        },
        click_count: {
          type: Type.INTEGER,
          description: '1 for single click (default), 2 for double click.',
        },
      },
      required: ['target_id'],
    },
  },
  type_text: {
    name: 'type_text',
    category: 'ui_type',
    description:
      'Insert literal Unicode text (Hindi, Hinglish, English, multiline) into an approved plain-text Edit or Document control identified by target_id.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        target_id: {
          type: Type.STRING,
          description: 'Opaque target_id of the approved Edit or Document control.',
        },
        text: {
          type: Type.STRING,
          description: 'Exact literal Unicode text to insert.',
        },
        require_blank: {
          type: Type.BOOLEAN,
          description: 'Set true when starting a fresh document so existing unsaved text is never mixed or overwritten.',
        },
      },
      required: ['target_id', 'text'],
    },
  },
  scroll_view: {
    name: 'scroll_view',
    category: 'ui_scroll',
    description: 'Scroll an approved scrollable view up or down by 1 to 5 steps.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        target_id: {
          type: Type.STRING,
          description: 'Opaque target_id of the scrollable control or document.',
        },
        direction: {
          type: Type.STRING,
          description: '"up" or "down".',
        },
        steps: {
          type: Type.INTEGER,
          description: 'Scroll steps between 1 and 5 (default 2).',
        },
      },
      required: ['target_id', 'direction'],
    },
  },
  press_shortcut: {
    name: 'press_shortcut',
    category: 'ui_shortcut',
    description:
      'Press an approved harmless navigation shortcut (Home, End, PageUp, PageDown, Ctrl+Home, Ctrl+End) on an approved target_id.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        target_id: {
          type: Type.STRING,
          description: 'Opaque target_id of the approved control.',
        },
        shortcut: {
          type: Type.STRING,
          description: 'One of Home, End, PageUp, PageDown, Ctrl+Home, Ctrl+End.',
        },
      },
      required: ['target_id', 'shortcut'],
    },
  },
  calculate_in_calculator: {
    name: 'calculate_in_calculator',
    category: 'ui_calc',
    description:
      'Perform one bounded arithmetic calculation (such as "7 + 5 =") inside the explicitly user-selected Windows Calculator window using a single Allow once approval for the complete button sequence.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        expression: {
          type: Type.STRING,
          description: 'Simple arithmetic expression with numbers and +, -, *, / (e.g. "7 + 5 =").',
        },
      },
      required: ['expression'],
    },
  },
};

export function getGeminiFunctionDeclarations() {
  return Object.values(TOOL_SPECS).map(({ name, description, parameters }) => ({
    name,
    description,
    parameters,
  }));
}

function assertNonEmptyString(value, fieldName) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error(`Invalid argument '${fieldName}': expected non-empty string.`);
  }
  return value.trim();
}

function assertIntInRange(value, fieldName, min, max) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new Error(`Invalid argument '${fieldName}': expected integer between ${min} and ${max}.`);
  }
  return value;
}

export function validateToolCall(toolName, rawArgs) {
  const spec = TOOL_SPECS[toolName];
  if (!spec) {
    throw new Error(`Tool '${toolName}' is not registered or allowed.`);
  }
  const args = rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? { ...rawArgs } : {};

  switch (toolName) {
    case 'open_app':
    case 'close_app':
    case 'focus_app':
    case 'check_app_status':
      return { app_name: assertNonEmptyString(args.app_name, 'app_name') };
    case 'list_running_apps':
    case 'get_pc_control_status':
    case 'get_volume':
    case 'mute_volume':
    case 'unmute_volume':
    case 'get_battery_status':
    case 'get_charging_status':
    case 'get_system_info':
    case 'get_media_status':
    case 'media_play':
    case 'media_pause':
    case 'media_next':
    case 'media_previous':
    case 'restart_computer':
    case 'shutdown_computer':
      return {};
    case 'set_volume':
      return { level: assertIntInRange(args.level, 'level', 0, 100) };
    case 'increase_volume':
    case 'decrease_volume':
      return {
        amount: args.amount === undefined ? 10 : assertIntInRange(args.amount, 'amount', 1, 100),
      };
    case 'get_brightness':
      return typeof args.display === 'string' && args.display.trim()
        ? { display: args.display.trim().slice(0, 64) }
        : {};
    case 'set_brightness':
      return {
        level: assertIntInRange(args.level, 'level', 0, 100),
        ...(typeof args.display === 'string' && args.display.trim()
          ? { display: args.display.trim().slice(0, 64) }
          : {}),
      };
    case 'increase_brightness':
    case 'decrease_brightness':
      return {
        amount: args.amount === undefined ? 10 : assertIntInRange(args.amount, 'amount', 1, 100),
        ...(typeof args.display === 'string' && args.display.trim()
          ? { display: args.display.trim().slice(0, 64) }
          : {}),
      };
    case 'create_file':
      return {
        directory: assertNonEmptyString(args.directory, 'directory'),
        filename: assertNonEmptyString(args.filename, 'filename'),
        content: typeof args.content === 'string' ? args.content : '',
      };
    case 'create_folder':
      return {
        directory: assertNonEmptyString(args.directory, 'directory'),
        folder_name: assertNonEmptyString(args.folder_name, 'folder_name'),
      };
    case 'open_folder':
    case 'list_files':
      return { directory: assertNonEmptyString(args.directory, 'directory') };
    case 'open_website':
      return { url: assertNonEmptyString(args.url, 'url') };
    case 'search_google':
    case 'search_youtube':
      return { query: assertNonEmptyString(args.query, 'query') };
    case 'list_window_targets':
      return {
        ...(typeof args.app_name === 'string' && args.app_name.trim()
          ? { app_name: args.app_name.trim() }
          : {}),
        ...(typeof args.window_title === 'string' && args.window_title.trim()
          ? { window_title: args.window_title.trim() }
          : {}),
      };
    case 'click_element':
      return {
        target_id: assertNonEmptyString(args.target_id, 'target_id'),
        click_count:
          args.click_count === undefined ? 1 : assertIntInRange(args.click_count, 'click_count', 1, 2),
      };
    case 'type_text': {
      const targetId = assertNonEmptyString(args.target_id, 'target_id');
      if (typeof args.text !== 'string' || args.text.length === 0) {
        throw new Error("Invalid argument 'text': expected non-empty literal string.");
      }
      if (args.text.length > 2000) {
        throw new Error("Invalid argument 'text': exceeds 2000 character safety limit.");
      }
      return {
        target_id: targetId,
        text: args.text,
        require_blank: Boolean(args.require_blank),
      };
    }
    case 'scroll_view': {
      const targetId = assertNonEmptyString(args.target_id, 'target_id');
      const dir = typeof args.direction === 'string' ? args.direction.trim().toLowerCase() : '';
      if (dir !== 'up' && dir !== 'down') {
        throw new Error("Invalid argument 'direction': expected 'up' or 'down'.");
      }
      return {
        target_id: targetId,
        direction: dir,
        steps: args.steps === undefined ? 2 : assertIntInRange(args.steps, 'steps', 1, 5),
      };
    }
    case 'press_shortcut': {
      const targetId = assertNonEmptyString(args.target_id, 'target_id');
      const shortcut = assertNonEmptyString(args.shortcut, 'shortcut');
      if (!ALLOWED_SHORTCUTS.includes(shortcut)) {
        throw new Error(
          `Invalid argument 'shortcut': must be one of ${ALLOWED_SHORTCUTS.join(', ')}.`
        );
      }
      return { target_id: targetId, shortcut };
    }
    case 'calculate_in_calculator': {
      const parsed = parseCalculatorExpression(args.expression);
      return {
        expression: parsed.normalizedExpression,
        buttons: parsed.buttons,
        expected_result: parsed.expectedResult,
      };
    }
    default:
      throw new Error(`Unhandled tool '${toolName}'.`);
  }
}

export function describeToolAction(toolName, args, targetMeta = null) {
  const spec = TOOL_SPECS[toolName];
  const category = spec?.category ?? 'unknown';

  switch (toolName) {
    case 'open_app':
      return { category, title: 'Open application', target: args.app_name };
    case 'close_app':
      return { category, title: 'Close application gracefully', target: args.app_name };
    case 'list_running_apps':
      return { category, title: 'List running applications', target: 'Approved Windows apps' };
    case 'check_app_status':
      return { category, title: 'Check application status', target: args.app_name };
    case 'get_pc_control_status':
      return { category, title: 'Check session PC control status', target: 'Current session' };
    case 'focus_app':
      return { category, title: 'Focus application window', target: args.app_name };
    case 'get_volume':
      return { category, title: 'Read system volume', target: 'Windows speaker output' };
    case 'set_volume':
      return { category, title: 'Set system volume', target: `${args.level}%` };
    case 'increase_volume':
      return { category, title: 'Increase system volume', target: `+${args.amount}%` };
    case 'decrease_volume':
      return { category, title: 'Decrease system volume', target: `-${args.amount}%` };
    case 'mute_volume':
      return { category, title: 'Mute system volume', target: 'Windows speaker output' };
    case 'unmute_volume':
      return { category, title: 'Unmute system volume', target: 'Windows speaker output' };
    case 'get_brightness':
      return { category, title: 'Read display brightness', target: args.display || 'Primary display' };
    case 'set_brightness':
      return { category, title: 'Brightness', target: `${args.level}%` };
    case 'increase_brightness':
      return { category, title: 'Brightness', target: `+${args.amount}%` };
    case 'decrease_brightness':
      return { category, title: 'Brightness', target: `-${args.amount}%` };
    case 'get_battery_status':
      return { category, title: 'Battery status', target: 'Windows battery' };
    case 'get_charging_status':
      return { category, title: 'Charging status', target: 'Windows power adapter' };
    case 'get_system_info':
      return { category, title: 'System summary', target: 'Time, date, CPU, RAM' };
    case 'get_media_status':
      return { category, title: 'Media status', target: 'Active Windows playback' };
    case 'media_play':
      return { category, title: 'Media play', target: 'Active media session' };
    case 'media_pause':
      return { category, title: 'Media pause', target: 'Active media session' };
    case 'media_next':
      return { category, title: 'Media next track', target: 'Active media session' };
    case 'media_previous':
      return { category, title: 'Media previous track', target: 'Active media session' };
    case 'restart_computer':
      return {
        category,
        title: 'Restart Windows PC',
        target: 'This computer (graceful restart)',
        preview:
          'Warning: Restarting Windows will close running apps gracefully after a 4-second countdown. Unsaved work in open editors may block or be lost if not saved.',
      };
    case 'shutdown_computer':
      return {
        category,
        title: 'Shutdown Windows PC',
        target: 'This computer (graceful shutdown)',
        preview:
          'Warning: Shutting down Windows will turn off this PC cleanly after a 4-second countdown. Save all important work before confirming.',
      };
    case 'create_file':
      return {
        category,
        title: 'Create new file',
        target: `${args.directory} / ${args.filename}`,
        preview: args.content.slice(0, 1000),
      };
    case 'create_folder':
      return {
        category,
        title: 'Create new folder',
        target: `${args.directory} / ${args.folder_name}`,
      };
    case 'open_folder':
      return { category, title: 'Open folder in Explorer', target: args.directory };
    case 'list_files':
      return { category, title: 'List folder contents', target: args.directory };
    case 'open_website':
      return { category, title: 'Open website in browser', target: args.url };
    case 'search_google':
      return { category, title: 'Search Google', target: args.query };
    case 'search_youtube':
      return { category, title: 'Search YouTube', target: args.query };
    case 'list_window_targets':
      return {
        category,
        title: 'Inspect approved window controls',
        target: args.window_title || args.app_name || 'Selected window',
      };
    case 'click_element':
      return {
        category,
        title: args.click_count === 2 ? 'Double-click UI control' : 'Click UI control',
        target: targetMeta
          ? `${targetMeta.window_title} · ${targetMeta.name} (${targetMeta.control_type})`
          : args.target_id,
      };
    case 'type_text':
      return {
        category,
        title: 'Insert text into editor',
        target: targetMeta
          ? `${targetMeta.window_title} · ${targetMeta.name} (${targetMeta.control_type})`
          : args.target_id,
        preview: args.text,
      };
    case 'scroll_view':
      return {
        category,
        title: `Scroll ${args.direction} (${args.steps} steps)`,
        target: targetMeta
          ? `${targetMeta.window_title} · ${targetMeta.name}`
          : args.target_id,
      };
    case 'press_shortcut':
      return {
        category,
        title: `Press shortcut (${args.shortcut})`,
        target: targetMeta
          ? `${targetMeta.window_title} · ${targetMeta.name}`
          : args.target_id,
      };
    case 'calculate_in_calculator':
      return {
        category,
        title: 'Calculate in Windows Calculator',
        target: args.expression,
        preview: [
          'App: Calculator (selected window)',
          `Expression: ${args.expression}`,
          `Ordered buttons: ${(args.buttons || []).map((b, i) => `${i + 1}. ${b}`).join('  ')}`,
        ].join('\n'),
      };
    default:
      return { category, title: toolName, target: JSON.stringify(args) };
  }
}
