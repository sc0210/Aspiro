import { ApiError } from '@/lib/api-client';
import { serverMessage } from '@/lib/serverMessage';

describe('serverMessage', () => {
  it('passes on the reason a request was refused', () => {
    expect(serverMessage(new ApiError('Not enough set aside', 400), 'Failed')).toBe('Not enough set aside');
    expect(serverMessage(new ApiError('Amount must be more than 0', 422), 'Failed')).toBe('Amount must be more than 0');
  });

  it.each([
    ['a server fault', new ApiError('Failed to update transaction', 500)],
    ['a bare status', new ApiError('HTTP error! status: 404', 404)],
    ['a schema error with no detail', new ApiError('Request validation failed', 422)],
    ['a timeout', new Error('Request timeout: /transactions/1')],
    ['an empty message', new ApiError('', 400)],
    ['something that is not an Error', 'boom'],
  ])('uses the fallback for %s', (_label, error) => {
    expect(serverMessage(error, 'Failed')).toBe('Failed');
  });
});
