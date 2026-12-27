import { useNavigate } from 'react-router-dom';
import { Line, Note, Screen } from '@/components/app/ui';
import { t, type Text } from '@/lib/language';

const kinds: [Text, Text][] = [
  ['Money arrives', 'When someone sends you money'],
  ['Money delivered', 'When the other person has it'],
  ['New sign-in', 'When someone signs in to your account'],
  ['News and tips', 'Now and then'],
];

/** The switches stay off and locked until Alprax can really send these messages. */
const Notifications = () => {
  const navigate = useNavigate();
  return (
    <Screen nav title={t('Notifications')} onBack={() => navigate('/profile')}>
      <Note role="status" title={t('Not open yet')} className="mb-2">{t("Alprax doesn't send notifications yet. You'll be able to choose them here.")}</Note>
      <ul>
        {kinds.map(([title, detail]) => (
          <li key={title} className="flex items-center gap-3.5 py-2.5">
            <Line lead={null} title={t(title)} detail={t(detail)} end={<button type="button" role="switch" aria-checked="false" aria-label={t(title)} disabled className="ax-switch" />} />
          </li>
        ))}
      </ul>
    </Screen>
  );
};

export default Notifications;
