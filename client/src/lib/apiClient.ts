/**
 * API Client - a small axios-like wrapper over apiRequest().
 *
 * Delegates to apiRequest() (queryClient) so every call inherits the shared
 * auth + CSRF handling: state-changing requests (POST/PUT/PATCH/DELETE) get the
 * X-CSRF-Token header attached automatically. Talking to fetch() directly here
 * skipped CSRF and made writes (e.g. posting a comment) fail with 403.
 */
import { apiRequest } from './queryClient';

interface ApiResponse<T = any> {
  data: T;
}

async function toResponse<T>(res: Response): Promise<ApiResponse<T>> {
  // Tolerate empty bodies (e.g. 204 No Content) — return null data.
  const text = await res.text();
  const data = text ? (JSON.parse(text) as T) : (null as T);
  return { data };
}

class ApiClient {
  async get<T = any>(url: string): Promise<ApiResponse<T>> {
    return toResponse<T>(await apiRequest('GET', url));
  }

  async post<T = any>(url: string, data?: any): Promise<ApiResponse<T>> {
    return toResponse<T>(await apiRequest('POST', url, data));
  }

  async put<T = any>(url: string, data?: any): Promise<ApiResponse<T>> {
    return toResponse<T>(await apiRequest('PUT', url, data));
  }

  async delete<T = any>(url: string): Promise<ApiResponse<T>> {
    return toResponse<T>(await apiRequest('DELETE', url));
  }

  async patch<T = any>(url: string, data?: any): Promise<ApiResponse<T>> {
    return toResponse<T>(await apiRequest('PATCH', url, data));
  }
}

export const apiClient = new ApiClient();
