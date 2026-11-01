import { useState, memo, useLayoutEffect, useRef } from "react";
import { motion } from "framer-motion";
import { Plus, Edit3, Trash2, Calendar, RefreshCw, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger, DialogDescription } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { useTransferTemplates } from "@/hooks/useTransferTemplates";
import { useFavoriteRecipients } from "@/hooks/useFavoriteRecipients";
import { toast } from "sonner";

interface PaymentTemplate {
  id: string;
  name: string;
  recipientName: string;
  amount: string;
  currency: string;
  frequency: 'once' | 'weekly' | 'monthly' | 'quarterly';
  nextDate?: string;
  isActive: boolean;
}

interface PaymentTemplatesProps {
  onUseTemplate: (template: PaymentTemplate) => void;
  className?: string;
}

export const PaymentTemplates = memo(function PaymentTemplates({
  onUseTemplate,
  className
}: PaymentTemplatesProps) {
  const { templates, isLoading, addTemplate, deleteTemplate, isAdding, isDeleting } = useTransferTemplates();
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const { recipients, isLoading: recipientsLoading, recipientsError } = useFavoriteRecipients();
  const mounted = useRef(false);
  const submitting = useRef(false);
  const [saving, setSaving] = useState(false);
  useLayoutEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const [newTemplate, setNewTemplate] = useState<{ name: string; recipientId: string; amount: string; currency: string; frequency: PaymentTemplate['frequency'] }>({
    name: '',
    recipientId: '',
    amount: '',
    currency: 'EUR',
    frequency: 'monthly'
  });

  const handleCreateTemplate = () => {
    if (submitting.current || isAdding) return;
    const recipient = recipients?.find(item => item.id === newTemplate.recipientId);
    const amount = Number(newTemplate.amount);
    if (!newTemplate.name.trim() || recipientsLoading || recipientsError || !recipient
      || !Number.isFinite(amount) || amount <= 0) {
      toast.error('Choose a saved recipient, a name and a positive amount');
      return;
    }
    submitting.current = true;
    setSaving(true);
    addTemplate({
      name: newTemplate.name.trim(), currency: newTemplate.currency, amount,
      frequency: newTemplate.frequency, recipient_id: recipient.id,
      ...(newTemplate.frequency === 'once' ? {} : { next_transfer_date: getNextDate(newTemplate.frequency) }),
    }, {
      onSuccess: () => {
        if (!mounted.current) return;
        submitting.current = false;
        setSaving(false);
        setNewTemplate({ name: '', recipientId: '', amount: '', currency: 'EUR', frequency: 'monthly' });
        setShowCreateDialog(false);
      },
      onError: () => {
        if (!mounted.current) return;
        submitting.current = false;
        setSaving(false);
      },
    });
  };

  const getNextDate = (frequency: PaymentTemplate['frequency']): string | undefined => {
    const now = new Date();
    switch (frequency) {
      case 'weekly':
        now.setDate(now.getDate() + 7);
        break;
      case 'monthly':
        now.setMonth(now.getMonth() + 1);
        break;
      case 'quarterly':
        now.setMonth(now.getMonth() + 3);
        break;
      default:
        return undefined;
    }
    return now.toISOString().split('T')[0];
  };

  const getFrequencyIcon = (frequency: string) => {
    switch (frequency) {
      case 'weekly': return <RefreshCw className="w-3 h-3" />;
      case 'monthly': return <Calendar className="w-3 h-3" />;
      case 'quarterly': return <Star className="w-3 h-3" />;
      default: return null;
    }
  };

  const getFrequencyColor = (frequency: string) => {
    switch (frequency) {
      case 'weekly': return 'text-green-400';
      case 'monthly': return 'text-blue-400';
      case 'quarterly': return 'text-purple-400';
      default: return 'text-gray-400';
    }
  };

  return (
    <div className={cn("space-y-4", className)}>
      <div className="flex items-center justify-between">
        <h3 className="text-lg font-semibold text-white">Payment Templates</h3>
        <Dialog open={showCreateDialog} onOpenChange={open => { if (!submitting.current) setShowCreateDialog(open); }}>
          <DialogTrigger asChild>
            <Button size="sm" className="bg-blue-600 hover:bg-blue-700 text-white">
              <Plus className="w-4 h-4 mr-2" />
              Create
            </Button>
          </DialogTrigger>
          <DialogContent className="bg-slate-900 border-slate-700 text-white">
            <DialogHeader>
              <DialogTitle>Create Payment Template</DialogTitle>
              <DialogDescription>Save payment details for a recipient. Saving a template does not send money.</DialogDescription>
            </DialogHeader>
            <div className="space-y-4">
              <div>
                <Label htmlFor="template-name">Template Name</Label>
                <Input
                  id="template-name"
                  value={newTemplate.name}
                  onChange={(e) => setNewTemplate(prev => ({ ...prev, name: e.target.value }))}
                  placeholder="e.g., Monthly Rent"
                  className="bg-white/10 border-white/20 text-white"
                />
              </div>
              
              <div>
                <Label htmlFor="template-recipient">Recipient</Label>
                <select id="template-recipient" value={newTemplate.recipientId}
                  onChange={event => setNewTemplate(prev => ({ ...prev, recipientId: event.target.value }))}
                  disabled={recipientsLoading || !!recipientsError || saving}
                  className="w-full rounded-md bg-slate-800 border border-white/20 p-2 text-white">
                  <option value="">Choose a saved recipient</option>
                  {recipients?.map(recipient => <option key={recipient.id} value={recipient.id}>{recipient.recipient_name}</option>)}
                </select>
                {recipientsLoading ? <p>Loading saved recipients...</p>
                  : recipientsError ? <p role="alert">Saved recipients could not be loaded. Please try again.</p>
                  : !recipients?.length ? <p>Add a saved recipient before creating a template.</p> : null}
              </div>
              
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label htmlFor="amount">Amount</Label>
                  <Input
                    id="amount"
                    type="number"
                    value={newTemplate.amount}
                    onChange={(e) => setNewTemplate(prev => ({ ...prev, amount: e.target.value }))}
                    placeholder="0.00"
                    className="bg-white/10 border-white/20 text-white"
                  />
                </div>
                
                <div>
                  <Label>Frequency</Label>
                  <Select value={newTemplate.frequency} onValueChange={value => { if (value === 'once' || value === 'weekly' || value === 'monthly' || value === 'quarterly') setNewTemplate(prev => ({ ...prev, frequency: value })); }}>
                    <SelectTrigger className="bg-white/10 border-white/20 text-white">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-slate-800 border-slate-700">
                      <SelectItem value="once">One-time</SelectItem>
                      <SelectItem value="weekly">Weekly</SelectItem>
                      <SelectItem value="monthly">Monthly</SelectItem>
                      <SelectItem value="quarterly">Quarterly</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
              
              <Button 
                onClick={handleCreateTemplate} 
                disabled={isAdding || saving || recipientsLoading || !!recipientsError || !recipients?.some(item => item.id === newTemplate.recipientId)}
                className="w-full bg-blue-600 hover:bg-blue-700"
              >
                {isAdding || saving ? (
                  <>
                    <RefreshCw className="w-4 h-4 mr-2 animate-spin" />
                    Creating...
                  </>
                ) : (
                  'Create Template'
                )}
              </Button>
            </div>
          </DialogContent>
        </Dialog>
      </div>

      <div className="grid gap-3">
        {isLoading ? (
          <div className="text-center py-8 text-white/60">
            <RefreshCw className="w-6 h-6 mx-auto mb-2 animate-spin" />
            <p>Loading templates...</p>
          </div>
        ) : templates && templates.length > 0 ? templates.map((template, index) => (
          <motion.div
            key={template.id}
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: index * 0.1 }}
              className="p-4 rounded-lg border transition-all duration-200 bg-white/5 border-white/20 hover:bg-white/10"
          >
            <div className="flex items-start justify-between">
              <div className="flex-1">
                <div className="flex items-center gap-2 mb-2">
                  <h4 className="font-medium text-white">{template.name}</h4>
                  <div className={cn("flex items-center gap-1 text-xs", getFrequencyColor(template.frequency || 'monthly'))}>
                    {getFrequencyIcon(template.frequency || 'monthly')}
                    <span className="capitalize">{template.frequency || 'monthly'}</span>
                  </div>
                </div>
                
                <div className="space-y-1 text-sm text-white/70">
                  <p>Amount: {template.amount} {template.currency}</p>
                  {template.next_transfer_date && (
                    <p>Next: {new Date(template.next_transfer_date).toLocaleDateString()}</p>
                  )}
                </div>
              </div>
              
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => onUseTemplate({
                    id: template.id,
                    name: template.name,
                    recipientName: template.favorite_recipients?.recipient_name || 'Unknown',
                    amount: template.amount.toString(),
                    currency: template.currency,
                    frequency: template.frequency ?? 'monthly',
                    isActive: true
                  })}
                  className="bg-white/10 border-white/20 text-white hover:bg-white/20"
                >
                  Use
                </Button>
                
                <Button
                  size="sm"
                  variant="outline"
                  className="bg-white/10 border-white/20 text-white hover:bg-white/20 p-2"
                >
                  <Edit3 className="w-3 h-3" />
                </Button>
                
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => deleteTemplate(template.id)}
                  disabled={isDeleting}
                  className="bg-red-500/20 border-red-500/30 text-red-400 hover:bg-red-500/30 p-2"
                >
                  <Trash2 className="w-3 h-3" />
                </Button>
              </div>
            </div>
          </motion.div>
        )) : (
          <div className="text-center py-8 text-white/60">
            <Calendar className="w-8 h-8 mx-auto mb-2 opacity-50" />
            <p>No payment templates yet</p>
            <p className="text-sm">Create templates for recurring payments</p>
          </div>
        )}
      </div>
    </div>
  );
});