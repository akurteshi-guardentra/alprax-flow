import './swallow.css';
import { useEffect, useId, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type RefObject, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react';
import { ChevronDown, ChevronLeft, Eye, EyeOff, type LucideIcon } from 'lucide-react';
import { moneyParts, type MoneyCurrency } from '@/lib/transfer-display';
import { cn } from '@/lib/utils';
import { t } from '@/lib/language';
import { face, swallow, type Look } from './scenery/art';
import { lookFor, useMe } from './scenery/looks';
import { Scene, type SceneProps } from './scenery/Scene';
import type { View } from './scenery/world';

/** Shared parts of the approved app design: words over a drawn world, and one cream card for the task. */

const Swallow = ({ className }: { className?: string }) => <svg aria-hidden="true" className={className} viewBox="0 -8 104 84" dangerouslySetInnerHTML={{ __html: swallow() }} />;
const Logo = ({ className }: { className?: string }) => <div className={cn('ax-logo', className)}><Swallow /><span>Alprax</span></div>;

interface ScreenProps {
  /** Which part of the world to show. "form" is for every screen with fields or steps. */
  view?: View;
  title?: ReactNode; sub?: ReactNode;
  /** For the browser's tab, where the title is a person or an amount. */
  name?: string;
  /** Goes over the world instead of the title. */
  hero?: ReactNode;
  /** The line at the top: a greeting, a page name or "Step 1 of 3". */
  top?: ReactNode;
  onBack?: () => void;
  /** The menu is shown on phones too, so leave room for it. */
  nav?: boolean;
  /** On phones the world fills the screen and the card comes up from the bottom. */
  sheet?: boolean;
  /** A wider card on computers, for lists. */
  wide?: boolean;
  scene?: Partial<SceneProps>;
  children: ReactNode;
}

/** How far down each visited screen was, by the browser's own name for the visit. */
const depths = new Map<string, number>();

/** Going back to a list returns to the same place in it; the next step of a task starts at the top. */
function useScrollMemory(step: string) {
  const screen = useRef<HTMLElement>(null);
  const [visit] = useState(() => String((window.history.state as { key?: unknown } | null)?.key ?? ''));
  const shown = useRef(step);
  useLayoutEffect(() => {
    if (screen.current && visit) screen.current.scrollTop = depths.get(visit) ?? 0;
  }, [visit]);
  useEffect(() => {
    const element = screen.current;
    if (!element || !visit) return;
    const remember = () => depths.set(visit, element.scrollTop);
    element.addEventListener('scroll', remember, { passive: true });
    return () => element.removeEventListener('scroll', remember);
  }, [visit]);
  useLayoutEffect(() => {
    if (shown.current !== step && screen.current) screen.current.scrollTop = 0;
    shown.current = step;
  }, [step]);
  return screen;
}

/** What was last said to be on the screen, so that drawing it again says nothing new. */
let shownName = '', shownLanguage = '';

/** Names the browser's tab after the screen, and takes the keyboard and screen readers to a new one's heading. */
function useNamedScreen(screen: RefObject<HTMLElement>, title: ReactNode, given?: string) {
  useEffect(() => {
    const area = screen.current;
    const heading = area?.querySelector('h1');
    if (!area || !heading) return;
    const language = document.documentElement.lang;
    // Amounts and other people stay out of the browser's history, so "Step 2 of 3" stands in for them.
    const words = given ?? (typeof title === 'string' && !title.includes('@') ? title : area.querySelector('.ax-top p')?.textContent);
    const name = `${window.location.pathname} ${words ?? ''}`;
    if (name === shownName && language === shownLanguage) return;
    const isNew = shownName !== '' && name !== shownName && language === shownLanguage;
    shownName = name;
    shownLanguage = language;
    document.title = words ? `${words} – Alprax` : 'Alprax';
    // Not on the first screen, where the browser starts at the top, and not while someone types.
    if (!isNew || document.activeElement?.closest('input, textarea, select, [role=dialog], [role=alertdialog]')) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  });
}

export function Screen({ view = 'form', name, title, sub, hero, top, onBack, nav = false, sheet = false, wide = false, scene, children }: ScreenProps) {
  const me = useMe();
  const screen = useScrollMemory(`${view} ${typeof top === 'string' ? top : ''}`);
  useNamedScreen(screen, title, name);
  return (
    <main ref={screen} className="ax" data-view={view} data-nav={nav || undefined} data-sheet={sheet || undefined} data-wide={wide || undefined}>
      <Logo className="desk ax-desk" />
      <section className="ax-hero">
        <Scene me={me.look} mountains={me.mountains} {...scene} view={view} sheet={sheet} />
        <div className="ax-sc">
          {(onBack || top) ? (
            <div className="ax-top">
              {onBack && <button type="button" aria-label={t('Back')} onClick={onBack} className="ax-back"><ChevronLeft aria-hidden className="h-6 w-6" /><span aria-hidden>{t('Back')}</span></button>}
              {top}
            </div>
          ) : <Logo className="ax-phone min-h-12" />}
          <div className="ax-txt">
            {title && <h1>{title}</h1>}
            {sub && <div className="ax-sub">{sub}</div>}
            {hero}
          </div>
        </div>
        <svg aria-hidden="true" className="ax-edge" viewBox="0 0 400 34" preserveAspectRatio="none"><path d="M0 20C60 2 120 2 190 16S330 34 400 12V34H0Z" /></svg>
      </section>
      <section className="ax-card"><div className="ax-in">{children}</div></section>
    </main>
  );
}

const buttonTone = { primary: 'red', secondary: 'soft', lift: 'lift' } as const;

export function AppButton({ tone = 'primary', className, type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof buttonTone }) {
  return <button type={type} className={cn('ax-btn', buttonTone[tone], className)} {...props} />;
}

/** The buttons of a screen, at the bottom on phones. */
export const Actions = ({ children }: { children: ReactNode }) => <div className="ax-push grid gap-3 pt-5">{children}</div>;

export const TextLink = ({ className, ...props }: ButtonHTMLAttributes<HTMLButtonElement>) => (
  <button type="button" className={cn('min-h-11 rounded-lg font-semibold text-app-link hover:underline disabled:text-app-muted', className)} {...props} />
);

export function TextField({ label, hint, trailing, className, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; trailing?: ReactNode }) {
  const id = useId();
  return (
    <div className={cn('min-w-0', className)}>
      <label htmlFor={id} className="mb-1.5 block text-[15px] font-semibold">{label}</label>
      <div className="relative">
        <input id={id} aria-describedby={hint ? `${id}-hint` : undefined} className={cn('ax-control', trailing && 'pr-14')} {...props} />
        {trailing && <div className="absolute inset-y-0 right-1.5 flex items-center">{trailing}</div>}
      </div>
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-sm text-app-muted">{hint}</p>}
    </div>
  );
}

export function TextArea({ label, hint, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label: string; hint?: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[15px] font-semibold">{label}</label>
      <textarea id={id} aria-describedby={hint ? `${id}-hint` : undefined} className="ax-control block" {...props} />
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-sm text-app-muted">{hint}</p>}
    </div>
  );
}

export function PasswordField(props: Omit<Parameters<typeof TextField>[0], 'type' | 'trailing'>) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <TextField {...props} type={shown ? 'text' : 'password'} trailing={
      <button type="button" aria-label={shown ? t('Hide characters') : t('Show characters')} onClick={() => setShown(value => !value)}
        className="flex h-11 w-11 items-center justify-center rounded-full text-app-muted hover:text-app-ink">
        <Icon aria-hidden className="h-5 w-5" />
      </button>
    } />
  );
}

export function SelectField({ label, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-1.5 block text-[15px] font-semibold">{label}</label>
      <div className="relative">
        <select id={id} className="ax-control appearance-none pr-12" {...props}>{children}</select>
        <ChevronDown aria-hidden className="pointer-events-none absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-app-muted" />
      </div>
    </div>
  );
}

/** A round drawn picture: the same person always looks the same. */
export function Avatar({ name, look, small = false }: { name?: string; look?: Look; small?: boolean }) {
  const drawn = look ?? lookFor(name ?? '');
  return <span aria-hidden className={cn('ax-face', small && 'sm')}><svg className="pic" viewBox="-28 -128 56 56" dangerouslySetInnerHTML={{ __html: face(drawn) }} /></span>;
}

export const RoundIcon = ({ icon: Icon, done = false }: { icon: LucideIcon; done?: boolean }) => (
  <span aria-hidden className={cn('ax-face', done && 'bg-app-success text-app-on-success')}><Icon className="h-[22px] w-[22px]" strokeWidth={2.2} /></span>
);

/** One line of a list or of numbered steps. */
/** A long email goes onto a new line after its @, not in the middle of a word. */
function breakable(text: ReactNode): ReactNode {
  const at = typeof text === 'string' ? text.indexOf('@') + 1 : 0;
  return at > 1 ? <>{(text as string).slice(0, at)}<wbr />{(text as string).slice(at)}</> : text;
}
export function Line({ lead, title, detail, end }: { lead: ReactNode; title: ReactNode; detail?: ReactNode; end?: ReactNode }) {
  return <>
    {lead}
    <span className="min-w-0 flex-1">
      <span className="block font-bold [overflow-wrap:anywhere]">{breakable(title)}</span>
      {detail && <span className="block text-sm text-app-muted [overflow-wrap:anywhere]">{detail}</span>}
    </span>
    {end}
  </>;
}
export const StepNumber = ({ children }: { children: ReactNode }) => <span aria-hidden className="ax-face text-lg font-extrabold">{children}</span>;

export const Note = ({ title, children, ...props }: { title?: ReactNode; children?: ReactNode; role?: 'status' | 'alert'; className?: string }) => (
  <div {...props} className={cn('ax-note', props.className)}>{title && <b>{title}</b>}{children}</div>
);

export function CostList({ lines }: { lines: { label: string; value: ReactNode }[] }) {
  return <dl className="ax-sum">{lines.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{breakable(value)}</dd></div>)}</dl>;
}

/** A large amount, read out as one piece. */
export function BigMoney({ amount, currency, about = false }: { amount: number; currency: MoneyCurrency; about?: boolean }) {
  const { text, main, cents, after } = moneyParts(amount, currency);
  return (
    <p className={cn('ax-big', text.length > 9 && 'long')}>
      <span className="sr-only">{text}</span>
      <span aria-hidden className="contents">{about ? '~' : ''}{main}<span className="d">{cents}</span>{after && <span className="ml-[.16em]">{after}</span>}</span>
    </p>
  );
}
