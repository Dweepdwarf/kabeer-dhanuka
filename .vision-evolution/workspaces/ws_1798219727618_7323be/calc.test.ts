import test from 'node:test';
import assert from 'node:assert/strict';
import { mul } from './calc.ts';
test('mul multiplies', () => { assert.equal(mul(3, 4), 12); });
