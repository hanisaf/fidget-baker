import { onAuthStateChanged, signOut } from 'firebase/auth';
import { h } from '../dom.ts';
import { connect } from './firebase.ts';
import { Store, type Club, type Fidget, type Member } from './store.ts';
import { attempt, cap, plural, say, signInView } from './ui.ts';

const app = document.querySelector<HTMLElement>('#app')!;
const { auth, db } = await connect().catch((e: Error) => { app.replaceChildren(h('section', { className: 'welcome' }, cap('cat'), h('p', null, e.message))); throw e; });
const store = new Store(db);

let clubs: Club[] = [], fidgets: Fidget[] = [], members: Member[] = [];
let openClub: string | null = null, stopMembers = () => {}, stops: (() => void)[] = [];
const names = new Map<string, string>();
const fail = (e: Error) => { if (auth.currentUser) say(e.message); };
// The forms sit outside the lists, so live updates never wipe what is being typed.
const formBox = h('div'), clubBox = h('div', { className: 'stack' }), fidgetBox = h('div', { className: 'stack' });

onAuthStateChanged(auth, async (u) => {
  stops.forEach((f) => f()); stops = []; stopMembers(); stopMembers = () => {}; openClub = null;
  if (!u) { app.replaceChildren(signInView(auth, 'Fidget Club admin', 'Set up clubs and look after fidgets.')); return; }
  const email = u.email ?? '';
  const ok = await store.isAdmin(email).catch((e) => { fail(e); return false; });
  if (auth.currentUser?.uid !== u.uid) return;
  const out = h('button', { className: 'key small', onclick: () => signOut(auth) }, 'Sign out');
  if (!ok) {
    app.replaceChildren(h('section', { className: 'welcome' }, h('h1', null, 'Not an admin'),
      h('p', null, `To let ${email} in, add a document with that address as its ID to the "admins" collection in the Firebase console.`), out));
    return;
  }
  app.replaceChildren(h('main', { className: 'screen wide stack' },
    h('div', { className: 'row between' }, h('h1', null, 'Fidget Club admin'), out),
    h('h2', null, 'Clubs'), formBox, clubBox, h('h2', null, 'Fidgets'), fidgetBox));
  clubForm(null);
  stops = [
    store.watchClubs((v) => { clubs = v; showClubs(); }, fail),
    store.watchAllFidgets(async (v) => {
      fidgets = v; showFidgets();
      const missing = [...new Set(v.map((f) => f.owner))].filter((o) => !names.has(o));
      if (!missing.length) return;
      await Promise.all(missing.map(async (o) => { names.set(o, await store.userName(o).catch(() => 'Unknown')); }));
      showFidgets();
    }, fail),
  ];
});

function clubForm(c: Club | null) {
  const name = h('input', { type: 'text', maxLength: 40, required: true, value: c?.name ?? '' });
  const about = h('input', { type: 'text', maxLength: 200, value: c?.about ?? '' });
  formBox.replaceChildren(h('form', { className: 'club-form', onsubmit: async (e: Event) => {
    e.preventDefault();
    const v = { name: name.value.trim(), about: about.value.trim() };
    if (v.name && await attempt(() => (c ? store.editClub(c.id, v) : store.createClub({ ...v, open: true })))) clubForm(null);
  } }, h('label', null, 'Name', name), h('label', null, 'About (optional)', about),
  h('div', { className: 'row' }, h('button', { className: 'key primary' }, c ? 'Save club' : 'Create club'), c && h('button', { type: 'button', className: 'key', onclick: () => clubForm(null) }, 'Cancel'))));
  if (c) { formBox.scrollIntoView({ block: 'center' }); name.focus(); }
}

function toggleMembers(id: string) {
  stopMembers(); stopMembers = () => {}; members = [];
  openClub = openClub === id ? null : id;
  if (openClub) stopMembers = store.watchBoard(openClub, (v) => { members = v; showClubs(); }, fail);
  showClubs();
}
function showClubs() {
  const small = (label: string, onclick: () => void) => h('button', { className: 'key small', onclick }, label);
  clubBox.replaceChildren(...(clubs.length ? clubs.map((c) => h('div', { className: 'card column' },
    h('div', { className: 'row between' }, h('div', null, h('b', null, c.name), !c.open && ' (closed to new members)', c.about && h('p', null, c.about)),
      h('div', { className: 'row' }, small(openClub === c.id ? 'Hide members' : 'Members', () => toggleMembers(c.id)), small('Edit', () => clubForm(c)),
        small(c.open ? 'Close' : 'Open', () => void attempt(() => store.editClub(c.id, { open: !c.open }))),
        small('Delete', () => { if (confirm(`Delete ${c.name} and its leaderboard? This cannot be undone.`)) { if (openClub === c.id) toggleMembers(c.id); void attempt(() => store.deleteClub(c.id)); } }))),
    openClub === c.id && (members.length ? h('ol', { className: 'board' }, members.map((m, i) => h('li', null, h('b', null, i + 1), h('span', null, m.name), h('output', null, m.clicks.toLocaleString()),
      small('Remove', () => { if (confirm(`Remove ${m.name} from ${c.name}? Their clicks there are deleted.`)) void attempt(() => store.removeMember(c.id, m.id)); }))))
      : h('p', { className: 'hint' }, 'No members yet.')))) : [h('p', { className: 'hint' }, 'No clubs yet. Create the first one above.')]));
}
function showFidgets() {
  fidgetBox.replaceChildren(...(fidgets.length ? fidgets.map((f) => h('div', { className: 'card' }, cap(f.character),
    h('div', null, h('b', null, f.name), h('p', null, `${names.get(f.owner) ?? ''}, ${plural(f.clicks, 'click')}${f.blocked ? ', blocked' : ''}`)),
    h('div', { className: 'row' },
      h('button', { className: 'key small', onclick: () => attempt(() => store.blockFidget(f.id, !f.blocked)) }, f.blocked ? 'Unblock' : 'Block'),
      h('button', { className: 'key small', onclick: () => { if (confirm(`Delete ${f.name}? This cannot be undone.`)) void attempt(() => store.deleteFidget(f.id)); } }, 'Delete'))))
    : [h('p', { className: 'hint' }, 'No fidgets registered yet.')]));
}
