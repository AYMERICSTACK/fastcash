import { randomBytes } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { googleReviewInvitationEmail } from "@/lib/transactional-emails";

export const DEFAULT_REVIEW_URL = "https://search.google.com/local/writereview?placeid=ChIJn5dcMuxljEcR8Jknb-Yzvls";
export const reviewModuleReady = () => process.env.REVIEW_AUTOMATION_READY === "true";
export const validReviewUrl = (value: string) => {
  try {
    const url = new URL(value);
    return url.origin === "https://search.google.com" && url.pathname === "/local/writereview" && /^[A-Za-z0-9_-]+$/.test(url.searchParams.get("placeid") || "");
  } catch { return false; }
};

export async function scheduleReview(tx: Prisma.TransactionClient, orderId: string, customerId: string, consentAdminId: string) {
  if (!reviewModuleReady() || process.env.REVIEW_AUTOMATION_LIVE !== "true") return;

  if (!consentAdminId?.trim()) return;

  const order = await tx.order.findUnique({
    where: { id: orderId },
    include: { customer: true, payment: true },
  });

  if (
    !order ||
    order.status !== "DELIVERED" ||
    order.customerId !== customerId ||
    !order.customer.email ||
    /refund|cancel/i.test(order.payment?.status || "") ||
    (order.payment?.refundedAmount ?? 0) > 0
  ) return;

  // A recorded checkout refusal cannot be overridden by an admin.
  if (
    order.reviewCheckoutConsentVersion != null &&
    (
      order.reviewCheckoutConsentVersion !== 1 ||
      !order.reviewCheckoutConsentAt
    )
  ) return;

  if (
    order.reviewCheckoutConsentAt &&
    order.reviewCheckoutConsentVersion !== 1
  ) return;

  const settings = await tx.reviewAutomationSetting.findUnique({ where: { id: "default" } });
  if (!settings?.enabled || !validReviewUrl(settings.reviewUrl)) return;
  if (await tx.reviewOptOut.findUnique({ where: { customerId } })) return;
  await tx.reviewInvitation.upsert({
    where: { orderId }, update: {},
    create: {
      orderId,
      customerId,
      token: randomBytes(32).toString("hex"),
      dueAt: new Date(Date.now() + settings.delayHours * 3600000),
      consentAt: order.reviewCheckoutConsentAt || new Date(),
      consentAdminId,
      consentSource: order.reviewCheckoutConsentAt &&
        order.reviewCheckoutConsentVersion === 1
          ? "CHECKOUT"
          : "ADMIN_CONFIRMED",
      consentVersion: 1,
    },
  });
}

export async function sendReviewEmail(to: string, name: string | null, reviewUrl: string, token: string, test = false) {
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.REVIEW_FROM_EMAIL?.trim();
  if (!apiKey || !from || !validReviewUrl(reviewUrl)) throw new Error("Configuration email manquante ou invalide");
  const unsubscribe = `https://www.fastcash-geneve.ch/avis-desinscription/${token}`;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json", "Idempotency-Key": `fastcash-review-${token}` },
    body: JSON.stringify({ from, to, reply_to: "info@fastcash-ge.com", subject: `${test ? "[TEST] " : ""}Merci pour votre achat : votre avis compte`, html: googleReviewInvitationEmail(name, reviewUrl, test ? null : unsubscribe) }),
    signal: AbortSignal.timeout(15000),
  });
  if (!response.ok) throw new Error(`Resend HTTP ${response.status}`);
}

export async function processReviewInvitations() {
  if (!reviewModuleReady() || process.env.REVIEW_AUTOMATION_LIVE !== "true") return { processed: 0 };
  const settings = await prisma.reviewAutomationSetting.findUnique({ where: { id: "default" } });
  if (!settings?.enabled || !validReviewUrl(settings.reviewUrl)) return { processed: 0 };
  if (!process.env.RESEND_API_KEY || !process.env.REVIEW_FROM_EMAIL?.trim()) throw new Error("Configuration Resend manquante");
  // An interrupted send is ambiguous: never retry automatically.
  await prisma.reviewInvitation.updateMany({ where: { status: "SENDING", claimedAt: { lt: new Date(Date.now() - 3600000) } }, data: { status: "UNKNOWN" } });
  const due = await prisma.reviewInvitation.findMany({ where: { status: "PENDING", dueAt: { lte: new Date() } }, orderBy: { dueAt: "asc" }, take: 3 });
  let processed = 0;
  for (const invitation of due) {
    const claim = await prisma.reviewInvitation.updateMany({ where: { orderId: invitation.orderId, status: "PENDING" }, data: { status: "SENDING", claimedAt: new Date() } });
    if (!claim.count) continue;
    try {
      const [order, optOut, current] = await Promise.all([
        prisma.order.findUnique({ where: { id: invitation.orderId }, include: { customer: true, payment: true } }),
        prisma.reviewOptOut.findUnique({ where: { customerId: invitation.customerId } }),
        prisma.reviewAutomationSetting.findUnique({ where: { id: "default" } }),
      ]);
      if (!current?.enabled) {
        await prisma.reviewInvitation.update({ where: { orderId: invitation.orderId }, data: { status: "PENDING", claimedAt: null } });
        break;
      }
      if (!order || order.status !== "DELIVERED" || order.customerId !== invitation.customerId || optOut || !order.customer.email || /refund|cancel/i.test(order.payment?.status || "") || (order.payment?.refundedAmount ?? 0) > 0) {
        await prisma.reviewInvitation.update({ where: { orderId: invitation.orderId }, data: { status: "SKIPPED" } });
        continue;
      }
      // Never send an invitation without recorded consent.
      if (
        !invitation.consentAt ||
        !invitation.consentAdminId?.trim() ||
        !(["ADMIN_CONFIRMED", "CHECKOUT"].includes(invitation.consentSource || "")) ||
        invitation.consentVersion !== 1
      ) {
        await prisma.reviewInvitation.update({
          where: { orderId: invitation.orderId },
          data: { status: "SKIPPED" },
        });
        continue;
      }

      // Recheck the recorded checkout preference before sending.
      if (
        (
          order.reviewCheckoutConsentVersion != null &&
          (
            order.reviewCheckoutConsentVersion !== 1 ||
            !order.reviewCheckoutConsentAt ||
            invitation.consentSource !== "CHECKOUT"
          )
        ) ||
        (
          invitation.consentSource === "CHECKOUT" &&
          (
            order.reviewCheckoutConsentVersion !== 1 ||
            !order.reviewCheckoutConsentAt ||
            order.reviewCheckoutConsentAt.getTime() !== invitation.consentAt?.getTime()
          )
        )
      ) {
        await prisma.reviewInvitation.update({
          where: { orderId: invitation.orderId },
          data: { status: "SKIPPED" },
        });
        continue;
      }

      await sendReviewEmail(order.customer.email, order.customer.firstName, current.reviewUrl, invitation.token);
      await prisma.reviewInvitation.update({ where: { orderId: invitation.orderId }, data: { status: "SENT", sentAt: new Date() } });
      processed++;
    } catch {
      await prisma.reviewInvitation.updateMany({ where: { orderId: invitation.orderId, status: "SENDING" }, data: { status: "UNKNOWN" } });
    }
  }
  return { processed };
}
