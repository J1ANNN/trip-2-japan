// Just enough of Firestore, in memory: window.fakeCloud.docs is { "users/u1/trips/x": {…} }
const { docs, writes } = window.fakeCloud;
const listeners = new Set();
const now = () => ({ toMillis: () => Date.now() });
const snapshot = (path) => ({
  id: path.split("/").pop(),
  exists: () => path in docs,
  get: (field) => {
    const value = (docs[path] || {})[field];
    return field === "updatedAt" && typeof value === "number" ? { toMillis: () => value } : value;
  },
  metadata: { fromCache: false, hasPendingWrites: false }
});
const inside = (path) => Object.keys(docs).filter((key) => key.startsWith(`${path}/`) && !key.slice(path.length + 1).includes("/"));
const look = (ref) =>
  ref.many
    ? { docs: inside(ref.path).map(snapshot), docChanges: () => [], metadata: { fromCache: false } }
    : snapshot(ref.path);
const tell = () => listeners.forEach((l) => setTimeout(() => listeners.has(l) && l.fn(look(l.ref)), 0));

export const initializeFirestore = () => ({});
export const getFirestore = initializeFirestore;
export const memoryLocalCache = () => ({});
export const serverTimestamp = () => now();
export const doc = (_, ...parts) => ({ path: parts.join("/") });
export const collection = (_, ...parts) => ({ path: parts.join("/"), many: true });
export const getDoc = async (ref) => look(ref);
export const getDocFromServer = getDoc;
export const enableNetwork = async () => {};
export const disableNetwork = async () => {};
export const setDoc = async (ref, data, { merge = false } = {}) => {
  docs[ref.path] = { ...(merge ? docs[ref.path] : null), ...data };
  writes.push(ref.path);
  tell();
};
export const deleteDoc = async (ref) => {
  delete docs[ref.path];
  tell();
};
export const onSnapshot = (ref, options, next) => {
  const listener = { ref, fn: typeof options === "function" ? options : next };
  listeners.add(listener);
  setTimeout(() => listeners.has(listener) && listener.fn(look(ref)), 0);
  return () => listeners.delete(listener);
};
