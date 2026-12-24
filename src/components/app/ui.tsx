import { useEffect, useId, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import { ChevronDown, ChevronLeft, Eye, EyeOff } from 'lucide-react';
import { cn } from '@/lib/utils';

/** Shared parts of the approved app design. Each screen is one phone-width column. */

const focusRing = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-app-blue focus-visible:ring-offset-2';

export function Screen({ children, nav = false, tone = 'light' }: { children: ReactNode; nav?: boolean; tone?: 'light' | 'navy' }) {
  // Each step is its own screen, so it opens at the top.
  useEffect(() => { window.scrollTo(0, 0); }, []);
  return (
    <main className={cn('min-h-dvh', tone === 'navy' ? 'bg-app-navy text-white' : 'bg-white text-app-ink')}>
      <div className={cn('flex min-h-dvh flex-col pt-[env(safe-area-inset-top)]', nav && 'pb-[calc(5.5rem+env(safe-area-inset-bottom))]')}>
        {children}
      </div>
    </main>
  );
}

export function Column({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('mx-auto w-full max-w-[430px] px-5', className)}>{children}</div>;
}

export function TopBar({ title, onBack }: { title?: string; onBack: () => void }) {
  return (
    <header className="mx-auto grid h-14 w-full max-w-[430px] grid-cols-[2.75rem_1fr_2.75rem] items-center px-3">
      <button type="button" aria-label="Back" onClick={onBack} className={cn('flex h-11 w-11 items-center justify-center rounded-full hover:bg-app-surface', focusRing)}>
        <ChevronLeft aria-hidden className="h-6 w-6" />
      </button>
      {title && <h1 className="text-center text-lg font-semibold tracking-tight">{title}</h1>}
    </header>
  );
}

const buttonTone = {
  primary: 'bg-app-blue text-white hover:bg-app-blue-dark',
  secondary: 'border border-app-control bg-white text-app-ink hover:bg-app-surface',
  white: 'bg-white text-app-navy hover:bg-app-soft focus-visible:ring-white focus-visible:ring-offset-app-navy',
  navy: 'bg-app-raised text-white hover:bg-[#243363] focus-visible:ring-white focus-visible:ring-offset-app-navy',
} as const;

export function AppButton({ tone = 'primary', className, type = 'button', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { tone?: keyof typeof buttonTone }) {
  return (
    <button
      type={type}
      className={cn('flex min-h-[54px] w-full items-center justify-center rounded-xl px-5 text-base font-semibold transition-colors',
        focusRing, buttonTone[tone], 'disabled:cursor-not-allowed disabled:border-transparent disabled:bg-app-line disabled:text-app-muted', className)}
      {...props}
    />
  );
}

const control = 'h-[52px] w-full rounded-xl border border-app-control bg-white px-4 text-base text-app-ink placeholder:text-app-muted focus:border-app-blue focus:outline-none focus:ring-2 focus:ring-app-blue/30';

export function TextField({ label, hint, trailing, className, ...props }: InputHTMLAttributes<HTMLInputElement> & { label: string; hint?: string; trailing?: ReactNode }) {
  const id = useId();
  return (
    <div className={cn('min-w-0', className)}>
      <label htmlFor={id} className="mb-2 block text-sm font-semibold">{label}</label>
      <div className="relative">
        <input id={id} aria-describedby={hint ? `${id}-hint` : undefined} className={cn(control, trailing && 'pr-14')} {...props} />
        {trailing && <div className="absolute inset-y-0 right-1 flex items-center">{trailing}</div>}
      </div>
      {hint && <p id={`${id}-hint`} className="mt-1.5 text-sm text-app-muted">{hint}</p>}
    </div>
  );
}

export function PasswordField(props: Omit<Parameters<typeof TextField>[0], 'type' | 'trailing'>) {
  const [shown, setShown] = useState(false);
  const Icon = shown ? EyeOff : Eye;
  return (
    <TextField {...props} type={shown ? 'text' : 'password'} trailing={
      <button type="button" aria-label={shown ? 'Hide characters' : 'Show characters'} onClick={() => setShown(value => !value)}
        className="flex h-11 w-11 items-center justify-center rounded-lg text-app-muted hover:text-app-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-app-blue">
        <Icon aria-hidden className="h-5 w-5" />
      </button>
    } />
  );
}

export function SelectField({ label, children, ...props }: SelectHTMLAttributes<HTMLSelectElement> & { label: string }) {
  const id = useId();
  return (
    <div>
      <label htmlFor={id} className="mb-2 block text-sm font-semibold">{label}</label>
      <div className="relative">
        <select id={id} className={cn(control, 'appearance-none pr-12')} {...props}>{children}</select>
        <ChevronDown aria-hidden className="pointer-events-none absolute right-4 top-1/2 h-5 w-5 -translate-y-1/2 text-app-muted" />
      </div>
    </div>
  );
}

const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map(part => [...part][0] ?? '').join('').toUpperCase();

export function Avatar({ name, large = false }: { name: string; large?: boolean }) {
  return (
    <span aria-hidden className={cn('flex shrink-0 items-center justify-center rounded-full bg-app-soft font-semibold text-app-blue', large ? 'h-[52px] w-[52px] text-base' : 'h-11 w-11 text-sm')}>
      {initials(name)}
    </span>
  );
}

export function CostList({ lines }: { lines: { label: string; value: ReactNode; strong?: boolean }[] }) {
  return (
    <dl className="rounded-2xl bg-app-surface px-4 py-2">
      {lines.map(({ label, value, strong }) => (
        <div key={label} className="flex items-baseline justify-between gap-4 py-2.5">
          <dt className={strong ? 'font-semibold' : 'text-app-muted'}>{label}</dt>
          <dd className={cn('min-w-0 break-words text-right font-semibold tabular-nums', strong && 'text-lg')}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
