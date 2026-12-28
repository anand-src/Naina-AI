import { useState } from 'react';
import { Icon } from './Icon';

export const menuGroups = [
  {
    label: 'Companion',
    items: [
      ['Home', 'home'],
      ['Conversations', 'chat'],
    ],
  },
  {
    label: 'Abilities',
    items: [
      ['Screen Vision', 'eye'],
      ['Apps & Windows', 'pc'],
      ['Files', 'folder'],
      ['Tasks', 'tasks'],
    ],
  },
  {
    label: 'Personal',
    items: [
      ['Memory', 'brain'],
      ['Personalization', 'sliders'],
      ['Settings', 'settings'],
    ],
  },
] as const;

export const menu: readonly (readonly [string, string])[] = menuGroups.flatMap(
  (group) => [...group.items] as readonly (readonly [string, string])[]
);

export function Rail({ active, onPick, name, onName }: {
  active: string;
  onPick: (label: string) => void;
  name: string;
  onName: (v: string) => void;
}) {
  const [edit, setEdit] = useState(false);
  const display = name.trim() || 'You';

  return (
    <nav className="tn-rail" aria-label="Main">
      <div className="tn-rail-groups">
        {menuGroups.map((group, groupIdx) => (
          <div className="tn-rail-group" key={group.label} role="group" aria-label={group.label}>
            {groupIdx > 0 && <div className="tn-rail-sep" aria-hidden="true" />}
            <span className="tn-rail-label">{group.label}</span>
            {group.items.map(([item, icon]) => (
              <button
                type="button"
                key={item}
                title={item}
                aria-label={item}
                aria-current={active.toLowerCase() === item.toLowerCase() ? 'page' : undefined}
                onClick={() => onPick(item)}
              >
                <Icon name={icon} size={22} />
                <span>{item}</span>
              </button>
            ))}
          </div>
        ))}
      </div>

      {edit && (
        <form
          className="tn-name"
          onSubmit={(e) => {
            e.preventDefault();
            const v = String(new FormData(e.currentTarget).get('name') ?? '').trim();
            if (v) onName(v);
            setEdit(false);
          }}
        >
          <label>
            Display name
            <input name="name" autoFocus defaultValue={display} required maxLength={26} />
          </label>
          <button type="button" onClick={() => setEdit(false)}>Cancel</button>
          <button type="submit">Save</button>
        </form>
      )}

      <button
        type="button"
        title="Edit display name"
        aria-label="Edit display name"
        className="tn-user"
        onClick={() => setEdit((v) => !v)}
      >
        <i>{Array.from(display)[0]?.toUpperCase() || 'A'}</i>
        <span className="tn-user-meta">
          <strong>{display}</strong>
          <small>Local Desktop</small>
        </span>
        <Icon name="down" size={16} />
      </button>
    </nav>
  );
}

export function ChatBox({ live, enabled, onSend, onFiles, onTrySkill }: {
  live: boolean;
  enabled: boolean;
  onSend: (v: string) => boolean;
  onFiles: () => void;
  onTrySkill?: (v: string) => Promise<boolean>;
}) {
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState('');
  return (
    <div className="tn-compose">
      {notice && <p role="status">{notice}</p>}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const trimmed = draft.trim();
          if (!trimmed) return;
          if (!live) {
            if (onTrySkill) {
              void onTrySkill(trimmed).then((handled) => {
                if (handled) {
                  setDraft('');
                  setNotice('');
                } else {
                  setNotice('Start a conversation for live chat, or type /skills or a lookup query.');
                }
              });
              return;
            }
            setNotice('Start a conversation to send your message.');
            return;
          }
          if (!enabled) {
            setNotice('Turn on captions before starting to see chat messages.');
            return;
          }
          if (onSend(trimmed)) {
            setDraft('');
            setNotice('');
          } else {
            setNotice('Connection unavailable. Please try again.');
          }
        }}
      >
        <input
          id="tn-message"
          autoComplete="off"
          aria-label="Message Naina"
          maxLength={2000}
          placeholder="Message Naina..."
          value={draft}
          onChange={(e) => {
            setDraft(e.target.value);
            setNotice('');
          }}
        />
        <button
          type="button"
          onClick={onFiles}
          aria-label="Open local file tools"
          title="Open local file tools"
        >
          <Icon name="paperclip" size={21} />
        </button>
        <button
          type="submit"
          disabled={!draft.trim()}
          title="Send message"
          aria-label="Send message"
        >
          <Icon name="send" size={21} />
        </button>
      </form>
      <small className="tn-compose-note">Naina can make mistakes. Check important info.</small>
    </div>
  );
}
