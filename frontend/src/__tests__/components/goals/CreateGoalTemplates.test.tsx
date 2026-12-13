/** Life-goal templates in Create goal: one tap fills a goal the user can then adjust. */
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CreateGoalModal } from '@/components/goals/CreateGoalModal';
import { LIFE_TEMPLATES, lifeTemplateDefaults } from '@/lib/goals/lifeTemplates';

const mutateAsync = jest.fn().mockResolvedValue({});
jest.mock('@/hooks/useGoals', () => ({
  useCreateGoal: () => ({ mutateAsync, isPending: false }),
  useLifeCash: () => ({ data: { available: 1_000_000 } }),
}));
jest.mock('@/contexts/PrivacyContext', () => ({ usePrivacy: () => ({ isValueVisible: true }) }));
jest.mock('next/navigation', () => ({ useRouter: () => ({ push: jest.fn() }) }));
jest.mock('@/hooks/useScrollLock', () => ({ useScrollLock: () => {} }));
jest.mock('react-i18next', () => ({
  ...jest.requireActual('react-i18next'),
  useTranslation: () => ({ t: (k: string) => k }),
}));

beforeEach(() => mutateAsync.mockClear());

describe('lifeTemplateDefaults', () => {
  it('dates each template at the end of the year its horizon lands in', () => {
    expect(lifeTemplateDefaults('house', '買房頭期款', new Date(2026, 11, 13))).toEqual({
      title: '買房頭期款', category: 'house_down_payment', priority: 'high',
      target_amount: 3_000_000, currency: 'TWD', target_date: '2031-12-31',
    });
  });

  it('every template uses a category the form offers', () => {
    const offered = ['emergency_fund', 'retirement', 'house_down_payment', 'education', 'vacation',
      'car_purchase', 'debt_payoff', 'investment', 'savings', 'other'];
    LIFE_TEMPLATES.forEach((tpl) => expect(offered).toContain(tpl.category));
  });
});

it('a template fills the form, and the goal is created with its figures', async () => {
  render(<CreateGoalModal isOpen onClose={jest.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: /goals:templates\.car/ }));
  expect(screen.getByLabelText(/goals:fields\.title/)).toHaveValue('goals:templates.car');
  fireEvent.submit(screen.getByRole('form'));
  await waitFor(() => expect(mutateAsync).toHaveBeenCalled());
  expect(mutateAsync.mock.calls[0][0]).toMatchObject({
    title: 'goals:templates.car', category: 'car_purchase', target_amount: 300_000,
    target_date: `${new Date().getFullYear() + 2}-12-31`,
  });
});

it('a link that already prefilled the form shows no templates', () => {
  render(<CreateGoalModal isOpen onClose={jest.fn()} defaults={{ title: '買房基金', category: 'house_down_payment' }} />);
  expect(screen.queryByText('goals:templates.label')).toBeNull();
});
