import { useId, useLayoutEffect, useRef, type ReactNode } from 'react';

/** The longest that systems usually wait for the second click. */
const DOUBLE_CLICK_MS = 500;

export interface DialogProps {
  title: string;
  /** `panel` fills the right side of the window. */
  variant?: 'box' | 'panel';
  /** Also called for Escape. */
  onClose: () => void;
  children: ReactNode;
}

/** A modal dialog, open for as long as it's rendered. */
export function Dialog({ title, variant = 'box', onClose, children }: DialogProps) {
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
    >
      <h2 id={titleId} className="dialog-title">
        {title}
      </h2>
      {children}
    </dialog>
  );
}

/** The second click of a double click on "Close" would hit whatever is behind the dialog, such as "Log out". */
function ignoreRestOfDoubleClick() {
  const ignoreRepeatedClick = (clickEvent: MouseEvent) => {
    if (clickEvent.detail > 1) {
      clickEvent.preventDefault();
      clickEvent.stopPropagation();
    }
  };

  // Its mousedown too: that would take the focus.
  document.addEventListener('mousedown', ignoreRepeatedClick, { capture: true });
  document.addEventListener('click', ignoreRepeatedClick, { capture: true });

  setTimeout(() => {
    document.removeEventListener('mousedown', ignoreRepeatedClick, { capture: true });
    document.removeEventListener('click', ignoreRepeatedClick, { capture: true });
  }, DOUBLE_CLICK_MS);
}
