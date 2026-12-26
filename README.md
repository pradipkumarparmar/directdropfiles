# DirectDrop — Free Direct File Transfer (Android & iPhone)

> **© 2026 Pradip Parmar from Dhota. All rights reserved.**

**100% free of cost forever** — no Apple \$99/year App Store fee, no cloud servers, no subscriptions, and no file size limits.

FlashBeam is an installable **Progressive Web App (PWA)** powered by **WebRTC peer-to-peer (P2P) DataChannels**. Files travel **directly device-to-device** over your local Wi-Fi or mobile hotspot, encrypted end-to-end (DTLS).

---

## Why It's Fast & Free

| Feature | How FlashBeam Does It |
| --- | --- |
| **Android + iPhone** | Works in Chrome, Safari, Edge, Firefox — installable to Home Screen |
| **\$0 Forever** | No Apple App Store fee (\$99/yr) and no cloud storage/bandwidth bill |
| **Maximum Speed** | Raw binary `ArrayBuffer` chunks (no Base64 bloat) + slice-ahead async reading + dynamic backpressure pipeline |
| **Smart Chunk Tuning** | Auto-clamps to SCTP `maxMessageSize` (64 KB default, 16 KB Safe, 256 KB Turbo) |
| **Direct Wi-Fi Detection** | Detects `Direct Wi-Fi ⚡` vs `Direct P2P` vs `Relay` via `getStats()` |
| **Zero-Internet Mode** | Built-in **Offline Hotspot Mode** (manual/QR WebRTC handshake) **and** a zero-dependency local LAN server |
| **Private & Encrypted** | Files never touch any server — DTLS encrypted P2P |
| **Extra Goodies** | Offline SVG QR generator, instant text/link beam, Screen Wake Lock, optional SHA-256 verification, iPhone-safe Save button |

---

## Option 1: Deploy Free Forever with HTTPS (Recommended)

HTTPS is required on phones for **camera QR scanning**, **PWA Home Screen install**, and the **service worker**.

### Easiest (2 minutes — 100% free):
- **Cloudflare Pages**: Drag & drop this `flashbeam/` folder → instant free `https://*.pages.dev` URL.
- **Netlify Drop**: Go to `app.netlify.com/drop` and drop this `flashbeam/` folder → instant free HTTPS URL.
- **GitHub Pages**: Push `flashbeam/` to a free GitHub repo and enable *Settings → Pages*.

Once opened on **Android (Chrome)** or **iPhone (Safari)**:
- **Android**: Tap **⋮ → Install app** (or **Add to Home screen**)
- **iPhone**: Tap **Share ↑ → Add to Home Screen**

---

## Option 2: Run Locally on Your Wi-Fi (Zero Internet, Zero `npm install`)

```bash
cd flashbeam
node server.js
```

Open the printed Wi-Fi URL (for example `http://192.168.1.10:8080`) on both your Android and iPhone connected to the same Wi-Fi. FlashBeam automatically detects the built-in local WebSocket signaling server!

> Note: On plain `http://` Wi-Fi URLs, WebRTC file transfer works at full speed, while browser camera access and PWA install require HTTPS (Option 1).

---

## Option 3: 100% Offline Hotspot (No Wi-Fi Router, No PC, No Internet)

1. Turn on **Mobile Hotspot** on one phone (mobile data can be OFF).
2. Connect the second phone to that hotspot.
3. Open the installed FlashBeam app on both phones and switch to the **Offline** tab.
4. Device A taps **Generate Offer Code** → Device B pastes it and taps **Generate Answer Code** → Device A pastes the Answer and taps **Connect Devices**.
5. Files transfer directly at full hotspot Wi-Fi speed!

---

## Tips for Maximum Transfer Speed

- **Use 5 GHz Wi-Fi or a 5 GHz Hotspot** — typically **40–100+ MB/s** (10–30× faster than Bluetooth!).
- **Keep both screens awake** — FlashBeam enables Screen Wake Lock automatically, and avoid switching apps on iPhone Safari during large transfers.
- **Use Turbo (128 KB)** in Settings when transferring large videos between modern phones/PCs on strong Wi-Fi.

---

**Copyright © 2026 Pradip Parmar from Dhota**
