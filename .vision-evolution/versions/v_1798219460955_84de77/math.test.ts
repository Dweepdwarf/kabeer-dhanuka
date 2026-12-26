import test from 'node:test';
import assert from 'node:assert/strict';
import { add } from './math.ts';

test('add sums two numbers accurately', () => {
  assert.equal(add(2, 3), 5);
  assert.equal(add(-1, 4), 3);
});
