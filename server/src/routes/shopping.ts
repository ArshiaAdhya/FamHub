import { Router } from "express";
import { query } from "../db";
import { authMiddleware, AuthRequest } from '../middleware/auth';
import { SHOPPING_CATEGORIES } from "@famhub/shared";
import { visibilitySql, sanitizeHiddenFrom } from "../lib/visibility";

const router = Router();
router.use(authMiddleware);

router.get("/", async (req: AuthRequest, res) => {
  try {
    const { rows } = await query(
      `SELECT id, name, quantity, unit, price, category, notes, checked, created_at, created_by, hidden_from
       FROM shopping_items
       WHERE ${visibilitySql('shopping_items', 1, 2)}
       ORDER BY checked ASC, category ASC, created_at ASC`,
      [req.familyId, req.actualUserId]
    );
    res.json(rows);
  } catch (error) {
        console.error('Get shopping items error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.post("/", async (req: AuthRequest, res) => {
  try {
    const { name, quantity = 1, unit = null, price = null, category = "Other", notes = null, hidden_from } = req.body;
    if (typeof name !== "string" || !name.trim()) {
      return res.status(400).json({ error: "name is required" });
    }
    if (!SHOPPING_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: "invalid category" });
    }
    const cleanedHiddenFrom = Array.isArray(hidden_from)
      ? await sanitizeHiddenFrom(query, req.actualUserId!, hidden_from)
      : [];
    const { rows } = await query(
      `INSERT INTO shopping_items (user_id, family_id, created_by, name, quantity, unit, price, category, notes, hidden_from)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
       RETURNING id, name, quantity, unit, price, category, notes, checked, created_at, created_by, hidden_from`,
      [req.actualUserId, req.familyId, req.actualUserId, name.trim(), quantity, unit, price, category, notes, cleanedHiddenFrom]
    );
    res.status(201).json(rows[0]);
  } catch (error) {
        console.error('Add shopping items error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.put("/:id", async (req: AuthRequest, res) => {
  try {
    const { name, quantity, unit, price, category, notes, checked, hidden_from } = req.body;
    if (category !== undefined && !SHOPPING_CATEGORIES.includes(category)) {
      return res.status(400).json({ error: "invalid category" });
    }

    const existing = await query(
      `SELECT created_by FROM shopping_items WHERE id = $1 AND ${visibilitySql('shopping_items', 2, 3)}`,
      [req.params.id, req.familyId, req.actualUserId]
    );
    if (!existing.rows[0]) return res.status(404).json({ error: "not found" });

    let hiddenFromSql = 'hidden_from';
    const params: any[] = [req.params.id, req.familyId, name?.trim(), quantity, unit, price, category, notes, checked];
    if (hidden_from !== undefined) {
      if (existing.rows[0].created_by !== req.actualUserId) {
        return res.status(403).json({ error: "Only the creator can change who sees this" });
      }
      params.push(await sanitizeHiddenFrom(query, existing.rows[0].created_by, hidden_from));
      hiddenFromSql = `$${params.length}`;
    }

    const { rows } = await query(
      `UPDATE shopping_items SET
         name = COALESCE($3, name),
         quantity = COALESCE($4, quantity),
         unit = COALESCE($5, unit),
         price = COALESCE($6, price),
         category = COALESCE($7, category),
         notes = COALESCE($8, notes),
         checked = COALESCE($9, checked),
         hidden_from = ${hiddenFromSql},
         updated_at = NOW()
       WHERE id = $1 AND family_id = $2
       RETURNING id, name, quantity, unit, price, category, notes, checked, created_at, created_by, hidden_from`,
      params
    );
    if (!rows[0]) return res.status(404).json({ error: "not found" });
    res.json(rows[0]);
  } catch (error) {
        console.error('Update shopping items error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.delete("/checked", async (req: AuthRequest, res) => {
  try {
    await query(`DELETE FROM shopping_items WHERE family_id = $1 AND checked = TRUE`, [req.familyId]);
    res.status(204).end();
  } catch (error) {
        console.error('Check shopping items error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

router.delete("/:id", async (req: AuthRequest, res) => {
  try {
    const { rowCount } = await query(
      `DELETE FROM shopping_items WHERE id = $1 AND ${visibilitySql('shopping_items', 2, 3)}`,
      [req.params.id, req.familyId, req.actualUserId]
    );
    if (!rowCount) return res.status(404).json({ error: "not found" });
    res.status(204).end();
  } catch (error) {
        console.error('Delete shopping items error:', error);
        res.status(500).json({ success: false, error: 'Internal server error' });
  }
});

export default router;