import { testSchemaCases } from '../../../test/schema-cases.ts';
import {
  Device,
  DeviceList,
  PairingCodeResponse,
  PairRequest,
  PairResponse,
  RenameDeviceRequest,
} from './devices.ts';

const deviceId = '0190b6c4-7e3a-7c1d-8f2e-123456789abc';

const validDevice = {
  id: deviceId,
  name: 'Work laptop',
  browser: 'brave',
  pendingOps: 0,
  failedOps: 0,
  createdAt: '2026-12-21T10:00:00Z',
};

const validPairRequest = { code: 'ABCD-1234', name: 'Work laptop', browser: 'chrome', extensionVersion: '1.0.0' };

testSchemaCases([
  {
    name: 'Device',
    schema: Device,
    valid: [validDevice, { ...validDevice, lastSeenAt: '2026-12-21T10:00:00Z', revokedAt: '2026-12-22T10:00:00Z' }],
    invalid: {
      'an unknown browser': { ...validDevice, browser: 'firefox' },
      'a token hash': { ...validDevice, tokenHash: 'x' },
      'negative pendingOps': { ...validDevice, pendingOps: -1 },
      'negative failedOps': { ...validDevice, failedOps: -1 },
    },
  },
  {
    name: 'DeviceList',
    schema: DeviceList,
    valid: [{ items: [] }, { items: [validDevice] }],
    invalid: { 'a bare list': [validDevice] },
  },
  {
    name: 'PairingCodeResponse',
    schema: PairingCodeResponse,
    valid: [{ code: 'ABCD-1234', expiresAt: '2026-12-21T10:10:00Z' }],
    invalid: { 'another code format': { code: 'abcd1234', expiresAt: '2026-12-21T10:10:00Z' } },
  },
  {
    name: 'PairRequest',
    schema: PairRequest,
    valid: [validPairRequest, { ...validPairRequest, code: 'abcd 1234' }],
    invalid: {
      'an empty name': { ...validPairRequest, name: '' },
      'a version with a NUL character': { ...validPairRequest, extensionVersion: '1\u0000' },
      'an unknown browser': { ...validPairRequest, browser: 'safari' },
      'a missing code': { ...validPairRequest, code: undefined },
    },
  },
  {
    name: 'PairResponse',
    schema: PairResponse,
    valid: [{ deviceId, token: 'abc' }],
    invalid: { 'an empty token': { deviceId, token: '' } },
  },
  {
    name: 'RenameDeviceRequest',
    schema: RenameDeviceRequest,
    valid: [{ name: 'Home' }, { name: 'Laptop de José 💻' }],
    invalid: {
      'a blank name': { name: '   ' },
      'a NUL character': { name: 'a\u0000b' },
      'a long name': { name: 'a'.repeat(101) }, 'other fields': { name: 'Home', browser: 'edge' } },
  },
]);
