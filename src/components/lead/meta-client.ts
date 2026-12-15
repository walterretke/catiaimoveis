"use client";

import type { LeadEventPayload, TrackingDeps } from "@/lib/lead";

declare global {
  interface Window {
    fbq?: (...args: unknown[]) => void;
  }
}

/** Acessar o localStorage pode lançar erro em navegação privada ou com cookies bloqueados. */
export function storageSeguro(): Storage | undefined {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

export function newEventId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** Envia para a API de Conversões em background. `keepalive` conclui mesmo se a página sair. */
export function enviarServidor(payload: LeadEventPayload) {
  fetch("/api/meta", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
    keepalive: true,
  }).catch(() => {});
}

export function depsDoNavegador(): TrackingDeps {
  return { fbq: window.fbq, storage: storageSeguro(), sendServerEvent: enviarServidor };
}

/**
 * Espera o script do Pixel rodar (ele cria `window.fbq` e o cookie `cm_vid`).
 * Em eventos disparados logo no carregamento, o efeito do React pode rodar antes
 * do script. Se o Pixel não aparecer em `limiteMs`, segue sem ele.
 */
export function quandoPixelPronto(cb: () => void, limiteMs = 4000) {
  const inicio = Date.now();
  const tentar = () => {
    if (window.fbq || Date.now() - inicio >= limiteMs) cb();
    else setTimeout(tentar, 100);
  };
  tentar();
}
