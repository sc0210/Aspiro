/**
 * Harm when broken: a reader of the Chinese app gets English notices, or one with
 * blanks where the name and amount should be.
 */
import i18n from 'i18next';
import zh from '@/locales/zh-TW/common.json';
import zhGoals from '@/locales/zh-TW/goals.json';
import { notificationText, relativeTime } from '@/lib/notificationText';

const instance = i18n.createInstance();
beforeAll(() => instance.init({ lng: 'zh-TW', resources: { 'zh-TW': { common: zh, goals: zhGoals } }, interpolation: { escapeValue: false } }));
const text = (n: Parameters<typeof notificationText>[0]) => notificationText(n, instance.t);

test('a deposit and a loan are worded with their name, amount and day', () => {
  const deposit = text({ title: 'x', message: 'y', related_entity_type: 'deposit',
    data: { name: 'Bank A', matures_on: '2027-01-05', amount: '1000.00', currency: 'TWD' } });
  expect(deposit.message).toMatch(/Bank A.*1,000.*2027-01-05/);
  // Sent before the name was in its data.
  expect(text({ title: 'x', message: 'Car loan: TWD 500 due on 2027-01-05.', related_entity_type: 'loan',
    data: { due_date: '2027-01-05', amount: '500', currency: 'TWD', days_until: 3 } }).message).toMatch(/^Car loan：2027-01-05.*500/);
});

test('says whether the day is ahead, today or past, as it was when the notice was sent', () => {
  const at = (created_at: string) => text({ title: 'x', message: 'y', created_at, related_entity_type: 'deposit',
    data: { name: 'Transfer to Emergency Wallet', matures_on: '2027-01-05', amount: '1000', currency: 'TWD' } });
  expect(at('2026-12-29T01:00:00Z').title).toContain('還有 7 天');
  expect(at('2027-01-05T01:00:00Z').title).toContain('今天');
  expect(at('2027-01-09T01:00:00Z').title).toContain('已到期');
  expect(at('2027-01-09T01:00:00Z').message).toMatch(/^定存（/); // the backend's stand-in name is not shown
  const loan = (days_until: number) => text({ title: 'x', message: 'y', related_entity_type: 'loan',
    data: { name: 'Car', due_date: '2027-01-05', amount: '5', currency: 'TWD', days_until } }).title;
  expect(loan(0)).toContain('今天');
  expect(loan(2)).toContain('2 天');
});

// One of each sentence the backend writes between partners (peers/service.py, splits.py).
test.each([
  ['Ann split "Dinner "A"" with you; your share is in your ledger.', '「Dinner "A"」'],
  ['Ann wants to split "Rent" with you.', '「Rent」'],
  ['Ann accepted "Rent".', '接受'], ['Ann declined "Rent".', '拒絕'], ['Ann withdrew "Rent".', '撤回'],
  ['Ann cancelled "Rent"; your share was removed.', '取消'], ['Ann closed "Rent"; nothing is owed on it now.', '結束'],
  ['"Rent" is no longer paid from its goal, which holds too little for it now.', '改由生活費支付'],
  ['Ann updated "Rent".', '更新'], ['Ann asks to cancel "Rent".', '想取消'], ['Ann wants to change "Rent".', '想修改'],
  ['Ann accepted your change to "Rent".', '你對「Rent」的修改'], ['Ann declined your change to "Rent".', '拒絕了你對'],
  ['Ann accepted your request to cancel "Rent".', '同意取消'], ['Ann declined your request to cancel "Rent".', '不同意取消'],
  ['Ann recorded that you paid back 1,234.50 TWD.', '1,234.50 TWD'],
  ['Ann says they paid you back 1,234.50 TWD. Confirm it to clear it from what they owe.', '已還你 1,234.50 TWD。'],
  ['Ann confirmed your repayment of 5.00 TWD.', '確認收到'], ['Ann did not confirm your repayment of 5.00 TWD.', '沒有確認'],
  ['Ann undid the repayment of 5.00 TWD.', '撤回了 5.00 TWD'], ['Ann withdrew the repayment of 5.00 TWD.', '撤回了 5.00 TWD'],
  ['You owe Ann Lee TWD 1,200 + USD 3.50 for shared bills. Settle up when you can.', 'Ann Lee TWD 1,200 + USD 3.50'],
  ['You reminded Ann to settle up TWD 1,200.', '結清 TWD 1,200'],
  ['Ann wants to connect with you as a peer. Accepting shares your wallet totals.', '成為夥伴'],
  ['Ann accepted your peer invite.', '接受了你的邀請'], ['Ann declined your peer invite.', '拒絕了你的邀請'],
  ['Ann set aside NT$1,000 toward "Trip".', '「Trip」存了 NT$1,000'], ['"Trip" reached its target together.', '「Trip」'],
])('between partners: %s', (message, part) => {
  const said = text({ title: 'T', message, data: { action: 'x' } });
  expect(said.message).toContain(part);
  expect(said.title).not.toBe('T');
  expect(said.title + said.message).not.toMatch(/notifications\.|\{\{/);
});

test('an achievement and a goal keep the name they quote', () => {
  expect(text({ title: 'x', message: 'You earned “Saver” (+50 XP)', related_entity_type: 'achievement', data: { points: 50 } }).message)
    .toMatch(/「Saver」（\+50 XP）/);
  // One the app knows is named as on the achievements page.
  expect(text({ title: 'x', message: 'You earned “First Steps” (+100 XP)', related_entity_type: 'achievement',
    data: { achievement_type: 'first_transaction', points: 100 } }).message).toContain('「第一步」');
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
