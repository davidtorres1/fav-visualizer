import type { Device } from '@fav/shared';
import { useEffect, useRef } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { useFocusRescue } from '../../lib/use-focus-rescue.ts';
import { useCurrentTime } from '../../lib/use-current-time.ts';
import type { useCreatePairingCode } from './api.ts';

export interface PairingCodeDialogProps {
  /** The page asks for the first code, as part of the click that opens this. */
  pairingCodeMutation: ReturnType<typeof useCreatePairingCode>;
  /** The browser that used the code, once one did. */
  connectedDevice: Device | undefined;
  onClose: () => void;
}

export function PairingCodeDialog({ pairingCodeMutation, connectedDevice, onClose }: PairingCodeDialogProps) {
  const { data: pairingCode, error: codeError, isPending, mutate: requestCode } = pairingCodeMutation;

  const doneButtonRef = useRef<HTMLButtonElement>(null);

  const cancelButtonRef = useRef<HTMLButtonElement>(null);

  // Asking for another code removes the button that did it.
  useFocusRescue(cancelButtonRef, `${isPending} ${pairingCode?.code}`);

  const isConnected = connectedDevice !== undefined;

  useEffect(() => {
    if (isConnected) {
      doneButtonRef.current?.focus();
    }
  }, [isConnected]);

  if (connectedDevice) {
    return (
      <Dialog title="Browser connected" onClose={onClose}>
        <p role="status">{connectedDevice.name} is connected. Its bookmarks will show up here soon.</p>
        <div className="dialog-actions">
          <button ref={doneButtonRef} type="button" className="button" onClick={onClose}>
            Done
          </button>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title="Connect a browser" onClose={onClose}>
      <p>Open the fav-visualizer extension in the browser you want to connect, and enter this code.</p>
      {/* Always there, so that screen readers say when the code arrives. */}
      <p aria-live="polite" className={pairingCode ? 'visually-hidden' : undefined}>
        {isPending ? 'Getting a code…' : pairingCode && 'The code is ready.'}
      </p>
      {codeError && (
        <p role="alert" className="field-error">
          Couldn’t get a code. {codeError.message}
        </p>
      )}
      {pairingCode && <PairingCode key={pairingCode.code} {...pairingCode} onRequestNew={requestCode} />}
      <div className="dialog-actions">
        <button ref={cancelButtonRef} type="button" className="button button-quiet" onClick={onClose}>
          Cancel
        </button>
        {codeError && (
          <button
            type="button"
            className="button"
            onClick={() => {
              requestCode();
            }}
          >
            Try again
          </button>
        )}
      </div>
    </Dialog>
  );
}

interface PairingCodeProps {
  code: string;
  expiresAt: string;
  onRequestNew: () => void;
}

function PairingCode({ code, expiresAt, onRequestNew }: PairingCodeProps) {
  const remainingSeconds = Math.ceil((Date.parse(expiresAt) - useCurrentTime(1_000)) / 1_000);

  if (remainingSeconds <= 0) {
    return (
      <div className="pairing-code">
        <p role="status">This code expired.</p>
        <button
          type="button"
          className="button"
          onClick={() => {
            onRequestNew();
          }}
        >
          Get a new code
        </button>
      </div>
    );
  }

  return (
    <div className="pairing-code">
      <p className="pairing-code-text">{code}</p>
      <p className="pairing-code-time">Expires in {formatCountdown(remainingSeconds)}</p>
    </div>
  );
}

function formatCountdown(totalSeconds: number): string {
  return `${Math.floor(totalSeconds / 60)}:${String(totalSeconds % 60).padStart(2, '0')}`;
}
