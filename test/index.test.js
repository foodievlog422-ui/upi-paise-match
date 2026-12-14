import { test } from "node:test";
import assert from "node:assert/strict";
import {
  PaiseMatchError,
  toPaise,
  fromPaise,
  formatINR,
  isValidVpa,
  buildUpiUri,
  parseUpiUri,
  parsePaymentText,
  createAllocator,
} from "../src/index.js";

test("toPaise converts numbers and strings", () => {
  assert.equal(toPaise(499), 49900);
  assert.equal(toPaise(499.5), 49950);
  assert.equal(toPaise("499.01"), 49901);
  assert.equal(toPaise("₹1,499.50"), 149950);
  assert.equal(toPaise("Rs. 20"), 2000);
  assert.equal(toPaise("INR 0.01"), 1);
});

test("toPaise rejects bad money instead of rounding it", () => {
  assert.throws(() => toPaise(10.999), PaiseMatchError);
  assert.throws(() => toPaise(-5), PaiseMatchError);
  assert.throws(() => toPaise("abc"), PaiseMatchError);
  assert.throws(() => toPaise("10.999"), PaiseMatchError);
  assert.throws(() => toPaise(null), PaiseMatchError);
});

test("fromPaise and formatINR use Indian grouping", () => {
  assert.equal(fromPaise(49901), "499.01");
  assert.equal(fromPaise(5), "0.05");
  assert.equal(formatINR(49901), "₹499.01");
  assert.equal(formatINR(10000000), "₹1,00,000.00");
  assert.equal(formatINR(123456789), "₹12,34,567.89");
  assert.equal(formatINR(100, { symbol: false }), "1.00");
});

test("isValidVpa checks format only", () => {
  assert.equal(isValidVpa("chai.point@okicici"), true);
  assert.equal(isValidVpa("9876543210@paytm"), true);
  assert.equal(isValidVpa("not-an-upi-id"), false);
  assert.equal(isValidVpa("@okaxis"), false);
  assert.equal(isValidVpa("name@"), false);
  assert.equal(isValidVpa(123), false);
});

test("buildUpiUri builds an NPCI-style link with %20 encoding", () => {
  const uri = buildUpiUri({
    vpa: "chai.point@okicici",
    payeeName: "Chai Point",
    amountPaise: 49901,
    note: "Order 42 & more",
    reference: "ORD-42",
  });
  assert.equal(
    uri,
    "upi://pay?pa=chai.point%40okicici&pn=Chai%20Point&am=499.01&cu=INR&tn=Order%2042%20%26%20more&tr=ORD-42",
  );
});

test("buildUpiUri validates its inputs", () => {
  assert.throws(() => buildUpiUri({ vpa: "bad", payeeName: "X" }), /Invalid UPI ID/);
  assert.throws(() => buildUpiUri({ vpa: "a.b@okaxis", payeeName: "" }), /payeeName/);
  assert.throws(
    () => buildUpiUri({ vpa: "a.b@okaxis", payeeName: "X", amountPaise: 0 }),
    /more than zero/,
  );
  assert.throws(
    () => buildUpiUri({ vpa: "a.b@okaxis", payeeName: "X", reference: "bad ref!" }),
    /reference/,
  );
  assert.throws(
    () => buildUpiUri({ vpa: "a.b@okaxis", payeeName: "X", merchantCode: "12" }),
    /merchantCode/,
  );
});

test("parseUpiUri round-trips buildUpiUri", () => {
  const uri = buildUpiUri({
    vpa: "shop@okhdfcbank",
    payeeName: "My Shop",
    amount: "149.50",
    note: "Table 7",
    reference: "T7",
    merchantCode: "5812",
  });
  assert.deepEqual(parseUpiUri(uri), {
    vpa: "shop@okhdfcbank",
    payeeName: "My Shop",
    amountPaise: 14950,
    currency: "INR",
    note: "Table 7",
    reference: "T7",
    merchantCode: "5812",
    extra: {},
  });
  assert.throws(() => parseUpiUri("https://example.com"), PaiseMatchError);
});

test("parsePaymentText extracts amount and UTR", () => {
  const parsed = parsePaymentText(
    "Your account is credited with Rs. 499.01 on 13-12-2026. UPI Ref No: 434512345678",
  );
  assert.deepEqual(parsed, { amountPaise: 49901, utr: "434512345678" });
  assert.deepEqual(parsePaymentText("hello"), { amountPaise: null, utr: null });
});

test("parsePaymentText extracts UPI RRN", () => {
  const parsed = parsePaymentText("Credited Rs. 499.01. UPI RRN: 434512345678");
  assert.deepEqual(parsed, { amountPaise: 49901, utr: "434512345678" });
})

test("parsePaymentText ignores account numbers when RRN is missing", () => {
  const parsed = parsePaymentText(
    "Credited Rs. 499.01. UPI RRN: N/A. A/c 000000000000"
  );
  assert.equal(parsed.utr, null);
});

test("allocator gives unique amounts for the same base price", () => {
  const alloc = createAllocator();
  const a = alloc.allocate({ orderId: "A", baseAmount: 499 });
  const b = alloc.allocate({ orderId: "B", baseAmount: 499 });
  assert.equal(a.amount, "499.01");
  assert.equal(b.amount, "499.02");
  assert.equal(alloc.matchAmountPaise(49902).orderId, "B");
  assert.equal(alloc.matchAmountPaise(49999), null);
});

test("allocator keeps final amounts unique across different base prices", () => {
  const alloc = createAllocator();
  // 498.00 + 99 paise would be 498.99; 498.98 + 1 paise is also 498.99.
  const a = alloc.allocate({ orderId: "A", baseAmountPaise: 49898 });
  assert.equal(a.amountPaise, 49899);
  const b = alloc.allocate({ orderId: "B", baseAmountPaise: 49800 });
  assert.notEqual(b.amountPaise, a.amountPaise);
});

test("allocator reuses slots after release and expiry", () => {
  let t = 1_000_000;
  const alloc = createAllocator({ ttlMs: 60_000, now: () => t });
  alloc.allocate({ orderId: "A", baseAmount: 100 });
  assert.equal(alloc.release("A"), true);
  assert.equal(alloc.allocate({ orderId: "B", baseAmount: 100 }).amount, "100.01");
  t += 61_000;
  assert.equal(alloc.get("B"), null);
  assert.equal(alloc.allocate({ orderId: "C", baseAmount: 100 }).amount, "100.01");
});

test("allocator rejects duplicate orders and reports NO_SLOTS", () => {
  const alloc = createAllocator({ minOffsetPaise: 1, maxOffsetPaise: 2 });
  alloc.allocate({ orderId: "A", baseAmount: 10 });
  assert.throws(() => alloc.allocate({ orderId: "A", baseAmount: 10 }), /already/);
  alloc.allocate({ orderId: "B", baseAmount: 10 });
  assert.throws(
    () => alloc.allocate({ orderId: "C", baseAmount: 10 }),
    (err) => err.code === "NO_SLOTS" && typeof err.earliestExpiryAt === "number",
  );
});

test("matchPaymentText matches a credit message to its order", () => {
  const alloc = createAllocator();
  alloc.allocate({ orderId: "ORD-1", baseAmount: 249 });
  const result = alloc.matchPaymentText("Credited INR 249.01 via UPI. UTR: 400011112222");
  assert.equal(result.utr, "400011112222");
  assert.equal(result.allocation.orderId, "ORD-1");
});
