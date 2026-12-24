import { Check, Send } from 'lucide-react';
import { cn } from '@/lib/utils';

type Place = { name: string; detail?: string };

/** The line between two people: dotted before sending, half drawn on the way, solid once it has arrived. */
export function RouteLine({ from, to, state }: { from: Place; to: Place; state: 'ready' | 'moving' | 'arrived' }) {
  const solid = <span className="h-[3px] flex-1 rounded-full bg-app-blue" />;
  const dotted = <span className="h-[3px] flex-1 bg-[radial-gradient(circle,#7D89A6_1.5px,transparent_1.6px)] bg-[length:9px_3px]" />;
  return (
    <div>
      <div aria-hidden className="flex h-6 items-center gap-2">
        <span className="h-4 w-4 rounded-full bg-app-blue" />
        {state === 'ready' ? dotted : solid}
        {state === 'moving' && <><Send className="h-5 w-5 text-app-blue" />{dotted}</>}
        {state === 'arrived'
          ? <span className="flex h-6 w-6 items-center justify-center rounded-full bg-app-success text-white"><Check className="h-4 w-4" strokeWidth={3} /></span>
          : <span className="h-4 w-4 rounded-full border-[3px] border-app-blue bg-white" />}
      </div>
      <div className="mt-2.5 flex justify-between gap-6">
        {[from, to].map((place, index) => (
          <div key={index} className={cn('max-w-[70%] first:shrink-0', index === 1 && 'text-right')}>
            <p className="break-words font-semibold">{place.name}</p>
            {place.detail && <p className="text-sm text-app-muted">{place.detail}</p>}
          </div>
        ))}
      </div>
    </div>
  );
}
