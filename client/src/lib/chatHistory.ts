import { apiRequest, ApiError } from './queryClient';
import type { Message } from '@shared/schema';

// A new socket can authenticate while an HTTP connection still uses the
// previous network. Limit a stalled refresh and retry this read once. Never
// retry sends, permission refusals, rate limits or a cancelled query here.
export async function readChatHistory(userId: string, signal: AbortSignal, refresh: boolean): Promise<Message[]> {
  const url = `/api/messages/${userId}`;
  const read = async (requestSignal: AbortSignal) => {
    const response = await apiRequest('GET', url, undefined, requestSignal);
    return await response.json() as Message[];
  };
  if (!refresh) return read(signal);
  const controller = new AbortController();
  const cancel = () => controller.abort();
  signal.throwIfAborted();
  signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 2000);
  try {
    return await read(controller.signal);
  } catch (error) {
    if (signal.aborted) throw error;
    const transient = error instanceof ApiError ? [502, 504].includes(error.status)
      : controller.signal.aborted || error instanceof TypeError;
    if (!transient) throw error;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', cancel);
  }
  return read(signal);
}
