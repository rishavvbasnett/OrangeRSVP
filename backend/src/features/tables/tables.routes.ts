import { Router } from "express";
import { and, eq, gt, inArray } from "drizzle-orm";
import z from "zod";
import db from "../../shared/config/db.js";
import authenticate from "../../shared/middleware/authenticate.js";
import loadActor from "../../shared/middleware/loadActor.js";
import {
  HttpError,
  ForbiddenError,
  ResourceNotFoundError,
} from "../../shared/utils/errorClasses.js";
import { IdParamSchema } from "../../shared/shared.validation.js";
import { canOperateRestaurant } from "../restaurants/restaurants.access.js";
import { reservations } from "../reservations/reservations.schema.js";
import { diningTables } from "./tables.schema.js";

const router = Router();
const idSchema = IdParamSchema.max(2147483647);
const input = z.strictObject({
  name: z.string().trim().min(1).max(80),
  minCapacity: z.number().int().min(1).max(32767).optional(),
  maxCapacity: z.number().int().min(1).max(32767),
  isActive: z.boolean().optional(),
});
router.get(
  "/restaurants/:id/tables",
  authenticate,
  loadActor,
  async (req, res) => {
    const id = idSchema.parse(req.params.id);
    if (!(await canOperateRestaurant(req.actor, id)))
      throw new ForbiddenError("Forbidden");
    res.json(
      await db
        .select()
        .from(diningTables)
        .where(eq(diningTables.restaurantId, id))
        .orderBy(diningTables.id),
    );
  },
);
router.post(
  "/restaurants/:id/tables",
  authenticate,
  loadActor,
  async (req, res) => {
    const restaurantId = idSchema.parse(req.params.id);
    const values = input.parse(req.body);
    const table = await db.transaction(async (tx) => {
      if (!(await canOperateRestaurant(req.actor, restaurantId, tx)))
        throw new ForbiddenError("Forbidden");
      const [row] = await tx
        .insert(diningTables)
        .values({ ...values, restaurantId })
        .returning();
      return row;
    });
    res.status(201).json(table);
  },
);
router.patch("/tables/:id", authenticate, loadActor, async (req, res) => {
  const id = idSchema.parse(req.params.id);
  const values = input
    .partial()
    .refine((v) => Object.keys(v).length > 0, "Provide a table setting")
    .parse(req.body);
  const table = await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(diningTables)
      .where(eq(diningTables.id, id));
    if (!existing) throw new ResourceNotFoundError("Table not found");
    if (!(await canOperateRestaurant(req.actor, existing.restaurantId, tx)))
      throw new ForbiddenError("Forbidden");
    await tx
      .select({ id: diningTables.id })
      .from(diningTables)
      .where(eq(diningTables.id, id))
      .for("update");
    if (
      values.isActive === false ||
      values.minCapacity !== undefined ||
      values.maxCapacity !== undefined
    ) {
      const [booking] = await tx
        .select({ id: reservations.id })
        .from(reservations)
        .where(
          and(
            eq(reservations.tableId, id),
            inArray(reservations.status, ["pending", "confirmed", "seated"]),
            gt(reservations.endsAt, new Date()),
          ),
        )
        .limit(1);
      if (booking) throw new HttpError("Table has an active booking", 409);
    }
    const [updated] = await tx
      .update(diningTables)
      .set(values)
      .where(eq(diningTables.id, id))
      .returning();
    return updated;
  });
  res.json(table);
});
export default router;
