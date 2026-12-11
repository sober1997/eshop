import { isAxiosError } from 'axios';

// Every API error has the body { error: { code, message, requestId } }.
// Returns the server's message, or undefined when the request failed before
// reaching the API (network error, CORS) so callers can show a fallback.
export const getApiErrorMessage = (error: unknown): string | undefined => {
  if (!isAxiosError(error)) return undefined;
  const body = error.response?.data as
    | { error?: { message?: unknown } }
    | undefined;
  const message = body?.error?.message;
  return typeof message === 'string' ? message : undefined;
};
