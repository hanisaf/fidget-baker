/** The filament we keep in stock. Everything on the order page is made from these, so a new colour here is a new spool to buy. */
import type { Slot } from '../spec.ts';

export const FILAMENTS = {
  White: '#faf7f2', Cream: '#f6e2bd', Tan: '#cdab80', Peach: '#f0b899', Brown: '#8a5a38', Black: '#29262c', Grey: '#8b9dae',
  Red: '#bd1732', Pink: '#f3a2b1', Orange: '#ea8541', Yellow: '#f4c650', Green: '#4fa054', 'Light blue': '#5ab6de', Blue: '#3b65a5',
} as const;
export type Filament = keyof typeof FILAMENTS;
export const NAMES = Object.keys(FILAMENTS) as Filament[];
/** The filament's name, or undefined for a colour we do not stock. */
export const filamentOf = (hex: string) => NAMES.find((n) => FILAMENTS[n] === hex.toLowerCase());

/** Main, light, accent and dark for each character, chosen to stay close to its colours in the main designer. */
const MATCH: Record<string, [Filament, Filament, Filament, Filament]> = {
  cat: ['Orange', 'Cream', 'Pink', 'Black'], dog: ['Brown', 'Cream', 'Pink', 'Black'], bunny: ['Tan', 'White', 'Pink', 'Black'], chick: ['Yellow', 'Cream', 'Orange', 'Black'], frog: ['Green', 'Cream', 'Orange', 'Black'],
  fox: ['Orange', 'White', 'Brown', 'Black'], bear: ['Brown', 'Tan', 'Pink', 'Black'], hedgehog: ['Brown', 'Cream', 'Brown', 'Black'], ladybug: ['Red', 'White', 'Yellow', 'Black'], snake: ['Green', 'Yellow', 'Red', 'Black'],
  lion: ['Yellow', 'Cream', 'Brown', 'Black'], elephant: ['Grey', 'White', 'Pink', 'Black'], giraffe: ['Yellow', 'Cream', 'Brown', 'Black'], cheetah: ['Yellow', 'Cream', 'Pink', 'Black'], panda: ['White', 'White', 'Pink', 'Black'],
  shark: ['Grey', 'White', 'Pink', 'Black'], dolphin: ['Light blue', 'White', 'Pink', 'Black'], whale: ['Blue', 'White', 'Light blue', 'Black'], octopus: ['Red', 'White', 'Pink', 'Black'], turtle: ['Green', 'Cream', 'Pink', 'Black'],
  unicorn: ['White', 'Pink', 'Yellow', 'Black'], dino: ['Green', 'Cream', 'Orange', 'Black'],
  robot: ['Light blue', 'White', 'Yellow', 'Black'], wizard: ['Peach', 'Blue', 'White', 'Black'], knight: ['Grey', 'Peach', 'Red', 'Black'],
  professor: ['Peach', 'Tan', 'Red', 'Black'], girl: ['Peach', 'Blue', 'Pink', 'Brown'], axolotl: ['Pink', 'White', 'Red', 'Black'], dragon: ['Green', 'Yellow', 'Light blue', 'Black'],
};
export function stocked(id: string): Record<Slot, string> {
  const m = MATCH[id];
  if (!m) throw new Error(`Choose filaments for ${id} in src/order/colours.ts`);
  const [main, light, accent, dark] = m.map((n) => FILAMENTS[n]);
  return { main, light, accent, dark };
}
