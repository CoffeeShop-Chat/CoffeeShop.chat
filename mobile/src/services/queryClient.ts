import {QueryClient, QueryFunction} from '@tanstack/react-query';
import apiClient from './apiClient';

/**
 * Custom query function that uses our API client
 */
export const getQueryFn =
  <T = unknown,>(options?: {on401?: 'returnNull' | 'throw'}): QueryFunction<T> =>
  async ({queryKey}) => {
    const {on401 = 'throw'} = options || {};
    try {
      // Join query key to form endpoint path
      // Example: ['api', 'user'] => '/api/user'
      const endpoint = '/' + queryKey.join('/');
      const response = await apiClient.get<T>(endpoint);
      return response;
    } catch (error: any) {
      // Handle 401 based on configuration
      if (
        on401 === 'returnNull' &&
        error.message &&
        error.message.includes('401')
      ) {
        return null as T;
      }
      throw error;
    }
  };

/**
 * Global QueryClient instance with default configuration
 */
export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      queryFn: getQueryFn({on401: 'throw'}),
      refetchInterval: false,
      refetchOnWindowFocus: false,
      staleTime: Infinity, // Data never automatically becomes stale
      retry: false, // Don't retry failed requests
      gcTime: 1000 * 60 * 5, // Cache for 5 minutes (formerly cacheTime)
    },
    mutations: {
      retry: false,
      onError: error => {
        console.error('Mutation error:', error);
      },
    },
  },
});

export default queryClient;
