import { useNavigate } from 'react-router-dom';
import { Note, Screen, TextLink } from '@/components/app/ui';
import { SupportAddress } from '@/components/app/SupportAddress';
import { useAuth } from '@/contexts/AuthContext';
import { goBackOr } from '@/lib/go-back';
import { assistantsSite } from '@/lib/assistants';
import { t, type Text } from '@/lib/language';
import { TERMS } from '@/lib/terms';

/** Says what the app really does. Change it together with the app, and see "Privacy" in docs/STORES.md. */
const parts: [Text, Text][] = [
  ['What we keep', "Your name, email, country and language, and your phone number and username if you add them. The people you save, your payments and your messages to us. When you sign in, from which internet address and on which device. Your password is kept in a form that nobody can read."],
  ['What we use it for', "To run your account, send your payments, answer you and stop fraud. We show no ads, don't follow you around and don't sell your details."],
  ['What others can see', "Someone in Alprax who types in your exact email, phone number or username sees your short name, like Lena H., and your country. Their app also gets your account number, so that they can send you money. People you send money to see your short name."],
  ['Payments are public', "Payments run on Stellar, a public payment network. Everyone can see the amount, the time and the account numbers there, but not your name. Whoever knows your account number can also see your balance and your payments. Nobody can delete that, not even we."],
  ['Test bills', "The bills in this test are made up. We keep the example numbers you type in, the bills you save and what you paid for them. Please never use a real customer number."],
  ['Who helps us', "Supabase keeps our data in Frankfurt, Germany. Cloudflare delivers the website. To show your balance, the app asks a server of the Stellar Development Foundation, a US organisation, which sees your internet address. During this test nobody has to show an ID. If you did an ID check earlier, our partner Didit has your photos, and we only got the result."],
  ...(assistantsSite ? [['AI assistants', "Only if you connect one yourself. It can then read your name, country, balance, payments, bills and people, and what it reads goes to the company behind it. We note when it last did."] satisfies [Text, Text]] : []),
  ['Notifications', "If you turn them on for a phone or computer, we keep its address for them until you turn them off or sign out. Google, Apple, Mozilla or Microsoft deliver them. They never have a name or an amount in them."],
  ['How long we keep it', "Until your account is closed. We may have to keep records of past payments for longer."],
];

/** Open to everyone, also signed out: the app stores link to it. */
const Privacy = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  return (
    <Screen nav={!!user} title={t('Your privacy')} sub={t('What Alprax keeps about you, and why.')} onBack={() => goBackOr(navigate, user ? '/profile' : '/welcome')}>
      <Note>{t('Alprax is still being tested, with test money only. This page says what the app does today. The full legal text comes before real money does.')}</Note>
      {parts.map(([title, text]) => <section key={title} className="mt-5"><h2>{t(title)}</h2><p className="mt-1">{t(text)}</p></section>)}
      <section className="mt-5">
        <h2>{t('What you can do')}</h2>
        <p className="mt-1">{t('You can change your details, download your data or close your account whenever you want. You find it in your profile, under {name}.', { name: t('Your data and account') })}</p>
        <TextLink onClick={() => navigate('/delete-account')}>{t('How to close your account')}</TextLink>
        {TERMS && <TextLink className="block" onClick={() => navigate('/terms')}>{t('Our terms')}</TextLink>}
        <SupportAddress />
      </section>
    </Screen>
  );
};

export default Privacy;
