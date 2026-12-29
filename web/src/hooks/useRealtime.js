import { useEffect } from 'react';
import { io } from 'socket.io-client';
import { useQueryClient } from '@tanstack/react-query';

/**
 * Hook for Real-time Dashboard Updates
 */
export function useRealtime(householdId) {
  const queryClient = useQueryClient();

  useEffect(() => {
    if (!householdId) return;

    const socket = io(window.location.origin, {
      query: { householdId },
    });

    socket.on('DATA_UPDATED', (data) => {
      // Smart Cache Invalidation - match the query key structure used in the app
      if (data.entityType) {
        // Invalidate queries like ['households', householdId, entityType]
        queryClient.invalidateQueries({
          queryKey: ['households', householdId, data.entityType],
        });
      }

      // Always refresh global household stats/summary
      queryClient.invalidateQueries({ queryKey: ['finance-summary'] });
      queryClient.invalidateQueries({ queryKey: ['my-households'] });
    });

    return () => socket.disconnect();
  }, [householdId, queryClient]);
}
