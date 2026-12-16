"use client";

import type { Session, User } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/lib/supabase/client";

// Firebase-shaped facade over Supabase Auth so feature code keeps one stable auth surface.
export type AuthUser = {
  uid: string;
  email: string | null;
  displayName: string | null;
  phoneNumber: string | null;
  getIdToken: () => Promise<string>;
};

type AuthState = { currentUser: AuthUser | null };
type Listener = (user: AuthUser | null) => void;

export const auth: AuthState = { currentUser: null };

const listeners = new Set<Listener>();
let initialized = false;
let sessionKnown = false;

function toAuthUser(user: User | null): AuthUser | null {
  if (!user) return null;
  return {
    uid: user.id,
    email: user.email ?? null,
    displayName: (user.user_metadata?.full_name as string | undefined) ?? null,
    phoneNumber: user.phone || null,
    getIdToken: async () => {
      const { data } = await createSupabaseBrowserClient().auth.getSession();
      if (!data.session) throw new Error("Not authenticated.");
      return data.session.access_token;
    },
  };
}

function applySession(session: Session | null) {
  auth.currentUser = toAuthUser(session?.user ?? null);
  sessionKnown = true;
  listeners.forEach((listener) => listener(auth.currentUser));
}

function ensureInitialized() {
  if (initialized || typeof window === "undefined") return;
  initialized = true;
  createSupabaseBrowserClient().auth.onAuthStateChange((_event, session) => applySession(session));
}

if (typeof window !== "undefined") ensureInitialized();

// Mirrors Firebase's onAuthStateChanged(auth, callback) signature; returns an unsubscribe function.
export function onAuthStateChanged(_auth: AuthState, callback: Listener): () => void {
  ensureInitialized();
  listeners.add(callback);
  if (sessionKnown) callback(auth.currentUser);
  return () => {
    listeners.delete(callback);
  };
}

// eslint-disable-next-line @typescript-eslint/no-unused-vars
export async function signOut(_auth?: AuthState): Promise<void> {
  await createSupabaseBrowserClient().auth.signOut();
}
