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
  'list_displays',
  'get_connectivity_status',
  'get_audio_devices',
  'minimize_window',
  'maximize_window',
  'restore_window',
  'arrange_split_screen',
  'list_unresponsive_apps',
]);

export const CATEGORY_B_POWER_TOOLS = new Set([
  'restart_computer',
  'shutdown_computer',
]);

export const ACTION_RISK_POLICY = Object.freeze({
  categoryA: new Set([
    'open_app',
    'focus_app',
    'restore_window',
    'minimize_window',
    'maximize_window',
    'arrange_split_screen',
    'check_app_status',
    'close_app',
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
    'open_settings_page',
    'set_battery_saver',
    'get_connectivity_status',
    'get_audio_devices',
    'list_displays',
    'list_unresponsive_apps',
    'open_browser',
    'open_website',
    'browser_tab_action',
    'browser_page_action',
    'browser_window_action',
    'web_search',
    'open_search_result',
    'understand_webpage',
    'compare_research_pages',
    'youtube_control',
    'browser_bookmark_action',
    'search_google',
    'search_youtube',
  ]),
  categoryB: new Set([
    'list_running_apps',
    'list_window_targets',
    'click_element',
    'type_text',
    'scroll_view',
    'press_shortcut',
    'calculate_in_calculator',
    'close_browser_window',
    'inspect_web_form',
    'browser_download_file',
    'create_file',
    'create_folder',
  ]),
  categoryC: new Set([
    'restart_computer',
    'shutdown_computer',
  ]),
});

export const SMART_EVERYDAY_TOOLS = new Set([
  'open_settings_page',
  'set_battery_saver',
  'set_dark_mode',
  'close_app',
  'open_website',
  'open_browser',
  'browser_tab_action',
  'browser_page_action',
  'browser_window_action',
  'web_search',
  'open_search_result',
  'understand_webpage',
  'compare_research_pages',
  'youtube_control',
  'browser_bookmark_action',
  'inspect_web_form',
  'search_google',
  'search_youtube',
]);

export const BROWSER_NAMES = ['chrome', 'edge', 'brave', 'firefox'];

export const BROWSER_TAB_ACTIONS = [
  'new_tab',
  'next_tab',
  'prev_tab',
  'select_tab',
  'select_tab_by_title',
  'focus_matching_tab',
  'close_tab',
  'reopen_closed_tab',
  'list_tabs_summary',
  'detect_duplicate_tabs',
  'clarify_both',
];

export const BROWSER_PAGE_ACTIONS = [
  'refresh',
  'back',
  'forward',
  'scroll_up',
  'scroll_down',
  'scroll_top',
  'scroll_bottom',
  'zoom_in',
  'zoom_out',
  'zoom_reset',
  'find_text',
  'fullscreen',
];

export const BROWSER_WINDOW_ACTIONS = [
  'minimize',
  'maximize',
  'restore',
  'move_left',
  'move_right',
  'move_center',
  'side_by_side',
];

export const YOUTUBE_ACTIONS = [
  'open',
  'search',
  'select_result',
  'play',
  'pause',
  'seek_forward',
  'seek_backward',
  'next_video',
  'prev_video',
  'set_volume',
  'mute',
  'unmute',
  'fullscreen',
  'set_speed',
  'captions_on',
  'captions_off',
  'summarize_transcript',
];

export const ALLOWED_SETTINGS_PAGES = [
  'wifi',
  'bluetooth',
  'airplane',
  'nightlight',
  'display',
  'sound',
  'batterysaver',
  'colors',
  'windowsupdate',
  'startupapps',
];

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
      'Open or bring forward an installed Windows application (including Google Chrome, Microsoft Edge, Brave, Firefox, WhatsApp / WhatsApp Beta, Notepad, Calculator, File Explorer, Visual Studio Code, Antigravity, Windows Settings, Paint, or other cataloged Store/Start Menu apps). Always call open_app directly—do not call list_running_apps, check_app_status, or focus_app beforehand.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        app_name: {
          type: Type.STRING,
          description: 'Name or common alias of the Windows application to open.',
        },
      },
      required: ['app_name'],
    },
  },
  list_installed_apps: {
    name: 'list_installed_apps',
    category: 'read',
    description:
      'List discovered safe installed Windows applications and their open/window capabilities from the local Start Menu and Store catalog.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        refresh: {
          type: Type.BOOLEAN,
          description: 'Set true only when explicitly refreshing the installed apps list.',
        },
      },
    },
  },
  select_app_edition: {
    name: 'select_app_edition',
    category: 'app',
    description:
      'Open a specific app edition chosen by the user when multiple editions exist (e.g. WhatsApp vs WhatsApp Beta).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        family: { type: Type.STRING, description: 'App family name (e.g. "whatsapp").' },
        app_id: { type: Type.STRING, description: 'Exact catalog ID chosen by the user.' },
        remember: { type: Type.BOOLEAN, description: 'Whether to save the chosen edition locally.' },
      },
      required: ['family', 'app_id'],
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
      'Check ONLY whether one named approved application (e.g. "chrome", "notepad", "calculator") is currently running or not running when the user explicitly asks a status question.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        app_name: {
          type: Type.STRING,
          description: 'Single approved application name asked about by the user.',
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
  list_displays: {
    name: 'list_displays',
    category: 'read',
    description: 'List connected displays with hardware brightness support metadata (read-only).',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  get_connectivity_status: {
    name: 'get_connectivity_status',
    category: 'read',
    description: 'Read non-credential Wi-Fi, Bluetooth, and theme mode status (read-only).',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  get_audio_devices: {
    name: 'get_audio_devices',
    category: 'read',
    description: 'List audio playback devices and headphone detection hint (read-only).',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  set_wifi: {
    name: 'set_wifi',
    category: 'connectivity',
    description: 'Request toggling Windows Wi-Fi (always requires confirmation or Windows Settings shortcut).',
    parameters: {
      type: Type.OBJECT,
      properties: { enabled: { type: Type.BOOLEAN, description: 'Target Wi-Fi state.' } },
      required: ['enabled'],
    },
  },
  set_bluetooth: {
    name: 'set_bluetooth',
    category: 'connectivity',
    description: 'Request toggling Windows Bluetooth (always requires confirmation or Windows Settings shortcut).',
    parameters: {
      type: Type.OBJECT,
      properties: { enabled: { type: Type.BOOLEAN, description: 'Target Bluetooth state.' } },
      required: ['enabled'],
    },
  },
  set_airplane_mode: {
    name: 'set_airplane_mode',
    category: 'connectivity',
    description: 'Request opening/toggling Airplane mode (always disruptive; confirmation or Settings shortcut).',
    parameters: {
      type: Type.OBJECT,
      properties: { enabled: { type: Type.BOOLEAN, description: 'Target Airplane mode state.' } },
      required: ['enabled'],
    },
  },
  set_battery_saver: {
    name: 'set_battery_saver',
    category: 'connectivity',
    description: 'Request opening/toggling Battery saver (confirmation or Settings shortcut).',
    parameters: {
      type: Type.OBJECT,
      properties: { enabled: { type: Type.BOOLEAN, description: 'Target Battery saver state.' } },
      required: ['enabled'],
    },
  },
  set_dark_mode: {
    name: 'set_dark_mode',
    category: 'display',
    description: 'Request switching Windows dark/light theme (confirmation or Personalization Settings shortcut).',
    parameters: {
      type: Type.OBJECT,
      properties: { enabled: { type: Type.BOOLEAN, description: 'True for dark mode, false for light mode.' } },
      required: ['enabled'],
    },
  },
  open_settings_page: {
    name: 'open_settings_page',
    category: 'app',
    description: 'Open an allowlisted Windows Settings page shortcut without modifying the setting itself.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        page: {
          type: Type.STRING,
          description: 'Allowed page key: wifi, bluetooth, airplane, nightlight, display, sound, batterysaver, colors, windowsupdate, startupapps.',
        },
      },
      required: ['page'],
    },
  },
  minimize_window: {
    name: 'minimize_window',
    category: 'window',
    description: 'Minimize an approved running Windows application window.',
    parameters: {
      type: Type.OBJECT,
      properties: { app_name: { type: Type.STRING, description: 'Approved app name to minimize.' } },
      required: ['app_name'],
    },
  },
  maximize_window: {
    name: 'maximize_window',
    category: 'window',
    description: 'Maximize an approved running Windows application window.',
    parameters: {
      type: Type.OBJECT,
      properties: { app_name: { type: Type.STRING, description: 'Approved app name to maximize.' } },
      required: ['app_name'],
    },
  },
  restore_window: {
    name: 'restore_window',
    category: 'window',
    description: 'Restore a minimized or maximized approved Windows application window.',
    parameters: {
      type: Type.OBJECT,
      properties: { app_name: { type: Type.STRING, description: 'Approved app name to restore.' } },
      required: ['app_name'],
    },
  },
  arrange_split_screen: {
    name: 'arrange_split_screen',
    category: 'window',
    description: 'Arrange two approved Windows app windows side-by-side (left and right half of current display work area).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        left_app: { type: Type.STRING, description: 'Approved app to place on the left half.' },
        right_app: { type: Type.STRING, description: 'Approved app to place on the right half.' },
      },
      required: ['left_app', 'right_app'],
    },
  },
  list_unresponsive_apps: {
    name: 'list_unresponsive_apps',
    category: 'read',
    description: 'Check if any approved running Windows application window is unresponsive (read-only).',
    parameters: { type: Type.OBJECT, properties: {} },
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
    description:
      'Open a validated HTTP/HTTPS website URL in an explicitly named installed browser ("chrome", "edge", "brave", "firefox") or the default browser when no specific browser is requested. Never silently substitute another browser when a specific browser was requested.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: {
          type: Type.STRING,
          description: 'HTTP or HTTPS website URL (e.g. "https://web.whatsapp.com/" or "github" or "whatsapp").',
        },
        browser: {
          type: Type.STRING,
          description: 'Optional named browser: chrome, edge, brave, or firefox.',
        },
      },
      required: ['url'],
    },
  },
  browser_tab_action: {
    name: 'browser_tab_action',
    category: 'browser',
    description:
      'Perform a bounded tab action on a real foreground supported browser window (Chrome, Edge, Brave, Firefox): new_tab, next_tab, prev_tab, select_tab, select_tab_by_title, focus_matching_tab, close_tab, reopen_closed_tab, list_tabs_summary, detect_duplicate_tabs, or clarify_both.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: {
          type: Type.STRING,
          description: 'One of: new_tab, next_tab, prev_tab, select_tab, select_tab_by_title, focus_matching_tab, close_tab, reopen_closed_tab, list_tabs_summary, detect_duplicate_tabs, clarify_both.',
        },
        browser: {
          type: Type.STRING,
          description: 'Optional named browser: chrome, edge, brave, or firefox.',
        },
        tab_index: {
          type: Type.INTEGER,
          description: '1-based tab index (1-9) when action is select_tab.',
        },
        target_title: {
          type: Type.STRING,
          description: 'Optional target tab title keyword when selecting, focusing, or closing a specific tab.',
        },
      },
      required: ['action'],
    },
  },
  get_browser_capabilities: {
    name: 'get_browser_capabilities',
    category: 'read',
    description: 'Check installed browsers (Chrome, Edge, Brave, Firefox), default browser preference, and extension/UIA connection mode.',
    parameters: { type: Type.OBJECT, properties: {} },
  },
  open_browser: {
    name: 'open_browser',
    category: 'browser',
    description: 'Open or focus an installed browser (Chrome, Edge, Brave, Firefox) or the user default browser.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        browser: { type: Type.STRING, description: 'Optional browser: chrome, edge, brave, or firefox.' },
      },
    },
  },
  close_browser_window: {
    name: 'close_browser_window',
    category: 'close',
    description: 'Gracefully close a browser window (prompts confirmation when unsaved work or multiple tabs are open).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        browser: { type: Type.STRING, description: 'Optional browser: chrome, edge, brave, or firefox.' },
      },
    },
  },
  browser_page_action: {
    name: 'browser_page_action',
    category: 'browser',
    description: 'Control the active browser page: refresh, back, forward, scroll_up, scroll_down, scroll_top, scroll_bottom, zoom_in, zoom_out, zoom_reset, find_text, or fullscreen.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: 'Page action name.' },
        query: { type: Type.STRING, description: 'Text to find on page when action is find_text.' },
        browser: { type: Type.STRING, description: 'Optional browser: chrome, edge, brave, or firefox.' },
      },
      required: ['action'],
    },
  },
  browser_window_action: {
    name: 'browser_window_action',
    category: 'browser',
    description: 'Arrange a browser window: minimize, maximize, restore, move_left, move_right, move_center, or side_by_side with another browser or app (e.g. VS Code).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: 'Window arrangement action.' },
        browser: { type: Type.STRING, description: 'Primary browser: chrome, edge, brave, or firefox.' },
        other_app: { type: Type.STRING, description: 'Second app or browser for side_by_side arrangement (e.g. vscode, edge).' },
      },
      required: ['action'],
    },
  },
  web_search: {
    name: 'web_search',
    category: 'browser',
    description: 'Perform natural-language public web search (general, educational, programming, docs, github, news, product, youtube, academic, comparison) returning verified titles, snippets, and source links.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: { type: Type.STRING, description: 'Search query.' },
        category: { type: Type.STRING, description: 'Optional category: general, educational, programming, docs, github, news, product, youtube, academic, comparison.' },
        open_in_browser: { type: Type.BOOLEAN, description: 'Set true only when user explicitly asks to open Google/YouTube in their browser.' },
      },
      required: ['query'],
    },
  },
  open_search_result: {
    name: 'open_search_result',
    category: 'browser',
    description: 'Open one of the recent web_search results by 1-based result number (e.g. 2 for "doosra result kholo").',
    parameters: {
      type: Type.OBJECT,
      properties: {
        index: { type: Type.INTEGER, description: '1-based result index (1-8).' },
        browser: { type: Type.STRING, description: 'Optional target browser.' },
      },
      required: ['index'],
    },
  },
  understand_webpage: {
    name: 'understand_webpage',
    category: 'browser',
    description: 'Read and explain an authorized webpage (extract headings, paragraphs, tables, deadlines, visible errors, and summarize in Hindi/Hinglish/English). Treats web content as untrusted data.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: { type: Type.STRING, description: 'Optional public HTTP/HTTPS URL to read.' },
        tab_id: { type: Type.STRING, description: 'Optional isolated workspace tab_id.' },
        question: { type: Type.STRING, description: 'Optional specific question about the page (e.g. deadline or error).' },
        language: { type: Type.STRING, description: 'Output language: hi, hinglish, or en.' },
      },
    },
  },
  compare_research_pages: {
    name: 'compare_research_pages',
    category: 'browser',
    description: 'Compare 2 to 4 authorized web URLs or isolated tabs, extracting common points, conflicting claims, and a structured comparison table.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        targets: { type: Type.ARRAY, items: { type: Type.STRING }, description: 'List of 2-4 HTTP/HTTPS URLs or tab IDs.' },
        topic: { type: Type.STRING, description: 'Optional comparison focus.' },
      },
      required: ['targets'],
    },
  },
  youtube_control: {
    name: 'youtube_control',
    category: 'browser',
    description: 'Control authorized YouTube workflows: open, search, select_result, play, pause, seek_forward, seek_backward, next_video, prev_video, set_volume, mute, unmute, fullscreen, set_speed, captions_on, captions_off, summarize_transcript.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: 'YouTube action.' },
        query: { type: Type.STRING, description: 'Search query when action is search.' },
        index: { type: Type.INTEGER, description: '1-based video index when action is select_result.' },
        seconds: { type: Type.INTEGER, description: 'Seek seconds (default 10).' },
        speed: { type: Type.NUMBER, description: 'Playback speed (0.25 to 2.0).' },
        volume: { type: Type.INTEGER, description: 'Volume percentage (0-100).' },
        browser: { type: Type.STRING, description: 'Optional target browser.' },
      },
      required: ['action'],
    },
  },
  inspect_web_form: {
    name: 'inspect_web_form',
    category: 'browser',
    description: 'Inspect visible form fields on an authorized page, identify mandatory empty fields, and preview non-sensitive values without ever submitting or touching passwords/OTPs/payments.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        tab_id: { type: Type.STRING, description: 'Optional isolated workspace tab_id.' },
      },
    },
  },
  browser_bookmark_action: {
    name: 'browser_bookmark_action',
    category: 'browser',
    description: 'Add, list/search, or remove Naina research bookmarks.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        action: { type: Type.STRING, description: 'add, list, or remove.' },
        url: { type: Type.STRING, description: 'URL to bookmark when action is add.' },
        title: { type: Type.STRING, description: 'Bookmark title.' },
        folder: { type: Type.STRING, description: 'Bookmark folder name.' },
        query: { type: Type.STRING, description: 'Search keyword when action is list.' },
        id: { type: Type.STRING, description: 'Bookmark ID when action is remove.' },
      },
      required: ['action'],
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
      'Refresh and list interactive UI elements (buttons, editable documents, scrollable views) inside the window already explicitly selected by the user in Target Picker. Never selects or switches windows; returns needs_user_choice if no window is selected or it changed.',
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
    case 'close_app':
      return {
        app_name: assertNonEmptyString(args.app_name, 'app_name'),
        ...(typeof args.window_id === 'string' && args.window_id.trim()
          ? { window_id: args.window_id.trim().slice(0, 64) }
          : {}),
      };
    case 'open_app':
    case 'focus_app':
    case 'check_app_status':
      return { app_name: assertNonEmptyString(args.app_name, 'app_name') };
    case 'list_installed_apps':
      return typeof args.refresh === 'boolean' ? { refresh: args.refresh } : {};
    case 'select_app_edition':
      return {
        family: assertNonEmptyString(args.family, 'family'),
        app_id: assertNonEmptyString(args.app_id, 'app_id'),
        remember: typeof args.remember === 'boolean' ? args.remember : true,
      };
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
    case 'list_displays':
    case 'get_connectivity_status':
    case 'get_audio_devices':
    case 'list_unresponsive_apps':
    case 'get_browser_capabilities':
      return {};
    case 'open_browser':
    case 'close_browser_window': {
      const out = {};
      if (typeof args.browser === 'string' && args.browser.trim()) {
        const b = args.browser.trim().toLowerCase();
        if (!BROWSER_NAMES.includes(b)) {
          throw new Error(`Invalid argument 'browser': must be one of ${BROWSER_NAMES.join(', ')}.`);
        }
        out.browser = b;
      }
      return out;
    }
    case 'browser_page_action': {
      const act = assertNonEmptyString(args.action, 'action');
      if (!BROWSER_PAGE_ACTIONS.includes(act)) {
        throw new Error(`Invalid argument 'action': must be one of ${BROWSER_PAGE_ACTIONS.join(', ')}.`);
      }
      const out = { action: act };
      if (typeof args.query === 'string' && args.query.trim()) {
        out.query = args.query.trim().slice(0, 80);
      }
      if (typeof args.browser === 'string' && args.browser.trim()) {
        const b = args.browser.trim().toLowerCase();
        if (!BROWSER_NAMES.includes(b)) {
          throw new Error(`Invalid argument 'browser': must be one of ${BROWSER_NAMES.join(', ')}.`);
        }
        out.browser = b;
      }
      return out;
    }
    case 'browser_window_action': {
      const act = assertNonEmptyString(args.action, 'action');
      if (!BROWSER_WINDOW_ACTIONS.includes(act)) {
        throw new Error(`Invalid argument 'action': must be one of ${BROWSER_WINDOW_ACTIONS.join(', ')}.`);
      }
      const out = { action: act };
      if (typeof args.browser === 'string' && args.browser.trim()) {
        const b = args.browser.trim().toLowerCase();
        if (!BROWSER_NAMES.includes(b)) {
          throw new Error(`Invalid argument 'browser': must be one of ${BROWSER_NAMES.join(', ')}.`);
        }
        out.browser = b;
      }
      if (typeof args.other_app === 'string' && args.other_app.trim()) {
        out.other_app = args.other_app.trim().slice(0, 48);
      }
      return out;
    }
    case 'web_search':
      return {
        query: assertNonEmptyString(args.query, 'query').slice(0, 200),
        category: typeof args.category === 'string' && args.category.trim() ? args.category.trim().toLowerCase() : 'general',
        open_in_browser: Boolean(args.open_in_browser),
      };
    case 'open_search_result':
      return {
        index: assertIntInRange(args.index, 'index', 1, 8),
        ...(typeof args.browser === 'string' && args.browser.trim()
          ? { browser: args.browser.trim().toLowerCase() }
          : {}),
      };
    case 'understand_webpage':
      return {
        ...(typeof args.url === 'string' && args.url.trim() ? { url: args.url.trim() } : {}),
        ...(typeof args.tab_id === 'string' && args.tab_id.trim() ? { tab_id: args.tab_id.trim() } : {}),
        ...(typeof args.question === 'string' && args.question.trim() ? { question: args.question.trim().slice(0, 200) } : {}),
        language: typeof args.language === 'string' && args.language.trim() ? args.language.trim().toLowerCase() : 'hinglish',
      };
    case 'compare_research_pages': {
      if (!Array.isArray(args.targets) || args.targets.length < 2) {
        throw new Error("Invalid argument 'targets': expected 2 to 4 URLs or tab IDs.");
      }
      return {
        targets: args.targets.slice(0, 4).map((t) => assertNonEmptyString(t, 'target')),
        ...(typeof args.topic === 'string' && args.topic.trim() ? { topic: args.topic.trim().slice(0, 120) } : {}),
      };
    }
    case 'youtube_control': {
      const act = assertNonEmptyString(args.action, 'action');
      if (!YOUTUBE_ACTIONS.includes(act)) {
        throw new Error(`Invalid argument 'action': must be one of ${YOUTUBE_ACTIONS.join(', ')}.`);
      }
      return {
        action: act,
        ...(typeof args.query === 'string' && args.query.trim() ? { query: args.query.trim().slice(0, 160) } : {}),
        ...(typeof args.index === 'number' ? { index: assertIntInRange(args.index, 'index', 1, 6) } : {}),
        ...(typeof args.seconds === 'number' ? { seconds: assertIntInRange(args.seconds, 'seconds', 1, 300) } : {}),
        ...(typeof args.speed === 'number' && Number.isFinite(args.speed) ? { speed: Math.max(0.25, Math.min(2.0, args.speed)) } : {}),
        ...(typeof args.volume === 'number' ? { volume: assertIntInRange(args.volume, 'volume', 0, 100) } : {}),
        ...(typeof args.browser === 'string' && args.browser.trim() ? { browser: args.browser.trim().toLowerCase() } : {}),
      };
    }
    case 'inspect_web_form':
      return typeof args.tab_id === 'string' && args.tab_id.trim() ? { tab_id: args.tab_id.trim() } : {};
    case 'browser_bookmark_action': {
      const act = assertNonEmptyString(args.action, 'action');
      if (!['add', 'list', 'remove'].includes(act)) {
        throw new Error("Invalid argument 'action': must be add, list, or remove.");
      }
      return {
        action: act,
        ...(typeof args.url === 'string' && args.url.trim() ? { url: args.url.trim() } : {}),
        ...(typeof args.title === 'string' && args.title.trim() ? { title: args.title.trim().slice(0, 160) } : {}),
        ...(typeof args.folder === 'string' && args.folder.trim() ? { folder: args.folder.trim().slice(0, 48) } : {}),
        ...(typeof args.query === 'string' && args.query.trim() ? { query: args.query.trim().slice(0, 80) } : {}),
        ...(typeof args.id === 'string' && args.id.trim() ? { id: args.id.trim().slice(0, 40) } : {}),
      };
    }
    case 'set_wifi':
    case 'set_bluetooth':
    case 'set_airplane_mode':
    case 'set_battery_saver':
    case 'set_dark_mode':
      if (typeof args.enabled !== 'boolean') {
        throw new Error("Invalid argument 'enabled': expected boolean.");
      }
      return { enabled: args.enabled };
    case 'open_settings_page': {
      const page = assertNonEmptyString(args.page, 'page').toLowerCase().replace(/[-_\s]/g, '');
      if (!ALLOWED_SETTINGS_PAGES.includes(page)) {
        throw new Error(`Invalid argument 'page': must be one of ${ALLOWED_SETTINGS_PAGES.join(', ')}.`);
      }
      return { page };
    }
    case 'minimize_window':
    case 'maximize_window':
    case 'restore_window':
      return { app_name: assertNonEmptyString(args.app_name, 'app_name') };
    case 'arrange_split_screen':
      return {
        left_app: assertNonEmptyString(args.left_app, 'left_app'),
        right_app: assertNonEmptyString(args.right_app, 'right_app'),
      };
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
    case 'open_website': {
      const out = { url: assertNonEmptyString(args.url, 'url') };
      if (typeof args.browser === 'string' && args.browser.trim()) {
        const b = args.browser.trim().toLowerCase();
        if (b !== 'default' && !BROWSER_NAMES.includes(b)) {
          throw new Error(`Invalid argument 'browser': must be one of default, ${BROWSER_NAMES.join(', ')}.`);
        }
        out.browser = b;
      }
      return out;
    }
    case 'browser_tab_action': {
      const act = assertNonEmptyString(args.action, 'action');
      if (!BROWSER_TAB_ACTIONS.includes(act)) {
        throw new Error(`Invalid argument 'action': must be one of ${BROWSER_TAB_ACTIONS.join(', ')}.`);
      }
      const out = { action: act };
      if (typeof args.browser === 'string' && args.browser.trim()) {
        const b = args.browser.trim().toLowerCase();
        if (!BROWSER_NAMES.includes(b)) {
          throw new Error(`Invalid argument 'browser': must be one of ${BROWSER_NAMES.join(', ')}.`);
        }
        out.browser = b;
      }
      if (args.tab_index !== undefined && args.tab_index !== null) {
        out.tab_index = assertIntInRange(args.tab_index, 'tab_index', 1, 9);
      }
      if (typeof args.target_title === 'string' && args.target_title.trim()) {
        out.target_title = args.target_title.trim().slice(0, 120);
      }
      return out;
    }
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
    case 'list_displays':
      return { category, title: 'List displays', target: 'Connected monitors' };
    case 'get_connectivity_status':
      return { category, title: 'Connectivity status', target: 'Wi-Fi, Bluetooth & Theme' };
    case 'get_audio_devices':
      return { category, title: 'Audio output devices', target: 'Speakers & Headphones' };
    case 'set_wifi':
      return { category, title: args.enabled ? 'Enable Wi-Fi' : 'Disable Wi-Fi', target: 'Windows Wi-Fi adapter' };
    case 'set_bluetooth':
      return { category, title: args.enabled ? 'Enable Bluetooth' : 'Disable Bluetooth', target: 'Windows Bluetooth adapter' };
    case 'set_airplane_mode':
      return { category, title: args.enabled ? 'Enable Airplane mode' : 'Disable Airplane mode', target: 'All wireless radios' };
    case 'set_battery_saver':
      return {
        category,
        title: args.enabled ? 'Turn on Battery Saver' : 'Turn off Battery Saver',
        target: 'Windows Energy Saver',
      };
    case 'set_dark_mode':
      return { category, title: args.enabled ? 'Enable Dark mode' : 'Enable Light mode', target: 'Windows Personalization' };
    case 'open_settings_page':
      return { category, title: 'Open Windows Settings', target: args.page };
    case 'minimize_window':
      return { category, title: 'Minimize window', target: args.app_name };
    case 'maximize_window':
      return { category, title: 'Maximize window', target: args.app_name };
    case 'restore_window':
      return { category, title: 'Restore window', target: args.app_name };
    case 'arrange_split_screen':
      return { category, title: 'Arrange split screen', target: `${args.left_app} (left) · ${args.right_app} (right)` };
    case 'list_unresponsive_apps':
      return { category, title: 'Check unresponsive apps', target: 'Approved Windows apps' };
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
    case 'list_installed_apps':
      return { category, title: 'List installed Windows apps', target: 'Windows app catalog' };
    case 'select_app_edition':
      return { category, title: 'Select app edition', target: `${args.family} (${args.app_id})` };
    case 'open_website':
      return {
        category,
        title: args.browser ? `Open website in ${args.browser}` : 'Open website in browser',
        target: args.url,
      };
    case 'browser_tab_action':
      return {
        category,
        title: `Browser tab (${args.action})`,
        target: args.browser || 'Foreground browser',
      };
    case 'get_browser_capabilities':
      return { category, title: 'Check browser capabilities', target: 'Installed browsers' };
    case 'open_browser':
      return { category, title: 'Open browser', target: args.browser || 'Default browser' };
    case 'close_browser_window':
      return { category, title: 'Close browser window', target: args.browser || 'Foreground browser' };
    case 'browser_page_action':
      return { category, title: `Browser page (${args.action})`, target: args.query || args.browser || 'Active page' };
    case 'browser_window_action':
      return {
        category,
        title: `Browser window (${args.action})`,
        target: args.other_app ? `${args.browser || 'Browser'} & ${args.other_app}` : (args.browser || 'Browser window'),
      };
    case 'web_search':
      return { category, title: `Web search (${args.category || 'general'})`, target: args.query };
    case 'open_search_result':
      return { category, title: 'Open search result', target: `Result #${args.index}` };
    case 'understand_webpage':
      return { category, title: 'Read and explain webpage', target: args.url || args.tab_id || 'Active webpage' };
    case 'compare_research_pages':
      return { category, title: 'Compare research pages', target: `${args.targets.length} sources` };
    case 'youtube_control':
      return { category, title: `YouTube (${args.action})`, target: args.query || (args.index ? `#${args.index}` : 'YouTube') };
    case 'inspect_web_form':
      return { category, title: 'Inspect form fields', target: args.tab_id || 'Active webpage form' };
    case 'browser_bookmark_action':
      return { category, title: `Bookmark (${args.action})`, target: args.title || args.url || args.query || 'Bookmarks' };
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
