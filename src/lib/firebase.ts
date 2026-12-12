import { initializeApp, getApps, getApp } from 'firebase/app';
import {
  initializeFirestore,
  getFirestore,
  setLogLevel,
  persistentLocalCache,
  persistentMultipleTabManager,
  memoryLocalCache,
  doc,
  getDocFromServer,
} from 'firebase/firestore';
import { getAuth } from 'firebase/auth';
import { getStorage } from 'firebase/storage';
import rawConfig from '../../firebase-applet-config.json';

export const firebaseConfig = {
  apiKey: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_API_KEY) || rawConfig.apiKey,
  authDomain: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_AUTH_DOMAIN) || rawConfig.authDomain,
  projectId: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_PROJECT_ID) || rawConfig.projectId,
  storageBucket: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_STORAGE_BUCKET) || rawConfig.storageBucket,
  messagingSenderId: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_MESSAGING_SENDER_ID) || rawConfig.messagingSenderId,
  appId: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_APP_ID) || rawConfig.appId,
  firestoreDatabaseId: (typeof import.meta !== 'undefined' && import.meta.env?.VITE_FIREBASE_DATABASE_ID) || rawConfig.firestoreDatabaseId,
};

// Silence benign internal network transport switch logs from Firestore WebChannel
setLogLevel('silent');

// Initialize Firebase App
export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// Initialize Firestore with persistent IndexedDB cache (multi-tab manager) to preserve free quota
export const db = (() => {
  try {
    const hasIndexedDb = typeof window !== 'undefined' && !!window.indexedDB;
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: hasIndexedDb
          ? persistentLocalCache({ tabManager: persistentMultipleTabManager() })
          : memoryLocalCache(),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch (err) {
    try {
      return initializeFirestore(
        app,
        {
          experimentalAutoDetectLongPolling: true,
          localCache: memoryLocalCache(),
        },
        firebaseConfig.firestoreDatabaseId
      );
    } catch {
      return getFirestore(app, firebaseConfig.firestoreDatabaseId);
    }
  }
})();

const CONN_CHECK_KEY = 'iqtidor_conn_check_ts';
const CONN_CHECK_INTERVAL_MS = 12 * 60 * 60 * 1000;

// Validate connection to Firestore at most once every 12 hours to preserve daily quota
async function testConnection() {
  try {
    if (typeof window !== 'undefined') {
      const lastChecked = Number(localStorage.getItem(CONN_CHECK_KEY) || 0);
      if (Number.isFinite(lastChecked) && lastChecked > 0 && Date.now() - lastChecked < CONN_CHECK_INTERVAL_MS) {
        return;
      }
      localStorage.setItem(CONN_CHECK_KEY, String(Date.now()));
    }
    await getDocFromServer(doc(db, 'test', 'connection'));
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.warn('Firestore offline notice: client is operating in local cache mode.');
    }
  }
}
testConnection().catch(() => {});

// Initialize Auth
export const auth = getAuth(app);

// Initialize Storage
export const storage = getStorage(app);



