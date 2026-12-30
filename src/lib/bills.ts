import { Droplets, Trash2, Wifi, Zap, type LucideIcon } from 'lucide-react';
import { dateText, t, type Text } from '@/lib/language';

const KINDS: Record<string, { icon: LucideIcon; name: Text }> = {
  electricity: { icon: Zap, name: 'Electricity' },
  water: { icon: Droplets, name: 'Water' },
  rubbish: { icon: Trash2, name: 'Rubbish collection' },
  internet: { icon: Wifi, name: 'Internet' },
};
export const isBillKind = (kind: unknown): kind is string => typeof kind === 'string' && Object.keys(KINDS).includes(kind);
export const billIcon = (kind: string): LucideIcon => KINDS[kind].icon;
export const billName = (kind: string): string => t(KINDS[kind].name);

/** The month a bill is for, like "November 2026", from "2026-11". */
export function billMonth(period: string): string {
  const [year, month] = period.split('-').map(Number);
  return dateText(new Date(year, month - 1, 1), 'month-year');
}
/** A day as the company wrote it, whatever the time zone here. */
export const billDay = (day: string): Date => new Date(`${day}T12:00:00`);
export const isOverdue = (due: string, now = new Date()): boolean => billDay(due).setHours(23, 59, 59) < now.getTime();

/** Ends of the made-up customer numbers and what they show. The server's test collector follows them. */
export const BILL_TEST_CODES: readonly (readonly [string, Text])[] = [
  ['12345', 'A normal bill'], ['12322', 'A bill that is overdue'], ['12311', 'Nothing to pay'],
  ['12333', 'The company refuses it and the money comes back'], ['12344', 'Confirmed after a minute'],
];
