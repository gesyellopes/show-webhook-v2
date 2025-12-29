// src/services/wapiClient.js
import "dotenv/config";
import fs from "fs/promises";
import path from "path";
import { fileURLToPath } from "url";

const BASE_URL = process.env.WAPI_BASE_URL || "https://api.w-api.app/v1/message";
const TOKEN = process.env.TOKEN_INSTANCE;
const INSTANCE_ID = process.env.INSTANCE_ID;

if (!TOKEN) throw new Error("TOKEN_INSTANCE não definido no .env");
if (!INSTANCE_ID) throw new Error("INSTANCE_ID não definido no .env");

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// raiz do src (services está em src/services)
const SRC_ROOT = path.resolve(__dirname, "..");
const STORAGE_ROOT = path.join(SRC_ROOT, "storage", "media");

// Map simples pra extensões
function extFromMimetype(mimetype = "") {
  const map = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "application/pdf": ".pdf",
    "audio/ogg": ".ogg",
    "audio/mpeg": ".mp3",
    "video/mp4": ".mp4",
  };
  return map[mimetype] || "";
}

function folderFromType(type = "") {
  const t = String(type).toLowerCase();
  if (t === "image") return "images";
  if (t === "audio") return "audio";
  if (t === "video") return "video";
  if (t === "document") return "documents";
  return "others";
}

function safeFilename(name = "") {
  // remove caracteres problemáticos
  return String(name).replace(/[^a-zA-Z0-9._-]/g, "_");
}

async function requestWapi(pathname, { method = "GET", body } = {}) {
  const url = `${BASE_URL}${pathname}`;

  const res = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });

  const text = await res.text();
  let data;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = { raw: text };
  }

  if (!res.ok) {
    const err = new Error(`WAPI error ${res.status}`);
    err.status = res.status;
    err.data = data;
    throw err;
  }

  return data;
}

export async function sendWhatsappText({ phone, message, messageId, delayMessage = 15 }) {
  if (!phone) throw new Error("phone é obrigatório");
  if (!message) throw new Error("message é obrigatório");

  const body = {
    phone,
    message,
    delayMessage,
    ...(messageId ? { messageId } : {}),
  };

  return requestWapi(`/send-text?instanceId=${encodeURIComponent(INSTANCE_ID)}`, {
    method: "POST",
    body,
  });
}

/**
 * Baixa mídia e salva em src/storage/media/<tipo>/
 * @param {Object} params
 * @param {string} params.mediaKey
 * @param {string} params.directPath
 * @param {string} params.type  // image, document, audio, video
 * @param {string} params.mimetype
 * @returns {Promise<{ok: boolean, filePath?: string}>}
 */
export async function downloadMedia({ mediaKey, directPath, type, mimetype }) {
  if (!mediaKey) throw new Error("mediaKey é obrigatório");
  if (!directPath) throw new Error("directPath é obrigatório");
  if (!type) throw new Error("type é obrigatório");
  if (!mimetype) throw new Error("mimetype é obrigatório");

  // 1) pede o link pronto
  const url = `${BASE_URL}/download-media?instanceId=${encodeURIComponent(INSTANCE_ID)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${TOKEN}`,
      "Content-Type": "application/json",
      Accept: "application/json",
    },
    body: JSON.stringify({ mediaKey, directPath, type, mimetype }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(`Falha ao solicitar fileLink (${res.status}): ${errText}`);
  }

  const json = await res.json().catch(() => null);

  if (!json || json.error !== false || !json.fileLink) {
    throw new Error(`Resposta inesperada do download-media: ${JSON.stringify(json)}`);
  }

  const fileLink = json.fileLink;

  // 2) baixa o arquivo pelo fileLink
  const fileRes = await fetch(fileLink, {
    method: "GET",
    headers: {
      // geralmente não precisa auth aqui, mas se precisar, deixa:
      Authorization: `Bearer ${TOKEN}`,
      Accept: "*/*",
    },
  });

  if (!fileRes.ok) {
    const errText = await fileRes.text().catch(() => "");
    throw new Error(`Falha ao baixar arquivo (${fileRes.status}): ${errText}`);
  }

  // cria pasta se não existir ✅
  const folder = folderFromType(type);
  const dir = path.join(STORAGE_ROOT, folder);
  await fs.mkdir(dir, { recursive: true });

  // usa o nome que vem na URL (ex: ..._image.jpeg)
  const urlObj = new URL(fileLink);
  const originalName = path.basename(urlObj.pathname); // mantém do jeito que veio
  const fileName = originalName || `${Date.now()}`;

  const filePath = path.join(dir, fileName);

  const buffer = Buffer.from(await fileRes.arrayBuffer());
  await fs.writeFile(filePath, buffer);

  return { ok: true, filePath, fileName, fileLink, expires: json.expires };
}
