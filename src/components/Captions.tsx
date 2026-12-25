import { useEffect, useRef } from 'react';
import type { CaptionEntry } from '../types';

function CaptionArt() {
  return (
    <svg width="108" height="78" viewBox="0 0 108 78" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="bubble" x2=".8" y2="1">
          <stop stopColor="#bdafff" stopOpacity=".45" />
          <stop offset="1" stopColor="#6c56b6" stopOpacity=".3" />
        </linearGradient>
      </defs>
      <g strokeWidth="1.6" strokeLinejoin="round">
        <path d="M58 31h16a12 12 0 0 1 12 12v7a11 11 0 0 1-5 9v9l-12-7H58a12 12 0 0 1-12-12v-6a12 12 0 0 1 12-12Z" fill="#302949" stroke="#7869ad"/>
        <path d="M34 14h22a14 14 0 0 1 14 14v9a14 14 0 0 1-14 14H41l-14 9v-11q-7-4-7-12v-9a14 14 0 0 1 14-14Z" stroke="#baabfb" fill="url(#bubble)"/>
      </g>
      <g fill="#deceff">
        <circle cx="35" cy="33" r="2.6"/><circle cx="45" cy="33" r="2.6"/><circle cx="55" cy="33" r="2.6"/>
        <path d="M83 5q1 10 10 11-9 1-10 11-1-10-10-11 9-1 10-11M11 39q1 6 6 7-5 1-6 7-1-6-6-7 5-1 6-7" />
        <circle cx="99" cy="34" r="1.5"/><circle cx="24" cy="8" r="1.5"/>
      </g>
    </svg>
  );
}

interface CaptionsProps {
  enabled: boolean;
  locked: boolean;
  entries: CaptionEntry[];
  onClear: () => void;
  onToggle: () => void;
}

export function Captions({enabled, locked, entries, onClear, onToggle}: CaptionsProps) {
  const list = useRef<HTMLUListElement>(null);
  const follow = useRef(true);
  const last = entries.at(-1);
  useEffect(() => {
    if (!last) follow.current = true;
    if (list.current && follow.current) list.current.scrollTop = list.current.scrollHeight;
  }, [last, enabled]);
  return (
    <section className="captions" aria-label="Live captions">
      <div className="section-title">
        <h2>Live captions</h2>
        {entries.length > 0 && <button className="clear" type="button" onClick={onClear}>Clear</button>}
        <button type="button" role="switch" className="switch" aria-label="Live captions"
          title={locked ? 'End the session to change captions' : 'Live captions'}
          aria-checked={enabled} disabled={locked} onClick={onToggle} />
      </div>
      {enabled && entries.length ? (
        <ul ref={list} role="log" className="transcript" data-testid="captions-list"
          onScroll={e => {
            const el = e.currentTarget;
            follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 32;
          }}>
          {entries.map(entry => (
            <li key={entry.id} data-speaker={entry.speaker}>
              <b>{entry.speaker === 'naina' ? 'Naina' : 'You'}</b>
              <p>{entry.text}</p>
            </li>
          ))}
        </ul>
      ) : (
        <div className="empty-captions">
          <CaptionArt/>
          <p>{enabled ? 'Your conversation will appear here' : 'Live captions are off'}</p>
          {enabled && <small>Captions are kept only for this session.</small>}
        </div>
      )}
    </section>
  );
}
