import { Router } from "express";
import { query } from "../db";
import { authMiddleware, AuthRequest } from "../middleware/auth";
import { visibilitySql, sanitizeHiddenFrom } from "../lib/visibility";
import { REMINDER_OPTIONS } from "@famhub/shared";
import { isUuid } from "../lib/rewards";

const router = Router();
router.use(authMiddleware);

const COLUMNS = `id, title, description, location, start_time, end_time, member_id, color, reminder_minutes, created_by, hidden_from`;

const parseBody = (body: any) => {
  const {
    title,
    description = null,
    location = null,
    start_time,
    end_time,
    member_id = null,
    color = "#3b82f6",
    reminder_minutes = null,
  } = body;

  if (typeof title !== "string" || !title.trim()) return { error: "title is required" };

  const start = new Date(start_time);
  const end = new Date(end_time);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || end <= start) {
    return { error: "end_time must be after start_time" };
  }

  if (reminder_minutes !== null && !REMINDER_OPTIONS.includes(reminder_minutes)) {
    return { error: "invalid reminder" };
  }

  return {
    value: {
      title: title.trim(),
      description,
      location,
      start_time: start.toISOString(),
      end_time: end.toISOString(),
      member_id,
      color,
      reminder_minutes,
    },
  };
};

const memberInFamily = async (memberId: string | null, familyId?: string) => {
  if (memberId === null) return true;
  if (!isUuid(memberId)) return false;
  const found = await query('SELECT 1 FROM family_members WHERE id = $1 AND family_id = $2', [memberId, familyId]);
  return found.rows.length > 0;
};

router.get("/", async (req: AuthRequest, res, next) => {
  try {
    const { from, to } = req.query as { from?: string; to?: string };
    if (!from || !to) return res.status(400).json({ error: "from and to are required" });
    const { rows } = await query(
      `SELECT ${COLUMNS} FROM appointments
       WHERE ${visibilitySql('appointments', 1, 2)} AND start_time >= $3::date AND start_time < ($4::date + 1)
       ORDER BY start_time`,
      [req.familyId, req.actualUserId, from, to]
    );
    res.json(rows);
  } catch (err) {
    next(err);
  }
});

router.post("/", async (req: AuthRequest, res, next) => {
  try {
    const parsed = parseBody(req.body);
    if ("error" in parsed) return res.status(400).json({ error: parsed.error });
	const v = parsed.value;
	if (!(await memberInFamily(v.member_id, req.familyId))) {
      	return res.status(400).json({ error: "invalid member" });
    }
    const cleanedHiddenFrom = Array.isArray(req.body.hidden_from)
      ? await sanitizeHiddenFrom(query, req.actualUserId!, req.body.hidden_from)
      : [];
    const { rows } = await query(
      `INSERT INTO appointments
         (user_id, family_id, created_by, title, description, location, start_time, end_time, member_id, color, reminder_minutes, hidden_from)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING ${COLUMNS}`,
      [req.actualUserId, req.familyId, req.actualUserId, v.title, v.description, v.location, v.start_time, v.end_time, v.member_id, v.color, v.reminder_minutes, cleanedHiddenFrom]
    );
    res.status(201).json(rows[0]);
  } catch (err) {
    next(err);
  }
});

router.put("/:id", async (req: AuthRequest, res, next) => {
  try {
    const parsed = parseBody(req.body);
    if ("error" in parsed) return res.status(400).json({ error: parsed.error });
    const v = parsed.value;
    if (!(await memberInFamily(v.member_id, req.familyId))) {
          return res.status(400).json({ error: "invalid member" });
    }
    const existing = await query(
      `SELECT created_by, hidden_from FROM appointments WHERE id = $1 AND ${visibilitySql('appointments', 2, 3)}`,
      [req.params.id, req.familyId, req.actualUserId]
    );
    if (!existing.rows[0]) return res.status(404).json({ error: "not found" });

    let hiddenFrom = existing.rows[0].hidden_from;
    if (req.body.hidden_from !== undefined) {
      if (existing.rows[0].created_by !== req.actualUserId) {
        return res.status(403).json({ error: "Only the creator can change who sees this" });
      }
      hiddenFrom = await sanitizeHiddenFrom(query, existing.rows[0].created_by, req.body.hidden_from);
    }

    const { rows } = await query(
      `UPDATE appointments SET
         title = $3, description = $4, location = $5, start_time = $6, end_time = $7,
         member_id = $8, color = $9, reminder_minutes = $10, hidden_from = $11, updated_at = NOW()
       WHERE id = $1 AND family_id = $2
       RETURNING ${COLUMNS}`,
      [req.params.id, req.familyId, v.title, v.description, v.location, v.start_time, v.end_time, v.member_id, v.color, v.reminder_minutes, hiddenFrom]
    );
    if (!rows[0]) return res.status(404).json({ error: "not found" });
    res.json(rows[0]);
  } catch (err) {
    next(err);
  }
});

router.delete("/:id", async (req: AuthRequest, res, next) => {
  try {
    const { rowCount } = await query(
      `DELETE FROM appointments WHERE id = $1 AND ${visibilitySql('appointments', 2, 3)}`,
      [req.params.id, req.familyId, req.actualUserId]
    );
    if (!rowCount) return res.status(404).json({ error: "not found" });
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

export default router;