import { describe, it, expect } from "vitest";
import app from "../../app.js";
import request from "supertest";
import db from "../../shared/config/db.js";
import { users } from "./users.schema.js";
import { eq } from "drizzle-orm";
import {
  createAdmin,
  createCustomer,
  seedUser,
} from "../../shared/test/testHelpers.js";
import jwt from "jsonwebtoken";
import { randomUUID } from "node:crypto";
import env from "../../shared/config/env.js";
import {
  signAccessToken,
  verifyAndDecodeAccessToken,
  blocklistAccessToken,
} from "../auth/auth.tokens.js";

const api = request(app);

describe("No token for each route returns 401", () => {
  it.each([
    { method: "get", path: "/users" },
    { method: "get", path: "/users/1" },
    { method: "patch", path: "/users/1" },
    { method: "post", path: "/users/1/deactivate" },
  ])("$method $path without a token returns 401", async ({ method, path }) => {
    let response;
    if (method === "get") response = await api.get(path);
    if (method === "patch") response = await api.patch(path);
    if (method === "post") response = await api.post(path);

    expect(response?.status).toBe(401);
  });
});

describe("POST /users", () => {
  describe("HAPPY PATH", () => {
    it("HAPPY PATH: returns UserDto and persists user with: VALID INPUT", async () => {
      const signupBody = {
        name: "user1",
        email: "user1@gmail.com",
        phone: "+14959595959",
        password: "1234",
      };
      const response = await api.post("/users").send(signupBody);

      expect(response.status).toBe(201);
      expect(response.body.email).toBe("user1@gmail.com");
      expect(response.body.platformRole).toBe("customer");
      expect(response.body).not.toHaveProperty("passwordHash");

      const [storedUser] = await db
        .select()
        .from(users)
        .where(eq(users.id, response.body.id));
      expect(storedUser.email).toBe("user1@gmail.com");
    });
  });

  describe("VALIDATION FAILURES", () => {
    it.each([
      { label: "empty body", payload: {} },
      {
        label: "missing name",
        payload: { email: "a@example.com", password: "pw" },
      },
      {
        label: "empty name",
        payload: { name: "", email: "a@example.com", password: "pw" },
      },
      {
        label: "name is only spaces",
        payload: { name: "   ", email: "a@example.com", password: "pw" },
      },
      {
        label: "name is not a string",
        payload: { name: 123, email: "a@example.com", password: "pw" },
      },
      { label: "missing email", payload: { name: "a", password: "pw" } },
      {
        label: "empty email",
        payload: { name: "a", email: "", password: "pw" },
      },
      {
        label: "email without @",
        payload: { name: "a", email: "not-an-email", password: "pw" },
      },
      {
        label: "email is only spaces",
        payload: { name: "a", email: "   ", password: "pw" },
      },
      {
        label: "missing password",
        payload: { name: "a", email: "a@example.com" },
      },
      {
        label: "empty password",
        payload: { name: "a", email: "a@example.com", password: "" },
      },
      {
        label: "password is not a string",
        payload: { name: "a", email: "a@example.com", password: 123 },
      },
      {
        label: "phone not E.164",
        payload: {
          name: "a",
          email: "a@example.com",
          phone: "415-555-2671",
          password: "pw",
        },
      },
      {
        label: "phone is not a string",
        payload: {
          name: "a",
          email: "a@example.com",
          phone: 4155552671,
          password: "pw",
        },
      },
    ])("returns 400 and creates no user with: $label", async ({ payload }) => {
      const response = await api.post("/users").send(payload);
      expect(response.status).toBe(400);
      expect(await db.select().from(users)).toHaveLength(0);
    });

    it("returns 409 for a duplicate email and keeps one row", async () => {
      const signupBody = {
        name: "first",
        email: "same@example.com",
        password: "Password123!",
      };
      const firstResponse = await api.post("/users").send(signupBody);
      expect(firstResponse.status).toBe(201);

      const duplicateBody = {
        name: "second",
        email: "  SAME@Example.com ",
        password: "Password123!",
      };
      const secondResponse = await api.post("/users").send(duplicateBody);

      expect(secondResponse.status).toBe(409);
      expect(secondResponse.body.error).toBe("Resource already exists");

      const storedUsers = await db.select().from(users);
      expect(storedUsers).toHaveLength(1);
    });
  });

  describe("OTHERS", () => {
    it("works without an Authorization header (signup is public)", async () => {
      const signupBody = {
        name: "public",
        email: "public@example.com",
        password: "Password123!",
      };

      const response = await api.post("/users").send(signupBody);

      expect(response.status).toBe(201);
    });

    it("ignores platformRole in the body and always creates a customer", async () => {
      const escalationBody = {
        name: "sneaky",
        email: "sneaky@example.com",
        password: "Password123!",
        platformRole: "admin",
      };

      const response = await api.post("/users").send(escalationBody);

      expect(response.status).toBe(201);
      expect(response.body.platformRole).toBe("customer");

      const [storedUser] = await db
        .select()
        .from(users)
        .where(eq(users.id, response.body.id));
      expect(storedUser.platformRole).toBe("customer");
    });

    it("ignores isActive in the body and always creates an active user", async () => {
      const inactiveBody = {
        name: "inactive",
        email: "inactive@example.com",
        password: "Password123!",
        isActive: false,
      };

      const response = await api.post("/users").send(inactiveBody);

      expect(response.status).toBe(201);
      expect(response.body.isActive).toBe(true);

      const [storedUser] = await db
        .select()
        .from(users)
        .where(eq(users.id, response.body.id));
      expect(storedUser.isActive).toBe(true);
    });

    it("returns 429 on the 6th signup within the window", async () => {
      for (let attempt = 1; attempt <= 5; attempt++) {
        const signupBody = {
          name: "user",
          email: `user${attempt}@example.com`,
          password: "Password123!",
        };
        const response = await api.post("/users").send(signupBody);
        expect(response.status).toBe(201);
      }

      const sixthBody = {
        name: "user",
        email: "user6@example.com",
        password: "Password123!",
      };
      const sixthResponse = await api.post("/users").send(sixthBody);

      expect(sixthResponse.status).toBe(429);
    });

    it("returns one 201 & four 409 on 5 concurrent signups with the same email", async () => {
      const signupBody = {
        name: "race",
        email: "race@gmail.com",
        password: "123",
      };

      const requests = [];
      for (let index = 0; index < 5; index++) {
        requests.push(api.post("/users").send(signupBody));
      }
      const responses = await Promise.all(requests);

      let createdCount = 0;
      let conflictCount = 0;
      for (const response of responses) {
        if (response.status === 201) createdCount++;
        if (response.status === 409) conflictCount++;
      }
      expect(createdCount).toBe(1);
      expect(conflictCount).toBe(4);
    });
  });
});

describe("GET /users", () => {
  describe("HAPPY PATH:", () => {
    it("returns all users with ROLE: ADMIN", async () => {
      const admin = await createAdmin();
      const firstCustomer = await createCustomer();
      const secondCustomer = await createCustomer();
      const response = await api
        .get("/users")
        .set("Authorization", admin.authorization);
      expect(response.status).toBe(200);
      expect(response.body).toHaveLength(3);

      const returnedIds = [];
      for (const user of response.body) {
        returnedIds.push(user.id);
        expect(user).not.toHaveProperty("passwordHash");
      }
      expect(returnedIds).toContain(admin.user.id);
      expect(returnedIds).toContain(firstCustomer.user.id);
      expect(returnedIds).toContain(secondCustomer.user.id);
    });
  });
  describe("AUTH/ROLE FAILURES", () => {
    it("returns 403 with with ROLE: CUSTOMER", async () => {
      const customer = await createCustomer();
      const response = await api
        .get("/users")
        .set("Authorization", customer.authorization);
      expect(response.status).toBe(403);
      expect(response.body).toHaveProperty("error");
    });
  });
});

describe("GET /users/:id", () => {
  describe("HAPPY PATH", () => {
    it("returns own profile for a customer using their own token", async () => {
      const customer = await createCustomer();

      const response = await api
        .get(`/users/${customer.user.id}`)
        .set("Authorization", customer.authorization);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(customer.user.id);
      expect(response.body.email).toBe(customer.user.email);
      expect(response.body).not.toHaveProperty("passwordHash");
    });
    it("returns any customer's profile for an admin", async () => {
      const admin = await createAdmin();
      const customer = await createCustomer();

      const response = await api
        .get(`/users/${customer.user.id}`)
        .set("Authorization", admin.authorization);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(customer.user.id);
      expect(response.body.email).toBe(customer.user.email);
      expect(response.body).not.toHaveProperty("passwordHash");
    });
  });
  describe("VALIDATION FAILURES", () => {
    it.each([
      { label: "string id", id: "abc" },
      { label: "blank id (space)", id: "%20" },
      { label: "negative number id", id: "-1" },
      { label: "zero id", id: "0" },
      { label: "decimal id", id: "1.5" },
      { label: "mixed digits and letters", id: "12abc" },
    ])("returns 400 and no user with $label", async ({ id }) => {
      const admin = await createAdmin();

      const response = await api
        .get(`/users/${id}`)
        .set("Authorization", admin.authorization);

      expect(response.status).toBe(400);
      expect(response.body).toHaveProperty("error");
      expect(response.body).not.toHaveProperty("id");
      expect(response.body).not.toHaveProperty("email");
    });
  });
  describe("AUTH/ACTOR FAILURES", () => {
    it("returns 403 and no user when a customer reads another customer", async () => {
      const firstCustomer = await createCustomer();
      const secondCustomer = await createCustomer();

      const response = await api
        .get(`/users/${firstCustomer.user.id}`)
        .set("Authorization", secondCustomer.authorization);

      expect(response.status).toBe(403);
      expect(response.body).toHaveProperty("error");
      expect(response.body).not.toHaveProperty("id");
      expect(response.body).not.toHaveProperty("email");
    });
  });

  describe("OTHER FAILURES", () => {
    it("returns 404 for a user that does not exist", async () => {
      const admin = await createAdmin();

      const response = await api
        .get("/users/999")
        .set("Authorization", admin.authorization);

      expect(response.status).toBe(404);
      expect(response.body).toHaveProperty("error");
    });
  });
});

const findStoredUser = async (userId: number) => {
  const [storedUser] = await db
    .select()
    .from(users)
    .where(eq(users.id, userId));
  return storedUser;
};

describe("PATCH /users/:id", () => {
  describe("HAPPY PATH", () => {
    it("customer updates own name and phone and the change persists", async () => {
      const customer = await createCustomer();
      const updateBody = { name: "New Name", phone: "+14155550000" };

      const response = await api
        .patch(`/users/${customer.user.id}`)
        .set("Authorization", customer.authorization)
        .send(updateBody);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe("New Name");
      expect(response.body.phone).toBe("+14155550000");
      expect(response.body).not.toHaveProperty("passwordHash");

      const storedUser = await findStoredUser(customer.user.id);
      expect(storedUser.name).toBe("New Name");
      expect(storedUser.phone).toBe("+14155550000");
    });

    it("admin updates another user's profile", async () => {
      const admin = await createAdmin();
      const customer = await createCustomer();

      const response = await api
        .patch(`/users/${customer.user.id}`)
        .set("Authorization", admin.authorization)
        .send({ name: "Changed By Admin" });

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(customer.user.id);
      expect(response.body.name).toBe("Changed By Admin");
    });

    it("updating only name leaves phone unchanged", async () => {
      const customer = await createCustomer();
      await api
        .patch(`/users/${customer.user.id}`)
        .set("Authorization", customer.authorization)
        .send({ phone: "+14155551111" });

      const response = await api
        .patch(`/users/${customer.user.id}`)
        .set("Authorization", customer.authorization)
        .send({ name: "Only Name" });

      expect(response.status).toBe(200);
      expect(response.body.name).toBe("Only Name");
      expect(response.body.phone).toBe("+14155551111");
    });
  });

  describe("VALIDATION FAILURES", () => {
    it.each([
      { label: "empty body", payload: {} },
      { label: "empty name", payload: { name: "" } },
      { label: "name is only spaces", payload: { name: "   " } },
      { label: "name is not a string", payload: { name: 123 } },
      { label: "phone not E.164", payload: { phone: "415-555-2671" } },
      { label: "phone is not a string", payload: { phone: 4155552671 } },
    ])("returns 400 and changes nothing with $label", async ({ payload }) => {
      const customer = await createCustomer();

      const response = await api
        .patch(`/users/${customer.user.id}`)
        .set("Authorization", customer.authorization)
        .send(payload);

      expect(response.status).toBe(400);
      expect(response.body).toHaveProperty("error");

      const storedUser = await findStoredUser(customer.user.id);
      expect(storedUser.name).toBe(customer.user.name);
      expect(storedUser.phone).toBe(customer.user.phone);
    });

    it.each([
      { label: "string id", id: "abc" },
      { label: "negative number id", id: "-1" },
      { label: "zero id", id: "0" },
      { label: "decimal id", id: "1.5" },
    ])("returns 400 with $label", async ({ id }) => {
      const admin = await createAdmin();

      const response = await api
        .patch(`/users/${id}`)
        .set("Authorization", admin.authorization)
        .send({ name: "Valid Name" });

      expect(response.status).toBe(400);
      expect(response.body).toHaveProperty("error");
    });
  });

  describe("SNEAKY FIELDS (mass assignment)", () => {
    it.each([
      { label: "isActive", sneakyField: { isActive: false } },
      { label: "platformRole", sneakyField: { platformRole: "admin" } },
      { label: "email", sneakyField: { email: "attacker@example.com" } },
      { label: "passwordHash", sneakyField: { passwordHash: "attacker-hash" } },
      { label: "password", sneakyField: { password: "NewPassword123!" } },
      { label: "id", sneakyField: { id: 999 } },
      {
        label: "createdAt",
        sneakyField: { createdAt: "2000-01-01T00:00:00.000Z" },
      },
    ])("ignores $label sent next to a valid field", async ({ sneakyField }) => {
      const customer = await createCustomer();
      const sneakyBody = { name: "Legit Name", ...sneakyField };

      const response = await api
        .patch(`/users/${customer.user.id}`)
        .set("Authorization", customer.authorization)
        .send(sneakyBody);

      expect(response.status).toBe(200);
      expect(response.body.name).toBe("Legit Name");

      const storedUser = await findStoredUser(customer.user.id);
      expect(storedUser.id).toBe(customer.user.id);
      expect(storedUser.isActive).toBe(true);
      expect(storedUser.platformRole).toBe("customer");
      expect(storedUser.email).toBe(customer.user.email);
      expect(storedUser.passwordHash).toBe(customer.user.passwordHash);
      expect(storedUser.createdAt).toEqual(customer.user.createdAt);
    });

    it("returns 400 when the body has only forbidden fields", async () => {
      const customer = await createCustomer();
      const onlyForbiddenBody = {
        isActive: false,
        platformRole: "admin",
        email: "attacker@example.com",
      };

      const response = await api
        .patch(`/users/${customer.user.id}`)
        .set("Authorization", customer.authorization)
        .send(onlyForbiddenBody);

      expect(response.status).toBe(400);

      const storedUser = await findStoredUser(customer.user.id);
      expect(storedUser.isActive).toBe(true);
      expect(storedUser.platformRole).toBe("customer");
      expect(storedUser.email).toBe(customer.user.email);
    });

    it("a customer who tries to make themselves admin still cannot use admin routes", async () => {
      const customer = await createCustomer();
      await api
        .patch(`/users/${customer.user.id}`)
        .set("Authorization", customer.authorization)
        .send({ name: "Wannabe", platformRole: "admin" });

      const response = await api
        .get("/users")
        .set("Authorization", customer.authorization);

      expect(response.status).toBe(403);
    });
  });

  describe("AUTH/ACTOR FAILURES", () => {
    it("returns 403 and changes nothing when a customer updates another customer", async () => {
      const firstCustomer = await createCustomer();
      const secondCustomer = await createCustomer();

      const response = await api
        .patch(`/users/${firstCustomer.user.id}`)
        .set("Authorization", secondCustomer.authorization)
        .send({ name: "Hacked" });

      expect(response.status).toBe(403);
      expect(response.body).toHaveProperty("error");
      expect(response.body).not.toHaveProperty("id");

      const storedUser = await findStoredUser(firstCustomer.user.id);
      expect(storedUser.name).toBe(firstCustomer.user.name);
    });
  });

  describe("OTHER FAILURES", () => {
    it("returns 404 for a user that does not exist", async () => {
      const admin = await createAdmin();

      const response = await api
        .patch("/users/999")
        .set("Authorization", admin.authorization)
        .send({ name: "Nobody" });

      expect(response.status).toBe(404);
      expect(response.body).toHaveProperty("error");
    });
  });
});

describe("POST /users/:id/deactivate", () => {
  describe("HAPPY PATH", () => {
    it("admin deactivates a customer and the change persists", async () => {
      const admin = await createAdmin();
      const customer = await createCustomer();

      const response = await api
        .post(`/users/${customer.user.id}/deactivate`)
        .set("Authorization", admin.authorization);

      expect(response.status).toBe(200);
      expect(response.body.id).toBe(customer.user.id);
      expect(response.body.isActive).toBe(false);
      expect(response.body).not.toHaveProperty("passwordHash");

      const storedUser = await findStoredUser(customer.user.id);
      expect(storedUser.isActive).toBe(false);
    });

    it("the deactivated user's still-valid token gets 401 on the next request", async () => {
      const admin = await createAdmin();
      const customer = await createCustomer();

      const beforeResponse = await api
        .get(`/users/${customer.user.id}`)
        .set("Authorization", customer.authorization);
      expect(beforeResponse.status).toBe(200);

      await api
        .post(`/users/${customer.user.id}/deactivate`)
        .set("Authorization", admin.authorization);

      const afterResponse = await api
        .get(`/users/${customer.user.id}`)
        .set("Authorization", customer.authorization);
      expect(afterResponse.status).toBe(401);
    });

    it("deactivating twice still returns 200", async () => {
      const admin = await createAdmin();
      const customer = await createCustomer();

      await api
        .post(`/users/${customer.user.id}/deactivate`)
        .set("Authorization", admin.authorization);
      const secondResponse = await api
        .post(`/users/${customer.user.id}/deactivate`)
        .set("Authorization", admin.authorization);

      expect(secondResponse.status).toBe(200);
      expect(secondResponse.body.isActive).toBe(false);
    });
  });

  describe("VALIDATION FAILURES", () => {
    it.each([
      { label: "string id", id: "abc" },
      { label: "negative number id", id: "-1" },
      { label: "zero id", id: "0" },
      { label: "decimal id", id: "1.5" },
    ])("returns 400 with $label", async ({ id }) => {
      const admin = await createAdmin();

      const response = await api
        .post(`/users/${id}/deactivate`)
        .set("Authorization", admin.authorization);

      expect(response.status).toBe(400);
      expect(response.body).toHaveProperty("error");
    });
  });

  describe("AUTH/ROLE FAILURES", () => {
    it("returns 403 for a customer and the target stays active", async () => {
      const firstCustomer = await createCustomer();
      const secondCustomer = await createCustomer();

      const response = await api
        .post(`/users/${firstCustomer.user.id}/deactivate`)
        .set("Authorization", secondCustomer.authorization);

      expect(response.status).toBe(403);
      expect(response.body).toHaveProperty("error");

      const storedUser = await findStoredUser(firstCustomer.user.id);
      expect(storedUser.isActive).toBe(true);
    });

    it("returns 403 when a customer tries to deactivate themselves", async () => {
      const customer = await createCustomer();

      const response = await api
        .post(`/users/${customer.user.id}/deactivate`)
        .set("Authorization", customer.authorization);

      expect(response.status).toBe(403);

      const storedUser = await findStoredUser(customer.user.id);
      expect(storedUser.isActive).toBe(true);
    });
  });

  describe("OTHER FAILURES", () => {
    it("returns 404 for a user that does not exist", async () => {
      const admin = await createAdmin();

      const response = await api
        .post("/users/999/deactivate")
        .set("Authorization", admin.authorization);

      expect(response.status).toBe(404);
      expect(response.body).toHaveProperty("error");
    });
  });
});
