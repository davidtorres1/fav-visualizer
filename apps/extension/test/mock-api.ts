import { EventsRequest, type SnapshotRequest, type SyncEvent } from '@fav/shared';
import { http, HttpResponse } from 'msw';
import { Value } from 'typebox/value';
import { API_ORIGIN, errorResponse, mswServer } from './msw.ts';

/** Collects the snapshot parts the extension sends. `refuseWith` can answer one instead of accepting it. */
export function mockSnapshotApi(refuseWith: (snapshotPart: SnapshotRequest) => Response | undefined = () => undefined) {
  const acceptedParts: SnapshotRequest[] = [];

  mswServer.use(
    http.post(`${API_ORIGIN}/v1/sync/snapshot`, async ({ request }) => {
      const snapshotPart = (await request.json()) as SnapshotRequest;

      const refusal = refuseWith(snapshotPart);

      if (refusal) {
        return refusal;
      }

      acceptedParts.push(snapshotPart);

      return snapshotPart.part < snapshotPart.totalParts
        ? HttpResponse.json({ received: snapshotPart.nodes.length }, { status: 202 })
        : HttpResponse.json({ created: 0, updated: 0, removed: 0 });
    }),
  );

  return acceptedParts;
}

/** Collects the batches of events the extension sends. `refuseWith` can answer one instead of accepting it. */
export function mockEventsApi(refuseWith: (eventsRequest: EventsRequest) => Response | undefined = () => undefined) {
  const acceptedBatches: SyncEvent[][] = [];

  mswServer.use(
    http.post(`${API_ORIGIN}/v1/sync/events`, async ({ request }) => {
      const eventsRequest = (await request.json()) as EventsRequest;

      const refusal = refuseWith(eventsRequest);

      if (refusal) {
        return refusal;
      }

      if (!Value.Check(EventsRequest, eventsRequest)) {
        return errorResponse('VALIDATION_FAILED');
      }

      acceptedBatches.push(eventsRequest.events);

      return HttpResponse.json({ accepted: eventsRequest.events.length, duplicates: 0 });
    }),
  );

  return acceptedBatches;
}
