import { NextRequest, NextResponse } from "next/server";
import { runScheduledNotifications } from "@/server/notifications/runScheduledNotifications";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    return NextResponse.json({ ok: true, ...(await runScheduledNotifications()) });
  } catch (error) {
    console.error("Scheduled notifications run failed", error);
    return NextResponse.json({ ok: false, error: "Scheduled notifications run failed." }, { status: 500 });
  }
}
