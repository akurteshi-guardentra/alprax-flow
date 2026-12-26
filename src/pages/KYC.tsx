import { useNavigate } from 'react-router-dom';
import { Actions, AppButton, CostList, Line, Note, Screen, StepNumber } from '@/components/app/ui';
import { useKYC } from '@/hooks/useKYC';

const steps = [
  ['Photo of your ID', 'Passport, ID card or residence permit'],
  ['Photo of your face', 'To check that the ID is yours'],
  ['We check them', "We'll tell you when it's done"],
];

/** Collects nothing: ID checks need a partner first, so no photo or document can be given here. */
const KYC = () => {
  const navigate = useNavigate();
  const { status, documents } = useKYC();
  const back = () => navigate('/profile/safety');
  const home = <AppButton onClick={() => navigate('/dashboard')}>Go to Home</AppButton>;

  if (status === 'verified') {
    return (
      <Screen title="We know it's you" onBack={back}>
        <p role="status">Your ID check is done.</p>
        <Actions>{home}</Actions>
      </Screen>
    );
  }
  if (status === 'pending') {
    return (
      <Screen title="We're checking your ID" sub="You can close Alprax." onBack={back}>
        <p role="status" className="mb-3">You don't need to do anything now.</p>
        <CostList lines={[{ label: 'Your ID', value: 'Received' }]} />
        <Actions>{home}</Actions>
      </Screen>
    );
  }
  if (status === 'rejected') {
    return (
      <Screen title="We need a clearer photo" onBack={back}>
        <p role="status" className="mb-4">{documents[0]?.rejection_reason ?? "We couldn't read your ID well enough."}</p>
        <Note title="For the next photo">Put the card on a dark table, near a window, and keep your fingers off the edges.</Note>
        <p className="mt-4 text-app-muted">ID checks aren't open yet, so you can't send a new photo now.</p>
        <Actions>{home}</Actions>
      </Screen>
    );
  }
  return (
    <Screen title="Have your ID ready" sub="We need to know who is sending money." onBack={back}>
      <ol>
        {steps.map(([title, detail], index) => <li key={title} className="flex items-center gap-3.5 py-2"><Line lead={<StepNumber>{index + 1}</StepNumber>} title={title} detail={detail} /></li>)}
      </ol>
      <Note role="status" title="ID checks aren't open yet" className="mt-3">Nothing is collected here. We'll ask you before your first real transfer.</Note>
      <Actions>{home}</Actions>
    </Screen>
  );
};

export default KYC;
