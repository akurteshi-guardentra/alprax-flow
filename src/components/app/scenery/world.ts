import { THEIR_PLACE } from './art';

/** Moves the drawn world: a camera that glides between places, and the swallow. */
export type View = 'home' | 'pick' | 'amount' | 'sent' | 'history' | 'profile' | 'form';

/** Where the swallow is on its way: 0 is your house, 1 is the other person. */
export interface Flight { from: number; to: number }

export interface WorldState { view: View; flight: Flight | null; mountains: number; sheet: boolean }

export interface WorldParts {
  stage: HTMLElement; layers: SVGSVGElement[]; bird: HTMLElement; sun: HTMLElement; clouds: HTMLElement; ground: HTMLElement;
  /** The words over the world, and the card beside or below it. The scenery stays clear of both. */
  text: () => HTMLElement | null; card: () => HTMLElement | null;
}

/** The point in the middle and how much of the world to show, per screen. */
const SHOTS: Record<View, [middle: number, span: number]> = {
  form: [150, 400], home: [572, 790], pick: [572, 790], amount: [190, 400], sent: [THEIR_PLACE, 430], history: [572, 790], profile: [150, 400],
};
/** How fast each layer moves and how large it is: far mountains, hills, ground, bushes in front. */
const DEPTHS = [[0.28, 0.9], [0.55, 0.95], [1, 1], [1.35, 1.15]] as const;
const PHONE = 720;

// Kept between screens, so opening the next page continues the same camera move.
const camera = { middle: 505, scale: 0.8, floor: 500, centre: 400, mountains: 1, still: false, started: false };

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(high, value));

export function startWorld(parts: WorldParts, initial: WorldState) {
  const { stage, layers, bird, sun, clouds, ground } = parts;
  let state = initial;
  const still = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false;
  const goal = { middle: camera.middle, scale: camera.scale, floor: camera.floor, centre: camera.centre };
  let place = state.flight?.from ?? 0, speed = 0, pointer = 0, pointerGoal = 0, last = 0, request = 0, ready = false, drawn = '';
  const phone = () => window.innerWidth < PHONE;

  const measure = () => {
    const width = stage.clientWidth, height = stage.clientHeight;
    if (!width || !height) return;
    const { view, sheet } = state, small = phone(), text = parts.text(), card = parts.card();
    const visible = small || !card ? width : width - card.offsetWidth - (width > 1060 ? 36 : 16);
    const top = text ? text.offsetTop + text.offsetHeight : 200, bottom = small && sheet ? height - 34 : height;
    const [middle, span] = SHOTS[view];
    const below = small ? (view === 'amount' ? 34 : view === 'sent' ? 20 : 50) : 70;
    // Beside the card the words stand right above the roof and its chimney.
    const tall = view === 'sent' ? 230 : !small ? 222 : view === 'home' || view === 'pick' || view === 'history' ? 172 : 196;
    const free = Math.max(90, bottom - top);
    let scale = clamp(Math.min(visible / span, (free - (view === 'pick' && small ? 0 : 12)) / (below + tall)), 0.34, 1.5);
    // On a phone the mountains stay below the words.
    if (small && (view === 'amount' || view === 'profile')) scale = Math.max(0.34, Math.min(scale, (free - 14) / (below + 265 * state.mountains)));
    Object.assign(goal, { scale, middle, floor: bottom - below * scale, centre: visible / 2 });

    const sky = goal.floor - 200 * scale - top;
    clouds.style.cssText = sky < 80 ? 'display:none' : `top:${top + 8}px;height:${sky}px`;
    const corner = small && (view === 'amount' || view === 'profile' || view === 'form');
    sun.style.cssText = corner ? `left:${width - 104}px;top:-14px;scale:.5`
      : small ? `left:${view === 'sent' ? width / 2 - 60 : width * 0.42}px;top:${view === 'sent' ? Math.max(top + 40, goal.floor - 430 * scale) : goal.floor - 330 * scale - 30}px;scale:${view === 'sent' ? 1.1 : 0.62}`
        : `left:${visible - 190}px;top:${width > 1060 ? 110 : top + 30}px`;
    const size = (small ? 12.5 : 14) / scale;
    const tags = [...stage.querySelectorAll('.ax-tag')].map(tag => ({
      label: tag.querySelector('text')!, box: tag.querySelector('rect')!, at: Number(tag.getAttribute('data-at')),
      wide: [...(tag.textContent ?? '')].length * size * 0.64 + size * 1.3,
    }));
    tags.forEach(({ label, box, at, wide }, index) => {
      // A tag at the edge moves to the left instead of leaving the picture, and one between long neighbours stands a row higher.
      const x = Math.min(0, middle + (visible / 2 - 8) / scale - at - wide / 2);
      const near = [tags[index - 1], tags[index + 1]].some(other => other && (other.wide + wide) / 2 > Math.abs(other.at - at));
      const y = index === 1 && near ? -size * 2.1 : 0;
      Object.entries({ x, y: y + size * 0.36, 'font-size': size }).forEach(([name, value]) => label.setAttribute(name, String(value)));
      Object.entries({ x: x - wide / 2, width: wide, y: y - size * 0.95, height: size * 1.9, rx: size }).forEach(([name, value]) => box.setAttribute(name, String(value)));
    });
    ready = true;
  };

  const frame = (now: number) => {
    request = requestAnimationFrame(frame);
    if (!ready) return;
    const seconds = Math.min(0.034, (now - last) / 1000 || 0.016);
    last = now;
    const ease = still || !camera.started ? 1 : 1 - Math.exp(-seconds * 5.5);
    const { view, flight } = state, small = phone(), form = view === 'form' && small;
    if (flight) {
      if (still) place = flight.to;
      else {
        const [pull, drag] = view === 'sent' || flight.from > flight.to ? [9, 5.6] : [60, 15];
        speed += ((flight.to - place) * pull - speed * drag) * seconds;
        place += speed * seconds;
      }
    }
    camera.scale += (goal.scale - camera.scale) * ease;
    camera.floor += (goal.floor - camera.floor) * ease;
    camera.centre += (goal.centre - camera.centre) * ease;
    pointer += (pointerGoal - pointer) * (1 - Math.exp(-seconds * 4));
    const target = flight ? mix(SHOTS.amount[0], THEIR_PLACE, Math.max(0, place)) : goal.middle;
    camera.middle += (target - camera.middle) * (still || !camera.started ? 1 : flight && Math.abs(target - camera.middle) < 900 ? 1 - Math.exp(-seconds * 12) : ease);
    camera.mountains += (state.mountains * (form ? Math.min(1, 0.5 / state.mountains) : 1) - camera.mountains) * ease;
    camera.started = true;

    const middle = camera.middle + pointer * 14, scale = camera.scale;
    const moves = DEPTHS.map(([depth, zoom], index) => {
      const x = camera.centre - (middle * depth + (1 - depth) * 300) * scale * zoom, y = camera.floor + (index === 1 ? 6 * scale : 0);
      return `translate(${x.toFixed(2)}px,${y.toFixed(2)}px) scale(${(scale * zoom).toFixed(4)},${(scale * zoom * (index === 0 ? camera.mountains : 1)).toFixed(4)})`;
    });
    // Once the camera rests, only the bird needs painting.
    if (moves.join() !== drawn) {
      drawn = moves.join();
      moves.forEach((move, index) => { layers[index].style.transform = move; });
      ground.style.height = `${Math.max(0, stage.clientHeight - camera.floor - 30 * scale)}px`;
    }

    if (flight || still) {
      const p = clamp(place, 0, 1), flying = p > 0.015 && p < 0.985, back = flight ? flight.from > flight.to : false;
      const x = camera.centre + (mix(272, THEIR_PLACE - 64, p) - middle) * scale;
      const y = camera.floor + (-mix(104, 108, p) - Math.sin(Math.PI * p) * (form ? 8 : 92) - (flying ? Math.sin(now / 160) * 4 : 0)) * scale;
      const size = Math.max(0.5, scale * 0.82);
      bird.style.transform = `translate(${x}px,${y}px) rotate(${flying ? -Math.cos(Math.PI * p) * 14 : 0}deg) scale(${back ? -size : size},${size})`;
      bird.classList.toggle('fly', !still && flying);
      const hearts = stage.querySelector<HTMLElement>('.ax-hearts');
      if (hearts) hearts.style.opacity = view === 'sent' && p > 0.95 ? '1' : '0';
    } else {
      const t = now / 1000, near = view === 'profile' || view === 'form', size = Math.max(0.5, scale * 0.82) * 0.75;
      const x = camera.centre + ((near ? 270 : 470) + Math.sin(t * 0.45) * (near ? 60 : 210) - middle) * scale;
      const y = camera.floor + ((form ? -125 : -190) - Math.sin(t * 0.9) * 22) * scale;
      bird.style.transform = `translate(${x}px,${y}px) scale(${Math.cos(t * 0.45) < 0 ? -size : size},${size})`;
      bird.classList.add('fly');
    }
  };

  const point = (event: PointerEvent) => { if (event.pointerType === 'mouse' && !still) pointerGoal = (event.clientX / window.innerWidth - 0.5) * 2; };
  const sizes = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
  const watch = () => { sizes?.disconnect(); [stage, parts.text(), parts.card()].forEach(part => { if (part) sizes?.observe(part); }); };
  watch();
  measure();
  window.addEventListener('pointermove', point);
  void document.fonts?.ready.then(measure);
  request = requestAnimationFrame(frame);

  return {
    update(next: WorldState) {
      const before = state.flight;
      state = next;
      if (next.flight && next.flight.from !== before?.from) { place = next.flight.from; speed = 0; }
      watch();
      measure();
    },
    stop() {
      cancelAnimationFrame(request);
      sizes?.disconnect();
      window.removeEventListener('pointermove', point);
      ready = false;
    },
  };
}
