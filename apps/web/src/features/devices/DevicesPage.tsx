import '../../styles/devices.css';
import { useRef, useState } from 'react';
import { useFocusRescue } from '../../lib/use-focus-rescue.ts';
import { useCurrentTime } from '../../lib/use-current-time.ts';
import { useActiveDevices, useCreatePairingCode } from './api.ts';
import { DeviceRow } from './DeviceRow.tsx';
import { PairingCodeDialog } from './PairingCodeDialog.tsx';

export function DevicesPage() {
  /** The browsers connected before pairing started; null while the dialog is closed. */
  const [knownDeviceIds, setKnownDeviceIds] = useState<string[] | null>(null);

  const { data: activeDevices, error: devicesError, refetch } = useActiveDevices({ isPairing: knownDeviceIds !== null });

  const pairingCodeMutation = useCreatePairingCode();

  const currentTimeMs = useCurrentTime(30_000);

  const headingRef = useRef<HTMLHeadingElement>(null);

  // A disconnected browser's row, or the "Try again" button, takes the focus with it.
  useFocusRescue(headingRef, `${activeDevices?.length} ${devicesError === null}`);

  const startPairing = () => {
    setKnownDeviceIds((activeDevices ?? []).map((device) => device.id));

    pairingCodeMutation.mutate();
  };

  return (
    <section className="devices">
      <header className="devices-header">
        <h1 ref={headingRef} tabIndex={-1} className="page-title">
          Browsers
        </h1>
        <button type="button" className="button" disabled={!activeDevices} onClick={startPairing}>
          Connect a browser
        </button>
      </header>
      {!activeDevices && !devicesError && (
        <p role="status" className="appears-late">
          Loading your browsers…
        </p>
      )}
      {devicesError && (
        <div role="alert" className="devices-problem">
          <p className="field-error">Couldn’t load your browsers. {devicesError.message}</p>
          <button type="button" className="button button-quiet" onClick={() => void refetch()}>
            Try again
          </button>
        </div>
      )}
      {activeDevices?.length === 0 && (
        <p className="devices-empty">No browser is connected yet. Connect one to bring its bookmarks here.</p>
      )}
      {activeDevices && activeDevices.length > 0 && (
        <ul className="device-list">
          {activeDevices.map((device) => (
            <DeviceRow key={device.id} device={device} currentTimeMs={currentTimeMs} />
          ))}
        </ul>
      )}
      {knownDeviceIds && (
        <PairingCodeDialog
          pairingCodeMutation={pairingCodeMutation}
          connectedDevice={activeDevices?.find((device) => !knownDeviceIds.includes(device.id))}
          onClose={() => {
            setKnownDeviceIds(null);

            pairingCodeMutation.reset();

            // A browser may have used the code since the last look.
            void refetch();
          }}
        />
      )}
    </section>
  );
}
