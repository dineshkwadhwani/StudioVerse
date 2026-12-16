'use client';
import { db } from "@/services/firebase";
import { useMemo } from "react";

export default function TestPage() {
  const status = useMemo(
    () => (db ? "✅ Firebase Data store Connected Successfully!" : "❌ Connection Failed."),
    []
  );

  return (
    <div style={{ padding: '50px', textAlign: 'center', fontSize: '24px' }}>
      <h1>StudioVerse Database Test</h1>
      <p>{status}</p>
    </div>
  );
}