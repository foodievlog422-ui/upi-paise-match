// From the repository root: npm install --no-save --package-lock=false express
// Then run: node examples/express.mjs
// Local demo only. The payee is fictional and the credit route simulates a bank event.
import { randomUUID } from "node:crypto";
import express from "express";
import { buildUpiUri, createAllocator } from "../src/index.js";

const app = express();
const allocator = createAllocator({ ttlMs: 15 * 60 * 1000 });
app.use(express.json());

app.post("/checkout", (_req, res) => {
  const orderId = randomUUID().replaceAll("-", "");
  const { amount, amountPaise } = allocator.allocate({ orderId, baseAmount: 499 });
  const uri = buildUpiUri({
    vpa: "shop@okaxis",
    payeeName: "Example Shop",
    amountPaise,
    reference: orderId,
  });

  res.status(201).json({ orderId, amount, amountPaise, uri });
});

app.post("/simulate-credit", (req, res) => {
  const amountPaise = req.body?.amountPaise;
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
    return res.status(400).json({ error: "Send a positive integer amountPaise" });
  }

  const match = allocator.matchAmountPaise(amountPaise);
  if (!match) {
    return res.status(404).json({ error: "No pending order matches that amount" });
  }

  // In production, verify a trusted bank event and record it before releasing a slot.
  allocator.release(match.orderId);
  res.json({ orderId: match.orderId });
});

const port = Number(process.env.PORT ?? 3000);
app.listen(port, "127.0.0.1", () => {
  console.log(`Checkout demo listening on http://127.0.0.1:${port}`);
});
