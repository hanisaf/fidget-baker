# Fidget Baker

Design a cute animal with a mechanical keyboard switch inside, try the click on a workbench, and export files to 3D print it.

```
npm install
npm start        # builds, then serves http://localhost:4173
npm run dev      # development server on http://localhost:5173
npm test
```

## How it works

1. **Design.** Start from one of 30 characters or a photo, then change it in plain words, with sliders, or both. Every version is kept in the strip at the bottom, so you can go back.
2. **Workbench.** Press it with five kinds of switch, hear it, see the force curve, slice it open and take it apart. Checks measure travel, socket, wall thickness, balance, button weight, part size and supports on the real geometry.
3. **Print.** Print the small fit test first, set the fit, then download a multi-part colour 3MF or STL files.

Each animal is two parts: a body that holds the switch and a button that sits on its stem. For most animals the head is the button. For a turtle, ladybug or hedgehog it is the back.

**Click counter** makes room for an NFC tag, a board and a battery. *Base* adds a cup that screws on under any animal. *Inside* hollows out the body, for Large animals that are tall enough; the rest get the base. The electronics are described in [hardware/README.md](hardware/README.md).

Every design comes in three sizes. Small is worked out per character as the tightest fit that keeps solid walls around the switch, Medium is 15% bigger and Large another 15%. The switch socket and the keyring hole stay the same real size.

## Connecting Claude (optional)

Without Claude, a photo only supplies colours for the animal you pick, and the text box understands simple requests such as "bigger ears" or "make it blue". With Claude, it designs from the photo itself and follows free-form requests.

There are three ways to connect:

1. **Sign in** with `ant auth login` ([ant CLI](https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart)), then restart the app.
2. **Set `ANTHROPIC_API_KEY`**, or put `ANTHROPIC_API_KEY=...` in a `.env` file here, which git ignores. Then restart the app.
3. **Enter an API key in the app**, under "Connect Claude" in the Design step. No restart needed, and it is the only way that works on the hosted site.

Usage is billed to your Claude Console account. Your photo is sent to Claude only when you press "Design it from the photo", and again with each change you ask for while that photo is loaded.

With the first two ways, the credentials stay on the local server and never reach the browser. A key entered in the app goes straight from the browser to Anthropic, never through this app's server, and takes priority over the other two. It is forgotten when the page closes or reloads, unless you tick "Remember on this device", which stores it unencrypted in that browser until you press "Remove key".

The app uses `claude-opus-5-6`, which requires 30-day data retention. If Claude's safety filter declines a request, the API automatically retries it on another Claude model (`fallbacks: "default"` in `src/claude.ts`).

## Fidget Club

A phone web app at `/play/` that counts clicks, with clubs and a leaderboard, and an admin page at `/admin/`. For now it counts by listening through the microphone. Sound is analysed on the phone and never stored or sent.

### Run it locally

```
npm run emulators   # local sign-in and database, needs Java. Data is gone when it stops
npm run dev         # then open http://localhost:5173/play/ or http://localhost:5173/admin/
npm run test:rules  # security rules. Stop the emulators first
```

The development server only ever talks to the emulators, and offers test accounts, including an admin.

### The live site

The `fidget-baker` project has its database (`nam5`, United States) and security rules. Two things are done by hand in the [Firebase console](https://console.firebase.google.com/project/fidget-baker):

1. Under Authentication, turn on Google sign-in.
2. Under Firestore Database, add a collection `admins` with a document whose ID is your Google email address, in lower case. It needs no fields.

After changing `firestore.rules`, run `firebase deploy --only firestore`. The deploy scripts only update the site.

The site reads its Firebase settings from Hosting, so there are none in the code.

### Limits

`firestore.rules` only accepts clicks on your own unblocked fidget, at most 12 a second since the last save. That stops made-up scores, but not someone playing a recording of clicks.

## Order page

`/order/` lets a customer pick a character, its size and colours (every one is clicky), see a rough price and send an order as an email from their own email app. It takes no payment and has no printing or switch colours. Everything there uses the 14 filament colours in `src/order/colours.ts`, so that list is the shopping list. Each new character needs a line there too.

Everything to change is at the top of `src/order/quote.ts`: `ORDER_EMAIL`, where orders go (ordering is closed while it is empty), and `COSTS`, the numbers behind the price.

## Code map

| File | What it does |
|---|---|
| `src/spec.ts` | The design spec. One table drives the sliders, validation and Claude's schema |
| `src/presets.ts` | The 30 characters |
| `src/critter.ts` | Turns a spec into shapes |
| `src/engine.ts` | Solid modelling: smooth bodies, switch socket, clearance for the button |
| `src/switch.ts` | Switch dimensions, clearances and force curves |
| `src/counter.ts` | Room for the click counter, as a base or inside the body |
| `src/checks.ts` | Workbench checks |
| `src/export.ts` | STL and 3MF |
| `src/claude.ts` | Asks Claude for a design, from the local server or the browser |
| `server/ai.ts` | Local endpoint, for credentials kept on this computer |
| `src/offline.ts` | Photo colours and simple requests without Claude |
| `src/club/detector.ts` | Learns a fidget's sound and picks its clicks out of the microphone |
| `src/club/store.ts` | Everything Fidget Club reads and writes |
| `src/club/play.ts`, `src/club/admin.ts` | The phone app and the admin page |
| `firestore.rules` | Who may read and write what |

## Safety

The switch is a small part. These toys are not for children under 3, or anyone who still puts toys in their mouth. Glue the button and switch in place for a child. The checks are not a toy safety certification.
