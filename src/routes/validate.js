// src/routes/validate.js
import { Router } from "express";
import { pool } from "../db.js";

const router = Router();

router.get("/validate/:id", async (req, res) => {
  try {
    const { id } = req.params;

    // Exemplo: valida consultando a tabela
    // Ajuste a query para o seu schema real
    const [rows] = await pool.execute(
      "SELECT ticket_number, validated, validated_on FROM tickets WHERE ticket_number = ? LIMIT 1",
      [id]
    );

    console.log(rows[0]);

    if (!rows || rows.length === 0 || rows[0].validated != 1) {
      return res.status(200).json({ success: true, valid: false, id });
    }

    const record = rows[0];

    return res.status(200).json({
      success: true,
      valid: true,
      data: record,
    });


  } catch (err) {
    console.error("VALIDATE_ERROR:", err);
    return res.status(200).json({ success: false, message: "Erro ao validar" });
  }
});

export default router;