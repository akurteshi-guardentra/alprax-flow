import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Actions, AppButton, CostList, Line, Note, Screen, StepNumber } from '@/components/app/ui';
import { startIdentityCheck, testIdCheckOpen, useIdentityCheck, type IdentityCheckPart } from '@/hooks/useIdentityCheck';

const steps = [
  ['Photo of your ID', 'Passport, ID card or residence permit'],
  ['Photo of your face', 'To check that the ID is yours'],
  ['Your phone number', 'We send you a code'],
  ['Your home address', 'A bill or bank statement with your name on it'],
  ['We check them', "Also against the official lists that every money service must use"],
];
const advice: Record<IdentityCheckPart, [string, string]> = {
  id: ['Your ID', 'Put it on a dark table, near a window, and keep your fingers off the edges.'],
  face: ['Your face', 'Find good light, and take off a hat or sunglasses.'],
  phone: ['Your phone number', 'Use your own number, and type in the newest code.'],
  address: ['Your home address', 'Use a recent bill or bank statement that shows your full name and address.'],
};
const testNote = <Note title="This is a test" className="mt-3">Don't use your real ID, bills or phone number. The test page has sample documents, and nothing is really checked. It may still ask for a photo of your face, and our ID-check partner Didit keeps it.</Note>;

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
      <Screen title="We're checking your details" sub="You can close Alprax." onBack={back}>
        <p role="status" className="mb-3">You don't need to do anything now.</p>
        <CostList lines={[{ label: 'Your details', value: waiting ? 'Waiting for the result' : 'Received' }]} />
        {testNote}
        <Actions>{home()}</Actions>
      </Screen>
    );
  }
  if (open && state === 'declined') {
    return (
      <Screen title="We couldn't confirm your details" onBack={back}>
        <p role="status" className="mb-4">{problems.length ? `${problems.length > 1 ? 'These parts' : 'This part'} didn't work. You can try again.` : 'You can try again. If it still doesn\'t work, contact us.'}</p>
        {problems.map(part => <Note key={part} title={advice[part][0]} className="mt-3">{advice[part][1]}</Note>)}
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
