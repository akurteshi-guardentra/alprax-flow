import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { useTransferImpact } from "@/hooks/useTransferImpact";

export function TransferImpact() {
  const { message } = useTransferImpact();
  return (
    <Card className="border-none shadow-lg bg-white/5 backdrop-blur-sm">
      <CardHeader>
        <CardTitle className="text-xl font-semibold text-white">Your Transfer Impact</CardTitle>
      </CardHeader>
      <CardContent>
        <p className="text-white/70">{message}</p>
      </CardContent>
    </Card>
  );
}
