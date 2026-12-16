import test from 'node:test';
import assert from 'node:assert/strict';
import { detectBosChochBos, expert } from '../experts/bos-choch-bos.mjs';

test('expert is registered', () => {
  assert.equal(expert.id, 'hunting_bos_choch_bos');
});
test('incomplete sequence returns null', () => {
  assert.equal(detectBosChochBos([]), null);
  const flat = Array.from({length:30},(_,i)=>({time:i,open:100,high:101,low:99,close:100}));
  assert.equal(detectBosChochBos(flat), null);
});
