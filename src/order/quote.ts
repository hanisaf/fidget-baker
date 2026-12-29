/** The rough price and the order email. Change the numbers in COSTS to change every quote. */
import { counterOf } from '../critter.ts';
import { SLOTS, type FidgetSpec } from '../spec.ts';
import type { SwitchKind } from '../switch.ts';
import { filamentOf } from './colours.ts';

/** Where orders are sent. It is visible to everyone who opens the page. Empty means ordering is closed. */
export const ORDER_EMAIL: string = 'hanisaf@gmail.com';

/** US dollars. */
export const COSTS = {
  /** What each size adds for plastic and printer time. Set as clear price steps: the plastic and time alone differ by only a dollar or two. */
  size: { small: 3, medium: 8, large: 14 },
  /** Added for a special edition, at any size. */
  specialEdition: 15,
  /** Counter board with its parts soldered on, in batches of about five. Nearer 3 plus assembly at 100. */
  board: 10,
  coinCell: 0.3,
  keySwitch: 0.6,
  screws: 0.4,
  packaging: 1.5,
  /** Printing, wiring, setting up the counter and testing, for each fidget. */
  workHours: 0.75,
  workPerHour: 20,
  /** The quote is shown as a range this far either side. */
  spread: 0.15,
} as const;
export const MAX_QUANTITY = 50;

/** Special editions cost more and are listed last. The species stays the same when a customer renames one. */
export const isSpecial = (s: Pick<FidgetSpec, 'species'>) => ['axolotl', 'dragon'].includes(s.species);

export interface Quote { low: number; high: number }
export function quote(spec: Pick<FidgetSpec, 'species' | 'size'>, quantity: number): Quote {
  const c = COSTS, each = c.size[spec.size] + (isSpecial(spec) ? c.specialEdition : 0) + c.board + c.coinCell + c.keySwitch + c.screws + c.packaging + c.workHours * c.workPerHour;
  return { low: Math.floor(each * (1 - c.spread)) * quantity, high: Math.ceil(each * (1 + c.spread)) * quantity };
}
export const dollars = (q: Quote) => `$${q.low} to $${q.high}`;

export interface Order { spec: FidgetSpec; kind: SwitchKind; quantity: number; customer: string; note: string; price: Quote; size: readonly number[] }
export function orderEmail(o: Order): { subject: string; body: string } {
  const { spec: s, kind } = o, c = s.colors;
  return {
    subject: `Fidget order: ${o.quantity} x ${s.name} the ${s.species}`,
    body: [
      'Hello, I would like to order this fidget. Please email me a quote.', '',
      `From: ${o.customer}`,
      `Character: ${s.name} the ${s.species}${isSpecial(s) ? ' (special edition)' : ''}`,
      `Quantity: ${o.quantity}`,
      `Sound: ${kind.feel} (${kind.name} switch)`,
      `Size: ${s.size}, ${o.size.map((x) => x.toFixed(0)).join(' x ')} mm`,
      `Filament: ${SLOTS.map((k) => `${k} ${filamentOf(c[k]) ?? c[k]}`).join(', ')}`,
      `Keyring loop: ${s.loop ? 'yes' : 'no'}`,
      `Click counter: ${counterOf(s) === 'inside' ? 'inside the body' : 'in a screw-on base'}`,
      `Estimate shown: ${dollars(o.price)}, before shipping and tax`,
      ...(o.note.trim() ? ['', `Note: ${o.note.trim()}`] : []),
    ].join('\r\n'),
  };
}
export const mailto = (to: string, m: { subject: string; body: string }) => `mailto:${to}?subject=${encodeURIComponent(m.subject)}&body=${encodeURIComponent(m.body)}`;
