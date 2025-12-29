// src/services/ticketService.js
import "dotenv/config";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const QR_CODE_URL = process.env.QR_CODE_URL;
if (!QR_CODE_URL) throw new Error("QR_CODE_URL não definido no .env");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// services está em src/services -> sobe 1 nível para src
const SRC_ROOT = path.resolve(__dirname, "..");

// padrão que combinamos: src/storage/media/images
const IMAGES_DIR = path.join(SRC_ROOT, "storage", "media", "images");

function guessMimeByExt(fileName = "") {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === ".jpg" || ext === ".jpeg") return "image/jpeg";
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  return "application/octet-stream";
}

/**
 * Lê ticket/QR enviando a imagem via form-data (key: "imagem")
 * @param {string} fileName - nome do arquivo salvo (vem do downloadMedia)
 * @returns {Promise<any | {success:false, message:string, status?:number, data?:any}>}
 */
export async function readTicket(fileName) {
  try {
    if (!fileName) {
      return { success: false, message: "fileName é obrigatório" };
    }

    const filePath = path.join(IMAGES_DIR, fileName);

    // garante que existe
    await fs.access(filePath);

    const buffer = await fs.readFile(filePath);
    const mimetype = guessMimeByExt(fileName);

    // FormData + Blob (Node 18+)
    const form = new FormData();
    const blob = new Blob([buffer], { type: mimetype });

    // key precisa ser exatamente "imagem"
    form.append("image", blob, fileName);

    const res = await fetch(QR_CODE_URL, {
      method: "POST",
      body: form,
      // NÃO setar Content-Type manualmente no form-data (o fetch coloca boundary)
      headers: {
        Accept: "application/json, text/plain, */*",
      },
    });

    const text = await res.text();

    // tenta devolver "exatamente" o retorno (JSON se for JSON; senão raw)
    let data;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = text;
    }

    if (!res.ok) {
      return {
        success: false,
        message: "Erro na API de leitura",
        status: res.status,
        data,
      };
    }

    // ✅ retorno exato da API
    return data;
  } catch (err) {
    return {
      success: false,
      message: err?.message || "Falha ao ler ticket",
    };
  }
}