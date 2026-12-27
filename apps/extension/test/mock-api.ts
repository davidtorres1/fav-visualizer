import { AckRequest, EventsRequest, type OpResult, type SnapshotRequest, type SyncEvent } from '@fav/shared';
import { http, HttpResponse } from 'msw';
import { Value } from 'typebox/value';
import { API_ORIGIN, errorResponse, mswServer } from './msw.ts';

const OPS_PER_PAGE = 3;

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

/** Serves these ops until they are acknowledged, and collects the results. `refuseAckWith` can answer an ack. */
export function mockOpsApi(waitingOps: unknown[] = [], refuseAckWith: () => Response | undefined = () => undefined) {
  const ackedResults: OpResult[] = [];

  let pendingOps = waitingOps as { id: number }[];

  mswServer.use(
    http.get(`${API_ORIGIN}/v1/sync/ops`, ({ request }) => {
      const after = Number(new URL(request.url).searchParams.get('after'));

      const nextOps = pendingOps.filter((op) => typeof op.id !== 'number' || op.id > after);

      return HttpResponse.json({ ops: nextOps.slice(0, OPS_PER_PAGE), hasMore: nextOps.length > OPS_PER_PAGE });
    }),
    http.post(`${API_ORIGIN}/v1/sync/ops/ack`, async ({ request }) => {
      const ackRequest = (await request.json()) as AckRequest;

      const refusal = refuseAckWith();

      if (refusal) {
        return refusal;
      }

      if (!Value.Check(AckRequest, ackRequest)) {
        return errorResponse('VALIDATION_FAILED');
      }

      ackedResults.push(...ackRequest.results);

      pendingOps = pendingOps.filter((op) => !ackRequest.results.some((opResult) => opResult.opId === op.id));

      return new HttpResponse(null, { status: 204 });
    }),
  );

  return ackedResults;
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
