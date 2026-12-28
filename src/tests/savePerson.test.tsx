import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const B = 'GA5HNDTHIIY4TCAZ5FX77L7JOJFNZ5HPZKWE7C4BOHBNIEWQT2C7WZ23';
const m = vi.hoisted(() => ({ hook: { recipients: [] as { stellar_address: string }[] | undefined, recipientsError: null as Error | null, isAdding: false, addRecipient: vi.fn() } }));
vi.mock('@/hooks/useFavoriteRecipients', () => ({ useFavoriteRecipients: () => m.hook }));
import { SavePerson } from '@/components/app/SavePerson';

const arta = { name: 'Arta K.', country: 'Kosovo', address: B, currency: 'EUR' };
beforeEach(() => { m.hook = { recipients: [], recipientsError: null, isAdding: false, addRecipient: vi.fn() }; });
afterEach(cleanup);

it('saves the person the money went to, then says so', () => {
  const view = render(<SavePerson person={arta} />);
  fireEvent.click(screen.getByRole('button', { name: 'Save Arta K.' }));
  expect(m.hook.addRecipient).toHaveBeenCalledExactlyOnceWith({ recipient_name: 'Arta K.', stellar_address: B, country: 'Kosovo', currency: 'EUR' });
  m.hook.recipients = [{ stellar_address: B }];
  view.rerender(<SavePerson person={{ ...arta }} />);
  expect(screen.getByText('In your people')).toBeInTheDocument();
  expect(screen.queryByRole('button')).not.toBeInTheDocument();
});

it('stays away for someone already saved, an unknown list, and an old or odd receipt', () => {
  const empty = (person: unknown) => { const { container } = render(<SavePerson person={person} />); expect(container).toBeEmptyDOMElement(); cleanup(); };
  empty(undefined); empty({ ...arta, address: 'GWRONG' }); empty({ ...arta, name: ' ' });
  m.hook.recipients = [{ stellar_address: B }]; empty(arta);
  m.hook.recipients = undefined; empty(arta);
});
