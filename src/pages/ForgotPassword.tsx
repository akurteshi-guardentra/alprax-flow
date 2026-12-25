import { useNavigate } from 'react-router-dom';
import { ForgotPasswordForm } from '@/components/auth/ForgotPasswordForm';
import { getNextParam, withNext } from '@/lib/next-redirect';

const ForgotPassword = () => {
  const navigate = useNavigate();
  return <ForgotPasswordForm onBackToLogin={() => {
    const next = getNextParam();
    navigate(next ? withNext('/login', next) : '/login');
  }} />;
};

export default ForgotPassword;
