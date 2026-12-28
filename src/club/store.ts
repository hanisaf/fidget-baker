/** Everything Fidget Club reads and writes. firestore.rules enforces the same shapes on the server. */
import {
  addDoc, collection, deleteDoc, doc, getDoc, getDocs, increment, limit, onSnapshot, orderBy, query, serverTimestamp, setDoc, updateDoc, where, writeBatch,
  type Firestore,
} from 'firebase/firestore';
import type { SoundProfile } from './detector.ts';

export interface User { name: string; clubId: string | null; clicks: number; lastFidget: string | null }
export interface Fidget { id: string; owner: string; name: string; character: string; sound: SoundProfile | null; clicks: number; blocked: boolean }
export interface Club { id: string; name: string; about: string; open: boolean }
export interface Member { id: string; name: string; clicks: number }
type Fail = (e: Error) => void;

/** The most clicks the rules accept in one go. */
export const MAX_BATCH = 600;
export const BOARD_SIZE = 50;

export class Store {
  constructor(private db: Firestore) {}
  private user(uid: string) { return doc(this.db, 'users', uid); }
  private member(club: string, uid: string) { return doc(this.db, 'clubs', club, 'members', uid); }

  // ---------- players ----------
  createUser(uid: string, name: string) { return setDoc(this.user(uid), { name, clubId: null, clicks: 0, lastFidget: null, lastSync: serverTimestamp() }); }
  watchUser(uid: string, cb: (u: User | null) => void, fail: Fail) { return onSnapshot(this.user(uid), (s) => cb((s.data() as User) ?? null), fail); }
  rename(uid: string, name: string, club: string | null) {
    const b = writeBatch(this.db);
    b.update(this.user(uid), { name });
    if (club) b.update(this.member(club, uid), { name });
    return b.commit();
  }

  // ---------- fidgets ----------
  watchFidgets(uid: string, cb: (f: Fidget[]) => void, fail: Fail) {
    return onSnapshot(query(collection(this.db, 'fidgets'), where('owner', '==', uid)), (s) =>
      cb(s.docs.map((d) => ({ id: d.id, ...d.data() }) as Fidget).sort((a, b) => a.name.localeCompare(b.name))), fail);
  }
  async addFidget(uid: string, f: Pick<Fidget, 'name' | 'character' | 'sound'>) {
    return (await addDoc(collection(this.db, 'fidgets'), { ...f, owner: uid, clicks: 0, blocked: false, created: serverTimestamp() })).id;
  }
  editFidget(id: string, f: Pick<Fidget, 'name' | 'character' | 'sound'>) { return updateDoc(doc(this.db, 'fidgets', id), { ...f }); }
  deleteFidget(id: string) { return deleteDoc(doc(this.db, 'fidgets', id)); }

  /** Add clicks to the player, the fidget and, when in a club, the leaderboard. All or nothing. */
  addClicks(uid: string, fidget: string, n: number, club: string | null) {
    const b = writeBatch(this.db), clicks = increment(n);
    b.update(this.user(uid), { clicks, lastFidget: fidget, lastSync: serverTimestamp() });
    b.update(doc(this.db, 'fidgets', fidget), { clicks });
    if (club) b.update(this.member(club, uid), { clicks });
    return b.commit();
  }

  // ---------- clubs ----------
  watchClubs(cb: (c: Club[]) => void, fail: Fail) {
    return onSnapshot(query(collection(this.db, 'clubs'), orderBy('name')), (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }) as Club)), fail);
  }
  watchBoard(club: string, cb: (m: Member[]) => void, fail: Fail) {
    return onSnapshot(query(collection(this.db, 'clubs', club, 'members'), orderBy('clicks', 'desc'), limit(BOARD_SIZE)), (s) =>
      cb(s.docs.map((d) => ({ id: d.id, ...d.data() }) as Member)), fail);
  }
  watchMember(club: string, uid: string, cb: (m: Member | null) => void, fail: Fail) {
    return onSnapshot(this.member(club, uid), (s) => cb(s.exists() ? ({ id: uid, ...s.data() } as Member) : null), fail);
  }
  joinClub(uid: string, name: string, club: string, from: string | null) {
    const b = writeBatch(this.db);
    if (from && from !== club) b.delete(this.member(from, uid));
    b.update(this.user(uid), { clubId: club });
    b.set(this.member(club, uid), { name, clicks: 0, joined: serverTimestamp() });
    return b.commit();
  }
  leaveClub(uid: string, club: string) {
    const b = writeBatch(this.db);
    b.delete(this.member(club, uid));
    b.update(this.user(uid), { clubId: null });
    return b.commit();
  }

  // ---------- admin ----------
  async isAdmin(email: string) { return (await getDoc(doc(this.db, 'admins', email))).exists(); }
  createClub(c: Omit<Club, 'id'>) { return addDoc(collection(this.db, 'clubs'), { ...c, created: serverTimestamp() }); }
  editClub(id: string, c: Partial<Omit<Club, 'id'>>) { return updateDoc(doc(this.db, 'clubs', id), c); }
  /** Members go first: they are separate documents and would otherwise be left behind. */
  async deleteClub(id: string) {
    for (;;) {
      const some = await getDocs(query(collection(this.db, 'clubs', id, 'members'), limit(400)));
      if (some.empty) break;
      const b = writeBatch(this.db);
      some.forEach((d) => b.delete(d.ref));
      await b.commit();
    }
    await deleteDoc(doc(this.db, 'clubs', id));
  }
  removeMember(club: string, uid: string) { return deleteDoc(this.member(club, uid)); }
  watchAllFidgets(cb: (f: Fidget[]) => void, fail: Fail) {
    return onSnapshot(query(collection(this.db, 'fidgets'), orderBy('clicks', 'desc'), limit(200)), (s) => cb(s.docs.map((d) => ({ id: d.id, ...d.data() }) as Fidget)), fail);
  }
  blockFidget(id: string, blocked: boolean) { return updateDoc(doc(this.db, 'fidgets', id), { blocked }); }
  async userName(uid: string) { return ((await getDoc(this.user(uid))).data() as User | undefined)?.name ?? 'Unknown'; }
}
