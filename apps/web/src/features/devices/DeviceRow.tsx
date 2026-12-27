import { RenameDeviceRequest, type Browser, type Device } from '@fav/shared';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { findFormErrors } from '../../lib/form-errors.ts';
import { formatTimeAgo } from '../../lib/time-ago.ts';
import { useDisconnectDevice, useRenameDevice } from './api.ts';

const BROWSER_LABELS: Record<Browser, string> = {
  chrome: 'Chrome',
  brave: 'Brave',
  edge: 'Edge',
  vivaldi: 'Vivaldi',
  other: 'Other browser',
};

export interface DeviceRowProps {
  device: Device;
  currentTimeMs: number;
}

export function DeviceRow({ device, currentTimeMs }: DeviceRowProps) {
  const [openPart, setOpenPart] = useState<'rename' | 'disconnect' | null>(null);

  // Here rather than in the form and the dialog: those can be closed before the
  // answer arrives, and a failure must still be told.
  const renameMutation = useRenameDevice(device.id);

  const disconnectMutation = useDisconnectDevice(device.id);

  const renameButtonRef = useRef<HTMLButtonElement>(null);

  const wasRenamingRef = useRef(false);

  // The rename form replaces its own button, so give the focus back to it.
  useEffect(() => {
    if (wasRenamingRef.current && openPart === null) {
      renameButtonRef.current?.focus();
    }

    wasRenamingRef.current = openPart === 'rename';
  }, [openPart]);

  const openRename = () => {
    renameMutation.reset();

    setOpenPart('rename');
  };

  const openDisconnect = () => {
    disconnectMutation.reset();

    setOpenPart('disconnect');
  };

  const closePart = () => {
    setOpenPart(null);
  };

  if (openPart === 'rename') {
    return (
      <li className="device-row">
        <RenameForm device={device} renameMutation={renameMutation} onClose={closePart} />
      </li>
    );
  }

  return (
    <li className="device-row">
      <div className="device-text">
        <h2 className="device-name">{device.name}</h2>
        <p className="device-detail">
          {BROWSER_LABELS[device.browser]} ·{' '}
          {device.lastSeenAt ? `last seen ${formatTimeAgo(device.lastSeenAt, currentTimeMs)}` : 'not seen yet'}
          {device.pendingOps > 0 && ` · ${formatPendingChanges(device.pendingOps)}`}
          {device.failedOps > 0 && ` · ${formatFailedChanges(device.failedOps)}`}
        </p>
      </div>
      <div className="device-actions">
        <button
          ref={renameButtonRef}
          type="button"
          className="button button-quiet"
          aria-label={`Rename ${device.name}`}
          onClick={openRename}
        >
          Rename
        </button>
        <button
          type="button"
          className="button button-quiet"
          aria-label={`Disconnect ${device.name}`}
          onClick={openDisconnect}
        >
          Disconnect
        </button>
      </div>
      {openPart === null && renameMutation.error && (
        <p role="alert" className="field-error">
          Couldn’t rename it. {renameMutation.error.message}
        </p>
      )}
      {openPart === null && disconnectMutation.error && (
        <p role="alert" className="field-error">
          Couldn’t disconnect it. {disconnectMutation.error.message}
        </p>
      )}
      {openPart === 'disconnect' && (
        <DisconnectDialog device={device} disconnectMutation={disconnectMutation} onClose={closePart} />
      )}
    </li>
  );
}

function formatPendingChanges(pendingOps: number): string {
  return pendingOps === 1 ? '1 change waiting' : `${pendingOps} changes waiting`;
}

function formatFailedChanges(failedOps: number): string {
  return failedOps === 1 ? '1 change failed' : `${failedOps} changes failed`;
}

interface RenameFormProps {
  device: Device;
  renameMutation: ReturnType<typeof useRenameDevice>;
  onClose: () => void;
}

function RenameForm({ device, renameMutation, onClose }: RenameFormProps) {
  const [name, setName] = useState(device.name);

  const [formError, setFormError] = useState<string | null>(null);

  const shownError = formError ?? renameMutation.error?.message;

  const errorId = `rename-error-${device.id}`;

  const submitRename = (submitEvent: FormEvent) => {
    submitEvent.preventDefault();

    if (renameMutation.isPending) {
      return;
    }

    const trimmedName = name.trim();

    if (trimmedName === device.name) {
      onClose();

      return;
    }

    const formErrors = findFormErrors(RenameDeviceRequest, { name: trimmedName }, { name: 'Enter a name.' });

    setFormError(formErrors?.name ?? null);

    if (!formErrors) {
      renameMutation.mutate(trimmedName, { onSuccess: onClose });
    }
  };

  return (
    <form className="rename-form" onSubmit={submitRename} noValidate>
      <input
        className="text-input"
        aria-label={`New name for ${device.name}`}
        autoFocus
        maxLength={100}
        value={name}
        onChange={(changeEvent) => {
          setName(changeEvent.target.value);
        }}
        onKeyDown={(keyEvent) => {
          // Escape also cancels a word that is still being composed.
          if (keyEvent.key === 'Escape' && !keyEvent.nativeEvent.isComposing) {
            onClose();
          }
        }}
        aria-invalid={shownError !== undefined}
        aria-describedby={shownError === undefined ? undefined : errorId}
      />
      {/* Not `disabled`, which would drop the focus. */}
      <button type="submit" className="button" aria-disabled={renameMutation.isPending}>
        Save
      </button>
      <button type="button" className="button button-quiet" onClick={onClose}>
        Cancel
      </button>
      {shownError !== undefined && (
        <p id={errorId} role="alert" className="field-error">
          {shownError}
        </p>
      )}
    </form>
  );
}

interface DisconnectDialogProps {
  device: Device;
  disconnectMutation: ReturnType<typeof useDisconnectDevice>;
  onClose: () => void;
}

/** Goes away with its row once the browser is disconnected. */
function DisconnectDialog({ device, disconnectMutation, onClose }: DisconnectDialogProps) {
  return (
    <Dialog title={`Disconnect ${device.name}?`} onClose={onClose}>
      <p>
        It stops syncing right away. The bookmarks stay here and in the browser. To connect it again, you’ll need a new
        code.
      </p>
      {disconnectMutation.error && (
        <p role="alert" className="field-error">
          Couldn’t disconnect it. {disconnectMutation.error.message}
        </p>
      )}
      <div className="dialog-actions">
        <button type="button" className="button button-quiet" onClick={onClose}>
          Cancel
        </button>
        <button
          type="button"
          className="button"
          aria-disabled={disconnectMutation.isPending}
          onClick={() => {
            if (!disconnectMutation.isPending) {
              disconnectMutation.mutate();
            }
          }}
        >
          Disconnect
        </button>
      </div>
    </Dialog>
  );
}
