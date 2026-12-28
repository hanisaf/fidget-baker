import { initializeApp, type FirebaseOptions } from 'firebase/app';
import { GoogleAuthProvider, connectAuthEmulator, getAuth, signInWithCredential, signInWithPopup, type Auth } from 'firebase/auth';
import { connectFirestoreEmulator, getFirestore, type Firestore } from 'firebase/firestore';

/** The development server always uses the local emulators, so testing never touches real clubs. */
export const LOCAL = import.meta.env.DEV;

export async function connect(): Promise<{ auth: Auth; db: Firestore }> {
  let options: FirebaseOptions = { projectId: 'demo-fidget-baker', apiKey: 'local' };
  if (!LOCAL) {
    // Firebase Hosting serves the settings of the project it belongs to, so none are kept in the code.
    const r = await fetch('/__/firebase/init.json').catch(() => null);
    options = r?.ok ? await r.json().catch(() => ({})) : {};
    if (!options.apiKey) throw new Error('Fidget Club is not set up on this site yet.');
  }
  const app = initializeApp(options), auth = getAuth(app), db = getFirestore(app);
  if (LOCAL) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
  }
  return { auth, db };
}
export const signInGoogle = (auth: Auth) => signInWithPopup(auth, new GoogleAuthProvider());
/** Emulator only: the real service rejects made-up credentials like this. "admin" is made an admin on the way in. */
export async function signInTest(auth: Auth, who: string) {
  if (who === 'admin') await fetch('http://127.0.0.1:8080/v1/projects/demo-fidget-baker/databases/(default)/documents/admins/admin@example.com',
    { method: 'PATCH', headers: { Authorization: 'Bearer owner', 'Content-Type': 'application/json' }, body: '{"fields":{}}' });
  return signInWithCredential(auth, GoogleAuthProvider.credential(JSON.stringify({ sub: who, email: `${who}@example.com`, email_verified: true })));
}
