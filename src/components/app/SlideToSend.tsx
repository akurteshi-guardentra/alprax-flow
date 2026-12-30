import { useRef, useState, type PointerEvent } from 'react';
import { ArrowRight } from 'lucide-react';
import { t } from '@/lib/language';

/** Slide the swallow's letter across to send, or press the button twice. A single tap never sends. */
export function SlideToSend({ label, hint = t('Slide to send'), again = t('Press again to send'), disabled = false, onProgress, onSend }: {
  /** What the button does, for example "Send €50.00". */
  label: string; hint?: string; /** Shown after the first press. */ again?: string; disabled?: boolean;
  /** 0 to 1 while it is being dragged, so the swallow can follow. */
  onProgress?: (part: number) => void;
  onSend: () => void;
}) {
  const track = useRef<HTMLDivElement>(null), knob = useRef<HTMLButtonElement>(null);
  const drag = useRef<{ from: number; room: number; part: number; moved: boolean } | null>(null);
  const justDragged = useRef(false);
  const [armed, setArmed] = useState(false);

  const move = (part: number, glide: boolean) => {
    const button = knob.current;
    if (!button || !track.current) return;
    button.style.transition = glide ? 'transform .5s cubic-bezier(.3,1.5,.5,1)' : 'none';
    button.style.transform = `translateX(${part * (track.current.clientWidth - button.offsetWidth - 12)}px)`;
    onProgress?.(part);
  };
  const start = (event: PointerEvent<HTMLButtonElement>) => {
    justDragged.current = false;
    if (disabled || !track.current) return;
    drag.current = { from: event.clientX, room: Math.max(1, track.current.clientWidth - event.currentTarget.offsetWidth - 12), part: 0, moved: false };
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const slide = (event: PointerEvent) => {
    const current = drag.current;
    if (!current) return;
    current.moved ||= Math.abs(event.clientX - current.from) > 6;
    current.part = Math.max(0, Math.min(1, (event.clientX - current.from) / current.room));
    move(current.part, false);
  };
  const stop = (finished: boolean) => {
    const current = drag.current;
    if (!current) return;
    drag.current = null;
    justDragged.current = current.moved;
    if (finished && current.part > 0.86) onSend();
    else move(0, true);
  };
  const press = () => {
    if (disabled || justDragged.current) return;
    if (armed) { setArmed(false); onSend(); } else setArmed(true);
  };

  return (
    <div ref={track} className="ax-slide">
      <span aria-live="polite">{armed && !disabled ? again : hint}</span>
      <button ref={knob} type="button" aria-label={label} disabled={disabled} onPointerDown={start} onPointerMove={slide}
        onPointerUp={() => stop(true)} onPointerCancel={() => stop(false)} onBlur={() => setArmed(false)} onClick={press}>
        <ArrowRight aria-hidden className="h-6 w-6" strokeWidth={2.4} />
      </button>
    </div>
  );
}
