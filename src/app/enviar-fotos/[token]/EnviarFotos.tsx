"use client";
/* eslint-disable @next/next/no-img-element */

import { useRef, useState } from "react";
import { Check, ImagePlus, Loader2, RotateCcw } from "lucide-react";
import { prepararFoto } from "@/app/admin/_ui/foto-utils";

type Estado = "fila" | "enviando" | "ok" | "erro";
interface Item {
  id: number;
  file: File;
  preview: string;
  estado: Estado;
  erro?: string;
}

let proximoId = 0;

export function EnviarFotos({ token, jaEnviadas }: { token: string; jaEnviadas: number }) {
  const [itens, setItens] = useState<Item[]>([]);
  const [ocupado, setOcupado] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  const atualizar = (id: number, mudanca: Partial<Item>) =>
    setItens((lista) => lista.map((i) => (i.id === id ? { ...i, ...mudanca } : i)));

  async function enviar(item: Item) {
    atualizar(item.id, { estado: "enviando", erro: undefined });
    try {
      const blob = await prepararFoto(item.file);
      const form = new FormData();
      form.append("token", token);
      form.append("file", blob, "foto.jpg");
      const res = await fetch("/api/fotos-envio", { method: "POST", body: form });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.erro || `Falha no envio (${res.status})`);
      atualizar(item.id, { estado: "ok" });
    } catch (e) {
      atualizar(item.id, { estado: "erro", erro: e instanceof Error ? e.message : "Falha no envio" });
    }
  }

  // Uma por vez, na ordem escolhida: a ordem de envio vira a ordem sugerida das fotos.
  async function enviarFila(fila: Item[]) {
    setOcupado(true);
    for (const item of fila) await enviar(item);
    setOcupado(false);
  }

  function escolher(files: FileList | null) {
    if (!files?.length) return;
    const novos: Item[] = Array.from(files)
      .filter((f) => f.type.startsWith("image/") || /\.(heic|heif|jpe?g|png|webp)$/i.test(f.name))
      .map((file) => ({ id: proximoId++, file, preview: URL.createObjectURL(file), estado: "fila" as const }));
    setItens((lista) => [...lista, ...novos]);
    if (input.current) input.current.value = "";
    void enviarFila(novos);
  }

  const enviadas = itens.filter((i) => i.estado === "ok").length;
  const comErro = itens.filter((i) => i.estado === "erro");
  const total = jaEnviadas + enviadas;
  const terminou = itens.length > 0 && !ocupado;

  return (
    <main className="mx-auto max-w-md px-5 pb-16 pt-10">
      <h1 className="font-display text-3xl text-ink">Fotos do imóvel</h1>
      <p className="mt-2 text-muted">
        Escolha as fotos na galeria do celular. Elas vão direto para o site, e o Claude monta o anúncio com elas.
      </p>

      <input
        ref={input}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        onChange={(e) => escolher(e.target.files)}
      />
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={ocupado}
        className="mt-6 inline-flex h-14 w-full items-center justify-center gap-2.5 rounded-2xl bg-ink text-base font-semibold text-white transition active:scale-[0.98] disabled:opacity-60"
      >
        {ocupado ? <Loader2 className="size-5 animate-spin" /> : <ImagePlus className="size-5" />}
        {ocupado ? "Enviando…" : itens.length || jaEnviadas ? "Escolher mais fotos" : "Escolher fotos"}
      </button>

      {total > 0 && (
        <p className="mt-4 text-sm text-ink-soft">
          {total} {total === 1 ? "foto enviada" : "fotos enviadas"} neste link.
        </p>
      )}

      {terminou && comErro.length === 0 && (
        <div className="mt-4 rounded-2xl bg-gold-soft p-4 text-ink">
          <p className="font-semibold">Pronto!</p>
          <p className="mt-1 text-sm">Volte para o Claude e diga que enviou as fotos. Se faltou alguma, toque em “Escolher mais fotos”.</p>
        </div>
      )}

      {comErro.length > 0 && !ocupado && (
        <button
          type="button"
          onClick={() => enviarFila(comErro)}
          className="mt-4 inline-flex h-12 w-full items-center justify-center gap-2 rounded-2xl border border-line font-semibold text-ink"
        >
          <RotateCcw className="size-4" /> Tentar de novo ({comErro.length})
        </button>
      )}

      <ul className="mt-6 grid grid-cols-3 gap-2">
        {itens.map((item) => (
          <li key={item.id} className="relative aspect-square overflow-hidden rounded-xl bg-sand">
            <img src={item.preview} alt="" className="size-full object-cover" />
            <span
              className={`absolute inset-0 flex items-center justify-center ${item.estado === "ok" ? "bg-black/10" : "bg-black/40"}`}
              title={item.erro}
            >
              {item.estado === "ok" && <Check className="size-6 rounded-full bg-wa p-1 text-white" />}
              {(item.estado === "enviando" || item.estado === "fila") && (
                <Loader2 className={`size-6 text-white ${item.estado === "enviando" ? "animate-spin" : "opacity-60"}`} />
              )}
              {item.estado === "erro" && <span className="px-1 text-center text-xs font-semibold text-white">Falhou</span>}
            </span>
          </li>
        ))}
      </ul>
    </main>
  );
}
