"use client";

import Image from "next/image";
import { useRef } from "react";

type Props = {
  src: string;
  name: string;
};

export default function OrderProductPhoto({ src, name }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);

  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        aria-label={`Agrandir la photo : ${name}`}
        title="Agrandir la photo"
        style={{
          width: 80,
          height: 80,
          flexShrink: 0,
          padding: 0,
          overflow: "hidden",
          borderRadius: 12,
          border: "1px solid rgba(212,175,55,.35)",
          background: "#fff",
          cursor: "zoom-in",
        }}
      >
        <Image
          src={src}
          alt={name}
          width={80}
          height={80}
          style={{
            width: "100%",
            height: "100%",
            objectFit: "contain",
          }}
        />
      </button>

      <dialog
        ref={dialog}
        onClick={(event) => {
          if (event.target === event.currentTarget) {
            dialog.current?.close();
          }
        }}
        style={{
          position: "fixed",
          inset: 0,
          margin: "auto",
          width: "min(680px, 92vw)",
          maxHeight: "90vh",
          padding: 20,
          borderRadius: 18,
          border: "1px solid #d4af37",
          background: "#171717",
          color: "#f7f1e4",
          boxShadow: "0 0 0 100vmax rgba(0,0,0,.78)",
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 16,
            marginBottom: 16,
          }}
        >
          <strong>{name}</strong>

          <button
            type="button"
            onClick={() => dialog.current?.close()}
            style={{
              padding: "10px 16px",
              borderRadius: 10,
              background: "#d4af37",
              color: "#111",
              fontWeight: 800,
              cursor: "pointer",
              border: 0,
            }}
          >
            Fermer
          </button>
        </div>

        <Image
          src={src}
          alt={name}
          width={640}
          height={640}
          style={{
            width: "100%",
            height: "auto",
            maxHeight: "65vh",
            objectFit: "contain",
            background: "#fff",
            borderRadius: 12,
          }}
        />
      </dialog>
    </>
  );
}