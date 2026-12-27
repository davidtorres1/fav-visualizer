import {
  ErrorEnvelope,
  EventsResponse,
  PairResponse,
  SnapshotDoneResponse,
  SnapshotPartResponse,
  SourceSyncResponse,
  WsTicketResponse,
  type ErrorCode,
  type EventsRequest,
  type OpResult,
  type PairRequest,
  type SnapshotRequest,
  type SourceSyncBatch,
} from '@fav/shared';
import { Type, type Static, type TSchema } from 'typebox';
import { Value } from 'typebox/value';
import { storedPairing } from '../storage/pairing.ts';

// Chrome stops the worker about 30 s into a request, and nothing after it would run.
const REQUEST_TIMEOUT_MS = 25_000;

/** Any failed call. `UNAVAILABLE` also covers a server that can't be reached. */
export class ApiError extends Error {
  override name = 'ApiError';
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);

    this.code = code;
  }
}

interface ApiCall<ResponseSchema extends TSchema> {
  /** Without one, it's a GET. */
  body?: unknown;
  responseSchema: ResponseSchema;
}

/** Trades the code from the web app for this browser's token. The only call without one. */
export async function pairBrowser(pairRequest: PairRequest): Promise<PairResponse> {
  return callApi('/v1/devices/pair', { body: pairRequest, responseSchema: PairResponse });
}

export async function sendEvents(eventsRequest: EventsRequest): Promise<EventsResponse> {
  return callAsDevice('/v1/sync/events', { body: eventsRequest, responseSchema: EventsResponse });
}

const SnapshotResponse = Type.Union([SnapshotDoneResponse, SnapshotPartResponse]);

export async function sendSnapshotPart(snapshotPart: SnapshotRequest): Promise<Static<typeof SnapshotResponse>> {
  return callAsDevice('/v1/sync/snapshot', { body: snapshotPart, responseSchema: SnapshotResponse });
}

// The ops themselves are checked one by one (sync/pull.ts): a single one that this
// version doesn't understand must not hold up the others.
const LooseOpsResponse = Type.Object({ ops: Type.Array(Type.Unknown()), hasMore: Type.Boolean() });

/** What the app wants this browser to do, after the last op it did. */
export async function fetchOps(afterOpId: number): Promise<Static<typeof LooseOpsResponse>> {
  return callAsDevice(`/v1/sync/ops?after=${afterOpId}`, { responseSchema: LooseOpsResponse });
}

export async function ackOps(opResults: OpResult[]): Promise<void> {
  await callAsDevice('/v1/sync/ops/ack', { body: { results: opResults }, responseSchema: Type.Null() });
}

/** A part of what the extension read from a site, such as posts bookmarked on X. */
export async function sendSourceBatch(sourceBatch: SourceSyncBatch): Promise<SourceSyncResponse> {
  return callAsDevice('/v1/sources/sync', { body: sourceBatch, responseSchema: SourceSyncResponse });
}

/** Opens one WebSocket, soon. */
export async function fetchWsTicket(): Promise<WsTicketResponse> {
  return callAsDevice('/v1/ws-ticket', { body: {}, responseSchema: WsTicketResponse });
}

/** Calls with this browser's token, and marks it as revoked when the server refuses it. */
async function callAsDevice<ResponseSchema extends TSchema>(
  apiPath: string,
  apiCall: ApiCall<ResponseSchema>,
): Promise<Static<ResponseSchema>> {
  const pairing = await storedPairing.get();

  if (pairing.status !== 'paired') {
    throw new ApiError('UNAUTHENTICATED', 'This browser isn’t connected.');
  }

  try {
    return await callApi(apiPath, apiCall, pairing.token);
  } catch (callError) {
    if (callError instanceof ApiError && ['DEVICE_REVOKED', 'UNAUTHENTICATED'].includes(callError.code)) {
      const currentPairing = await storedPairing.get();

      // Unless it was paired again while the call was on its way.
      if (currentPairing.status === 'paired' && currentPairing.token === pairing.token) {
        await storedPairing.set({ status: 'revoked' });
      }
    }

    throw callError;
  }
}

/** Not JSON is judged by the caller. A connection lost halfway is a failure. */
function ignoreSyntaxError(parseError: unknown): undefined {
  if (!(parseError instanceof SyntaxError)) {
    throw parseError;
  }
}

async function callApi<ResponseSchema extends TSchema>(
  apiPath: string,
  { body, responseSchema }: ApiCall<ResponseSchema>,
  token?: string,
): Promise<Static<ResponseSchema>> {
  let response: Response;

  let responseBody: unknown;

  try {
    response = await fetch(import.meta.env.WXT_API_ORIGIN + apiPath, {
      method: body === undefined ? 'GET' : 'POST',
      headers: {
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
        ...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      credentials: 'omit',
      // A redirect could send bookmarks to another host.
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });

    responseBody = response.status === 204 ? null : await response.json().catch(ignoreSyntaxError);
  } catch {
    throw new ApiError('UNAVAILABLE', 'Can’t reach the server. Check your connection and try again.');
  }

  // Fields this version doesn't know are dropped: the server may be newer.
  if (!response.ok) {
    const knownError = Value.Clean(ErrorEnvelope, structuredClone(responseBody));

    if (Value.Check(ErrorEnvelope, knownError)) {
      throw new ApiError(knownError.error.code, knownError.error.message);
    }
  }

  // Also for a 2xx: a Wi-Fi login page answers 200, and sent events would be dropped.
  const knownResponse = Value.Clean(responseSchema, responseBody);

  if (!response.ok || !Value.Check(responseSchema, knownResponse)) {
    throw new ApiError('INTERNAL', `The server sent an answer the extension can’t read (${response.status}).`);
  }

  return knownResponse;
}
