// Recebe UMA foto (já redimensionada no navegador) da página /enviar-fotos/<token>.
// O token vem do conector do Claude (src/lib/fotos-token.ts) e vale por 3 dias.

import { NextResponse, type NextRequest } from "next/server";
import { validarTokenFotos } from "@/lib/fotos-token";
import { listarFotosLote, salvarFotoLote, storageDisponivel } from "@/lib/store";

export const dynamic = "force-dynamic";

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_FOTOS_LOTE = 60;
const TIPOS: Record<string, string> = { "image/jpeg": "jpg", "image/webp": "webp", "image/png": "png" };

export async function POST(request: NextRequest) {
  const form = await request.formData().catch(() => null);
  const lote = validarTokenFotos(form?.get("token"));
  if (!form || !lote) {
    return NextResponse.json({ erro: "Este link venceu ou não é válido. Peça um link novo no Claude." }, { status: 401 });
  }
  if (!storageDisponivel()) {
    return NextResponse.json({ erro: "Armazenamento não configurado na Vercel." }, { status: 503 });
  }

  const file = form.get("file");
  if (!(file instanceof Blob) || !TIPOS[file.type]) {
    return NextResponse.json({ erro: "Envie uma imagem JPG, PNG ou WebP." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json({ erro: "Imagem muito grande (máx. 4 MB)." }, { status: 413 });
  }
  if ((await listarFotosLote(lote)).length >= MAX_FOTOS_LOTE) {
    return NextResponse.json({ erro: `Limite de ${MAX_FOTOS_LOTE} fotos por link. Peça um link novo no Claude.` }, { status: 429 });
  }

  const url = await salvarFotoLote(lote, file, TIPOS[file.type]);
  return NextResponse.json({ url }, { headers: { "Cache-Control": "no-store" } });
}
