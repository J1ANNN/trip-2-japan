// Just enough of Firebase Auth: window.fakeCloud.user is who is signed in
const listeners = [];
const auth = { currentUser: window.fakeCloud.user };
const change = (user) => {
  auth.currentUser = user;
  listeners.forEach((fn) => fn(user));
};
export const indexedDBLocalPersistence = {};
export const browserLocalPersistence = {};
export const browserPopupRedirectResolver = {};
export class GoogleAuthProvider {
  setCustomParameters() {}
}
export const initializeAuth = () => auth;
export const getRedirectResult = async () => null;
export const onAuthStateChanged = (_, fn) => {
  listeners.push(fn);
  setTimeout(() => fn(auth.currentUser), 0);
};
export const signInWithPopup = async () => change(window.fakeCloud.account);
export const signInWithRedirect = signInWithPopup;
export const signOut = async () => change(null);
