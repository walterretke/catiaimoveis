"use client";

import { useEffect } from "react";
import { trackViewContent } from "@/lib/lead";
import { depsDoNavegador, newEventId, quandoPixelPronto } from "./meta-client";

/** Dispara ViewContent (Pixel + CAPI) quando a página de um imóvel abre. */
export function TrackViewContent({ slug, preco }: { slug: string; preco: number }) {
  useEffect(() => {
    let ativo = true;
    quandoPixelPronto(() => {
      if (!ativo) return;
      trackViewContent(
        { slug, preco },
        {
          eventId: newEventId(),
          contentName: slug,
          url: window.location.href,
          userAgent: navigator.userAgent,
        },
        depsDoNavegador(),
      );
    });
    return () => {
      ativo = false;
    };
  }, [slug, preco]);

  return null;
}
