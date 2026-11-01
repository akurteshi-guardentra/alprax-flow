import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Shield } from 'lucide-react';

/** Keep this shortcut unavailable until password changes have a verified,
 * owner-bound authorization flow. A current-password field alone proves nothing. */
export function ProfileSecurity() {
  return (
    <div className="space-y-6">
      <Card className="glass-card p-6">
        <div className="flex items-center gap-3 mb-6">
          <Shield className="h-6 w-6 text-blue-400" />
          <h3 className="text-xl font-semibold text-white">Security Settings</h3>
        </div>
        <p role="status" className="text-white/70 mb-4">
          Password changes from this screen are currently unavailable.
          Use a verified password-reset link to change your password.
        </p>
        <Button disabled className="w-full">Password changes unavailable</Button>
      </Card>
      <Card className="glass-card p-6">
        <h4 className="text-lg font-semibold text-white mb-4">KYC Verification</h4>
        <p className="text-white/70 mb-4">Identity verification is currently unavailable.</p>
        <Button disabled variant="outline">Verification unavailable</Button>
      </Card>
    </div>
  );
}
