import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { ReceiptText } from 'lucide-react';
import { billIcon, isBillKind } from '@/lib/bills';
import { isBill, transferAmountText, transferDetail, transferState, transferTitle, type TransferRow } from '@/lib/transfer-display';
import { Avatar, Line, RoundIcon } from './ui';

export function TransferList({ rows }: { rows: TransferRow[] }) {
  return (
    <ul>
      {rows.map(row => {
        const title = transferTitle(row);
        const received = (row.transaction_type === 'received' || row.transaction_type === 'bill_refund') && transferState(row.status) === 'arrived';
        return (
          <li key={row.id}>
            <Link to={`/history/${row.id}`} className="ax-row">
              <Line lead={isBill(row) ? <RoundIcon icon={isBillKind(row.transfer_category) ? billIcon(row.transfer_category) : ReceiptText} /> : <Avatar name={title} />} title={title} detail={transferDetail(row)}
                end={<span className={cn('max-w-[45%] shrink-0 text-right font-bold tabular-nums', received && 'text-app-success')}>{transferAmountText(row)}</span>} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
