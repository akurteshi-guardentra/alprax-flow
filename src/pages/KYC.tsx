import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Actions, AppButton, CostList, Line, Note, Screen, StepNumber } from '@/components/app/ui';
import { startIdentityCheck, testIdCheckOpen, useIdentityCheck } from '@/hooks/useIdentityCheck';

const steps = [
  ['Photo of your ID', 'Passport, ID card or residence permit'],
  ['Photo of your face', 'To check that the ID is yours'],
  ['We check them', "We'll tell you when it's done"],
];
const testNote = <Note title="This is a test" className="mt-3">Don't use your real ID. The test page has sample documents, and nothing is really checked. It may still ask for a photo of your face, and our ID-check partner Didit keeps it.</Note>;

/** Photos are taken on the ID-check provider's page. Alprax itself never receives them. */
const KYC = () => {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  // The provider adds this when it sends someone back. Its status there proves nothing, so it isn't read.
  const isBack = params.has('verificationSessionId');
  const [open, setOpen] = useState(testIdCheckOpen);
  const { state, waiting, failed } = useIdentityCheck(open, isBack);
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState(false);
  const back = () => navigate('/profile/safety');
  const home = (tone: 'primary' | 'secondary' = 'primary') => <AppButton tone={tone} onClick={() => navigate('/dashboard')}>Go to Home</AppButton>;

  const start = async () => {
    setStarting(true);
    setProblem(false);
    try {
      const page = await startIdentityCheck();
      if (page) { window.location.assign(page); return; }
      setOpen(false);
    } catch {
      setProblem(true);
    }
    setStarting(false);
  };
  const startButton = (label: string, tone: 'primary' | 'secondary' = 'primary') =>
    <AppButton tone={tone} disabled={starting} onClick={start}>{starting ? 'Opening…' : label}</AppButton>;
  const sorry = problem && <Note role="alert" title="That didn't work" className="mt-3">The ID check couldn't be opened. Please try again later.</Note>;

  if (open && state === undefined) {
    return (
      <Screen title="ID check" onBack={back}>
        <p role="status">{failed ? "We can't show your ID check right now. Please try again later." : 'Loading…'}</p>
        <Actions>{home()}</Actions>
      </Screen>
    );
  }
  if (open && state === 'approved') {
    return (
      <Screen title="Test check passed" onBack={back}>
        <p role="status">The test worked. Your real ID hasn't been checked.</p>
        {sorry}
        <Actions>{home()}{startButton('Test again', 'secondary')}</Actions>
      </Screen>
    );
  }
  if (open && (state === 'checking' || waiting)) {
    return (
      <Screen title="We're checking your ID" sub="You can close Alprax." onBack={back}>
        <p role="status" className="mb-3">You don't need to do anything now.</p>
        <CostList lines={[{ label: 'Your ID', value: waiting ? 'Waiting for the result' : 'Received' }]} />
        {testNote}
        <Actions>{home()}</Actions>
      </Screen>
    );
  }
  if (open && state === 'declined') {
    return (
      <Screen title="We couldn't confirm your ID" onBack={back}>
        <p role="status" className="mb-4">You can try again with a new photo or a different ID.</p>
        <Note title="For the next photo">Put the card on a dark table, near a window, and keep your fingers off the edges.</Note>
        {testNote}
        {sorry}
        <Actions>{startButton('Try again')}{home('secondary')}</Actions>
      </Screen>
    );
  }
  return (
    <Screen title="Have your ID ready" sub="We need to know who is sending money." onBack={back}>
      <ol>
        {steps.map(([title, detail], index) => <li key={title} className="flex items-center gap-3.5 py-2"><Line lead={<StepNumber>{index + 1}</StepNumber>} title={title} detail={detail} /></li>)}
      </ol>
      {open ? testNote : <Note role="status" title="ID checks aren't open yet" className="mt-3">Nothing is collected here. We'll ask you before your first real transfer.</Note>}
      {sorry}
      <Actions>
        {open && startButton(state === 'started' ? 'Continue' : 'Start')}
        {home(open ? 'secondary' : 'primary')}
      </Actions>
    </Screen>
  );
};

export default KYC;
