import { useMemo } from 'react';
import QRCode from 'qrcode';

/** A code to scan, drawn as a picture that stays sharp at any size. */
export function CodeImage({ value, label }: { value: string; label: string }) {
  const { size, path } = useMemo(() => {
    const { modules } = QRCode.create(value, { errorCorrectionLevel: 'M' });
    let cells = '';
    for (let y = 0; y < modules.size; y++) for (let x = 0; x < modules.size; x++) if (modules.get(y, x)) cells += `M${x} ${y}h1v1h-1z`;
    return { size: modules.size, path: cells };
  }, [value]);
  return (
    <svg role="img" aria-label={label} data-link={value} viewBox={`-4 -4 ${size + 8} ${size + 8}`} shapeRendering="crispEdges" className="mx-auto w-[min(232px,64%)] rounded-[26px] border-2 border-app-line bg-white">
      <path fill="#3b1a3f" d={path} />
    </svg>
  );
}
