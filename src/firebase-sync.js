import { initializeApp, getApps, deleteApp } from 'firebase/app';
import {
  getAuth,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
} from 'firebase/auth';
import {
  initializeFirestore,
  memoryLocalCache,
  doc,
  getDoc,
  setDoc,
  onSnapshot,
} from 'firebase/firestore';

const APP_NAME = 'juno-stage-live-sync';

let activeApp = null;
let activeAuth = null;
let activeDb = null;
let activeConfigKey = '';

function configKeyOf(cfg) {
  if (!cfg || typeof cfg !== 'object') return '';
  return [cfg.projectId || '', cfg.apiKey || '', cfg.appId || ''].join('|');
}

function requireAuth() {
  if (!activeAuth) {
    throw new Error('Firebase Auth não inicializado. Configure o projeto primeiro.');
  }
  return activeAuth;
}

function requireDb() {
  if (!activeDb) {
    throw new Error('Cloud Firestore não inicializado. Configure o projeto primeiro.');
  }
  return activeDb;
}

function stateDocRef(uid) {
  return doc(requireDb(), 'users', uid, 'junoLive', 'state');
}

async function destroyActiveApp() {
  const existing = getApps().filter((a) => a.name === APP_NAME);
  activeApp = null;
  activeAuth = null;
  activeDb = null;
  activeConfigKey = '';
  for (const app of existing) {
    try {
      await deleteApp(app);
    } catch (_) {}
  }
}

async function init(config) {
  if (!config || !config.apiKey || !config.projectId || !config.appId) {
    throw new Error('Configuração Firebase incompleta (apiKey, projectId e appId são obrigatórios).');
  }
  const key = configKeyOf(config);
  if (activeApp && activeDb && activeAuth && activeConfigKey === key) {
    return { app: activeApp, auth: activeAuth, db: activeDb };
  }
  await destroyActiveApp();
  const normalized = {
    apiKey: String(config.apiKey).trim(),
    authDomain: String(config.authDomain || `${config.projectId}.firebaseapp.com`).trim(),
    projectId: String(config.projectId).trim(),
    storageBucket: config.storageBucket ? String(config.storageBucket).trim() : undefined,
    messagingSenderId: config.messagingSenderId ? String(config.messagingSenderId).trim() : undefined,
    appId: String(config.appId).trim(),
  };
  Object.keys(normalized).forEach((k) => {
    if (normalized[k] === undefined || normalized[k] === '') delete normalized[k];
  });

  activeApp = initializeApp(normalized, APP_NAME);
  activeAuth = getAuth(activeApp);
  activeDb = initializeFirestore(activeApp, {
    localCache: memoryLocalCache(),
    experimentalAutoDetectLongPolling: true,
  });
  activeConfigKey = key;
  return { app: activeApp, auth: activeAuth, db: activeDb };
}

window.JunoFirebaseBridge = {
  DEFAULT_CONFIG: {
    apiKey: 'AIzaSyBL9-o-cz_nhRFTPHrNjlD8cC2cWItXlIs',
    authDomain: 'juno-stage-live.firebaseapp.com',
    projectId: 'juno-stage-live',
    storageBucket: 'juno-stage-live.firebasestorage.app',
    messagingSenderId: '559476416530',
    appId: '1:559476416530:web:51a6c7b5b1ce050723f8cb',
  },
  init,
  isReady() {
    return !!(activeApp && activeAuth && activeDb);
  },
  getCurrentUser() {
    return activeAuth ? activeAuth.currentUser : null;
  },
  onAuthChange(cb) {
    return onAuthStateChanged(requireAuth(), cb);
  },
  async signIn(email, password) {
    const cred = await signInWithEmailAndPassword(requireAuth(), email, password);
    return cred.user;
  },
  async signUp(email, password) {
    const cred = await createUserWithEmailAndPassword(requireAuth(), email, password);
    return cred.user;
  },
  async signOut() {
    if (!activeAuth) return;
    await signOut(activeAuth);
  },
  async getState(uid) {
    const snap = await getDoc(stateDocRef(uid));
    return snap.exists() ? snap.data() : null;
  },
  async setState(uid, record) {
    await setDoc(stateDocRef(uid), record);
  },
  subscribeState(uid, onData, onError) {
    return onSnapshot(
      stateDocRef(uid),
      (snap) => onData(snap.exists() ? snap.data() : null, snap.metadata),
      (err) => {
        if (typeof onError === 'function') onError(err);
      }
    );
  },
  reset: destroyActiveApp,
};
