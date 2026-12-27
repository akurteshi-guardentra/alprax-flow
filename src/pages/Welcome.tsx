import { useNavigate } from 'react-router-dom';
import { LOOKS } from '@/components/app/scenery/looks';
import { LanguagePills } from '@/components/app/LanguagePills';
import { AppButton, Line, Screen, StepNumber } from '@/components/app/ui';
import { getNextParam, withNext } from '@/lib/next-redirect';
import { t, type Text } from '@/lib/language';

const steps: [Text, Text][] = [
  ['Choose a person', 'Someone you know, by email or @username'],
  ['Type the amount', 'You see the full cost before you send'],
  ['Slide to send', 'The swallow takes it to them'],
];

const Welcome = () => {
  const navigate = useNavigate();
  const go = (path: string) => {
    const next = getNextParam();
    navigate(next ? withNext(path, next) : path);
  };
  return (
    <Screen view="home" title={t('Money for your people, wherever they live')} scene={{ people: [{ key: 'a', look: LOOKS[2] }, { key: 'b', look: LOOKS[3] }, { key: 'c', look: LOOKS[4] }] }}>
      <div className="grid gap-3">
        <AppButton onClick={() => go('/signup')}>{t('Create account')}</AppButton>
        <AppButton tone="secondary" onClick={() => go('/login')}>{t('Sign in')}</AppButton>
      </div>
      <LanguagePills />
      <h2 className="mb-1 mt-6">{t('How it works')}</h2>
      <ol>
        {steps.map(([title, detail], index) => <li key={title} className="flex items-center gap-3.5 py-2"><Line lead={<StepNumber>{index + 1}</StepNumber>} title={t(title)} detail={t(detail)} /></li>)}
      </ol>
      <p className="mt-3 text-[15px] text-app-muted">{t("This is a preview with test money. Real transfers aren't open yet.")}</p>
    </Screen>
  );
};

export default Welcome;
