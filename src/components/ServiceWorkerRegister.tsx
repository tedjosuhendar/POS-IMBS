"use client";

import { useEffect } from "react";

/** Mendaftarkan service worker PWA (app shell offline + cache aset statis). */
export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) return;
    const register = () => {
      navigator.serviceWorker.register("/sw.js").catch((e) => {
        console.warn("[pwa] service worker gagal didaftarkan:", e);
      });
    };
    if (document.readyState === "complete") register();
    else window.addEventListener("load", register, { once: true });
  }, []);
  return null;
}
