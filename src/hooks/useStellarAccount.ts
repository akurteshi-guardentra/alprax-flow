import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useAuth } from '@/contexts/AuthContext';
import type { Horizon } from '@stellar/stellar-sdk';
import { toast } from 'sonner';
import { encryptStellarSecret } from '@/lib/security/encryption';
import { isAccountAddress } from '@/lib/stellar/address';
import { readAccount } from '@/lib/stellar/read-account';

export interface Balance {
  asset_type: string;
  balance: string;
  buying_liabilities?: string;
  selling_liabilities?: string;
  asset_code?: string;
  asset_issuer?: string;
}

export interface StellarAccountData {
  id: string;
  account_id: string;
  sequence: string;
  subentry_count: number;
  balances: Balance[];
  signers: Horizon.HorizonApi.AccountResponse['signers'];
  data: Record<string, string>;
  flags: {
    auth_required: boolean;
    auth_revocable: boolean;
    auth_immutable: boolean;
    auth_clawback_enabled: boolean;
  };
  thresholds: {
    low_threshold: number;
    med_threshold: number;
    high_threshold: number;
  };
}

type OwnerScope = { ownerId: string | null };
const accountKey = (ownerId: string | null) => ['stellar', 'accounts', ownerId] as const;
const balanceKey = (ownerId: string | null, publicKey?: string) => ['stellar', 'account', ownerId, publicKey, 'balance'] as const;

export function useStellarAccount() {
  const { user, loading: authLoading } = useAuth();
  const ownerId = authLoading ? null : user?.id ?? null;
  const scope = useMemo<OwnerScope>(() => ({ ownerId }), [ownerId]);
  const currentScope = useRef<OwnerScope | null>(null);
  useLayoutEffect(() => {
    currentScope.current = scope;
    return () => { if (currentScope.current === scope) currentScope.current = null; };
  }, [scope]);
  const isCurrent = () => !!scope.ownerId && currentScope.current === scope;
  const verifyOwner = async () => {
    if (!isCurrent()) throw new Error('Account changed');
    const { data, error } = await supabase.auth.getUser();
    if (error || !data.user || data.user.id !== scope.ownerId || !isCurrent()) throw new Error('Account verification failed');
    return data.user.id;
  };
  const queryClient = useQueryClient();
  const [fundingScope, setFundingScope] = useState<OwnerScope | null>(null);
  const [setupScope, setSetupScope] = useState<OwnerScope | null>(null);
  const fundingFlight = useRef<{ scope: OwnerScope } | null>(null);
  const setupFlight = useRef<{ scope: OwnerScope } | null>(null);

  const { data: ownedAccounts, isLoading: accountsLoading, isFetching: accountsFetching, isError: accountsError } = useQuery({
    queryKey: accountKey(ownerId),
    enabled: ownerId !== null,
    queryFn: async () => {
      const verifiedOwner = await verifyOwner();
      if (!isCurrent()) return;
      const { data, error } = await supabase.from('stellar_accounts').select('*')
        .eq('user_id', verifiedOwner).order('is_primary', { ascending: false }).order('created_at', { ascending: false });
      if (!isCurrent() || error || (data ?? []).some(row => row.user_id !== verifiedOwner)) throw new Error('Account lookup unavailable');
      return { ownerId: verifiedOwner, accounts: data ?? [] };
    },
    // An account that wasn't there before may have been set up since.
    refetchOnMount: ({ state }) => state.data?.accounts.length ? true : 'always',
  });
  // Result tags also reject inherited keepPreviousData during an owner switch.
  const stellarAccounts = ownerId && !accountsError && ownedAccounts?.ownerId === ownerId ? ownedAccounts.accounts : undefined;
  const primaryAccount = stellarAccounts?.[0];
  const publicKey = primaryAccount?.public_key;
  const validPublicKey = isAccountAddress(publicKey);
  const accountScope = useMemo(() => ({ owner: scope, publicKey }), [scope, publicKey]);
  const currentAccountScope = useRef<typeof accountScope | null>(null);
  useLayoutEffect(() => {
    currentAccountScope.current = accountScope;
    return () => { if (currentAccountScope.current === accountScope) currentAccountScope.current = null; };
  }, [accountScope]);
  const isCurrentAccount = () => isCurrent() && validPublicKey && currentAccountScope.current === accountScope;

  const { data: ownedBalance, isLoading: balanceLoading, isFetching: balanceFetching, isError: balanceError } = useQuery({
    queryKey: balanceKey(ownerId, publicKey),
    enabled: ownerId !== null && validPublicKey,
    queryFn: async () => {
      const verifiedOwner = await verifyOwner();
      if (!isCurrentAccount() || !publicKey) throw new Error('Account changed');
      let account: Awaited<ReturnType<typeof readAccount>>;
      try { account = await readAccount(publicKey); }
      catch { throw new Error('Balance unavailable'); }
      if (!isCurrentAccount() || account.id !== publicKey || account.account_id !== publicKey
        || !Array.isArray(account.balances)
        || account.balances.some(balance => typeof balance.balance !== 'string' || (!/^\d+(?:\.\d{1,7})?$/.test(balance.balance) || !Number.isFinite(Number(balance.balance))))) {
        throw new Error('Balance unavailable');
      }
      const data: StellarAccountData = {
        id: account.id, account_id: account.account_id, sequence: account.sequence,
        subentry_count: account.subentry_count, balances: account.balances, signers: account.signers,
        data: {}, flags: { ...account.flags }, thresholds: { ...account.thresholds },
      };
      return { ownerId: verifiedOwner, publicKey, data };
    },
  });
  const accountData = ownerId && validPublicKey && !balanceError && ownedBalance?.ownerId === ownerId
    && ownedBalance.publicKey === publicKey ? ownedBalance.data : null;
  const balance = accountData?.balances ?? [];

  const refreshBalance = async () => {
    if (!isCurrentAccount()) return;
    try {
      await verifyOwner();
      if (!isCurrentAccount()) return;
      await queryClient.invalidateQueries({ queryKey: balanceKey(ownerId, publicKey), exact: true });
    } catch { /* Do not refresh a retained account after authentication changes. */ }
  };

  const setupAccount = async () => {
    if (!isCurrent() || setupFlight.current?.scope === scope) return;
    const flight = { scope };
    setupFlight.current = flight;
    setSetupScope(scope);
    let created = false;
    try {
      const { Keypair } = await import('@stellar/stellar-sdk');
      const verifiedOwner = await verifyOwner();
      if (!isCurrent()) return;
      const keypair = Keypair.random();
      const newPublicKey = keypair.publicKey();
      if (!isAccountAddress(newPublicKey)) throw new Error('Invalid generated account');
      const encryptedSecret = await encryptStellarSecret(keypair.secret());
      await verifyOwner();
      const { data, error } = await supabase.from('stellar_accounts').insert({
        user_id: verifiedOwner, public_key: newPublicKey, encrypted_secret: encryptedSecret,
      }).select().single();
      if (!isCurrent()) return;
      if (error || !data || data.user_id !== verifiedOwner || data.public_key !== newPublicKey) throw new Error('Account creation unavailable');
      created = true;
      await queryClient.invalidateQueries({ queryKey: accountKey(verifiedOwner), exact: true });
      if (!isCurrent()) return;
      await verifyOwner();
      if (!isCurrent()) return;
      const response = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(newPublicKey)}`);
      if (!isCurrent()) return;
      toast.success(response.ok ? 'Testnet account created and funded successfully.' : 'Testnet account created. Funding is unavailable.');
      await queryClient.invalidateQueries({ queryKey: balanceKey(verifiedOwner, newPublicKey), exact: true });
    } catch {
      if (isCurrent()) toast.error(created ? 'Account created, but testnet funding is unavailable.' : 'Failed to create account');
    } finally {
      if (setupFlight.current === flight) setupFlight.current = null;
      if (isCurrent()) setSetupScope(null);
    }
  };

  const fundAccount = async () => {
    if (!isCurrentAccount() || !publicKey || fundingFlight.current?.scope === scope) return;
    const flight = { scope };
    fundingFlight.current = flight;
    setFundingScope(scope);
    try {
      await verifyOwner();
      if (!isCurrentAccount()) return;
      const response = await fetch(`https://friendbot.stellar.org?addr=${encodeURIComponent(publicKey)}`);
      if (!isCurrentAccount()) return;
      if (response.ok) {
        toast.success('Test funds added successfully.');
        await refreshBalance();
      } else toast.error('Failed to add test funds');
    } catch {
      if (isCurrentAccount()) toast.error('Failed to add test funds');
    } finally {
      if (fundingFlight.current === flight) fundingFlight.current = null;
      if (isCurrent()) setFundingScope(null);
    }
  };

  // This hook has no payment execution implementation. Never fabricate success.
  const sendPayment = async (_params: unknown): Promise<never> => {
    throw new Error('Sending payments is unavailable through this account hook');
  };
  const account = primaryAccount ? {
    publicKey: primaryAccount.public_key, id: primaryAccount.id, encryptedSecret: primaryAccount.encrypted_secret,
  } : null;
  return {
    balance, publicKey, accountData, stellarAccounts, primaryAccount, account,
    isLoading: authLoading || (ownerId !== null && (accountsLoading || (!stellarAccounts && accountsFetching)
      || (validPublicKey && (balanceLoading || (!accountData && balanceFetching))))),
    accountsUnavailable: ownerId !== null && accountsError,
    balanceUnavailable: !!primaryAccount && (!validPublicKey || balanceError),
    isSending: false,
    isFunding: ownerId !== null && fundingScope === scope,
    isSettingUp: ownerId !== null && setupScope === scope,
    setupAccount, fundAccount, sendPayment, refreshBalance,
  };
}
