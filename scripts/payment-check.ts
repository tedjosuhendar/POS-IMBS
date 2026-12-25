/*
 * Uji jalur payment gateway (Midtrans Core API: QRIS + Virtual Account) memakai server Midtrans tiruan lokal.
 * Server Next kedua dijalankan di port 3100 dengan env PAYMENT_GATEWAY=midtrans dan MIDTRANS_API_BASE ke mock.
 * Tidak memanggil Midtrans sungguhan; signature, charge, webhook, polling, dan idempotensi diuji lokal.
 * Jalankan: npm run check:payments (butuh build terbaru dan database seed).
 */
import { spawn, type ChildProcess } from "node:child_process";
import http from "node:http";
import { createHash } from "node:crypto";
import { PrismaClient } from "@prisma/client";
import { toNum } from "../src/lib/money";
import { getGatewayConfig } from "../src/lib/midtrans";

const prisma = new PrismaClient();
const APP = "http://127.0.0.1:3100";
const MOCK_PORT = 4010;
const MOCK_BASE = `http://127.0.0.1:${MOCK_PORT}`;
const SERVER_KEY = "SB-Mid-server-LOCALTEST";
const SIG_KEY = "SB-signature-secret-LOCALTEST";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, extra = "") {
  if (cond) {
    passed++;
    console.log(`  ✓ ${name}`);
  } else {
    failed++;
    console.log(`  ✗ ${name} ${extra}`);
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type Json = Record<string, unknown>;
const mockState = new Map<string, Json>();
const mockCharges = new Map<string, Json>();

function startMock(): Promise<http.Server> {
  const srv = http.createServer((req, res) => {
    const url = req.url || "";
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const send = (code: number, obj: unknown) => {
        res.writeHead(code, { "Content-Type": "application/json" });
        res.end(JSON.stringify(obj));
      };
      const expectedAuth = "Basic " + Buffer.from(`${SERVER_KEY}:`).toString("base64");
      if (req.headers.authorization !== expectedAuth) {
        send(401, { status_code: "401", status_message: "Unauthorized" });
        return;
      }
      if (req.method === "POST" && url === "/v2/charge") {
        const p = JSON.parse(body || "{}") as Json;
        const td = (p.transaction_details || {}) as { order_id?: string; gross_amount?: number };
        const orderId = td.order_id || "";
        const gross = `${td.gross_amount}.00`;
        mockCharges.set(orderId, p);
        if (p.payment_type === "qris") {
          const txId = `tx-qris-${orderId}`;
          const payload: Json = {
            status_code: "201",
            status_message: "QRIS transaction is created",
            transaction_id: txId,
            order_id: orderId,
            gross_amount: gross,
            payment_type: "qris",
            transaction_status: "pending",
            fraud_status: "accept",
            acquirer: "gopay",
            expire_time: "2030-01-01 00:00:00",
          };
          mockState.set(orderId, payload);
          send(200, {
            ...payload,
            actions: [
              { name: "generate-qr-code", method: "GET", url: `${MOCK_BASE}/qr/${orderId}.png` },
              { name: "generate-qr-code-v2", method: "GET", url: `${MOCK_BASE}/qr-v2/${orderId}.png` },
            ],
          });
          return;
        }
        if (p.payment_type === "gopay" || p.payment_type === "shopeepay") {
          // Aturan dokumentasi Midtrans: gopay & shopeepay wajib berupa objek, shopeepay.callback_url wajib.
          const ew = p[p.payment_type] as { callback_url?: string; enable_callback?: boolean } | undefined;
          if (!ew || typeof ew.callback_url !== "string" || !ew.callback_url) {
            send(400, { status_code: "400", status_message: `${p.payment_type}.callback_url is required`, id: orderId });
            return;
          }
          if (p.payment_type === "gopay" && ew.enable_callback !== true) {
            send(400, { status_code: "400", status_message: "gopay.enable_callback is required", id: orderId });
            return;
          }
          const txId = `tx-${p.payment_type}-${orderId}`;
          const payload: Json = {
            status_code: "201",
            status_message: "Transaction is created",
            transaction_id: txId,
            order_id: orderId,
            gross_amount: gross,
            payment_type: p.payment_type,
            transaction_status: "pending",
            fraud_status: "accept",
          };
          mockState.set(orderId, payload);
          send(200, {
            ...payload,
            actions: [
              { name: "deeplink-redirect", method: "GET", url: `https://simulator.sandbox.midtrans.com/${p.payment_type}/deeplink/${orderId}` },
              { name: "generate-qr-code", method: "GET", url: `${MOCK_BASE}/qr/${orderId}.png` },
            ],
          });
          return;
        }
        if (p.payment_type === "bank_transfer") {
          const bt = (p.bank_transfer || {}) as { bank?: string };
          const bank = bt.bank || "";
          const txId = `tx-va-${orderId}`;
          const permata = bank === "permata";
          const payload: Json = {
            status_code: "201",
            status_message: "Success, Bank Transfer transaction is created",
            transaction_id: txId,
            order_id: orderId,
            gross_amount: gross,
            payment_type: "bank_transfer",
            transaction_status: "pending",
            fraud_status: "accept",
            ...(permata ? { permata_va_number: "8562000087926752" } : { va_numbers: [{ bank, va_number: "8800123456789" }] }),
          };
          mockState.set(orderId, payload);
          send(200, payload);
          return;
        }
        send(200, { status_code: "400", status_message: "Unsupported payment type" });
        return;
      }
      const statusMatch = url.match(/^\/v2\/([^/]+)\/status$/);
      if (req.method === "GET" && statusMatch) {
        const orderId = decodeURIComponent(statusMatch[1]);
        const st = mockState.get(orderId);
        send(200, st || { status_code: "404", status_message: "Transaction doesn't exist." });
        return;
      }
      const refundMatch = url.match(/^\/v2\/([^/]+)\/refund$/);
      if (req.method === "POST" && refundMatch) {
        const orderId = decodeURIComponent(refundMatch[1]);
        const rp = JSON.parse(body || "{}") as Json;
        const st = mockState.get(orderId);
        const stStatus = String(st?.transaction_status || "");
        if (!st || (stStatus !== "settlement" && stStatus !== "partial_refund")) {
          send(200, { status_code: "412", status_message: "Transaction cannot be refunded" });
          return;
        }
        const gross = Number(String(st.gross_amount || "0").replace(/\.00$/, "")) || 0;
        const prevRefunded = Number(st.refunded_amount || 0);
        const remaining = gross - prevRefunded;
        const requested = rp.amount !== undefined ? Number(rp.amount) : remaining;
        if (!Number.isFinite(requested) || requested <= 0 || requested > remaining) {
          send(200, { status_code: "412", status_message: "Refund amount exceeds remaining" });
          return;
        }
        const newRefunded = prevRefunded + requested;
        const partial = newRefunded < gross;
        mockCharges.set(`refund:${orderId}`, rp);
        mockState.set(orderId, { ...st, transaction_status: partial ? "partial_refund" : "refund", refunded_amount: newRefunded });
        send(200, {
          status_code: "200",
          status_message: "Success, refund transaction is processed",
          transaction_id: st.transaction_id,
          order_id: orderId,
          gross_amount: st.gross_amount,
          refund_amount: requested,
          transaction_status: partial ? "partial_refund" : "refund",
        });
        return;
      }
      const cancelMatch = url.match(/^\/v2\/([^/]+)\/cancel$/);
      if (req.method === "POST" && cancelMatch) {
        const orderId = decodeURIComponent(cancelMatch[1]);
        const st = mockState.get(orderId);
        if (st && st.transaction_status === "pending") {
          mockState.set(orderId, { ...st, transaction_status: "cancel", status_code: "200" });
          send(200, { status_code: "200", status_message: "Success, transaction is canceled", order_id: orderId });
        } else {
          send(200, { status_code: "412", status_message: "Transaction cannot be canceled" });
        }
        return;
      }
      if (req.method === "GET" && url.startsWith("/qr")) {
        res.writeHead(200, { "Content-Type": "image/png" });
        res.end(Buffer.from("89504e470d0a1a0a", "hex"));
        return;
      }
      send(404, { status_code: "404", status_message: "not found" });
    });
  });
  return new Promise((resolve) => srv.listen(MOCK_PORT, "127.0.0.1", () => resolve(srv)));
}

async function startApp(): Promise<ChildProcess> {
  const proc = spawn(process.execPath, ["node_modules/next/dist/bin/next", "start", "-p", "3100"], {
    cwd: process.cwd(),
    env: {
      ...process.env,
      PAYMENT_GATEWAY: "midtrans",
      MIDTRANS_SERVER_KEY: SERVER_KEY,
      MIDTRANS_CLIENT_KEY: "SB-Mid-client-LOCALTEST",
      MIDTRANS_SIGNATURE_SECRET_KEY: SIG_KEY,
      MIDTRANS_IS_PRODUCTION: "false",
      MIDTRANS_API_BASE: MOCK_BASE,
      // Kosongkan agar callback_url memakai origin request aplikasi.
      MIDTRANS_CALLBACK_URL: "",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let log = "";
  proc.stderr?.on("data", (d) => (log += String(d)));
  for (let i = 0; i < 60; i++) {
    await sleep(500);
    try {
      const r = await fetch(`${APP}/login`);
      if (r.ok) return proc;
    } catch {
      /* belum siap */
    }
  }
  throw new Error(`Server gateway (port 3100) tidak siap: ${log.slice(-400)}`);
}

async function login(email: string) {
  const res = await fetch(`${APP}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, password: "demo1234" }),
  });
  if (!res.ok) throw new Error(`login gagal ${email}: ${res.status}`);
  return res.headers.getSetCookie().map((c) => c.split(";")[0]).join("; ");
}

async function api(path: string, cookie: string, method = "POST", body?: unknown) {
  const res = await fetch(`${APP}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await res.json().catch(() => ({}))) as Json;
  return { status: res.status, data };
}

function signature(orderId: string, statusCode: string, grossAmount: string, key: string) {
  return createHash("sha512").update(`${orderId}${statusCode}${grossAmount}${key}`).digest("hex");
}

function webhookPayload(orderId: string, statusCode: string, grossAmount: string, transactionStatus: string, extra: Json = {}, key = SIG_KEY) {
  return {
    order_id: orderId,
    status_code: statusCode,
    gross_amount: grossAmount,
    transaction_status: transactionStatus,
    fraud_status: "accept",
    transaction_id: `tx-${orderId}`,
    payment_type: "qris",
    signature_key: signature(orderId, statusCode, grossAmount, key),
    ...extra,
  };
}

async function main() {
  const mock = await startMock();
  const app = await startApp();
  try {
    const kemang = await prisma.branch.findUniqueOrThrow({ where: { code: "KMG" } });
    const senopati = await prisma.branch.findUniqueOrThrow({ where: { code: "SNP" } });
    const menuKopi = await prisma.menuItem.findUniqueOrThrow({ where: { sku: "KP-01" } });
    const kasir = await login("kasir.kemang@imbs.id");
    const admin = await login("admin@imbs.id");

    const prevCallback = process.env.MIDTRANS_CALLBACK_URL;
    delete process.env.MIDTRANS_CALLBACK_URL;
    const originDefault = getGatewayConfig("https://app.contoh.id").callbackUrl;
    process.env.MIDTRANS_CALLBACK_URL = "https://imbs.test/pos";
    const envOverride = getGatewayConfig("https://app.contoh.id").callbackUrl;
    if (prevCallback === undefined) delete process.env.MIDTRANS_CALLBACK_URL;
    else process.env.MIDTRANS_CALLBACK_URL = prevCallback;
    check("callback_url default memakai origin request", originDefault === "https://app.contoh.id/pos", originDefault);
    check("MIDTRANS_CALLBACK_URL menimpa origin request", envOverride === "https://imbs.test/pos", envOverride);

    async function createUnpaid(branchId: string, cookie: string) {
      const res = await api("/api/pos/orders", cookie, "POST", {
        branchId,
        channel: "TAKEAWAY",
        items: [{ menuItemId: menuKopi.id, qty: 1 }],
        idempotencyKey: `gw-${Date.now()}-${Math.random().toString(36).slice(2)}`,
      });
      if (res.status !== 200) throw new Error(`gagal buat pesanan: ${JSON.stringify(res.data)}`);
      return res.data.order as { id: string; orderNo: string; total: number };
    }

    console.log("1. Konfigurasi gateway & QRIS charge");
    const p0 = await (await fetch(`${APP}/pos`, { headers: { cookie: kasir } })).text();
    check("halaman POS menerima konfigurasi gateway sandbox", p0.includes("sandbox") && p0.includes("enabled"), `len=${p0.length}`);
    const orderA = await createUnpaid(kemang.id, kasir);
    const chargeA = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: orderA.id, method: "QRIS" });
    check("charge QRIS 200", chargeA.status === 200, JSON.stringify(chargeA.data).slice(0, 200));
    const payA = chargeA.data.payment as { id: string; status: string; qrUrl: string; amount: number; merchantOrderId?: string };
    check("payment PENDING + qrUrl tersimpan", payA?.status === "PENDING" && String(payA?.qrUrl).includes("/qr-v2/"), JSON.stringify(payA));
    const rowA = await prisma.payment.findUniqueOrThrow({ where: { id: payA.id } });
    check("merchantOrderId = orderNo", rowA.merchantOrderId === orderA.orderNo && toNum(rowA.amount) === toNum(orderA.total));
    check(
      "expire_time QRIS dari Midtrans tersimpan (WIB → UTC)",
      rowA.expiryTime?.toISOString() === "2029-12-31T17:00:00.000Z",
      `expiryTime=${rowA.expiryTime?.toISOString()}`
    );
    const orderAAfterCharge = await prisma.order.findUniqueOrThrow({ where: { id: orderA.id } });
    check("pesanan tetap UNPAID sebelum lunas", orderAAfterCharge.paymentStatus === "UNPAID");
    check("belum ada jurnal sebelum lunas", (await prisma.journalEntry.count({ where: { refType: "ORDER", refId: orderA.id } })) === 0);
    const reuse = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: orderA.id, method: "QRIS" });
    check("charge ulang memakai QR yang sama", reuse.data.reused === true && (reuse.data.payment as { id: string }).id === payA.id);
    const badBank = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: orderA.id, method: "VA", bank: "danamon" });
    check("bank VA tidak didukung ditolak", badBank.status === 400);
    const qrisDirect = await api("/api/pos/orders", kasir, "POST", {
      branchId: kemang.id,
      channel: "TAKEAWAY",
      items: [{ menuItemId: menuKopi.id, qty: 1 }],
      payments: [{ method: "QRIS", amount: 62160 }],
    });
    check("QRIS langsung di POS ditolak saat gateway aktif", qrisDirect.status === 400);
    const crossCharge = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: (await createUnpaid(senopati.id, admin)).id, method: "QRIS" });
    check("kasir tidak bisa charge pesanan cabang lain", crossCharge.status === 400, JSON.stringify(crossCharge.data));

    console.log("1b. Dompet digital GoPay / ShopeePay lewat Midtrans");
    const orderGw = await createUnpaid(kemang.id, kasir);
    const chargeGw = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: orderGw.id, method: "GOPAY" });
    const payGw = chargeGw.data.payment as { id: string; status: string; deeplinkUrl: string | null; qrUrl: string | null };
    check("charge GoPay 200 + deeplink tersimpan", chargeGw.status === 200 && payGw?.status === "PENDING" && String(payGw?.deeplinkUrl).includes("/gopay/deeplink/"), JSON.stringify(chargeGw.data).slice(0, 240));
    const sentGw = mockCharges.get((await prisma.payment.findUniqueOrThrow({ where: { id: payGw.id } })).merchantOrderId!) || {};
    const gopayObj = sentGw.gopay as { enable_callback?: boolean; callback_url?: string } | undefined;
    check(
      "charge GoPay mengirim objek gopay + callback_url",
      gopayObj?.enable_callback === true && gopayObj?.callback_url === `${APP}/pos`,
      JSON.stringify(gopayObj)
    );
    const reuseGw = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: orderGw.id, method: "GOPAY" });
    check("charge GoPay ulang memakai pembayaran yang sama", reuseGw.status === 200 && reuseGw.data.reused === true && (reuseGw.data.payment as { id: string }).id === payGw.id);
    const orderSp = await createUnpaid(kemang.id, kasir);
    const chargeSp = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: orderSp.id, method: "SHOPEEPAY" });
    const paySp = chargeSp.data.payment as { id: string; status: string; deeplinkUrl: string | null };
    check("charge ShopeePay 200 + deeplink tersimpan", chargeSp.status === 200 && paySp?.status === "PENDING" && String(paySp?.deeplinkUrl).includes("/shopeepay/deeplink/"), JSON.stringify(chargeSp.data).slice(0, 240));
    const sentSp = mockCharges.get((await prisma.payment.findUniqueOrThrow({ where: { id: paySp.id } })).merchantOrderId!) || {};
    const spObj = sentSp.shopeepay as { callback_url?: string } | undefined;
    check(
      "charge ShopeePay mengirim objek shopeepay.callback_url",
      spObj?.callback_url === `${APP}/pos`,
      JSON.stringify(spObj)
    );
    const orderHost = await createUnpaid(kemang.id, kasir);
    const hostRes = await fetch(`${APP}/api/payments/gateway/charge`, {
      method: "POST",
      headers: { "Content-Type": "application/json", cookie: kasir, "x-forwarded-host": "pos.contoh.id", "x-forwarded-proto": "https" },
      body: JSON.stringify({ orderId: orderHost.id, method: "GOPAY" }),
    });
    const hostData = (await hostRes.json().catch(() => ({}))) as { payment?: { id: string } };
    const hostRow = hostData.payment?.id ? await prisma.payment.findUniqueOrThrow({ where: { id: hostData.payment.id } }) : null;
    const sentHost = hostRow?.merchantOrderId ? mockCharges.get(hostRow.merchantOrderId) || {} : {};
    const hostObj = sentHost.gopay as { callback_url?: string } | undefined;
    check("callback_url mengikuti origin request di belakang proxy", hostRes.status === 200 && hostObj?.callback_url === "https://pos.contoh.id/pos", JSON.stringify(hostObj));
    const invalidGw = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: orderSp.id, method: "OVO" });
    check("metode gateway tidak didukung ditolak", invalidGw.status === 400, `status ${invalidGw.status}`);

    console.log("2. Keamanan webhook & sinkronisasi status");
    const grossA = `${orderA.total}.00`;
    const badSig = await api("/api/webhooks/midtrans", "", "POST", webhookPayload(orderA.orderNo, "200", grossA, "settlement", {}, "kunci-salah"));
    check("signature salah ditolak 401", badSig.status === 401, `status ${badSig.status}`);
    check("pesanan tetap UNPAID setelah signature salah", (await prisma.order.findUniqueOrThrow({ where: { id: orderA.id } })).paymentStatus === "UNPAID");
    const wrongAmount = await api("/api/webhooks/midtrans", "", "POST", webhookPayload(orderA.orderNo, "200", `${orderA.total + 5000}.00`, "settlement"));
    check("nominal tidak cocok diabaikan", wrongAmount.status === 200 && wrongAmount.data.state === "IGNORED", JSON.stringify(wrongAmount.data));
    const pendingHook = await api("/api/webhooks/midtrans", "", "POST", webhookPayload(orderA.orderNo, "201", grossA, "pending"));
    check("webhook pending diterima", pendingHook.status === 200 && pendingHook.data.state === "PENDING");
    const statusPending = await api(`/api/payments/gateway/status?id=${payA.id}`, kasir, "GET");
    check("cek status mengembalikan pending", statusPending.status === 200 && statusPending.data.paid === false);

    mockState.set(orderA.orderNo, { ...(mockState.get(orderA.orderNo) || {}), transaction_status: "settlement", status_code: "200" });
    const settleHook = await api("/api/webhooks/midtrans", "", "POST", webhookPayload(orderA.orderNo, "200", grossA, "settlement"));
    check("webhook settlement diterima", settleHook.status === 200 && settleHook.data.state === "PAID", JSON.stringify(settleHook.data));
    const orderAPaid = await prisma.order.findUniqueOrThrow({ where: { id: orderA.id } });
    const payAPaid = await prisma.payment.findUniqueOrThrow({ where: { id: payA.id } });
    check("pesanan jadi PAID + payment SETTLED", orderAPaid.paymentStatus === "PAID" && payAPaid.status === "SETTLED" && !!orderAPaid.paidAt);
    const journalA = await prisma.journalEntry.findMany({ where: { refType: "ORDER", refId: orderA.id }, include: { lines: true } });
    const linesA = journalA[0]?.lines || [];
    const drA = linesA.reduce((s, l) => s + toNum(l.debit), 0);
    const crA = linesA.reduce((s, l) => s + toNum(l.credit), 0);
    check("jurnal penjualan gateway terbentuk & seimbang", journalA.length === 1 && Math.abs(drA - crA) < 0.01 && drA > 0, `entries=${journalA.length} Dr ${drA} Cr ${crA}`);
    check("jurnal memuat HPP", toNum(orderAPaid.cogs) > 0 && linesA.some((l) => toNum(l.debit) === toNum(orderAPaid.cogs)));
    const replay = await api("/api/webhooks/midtrans", "", "POST", webhookPayload(orderA.orderNo, "200", grossA, "settlement"));
    check("replay webhook idempoten (tanpa jurnal ganda)", replay.status === 200 && replay.data.state === "PAID" && (await prisma.journalEntry.count({ where: { refType: "ORDER", refId: orderA.id } })) === 1);
    const staleExpire = await api("/api/webhooks/midtrans", "", "POST", webhookPayload(orderA.orderNo, "202", grossA, "expire"));
    check("notifikasi expire terlambat tidak menurunkan status", staleExpire.status === 200 && (await prisma.order.findUniqueOrThrow({ where: { id: orderA.id } })).paymentStatus === "PAID" && (await prisma.payment.findUniqueOrThrow({ where: { id: payA.id } })).status === "SETTLED");

    console.log("3. Virtual Account (Bank Transfer) + polling status");
    const orderB = await createUnpaid(kemang.id, kasir);
    const chargeB = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: orderB.id, method: "VA", bank: "bca" });
    const payB = chargeB.data.payment as { id: string; vaNumber: string; bank: string; status: string };
    check("charge VA BCA 200 + nomor VA tersimpan", chargeB.status === 200 && payB?.vaNumber === "8800123456789" && payB?.bank === "bca" && payB?.status === "PENDING", JSON.stringify(chargeB.data).slice(0, 200));
    const rowB = await prisma.payment.findUniqueOrThrow({ where: { id: payB.id } });
    mockState.set(rowB.merchantOrderId!, { ...(mockState.get(rowB.merchantOrderId!) || {}), transaction_status: "settlement", status_code: "200" });
    const statusB = await api(`/api/payments/gateway/status?id=${payB.id}`, kasir, "GET");
    const orderBData = statusB.data.order as { paymentStatus: string; payments: { status: string }[]; items: unknown[] } | null;
    check("polling status melunasi pesanan", statusB.status === 200 && statusB.data.paid === true && orderBData?.paymentStatus === "PAID" && orderBData.payments.length === 1, JSON.stringify(statusB.data).slice(0, 200));
    check("pesanan VA PAID di database", (await prisma.order.findUniqueOrThrow({ where: { id: orderB.id } })).paymentStatus === "PAID");

    const orderC = await createUnpaid(kemang.id, kasir);
    const chargeC = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: orderC.id, method: "VA", bank: "permata" });
    check("VA Permata memakai permata_va_number", (chargeC.data.payment as { vaNumber: string })?.vaNumber === "8562000087926752", JSON.stringify(chargeC.data).slice(0, 200));

    console.log("4. Kedaluwarsa & percobaan ulang");
    const expireC = await api(`/api/payments/gateway/status?id=${(chargeC.data.payment as { id: string }).id}`, kasir, "GET");
    check("status pending dianggap pending", expireC.status === 200 && expireC.data.paid === false);
    const rowC = await prisma.payment.findFirstOrThrow({ where: { orderId: orderC.id, status: "PENDING" } });
    mockState.set(rowC.merchantOrderId!, { ...(mockState.get(rowC.merchantOrderId!) || {}), transaction_status: "expire", status_code: "202" });
    const expiredC = await api(`/api/payments/gateway/status?id=${rowC.id}`, kasir, "GET");
    check("VA kedaluwarsa ditandai EXPIRED", expiredC.data.paid === false && (expiredC.data.payment as { status: string }).status === "EXPIRED");
    check("pesanan tetap UNPAID setelah kedaluwarsa", (await prisma.order.findUniqueOrThrow({ where: { id: orderC.id } })).paymentStatus === "UNPAID");
    const retryC = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: orderC.id, method: "VA", bank: "bni" });
    const newRowC = await prisma.payment.findUniqueOrThrow({ where: { id: (retryC.data.payment as { id: string }).id } });
    check("charge ulang membuat merchantOrderId baru", retryC.status === 200 && newRowC.merchantOrderId === `${orderC.orderNo}-2`, `merchantOrderId=${newRowC.merchantOrderId}`);

    console.log("5. Pelunasan manual membatalkan QR/VA pending & mencegah pembayaran ganda");
    const orderD = await createUnpaid(kemang.id, kasir);
    const chargeD = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: orderD.id, method: "QRIS" });
    const payD = chargeD.data.payment as { id: string };
    const manualD = await api(`/api/orders/${orderD.id}/pay`, kasir, "POST", { payments: [{ method: "CASH", amount: orderD.total }] });
    check("pelunasan tunai 200", manualD.status === 200, JSON.stringify(manualD.data).slice(0, 200));
    const rowDAfter = await prisma.payment.findUniqueOrThrow({ where: { id: payD.id } });
    check("pembayaran gateway pending ditandai CANCELLED", rowDAfter.status === "CANCELLED");
    await sleep(400);
    check("transaksi pending dibatalkan di provider", mockState.get(rowDAfter.merchantOrderId!)?.transaction_status === "cancel", String(mockState.get(rowDAfter.merchantOrderId!)?.transaction_status));
    const manualGatewayMethod = await api(`/api/orders/${orderD.id}/pay`, kasir, "POST", { payments: [{ method: "QRIS", amount: orderD.total }] });
    check("pelunasan manual ditolak untuk pesanan yang sudah lunas", manualGatewayMethod.status === 400);

    const orderE = await createUnpaid(kemang.id, kasir);
    const grossE = `${orderE.total}.00`;
    const chargeE = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: orderE.id, method: "QRIS" });
    const payE = chargeE.data.payment as { id: string };
    const rowE = await prisma.payment.findUniqueOrThrow({ where: { id: payE.id } });
    mockState.set(rowE.merchantOrderId!, { ...(mockState.get(rowE.merchantOrderId!) || {}), transaction_status: "settlement", status_code: "200" });
    // Kasir melunasi tunai dulu (membatalkan QR), tetapi pelanggan tetap membayar QR → harus tercatat OVERPAID tanpa jurnal kedua.
    const manualE = await api(`/api/orders/${orderE.id}/pay`, kasir, "POST", { payments: [{ method: "CASH", amount: orderE.total }] });
    check("pesanan dilunasi tunai", manualE.status === 200);
    const lateHookE = await api("/api/webhooks/midtrans", "", "POST", webhookPayload(rowE.merchantOrderId!, "200", grossE, "settlement"));
    check("pembayaran ganda ditandai OVERPAID", lateHookE.status === 200 && lateHookE.data.state === "OVERPAID", JSON.stringify(lateHookE.data));
    check("tidak ada jurnal ganda untuk pembayaran ganda", (await prisma.journalEntry.count({ where: { refType: "ORDER", refId: orderE.id } })) === 1);

    console.log("6. Rekonsiliasi otomatis & refund Midtrans penuh/sebagian");
    const orderF = await createUnpaid(kemang.id, kasir);
    const chargeF = await api("/api/payments/gateway/charge", kasir, "POST", { orderId: orderF.id, method: "QRIS" });
    const payF = chargeF.data.payment as { id: string };
    const rowF = await prisma.payment.findUniqueOrThrow({ where: { id: payF.id } });
    // Notifikasi settlement tidak pernah masuk; job rekonsiliasi harus menemukannya.
    mockState.set(rowF.merchantOrderId!, { ...(mockState.get(rowF.merchantOrderId!) || {}), transaction_status: "settlement", status_code: "200" });
    const reconcileJob = await api("/api/jobs/reconcile", admin, "POST", {});
    check("job rekonsiliasi 200 & memeriksa pembayaran pending", reconcileJob.status === 200 && (reconcileJob.data.checked as number) >= 1 && reconcileJob.data.gatewayEnabled === true, JSON.stringify(reconcileJob.data).slice(0, 240));
    const orderFPaid = await prisma.order.findUniqueOrThrow({ where: { id: orderF.id } });
    const payFAfter = await prisma.payment.findUniqueOrThrow({ where: { id: payF.id } });
    check("notifikasi terlewat dilunasi oleh rekonsiliasi", orderFPaid.paymentStatus === "PAID" && payFAfter.status === "SETTLED" && payFAfter.reconcileStatus === "MATCHED");
    const reconList = await api("/api/payments/reconcile", admin, "GET");
    const reconSummary = (reconList.data.summary || {}) as Record<string, number>;
    check("daftar rekonsiliasi memuat status per transaksi", reconList.status === 200 && (reconSummary.MATCHED || 0) >= 1 && (reconList.data.payments as { orderNo: string }[]).some((p) => p.orderNo === orderF.orderNo), JSON.stringify(reconList.data).slice(0, 240));
    const reconKasir = await api("/api/payments/reconcile", kasir, "GET");
    check("kasir tidak boleh membuka rekonsiliasi (403)", reconKasir.status === 403, `status ${reconKasir.status}`);
    const misPay = await api("/api/webhooks/midtrans", "", "POST", webhookPayload("UNKNOWN-MISMATCH", "200", "1000.00", "settlement"));
    check("webhook order tak dikenal diabaikan", misPay.status === 200 && misPay.data.ignored === true);

    const partialGw = await api(`/api/orders/${orderB.id}/refund`, admin, "POST", { reason: "Smoke refund sebagian gateway", method: "MIDTRANS", amount: 10000, managerPin: "1111", restock: false });
    check("refund sebagian via Midtrans 200", partialGw.status === 200 && partialGw.data.fullyRefunded === false && partialGw.data.remaining === orderB.total - 10000, JSON.stringify(partialGw.data).slice(0, 240));
    const orderBPartial = await prisma.order.findUniqueOrThrow({ where: { id: orderB.id } });
    check("refund sebagian: pesanan tetap PAID & refundTotal tercatat", orderBPartial.paymentStatus === "PAID" && toNum(orderBPartial.refundTotal) === 10000);
    const payBPartial = await prisma.payment.findUniqueOrThrow({ where: { id: payB.id } });
    check("status rekonsiliasi pembayaran menjadi PARTIAL_REFUND", payBPartial.reconcileStatus === "PARTIAL_REFUND");
    const sentRefund = mockCharges.get(`refund:${rowB.merchantOrderId!}`) as { amount?: number; refund_key?: string; reason?: string } | undefined;
    check("Midtrans menerima permintaan refund sebagian 10.000", sentRefund?.amount === 10000 && typeof sentRefund?.refund_key === "string" && sentRefund?.reason === "Smoke refund sebagian gateway", JSON.stringify(sentRefund));
    const journalPartial = await prisma.journalEntry.findFirst({ where: { refType: "REFUND", refId: orderB.id }, include: { lines: true } });
    const pDr = (journalPartial?.lines || []).reduce((s, l) => s + toNum(l.debit), 0);
    const pCr = (journalPartial?.lines || []).reduce((s, l) => s + toNum(l.credit), 0);
    check("jurnal refund sebagian seimbang & mengkredit bank 10.000", !!journalPartial && Math.abs(pDr - pCr) < 0.01 && (journalPartial.lines || []).some((l) => toNum(l.credit) === 10000 && l.accountId !== ""), `Dr ${pDr} Cr ${pCr}`);
    const overRefund = await api(`/api/orders/${orderB.id}/refund`, admin, "POST", { reason: "Smoke lebih", method: "MIDTRANS", amount: orderB.total, managerPin: "1111" });
    check("refund melebihi sisa ditolak", overRefund.status === 400, `status ${overRefund.status}`);
    const fullGw = await api(`/api/orders/${orderB.id}/refund`, admin, "POST", { reason: "Smoke refund penuh gateway", method: "MIDTRANS", managerPin: "1111" });
    check("refund sisa lewat Midtrans melunasi refund", fullGw.status === 200 && fullGw.data.fullyRefunded === true && fullGw.data.remaining === 0, JSON.stringify(fullGw.data).slice(0, 240));
    const orderBFull = await prisma.order.findUniqueOrThrow({ where: { id: orderB.id } });
    const payBFull = await prisma.payment.findUniqueOrThrow({ where: { id: payB.id } });
    check("pesanan REFUNDED penuh & pembayaran REFUNDED", orderBFull.paymentStatus === "REFUNDED" && payBFull.status === "SETTLED" && payBFull.reconcileStatus === "REFUNDED" && toNum(orderBFull.refundTotal) === orderB.total);
    const sentRefundFull = mockCharges.get(`refund:${rowB.merchantOrderId!}`) as { amount?: number; refund_key?: string } | undefined;
    check("refund penuh dikirim tanpa amount (penuh di Midtrans)", sentRefundFull?.amount === undefined && typeof sentRefundFull?.refund_key === "string", JSON.stringify(sentRefundFull));
    const notGateway = await api(`/api/orders/${orderD.id}/refund`, admin, "POST", { reason: "Smoke bukan gateway", method: "MIDTRANS", managerPin: "1111" });
    check("refund Midtrans untuk pesanan tunai ditolak", notGateway.status === 400, `status ${notGateway.status}`);
    const refundsB = await prisma.refund.findMany({ where: { orderId: orderB.id } });
    check("dua baris refund (sebagian + sisa) tersimpan", refundsB.length === 2 && refundsB.reduce((s, r) => s + toNum(r.amount), 0) === orderB.total && refundsB.every((r) => r.provider === "MIDTRANS" && !!r.gatewayRefundId));
  } finally {
    app.kill();
    await new Promise<void>((resolve) => mock.close(() => resolve()));
    await prisma.$disconnect();
  }
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(async () => {
    // pastikan proses anak & koneksi prisma tertutup
    await prisma.$disconnect().catch(() => {});
  });
