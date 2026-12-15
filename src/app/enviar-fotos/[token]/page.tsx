// Página aberta pelo link que o conector do Claude gera: a pessoa escolhe as
// fotos do imóvel no celular e elas vão para um lote no armazenamento do site.
// Fica fora do grupo (site): sem Pixel, sem rastreamento e fora do Google.

import type { Metadata } from "next";
import { validarTokenFotos } from "@/lib/fotos-token";
import { listarFotosLote } from "@/lib/store";
import { EnviarFotos } from "./EnviarFotos";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Enviar fotos", robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const lote = validarTokenFotos(decodeURIComponent(token));

  if (!lote) {
    return (
      <main className="mx-auto max-w-md px-6 py-16 text-center">
        <h1 className="font-display text-2xl text-ink">Link vencido</h1>
        <p className="mt-3 text-muted">Este link de fotos não vale mais. Peça um novo no Claude.</p>
      </main>
    );
  }

  const jaEnviadas = (await listarFotosLote(lote)).length;
  return <EnviarFotos token={decodeURIComponent(token)} jaEnviadas={jaEnviadas} />;
}
