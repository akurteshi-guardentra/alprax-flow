import { memo, useLayoutEffect, useRef } from 'react';
import { BUSHES, figure, GROUND, HILLS, type Look, MOUNTAINS, swallow, THEIR_PLACE, type Town, TOWNS } from './art';
import { type Flight, startWorld, type View } from './world';

export interface ScenePerson { key: string; look: Look; /** Shown on a small tag. */ name?: string; onSelect?: () => void }
export interface SceneProps {
  me: Look; mountains?: number;
  /** The people standing by the river on Home, Send and History. */
  people?: ScenePerson[];
  /** The other person and the town they live in, once money is on its way. */
  other?: { look: Look; town: Town };
  flight?: Flight | null;
}

/** Fixed artwork from art.ts only. Names are always written as React text. */
const Drawing = memo(({ art, className }: { art: string; className?: string }) => <g className={className} dangerouslySetInnerHTML={{ __html: art }} />);
const Heart = ({ x, wait }: { x: number; wait: number }) => (
  <path style={{ animationDelay: `${wait}s` }} transform={`translate(${x} -142)`} d="M0 8C-16-2-10-14 0-7C10-14 16-2 0 8Z" fill="var(--ax-red)" />
);
/** The tag stands over one person, so it holds a short name only. The full one is in the list on the screen. */
const tagName = (name: string) => {
  const letters = [...name.replace(/@.*/, '')];
  return letters.length > 9 ? `${letters.slice(0, 8).join('')}…` : letters.join('');
};
const cloud = 'M24 54a20 20 0 0 1 2-40A30 30 0 0 1 82 12a22 22 0 0 1 36 12a16 16 0 0 1 8 30Z';

export function Scene({ view, sheet, me, people = [], other, flight = null, mountains = 0.6 }: SceneProps & { view: View; sheet: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const world = useRef<ReturnType<typeof startWorld> | null>(null);
  const from = flight?.from, to = flight?.to;
  const state = () => ({ view, sheet, mountains, flight: from === undefined || to === undefined ? null : { from, to } });
  const latest = useRef(state);
  latest.current = state;

  useLayoutEffect(() => {
    const root = stage.current;
    if (!root) return;
    const find = <T extends Element>(name: string) => root.querySelector<T>(name)!;
    const screen = root.closest('.ax');
    world.current = startWorld({
      stage: root, layers: [...root.querySelectorAll<SVGSVGElement>('.ax-layer')], bird: find('.ax-bird'), sun: find('.ax-sun'), clouds: find('.ax-clouds'), ground: find('.ax-ground'),
      text: () => screen?.querySelector<HTMLElement>('.ax-txt') ?? null, card: () => screen?.querySelector<HTMLElement>('.ax-card') ?? null,
    }, latest.current());
    return () => { world.current?.stop(); world.current = null; };
  }, []);
  const names = people.map(person => person.name).join();
  useLayoutEffect(() => { world.current?.update(latest.current()); }, [view, sheet, mountains, from, to, names]);

  return (
    // Decoration: everything that can be tapped here is also a button or a link on the screen.
    <div ref={stage} className="ax-stage" aria-hidden="true">
      <div className="ax-sun" />
      <div className="ax-clouds">
        {[[14, -12, 1], [34, -50, 0.7], [20, -74, 0.8]].map(([top, delay, size]) => (
          <svg key={top} className="ax-cloud" viewBox="0 0 150 56" style={{ top: `${top}%`, animationDelay: `${delay}s`, width: 150 * size }}><path d={cloud} /></svg>
        ))}
      </div>
      <div className="ax-ground" />
      <svg className="ax-layer"><Drawing art={MOUNTAINS} /></svg>
      <svg className="ax-layer"><Drawing art={HILLS} /></svg>
      <svg className="ax-layer">
        <Drawing art={GROUND} />
        {other && <Drawing art={TOWNS[other.town]} />}
        <g transform="translate(222 6)"><Drawing className="bob" art={figure(me, !flight, !!flight)} /></g>
        {people.slice(0, 3).map((person, index) => (
          <g key={person.key} transform={`translate(${640 + index * 124} ${index === 1 ? 16 : 8})`}>
            <g className={person.onSelect && 'ax-person'} onClick={person.onSelect}>
              <rect x="-44" y="-150" width="88" height="156" fill="transparent" />
              <Drawing art={figure(person.look, index !== 1)} />
              {person.name && <g className="ax-tag" data-at={640 + index * 124} transform="translate(0 -140)"><rect /><text>{tagName(person.name)}</text></g>}
            </g>
          </g>
        ))}
        {other && (
          <g transform={`translate(${THEIR_PLACE} 8)`}>
            <Drawing art={figure(other.look, true)} />
            <g className="ax-hearts"><Heart x={-34} wait={0} /><Heart x={6} wait={-0.6} /><Heart x={38} wait={-1.2} /></g>
          </g>
        )}
      </svg>
      <svg className="ax-layer"><Drawing art={BUSHES} /></svg>
      <div className="ax-bird"><svg viewBox="0 0 104 92"><Drawing art={swallow(!!flight)} /></svg></div>
    </div>
  );
}
