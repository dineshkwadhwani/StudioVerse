import { initializeApp, getApps, getApp } from "firebase/app";
import type { Firestore } from "@/lib/db/firestore";
import type { FirebaseStorage } from "@/lib/db/storage";
import type { FirebaseFunctions } from "@/lib/db/functions";

const firebaseConfig = {
  apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
  authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
  projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
  storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
};

const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// Data now lives in Supabase; `db` is only a handle accepted by the compat layer in @/lib/db/firestore.
export const db = {} as Firestore;
export const storage = {} as FirebaseStorage;
export const functions = {} as FirebaseFunctions;
export default app;