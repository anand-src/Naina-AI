import { useEffect, useRef, type ReactNode } from 'react';

export function Modal({ label, onDismiss, children, open = true, className }: {
  open?: boolean; label: string; onDismiss: () => void; children: ReactNode; className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open) {
      openerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      if (!dialog.open) dialog.showModal();
    }
    return () => {
      if (dialog.open) dialog.close();
      const opener = openerRef.current;
      openerRef.current = null;
      if (opener && opener.isConnected && typeof opener.focus === 'function') {
        requestAnimationFrame(() => {
          try {
            opener.focus();
          } catch {
            // ignore detached focus target
          }
        });
      }
    };
  }, [open]);

  return (
    <dialog
      ref={ref}
      className={className}
      aria-label={label}
      onCancel={event => {
        event.preventDefault();
        onDismiss();
      }}
    >
      {children}
    </dialog>
  );
}
