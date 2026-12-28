import { onAuthStateChanged, signOut } from 'firebase/auth';
import { h } from '../dom.ts';
import { Counter, PRESSES, PRESS_GAP_MS, groupPresses, learn, type Hit, type SoundProfile } from './detector.ts';
import { connect } from './firebase.ts';
import { listen } from './mic.ts';
import { BOARD_SIZE, MAX_BATCH, Store, type Club, type Fidget, type Member, type User } from './store.ts';
import { CHARACTERS, attempt, cap, plural, say, signInView } from './ui.ts';

type Tab = 'click' | 'club' | 'fidgets';
const SYNC_MS = 10_000;
const app = document.querySelector<HTMLElement>('#app')!;

const { auth, db } = await connect().catch((e: Error) => { app.replaceChildren(h('section', { className: 'welcome' }, cap('cat'), h('p', null, e.message))); throw e; });
const store = new Store(db);

const S = {
  uid: '', tab: 'click' as Tab,
  user: undefined as User | null | undefined,
  fidgets: null as Fidget[] | null,
  clubs: null as Club[] | null,
  board: [] as Member[],
  member: null as Member | null,
  chosen: '',
  session: 0,
  /** Clicks heard but not yet accepted by the server, per fidget. Kept on the phone so none are lost. */
  pending: {} as Record<string, number>,
  sending: null as { id: string; n: number } | null,
  /** Set while a form is open, so that live updates do not wipe what is being typed. */
  form: null as HTMLElement | null,
};
let mic: { stop(): void } | null = null;
let starting = false;
let counter: Counter | null = null;
let wake: { release(): Promise<void> } | null = null;

// ---------- live data ----------
let stops: (() => void)[] = [], clubStops: (() => void)[] = [], watchedClub: string | null = null;
const fail = (e: Error) => { if (auth.currentUser) say(e.message); };
onAuthStateChanged(auth, (u) => {
  [...stops, ...clubStops].forEach((f) => f()); stops = []; clubStops = []; watchedClub = null;
  stopCounting();
  Object.assign(S, { uid: u?.uid ?? '', user: undefined, fidgets: null, clubs: null, board: [], member: null, form: null, tab: 'click', session: 0, pending: {}, chosen: '' });
  if (u) {
    S.pending = read(`fidgetclub.pending.${u.uid}`, {});
    S.chosen = read(`fidgetclub.chosen.${u.uid}`, '');
    stops = [
      store.watchUser(u.uid, (v) => { S.user = v; watchClub(v?.clubId ?? null); render(); }, fail),
      store.watchFidgets(u.uid, (v) => { S.fidgets = v; if (mic && (!fidget() || fidget()!.blocked)) stopCounting(); render(); }, fail),
      store.watchClubs((v) => { S.clubs = v; render(); }, fail),
    ];
  }
  render();
});
function watchClub(id: string | null) {
  if (id === watchedClub) return;
  clubStops.forEach((f) => f()); clubStops = []; watchedClub = id; S.board = []; S.member = null;
  if (id) clubStops = [
    store.watchBoard(id, (v) => { S.board = v; render(); }, fail),
    store.watchMember(id, S.uid, (v) => { S.member = v; render(); }, fail),
  ];
}
function read<T>(key: string, fallback: T): T { try { return JSON.parse(localStorage.getItem(key) ?? '') ?? fallback; } catch { return fallback; } }
function write(key: string, v: unknown) { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private window: carry on without */ } }

const fidget = () => S.fidgets?.find((f) => f.id === S.chosen) ?? S.fidgets?.[0] ?? null;
/** The club you are a member of. An admin can remove you, so clubId alone is not enough. */
const club = () => (S.member && S.user?.clubId && S.clubs?.find((c) => c.id === S.user!.clubId)) || null;
/** Heard but not yet in the numbers Firestore shows. Firestore shows a batch as soon as it is sent. */
const extra = (id: string) => (S.pending[id] ?? 0) - (S.sending?.id === id ? S.sending.n : 0);
const extraAll = () => Object.keys(S.pending).reduce((n, id) => n + extra(id), 0);

// ---------- counting ----------
function clicked(id: string) {
  S.pending[id] = (S.pending[id] ?? 0) + 1;
  S.session++;
  write(`fidgetclub.pending.${S.uid}`, S.pending);
  const c = document.querySelector('.press .cap');
  c?.classList.remove('down'); void (c as HTMLElement | null)?.getBoundingClientRect(); c?.classList.add('down');
  showCounts();
}
function showCounts() {
  const f = fidget(), set = (id: string, n: number) => { const e = document.getElementById(id); if (e) e.textContent = n.toLocaleString(); };
  set('session', S.session);
  if (f) set('total', f.clicks + extra(f.id));
}
async function startCounting() {
  const f = fidget();
  if (!f?.sound || mic || starting) return;
  starting = true; render();
  try {
    counter = new Counter(f.sound, () => clicked(f.id));
    counter.sensitivity = read(`fidgetclub.sensitivity.${f.id}`, 0);
    S.session = 0;
    mic = await listen((x) => counter?.hit(x), () => { stopCounting(); say('The microphone was taken by something else. Start again when ready.'); });
    if (document.hidden || S.form || !S.uid) stopCounting();
    else wake = await (navigator as any).wakeLock?.request('screen').catch(() => null) ?? null;
  } catch (e) { say((e as Error).message); }
  starting = false; render();
}
function stopCounting() {
  mic?.stop(); mic = null; counter = null;
  void wake?.release().catch(() => {}); wake = null;
  void sync(); render();
}
async function sync() {
  if (S.sending || !S.uid || !S.fidgets || !S.user) return;
  const uid = S.uid;
  // A deleted or blocked fidget can no longer take clicks.
  for (const id of Object.keys(S.pending)) if (!S.pending[id] || !S.fidgets.some((f) => f.id === id && !f.blocked)) delete S.pending[id];
  const id = Object.keys(S.pending)[0];
  if (!id) return;
  const n = Math.min(S.pending[id], MAX_BATCH);
  S.sending = { id, n };
  try {
    await store.addClicks(uid, id, n, club() ? S.user.clubId : null);
    if (S.uid === uid) { S.pending[id] -= n; write(`fidgetclub.pending.${uid}`, S.pending); }
  } catch { /* Kept, and sent again with the next round. */ }
  S.sending = null;
  if (S.uid === uid) showCounts();
}
setInterval(() => void sync(), SYNC_MS);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return;
  if (mic) { stopCounting(); say('Counting stopped because the app was in the background.'); }
  else void sync();
});

// ---------- screens ----------
function render() {
  if (S.form) { if (S.form.parentElement !== app) app.replaceChildren(S.form); return; }
  if (!S.uid) { app.replaceChildren(signInView(auth, 'Fidget Club', 'Count your clicks, join a club and see who fidgets most.')); return; }
  if (S.user === undefined || !S.fidgets || !S.clubs) { app.replaceChildren(h('p', { className: 'welcome busy' }, 'Loading')); return; }
  if (S.user === null) { openForm(nameForm()); return; }
  if (!S.fidgets.length && S.tab === 'click') S.tab = 'fidgets';
  const tab = (id: Tab, label: string) => h('button', { 'aria-current': S.tab === id ? 'page' : null, onclick: () => { S.tab = id; render(); } }, label);
  const top = app.querySelector('.screen')?.scrollTop ?? 0, same = app.dataset.tab === S.tab;
  const screen = h('main', { className: 'screen' }, S.tab === 'click' ? clickView() : S.tab === 'club' ? clubView() : fidgetsView());
  app.dataset.tab = S.tab;
  app.replaceChildren(screen, h('nav', { className: 'tabs', 'aria-label': 'Screens' }, tab('click', 'Click'), tab('club', 'Club'), tab('fidgets', 'My fidgets')));
  if (same) screen.scrollTop = top;
}
function openForm(el: HTMLElement) { S.form = el; render(); }
function closeForm() { S.form = null; render(); }

function clickView() {
  const f = fidget();
  if (!f) return h('p', null, 'Add a fidget first.');
  const slider = h('input', { type: 'range', min: '-1', max: '1', step: '0.1', value: String(read(`fidgetclub.sensitivity.${f.id}`, 0)), 'aria-label': 'Sensitivity',
    oninput: () => { write(`fidgetclub.sensitivity.${f.id}`, Number(slider.value)); if (counter) counter.sensitivity = Number(slider.value); } });
  const c = club();
  return h('div', { className: 'press' },
    S.fidgets!.length > 1
      ? h('select', { 'aria-label': 'Fidget', disabled: !!mic || starting, onchange: (e: Event) => { S.chosen = (e.target as HTMLSelectElement).value; write(`fidgetclub.chosen.${S.uid}`, S.chosen); S.session = 0; render(); } },
        S.fidgets!.map((x) => h('option', { value: x.id, selected: x.id === f.id }, x.name)))
      : h('h1', null, f.name),
    cap(f.character),
    h('div', { className: 'big-number', id: 'session' }, S.session.toLocaleString()),
    h('p', null, h('span', { id: 'total' }, (f.clicks + extra(f.id)).toLocaleString()), ' clicks in all', c && `, playing for ${c.name}`),
    f.blocked ? h('p', { className: 'reply error' }, 'An admin has blocked this fidget, so it cannot count clicks.')
      : !f.sound ? h('button', { className: 'key primary big', onclick: () => openForm(fidgetForm(f)) }, 'Learn its sound')
      : h('button', { className: 'key primary big', disabled: starting, onclick: () => (mic ? stopCounting() : startCounting()) }, mic ? 'Stop' : starting ? 'Starting' : 'Start counting'),
    f.sound && !f.blocked && h('label', { className: 'slider sensitivity' }, h('span', null, 'Sensitivity'), slider,
      h('span', { className: 'hint' }, 'Missing clicks? Move right. Counting other sounds? Move left.')));
}

function clubView() {
  const mine = club();
  const others = S.clubs!.filter((c) => c.id !== mine?.id);
  const join = async (c: Club) => {
    if (mine && !confirm(`Leave ${mine.name} for ${c.name}? You start from 0 there, and your row in ${mine.name} is deleted.`)) return;
    await attempt(() => store.joinClub(S.uid, S.user!.name, c.id, mine?.id ?? null));
  };
  const rows = S.board.map((m, i) => {
    const me = m.id === S.uid;
    return h('li', { className: me ? 'me' : '' }, h('b', null, i + 1), h('span', null, m.name, me && ' (you)'), h('output', null, (m.clicks + (me ? extraAll() : 0)).toLocaleString()));
  });
  if (mine && S.member && S.board.length >= BOARD_SIZE && !S.board.some((m) => m.id === S.uid))
    rows.push(h('li', { className: 'me' }, h('b', null, `${BOARD_SIZE}+`), h('span', null, `${S.member.name} (you)`), h('output', null, (S.member.clicks + extraAll()).toLocaleString())));
  return h('div', { className: 'stack' },
    mine && [h('h1', null, mine.name), mine.about && h('p', null, mine.about), h('ol', { className: 'board' }, rows),
      h('button', { className: 'key small', onclick: () => { if (confirm(`Leave ${mine.name}? Your clicks there are deleted.`)) void attempt(() => store.leaveClub(S.uid, mine.id)); } }, 'Leave club')],
    h(mine ? 'h2' : 'h1', null, mine ? 'Other clubs' : 'Join a club'),
    others.length ? others.map((c) => h('div', { className: 'card' }, h('div', null, h('b', null, c.name), c.about && h('p', null, c.about)),
      c.open ? h('button', { className: 'key', onclick: () => join(c) }, 'Join') : h('span', { className: 'hint' }, 'Closed')))
      : h('p', { className: 'hint' }, mine ? 'There are no other clubs.' : 'There are no clubs yet. An admin has to set one up.'));
}

function fidgetsView() {
  return h('div', { className: 'stack' }, h('h1', null, 'My fidgets'),
    !S.fidgets!.length && h('p', null, 'Add your fidget and let the app learn how it sounds.'),
    S.fidgets!.map((f) => h('div', { className: 'card' }, cap(f.character),
      h('div', null, h('b', null, f.name), h('p', null, f.blocked ? 'Blocked by an admin' : plural(f.clicks + extra(f.id), 'click'))),
      h('button', { className: 'key small', onclick: () => openForm(fidgetForm(f)) }, 'Edit'))),
    h('button', { className: 'key primary big', onclick: () => openForm(fidgetForm(null)) }, 'Add a fidget'),
    h('hr'),
    h('p', null, `Playing as ${S.user!.name}`),
    h('div', { className: 'row' }, h('button', { className: 'key small', onclick: () => openForm(nameForm(S.user!.name)) }, 'Change name'),
      h('button', { className: 'key small', onclick: async () => { stopCounting(); await signOut(auth); } }, 'Sign out')));
}

function nameForm(current?: string) {
  const input = h('input', { type: 'text', maxLength: 24, value: current ?? '', required: true, autocomplete: 'nickname' });
  return h('form', { className: 'screen stack', onsubmit: async (e: Event) => {
    e.preventDefault();
    const name = input.value.trim();
    if (!name) return;
    if (await attempt(() => (current ? store.rename(S.uid, name, club()?.id ?? null) : store.createUser(S.uid, name)))) closeForm();
  } }, h('h1', null, current ? 'Change name' : 'Pick a name'), h('label', null, 'Everyone in your club sees this name.', input),
  h('div', { className: 'row' }, h('button', { className: 'key primary big' }, 'Save'),
    current ? h('button', { className: 'key', type: 'button', onclick: closeForm }, 'Cancel')
      : h('button', { className: 'key', type: 'button', onclick: () => { S.form = null; void signOut(auth); } }, 'Sign out')));
}

function fidgetForm(f: Fidget | null) {
  stopCounting();
  let sound: SoundProfile | null = f?.sound ?? null, character = f?.character ?? CHARACTERS[0].id;
  let session: { stop(): void } | null = null, closed = false;
  const name = h('input', { type: 'text', maxLength: 30, value: f?.name ?? '', required: true });
  const picks = h('div', { className: 'picks' }, CHARACTERS.map((c) => h('button', { type: 'button', 'aria-label': c.id, 'aria-pressed': String(c.id === character), onclick: (e: Event) => {
    character = c.id;
    for (const b of picks.children) b.setAttribute('aria-pressed', String(b === e.currentTarget));
  } }, cap(c.id), c.id)));
  const dots = h('div', { className: 'dots', hidden: true }, Array.from({ length: PRESSES }, () => h('i')));
  const status = h('p', { role: 'status' });
  const learnButton = h('button', { type: 'button', className: 'key', onclick: () => (session ? end() : begin()) });
  const saveButton = h('button', { className: 'key primary big' }, f ? 'Save' : 'Add fidget');
  const show = () => {
    dots.hidden = !session; saveButton.disabled = !sound || !!session;
    learnButton.textContent = session ? 'Cancel' : sound ? 'Learn it again' : 'Learn its sound';
  };
  const end = () => { session?.stop(); session = null; status.textContent = sound ? 'Sound learned.' : 'Hold the fidget near your phone in a quiet spot.'; show(); };
  const close = () => { closed = true; session?.stop(); closeForm(); };
  async function begin() {
    learnButton.disabled = true;
    const hits: Hit[] = [];
    let done = false;
    try {
      const s = await listen((x) => {
        if (done) return;
        hits.push(x);
        const n = groupPresses(hits).length;
        [...dots.children].forEach((d, i) => d.classList.toggle('on', i < n));
        if (n < PRESSES) return;
        // Wait for the last release before learning.
        setTimeout(() => { done = true; if (session) { sound = learn(hits); end(); } }, PRESS_GAP_MS);
      }, end);
      if (closed) { s.stop(); return; }
      session = s;
      [...dots.children].forEach((d) => d.classList.remove('on'));
      status.textContent = `Click your fidget ${PRESSES} times, about once a second.`;
    } catch (e) { status.textContent = (e as Error).message; }
    learnButton.disabled = false; show();
  }
  const el = h('form', { className: 'screen stack', onsubmit: async (e: Event) => {
    e.preventDefault();
    const v = { name: name.value.trim(), character, sound };
    if (!v.name || !sound || session) return;
    saveButton.disabled = true;
    if (await attempt(async () => { if (f) await store.editFidget(f.id, v); else { S.chosen = await store.addFidget(S.uid, v); write(`fidgetclub.chosen.${S.uid}`, S.chosen); S.session = 0; S.tab = 'click'; } })) close();
    else show();
  } }, h('h1', null, f ? 'Edit fidget' : 'Add a fidget'), h('label', null, 'Name', name), h('div', null, 'Character', picks),
  h('div', { className: 'learn' }, status, dots, learnButton),
  h('div', { className: 'row' }, saveButton, h('button', { type: 'button', className: 'key', onclick: close }, 'Cancel'),
    f && h('button', { type: 'button', className: 'key', onclick: async () => {
      if (confirm(`Delete ${f.name}? Clicks already counted stay on the leaderboard.`) && await attempt(() => store.deleteFidget(f.id))) close();
    } }, 'Delete')));
  end();
  return el;
}
