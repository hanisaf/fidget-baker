/** Checks firestore.rules through the app's own store. Needs the emulator: npm run test:rules */
import { deleteApp, initializeApp, type FirebaseApp } from 'firebase/app';
import { Timestamp, connectFirestoreEmulator, doc, getDoc, getFirestore, setDoc, updateDoc, type Firestore } from 'firebase/firestore';
import { afterAll, beforeEach, describe, expect, test } from 'vitest';
import { Store } from '../src/club/store.ts';

const host = process.env.FIRESTORE_EMULATOR_HOST;
const apps: FirebaseApp[] = [];
function open(token: any): Firestore {
  const app = initializeApp({ projectId: 'demo-rules' }, `t${apps.length}`), db = getFirestore(app), [name, port] = host!.split(':');
  apps.push(app);
  connectFirestoreEmulator(db, name, Number(port), { mockUserToken: token });
  return db;
}
const person = (uid: string) => open({ sub: uid, email: `${uid}@example.com`, email_verified: true });
const denied = (p: Promise<unknown>) => expect(p).rejects.toMatchObject({ code: 'permission-denied' });
const read = async (db: Firestore, ...path: [string, ...string[]]) => (await getDoc(doc(db, ...path))).data();

describe.skipIf(!host)('firestore rules', () => {
  let root: Firestore, ann: Firestore, ben: Firestore, boss: Firestore, A: Store, B: Store, X: Store, club: string, fidget: string;
  const wind = (uid: string, seconds: number) => updateDoc(doc(root, 'users', uid), { lastSync: Timestamp.fromMillis(Date.now() - seconds * 1000) });
  beforeEach(async () => {
    await fetch(`http://${host}/emulator/v1/projects/demo-rules/databases/(default)/documents`, { method: 'DELETE' });
    root = open('owner'); ann = person('ann'); ben = person('ben'); boss = person('boss');
    A = new Store(ann); B = new Store(ben); X = new Store(boss);
    await setDoc(doc(root, 'admins', 'boss@example.com'), {});
    club = (await X.createClub({ name: 'Clackers', about: '', open: true })).id;
    await A.createUser('ann', 'Ann'); await B.createUser('ben', 'Ben');
    fidget = await A.addFidget('ann', { name: 'Marmalade', character: 'cat', sound: null });
    await A.joinClub('ann', 'Ann', club, null);
  });
  afterAll(async () => { await Promise.all(apps.map(deleteApp)); });

  test('clicks reach the player, the fidget and the leaderboard', async () => {
    await wind('ann', 60);
    await A.addClicks('ann', fidget, 100, club);
    expect(await read(ann, 'users', 'ann')).toMatchObject({ clicks: 100 });
    expect(await read(ann, 'fidgets', fidget)).toMatchObject({ clicks: 100 });
    expect(await read(ben, 'clubs', club, 'members', 'ann')).toMatchObject({ clicks: 100 });
  });
  test('impossible clicking is refused', async () => {
    await wind('ann', 10);
    await denied(A.addClicks('ann', fidget, 200, club));
    await wind('ann', 3600);
    await denied(A.addClicks('ann', fidget, 601, club));
    await A.addClicks('ann', fidget, 600, club);
    await denied(A.addClicks('ann', fidget, 100, club));
    await denied(A.addClicks('ann', fidget, -5, club));
  });
  test('scores cannot be written directly', async () => {
    await denied(updateDoc(doc(ann, 'clubs', club, 'members', 'ann'), { clicks: 999 }));
    await denied(updateDoc(doc(ann, 'fidgets', fidget), { clicks: 999 }));
    await denied(updateDoc(doc(ann, 'users', 'ann'), { clicks: 999 }));
    await denied(updateDoc(doc(ben, 'clubs', club, 'members', 'ann'), { clicks: 0 }));
  });
  test("someone else's or a blocked fidget cannot count", async () => {
    await wind('ben', 60); await denied(B.addClicks('ben', fidget, 5, null));
    await X.blockFidget(fidget, true);
    await wind('ann', 60); await denied(A.addClicks('ann', fidget, 5, club));
    await denied(A.blockFidget(fidget, false));
  });
  test('players cannot read each other or do admin work', async () => {
    await denied(getDoc(doc(ben, 'users', 'ann')));
    await denied(getDoc(doc(ben, 'fidgets', fidget)));
    await denied(B.createClub({ name: 'Mine', about: '', open: true }));
    await denied(B.deleteClub(club));
    await denied(setDoc(doc(ben, 'admins', 'ben@example.com'), {}));
    expect(await B.isAdmin('ben@example.com')).toBe(false);
    expect(await X.isAdmin('boss@example.com')).toBe(true);
  });
  test('an unverified email is not an admin', async () => {
    const fake = new Store(open({ sub: 'fake', email: 'boss@example.com', email_verified: false }));
    await denied(fake.createClub({ name: 'Mine', about: '', open: true }));
  });
  test('joining, renaming, switching and leaving', async () => {
    await A.rename('ann', 'Annie', club);
    expect(await read(ann, 'clubs', club, 'members', 'ann')).toMatchObject({ name: 'Annie' });
    const second = (await X.createClub({ name: 'Thockers', about: '', open: true })).id;
    await A.joinClub('ann', 'Annie', second, club);
    expect(await read(ann, 'clubs', club, 'members', 'ann')).toBeUndefined();
    await A.leaveClub('ann', second);
    await X.editClub(second, { open: false });
    await denied(B.joinClub('ben', 'Ben', second, null));
    await denied(B.joinClub('ben', 'Ann', club, null));
  });
  test('an admin can delete a club, and its members can still count', async () => {
    await X.deleteClub(club);
    expect(await read(root, 'clubs', club, 'members', 'ann')).toBeUndefined();
    await wind('ann', 60);
    await A.addClicks('ann', fidget, 5, null);
  });
});
