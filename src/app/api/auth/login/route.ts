import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { createSessionToken, SESSION_COOKIE, safeEqual, verifyPassword } from "@/lib/auth";
import { clientIp, hit, peek, reset } from "@/lib/rate-limit";

export async function POST(req: Request) {
  try {
    const body = await req.json();
    const email = String(body.email || "").trim().toLowerCase();
    const password = String(body.password || "");
    const pin = String(body.pin || "");
    if (!email) return NextResponse.json({ error: "Email wajib diisi" }, { status: 400 });

    // Batasi percobaan gagal (termasuk brute force PIN 4 digit): 8 kali per 10 menit per IP+email.
    const key = `login:${clientIp(req)}:${email}`;
    const gate = peek(key, 8);
    if (!gate.ok) {
      return NextResponse.json({ error: `Terlalu banyak percobaan masuk. Coba lagi dalam ${gate.retryAfterSec} detik.` }, { status: 429 });
    }

    const user = await prisma.user.findUnique({ where: { email }, include: { branch: true } });
    // PIN atau email + kata sandi; pesan gagal disamakan agar tidak membocorkan email terdaftar.
    const valid = !!user && user.isActive && (pin ? safeEqual(user.pin, pin) : verifyPassword(password, user.passwordHash));
    if (!valid || !user) {
      hit(key, 8, 10 * 60_000);
      return NextResponse.json({ error: "Email atau kata sandi salah" }, { status: 401 });
    }
    reset(key);

    const res = NextResponse.json({
      ok: true,
      user: { id: user.id, name: user.name, role: user.role, branchId: user.branchId, branchName: user.branch?.name ?? null },
    });
    res.cookies.set(SESSION_COOKIE, createSessionToken(user.id), {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 7,
    });
    return res;
  } catch (e) {
    console.error(e);
    return NextResponse.json({ error: "Gagal masuk" }, { status: 500 });
  }
}
