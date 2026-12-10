import { prisma } from "@/lib/prisma";
import { reviewModuleReady } from "@/lib/review-automation";
import { redirect } from "next/navigation";
export const dynamic = "force-dynamic";
export const metadata = { robots: { index: false, follow: false }, referrer: "no-referrer" as const };
export default async function Page({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ done?: string }> }) {
  const { token } = await params;

  async function unsubscribe() {
    "use server";
    if (!reviewModuleReady() || !/^[a-f0-9]{64}$/.test(token)) return;
    const invitation = await prisma.reviewInvitation.findUnique({ where: { token } });
    if (!invitation) return;
    await prisma.$transaction([
      prisma.reviewOptOut.upsert({ where: { customerId: invitation.customerId }, create: { customerId: invitation.customerId }, update: {} }),
      prisma.reviewInvitation.updateMany({ where: { customerId: invitation.customerId, status: "PENDING" }, data: { status: "SKIPPED" } }),
    ]);
    redirect(`/avis-desinscription/${token}?done=1`);
  }
  const invitation = reviewModuleReady() && /^[a-f0-9]{64}$/.test(token) ? await prisma.reviewInvitation.findUnique({ where: { token } }) : null;
  const optedOut = invitation
    ? Boolean(await prisma.reviewOptOut.findUnique({
        where: { customerId: invitation.customerId },
      }))
    : false;

  return <main className="container section"><h1>Invitations à donner un avis</h1>{!invitation ? <p>Lien indisponible.</p> : optedOut ? <p>Votre demande a été enregistrée.</p> : <form action={unsubscribe}><p>Confirmez que vous ne souhaitez plus recevoir ces invitations FAST CASH.</p><button type="submit">Me désinscrire</button></form>}</main>;
}
