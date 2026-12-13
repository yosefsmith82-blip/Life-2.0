import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dueNotifications, localParts } from '../src/schedule.js';
import { LEVELS } from '../../data.js';

const NY = 'America/New_York';
const kinds = (iso, prefs, level = 1) => dueNotifications(new Date(iso), NY, prefs, level).map((n) => n.kind);

test('handles daylight saving: 12:30 pm New York in summer and winter', () => {
  // July (EDT, UTC-4): 12:30 local = 16:30 UTC.  Tuesday 2026-07-14
  assert.deepEqual(kinds('2026-07-14T16:30:00Z'), ['challenge']);
  // January (EST, UTC-5): 12:30 local = 17:30 UTC.  Tuesday 2026-01-13
  assert.deepEqual(kinds('2026-01-13T17:30:00Z'), ['challenge']);
  assert.deepEqual(kinds('2026-01-13T16:30:00Z'), []);
  assert.equal(localParts(new Date('2026-03-08T07:00:00Z'), NY).hour, 3); // spring forward day
});

test('challenge Sunday to Friday, never Saturday', () => {
  assert.deepEqual(kinds('2026-12-13T17:30:00Z'), ['challenge']); // Sunday
  assert.deepEqual(kinds('2026-12-18T17:30:00Z'), ['challenge']); // Friday 12:30, before 2 pm
  assert.deepEqual(kinds('2026-12-19T17:30:00Z'), []); // Saturday
});

test('check-in at 9 pm Sunday to Thursday only', () => {
  assert.deepEqual(kinds('2026-12-15T02:00:00Z'), ['checkin']); // Mon 9 pm EST
  assert.deepEqual(kinds('2026-12-18T02:00:00Z'), ['checkin']); // Thu 9 pm
  assert.deepEqual(kinds('2026-12-19T02:00:00Z'), []); // Fri 9 pm (Shabbat)
  assert.deepEqual(kinds('2026-12-20T02:00:00Z'), []); // Sat 9 pm
});

test('nothing on Friday after 2 pm, even with custom times', () => {
  const prefs = { challenge: { on: true, time: '15:00' }, checkin: { on: true, time: '21:00' }, reflection: { on: true, time: '20:00' } };
  assert.deepEqual(kinds('2026-12-18T20:00:00Z', prefs), []); // Fri 3 pm
  assert.deepEqual(kinds('2026-12-17T20:00:00Z', prefs), ['challenge']); // Thu 3 pm
});

test('monthly reflection at 8 pm on the first Sunday only', () => {
  assert.deepEqual(kinds('2026-12-07T01:00:00Z'), ['reflection']); // Sun Dec 6, 8 pm EST
  assert.deepEqual(kinds('2026-12-14T01:00:00Z'), []); // Sun Dec 13 (second Sunday)
  assert.deepEqual(kinds('2026-11-02T01:00:00Z'), ['reflection']); // Sun Nov 1, 8 pm EST
});

test('15-minute window and switches', () => {
  assert.deepEqual(kinds('2026-12-15T17:44:00Z'), ['challenge']);
  assert.deepEqual(kinds('2026-12-15T17:45:00Z'), []);
  assert.deepEqual(kinds('2026-12-15T17:30:00Z', { challenge: { on: false, time: '12:30' } }), []);
});

test('challenge text matches the current level', () => {
  const [n] = dueNotifications(new Date('2026-12-15T17:30:00Z'), NY, undefined, 5);
  assert.ok(LEVELS[4].challenges.includes(n.body));
});
