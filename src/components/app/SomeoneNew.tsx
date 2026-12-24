import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { absoluteAppUrl } from '@/lib/app-base';
import { shareText } from '@/lib/share';
import { findPersonByEmail, isEmail, TooManySearches, type FoundPerson } from '@/services/recipient/findPerson';
import { AppButton, Avatar, Column, Screen, TextField, TopBar } from './ui';

type Result = { kind: 'found'; person: FoundPerson } | { kind: 'missing'; email: string };

const mainColumn = 'flex flex-1 flex-col justify-between gap-8 pb-[calc(2rem+env(safe-area-inset-bottom))] pt-1';

/** Find someone by email, check it's them, or invite them when they aren't on Alprax. */
export function SomeoneNew({ initialEmail = '', onBack, onConfirm }: {
  initialEmail?: string; onBack: () => void; onConfirm: (person: FoundPerson) => void;
}) {
  const { user } = useAuth();
  const [email, setEmail] = useState(initialEmail);
  const [problem, setProblem] = useState('');
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const attempt = useRef(0);
  useEffect(() => () => { attempt.current++; }, []);

  const change = (value: string) => {
    attempt.current++; // An answer for the old email no longer counts.
    setSearching(false);
    setProblem('');
    setEmail(value);
  };
  const find = async (event: FormEvent) => {
    event.preventDefault();
    const wanted = email.trim().toLowerCase();
    if (!isEmail(wanted)) return setProblem('Enter their full email, like name@example.com.');
    if (wanted === user?.email?.toLowerCase()) return setProblem("That's your own email. Enter the email of the person you want to send to.");
    const current = ++attempt.current;
    setProblem('');
    setSearching(true);
    try {
      const person = await findPersonByEmail(wanted);
      if (current === attempt.current) setResult(person ? { kind: 'found', person } : { kind: 'missing', email: wanted });
    } catch (reason) {
      if (current === attempt.current) setProblem(reason instanceof TooManySearches
        ? "You've searched many times. Please try again later."
        : "We can't search right now. Please try again in a moment.");
    } finally {
      if (current === attempt.current) setSearching(false);
    }
  };
  const again = () => setResult(null);

  if (result?.kind === 'missing') {
    const invitation = `Hi! I'd like to send you money with Alprax. Create your account here: ${absoluteAppUrl('/signup')}`;
    return (
      <Screen key="missing">
        <TopBar title="Someone new" onBack={again} />
        <Column className={mainColumn}>
          <div className="space-y-5">
            <h2 className="text-[26px] font-bold leading-8 tracking-tight">They're not on Alprax yet</h2>
            <p className="break-words text-app-muted">We couldn't find {result.email}. Check the email, or invite them. You can send money once they've joined.</p>
            <div className="rounded-2xl bg-app-surface p-4">
              <p className="mb-2 text-sm font-semibold text-app-muted">Your invitation</p>
              <p className="break-words">{invitation}</p>
            </div>
          </div>
          <div className="space-y-3">
            <AppButton onClick={() => void shareText('Join me on Alprax', invitation, 'Invitation copied')}>Share invitation</AppButton>
            <AppButton tone="secondary" onClick={again}>Try another email</AppButton>
          </div>
        </Column>
      </Screen>
    );
  }

  if (result?.kind === 'found') {
    const { person } = result;
    return (
      <Screen key="found">
        <TopBar title="Someone new" onBack={again} />
        <Column className={mainColumn}>
          <div className="space-y-5">
            <h2 className="text-[26px] font-bold leading-8 tracking-tight">Is this the right person?</h2>
            <div className="flex flex-col items-center gap-3 rounded-2xl bg-app-surface px-4 py-6 text-center">
              <Avatar large name={person.name ?? person.email} />
              <div className="w-full">
                <p className="break-words text-lg font-semibold tracking-tight">{person.name ?? person.email}</p>
                {person.country && <p className="text-app-muted">{person.country}</p>}
                {person.name && <p className="break-words text-app-muted">{person.email}</p>}
                {!person.name && <p className="text-app-muted">This email is on Alprax. Check every letter.</p>}
              </div>
            </div>
            {person.canReceive ? (
              <div className="rounded-2xl bg-app-warning-soft p-4">
                <p className="font-semibold text-app-warning">Only send to people you know</p>
                <p className="mt-1">If someone rushed you or you met them online, stop and call a person you trust first.</p>
              </div>
            ) : (
              <div role="status" className="rounded-2xl bg-app-warning-soft p-4">
                <p className="font-semibold text-app-warning">They can't get money yet</p>
                <p className="mt-1">They still need to finish setting up their account. Ask them to open Alprax and tap "Finish setting up".</p>
              </div>
            )}
          </div>
          <div className="space-y-3">
            {person.canReceive && <AppButton onClick={() => onConfirm(person)}>Yes, that's them</AppButton>}
            <AppButton tone="secondary" onClick={again}>{person.canReceive ? 'No, search again' : 'Search again'}</AppButton>
          </div>
        </Column>
      </Screen>
    );
  }

  return (
    <Screen key="find">
      <TopBar title="Someone new" onBack={onBack} />
      <Column className="flex flex-1 flex-col pt-1">
        <form noValidate onSubmit={event => void find(event)} className="flex flex-1 flex-col justify-between gap-8 pb-[calc(2rem+env(safe-area-inset-bottom))]">
          <div className="space-y-5">
            <h2 className="text-[26px] font-bold leading-8 tracking-tight">Who are you sending to?</h2>
            <TextField label="Their email" type="email" inputMode="email" autoComplete="off" autoCapitalize="none" value={email} onChange={event => change(event.target.value)}
              hint="Use the one they signed up to Alprax with. You'll check it's them before you send anything." />
            {problem && <p role="alert" className="font-semibold text-app-warning">{problem}</p>}
          </div>
          <AppButton type="submit" disabled={searching || !email.trim()}>{searching ? 'Searching…' : 'Find them'}</AppButton>
        </form>
      </Column>
    </Screen>
  );
}
