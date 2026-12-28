import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import { useUsername } from '@/hooks/useUsername';
import { absoluteAppUrl } from '@/lib/app-base';
import { shareText } from '@/lib/share';
import { findPerson, readHandle, TooManySearches, type FoundPerson } from '@/services/recipient/findPerson';
import { countryText } from '@/lib/people-text';
import { t } from '@/lib/language';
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
    if (!wanted) return setProblem(t('Enter their full email or @username.'));
    if (wanted === user?.email?.toLowerCase()) return setProblem(t("That's your own email. Enter the one of the person you want to send to."));
    if (username && wanted === `@${username}`) return setProblem(t("That's your own username. Enter the one of the person you want to send to."));
    const current = ++attempt.current;
    setProblem('');
    setSearching(true);
    try {
      const person = await findPerson(wanted);
      if (current === attempt.current) setResult(person ? { kind: 'found', person } : { kind: 'missing', handle: wanted });
    } catch (reason) {
      if (current === attempt.current) setProblem(reason instanceof TooManySearches
        ? t("You've searched many times. Please try again later.")
        : t("We can't search right now. Please try again in a moment."));
    } finally {
      if (current === attempt.current) setSearching(false);
    }
  };
  const again = () => setResult(null);

  if (result?.kind === 'missing') {
    const byName = result.handle.startsWith('@');
    const invitation = t("Hi! I'd like to send you money with Alprax. Create your account here: {link}", { link: absoluteAppUrl('/signup') });
    return (
      <Screen key="missing" title={byName ? t("We can't find {who}", { who: result.handle }) : t("They're not on Alprax yet")} sub={byName ? t('Check the spelling, or invite them.') : t('Send them an invitation.')} onBack={again}>
        {!byName && <p className="mb-4 [overflow-wrap:anywhere]">{t("We couldn't find {who}. Check the email, or invite them. You can send money once they've joined.", { who: result.handle })}</p>}
        <Note title={t('Your invitation')}><p className="[overflow-wrap:anywhere]">{invitation}</p></Note>
        <Actions>
          <AppButton onClick={() => void shareText(t('Join me on Alprax'), invitation, t('Invitation copied'))}>{t('Share invitation')}</AppButton>
          <AppButton tone="secondary" onClick={again}>{t('Try again')}</AppButton>
        </Actions>
      </Screen>
    );
  }

  if (result?.kind === 'found') {
    const { person } = result;
    const byName = person.handle.startsWith('@');
    return (
      <Screen key="found" title={t('Is this the right person?')} onBack={again}>
        <div className="flex items-center gap-3.5 pb-4">
          <Line lead={<Avatar name={person.name ?? person.handle} />} title={person.name ?? person.handle} detail={<>
            {person.country && <span className="block">{countryText(person.country)}</span>}
            <span className="block">{person.name ? person.handle : byName ? t('This username is on Alprax. Check every letter.') : t('This email is on Alprax. Check every letter.')}</span>
          </>} />
        </div>
        {person.canReceive
          ? <Note title={t('Only send to people you know')}>{byName ? t("Anyone can choose a username that looks like a friend's. Check every letter with them first.") : t('If someone rushed you or you met them online, stop and call a person you trust first.')}</Note>
          : <Note role="status" title={t("They can't get money yet")}>{t('They still need to finish setting up their account. Ask them to open Alprax and tap "Finish setting up".')}</Note>}
        <Actions>
          {person.canReceive && <AppButton onClick={() => onConfirm(person)}>{t("Yes, that's them")}</AppButton>}
          <AppButton tone="secondary" onClick={again}>{t('Try again')}</AppButton>
        </Actions>
      </Screen>
    );
  }

  return (
    <Screen key="find" title={t('Send to someone new')} onBack={onBack}>
      <form noValidate onSubmit={event => void find(event)}>
        <TextField label={t('Their email or @username')} inputMode="email" autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} value={typed} onChange={event => change(event.target.value)}
          hint={t("Ask them for it. You'll check it's them before you send anything.")} />
        {problem && <p role="alert" className="pt-4 font-semibold text-app-link">{problem}</p>}
        <Actions><AppButton type="submit" disabled={searching || !typed.trim()}>{searching ? t('Searching…') : t('Find them')}</AppButton></Actions>
      </form>
    </Screen>
  );
}
