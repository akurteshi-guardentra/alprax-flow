import { useState } from 'react';
import { Bot, Clock, Trash2, Zap } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { ModernCard, ModernCardContent } from '@/components/ui/modern-card';
import { BackButton } from '@/components/ui/back-button';
import { useAutoPayRules } from '@/hooks/useAutoPayRules';

export default function AutoPay() {
  const { rules, refetchRules, deactivateRule, isLoading, error, isSaving } = useAutoPayRules();
  const [activeTab, setActiveTab] = useState<'commands' | 'rules'>('commands');
  return <div className="min-h-screen modern-gradient">
    <div className="container mx-auto px-4 py-6 max-w-4xl">
      <div className="flex items-center gap-4 mb-6">
        <BackButton to="/dashboard" variant="ghost" className="text-white/70 hover:text-white hover:bg-white/10" />
        <div className="flex items-center gap-3 flex-1">
          <Bot className="w-5 h-5 text-white" />
          <div><h1 className="text-xl font-bold text-white">AutoPay</h1><p className="text-white/60 text-sm">Existing payment rules</p></div>
        </div>
        <div className="flex gap-1 bg-white/5 rounded-lg p-1">
          <button onClick={() => setActiveTab('commands')} className="px-3 py-1.5 rounded-md text-sm font-medium text-white">Commands</button>
          <button onClick={() => setActiveTab('rules')} className="px-3 py-1.5 rounded-md text-sm font-medium text-white">Rules ({rules.length})</button>
        </div>
      </div>
      {activeTab === 'commands' ? <ModernCard variant="glass" className="bg-white/5 border border-white/10">
        <ModernCardContent className="p-6 space-y-3">
          <h2 className="text-white font-semibold">AutoPay commands unavailable</h2>
          <p role="status" className="text-white/70">Sending payments and creating rules through command chat are currently unavailable. You can view existing rules or disable them.</p>
          <Button onClick={() => setActiveTab('rules')}>View rules</Button>
        </ModernCardContent>
      </ModernCard> : <div className="space-y-4">
        {isLoading ? <p role="status">Loading rules...</p> : error ? <div>
          <p role="alert">Rules unavailable</p><Button onClick={() => { void refetchRules(); }}>Try again</Button>
        </div> : rules.length === 0 ? <div className="flex flex-col items-center justify-center py-20 text-center">
          <Zap className="w-12 h-12 text-white/20 mb-4" /><h3 className="text-white font-semibold mb-2">No active rules</h3>
        </div> : rules.map(rule => <ModernCard key={rule.id} variant="glass" className="bg-white/5 border border-white/10">
          <ModernCardContent className="p-4"><div className="flex items-start justify-between">
            <div className="space-y-1 flex-1">
              <div className="flex items-center gap-2"><h3 className="text-white font-semibold text-sm">{rule.name ?? 'Rule name unavailable'}</h3><span className="text-white/60 text-xs">{rule.type ?? 'Type unavailable'}</span></div>
              <p className="text-white/60 text-xs">{rule.amount ?? 'Amount unavailable'} {rule.currency ?? '(currency unavailable)'} → {rule.recipientEmail ?? 'Recipient unavailable'}</p>
              {rule.frequency && <div className="flex items-center gap-1 text-white/40 text-xs">
                <Clock className="w-3 h-3" /><span>{rule.frequency}</span>{rule.nextTriggerAt && <span>· Next: {new Date(rule.nextTriggerAt).toLocaleDateString()}</span>}
              </div>}
              <p className="text-white/30 text-xs">Execution count: {rule.executionCount ?? 'unavailable'}</p>
            </div>
            <button onClick={() => { void deactivateRule(rule.id); }} disabled={isSaving} aria-label="Disable rule" className="p-2 rounded-lg hover:bg-red-500/20 text-white/40 hover:text-red-400 transition-colors"><Trash2 className="w-4 h-4" /></button>
          </div></ModernCardContent>
        </ModernCard>)}
      </div>}
    </div>
  </div>;
}
