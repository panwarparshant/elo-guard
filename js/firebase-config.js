/* Elo Guard — Firebase project settings for the optional Google sign-in.
 * Copied from the Firebase console (Project settings > Your apps > Web app "Elo Guard").
 * These values are public by design: they name the project. What keeps each person's data private is
 * the Firestore rule in firestore.rules (no other signed-in person can read or write someone's users/{uid}).
 * Set this to null and sign-in turns off: the site then works browser-only, exactly as before. */
window.EG_FIREBASE = {
  apiKey: 'AIzaSyBHHZEjDnW_mHHhKgTovYMMW0PROdbxrWM',
  authDomain: 'elo-guard.firebaseapp.com',
  projectId: 'elo-guard',
  storageBucket: 'elo-guard.firebasestorage.app',
  messagingSenderId: '970098472137',
  appId: '1:970098472137:web:9fdbb5633862490cad4918'
};
