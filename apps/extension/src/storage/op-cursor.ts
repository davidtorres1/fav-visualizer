import { Type } from 'typebox';
import { createStoredValue } from './stored-value.ts';

/** The last op from the server that this browser applied and acknowledged. */
export const storedOpCursor = createStoredValue('opCursor', Type.Integer({ minimum: 0 }), 0);
