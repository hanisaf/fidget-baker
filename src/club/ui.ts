import '@fontsource-variable/fredoka';
import '@fontsource-variable/nunito';
import '../style.css';
import './club.css';
import type { Auth } from 'firebase/auth';
import { h, svg } from '../dom.ts';
import { PRESETS } from '../presets.ts';
import { LOCAL, signInGoogle, signInTest } from './firebase.ts';

export const CHARACTERS = PRESETS.map((p) => ({ id: p.spec.species, main: p.spec.colors.main, dark: p.spec.colors.dark }));
export const plural = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? '' : 's'}`;

/** A keycap with the character's colours and a face. */
export function cap(character: string) {
  const c = CHARACTERS.find((x) => x.id === character) ?? CHARACTERS[0];
  return svg(`<svg class="cap" viewBox="0 0 100 100" aria-hidden="true">
    <rect x="8" y="20" width="84" height="74" rx="24" fill="${c.main}"/><rect x="8" y="20" width="84" height="74" rx="24" fill="#0004"/>
    <g class="top"><rect x="8" y="6" width="84" height="74" rx="24" fill="${c.main}"/>
    <circle cx="34" cy="40" r="6" fill="${c.dark}"/><circle cx="66" cy="40" r="6" fill="${c.dark}"/>
    <path d="M42 53q8 8 16 0" fill="none" stroke="${c.dark}" stroke-width="4" stroke-linecap="round"/></g></svg>`);
}

const note = h('div', { className: 'note', role: 'status', hidden: true });
let timer = 0;
export function say(text: string) {
  if (!note.isConnected) document.body.append(note);
  note.textContent = text; note.hidden = false;
  clearTimeout(timer); timer = window.setTimeout(() => { note.hidden = true; }, 5000);
}
/** Run something that may fail and tell the person if it does. */
export async function attempt(job: () => Promise<unknown>): Promise<boolean> {
  try { await job(); return true; } catch (e) {
    const code = (e as { code?: string }).code ?? '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') return false;
    say(code === 'permission-denied' ? 'That was not allowed. It may have changed, so check and try again.' : code === 'unavailable' ? 'No connection. Try again when you are online.' : (e as Error).message);
    return false;
  }
}

export function signInView(auth: Auth, title: string, about: string) {
  return h('section', { className: 'welcome' }, cap('cat'), h('h1', null, title), h('p', null, about),
    // Google sign-in needs the real project, so the local copy offers only its test accounts.
    LOCAL ? [h('p', { className: 'hint' }, 'This is the local test copy. Pick a test account:'),
      h('div', { className: 'row' }, ['ann', 'ben', 'admin'].map((who) => h('button', { className: 'key', onclick: () => attempt(() => signInTest(auth, who)) }, who)))]
      : h('button', { className: 'key primary big', onclick: () => attempt(() => signInGoogle(auth)) }, 'Sign in with Google'));
}
