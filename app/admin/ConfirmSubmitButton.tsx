"use client";

import { useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { useAdminConfirm } from "./AdminProviders";
import styles from "./admin.module.css";

function splitMessage(message: string) {
  const [title, ...rest] = message.split("?");
  const cleanTitle = title.trim();
  const description = rest.join("?").trim();

  return {
    title: cleanTitle ? `${cleanTitle} ?` : "Confirmer cette action ?",
    description: description || "Cette action peut modifier les donn\u00e9es FAST CASH.",
  };
}

export default function ConfirmSubmitButton({
  children,
  message,
  className,
  tone = "danger",
  pendingLabel = "Traitement en cours\u2026",
}: {
  children: React.ReactNode;
  message: string;
  className?: string;
  tone?: "danger" | "default";
  pendingLabel?: string;
}) {
  const confirm = useAdminConfirm();
  const { pending } = useFormStatus();
  const [confirming, setConfirming] = useState(false);
  const confirmationLock = useRef(false);

  return (
    <button
      className={className}
      type="button"
      disabled={pending || confirming}
      aria-busy={pending}
      onClick={async (event) => {
        const form = event.currentTarget.form;

        if (!form || pending || confirmationLock.current) return;
        if (!form.reportValidity()) return;

        confirmationLock.current = true;
        setConfirming(true);

        try {
          const { title, description } = splitMessage(message);

          const confirmed = await confirm({
            title,
            description,
            tone,
            confirmLabel: typeof children === "string"
              ? children
              : "Confirmer",
          });

          if (confirmed) {
            form.requestSubmit();
          }
        } finally {
          confirmationLock.current = false;
          setConfirming(false);
        }
      }}
    >
      <span className={styles.pendingSubmitContent}>
        {pending && (
          <span
            className={styles.pendingSubmitSpinner}
            aria-hidden="true"
          />
        )}
        <span aria-live="polite">
          {pending ? pendingLabel : children}
        </span>
      </span>
    </button>
  );
}
