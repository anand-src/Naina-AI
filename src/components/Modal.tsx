import { useEffect, useRef, type ReactNode } from 'react';

export function Modal({ label, onDismiss, children, open = true }: {
  open?: boolean; label: string; onDismiss: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    if (open) dialog.showModal();
    return () => dialog.close();
  }, [open]);
  return (
    <dialog ref={ref} aria-label={label} onCancel={event => {
      event.preventDefault();
      onDismiss();
    }}>
      {children}
    </dialog>
  );
}
