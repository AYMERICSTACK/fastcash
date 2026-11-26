"use client";

import { useFormStatus } from "react-dom";
import styles from "./admin.module.css";

type Props = {
  className?: string;
  children: string;
  pendingLabel?: string;
};

export default function PendingSubmitButton({
  className,
  children,
  pendingLabel = "Enregistrement en cours\u2026",
}: Props) {
  const { pending } = useFormStatus();

  return (
    <button
      type="submit"
      className={className}
      disabled={pending}
      aria-busy={pending}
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
