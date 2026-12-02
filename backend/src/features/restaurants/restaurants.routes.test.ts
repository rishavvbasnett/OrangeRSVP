import request from "supertest";
import { expect, it } from "vitest";
import app from "../../app.js";
import db from "../../shared/config/db.js";
import { createAdmin, createCustomer } from "../../shared/test/testHelpers.js";
import { businessHours, restaurants } from "./restaurants.schema.js";
import { createRestaurant } from "./restaurants.service.js";

const monday = { dayOfWeek: 1, opensAt: "09:00", closesAt: "21:00" };
const friday = { dayOfWeek: 5, opensAt: "11:00", closesAt: "22:00" };
const input = {
  name: "Orange Bistro",
  address: "20 Main Street",
  timezone: "America/New_York",
  businessHours: [friday, monday],
};

it("grants staff access only at their assigned restaurant and revokes it on removal", async () => {
  const admin = await createAdmin();
  const staff = await createCustomer();
  const [assigned, other] = await Promise.all([
    createRestaurant(admin.user, input),
    createRestaurant(admin.user, input),
  ]);
  const staffUrl = `/restaurants/${assigned.id}/staff`;
  const assign = (authorization: string) =>
    request(app)
      .post(staffUrl)
      .set("Authorization", authorization)
      .send({ userId: staff.user.id });
  const editHours = (restaurantId: number) =>
    request(app)
      .put(`/restaurants/${restaurantId}/hours`)
      .set("Authorization", staff.authorization)
      .send({ businessHours: [] });

  expect((await assign(staff.authorization)).status).toBe(403);
  expect((await editHours(assigned.id)).status).toBe(403);
  const assignments = await Promise.all([
    assign(admin.authorization),
    assign(admin.authorization),
  ]);
  expect(assignments.map(({ status }) => status).sort()).toEqual([201, 409]);
  expect(assignments.find(({ status }) => status === 201)?.body).toMatchObject({
    restaurantId: assigned.id,
    userId: staff.user.id,
  });
  expect((await editHours(assigned.id)).status).toBe(200);
  expect((await editHours(other.id)).status).toBe(403);
  const remove = (authorization: string) =>
    request(app)
      .delete(`${staffUrl}/${staff.user.id}`)
      .set("Authorization", authorization);
  expect((await remove(staff.authorization)).status).toBe(403);
  expect((await remove(admin.authorization)).status).toBe(204);
  expect((await remove(admin.authorization)).status).toBe(404);
  expect((await editHours(assigned.id)).status).toBe(403);
});

it("allows only admins to patch settings and preserves omitted fields and hours", async () => {
  const admin = await createAdmin();
  const staff = await createCustomer();
  const saved = await createRestaurant(admin.user, input);
  const path = `/restaurants/${saved.id}`;
  await request(app)
    .post(`${path}/staff`)
    .set("Authorization", admin.authorization)
    .send({ userId: staff.user.id })
    .expect(201);
  const settings = {
    slotIntervalMinutes: 20,
    defaultDurationMinutes: 120,
    bookingHorizonDays: 45,
    isActive: false,
  };

  await request(app).patch(path).send(settings).expect(401);
  await request(app)
    .patch(path)
    .set("Authorization", staff.authorization)
    .send(settings)
    .expect(403);
  const patch = (body: object) =>
    request(app)
      .patch(path)
      .set("Authorization", admin.authorization)
      .send(body);
  await patch({}).expect(400);
  await patch({ slotIntervalMinutes: 0 }).expect(400);
  await patch({ businessHours: [] }).expect(400);
  await request(app)
    .patch("/restaurants/2147483647")
    .set("Authorization", admin.authorization)
    .send(settings)
    .expect(404);

  const updated = await patch(settings).expect(200);
  expect(updated.body).toMatchObject({
    ...settings,
    name: saved.name,
    maxPartySize: saved.maxPartySize,
    businessHours: saved.businessHours,
  });
  expect((await request(app).get(path).expect(200)).body).toEqual(updated.body);
});

it("rejects assignments with a missing restaurant or user", async () => {
  const admin = await createAdmin();
  const restaurant = await createRestaurant(admin.user, input);
  const assign = (restaurantId: number, userId: number) =>
    request(app)
      .post(`/restaurants/${restaurantId}/staff`)
      .set("Authorization", admin.authorization)
      .send({ userId });
  expect((await assign(2147483647, admin.user.id)).status).toBe(404);
  expect((await assign(restaurant.id, 2147483647)).status).toBe(404);
});

it("creates and publicly reads a restaurant with ordered hours and defaults", async () => {
  const { authorization } = await createAdmin();
  const created = await request(app)
    .post("/restaurants")
    .set("Authorization", authorization)
    .send(input);
  expect(created.status).toBe(201);
  expect(created.body).toMatchObject({
    ...input,
    businessHours: [monday, friday],
    isActive: true,
    slotIntervalMinutes: 15,
    defaultDurationMinutes: 90,
    maxPartySize: 8,
    bookingHorizonDays: 30,
  });
  const [saved] = await db.select().from(restaurants);
  expect(await db.select().from(businessHours)).toHaveLength(2);
  expect((await request(app).get(`/restaurants/${saved.id}`)).body).toEqual(
    created.body,
  );
  expect((await request(app).get("/restaurants")).body).toEqual([created.body]);
  expect((await request(app).get("/restaurants/2147483647")).status).toBe(404);
  expect((await request(app).get("/restaurants/nope")).status).toBe(400);
});

it("denies unauthenticated and customer writes", async () => {
  const { authorization } = await createCustomer();
  expect((await request(app).post("/restaurants").send(input)).status).toBe(
    401,
  );
  expect(
    (
      await request(app)
        .post("/restaurants")
        .set("Authorization", authorization)
        .send(input)
    ).status,
  ).toBe(403);
  expect(
    (
      await request(app)
        .put("/restaurants/1/hours")
        .set("Authorization", authorization)
        .send({ businessHours: [] })
    ).status,
  ).toBe(403);
  expect(await db.select().from(restaurants)).toHaveLength(0);
});

it.each([
  { timezone: "Invalid/Zone" },
  { slotIntervalMinutes: 0 },
  { businessHours: [monday, monday] },
  { businessHours: [{ ...monday, closesAt: "01:00" }] },
])(
  "rejects invalid settings or hours without persisting the restaurant",
  async (overrides) => {
    const { authorization } = await createAdmin();
    const response = await request(app)
      .post("/restaurants")
      .set("Authorization", authorization)
      .send({ ...input, ...overrides });
    expect(response.status).toBe(400);
    expect(await db.select().from(restaurants)).toHaveLength(0);
  },
);

it("rolls back the restaurant when the database rejects its hours", async () => {
  const { user } = await createAdmin();
  await expect(
    createRestaurant(user, { ...input, businessHours: [monday, monday] }),
  ).rejects.toThrow();
  expect(await db.select().from(restaurants)).toHaveLength(0);
  expect(await db.select().from(businessHours)).toHaveLength(0);
});

it("serializes concurrent hours replacements and supports a fully closed week", async () => {
  const { authorization, user } = await createAdmin();
  const saved = await createRestaurant(user, { ...input, businessHours: [] });
  const url = `/restaurants/${saved.id}/hours`;
  const replace = (hours: (typeof monday)[]) =>
    request(app)
      .put(url)
      .set("Authorization", authorization)
      .send({ businessHours: hours });

  const competing = await Promise.all([replace([monday]), replace([friday])]);
  expect(competing.map((response) => response.status)).toEqual([200, 200]);
  const final = await request(app).get(`/restaurants/${saved.id}`);
  expect([[monday], [friday]]).toContainEqual(final.body.businessHours);
  const cleared = await replace([]);
  expect(cleared.status).toBe(200);
  expect(cleared.body.businessHours).toEqual([]);
  expect((await request(app).get("/restaurants")).body).toEqual([cleared.body]);
});
