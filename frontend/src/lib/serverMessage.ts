/** Messages that name the failure without saying anything the user can act on. */
const GENERIC = /^(HTTP error!|Request validation failed$)/;

/**
 * The reason the backend gave the user for refusing a request, else `fallback`.
 *
 * Only a 4xx from `apiClient` (an ApiError, which carries its status) has one: a
 * 5xx says no more than the caller's own translated fallback, and a plain Error
 * (a timeout, a dropped connection) was never written for the user.
 */
export function serverMessage(error: unknown, fallback: string): string {
  if (!(error instanceof Error)) return fallback;
  const status = (error as { status?: unknown }).status;
  const refused = typeof status === 'number' && status >= 400 && status < 500;
  return refused && error.message && !GENERIC.test(error.message) ? error.message : fallback;
}
