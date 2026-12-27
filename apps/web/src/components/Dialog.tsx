import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

export interface DialogProps {
  title: string;
  /** Also called for Escape. */
  onClose: () => void;
  children: ReactNode;
}

/** A modal dialog, open for as long as it's rendered. */
export function Dialog({ title, onClose, children }: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  const titleId = useId();

  // A layout effect, because it cleans up before React removes the dialog from the
  // page. Closed any later, it couldn't give the focus back.
  useLayoutEffect(() => {
    const dialogElement = dialogRef.current!;

    // Not the `open` attribute: only showModal traps the focus and gives it back.
    dialogElement.showModal();

    return () => {
      dialogElement.close();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className="dialog"
      aria-labelledby={titleId}
      onCancel={(cancelEvent) => {
        // React removes it, so that the browser and the state can't disagree.
        cancelEvent.preventDefault();

        onClose();
      }}
    >
      <h2 id={titleId} className="dialog-title">
        {title}
      </h2>
      {children}
    </dialog>
  );
}
