import { useState } from "react";
import { motion } from "framer-motion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Send } from "lucide-react";
import { toast } from "sonner";
import { SimplifiedRecipientFinder } from "@/components/transaction/SimplifiedRecipientFinder";
import { FavoriteRecipient } from "@/types/favoriteRecipient";

import { useUserAccount } from "@/hooks/useUserAccount";

const SendMoney = () => {
  const navigate = useNavigate();
  const { currency } = useUserAccount();
  const [selectedRecipient, setSelectedRecipient] = useState<FavoriteRecipient | null>(null);
  const [amount, setAmount] = useState("");
  const [memo, setMemo] = useState("");


  // Independent of the disabled control: this handler cannot start a transfer.
  const handleSend = () => { toast.error('Sending is temporarily unavailable. Your details remain in this form.'); };

  return (
    <div className="min-h-screen modern-gradient p-4 sm:p-6 lg:p-8">
      <div className="max-w-2xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex items-center gap-4 mb-8"
        >
          <Button 
            variant="ghost" 
            onClick={() => navigate(-1)}
            className="glass-card-hover text-white"
          >
            <ArrowLeft className="h-4 w-4 mr-2" />
            Back
          </Button>
        </motion.div>

        <motion.div
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
        >
          <Card className="glass-card modern-shadow">
            <CardHeader>
              <CardTitle className="text-2xl font-bold text-white flex items-center gap-2">
                <Send className="h-6 w-6" />
                Send Money
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <p role="status" className="text-white/80">Sending is temporarily unavailable. You can keep your details here, but no transfer can be submitted.</p>
              {/* Recipient Selection */}
              <div className="space-y-2">
                <Label className="text-white">Select Recipient</Label>
                {selectedRecipient ? (
                  <div className="p-4 rounded-lg bg-blue-500/10 border border-blue-500/20">
                    <div className="flex items-center justify-between">
                      <div>
                        <h3 className="font-medium text-white">{selectedRecipient.recipient_name}</h3>
                        <p className="text-sm text-white/70">{selectedRecipient.country}</p>
                      </div>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setSelectedRecipient(null)}
                        className="text-white/70"
                      >
                        Change
                      </Button>
                    </div>
                  </div>
                ) : (
                  <SimplifiedRecipientFinder onSelectRecipient={setSelectedRecipient} />
                )}
              </div>

              {/* Amount Input */}
              <div className="space-y-2">
                <Label htmlFor="amount" className="text-white">Amount ({currency})</Label>
                <Input
                  id="amount"
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  className="bg-white/10 border-white/20 text-white placeholder:text-white/40"
                />
                <p className="text-xs text-white/60">
                  Enter the amount in your preferred currency
                </p>
              </div>

              {/* Memo Input */}
              <div className="space-y-2">
                <Label htmlFor="memo" className="text-white">Memo (Optional)</Label>
                <Input
                  id="memo"
                  placeholder="Add a note..."
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  className="bg-white/10 border-white/20 text-white"
                />
              </div>

              {/* Send Button */}
              <Button
                onClick={handleSend}
                disabled
                className="w-full bg-gradient-to-r from-blue-500 to-purple-500 hover:from-blue-600 hover:to-purple-600"
              >
                <Send className="h-4 w-4 mr-2" /> Sending unavailable
              </Button>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </div>
  );
};

export default SendMoney;
