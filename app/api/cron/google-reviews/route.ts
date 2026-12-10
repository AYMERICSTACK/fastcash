import { timingSafeEqual } from "node:crypto";
import { processReviewInvitations } from "@/lib/review-automation";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  const actual = Buffer.from(request.headers.get("authorization") || "");
  const expected = Buffer.from(`Bearer ${secret || ""}`);
  if (!secret || actual.length !== expected.length || !timingSafeEqual(actual, expected)) return new Response("Unauthorized", { status: 401 });
  try { return Response.json(await processReviewInvitations()); }
  catch { return Response.json({ error: "Review job failed" }, { status: 500 }); }
}
