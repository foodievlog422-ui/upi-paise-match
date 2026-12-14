/**
 * upi-paise-match
 *
 * Tiny, zero-dependency helpers for matching manual UPI collections by
 * giving every pending order a unique amount (base amount + a few paise),
 * e.g. two customers paying ₹499 become ₹499.01 and ₹499.02, so the amount
 * in the bank credit tells you which order it belongs to.
 *
 * Important: an amount match is a reconciliation hint, not proof of
 * payment. Always confirm the credit in your bank / UPI app (and the UTR)
 * before fulfilling an order.
 */

export class PaiseMatchError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "PaiseMatchError";
    this.code = code;
  }
}

function fail(code, message) {
  throw new PaiseMatchError(code, message);
}

/**
 * Convert a rupee amount to integer paise.
 * Accepts numbers (499.5) and strings ("499.50", "₹1,499.50", "Rs. 499").
 * Rejects more than 2 decimal places instead of silently rounding money.
 */
export function toPaise(amount) {
  if (typeof amount === "number") {
    if (!Number.isFinite(amount) || amount < 0) {
      fail("INVALID_AMOUNT", `Invalid amount: ${amount}`);
    }
    const paise = Math.round(amount * 100);
    if (Math.abs(amount * 100 - paise) > 1e-6) {
      fail("INVALID_AMOUNT", `Amount has more than 2 decimal places: ${amount}`);
    }
    return paise;
  }
  if (typeof amount === "string") {
    const cleaned = amount
      .trim()
      .replace(/^(?:₹|rs\.?|inr)\s*/i, "")
      .replace(/,/g, "");
    if (!/^\d+(?:\.\d{1,2})?$/.test(cleaned)) {
      fail("INVALID_AMOUNT", `Invalid amount: ${JSON.stringify(amount)}`);
    }
    const [rupees, fraction = ""] = cleaned.split(".");
    return Number(rupees) * 100 + Number(fraction.padEnd(2, "0"));
  }
  fail("INVALID_AMOUNT", `Invalid amount type: ${typeof amount}`);
}

function assertPaise(paise, label = "amountPaise") {
  if (!Number.isSafeInteger(paise) || paise < 0) {
    fail("INVALID_AMOUNT", `${label} must be a non-negative integer, got: ${paise}`);
  }
  return paise;
}

/** Integer paise -> plain decimal string for UPI links, e.g. 49901 -> "499.01". */
export function fromPaise(paise) {
  assertPaise(paise, "paise");
  const rupees = Math.floor(paise / 100);
  const rest = paise % 100;
  return `${rupees}.${String(rest).padStart(2, "0")}`;
}

/** Integer paise -> Indian-grouped display string, e.g. 10000000 -> "₹1,00,000.00". */
export function formatINR(paise, { symbol = true } = {}) {
  assertPaise(paise, "paise");
  const [rupees, fraction] = fromPaise(paise).split(".");
  let grouped;
  if (rupees.length <= 3) {
    grouped = rupees;
  } else {
    const last3 = rupees.slice(-3);
    const head = rupees.slice(0, -3).replace(/\B(?=(\d{2})+(?!\d))/g, ",");
    grouped = `${head},${last3}`;
  }
  return `${symbol ? "₹" : ""}${grouped}.${fraction}`;
}

const VPA_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{1,255}@[A-Za-z][A-Za-z0-9]{1,63}$/;

/** Basic UPI ID (VPA) format check. This does not verify the account exists. */
export function isValidVpa(vpa) {
  return typeof vpa === "string" && VPA_PATTERN.test(vpa.trim());
}

/**
 * Build an NPCI-style upi://pay URI (the payload inside UPI QR codes and
 * payment deep links). `pa` (VPA) and `pn` (payee name) are mandatory in
 * the spec; amount/note/reference are optional.
 */
export function buildUpiUri({
  vpa,
  payeeName,
  amountPaise,
  amount,
  note,
  reference,
  merchantCode,
} = {}) {
  if (!isValidVpa(vpa)) fail("INVALID_VPA", `Invalid UPI ID (VPA): ${JSON.stringify(vpa)}`);
  const name = typeof payeeName === "string" ? payeeName.trim() : "";
  if (!name) fail("INVALID_NAME", "payeeName is required");
  if (name.length > 99) fail("INVALID_NAME", "payeeName must be 99 characters or less");

  const params = new URLSearchParams();
  params.set("pa", vpa.trim());
  params.set("pn", name);

  const paise = amountPaise !== undefined ? assertPaise(amountPaise) : amount !== undefined ? toPaise(amount) : undefined;
  if (paise !== undefined) {
    if (paise === 0) fail("INVALID_AMOUNT", "Amount must be more than zero");
    params.set("am", fromPaise(paise));
  }
  params.set("cu", "INR");

  if (note !== undefined && note !== null && String(note).trim() !== "") {
    const tn = String(note).trim();
    if (tn.length > 80) fail("INVALID_NOTE", "note must be 80 characters or less");
    params.set("tn", tn);
  }
  if (reference !== undefined && reference !== null && String(reference).trim() !== "") {
    const tr = String(reference).trim();
    if (!/^[A-Za-z0-9._-]{1,35}$/.test(tr)) {
      fail("INVALID_REFERENCE", "reference must be 1-35 characters of A-Z, a-z, 0-9, dot, dash or underscore");
    }
    params.set("tr", tr);
  }
  if (merchantCode !== undefined && merchantCode !== null && String(merchantCode).trim() !== "") {
    const mc = String(merchantCode).trim();
    if (!/^\d{4}$/.test(mc)) fail("INVALID_MERCHANT_CODE", "merchantCode must be exactly 4 digits");
    params.set("mc", mc);
  }

  // URLSearchParams encodes space as "+"; UPI apps expect %20.
  return `upi://pay?${params.toString().replace(/\+/g, "%20")}`;
}

/** Parse a upi://pay URI back into fields. Unknown parameters are kept in `extra`. */
export function parseUpiUri(uri) {
  if (typeof uri !== "string") fail("INVALID_URI", "URI must be a string");
  let url;
  try {
    url = new URL(uri.trim());
  } catch {
    fail("INVALID_URI", `Not a valid URI: ${JSON.stringify(uri)}`);
  }
  if (url.protocol !== "upi:" || url.hostname !== "pay") {
    fail("INVALID_URI", "URI must start with upi://pay?");
  }
  const p = url.searchParams;
  const known = new Set(["pa", "pn", "am", "cu", "tn", "tr", "mc"]);
  const extra = {};
  for (const [key, value] of p.entries()) {
    if (!known.has(key)) extra[key] = value;
  }
  const amount = p.get("am");
  return {
    vpa: p.get("pa"),
    payeeName: p.get("pn"),
    amountPaise: amount === null ? null : toPaise(amount),
    currency: p.get("cu"),
    note: p.get("tn"),
    reference: p.get("tr"),
    merchantCode: p.get("mc"),
    extra,
  };
}

/**
 * Pull an amount and UTR out of a bank/UPI credit message you already have
 * (for example a notification text your own system received).
 * Returns { amountPaise, utr } with nulls for anything not found.
 */
export function parsePaymentText(text) {
  if (typeof text !== "string") fail("INVALID_TEXT", "text must be a string");
  const amountMatch = text.match(
    /(?:₹|rs\.?|inr)\s*([0-9][0-9,]*(?:\.\d{1,2})?)/i,
  );
  const utrMatch = text.match(
    /(?:utr|ref(?:erence)?(?:\s*(?:no|number|id))?|txn(?:\s*id)?)\D{0,12}(\d{12})\b/i,
  ) ?? text.match(/\brrn\b(?:\s+no\.?)?[\s:#-]*(\d{12})\b/i);
  return {
    amountPaise: amountMatch ? toPaise(amountMatch[1]) : null,
    utr: utrMatch ? utrMatch[1] : null,
  };
}

/**
 * Create an in-memory allocator that hands out unique amounts.
 *
 * Each pending order gets base amount + an offset of 1..99 paise (lowest
 * free offset first). Final amounts are unique across ALL pending orders,
 * not just orders with the same base amount. Allocations expire after
 * `ttlMs` (default 30 minutes) and their slot becomes reusable.
 *
 * This store is per-process memory. For multiple server instances, keep
 * allocations in your database with a unique constraint on the final
 * amount and use the same offset rules there.
 */
export function createAllocator({
  ttlMs = 30 * 60 * 1000,
  minOffsetPaise = 1,
  maxOffsetPaise = 99,
  now = () => Date.now(),
} = {}) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) fail("INVALID_OPTION", "ttlMs must be a positive integer");
  if (
    !Number.isSafeInteger(minOffsetPaise) ||
    !Number.isSafeInteger(maxOffsetPaise) ||
    minOffsetPaise < 0 ||
    maxOffsetPaise > 99 ||
    minOffsetPaise > maxOffsetPaise
  ) {
    fail("INVALID_OPTION", "Offsets must satisfy 0 <= minOffsetPaise <= maxOffsetPaise <= 99");
  }

  const byOrder = new Map(); // orderId -> allocation
  const byAmount = new Map(); // amountPaise -> orderId

  function sweep() {
    const t = now();
    const expired = [];
    for (const alloc of byOrder.values()) {
      if (alloc.expiresAt <= t) expired.push(alloc);
    }
    for (const alloc of expired) {
      byOrder.delete(alloc.orderId);
      byAmount.delete(alloc.amountPaise);
    }
    return expired;
  }

  function allocate({ orderId, baseAmountPaise, baseAmount, ttlMs: orderTtlMs } = {}) {
    sweep();
    const id = typeof orderId === "string" ? orderId.trim() : "";
    if (!id) fail("INVALID_ORDER", "orderId is required");
    if (byOrder.has(id)) fail("DUPLICATE_ORDER", `Order already has a pending allocation: ${id}`);

    const base =
      baseAmountPaise !== undefined ? assertPaise(baseAmountPaise, "baseAmountPaise") : toPaise(baseAmount);
    if (base === 0) fail("INVALID_AMOUNT", "Base amount must be more than zero");

    const ttl = orderTtlMs !== undefined ? orderTtlMs : ttlMs;
    if (!Number.isSafeInteger(ttl) || ttl <= 0) fail("INVALID_OPTION", "ttlMs must be a positive integer");

    for (let offset = minOffsetPaise; offset <= maxOffsetPaise; offset += 1) {
      const amountPaise = base + offset;
      if (!byAmount.has(amountPaise)) {
        const alloc = {
          orderId: id,
          baseAmountPaise: base,
          offsetPaise: offset,
          amountPaise,
          amount: fromPaise(amountPaise),
          createdAt: now(),
          expiresAt: now() + ttl,
        };
        byOrder.set(id, alloc);
        byAmount.set(amountPaise, id);
        return { ...alloc };
      }
    }

    const earliest = Math.min(...[...byOrder.values()].map((a) => a.expiresAt));
    const err = new PaiseMatchError(
      "NO_SLOTS",
      `No unique amount slot free for base ${fromPaise(base)} right now; try again after a pending order expires or completes.`,
    );
    err.earliestExpiryAt = Number.isFinite(earliest) ? earliest : null;
    throw err;
  }

  function matchAmountPaise(amountPaise) {
    sweep();
    assertPaise(amountPaise);
    const orderId = byAmount.get(amountPaise);
    return orderId ? { ...byOrder.get(orderId) } : null;
  }

  function matchPaymentText(text) {
    const parsed = parsePaymentText(text);
    if (parsed.amountPaise === null) return { ...parsed, allocation: null };
    return { ...parsed, allocation: matchAmountPaise(parsed.amountPaise) };
  }

  function release(orderId) {
    sweep();
    const alloc = byOrder.get(orderId);
    if (!alloc) return false;
    byOrder.delete(orderId);
    byAmount.delete(alloc.amountPaise);
    return true;
  }

  function get(orderId) {
    sweep();
    const alloc = byOrder.get(orderId);
    return alloc ? { ...alloc } : null;
  }

  function list() {
    sweep();
    return [...byOrder.values()].map((a) => ({ ...a }));
  }

  return {
    allocate,
    matchAmountPaise,
    matchPaymentText,
    release,
    get,
    list,
    sweep,
    get size() {
      sweep();
      return byOrder.size;
    },
  };
}
