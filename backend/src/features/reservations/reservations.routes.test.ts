import { expect, it } from "vitest";
import request from "supertest";
import app from "../../app.js";
import db from "../../shared/config/db.js";
import { createAdmin, createCustomer } from "../../shared/test/testHelpers.js";
import { createRestaurant } from "../restaurants/restaurants.service.js";
import { restaurantStaff } from "../restaurants/restaurants.schema.js";
import { reservations, reservationEvents } from "./reservations.schema.js";

it("commits one booking under contention, scopes access, and records transitions", async () => {
  const admin = await createAdmin();
  const customer = await createCustomer();
  const outsider = await createCustomer();
  const date = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const startsAt = date + "T19:00:00.000Z";
  const restaurant = await createRestaurant(admin.user, {
    name: "Race test",
    address: "Test address",
    timezone: "UTC",
    businessHours: Array.from({ length: 7 }, (_, dayOfWeek) => ({
      dayOfWeek,
      opensAt: "12:00",
      closesAt: "23:00",
    })),
  });
  const tablePath = `/restaurants/${restaurant.id}/tables`;
  await request(app)
    .post(tablePath)
    .set("Authorization", outsider.authorization)
    .send({ name: "T1", maxCapacity: 4 })
    .expect(403);
  const table = await request(app)
    .post(tablePath)
    .set("Authorization", admin.authorization)
    .send({ name: "T1", maxCapacity: 4 })
    .expect(201);
  const data = {
    restaurantId: restaurant.id,
    partySize: 2,
    startsAt,
    guestName: "Demo guest",
    source: "online",
  };
  const booking = () =>
    request(app)
      .post("/reservations")
      .set("Authorization", customer.authorization)
      .send(data);
  const results = await Promise.all(Array.from({ length: 50 }, booking));
  expect(results.map((r) => r.status).sort()).toEqual([
    201,
    ...Array<number>(49).fill(409),
  ]);
  const [row] = await db.select().from(reservations);
  expect(await db.select().from(reservations)).toHaveLength(1);
  const { id: _id, ...values } = row;
  await expect(db.insert(reservations).values({
    ...values,
    startsAt: new Date(row.startsAt.getTime() + 15 * 60000),
  })).rejects.toMatchObject({ cause: { code: "23P01" } });
  const duration = row.endsAt.getTime() - row.startsAt.getTime();
  await expect(db.insert(reservations).values({
    ...values,
    startsAt: row.endsAt,
    endsAt: new Date(row.endsAt.getTime() + duration),
  })).resolves.toBeDefined();
  await request(app)
    .get(`/reservations/${row.id}`)
    .set("Authorization", outsider.authorization)
    .expect(403);
  await request(app)
    .patch(`/tables/${table.body.id}`)
    .set("Authorization", admin.authorization)
    .send({ isActive: false })
    .expect(409);
  await request(app)
    .post(`/reservations/${row.id}/confirm`)
    .set("Authorization", outsider.authorization)
    .expect(403);
  const confirmed = await request(app)
    .post(`/reservations/${row.id}/confirm`)
    .set("Authorization", customer.authorization)
    .expect(200);
  expect(confirmed.body.status).toBe("confirmed");
  const edit = (authorization: string, newStart = startsAt) =>
    request(app)
      .patch(`/reservations/${row.id}`)
      .set("Authorization", authorization)
      .send({ guestName: "Updated guest", partySize: 3, startsAt: newStart });
  await edit(outsider.authorization).expect(403);
  const edited = await edit(customer.authorization).expect(200);
  expect(edited.body).toMatchObject({
    id: row.id, tableId: row.tableId, status: "confirmed", guestName: "Updated guest", partySize: 3,
  });
  await edit(customer.authorization, row.endsAt.toISOString()).expect(409);
  const afterConflict = await request(app)
    .get(`/reservations/${row.id}`)
    .set("Authorization", customer.authorization)
    .expect(200);
  expect(afterConflict.body).toEqual(edited.body);
  const manager = await createCustomer();
  await db.insert(restaurantStaff).values({
    restaurantId: restaurant.id,
    userId: manager.user.id,
  });
  await edit(manager.authorization, row.endsAt.toISOString()).expect(409);
  const managerEdit = await edit(manager.authorization).expect(200);
  expect(managerEdit.body).toEqual(edited.body);
  await request(app)
    .post(`/reservations/${row.id}/unconfirm`)
    .set("Authorization", outsider.authorization)
    .expect(403);
  const unconfirmed = await request(app)
    .post(`/reservations/${row.id}/unconfirm`)
    .set("Authorization", customer.authorization)
    .expect(200);
  expect(unconfirmed.body.status).toBe("pending");
  expect((await booking()).status).toBe(409);
  const newStart = date + "T15:00:00.000Z";
  const moved = await edit(customer.authorization, newStart).expect(200);
  expect(moved.body).toMatchObject({ id: row.id, status: "pending", startsAt: newStart });
  const board = await request(app)
    .get("/reservations")
    .query({ restaurantId: restaurant.id, date })
    .set("Authorization", admin.authorization)
    .expect(200);
  expect(board.body).toContainEqual(moved.body);
  await request(app)
    .post(`/reservations/${row.id}/cancel`)
    .set("Authorization", admin.authorization)
    .expect(200);
  expect(await db.select().from(reservationEvents)).toHaveLength(4);
  await edit(customer.authorization, newStart).expect(409);
  const rebooked = await booking().expect(201);
  expect(rebooked.body.id).not.toBe(row.id);
});
