import { testSchemaCases } from '../../../test/schema-cases.ts';
import { WsTicketResponse } from '../api/realtime.ts';
import { ClientMessage, ServerMessage } from './messages.ts';

testSchemaCases([
  {
    name: 'ClientMessage',
    schema: ClientMessage,
    valid: [{ type: 'ping' }],
    invalid: { 'an unknown type': { type: 'pong' }, 'no type': {}, 'a server message': { type: 'ops_available' } },
  },
  {
    name: 'ServerMessage',
    schema: ServerMessage,
    valid: [
      { type: 'pong' },
      { type: 'ops_available' },
      { type: 'bookmarks_changed', ids: ['0190b6c4-7e3a-7c1d-8f2e-123456789abc'] },
      { type: 'bookmarks_changed', ids: [] },
      { type: 'tagging_progress', pending: 3, done: 0 },
      { type: 'devices_changed' },
    ],
    invalid: {
      'an unknown type': { type: 'bookmarks_removed' },
      'bookmarks_changed without ids': { type: 'bookmarks_changed' },
      'an id that is not a uuid': { type: 'bookmarks_changed', ids: ['7'] },
      'a negative count': { type: 'tagging_progress', pending: -1, done: 0 },
    },
  },
  {
    name: 'WsTicketResponse',
    schema: WsTicketResponse,
    valid: [{ ticket: 'abc', expiresAt: '2026-12-26T10:00:00.000Z' }],
    invalid: { 'an empty ticket': { ticket: '', expiresAt: '2026-12-26T10:00:00.000Z' } },
  },
]);
