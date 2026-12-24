"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Key, UserCircle } from "@phosphor-icons/react";
import { ROLE_LABEL } from "@/lib/access";

type DemoUser = { email: string; name: string; role: string; pin: string; branch: { name: string } | null };

export default function LoginForm({ users }: { users: DemoUser[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<"password" | "pin">("password");
  const [email, setEmail] = useState("admin@imbs.id");
  const [password, setPassword] = useState("demo1234");
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(mode === "pin" ? { email, pin } : { email, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || "Gagal masuk");
        setLoading(false);
        return;
      }
      router.replace("/dashboard");
      router.refresh();
    } catch {
      setError("Tidak dapat terhubung ke server");
      setLoading(false);
    }
  }

  return (
    <div className="mt-8">
      <div className="bezel">
        <div className="bezel-core p-6">
          <div className="mb-5 inline-flex rounded-full bg-violet-soft p-1">
            <button
              type="button"
              onClick={() => setMode("password")}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all duration-500 ${
                mode === "password" ? "bg-violet text-white" : "text-violet/70"
              }`}
            >
              Email & sandi
            </button>
            <button
              type="button"
              onClick={() => setMode("pin")}
              className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all duration-500 ${
                mode === "pin" ? "bg-violet text-white" : "text-violet/70"
              }`}
            >
              PIN kasir
            </button>
          </div>

          <form onSubmit={submit} className="space-y-4">
            <div>
              <label className="field-label" htmlFor="email">
                Email
              </label>
              <input id="email" type="email" className="input" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
            </div>
            {mode === "password" ? (
              <div>
                <label className="field-label" htmlFor="password">
                  Kata sandi
                </label>
                <input
                  id="password"
                  type="password"
                  className="input"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  autoComplete="current-password"
                />
              </div>
            ) : (
              <div>
                <label className="field-label" htmlFor="pin">
                  PIN (4 digit)
                </label>
                <input
                  id="pin"
                  type="password"
                  inputMode="numeric"
                  maxLength={4}
                  className="input tracking-[0.5em]"
                  value={pin}
                  onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
                  required
                  autoComplete="off"
                />
              </div>
            )}
            {error && (
              <p role="alert" className="rounded-xl bg-[#fbeceb] px-3 py-2 text-xs font-medium text-coral">
                {error}
              </p>
            )}
            <button type="submit" disabled={loading} className="btn btn-sun btn-lg group w-full">
              {loading ? "Memeriksa…" : "Masuk"}
              <span className="icon-pill bg-violet/10">
                <ArrowRight size={15} weight="bold" />
              </span>
            </button>
          </form>
        </div>
      </div>

      <div className="mt-7">
        <p className="mb-3 text-xs font-semibold text-ink/50">Akun demo (kata sandi: demo1234)</p>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          {users.map((u) => (
            <button
              key={u.email}
              type="button"
              onClick={() => {
                setEmail(u.email);
                setPassword("demo1234");
                setPin(u.pin);
                setMode("password");
                setError(null);
              }}
              className={`flex items-center gap-2.5 rounded-2xl border px-3 py-2.5 text-left transition-all duration-500 ${
                email === u.email ? "border-violet bg-violet-soft" : "border-violet/10 bg-white/60 hover:bg-white"
              }`}
            >
              {u.role === "KASIR" ? (
                <Key size={18} weight="light" className="shrink-0 text-violet" />
              ) : (
                <UserCircle size={18} weight="light" className="shrink-0 text-violet" />
              )}
              <span className="min-w-0">
                <span className="block truncate text-xs font-semibold">{u.name}</span>
                <span className="block truncate text-[11px] text-ink/50">
                  {ROLE_LABEL[u.role] || u.role}
                  {u.branch ? ` · ${u.branch.name}` : ""}
                </span>
              </span>
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
