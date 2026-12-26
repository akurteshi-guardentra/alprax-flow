import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useUsername } from '@/hooks/useUsername';
import { absoluteAppUrl } from '@/lib/app-base';
import { shareText } from '@/lib/share';
import { findPerson, readHandle, TooManySearches, type FoundPerson } from '@/services/recipient/findPerson';
import { Actions, AppButton, Avatar, Line, Note, Screen, TextField } from './ui';

type Result = { kind: 'found'; person: FoundPerson } | { kind: 'missing'; handle: string };

/** Find someone by email or @username, check it's them, or invite them when they aren't on Alprax. */
export function SomeoneNew({ initialHandle = '', onBack, onConfirm }: {
  initialHandle?: string; onBack: () => void; onConfirm: (person: FoundPerson) => void;
}) {
  const { user } = useAuth();
  const { username } = useUsername();
  const [typed, setTyped] = useState(initialHandle);
  const [problem, setProblem] = useState('');
  const [searching, setSearching] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const attempt = useRef(0);
  useEffect(() => () => { attempt.current++; }, []);

  const change = (value: string) => {
    attempt.current++; // An answer for the old text no longer counts.
    setSearching(false);
    setProblem('');
    setTyped(value);
  };
  const find = async (event: FormEvent) => {
    event.preventDefault();
    const wanted = readHandle(typed);
    if (!wanted) return setProblem('Enter their full email or @username.');
    if (wanted === user?.email?.toLowerCase()) return setProblem("That's your own email. Enter the one of the person you want to send to.");
    if (username && wanted === `@${username}`) return setProblem("That's your own username. Enter the one of the person you want to send to.");
    const current = ++attempt.current;
    setProblem('');
    setSearching(true);
    try {
      const person = await findPerson(wanted);
      if (current === attempt.current) setResult(person ? { kind: 'found', person } : { kind: 'missing', handle: wanted });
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
    const byName = result.handle.startsWith('@');
    const invitation = `Hi! I'd like to send you money with Alprax. Create your account here: ${absoluteAppUrl('/signup')}`;
    return (
      <Screen key="missing" title={byName ? `We can't find ${result.handle}` : "They're not on Alprax yet"} sub={byName ? 'Check the spelling, or invite them.' : 'Send them an invitation.'} onBack={again}>
        {!byName && <p className="mb-4 [overflow-wrap:anywhere]">We couldn't find {result.handle}. Check the email, or invite them. You can send money once they've joined.</p>}
        <Note title="Your invitation"><p className="[overflow-wrap:anywhere]">{invitation}</p></Note>
        <Actions>
          <AppButton onClick={() => void shareText('Join me on Alprax', invitation, 'Invitation copied')}>Share invitation</AppButton>
          <AppButton tone="secondary" onClick={again}>Try again</AppButton>
        </Actions>
      </Screen>
    );
  }

  if (result?.kind === 'found') {
    const { person } = result;
    const byName = person.handle.startsWith('@');
    return (
      <Screen key="found" title="Is this the right person?" onBack={again}>
        <div className="flex items-center gap-3.5 pb-4">
          <Line lead={<Avatar name={person.name ?? person.handle} />} title={person.name ?? person.handle} detail={<>
            {person.country && <span className="block">{person.country}</span>}
            <span className="block">{person.name ? person.handle : `This ${byName ? 'username' : 'email'} is on Alprax. Check every letter.`}</span>
          </>} />
        </div>
        {person.canReceive
          ? <Note title="Only send to people you know">{byName ? "Anyone can choose a username that looks like a friend's. Check every letter with them first." : 'If someone rushed you or you met them online, stop and call a person you trust first.'}</Note>
          : <Note role="status" title="They can't get money yet">They still need to finish setting up their account. Ask them to open Alprax and tap "Finish setting up".</Note>}
        <Actions>
          {person.canReceive && <AppButton onClick={() => onConfirm(person)}>Yes, that's them</AppButton>}
          <AppButton tone="secondary" onClick={again}>Try again</AppButton>
        </Actions>
      </Screen>
    );
  }

  return (
    <Screen key="find" title="Send to someone new" onBack={onBack}>
      <form noValidate onSubmit={event => void find(event)}>
        <TextField label="Their email or @username" inputMode="email" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={typed} onChange={event => change(event.target.value)}
          hint="Ask them for it. You'll check it's them before you send anything." />
        {problem && <p role="alert" className="pt-4 font-semibold text-app-link">{problem}</p>}
        <Actions><AppButton type="submit" disabled={searching || !typed.trim()}>{searching ? 'Searching…' : 'Find them'}</AppButton></Actions>
      </form>
    </Screen>
  );
}
