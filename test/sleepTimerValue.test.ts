import assert from 'node:assert/strict';
import { it } from 'node:test';
import { parseSleepTimerValue } from '@/lib/sleepTimerValue';

it('accepts custom whole minutes within the supported timer range', () => {
  for (const input of ['1', '20', '600']) assert.equal(parseSleepTimerValue(input, 'minutes'), Number(input));
  for (const input of ['', '0', '-1', '20.5', '601', '2e3', '21min']) assert.equal(parseSleepTimerValue(input, 'minutes'), null);
});

it('limits custom song counts without consuming the existing end-of-track option', () => {
  assert.equal(parseSleepTimerValue('2', 'songs'), 2);
  assert.equal(parseSleepTimerValue('010', 'songs'), 10);
  assert.equal(parseSleepTimerValue('100', 'songs'), 100);
  for (const input of ['1', '101', '9.5']) assert.equal(parseSleepTimerValue(input, 'songs'), null);
});
