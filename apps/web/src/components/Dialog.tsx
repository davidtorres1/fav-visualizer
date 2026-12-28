import { useId, useLayoutEffect, useRef, type MouseEvent, type ReactNode } from 'react';
import { ignoreRestOfDoubleClick } from '../lib/ignore-double-click.ts';

export interface DialogProps {
  title: string;
  /** `panel` fills the right side of the window. A click beside it closes it. */
  variant?: 'box' | 'panel';
  /** Also called for Escape, and for a click beside a panel. */
  onClose: () => void;
  children: ReactNode;
}

/** A modal dialog, open for as long as it's rendered. */
export function Dialog({ title, variant = 'box', onClose, children }: DialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);

  const titleId = useId();

  /** Selecting text can end outside, which is a click there too. */
  const isPressedOutsideRef = useRef(false);

  // A layout effect, because it cleans up before React removes the dialog from the
  // page. Closed any later, it couldn't give the focus back.
  useLayoutEffect(() => {
    const dialogElement = dialogRef.current!;

    // Not the `open` attribute: only showModal traps the focus and gives it back.
    dialogElement.showModal();

    return () => {
      dialogElement.close();

      ignoreRestOfDoubleClick();
    };
  }, []);

  return (
    <dialog
      ref={dialogRef}
      className={variant === 'panel' ? 'dialog dialog-panel' : 'dialog'}
      aria-labelledby={titleId}
      onCancel={(cancelEvent) => {
        // React removes it, so that the browser and the state can't disagree.
        cancelEvent.preventDefault();

        onClose();
      }}
      onMouseDown={(pressEvent) => {
        // Not the second click of a double click on what opened it.
        isPressedOutsideRef.current = pressEvent.detail === 1 && isOutsideDialog(pressEvent);
      }}
      onClick={(clickEvent) => {
        if (variant === 'panel' && isPressedOutsideRef.current && isOutsideDialog(clickEvent)) {
          onClose();
        }
      }}
    >
      <h2 id={titleId} className="dialog-title">
        {title}
      </h2>
      {children}
    </dialog>
  );
}

/** The backdrop belongs to the dialog element, and so does its padding: only the position tells them apart. */
function isOutsideDialog({ target, currentTarget, clientX, clientY }: MouseEvent<HTMLDialogElement>): boolean {
  if (target !== currentTarget) {
    return false;
  }

  const { left, right, top, bottom } = currentTarget.getBoundingClientRect();

  return clientX < left || clientX > right || clientY < top || clientY > bottom;
}
