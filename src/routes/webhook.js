// src/routes/webhook.js
import { Router } from "express";
import { pool } from "../db.js";
import { sendWhatsappText, downloadMedia } from "../services/wapiClient.js";
import { readTicket } from "../services/ticketService.js";

const router = Router();

/**
 * ✅ WhiteList: números que podem pular a tabela whatsapp_allowed_numbers
 * Sugestão: colocar no .env como CSV:
 * WHATSAPP_WHITELIST=5538999048849,5531999999999
 */
const whatsappWhiteList = (process.env.WHATSAPP_WHITELIST || "")
  .split(",")
  .map((n) => n.trim())
  .filter(Boolean);

function normalizeWhatsappId(senderId = "") {
  // Ex: "553199999999@c.us" => "553199999999"
  if (!senderId || typeof senderId !== "string") return "";
  return senderId.includes("@") ? senderId.split("@")[0] : senderId;
}

function withNineVariation(rawNumber = "") {
  // regra que você fez: se tiver 12 dígitos (55 + DD + 8 dígitos) -> insere 9 após DDD (55DD)
  // 553199999999 => 55319 9999999 (vira 13)
  if (!rawNumber || typeof rawNumber !== "string") return rawNumber;
  if (rawNumber.length === 12) return rawNumber.slice(0, 4) + "9" + rawNumber.slice(4);
  return rawNumber;
}

function isAllowedByWhitelist(rawNumber, senderWithNine) {
  if (!whatsappWhiteList.length) return false;
  return whatsappWhiteList.includes(rawNumber) || whatsappWhiteList.includes(senderWithNine);
}

async function isAllowedByDB(rawNumber, senderWithNine) {
  const [rows] = await pool.execute(
    `
      SELECT id, user_id
      FROM whatsapp_allowed_numbers
      WHERE whatsapp_number IN (?, ?)
      LIMIT 1
    `,
    [rawNumber, senderWithNine]
  );

  return rows?.[0] || null; // retorna o registro (id,user_id) ou null
}

router.post("/webhook", async (req, res) => {
  try {
    const payload = req.body;

    //Aqui quero enviar uma cópia do payload para um endpoint externo para fins de logging/análise: https://webhook.site/20728aea-a136-441b-927d-83b6616b16cc
    await fetch("https://webhook.site/20728aea-a136-441b-927d-83b6616b16cc", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    //Webhook processing steps

    // 1) Payload válido
    if (!payload || typeof payload !== "object") {
      return res.status(200).json({ success: false, message: "Payload inválido" });
    }

    // 2) Campos obrigatórios + validação de instância/telefone
    const instanceId = payload?.instanceId;
    const connectedPhone = payload?.connectedPhone;
    const senderId = payload?.sender?.id;

    if (!instanceId || !connectedPhone || !senderId) {
      return res.status(200).json({ success: false, message: "Campos obrigatórios ausentes" });
    }

    if (
      instanceId !== process.env.INSTANCE_ID ||
      connectedPhone !== process.env.CONNECTED_PHONE
    ) {
      return res.status(200).json({ success: false, message: "Instância ou telefone inválidos" });
    }

    // 3) Precisa ser imagem
    const imageMessage = payload?.msgContent?.imageMessage;
    if (!imageMessage?.mimetype || !imageMessage?.mediaKey || !imageMessage?.directPath) {
      return res.status(200).json({ success: false, message: "Mensagem não contém imagem" });
    }

    const senderNumber = senderId; // você usa esse formato pra responder no WhatsApp
    const rawNumber = normalizeWhatsappId(senderId);
    const senderWithNine = withNineVariation(rawNumber);

    if (!rawNumber) {
      return res.status(200).json({ success: false, message: "Sender inválido" });
    }

    // 4) Autorização: whitelist OU tabela
    let allowedRow = null;

    //const bypassDB = isAllowedByWhitelist(rawNumber, senderWithNine);
    //Todo números na whitelist
    const bypassDB = true;
    allowedRow = { id: null, user_id: null, bypass: true };

    /*

    if (!bypassDB) {
      allowedRow = await isAllowedByDB(rawNumber, senderWithNine);

      if (!allowedRow) {
        await sendWhatsappText({
          phone: senderNumber,
          message:
            "Desculpe, seu número não está autorizado a enviar canhotos. Contate o coordenador de sua Comunidade.",
        });

        return res.status(200).json({
          success: false,
          message: "Número não autorizado",
          senderNumber: rawNumber,
        });
      }
    } else {
      // quando é whitelist, a gente não tem user_id do vendedor (a menos que você queira mapear)
      // Então deixo como um "pseudo allowedRow"
      allowedRow = { id: null, user_id: null, bypass: true };
    }

    */

    // 5) Baixa mídia
    const imageDownload = await downloadMedia({
      mediaKey: imageMessage.mediaKey,
      directPath: imageMessage.directPath,
      type: "image",
      mimetype: imageMessage.mimetype,
    });

    if (!imageDownload?.fileName) {
      await sendWhatsappText({ phone: senderNumber, message: "Erro ao baixar a imagem." });
      return res.status(200).json({ success: false, message: "Erro ao baixar imagem" });
    }

    // 6) Lê ticket (QR)
    const ticketResult = await readTicket(imageDownload.fileName);

    if (!ticketResult?.success) {
      await sendWhatsappText({ phone: senderNumber, message: "Erro na leitura do QRCode", messageId: payload.messageId });
      return res.status(200).json({ success: false, message: "Erro na leitura do QRCode" });
    }

    const ticketNumber = ticketResult.data;

    // 7) Busca ticket no banco
    const [ticketRows] = await pool.execute(
      `
        SELECT *
        FROM tickets
        WHERE ticket_number = ?
        LIMIT 1
      `,
      [ticketNumber]
    );

    const ticket = ticketRows?.[0];

    if (!ticket) {
      await sendWhatsappText({
        phone: senderNumber,
        message: `Não encontrei essa cartela no sistema. Fale com o coordenador.`,
        messageId: payload.messageId
      });

      return res.status(200).json({
        success: false,
        message: "Ticket não encontrado",
        ticket_number: ticketNumber,
      });
    }

    // 8) Duplicado?
    if (Number(ticket.validated) === 1) {
      await sendWhatsappText({
        phone: senderNumber,
        message: `Essa cartela *${ticketNumber}* já foi validada anteriormente.`,
        messageId: payload.messageId
      });

      return res.status(409).json({
        success: true,
        message: "Ticket já validado",
        ticket,
      });
    }

    // 9) Se não for bypass, valida se é o vendedor
    if (!allowedRow?.bypass) {
      const isVendor = Number(ticket.vendor_id) === Number(allowedRow.user_id);

      if (!isVendor) {
        await sendWhatsappText({
          phone: senderNumber,
          message: `Você não é o vendedor cadastrado para a cartela *${ticketNumber}*. Entre em contato com o coordenador de sua Comunidade.`,
        });

        return res.status(200).json({
          success: false,
          message: "Não é o vendedor da cartela",
          ticket,
          allowed_user_id: allowedRow.user_id,
        });
      }
    }

    // 10) Valida ticket
    await pool.execute(
      `
        UPDATE tickets
        SET
          validated = ?,
          validated_on = NOW(),
          ticket_mirror = ?
        WHERE ticket_number = ?
      `,
      [1, ticketResult.file_id || null, ticketNumber]
    );

    await sendWhatsappText({
      phone: senderNumber,
      message: `O canhoto foi processado com sucesso! E a cartela *${ticketNumber}* já está concorrendo!`,
      messageId: payload.messageId
    });

    return res.status(200).json({
      success: true,
      message: "Ticket validado com sucesso",
      ticket_number: ticketNumber,
      file_id: ticketResult.file_id || null,
      bypass: !!allowedRow?.bypass,
    });
  } catch (err) {
    console.error("WEBHOOK_ERROR:", err);
    return res.status(200).json({ success: false, message: "Erro ao processar webhook" });
  }
});

export default router;
