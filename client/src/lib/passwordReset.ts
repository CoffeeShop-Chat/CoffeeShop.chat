import { apiRequest } from './queryClient';

/** Finish a reset from an emailed link. The server reads `newPassword`. */
export async function completePasswordReset(token: string, password: string): Promise<void> {
  await apiRequest('POST', `/api/auth/password-reset/${token}`, { newPassword: password });
}
