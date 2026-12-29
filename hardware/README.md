# Fidget click counter

A small circuit that counts key presses and puts the lifetime total in an NFC tag. Tapping a phone on the fidget opens the Fidget Club page with that total in the link.

**Status: paper design.** Pins, supply limits and memory layout were checked against the chip datasheets. Nothing has been built, and the antenna needs tuning on a real board.

![Schematic](schematic.svg)

## How it works

1. **Asleep.** The processor (U1) sleeps at about 0.1 µA. R1 holds its input high.
2. **Press.** The switch pulls PA6 low, which wakes U1. It adds one and goes back to sleep. R1 and C2 smooth out contact bounce.
3. **Save.** After 3 seconds without a press, U1 turns on NFC_PWR, writes the total to the NFC chip (U2), then turns it off.
4. **Tap.** The phone powers U2 itself and reads the link. U1 is not involved, so this works with a dead battery.

The total is never reset. A tap within 3 seconds of the last press misses those clicks, and the next tap picks them up.

## Parts

One board. Prices are for about 100 units, in US dollars. LCSC listings vary, so check them before ordering. "Est." means no listing was checked.

| Ref | Part | LCSC | Price |
|---|---|---|---|
| U1 | ATtiny402-SSN processor, SOIC-8 | C1339884 | 0.70–1.10 |
| U2 | NT3H2111W0FHKH NFC tag, XQFN-8 | C710403 | 0.45–0.80 |
| BT1 | CR2032 holder, surface mount | C7498148 | 0.10–0.16 |
| | CR2032 cell | | est. 0.20–0.30 |
| R1 | 1 MΩ, 0402 or 0603 | | est. 0.01 |
| R2, R3 | 10 kΩ | | est. 0.01 |
| C1 | 1 µF, 10 V, X7R | | est. 0.01 |
| C2 | 10 nF, X7R | | est. 0.01 |
| C3 | 100 nF, X7R | | est. 0.01 |
| C4 | Trim, C0G, 0–47 pF, chosen by measurement | | est. 0.01 |
| L1 | Antenna, drawn on the circuit board | | none |
| | Ferrite sheet, about 24 mm across, 0.1–0.2 mm thick | | est. 0.20–0.40 |
| | Circuit board, 32 mm round, 2 layers, 1 mm thick | | est. 0.20–0.40 |
| TP1–TP4 | Bare pads: UPDI, spare, +3V, GND | | none |
| SW1 | MX-style key switch, already in the fidget, on two wires | | not counted |
| | **Total before assembly** | | **about 2–3** |

U2 also comes in an easier-to-solder TSSOP-8 package (C2654884) with the same pin numbers, for about $0.35 more.

There is no switch socket. The board has to lie at the bottom of the fidget for the phone to reach the antenna, so two short wires run up to the switch.

## Board layout

From the bottom of the fidget upwards:

| Layer | Height |
|---|---|
| Printed floor | 1 mm |
| Circuit board, antenna on the underside | 1 mm |
| Ferrite sheet | 0.2 mm |
| Holder and CR2032 | about 5 mm |

- **Antenna start point:** 6 turns, 30 mm outside diameter, 0.2 mm track, 0.2 mm gap. That calculates to about 2.2 µH.
- **Tuning:** U2 has 50 pF inside, so 13.56 MHz needs about 14 pF more in C4. Ferrite and the battery shift this, so measure with both in place. If C4 would have to be below zero, use 5 turns.
- **No copper pour** under or inside the antenna, on either layer. Parts and short tracks inside it are fine.
- **Ferrite** goes under the holder, with cut-outs for its two pads.
- **Space:** the 32 mm board goes in the screw-on base. Going inside a Large animal needs a 26 mm board, which is not designed yet. See below.
- **Battery door:** must need a tool to open. Swallowed coin cells can kill a child.

## Counter base

Choose **Base** under Click counter in the designer. It adds a foot under the animal and a cup that screws onto it, the same size for every animal. Sizes are in `src/counter.ts`.

| | Size |
|---|---|
| Cup, outside | 37 × 37 mm or wider, to cover the animal's feet, and 9.7 mm high |
| Added height, with the foot | 12.7 mm |
| Recess for a coin tag | 26 mm across, 1.2 mm deep, with 1 mm of plastic below |
| Space for the board and battery | 33 mm across, 7.5 mm high |
| Screws | Four M2 × 8, pan head, up to 4 mm wide |

The space takes the 32 mm board with a CR2032, or a XIAO **without** header pins and a battery up to about 3 mm thick. A XIAO with pins is too tall. The coin tag is for testing: the final board has its own.

## Counter inside the body

Choose **Inside** under Click counter, at Large size. The bottom 2.6 mm of the animal becomes the lid. Bodies are stretched by up to 15% to make room, and get a small rounded haunch on each side for a screw. Smaller animals, and low ones (frog, turtle, ladybug, hedgehog), get the base instead.

| | Size |
|---|---|
| Recess for a coin tag, in the lid | 25.6 mm across, 1.6 mm deep, with 1 mm of plastic below |
| Space for the board and battery | 27 mm across, 7 mm high, then a sloped ceiling up to the switch |
| Board | 26 mm round at most |
| Screws | Two M2 × 8, pan head, up to 4 mm wide |

A 26 mm board needs its own antenna: a smaller coil, mostly covered by the 20 mm battery, so expect a shorter range. Its parts also have to fit around the battery holder. Do the phone test before designing it. A XIAO does not fit.

## Phone test

1. Print only the cup, or only the lid of an animal with the counter inside. Neither needs supports.
2. Write a link to the tag, lay it in the recess and tap the underside with each phone.
3. Put a CR2032 flat on top of the tag and tap again. Metal this close is the worst case.
4. If that fails, put a ferrite sheet between them, then try a few millimetres of spacing.

## Tap link

```
https://fidget-baker.web.app/play/?f=7K3MPQ9XT&n=0000123478BFC42C
                                     └── ID ──┘   └total─┘└ sig ─┘
```

| Field | Length | Meaning |
|---|---|---|
| `f` | 9 | Fidget ID, random, from `23456789ABCDEFGHJKLMNPQRSTUVWXYZ` |
| `n`, first 8 | 8 | Lifetime total, decimal, padded with zeros |
| `n`, last 8 | 8 | Signature, upper-case hexadecimal |

**Signature:** SipHash-2-4 with a secret 16-byte key per fidget, over the 17 ASCII characters of ID then total. Keep the low 32 bits of the 64-bit result.

Test value: the link above uses key `000102030405060708090A0B0C0D0E0F`, ID `7K3MPQ9XT` and total 1234. Never use that key in a real fidget.

### Bytes in the NFC chip

The lengths are fixed so that the total and signature fill exactly one 16-byte block. A save then rewrites only that block, in about 4 ms.

| I²C block | Phone pages | Bytes | Text |
|---|---|---|---|
| 1 | 4–7 | `03 3E D1 01 3A 55 04 66 69 64 67 65 74 2D 62 61` | header, `fidget-ba` |
| 2 | 8–11 | `6B 65 72 2E 77 65 62 2E 61 70 70 2F 70 6C 61 79` | `ker.web.app/play` |
| 3 | 12–15 | `2F 3F 66 3D 37 4B 33 4D 50 51 39 58 54 26 6E 3D` | `/?f=7K3MPQ9XT&n=` |
| **4** | 16–19 | `30 30 30 30 31 32 33 34 37 38 42 46 43 34 32 43` | `0000123478BFC42C` |
| 5 | 20 | `FE`, then zeros | end marker |

Changing the web address changes these positions. Settle on the final domain before making many.

## Firmware rules

- Run at 5 MHz or slower, so U1 still works as the battery drops towards 1.8 V.
- Wake on the falling edge of PA6. Do not use the internal pull-up: a switch held down in a bag would draw about 30 times more than with R1.
- To save: drive PA7 high, wait for U2 to start, write a backup copy to block 8, then block 4, then release SDA and SCL and turn PA7 off. Retry later if a phone is using the chip.
- Never leave SDA or SCL high while NFC_PWR is off. That would feed power into U2 through its pins.
- When the battery is changed, read block 4 and check its signature. If it is wrong, use block 8. If both are wrong, stop saving rather than start from zero.
- **Setup, once per fidget:** store the ID and key in U1, write blocks 1–5, then lock them against phone writes with the static and dynamic lock bytes. U1 can still write. Also set `REG_LOCK_NFC`, and use the password setting to protect the configuration pages.
- Block 0 holds the lock bytes and the chip's I²C address. Its first byte reads as part of the serial number, but writing it sets the address. Always write `AA` there to keep the default.

## Battery life

| Use | Per year |
|---|---|
| 1,000 clicks a day, 100 saves | about 2 mAh |
| 5,000 clicks a day, 300 saves | about 5 mAh |

A CR2032 holds roughly 220 mAh, so its shelf life is the limit, not the circuit. These are calculated from typical figures; measure the sleep current on the first board. The memory is rated for at least 500,000 writes: 13 years at 100 saves a day, or 4 to 5 at 300.

## What the app needs

Not built yet.

1. **Claim.** The first tap by a signed-in player links the ID to them and remembers the total as the starting point.
2. **Add.** On later taps, add the new total minus the remembered one, and remember the new total in the same write. An equal or lower total adds nothing, so reopening an old link is harmless.
3. **Clean up.** Remove `f` and `n` from the address bar afterwards.
4. **Raise the limit.** `firestore.rules` accepts at most 600 clicks per save. A tap can carry several days of clicks. Keep the 12-a-second limit, measured since that fidget's last tap.
5. **Count once.** A fidget with a counter must not also be counted by the microphone.
6. **Check signatures.** This needs a server function that holds the keys, because Firestore rules cannot do it and a key in the web page would be public. Until then, anyone can edit the total in their own link.

A signed link proves the fidget reported that total. It does not prove a person pressed the switch.

## Test before ordering boards

1. Do the phone test above.
2. Build the counting part on a XIAO nRF52840 with an NFC antenna.
3. Order five boards and tune C4.

## Datasheets

- [NT3H2111](https://www.nxp.com/docs/en/data-sheet/NT3H2111_2211.pdf)
- [ATtiny402](https://docs.rs-online.com/ad33/A700000013419633.pdf) (automotive version)
