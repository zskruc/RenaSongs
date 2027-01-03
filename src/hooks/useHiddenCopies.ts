import { useQuery } from '@tanstack/react-query';
import { customizationScope } from '@/lib/localCustomizations';
import { hiddenCopies } from '@/lib/hiddenDuplicates';
import { useAuthStore } from '@/store/auth';
import { hashKey } from '@/lib/hashKey';

export function useHiddenCopies(enabled = true) {
  const ready = useAuthStore(s => !s.hydrating && (!!s.auth || s.offline));
  useAuthStore(s => s.offlineSource);
  useAuthStore(s => s.auth);
  const scope = customizationScope();
  const key = ['hiddenCopies', hashKey(scope.profile), scope.source] as const;
  const query = useQuery({
    queryKey: key, queryFn: () => hiddenCopies(scope), enabled: enabled && ready,
    staleTime: Infinity, networkMode: 'always',
  });
  return { ...query, scope, key };
}
