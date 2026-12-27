import { testSchemaCases } from '../../../test/schema-cases.ts';
import { AckRequest, Op, OpsResponse } from './ops.ts';

const opBase = { id: 7, bookmarkId: '0190b6c4-7e3a-7c1d-8f2e-123456789abc' };

const createOp = { ...opBase, type: 'create', url: 'https://example.com/a', title: 'A' };

const removeOp = { ...opBase, type: 'remove', nodeId: '42' };

const updateOp = { ...opBase, type: 'update', nodeId: '42', title: 'New title' };

const appliedResult = { opId: 7, status: 'applied', nodeId: '42' };

testSchemaCases([
  {
    name: 'Op',
    schema: Op,
    valid: [createOp, { ...createOp, parentNodeId: '5' }, removeOp, updateOp],
    invalid: {
      'create without url': { ...createOp, url: undefined },
      'remove without nodeId': { ...removeOp, nodeId: undefined },
      'update without title': { ...updateOp, title: undefined },
      'update without nodeId': { ...updateOp, nodeId: undefined },
      'an id of 0': { ...removeOp, id: 0 },
      'an unknown type': { ...removeOp, type: 'move' },
    },
  },
  {
    name: 'OpsResponse',
    schema: OpsResponse,
    valid: [
      { ops: [], hasMore: false },
      { ops: [createOp, removeOp], hasMore: true },
    ],
    invalid: { 'no hasMore': { ops: [] }, 'an invalid op': { ops: [{ ...opBase, type: 'remove' }], hasMore: false } },
  },
  {
    name: 'AckRequest',
    schema: AckRequest,
    valid: [
      { results: [] },
      { results: [appliedResult, { opId: 8, status: 'skipped' }, { opId: 9, status: 'failed', error: 'No' }] },
    ],
    invalid: {
      'an unknown status': { results: [{ ...appliedResult, status: 'pending' }] },
      'no opId': { results: [{ status: 'applied' }] },
      '201 results': { results: Array.from({ length: 201 }, () => appliedResult) },
    },
  },
]);
