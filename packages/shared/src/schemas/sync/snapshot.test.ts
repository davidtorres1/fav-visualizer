import { testSchemaCases } from '../../../test/schema-cases.ts';
import { SnapshotDoneResponse, SnapshotNode, SnapshotPartResponse, SnapshotRequest } from './snapshot.ts';

const validNode = {
  nodeId: '42',
  parentNodeId: '1',
  url: 'https://example.com/a',
  title: '',
  folderPath: ['Bookmarks bar', 'Dev'],
  dateAdded: '2026-12-21T10:00:00.123Z',
};

const validSnapshot = {
  snapshotId: '0190b6c4-7e3a-7c1d-8f2e-123456789abc',
  part: 1,
  totalParts: 2,
  nodes: [validNode],
};

testSchemaCases([
  {
    name: 'SnapshotNode',
    schema: SnapshotNode,
    valid: [validNode, { ...validNode, url: 'javascript:void(0)', folderPath: [] }],
    invalid: {
      'a missing url (a folder)': { ...validNode, url: undefined },
      'a url over 4,096 characters': { ...validNode, url: `https://example.com/${'a'.repeat(4096)}` },
      'a Chrome timestamp': { ...validNode, dateAdded: 1766311200000 },
    },
  },
  {
    name: 'SnapshotRequest',
    schema: SnapshotRequest,
    valid: [
      validSnapshot,
      { ...validSnapshot, appFolderNodeId: '7', nodes: [] },
      { ...validSnapshot, nodes: Array.from({ length: 2_000 }, () => validNode) },
    ],
    invalid: {
      '2,001 nodes': { ...validSnapshot, nodes: Array.from({ length: 2_001 }, () => validNode) },
      'part 0': { ...validSnapshot, part: 0 },
      'an invalid node': { ...validSnapshot, nodes: [{ nodeId: '1' }] },
    },
  },
  {
    name: 'SnapshotPartResponse',
    schema: SnapshotPartResponse,
    valid: [{ received: 2_000 }],
    invalid: { 'a missing count': {} },
  },
  {
    name: 'SnapshotDoneResponse',
    schema: SnapshotDoneResponse,
    valid: [{ created: 1, updated: 0, removed: 3 }],
    invalid: { 'a missing count': { created: 1, updated: 0 } },
  },
]);
