import { initializeApp, type FirebaseApp } from 'firebase/app';
import { initializeFirestore, type Firestore } from 'firebase/firestore';
import { getStorage, type FirebaseStorage } from 'firebase/storage';

/**
 * Central Firebase configuration. Every value comes from the VITE_FIREBASE_*
 * variables in the project's .env file; nothing is hard-coded elsewhere.
 */
const env = import.meta.env;

export const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
  measurementId: env.VITE_FIREBASE_MEASUREMENT_ID,
};

const REQUIRED_ENV = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_STORAGE_BUCKET',
  'VITE_FIREBASE_MESSAGING_SENDER_ID',
  'VITE_FIREBASE_APP_ID',
] as const;

export const missingFirebaseEnv: string[] = REQUIRED_ENV.filter((key) => !env[key]);

let services: { app: FirebaseApp; db: Firestore; storage: FirebaseStorage } | null = null;

export function getFirebase(): { app: FirebaseApp; db: Firestore; storage: FirebaseStorage } {
  if (missingFirebaseEnv.length) {
    throw new Error(`Firebase configuration is incomplete. Missing: ${missingFirebaseEnv.join(', ')}`);
  }
  if (!services) {
    const app = initializeApp(firebaseConfig);
    const db = initializeFirestore(app, { ignoreUndefinedProperties: true });
    const storage = getStorage(app);
    services = { app, db, storage };
  }
  return services;
}
