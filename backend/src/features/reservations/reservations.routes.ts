import { Router } from "express";
import { and, eq, gte, sql } from "drizzle-orm";
import z from "zod";
import db from "../../shared/config/db.js";
import authenticate from "../../shared/middleware/authenticate.js";
import loadActor from "../../shared/middleware/loadActor.js";
import {
  BadRequestError,
  ForbiddenError,
  HttpError,
  ResourceNotFoundError,
} from "../../shared/utils/errorClasses.js";
import {
  canOperateRestaurant,
  type Transaction,
} from "../restaurants/restaurants.access.js";
import { restaurants } from "../restaurants/restaurants.schema.js";
import { diningTables } from "../tables/tables.schema.js";
import { reservations, reservationEvents } from "./reservations.schema.js";

const router = Router();
const id = z.coerce.number().int().min(1).max(2147483647);
const slot = z.object({
  restaurantId: id,
  partySize: z.coerce.number().int().min(1).max(32767),
  startsAt: z.iso.datetime({ offset: true }),
});
const guestName = z.string().trim().min(1).max(100);
const editBooking = slot.omit({ restaurantId: true }).extend({ guestName }).strict();
const booking = slot.extend({
  source: z.enum(["online", "phone", "walk_in"]),
  tableId: id.optional(),
  guestName,
  guestPhone: z
    .string()
    .regex(/^\+[1-9]\d{7,14}$/)
    .optional(),
});

async function findAvailability(
  tx: Transaction,
  input: z.infer<typeof slot>,
  now: Date,
  walkIn = false,
  tableId?: number,
  excludeReservationId?: number,
) {
  const [restaurant] = await tx
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, input.restaurantId))
    .for("share");
  if (!restaurant) throw new ResourceNotFoundError("Restaurant not found");
  if (!restaurant.isActive || input.partySize > restaurant.maxPartySize)
    throw new BadRequestError("Restaurant cannot accept this party");
  const startsAt = walkIn ? now : new Date(input.startsAt);
  const endsAt = new Date(
    startsAt.getTime() + restaurant.defaultDurationMinutes * 60000,
  );
  if (!walkIn && startsAt < now)
    throw new BadRequestError("Choose a future time");
  const result = await tx.execute(sql`
  WITH times AS (
   SELECT ${startsAt.toISOString()}::timestamptz AT TIME ZONE ${restaurant.timezone} AS start_local,
     ${endsAt.toISOString()}::timestamptz AT TIME ZONE ${restaurant.timezone} AS end_local,
     ${now.toISOString()}::timestamptz AT TIME ZONE ${restaurant.timezone} AS now_local
  )
  SELECT 1 FROM times JOIN business_hours h ON h.restaurant_id = ${restaurant.id}
     AND h.day_of_week = EXTRACT(DOW FROM start_local)
  WHERE start_local::date = end_local::date
    AND start_local::time >= h.opens_at AND start_local::time < h.closes_at
    AND end_local::time >= h.opens_at AND end_local::time <= h.closes_at
    AND start_local::date <= now_local::date + ${restaurant.bookingHorizonDays}::integer
    AND (${walkIn} OR mod(EXTRACT(EPOCH FROM (start_local::time-h.opens_at)),
      ${restaurant.slotIntervalMinutes}::integer * 60) = 0)
 `);
  if (!result.rows.length)
    throw new BadRequestError(
      "Time is outside bookable hours, slot grid, or booking horizon",
    );
  const query = tx
    .select()
    .from(diningTables)
    .where(
      and(
        eq(diningTables.restaurantId, restaurant.id),
        eq(diningTables.isActive, true),
        sql`${diningTables.minCapacity} <= ${input.partySize}`,
        gte(diningTables.maxCapacity, input.partySize),
        tableId === undefined ? undefined : eq(diningTables.id, tableId),
        sql`NOT EXISTS (SELECT 1 FROM reservations r WHERE r.table_id = ${diningTables.id}
    AND r.status IN ('pending','confirmed','seated') AND r.starts_at < ${endsAt.toISOString()}::timestamptz
    AND r.ends_at > ${startsAt.toISOString()}::timestamptz
    ${excludeReservationId === undefined ? sql`` : sql`AND r.id <> ${excludeReservationId}`})`,
      ),
    )
    .orderBy(diningTables.maxCapacity, diningTables.id);
  const tables = await (tableId === undefined ? query : query.for("share"));
  return { tables, startsAt, endsAt };
}

async function lockOnlineTable(tx: Transaction, tableId: number, partySize: number) {
  const [table] = await tx
    .select()
    .from(diningTables)
    .where(eq(diningTables.id, tableId))
    .for("share");
  if (!table?.isActive || table.minCapacity > partySize || table.maxCapacity < partySize)
    throw new HttpError("Table is no longer available", 409);
}

router.get("/slots", async (req, res) => {
  const { restaurantId, date } = z
    .object({ restaurantId: id, date: z.iso.date() })
    .parse(req.query);
  const { rows } = await db.execute<{ startsAt: string }>(sql`
    SELECT to_json(instant.starts_at) AS "startsAt"
    FROM restaurants r
    JOIN business_hours h ON h.restaurant_id = r.id
      AND h.day_of_week = EXTRACT(DOW FROM ${date}::date)
    CROSS JOIN LATERAL generate_series(
      ${date}::date + h.opens_at,
      ${date}::date + h.closes_at,
      make_interval(mins => r.slot_interval_minutes)
    ) AS slot(start_local)
    CROSS JOIN LATERAL (
      SELECT slot.start_local AT TIME ZONE r.timezone AS starts_at
    ) instant
    WHERE r.id = ${restaurantId} AND r.is_active
      AND ${date}::date BETWEEN (now() AT TIME ZONE r.timezone)::date
        AND (now() AT TIME ZONE r.timezone)::date + r.booking_horizon_days::integer
      AND instant.starts_at > now()
      AND (instant.starts_at AT TIME ZONE r.timezone) = slot.start_local
      AND ((instant.starts_at + make_interval(mins => r.default_duration_minutes))
        AT TIME ZONE r.timezone) BETWEEN ${date}::date + h.opens_at AND ${date}::date + h.closes_at
      AND slot.start_local < ${date}::date + h.closes_at
    ORDER BY instant.starts_at
  `);
  res.json(rows);
});

router.get("/availability", async (req, res) => {
  const input = slot.parse(req.query);
  const { tables, startsAt, endsAt } = await db.transaction((tx) =>
    findAvailability(tx, input, new Date()),
  );
  res.json({ available: tables.length > 0, startsAt, endsAt });
});
router.use(authenticate, loadActor);
router.get("/mine", async (req, res) => {
  res.json(
    await db
      .select()
      .from(reservations)
      .where(eq(reservations.customerId, req.actor.id))
      .orderBy(reservations.startsAt),
  );
});
router.get("/", async (req, res) => {
  const q = z.object({ restaurantId: id, date: z.iso.date() }).parse(req.query);
  if (!(await canOperateRestaurant(req.actor, q.restaurantId)))
    throw new ForbiddenError("Forbidden");
  const [restaurant] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, q.restaurantId));
  if (!restaurant) throw new ResourceNotFoundError("Restaurant not found");
  res.json(
    await db
      .select()
      .from(reservations)
      .where(
        and(
          eq(reservations.restaurantId, q.restaurantId),
          sql`${reservations.startsAt} >= (${q.date}::date::timestamp AT TIME ZONE ${restaurant.timezone})`,
          sql`${reservations.startsAt} < ((${q.date}::date + 1)::timestamp AT TIME ZONE ${restaurant.timezone})`,
        ),
      )
      .orderBy(reservations.startsAt),
  );
});
router.post("/", async (req, res) => {
  const input = booking.parse(req.body);
  const online = input.source === "online";
  if (online ? input.tableId !== undefined : input.tableId === undefined)
    throw new BadRequestError(
      "Staff must select a table; online bookings are assigned automatically",
    );
  const row = await db.transaction(async (tx) => {
    if (
      !online &&
      !(await canOperateRestaurant(req.actor, input.restaurantId, tx))
    )
      throw new ForbiddenError("Forbidden");
    const now = new Date();
    const { tables, startsAt, endsAt } = await findAvailability(
      tx,
      input,
      now,
      input.source === "walk_in",
      input.tableId,
    );
    const candidate = tables[0];
    if (!candidate) throw new HttpError("No fitting table is available", 409);
    if (online) await lockOnlineTable(tx, candidate.id, input.partySize);
    const status = online ? "pending" : input.source === "walk_in" ? "seated" : "confirmed";
    const [created] = await tx
      .insert(reservations)
      .values({
        restaurantId: input.restaurantId,
        tableId: candidate.id,
        customerId: online ? req.actor.id : null,
        createdBy: req.actor.id,
        guestName: input.guestName,
        guestPhone: input.guestPhone,
        partySize: input.partySize,
        source: input.source,
        startsAt,
        endsAt,
        status,
      })
      .returning();
    await tx
      .insert(reservationEvents)
      .values({
        reservationId: created.id,
        actorId: req.actor.id,
        toStatus: status,
      });
    return created;
  });
  res.status(201).json(row);
});
const transitions = {
  confirm: ["pending", "confirmed"],
  unconfirm: ["confirmed", "pending"],
  seat: ["confirmed", "seated"],
  complete: ["seated", "completed"],
  cancel: ["confirmed", "cancelled"],
  "no-show": ["confirmed", "no_show"],
} as const;
router.get("/:id", async (req, res) => {
  const [row] = await db
    .select()
    .from(reservations)
    .where(eq(reservations.id, id.parse(req.params.id)));
  if (!row) throw new ResourceNotFoundError("Reservation not found");
  if (
    row.customerId !== req.actor.id &&
    !(await canOperateRestaurant(req.actor, row.restaurantId))
  )
    throw new ForbiddenError("Forbidden");
  res.json(row);
});
router.patch("/:id", async (req, res) => {
  const bookingId = id.parse(req.params.id);
  const input = editBooking.parse(req.body);
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(reservations)
      .where(eq(reservations.id, bookingId))
      .for("update");
    if (!row) throw new ResourceNotFoundError("Reservation not found");
    if (
      row.customerId !== req.actor.id &&
      !(await canOperateRestaurant(req.actor, row.restaurantId, tx))
    )
      throw new ForbiddenError("Forbidden");

    const now = new Date();
    if ((row.status !== "pending" && row.status !== "confirmed") || row.startsAt <= now)
      throw new HttpError("This reservation can no longer be edited", 409);

    const { tables, startsAt, endsAt } = await findAvailability(
      tx, { ...input, restaurantId: row.restaurantId }, now, false, undefined, row.id,
    );
    const candidate = tables.find((table) => table.id === row.tableId) ?? tables[0];
    if (!candidate) throw new HttpError("No fitting table is available", 409);
    await lockOnlineTable(tx, candidate.id, input.partySize);

    const [changed] = await tx
      .update(reservations)
      .set({ ...input, startsAt, endsAt, tableId: candidate.id })
      .where(eq(reservations.id, bookingId))
      .returning();
    return changed;
  });
  res.json(updated);
});
router.post("/:id/:action", async (req, res) => {
  const bookingId = id.parse(req.params.id);
  const action = z
    .enum(["confirm", "unconfirm", "seat", "complete", "cancel", "no-show"])
    .parse(req.params.action);
  const [from, to] = transitions[action];
  const updated = await db.transaction(async (tx) => {
    const [row] = await tx
      .select()
      .from(reservations)
      .where(eq(reservations.id, bookingId))
      .for("update");
    if (!row) throw new ResourceNotFoundError("Reservation not found");
    const staff = await canOperateRestaurant(req.actor, row.restaurantId, tx);
    const changesConfirmation = action === "confirm" || action === "unconfirm";
    if (!staff && (!(changesConfirmation || action === "cancel") || row.customerId !== req.actor.id))
      throw new ForbiddenError("Forbidden");
    const now = Date.now();
    if (action === "no-show" && now < row.startsAt.getTime() + 15 * 60000)
      throw new HttpError("Too early to mark no-show", 409);
    if (changesConfirmation && now >= row.startsAt.getTime())
      throw new HttpError("Reservation start time has passed", 409);
    if (!staff && action === "cancel" && row.startsAt.getTime() - now < 120 * 60000)
      throw new HttpError("Cancellation cutoff has passed", 409);
    const expectedStatus = action === "cancel" && row.status === "pending" ? "pending" : from;
    const [changed] = await tx
      .update(reservations)
      .set({ status: to })
      .where(and(eq(reservations.id, bookingId), eq(reservations.status, expectedStatus)))
      .returning();
    if (!changed) throw new HttpError("Reservation status has changed", 409);
    await tx
      .insert(reservationEvents)
      .values({
        reservationId: bookingId,
        actorId: req.actor.id,
        fromStatus: expectedStatus,
        toStatus: to,
      });
    return changed;
  });
  res.json(updated);
});
export default router;
