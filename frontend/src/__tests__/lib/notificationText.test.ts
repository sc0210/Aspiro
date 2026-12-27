/**
 * Harm when broken: a reader of the Chinese app gets English notices, or one with
 * blanks where the name and amount should be.
 */
import i18n from 'i18next';
import zh from '@/locales/zh-TW/common.json';
import { notificationText, relativeTime } from '@/lib/notificationText';

const instance = i18n.createInstance();
beforeAll(() => instance.init({ lng: 'zh-TW', resources: { 'zh-TW': { common: zh } }, interpolation: { escapeValue: false } }));
const text = (n: Parameters<typeof notificationText>[0]) => notificationText(n, instance.t);

test('a deposit and a loan are worded with their name, amount and day', () => {
  const deposit = text({ title: 'x', message: 'y', related_entity_type: 'deposit',
    data: { name: 'Bank A', matures_on: '2027-01-05', amount: '1000.00', currency: 'TWD' } });
  expect(deposit.title).toContain('定存');
  expect(deposit.message).toMatch(/Bank A.*1,000.*2027-01-05/);
  // Sent before the name was in its data.
  expect(text({ title: 'x', message: 'Car loan: TWD 500 due on 2027-01-05.', related_entity_type: 'loan',
    data: { due_date: '2027-01-05', amount: '500', currency: 'TWD' } }).message).toMatch(/^Car loan：2027-01-05.*500/);
});

test('an achievement and a goal keep the name they quote', () => {
  expect(text({ title: 'x', message: 'You earned “Saver” (+50 XP)', related_entity_type: 'achievement', data: { points: 50 } }).message)
    .toMatch(/「Saver」（\+50 XP）/);
  expect(text({ title: '🎯 Goal reached!', message: 'You completed your goal “Car”!', related_entity_type: 'goal' }).message).toContain('「Car」');
});

test('a notice without what its sentence needs, or of another kind, is shown as it came', () => {
  const raw = { title: 'T', message: 'M' };
  expect(text({ ...raw, related_entity_type: 'deposit', data: {} })).toEqual(raw);
  expect(text({ ...raw, related_entity_type: 'peer_split', data: { amount: 1 } })).toEqual(raw);
  expect(text(raw)).toEqual(raw);
});

test('how long ago follows the language', () => {
  const now = Date.parse('2026-12-27T12:00:00Z');
  expect(relativeTime('2026-12-27T09:00:00Z', 'zh-TW', now)).toBe('3 小時前');
  expect(relativeTime('2026-12-26T09:00:00Z', 'en', now)).toBe('yesterday');
});
