import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { transferAmountText, transferDetail, transferState, transferTitle, type MoneyRate, type TransferRow } from '@/lib/transfer-display';
import { Avatar, Line } from './ui';

export function TransferList({ rows, today }: { rows: TransferRow[]; today: MoneyRate }) {
  return (
    <ul>
      {rows.map(row => {
        const title = transferTitle(row);
        const received = row.transaction_type === 'received' && transferState(row.status) === 'arrived';
        return (
          <li key={row.id}>
            <Link to={`/history/${row.id}`} className="ax-row">
              <Line lead={<Avatar name={title} />} title={title} detail={transferDetail(row)}
                end={<span className={cn('max-w-[45%] shrink-0 text-right font-bold tabular-nums', received && 'text-app-success')}>{transferAmountText(row, today)}</span>} />
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
