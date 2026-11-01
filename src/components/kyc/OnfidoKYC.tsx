interface OnfidoKYCProps {
  onCompleted?: () => void;
}

/** Retain the callback API without invoking it until verification is restored. */
export default function OnfidoKYC(_props: OnfidoKYCProps) {
  return (
    <div role="status" className="p-6 rounded-lg border border-white/10 bg-white/5 text-white/80">
      <h2 className="font-medium">Pro verification unavailable</h2>
      <p className="mt-2 text-sm">Identity verification is not available in this version. No documents or camera images are collected here.</p>
    </div>
  );
}
