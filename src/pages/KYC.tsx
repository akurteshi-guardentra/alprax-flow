import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Actions, AppButton, CostList, Line, Note, Screen, StepNumber } from '@/components/app/ui';
import { startIdentityCheck, testIdCheckOpen, useIdentityCheck, type IdentityCheckPart } from '@/hooks/useIdentityCheck';
import { t, type Text } from '@/lib/language';
import { openOver } from '@/lib/native/links';
import { isNativeApp } from '@/lib/native/platform';

const steps: [Text, Text][] = [
  ['Photo of your ID', 'Passport, ID card or residence permit'],
  ['Photo of your face', 'To check that the ID is yours'],
  ['Your phone number', 'We send you a code'],
  ['Your home address', 'A bill or bank statement with your name on it'],
  ['We check them', "Also against the official lists that every money service must use"],
];
const advice: Record<IdentityCheckPart, [Text, Text]> = {
  id: ['Your ID', 'Put it on a dark table, near a window, and keep your fingers off the edges.'],
  face: ['Your face', 'Find good light, and take off a hat or sunglasses.'],
  phone: ['Your phone number', 'Use your own number, and type in the newest code.'],
  address: ['Your home address', 'Use a recent bill or bank statement that shows your full name and address.'],
};
const testNote = () => <Note title={t('This is a test')} className="mt-3">{t("Don't use your real ID, bills or phone number. The test page has sample documents, and nothing is really checked. It may still ask for a photo of your face, and our ID-check partner Didit keeps it.")}</Note>;

/** Photos are taken on the ID-check provider's page. Alprax itself never receives them. */
const KYC = () => {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // The provider adds this when it sends someone back. Its status there proves nothing, so it isn't read.
  const isBack = params.has('verificationSessionId');
  const [open, setOpen] = useState(testIdCheckOpen);
  const { state, problems, waiting, failed } = useIdentityCheck(open, isBack);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState(false);
  const back = () => navigate('/profile/safety');
  const home = (tone: 'primary' | 'secondary' = 'primary') => <AppButton tone={tone} onClick={() => navigate('/dashboard')}>{t('Go to Home')}</AppButton>;

  const start = async () => {
    setStarting(true);
    setProblem(false);
    try {
      const page = await startIdentityCheck();
      if (page && isNativeApp()) {
        // Over the app, where the camera works. Coming back looks the same as on the web.
        await openOver(page, () => window.location.assign('/kyc?verificationSessionId=app'));
        return;
      }
      if (page) { window.location.assign(page); return; }
      setOpen(false);
    } catch {
      setProblem(true);
    }
    setStarting(false);
  };
  const startButton = (label: string, tone: 'primary' | 'secondary' = 'primary') =>
    <AppButton tone={tone} disabled={starting} onClick={start}>{starting ? t('Opening…') : label}</AppButton>;
  const sorry = problem && <Note role="alert" title={t("That didn't work")} className="mt-3">{t("The ID check couldn't be opened. Please try again later.")}</Note>;

  if (open && state === undefined) {
    return (
      <Screen title={t('ID check')} onBack={back}>
        <p role="status">{failed ? t("We can't show your ID check right now. Please try again later.") : t('Loading…')}</p>
        <Actions>{home()}</Actions>
      </Screen>
    );
  }
  if (open && state === 'approved') {
    return (
      <Screen title={t('Test check passed')} onBack={back}>
        <p role="status">{t("The test worked. Your real ID hasn't been checked.")}</p>
        {sorry}
        <Actions>{home()}{startButton(t('Test again'), 'secondary')}</Actions>
      </Screen>
    );
  }
  if (open && (state === 'checking' || waiting)) {
    return (
      <Screen title={t("We're checking your details")} sub={t('You can close Alprax.')} onBack={back}>
        <p role="status" className="mb-3">{t("You don't need to do anything now.")}</p>
        <CostList lines={[{ label: t('Your details'), value: waiting ? t('Waiting for the result') : t('Received') }]} />
        {testNote()}
        <Actions>{home()}</Actions>
      </Screen>
    );
  }
  if (open && state === 'declined') {
    return (
      <Screen title={t("We couldn't confirm your details")} onBack={back}>
        <p role="status" className="mb-4">{problems.length ? problems.length > 1 ? t("These parts didn't work. You can try again.") : t("This part didn't work. You can try again.") : t("You can try again. If it still doesn't work, contact us.")}</p>
        {problems.map(part => <Note key={part} title={t(advice[part][0])} className="mt-3">{t(advice[part][1])}</Note>)}
        {testNote()}
        {sorry}
        <Actions>{startButton(t('Try again'))}{home('secondary')}</Actions>
      </Screen>
    );
  }
  return (
    <Screen title={t('Have your ID ready')} sub={t('We need to know who is sending money.')} onBack={back}>
      <ol>
        {steps.map(([title, detail], index) => <li key={title} className="flex items-center gap-3.5 py-2"><Line lead={<StepNumber>{index + 1}</StepNumber>} title={t(title)} detail={t(detail)} /></li>)}
      </ol>
      {open ? testNote() : <Note role="status" title={t("ID checks aren't open yet")} className="mt-3">{t("Nothing is collected here. We'll ask you before your first real transfer.")}</Note>}
      {sorry}
      <Actions>
        {open && startButton(state === 'started' ? t('Continue') : t('Start'))}
        {home(open ? 'secondary' : 'primary')}
      </Actions>
    </Screen>
  );
};

export default KYC;
