import { Link } from 'react-router-dom';
import { cn } from '@/lib/utils';
import { transferAmountText, transferDetail, transferState, transferTitle, type TransferRow } from '@/lib/transfer-display';
import { Avatar } from './ui';

export function TransferList({ rows, eurRate }: { rows: TransferRow[]; eurRate: number }) {
  return (
    <ul>
      {rows.map(row => {
        const title = transferTitle(row);
        const received = row.transaction_type === 'received' && transferState(row.status) === 'arrived';
        return (
          <li key={row.id}>
            <Link to={`/history/${row.id}`} className="-mx-2 flex items-center gap-3 rounded-xl px-2 py-2.5 hover:bg-app-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-app-blue">
              <Avatar name={title} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold">{title}</span>
                <span className="block truncate text-sm text-app-muted">{transferDetail(row)}</span>
              </span>
              <span className={cn('shrink-0 font-semibold tabular-nums', received && 'text-app-success')}>{transferAmountText(row, eurRate)}</span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
