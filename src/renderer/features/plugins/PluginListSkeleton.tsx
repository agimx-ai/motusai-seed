import { Skeleton } from '@motus-ai/seed-sdk/react';
import { ResourceCard, resourceCardGridClass } from '../../components/ResourceCard';

export function PluginListSkeleton({ installed = false, label }: { installed?: boolean; label: string }) {
  return (
    <div role="status" aria-label={label}>
      <div
        className={
          installed
            ? 'flex min-h-[52px] flex-wrap items-center justify-start gap-x-2 gap-y-3 px-2 py-2'
            : resourceCardGridClass()
        }
        aria-hidden="true"
      >
        {installed
          ? Array.from({ length: 8 }, (_, index) => <Skeleton className="block h-9 w-9 rounded-[10px]" key={index} />)
          : Array.from({ length: 6 }, (_, index) => (
              <ResourceCard
                key={index}
                icon={<Skeleton className="block h-9 w-9 rounded-[10px]" />}
                title={<Skeleton className={`my-0.5 block h-3.5 max-w-full ${index % 2 ? 'w-24' : 'w-28'}`} />}
                description={<Skeleton className="my-1 block h-2.5 w-4/5" />}
                trailing={<Skeleton className="block h-7 w-16 rounded-full" />}
              />
            ))}
      </div>
    </div>
  );
}
