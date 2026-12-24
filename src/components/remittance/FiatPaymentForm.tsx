import { useState, memo, useMemo } from "react";
import { motion } from "framer-motion";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { 
  ArrowLeft, 
  Send, 
  User, 
  Euro,
  MessageSquare,
  Wallet,
  Plus
} from "lucide-react";
import { useNavigate } from "react-router-dom";
import { hapticFeedback } from "@/lib/haptics";
import { useStellarAccount } from "@/hooks/useStellarAccount";
import { useRealTimeExchangeRates } from "@/hooks/useRealTimeExchangeRates";
import { toast } from "sonner";
import { FavoriteRecipient } from "@/types/favoriteRecipient";
import { ContactPicker } from "@/components/contacts/ContactPicker";
import { CountrySelector } from "@/components/CountrySelector";

import { useIsMobile } from "@/hooks/use-mobile";


interface PaymentData {
  recipient: FavoriteRecipient | null;
  amount: string;
  memo: string;
  country: string;
}

export const FiatPaymentForm = memo(function FiatPaymentForm() {
  const navigate = useNavigate();
  const isMobile = useIsMobile();
  const { balance } = useStellarAccount();
  const { rates, isLoading: ratesLoading } = useRealTimeExchangeRates();
  
  // Form state
  const [formData, setFormData] = useState<PaymentData>({
    recipient: null,
    amount: '',
    memo: '',
    country: ''
  });
  
  // UI state

  const [showContactPicker, setShowContactPicker] = useState(false);

  // Hide blockchain complexity - only show fiat values
  const xlmBalance = useMemo(() => 
    balance && balance.length > 0 ? parseFloat(balance[0].balance) : 0, 
    [balance]
  );
  const currentRate = useMemo(() => rates['EUR'] || 0, [rates]);
  const fiatBalance = useMemo(() => xlmBalance * currentRate, [xlmBalance, currentRate]);

  const updateFormField = <K extends keyof PaymentData>(
    field: K,
    value: PaymentData[K]
  ) => {
    setFormData(prev => ({ ...prev, [field]: value }));
    hapticFeedback('light');
  };

  const handleBack = () => { navigate(-1); };

  const handleContactSelect = (contact: FavoriteRecipient) => {
    updateFormField('recipient', contact);
    if (contact.country) {
      updateFormField('country', contact.country);
    }
    setShowContactPicker(false);
  };

  // All send-flow entrypoints are contained independently of disabled controls.
  const showUnavailable = () => { toast.error('Sending is temporarily unavailable. Your details remain in this form.'); };
  const handleSubmit = showUnavailable;

  const handleFundAccount = showUnavailable;
  return (
    <div className={`min-h-screen mobile-viewport ${isMobile ? 'mobile-nav-spacing' : ''} relative`}>
      <div className="mobile-container pt-safe">
        {/* Header */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-4 mb-6"
        >
          <Button
            variant="ghost"
            size="icon"
            onClick={handleBack}
            className="text-white hover:bg-white/10 touch-target"
          >
            <ArrowLeft className="w-5 h-5" />
          </Button>
          <div>
            <h1 className="mobile-title text-white">
              Send Money
            </h1>
            <p className="mobile-subtitle text-white/70">
              Transfer details
            </p>
          </div>
        </motion.div>

        <p role="status" className="mb-6 text-white/80">Sending is temporarily unavailable. Your details remain in this form; no transfer or top-up can be started from this form.</p>
        {/* Balance Card - Only show EUR amount */}
          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.1 }}
            className="mb-6"
          >
            <Card className="card-mobile">
              <CardContent className="text-center py-4">
                <div className="flex items-center justify-center gap-2 mb-2">
                  <Wallet className="w-4 h-4 text-white/60" />
                  <span className="text-sm text-white/70">Available Balance</span>
                </div>
                <div className="text-2xl font-bold text-white">
                  {ratesLoading ? '...' : `€${fiatBalance.toFixed(2)}`}
                </div>
                {fiatBalance === 0 && (
                  <div className="mt-3 space-y-2">
                    <div className="text-xs text-red-400">
                      Sending is unavailable regardless of your balance.
                    </div>
                    <Button
                      onClick={handleFundAccount}
                      disabled
                      className="btn-mobile-primary h-8 text-sm"
                    >
                      <Plus className="w-3 h-3 mr-2" /> Add Money
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          </motion.div>

        {/* Contact Picker Modal */}
        {showContactPicker && (
          <ContactPicker
            onClose={() => setShowContactPicker(false)}
            onSelectContact={handleContactSelect}
          />
        )}

        {/* Main Content */}
              <motion.div
              key="form"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -20 }}
              className="space-y-6"
            >
              <Card className="card-mobile">
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-white">
                    <Send className="w-5 h-5" />
                    Transfer Details
                  </CardTitle>
                </CardHeader>
                <CardContent className="form-mobile">
                  {/* Recipient */}
                  <div className="input-group">
                    <Label className="label-mobile">
                      <User className="w-4 h-4" />
                      Send to
                    </Label>
                    {formData.recipient ? (
                      <div className="flex items-center justify-between p-3 rounded-lg bg-white/10 border border-white/20">
                        <div>
                          <div className="text-white font-medium">{formData.recipient.recipient_name}</div>
                          <div className="text-white/60 text-sm">{formData.recipient.relationship || 'Contact'}</div>
                        </div>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => updateFormField('recipient', null)}
                          className="text-white/70 hover:text-white hover:bg-white/10 touch-target"
                        >
                          Change
                        </Button>
                      </div>
                    ) : (
                      <Button
                        onClick={() => setShowContactPicker(true)}
                        className="btn-mobile-secondary w-full"
                      >
                        <User className="w-4 h-4 mr-2" />
                        Choose recipient
                      </Button>
                    )}
                  </div>

                  {/* Country */}
                  <div className="input-group">
                    <Label className="label-mobile">Destination country</Label>
                    <CountrySelector
                      value={formData.country}
                      onSelect={(country) => updateFormField('country', country || '')}
                    />
                  </div>

                  {/* Amount */}
                  <div className="input-group">
                    <Label className="label-mobile">
                      <Euro className="w-4 h-4" />
                      Amount
                    </Label>
                    <div className="relative">
                      <Input
                        type="number"
                        placeholder="0.00"
                        value={formData.amount}
                        onChange={(e) => updateFormField('amount', e.target.value)}
                        className="input-mobile pl-8"
                      />
                      <Euro className="w-4 h-4 absolute left-2 top-1/2 transform -translate-y-1/2 text-white/50" />
                    </div>
                    {formData.amount && (
                      <div className="text-xs text-white/60">
                        Draft amount: €{formData.amount}
                      </div>
                    )}
                  </div>

                  {/* Purpose */}
                  <div className="input-group">
                    <Label className="label-mobile">
                      <MessageSquare className="w-4 h-4" />
                      What's this for?
                    </Label>
                    <Input
                      placeholder="e.g. Family support, gift, etc."
                      value={formData.memo}
                      onChange={(e) => updateFormField('memo', e.target.value)}
                      className="input-mobile"
                    />
                  </div>
                </CardContent>
              </Card>

              <Button
                onClick={handleSubmit}
                disabled
                className="btn-mobile-primary w-full"
              >
                Sending unavailable
              </Button>
            </motion.div>
      </div>
    </div>
  );
});
