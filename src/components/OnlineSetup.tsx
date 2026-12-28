import { useEffect, useRef, useState } from 'react';
import { desktopBridge } from '../desktop/desktopBridge';
import type { DesktopSecretStatus } from '../../electron/types';
import './online-setup.css';

interface Props {
  protectedStorage: boolean;
  onSaved: (status: DesktopSecretStatus) => void;
  onSession: (key: string) => void;
  onDismiss: () => void;
  onProviders: () => void;
}

export function OnlineSetup({ protectedStorage, onSaved, onSession, onDismiss, onProviders }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [save, setSave] = useState(protectedStorage);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    field.current?.focus();
    return () => el.close();
  }, []);
  async function submit() {
    if (busy) return;
    const key = field.current?.value.trim() || '';
    if (key.length < 16 || key.length > 256 || !/^[A-Za-z0-9_-]+$/.test(key)) {
      setError('Paste the API key only. Check for missing characters or spaces.');
      field.current?.focus();
      return;
    }
    setError('');
    if (!save) { onSession(key); return; }
    setBusy(true);
    try {
      const result = await desktopBridge.secrets.setKey(key);
      if (result.ok && result.status?.hasSavedKey) onSaved(result.status);
      else setError('Could not save the key. Uncheck Remember to use it this session.');
    } catch {
      setError('Windows could not save the key. Try again or uncheck Remember.');
    } finally {
      setBusy(false);
    }
  }
  return <dialog ref={dialog} className="online-setup" aria-labelledby="setup-heading"
    onCancel={event => { event.preventDefault(); if (!busy) onDismiss(); }}>
    <form onSubmit={event => { event.preventDefault(); void submit(); }}>
      <div className="setup-brand">✦ &nbsp; NAINA AI</div>
      <h2 id="setup-heading">Connect Gemini</h2>
      <p>Use your own Gemini API key for chat and live voice. You can get one in Google AI Studio at <strong>aistudio.google.com/apikey</strong>.</p>
      <label htmlFor="setup-gemini">Gemini API key</label>
      <input id="setup-gemini" ref={field} type="password" autoComplete="off" spellCheck={false}
        disabled={busy} placeholder="Paste your API key" aria-invalid={!!error} onChange={()=>setError('')} />
      {protectedStorage ? <label className="remember"><input type="checkbox" disabled={busy}
        checked={save} onChange={e=>setSave(e.target.checked)} />Remember on this PC with Windows encryption</label>
        : <small>Windows encryption unavailable. This key will only be used until you close Naina.</small>}
      {error && <div className="setup-error" role="alert">{error}</div>}
      <small>Google checks the key when you start a chat or call. Live calls send microphone audio to Google. API usage may incur charges.</small>
      <button type="submit" disabled={busy}>{busy ? 'Saving…' : save ? 'Save and continue' : 'Use for this session'}</button>
      <div className="setup-links">
        <button type="button" disabled={busy} onClick={onProviders}>Other providers</button>
        <button type="button" disabled={busy} onClick={onDismiss}>Skip for now</button>
      </div>
    </form>
  </dialog>;
}
