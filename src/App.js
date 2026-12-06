// App.js
// Private site (2026-12-05): nothing is shown until the owner signs in with Google.
// Anyone else sees only the sign-in screen; a non-owner account is told so and can sign out.
import React, { useEffect, useState } from 'react';
import { getAuth, onAuthStateChanged, signInWithPopup, signInWithCredential, signInWithCustomToken, GoogleAuthProvider, signOut } from 'firebase/auth';
import WorkoutChart from './WorkoutChart'; // importing it also initializes the Firebase app used by getAuth()
import { handedGoogleIdToken } from './handoff';
import './App.css';

const OWNER_UID = 'G6LOOmF0nfQl8IeMeLGIDzEptYj1';

function App() {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const auth = getAuth();
    // MyStats opens this page with #googleIdToken (handoff.js); older callers used ?googleIdToken / ?authToken.
    // Sign in with it, then strip it.
    const params = new URLSearchParams(window.location.search);
    const idt = handedGoogleIdToken || params.get('googleIdToken'), tok = params.get('authToken');
    const signIn = idt ? signInWithCredential(auth, GoogleAuthProvider.credential(idt)) : tok ? signInWithCustomToken(auth, tok) : null;
    if (signIn) {
      signIn.catch(err => console.warn('URL-token sign-in failed:', err.message));
      params.delete('googleIdToken'); params.delete('authToken');
      const rest = params.toString();
      window.history.replaceState({}, '', window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash);
    }
    return onAuthStateChanged(auth, u => { setUser(u); setReady(true); });
  }, []);

  if (!ready) return <div className="gate" />;
  if (!user || user.uid !== OWNER_UID) {
    const auth = getAuth();
    return (
      <div className="gate">
        <div className="gate-card">
          <div className="gate-title">Private</div>
          {user
            ? <><div className="gate-sub">This account has no access.</div><button className="gate-btn" onClick={() => signOut(auth).catch(() => {})}>Sign out</button></>
            : <button className="gate-btn" onClick={() => signInWithPopup(auth, new GoogleAuthProvider()).catch(() => {})}>Sign in</button>}
        </div>
      </div>
    );
  }
  return (
    <div className="app">
      <main className="app-content">
        <WorkoutChart />
      </main>
    </div>
  );
}

export default App;
