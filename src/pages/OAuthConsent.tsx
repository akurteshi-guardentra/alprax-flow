import { appLocalPath, hostedAppPath } from '@/lib/app-base';
import { useEffect, useRef, useState } from "react";
import type { OAuthAuthorizationDetails } from '@supabase/supabase-js';
import { useSearchParams } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { needsSecondStep } from "@/lib/auth/second-step";
import { UnifiedLayout } from "@/components/layout/UnifiedLayout";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";

export default function OAuthConsent() {
  const [params] = useSearchParams();
  const authorizationId = params.get("authorization_id") ?? "";
  const [details, setDetails] = useState<OAuthAuthorizationDetails | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const requestVersion = useRef(0);

  useEffect(() => {
    const version = ++requestVersion.current;
    const active = () => requestVersion.current === version;
    setDetails(null);
    setError(null);
    setBusy(false);
    (async () => {
      try {
        if (!authorizationId) {
          setError("Missing authorization_id");
          return;
        }
        const { data: sess, error: sessionError } = await supabase.auth.getSession();
        if (!active()) return;
        if (sessionError) throw sessionError;
        if (!sess.session || needsSecondStep(sess.session)) {
          const next = appLocalPath(window.location.pathname + window.location.search);
          window.location.href = hostedAppPath("/login?next=" + encodeURIComponent(next));
          return;
        }
        const { data, error } = await supabase.auth.oauth.getAuthorizationDetails(authorizationId);
        if (!active()) return;
        if (error) throw error;
        if (!data) throw new Error("No authorization details returned");
        if ('redirect_url' in data) {
          window.location.href = data.redirect_url;
          return;
        }
        setDetails(data);
      } catch (error: unknown) {
        if (active()) setError(error instanceof Error ? error.message : "Failed to load authorization request");
      }
    })();
    return () => { requestVersion.current = version + 1; };
  }, [authorizationId]);

  async function decide(approve: boolean) {
    if (busy || !details || details.authorization_id !== authorizationId) return;
    const version = requestVersion.current;
    setBusy(true);
    try {
      const options = { skipBrowserRedirect: true };
      const { data, error } = approve
        ? await supabase.auth.oauth.approveAuthorization(authorizationId, options)
        : await supabase.auth.oauth.denyAuthorization(authorizationId, options);
      if (version !== requestVersion.current) return;
      if (error) throw error;
      if (!data?.redirect_url) throw new Error("No redirect returned by the authorization server.");
      window.location.href = data.redirect_url;
    } catch (error: unknown) {
      if (version === requestVersion.current) setError(error instanceof Error ? error.message : "Failed to submit decision");
    } finally {
      if (version === requestVersion.current) setBusy(false);
    }
  }

  if (error) {
    return (
      <main><UnifiedLayout title="Authorization error" subtitle={error}>
        <div className="max-w-md mx-auto glass-card modern-shadow p-8 text-center">
          <p className="mb-4">Could not load this authorization request.</p>
          <p className="text-sm text-white/70">{error}</p>
        </div>
      </UnifiedLayout></main>
    );
  }

  if (!details) {
    return (
      <main><UnifiedLayout title="Connecting…" subtitle="Preparing authorization">
        <div className="flex items-center justify-center py-12">
          <Loader2 className="h-6 w-6 animate-spin" />
        </div>
      </UnifiedLayout></main>
    );
  }

  const clientName = details.client?.name ?? "an app";

  return (
    <main><UnifiedLayout
      title={`Connect ${clientName}`}
      subtitle="Grant access to your Alprax Flow account"
    >
      <div className="max-w-md mx-auto glass-card modern-shadow p-8 space-y-6">
        <div className="space-y-2">
          <h2 className="text-lg font-semibold">
            Allow {clientName} to act as you?
          </h2>
          <p className="text-sm text-white/70">
            It will be able to use Alprax Flow tools (view your profile, saved
            contacts, and recent transactions) on your behalf. You can revoke
            access at any time.
          </p>
        </div>
        <div className="flex gap-3">
          <Button
            className="flex-1"
            onClick={() => decide(true)}
            disabled={busy}
          >
            Approve
          </Button>
          <Button
            variant="secondary"
            className="flex-1"
            onClick={() => decide(false)}
            disabled={busy}
          >
            Deny
          </Button>
        </div>
      </div>
    </UnifiedLayout></main>
  );
}
