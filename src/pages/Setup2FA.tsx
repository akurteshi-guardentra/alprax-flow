import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { useNavigate } from 'react-router-dom';

const Setup2FA = () => {
  const navigate = useNavigate();
  return (
    <main className="min-h-screen bg-gradient-to-br from-blue-900 via-blue-800 to-red-900 flex items-center justify-center p-4">
      <div className="absolute top-4 left-4">
        <Button type="button" variant="ghost" onClick={() => navigate(-1)} className="text-white hover:bg-white/10">
          Back
        </Button>
      </div>
      <Card className="max-w-md w-full p-8 bg-white/10 backdrop-blur-lg text-white space-y-4">
        <h1 className="text-2xl font-semibold">Two-factor setup unavailable</h1>
        <p role="status">New two-factor enrollment is temporarily unavailable. No enrollment can be started from this screen.</p>
        <Button type="button" disabled>Setup unavailable</Button>
      </Card>
    </main>
  );
};

export default Setup2FA;
