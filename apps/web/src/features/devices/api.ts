import type { Device, DeviceList, PairingCodeResponse } from '@fav/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiFetch } from '../../api/client.ts';
import { queryKeys } from '../../api/query-keys.ts';

const PAIRING_POLL_MS = 3_000;

/** The connected browsers. The API also lists disconnected ones, which are left out. */
export function useActiveDevices({ isPairing }: { isPairing: boolean }) {
  return useQuery({
    queryKey: queryKeys.devices,
    queryFn: ({ signal }) => apiFetch<DeviceList>('/v1/devices', { signal }),
    select: (deviceList) => deviceList.items.filter((device) => device.revokedAt === undefined),
    // While a code is on screen, so the page notices when a browser uses it.
    refetchInterval: isPairing ? PAIRING_POLL_MS : false,
  });
}

export function useCreatePairingCode() {
  return useMutation({
    mutationFn: () => apiFetch<PairingCodeResponse>('/v1/devices/pairing-codes', { method: 'POST' }),
  });
}

export function useRenameDevice(deviceId: string) {
  const updateDevice = useUpdateCachedDevice(deviceId);

  return useMutation({
    mutationFn: (name: string) => apiFetch<Device>(`/v1/devices/${deviceId}`, { method: 'PATCH', body: { name } }),
    onSuccess: (renamedDevice) => {
      updateDevice(renamedDevice);
    },
  });
}

export function useDisconnectDevice(deviceId: string) {
  const updateDevice = useUpdateCachedDevice(deviceId);

  return useMutation({
    mutationFn: () => apiFetch(`/v1/devices/${deviceId}`, { method: 'DELETE' }),
    onSuccess: () => {
      updateDevice({ revokedAt: new Date().toISOString() });
    },
  });
}

/** Shows a saved change right away, even if loading the list again fails. */
function useUpdateCachedDevice(deviceId: string) {
  const queryClient = useQueryClient();

  return (changedFields: Partial<Device>) => {
    queryClient.setQueryData<DeviceList>(
      queryKeys.devices,
      (deviceList) =>
        deviceList && {
          items: deviceList.items.map((device) => (device.id === deviceId ? { ...device, ...changedFields } : device)),
        },
    );

    void queryClient.invalidateQueries({ queryKey: queryKeys.devices });
  };
}
