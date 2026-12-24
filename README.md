# Fidget Baker

Design a cute animal with a mechanical keyboard switch inside, try the click on a workbench, and export files to 3D print it.

```
npm install
npm start        # builds, then serves http://localhost:4173
npm run dev      # development server on http://localhost:5173
npm test
```

## How it works

1. **Design.** Start from one of 19 characters or a photo, then change it in plain words, with sliders, or both. Every version is kept in the strip at the bottom, so you can go back.
2. **Workbench.** Press it with five kinds of switch, hear it, see the force curve, slice it open and take it apart. Checks measure travel, socket, wall thickness, balance, button weight, part size and supports on the real geometry.
3. **Print.** Print the small fit test first, set the fit, then download a multi-part colour 3MF or STL files.

Each animal is two parts: a body that holds the switch and a button that sits on its stem. For most animals the head is the button. For a turtle, ladybug or hedgehog it is the back.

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

## Code map

| File | What it does |
|---|---|
| `src/spec.ts` | The design spec. One table drives the sliders, validation and Claude's schema |
| `src/presets.ts` | The 19 characters |
| `src/critter.ts` | Turns a spec into shapes |
| `src/engine.ts` | Solid modelling: smooth bodies, switch socket, clearance for the button |
| `src/switch.ts` | Switch dimensions, clearances and force curves |
| `src/checks.ts` | Workbench checks |
| `src/export.ts` | STL and 3MF |
| `src/claude.ts` | Asks Claude for a design, from the local server or the browser |
| `server/ai.ts` | Local endpoint, for credentials kept on this computer |
| `src/offline.ts` | Photo colours and simple requests without Claude |

## Safety

The switch is a small part. These toys are not for children under 3, or anyone who still puts toys in their mouth. Glue the button and switch in place for a child. The checks are not a toy safety certification.
