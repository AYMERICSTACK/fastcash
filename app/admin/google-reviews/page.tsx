import { randomBytes } from "node:crypto";
import { redirect } from "next/navigation";
import { requireAdminSession } from "@/lib/session";
import { prisma } from "@/lib/prisma";
import { DEFAULT_REVIEW_URL, reviewModuleReady, validReviewUrl, sendReviewEmail } from "@/lib/review-automation";
import AdminShell from "../AdminShell";
import PendingSubmitButton from "../PendingSubmitButton";
import styles from "../admin.module.css";
export const dynamic = "force-dynamic";
const path = "/admin/google-reviews";
async function save(form: FormData) {
  "use server";
  await requireAdminSession();
  if (!reviewModuleReady()) throw new Error("Module non installé");
  const delayHours = Number(form.get("delay"));
  const reviewUrl = String(form.get("url") || "").trim();
  if (process.env.REVIEW_AUTOMATION_LIVE !== "true") {
    redirect(`${path}?result=locked`);
  }
  const enabled = form.get("enabled") === "on";
  if (!Number.isInteger(delayHours) || delayHours < 1 || delayHours > 168 || !validReviewUrl(reviewUrl)) redirect(`${path}?result=invalid`);
  await prisma.reviewAutomationSetting.upsert({ where: { id: "default" }, create: { id: "default", delayHours, reviewUrl, enabled }, update: { delayHours, reviewUrl, enabled } });
  redirect(`${path}?result=saved`);
}
async function test() {
  "use server";
  await requireAdminSession();
  if (!reviewModuleReady()) throw new Error("Module non installé");
  const to = process.env.REVIEW_TEST_EMAIL;
  if (!to) redirect(`${path}?result=no-test`);
  const settings = await prisma.reviewAutomationSetting.findUnique({ where: { id: "default" } });
  try { await sendReviewEmail(to, "Test", settings?.reviewUrl || DEFAULT_REVIEW_URL, randomBytes(32).toString("hex"), true); }
  catch (error) {
    const message = error instanceof Error ? error.message : "";
    const http = /^Resend HTTP \d{3}$/.test(message);
    const config = message.startsWith("Configuration email");
    console.error("[Google Reviews Test]", http ? message : config ? "EMAIL_CONFIG_MISSING_OR_INVALID" : "NETWORK_OR_OTHER_ERROR");
    redirect(`${path}?result=failed`);
  }
  redirect(`${path}?result=test`);
}
export default async function Page({ searchParams }: { searchParams: Promise<{ result?: string }> }) {
  await requireAdminSession();
  if (!reviewModuleReady()) return <AdminShell><h1>Invitations Google</h1><p>Module désactivé : migration et configuration requises.</p></AdminShell>;
  const [settings, invitations, counts] = await Promise.all([
    prisma.reviewAutomationSetting.findUnique({ where: { id: "default" } }),
    prisma.reviewInvitation.findMany({ orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.reviewInvitation.groupBy({ by: ["status"], _count: { _all: true } }),
  ]);
  const { result } = await searchParams;
  const messages: Record<string, string> = { locked: "Configuration verrouill\u00e9e en mode test", saved: "Paramètres enregistrés", invalid: "Lien ou délai invalide", test: "Email de test accepté par Resend", "no-test": "REVIEW_TEST_EMAIL manquant", failed: "Échec de l'envoi de test" };
  const live = process.env.REVIEW_AUTOMATION_LIVE === "true";
  const enabled = settings?.enabled === true;

  const statusLabels: Record<string, string> = {
    PENDING: "Programm\u00e9e",
    SENDING: "En cours",
    SENT: "Accept\u00e9e par Resend",
    UNKNOWN: "Envoi incertain",
    SKIPPED: "Ignor\u00e9e",
  };

  const count = (status: string) =>
    counts.find(c => c.status === status)?._count._all ?? 0;

  const metrics = [
    { label: "Programm\u00e9es", value: count("PENDING"), tone: "gold" },
    { label: "Accept\u00e9es par Resend", value: count("SENT"), tone: "green" },
    { label: "En cours d'envoi", value: count("SENDING"), tone: "blue" },
    { label: "Envois incertains", value: count("UNKNOWN"), tone: "red" },
    { label: "Ignor\u00e9es", value: count("SKIPPED"), tone: "muted" },
    { label: "Total invitations", value: counts.reduce((sum, c) => sum + c._count._all, 0), tone: "gold" },
  ];

  const date = (value: Date) =>
    value.toLocaleString("fr-CH", { timeZone: "Europe/Zurich" });

  return <AdminShell>
    <div className={styles.reviewDashboard}>
      <header className={styles.reviewHeader}>
        <div>
          <p className={styles.reviewEyebrow}>FAST CASH / GOOGLE</p>
          <h1 className={styles.title}>Invitations Google</h1>
          <p className={styles.reviewMuted}>
            {"Invitations apr\u00e8s r\u00e9ception confirm\u00e9e et accord du client."}
          </p>
        </div>
        <span className={styles.reviewBadge}
          data-tone={live && enabled ? "green" : "gold"}>
          {!live ? "Mode test" : enabled ? "Actif" : "En pause"}
        </span>
      </header>

      {!live && (
        <div className={styles.reviewNotice} role="status">
          {"La programmation et les envois r\u00e9els sont bloqu\u00e9s. Seuls les tests manuels sont autoris\u00e9s."}
        </div>
      )}

      {result && Object.prototype.hasOwnProperty.call(messages, result) && (
        <div className={styles.reviewFeedback}
          data-tone={result === "saved" || result === "test" ? "green" : "red"}
          role="status">
          {messages[result]}
        </div>
      )}

      <div className={styles.reviewMetrics}>
        {metrics.map(metric => (
          <article className={styles.reviewMetric}
            key={metric.label} data-tone={metric.tone}>
            <span>{metric.label}</span>
            <strong>{metric.value}</strong>
          </article>
        ))}
      </div>

      <section className={styles.card}>
        <h2>Configuration</h2>

        <form action={save} className={styles.workflowForm}>
          <label className={styles.reviewToggle}>
            <input type="checkbox" name="enabled" defaultChecked={enabled} disabled={!live} />
            <span>{"Activer la programmation et les envois"}</span>
          </label>

          <label className={styles.field}>
            {"D\u00e9lai apr\u00e8s r\u00e9ception (heures)"}
            <input name="delay" type="number" min="1" max="168"
              required defaultValue={settings?.delayHours ?? 24} />
          </label>

          <p className={styles.reviewMuted}>
            {"Le d\u00e9lai s'applique aux nouvelles invitations."}
          </p>

          <label className={styles.field}>
            Lien Google
            <input name="url" type="url" required
              defaultValue={settings?.reviewUrl || DEFAULT_REVIEW_URL} />
          </label>

          {live ? (
            <PendingSubmitButton className={styles.button}
              pendingLabel="Enregistrement en cours...">
              {"Enregistrer les param\u00e8tres"}
            </PendingSubmitButton>
          ) : (
            <button type="button" className={styles.button} disabled>
              {"Configuration verrouill\u00e9e en mode test"}
            </button>
          )}
        </form>

        <div className={styles.reviewContact}>
          <div>
            <span>{"Exp\u00e9diteur"}</span>
            <strong>{process.env.REVIEW_FROM_EMAIL || "Non configur\u00e9"}</strong>
          </div>
          <div>
            <span>{"Adresse de r\u00e9ponse"}</span>
            <strong>info@fastcash-ge.com</strong>
          </div>
        </div>

        <form action={test}>
          <PendingSubmitButton className={styles.buttonSecondary}
            pendingLabel="Envoi du test en cours...">
            Envoyer un e-mail de test
          </PendingSubmitButton>
        </form>
      </section>

      <section className={styles.card}>
        <h2>{"Historique des invitations"}</h2>
        <p className={styles.reviewMuted}>
          {"Les 100 derni\u00e8res invitations. Les tests ne sont pas comptabilis\u00e9s."}
        </p>

        {invitations.length === 0 ? (
          <div className={styles.reviewEmpty}>
            <strong>Aucune invitation pour le moment</strong>
            <p>{"Les invitations programm\u00e9es appara\u00eetront ici."}</p>
          </div>
        ) : (
          <div className={styles.reviewHistory}>
            {invitations.map(i => (
              <article className={styles.reviewHistoryRow} key={i.orderId}>
                <div>
                  <strong>Commande {i.orderId}</strong>
                  <p>{"Pr\u00e9vue : "}{date(i.dueAt)}</p>
                  {i.sentAt && <p>{"Accept\u00e9e : "}{date(i.sentAt)}</p>}
                </div>
                <span className={styles.reviewBadge}
                  data-tone={i.status === "SENT" ? "green" :
                    i.status === "UNKNOWN" ? "red" :
                    i.status === "SENDING" ? "blue" :
                    i.status === "SKIPPED" ? "muted" : "gold"}>
                  {statusLabels[i.status] || i.status}
                </span>
              </article>
            ))}
          </div>
        )}

        <p className={styles.reviewMuted}>
          {"Un envoi incertain doit \u00eatre contr\u00f4l\u00e9 dans Resend. Aucun renvoi automatique."}
        </p>
      </section>
    </div>
  </AdminShell>;
}