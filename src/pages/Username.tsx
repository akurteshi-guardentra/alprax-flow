import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Check } from 'lucide-react';
import { toast } from 'sonner';
import { Actions, AppButton, Note, Screen, TextField } from '@/components/app/ui';
import { askUsername, useUsername, type UsernameAnswer } from '@/hooks/useUsername';
import { copyText } from '@/lib/share';
import { cleanUsername, isUsername } from '@/lib/username';
import { t } from '@/lib/language';

const words: Partial<Record<UsernameAnswer | 'failed', (name: string) => string>> = {
  taken: name => t('Someone already has @{name}, or one that looks like it. Try another one.', { name }),
  reserved: name => t("@{name} can't be used. Try another one.", { name }),
  invalid: () => t('Start with a letter, and use a dot or _ only between letters or numbers.'),
  too_many: () => t("You've tried many names. Please try again later."),
  failed: () => t("We can't check this right now. Please try again in a moment."),
};

function ChooseUsername({ onDone }: { onDone: () => Promise<unknown> }) {
  const [typed, setTyped] = useState('');
  const [answer, setAnswer] = useState<{ name: string; is: UsernameAnswer | 'failed' } | null>(null);
  const [saving, setSaving] = useState(false);
  const attempt = useRef(0);
  const name = cleanUsername(typed);
  const complete = isUsername(name);
  useEffect(() => () => { attempt.current++; }, []);

  // Ask once the person stops typing.
  useEffect(() => {
    if (!complete) return;
    const current = ++attempt.current;
    const timer = setTimeout(() => {
      askUsername(name, false).catch(() => 'failed' as const).then(is => { if (current === attempt.current) setAnswer({ name, is }); });
    }, 500);
    return () => clearTimeout(timer);
  }, [name, complete]);

  const save = async (event: FormEvent) => {
    event.preventDefault();
    if (!complete || saving) return;
    const current = ++attempt.current;
    setSaving(true);
    const is = await askUsername(name, true).catch(() => 'failed' as const);
    if (current !== attempt.current) return;
    if (is === 'saved' || is === 'have_one') {
      if (is === 'saved') toast.success(t('Your username is @{name}', { name }));
      await onDone(); // Shows the name the server kept.
    } else setAnswer({ name, is });
    if (current === attempt.current) setSaving(false);
  };

  const known = answer?.name === name ? answer.is : null;
  const free = known === 'free';
  const problem = known ? words[known]?.(name) : name.length >= 3 && !complete ? words.invalid!(name) : undefined;
  return (
    <form noValidate onSubmit={event => void save(event)}>
      <TextField label={t('Choose a username')} value={typed && `@${typed.replace(/^@+/, '')}`} placeholder="@" disabled={saving} maxLength={21}
        autoComplete="off" autoCapitalize="none" autoCorrect="off" spellCheck={false} onChange={event => setTyped(event.target.value)}
        hint={t('3 to 20 letters, numbers, dots or _')} trailing={free ? <Check aria-hidden className="mr-2 h-6 w-6 text-app-success" /> : undefined} />
      <p role="status" className={`min-h-6 pt-2 font-semibold ${problem ? 'text-app-link' : 'text-app-success'}`}>
        {problem ?? (free ? t('@{name} is free', { name }) : complete ? <span className="text-app-muted">{t('Checking…')}</span> : '')}
      </p>
      <Note title={t('Choose with care')} className="mt-3">{t("You can't change it later, so money never goes to someone who took your old name.")}</Note>
      <Actions><AppButton type="submit" disabled={!(free || known === 'failed') || saving}>{saving ? t('Saving…') : t('Save username')}</AppButton></Actions>
    </form>
  );
}

const Username = () => {
  const navigate = useNavigate();
  const { username, failed, refresh } = useUsername();
  return (
    <Screen nav={username !== null || failed} title={t('Your username')} sub={t("People can find you with it, so you don't have to give them your email.")} onBack={() => navigate('/profile')}>
      {failed ? <>
        <p role="alert">{t("We can't show your username right now.")}</p>
        <Actions><AppButton onClick={() => void refresh()}>{t('Try again')}</AppButton></Actions>
      </> : username === undefined ? <p role="status">{t('Loading your username…')}</p>
        : username === null ? <ChooseUsername onDone={refresh} />
        : <>
          <p className="text-2xl font-extrabold [overflow-wrap:anywhere]">@{username}</p>
          <Note title={t("It's yours for good")} className="mt-4">{t("Anyone on Alprax who types it sees your first name, the first letter of your last name and your country. They don't see your email.")}</Note>
          <Actions>
            <AppButton onClick={() => void copyText(`@${username}`, t('Username copied'))}>{t('Copy my username')}</AppButton>
          </Actions>
        </>}
    </Screen>
  );
};

export default Username;
