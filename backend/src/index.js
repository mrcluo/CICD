import express from "express";
import cors from "cors";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();
const app = express();
app.use(cors());
app.use(express.json());

app.get("/health", (_, res) => res.json({ ok: true }));

app.get("/users", async (_, res) => {
  const users = await prisma.user.findMany({ orderBy: { id: "asc" } });
  res.json(users);
});

app.post("/users", async (req, res) => {
  const { name } = req.body;
  if (!name) return res.status(400).json({ error: "name required" });
  const user = await prisma.user.create({ data: { name } });
  res.status(201).json(user);
});

async function seedIfEmpty() {
  const count = await prisma.user.count();
  if (count === 0) {
    await prisma.user.createMany({
      data: [{ name: "alice" }, { name: "bob" }],
    });
  }
}

const port = 3000;
app.listen(port, async () => {
  await seedIfEmpty();
  console.log(`API http://localhost:${port}`);
});
