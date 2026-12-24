import { useState, useEffect } from "react";
import { motion } from "framer-motion";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { useNavigate } from "react-router-dom";
import { ArrowLeft, Download, Copy, QrCode } from "lucide-react";
import { toast } from "sonner";
import { useStellarAccount } from "@/hooks/useStellarAccount";
import { StrKey } from "@stellar/stellar-sdk";
import QRCode from "qrcode";

const ReceiveMoney = () => {
  const navigate = useNavigate();
  const { publicKey, isLoading } = useStellarAccount();
  const accountId = typeof publicKey === 'string' && StrKey.isValidEd25519PublicKey(publicKey) ? publicKey : undefined;
  const [qrCode, setQrCode] = useState<{ address: string; url: string } | null>(null);
  const qrCodeUrl = qrCode && qrCode.address === accountId ? qrCode.url : '';

  useEffect(() => {
    let active = true;
    if (accountId) {
      void QRCode.toDataURL(accountId, {
        width: 300,
        margin: 2,
        color: {
          dark: '#000000',
          light: '#ffffff'
        }
      }).then(url => { if (active) setQrCode({ address: accountId, url }); })
        .catch(() => { if (active) setQrCode(null); });
    }
    return () => { active = false; };
  }, [accountId]);

  const copyToClipboard = async () => {
    if (!accountId) return;
    
    try {
      await navigator.clipboard.writeText(accountId);
      toast.success("Stellar testnet address copied!");
    } catch (error) {
      toast.error("Failed to copy Account ID");
    }
  };

  const downloadQRCode = () => {
    if (!qrCodeUrl) return;
    const link = document.createElement('a');
    link.download = 'account-qr-code.png';
    link.href = qrCodeUrl;
    link.click();
    toast.success("QR code downloaded!");
  };

  if (isLoading) {
    return (
      <div className="min-h-screen modern-gradient flex items-center justify-center">
        <div className="text-white">Loading...</div>
      </div>
    );
  }

  if (!accountId) {
    return (
      <div className="min-h-screen modern-gradient flex items-center justify-center p-4">
        <Card className="p-6 max-w-md text-center glass-card">
          <CardTitle className="text-white mb-4">Account Not Found</CardTitle>
          <CardContent>
            <p className="text-white/70 mb-4">Please set up your account first</p>
            <Button onClick={() => navigate('/dashboard')}>Go to Dashboard</Button>
          </CardContent>
        </Card>
      </div>
    );
  }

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
                <QrCode className="h-6 w-6" />
                Receive test XLM
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <p className="text-white/70">
                Stellar testnet only. Share this public address or QR code to receive test XLM. Test funds have no monetary value.
              </p>

              {/* QR Code */}
              {qrCodeUrl && (
                <div className="flex justify-center">
                  <div className="bg-white p-4 rounded-lg">
                    <img src={qrCodeUrl} alt="Payment QR Code" className="w-64 h-64" />
                  </div>
                </div>
              )}

              {/* Account ID */}
              <div className="space-y-2">
                <p className="text-sm text-white/70">Your Stellar testnet address</p>
                <div className="flex gap-2">
                  <div className="flex-1 p-3 rounded-lg bg-white/10 border border-white/20 text-white font-mono text-sm break-all">
                    {accountId}
                  </div>
                  <Button
                    onClick={copyToClipboard}
                    aria-label="Copy Stellar testnet address"
                    variant="outline"
                    size="icon"
                    className="border-white/20 text-white hover:bg-white/10"
                  >
                    <Copy className="h-4 w-4" />
                  </Button>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex gap-3">
                <Button
                  onClick={copyToClipboard}
                  className="flex-1 bg-blue-500 hover:bg-blue-600"
                >
                  <Copy className="h-4 w-4 mr-2" />
                  Copy address
                </Button>
                <Button
                  onClick={downloadQRCode}
                  className="flex-1 bg-purple-500 hover:bg-purple-600"
                  disabled={!qrCodeUrl}
                >
                  <Download className="h-4 w-4 mr-2" />
                  Download QR
                </Button>
              </div>

              {/* Info Box */}
              <div className="p-4 rounded-lg bg-blue-500/10 border border-blue-500/20">
                <p className="text-sm text-white/70">
                  Send only testnet XLM to this address. Receipt must be confirmed on the Stellar testnet ledger; sharing an address does not confirm a payment.
                </p>
              </div>
            </CardContent>
          </Card>
        </motion.div>
      </div>
    </div>
  );
};

export default ReceiveMoney;
