<div align="center">

<a href="https://recall-pro.vercel.app" target="_blank">
  <img src=".github/assets/recall-banner.svg" alt="Recall AI Header Banner" width="100%" />
</a>

<p align="center">
  <a href="https://recall-pro.vercel.app" target="_blank"><img src="https://img.shields.io/badge/LIVE%20DEMO-recall--pro.vercel.app-000000?style=flat-square&logo=vercel&logoColor=white" alt="Live Demo on Vercel" /></a>
  <a href="https://github.com/Thranae/recall/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/Thranae/recall/ci.yml?branch=main&style=flat-square&logo=githubactions&logoColor=white&label=CI%20BUILD" alt="CI Build" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/LICENSE-MIT-2563EB?style=flat-square&logo=opensourceinitiative&logoColor=white" alt="License: MIT" /></a>
  <a href="https://react.dev/"><img src="https://img.shields.io/badge/REACT-19.3-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React 19" /></a>
  <a href="https://vitejs.dev/"><img src="https://img.shields.io/badge/VITE-8.3-646CFF?style=flat-square&logo=vite&logoColor=white" alt="Vite 8" /></a>
  <a href="https://nodejs.org/"><img src="https://img.shields.io/badge/NODE.JS-22+-339933?style=flat-square&logo=node.js&logoColor=white" alt="Node.js" /></a>
  <a href="https://ai.google.dev/"><img src="https://img.shields.io/badge/AI-GEMINI_VISION-4285F4?style=flat-square&logo=google&logoColor=white" alt="Google Gemini Vision" /></a>
  <a href="https://turso.tech/"><img src="https://img.shields.io/badge/DATABASE-TURSO_FTS5-4FF8D2?style=flat-square&logo=sqlite&logoColor=black" alt="Turso SQLite FTS5" /></a>
  <a href="https://capacitorjs.com/"><img src="https://img.shields.io/badge/MOBILE-CAPACITOR_8-1192EE?style=flat-square&logo=capacitor&logoColor=white" alt="Capacitor 8" /></a>
</p>

<p align="center">
  <a href="https://recall-pro.vercel.app" target="_blank">
    <img src="https://img.shields.io/badge/⚡_LAUNCH_LIVE_APP-VERCEL_DEPLOYMENT-000000?style=for-the-badge&logo=vercel&logoColor=white" alt="Launch Live App on Vercel" height="28" />
  </a>
  &nbsp;&nbsp;
  <a href="https://codespaces.new/Thranae/recall">
    <img src="https://github.com/codespaces/badge.svg" alt="Open in GitHub Codespaces" height="28" />
  </a>
  &nbsp;&nbsp;
  <a href="https://stackblitz.com/github/Thranae/recall">
    <img src="https://developer.stackblitz.com/img/open_in_stackblitz.svg" alt="Open in StackBlitz" height="28" />
  </a>
</p>

<p align="center">
  <b>Recall AI</b> is an intelligent visual memory vault engineered to extract meaning, conversation sequences, match telemetry, and searchable context from screenshots in sub-100ms across Web PWA and native Capacitor Android &amp; iOS containers.
</p>

<p align="center">
  <a href="#-about-recall">About Recall</a> •
  <a href="#-system-architecture">System Architecture</a> •
  <a href="#-security--database-hardening">Security &amp; Database</a> •
  <a href="#-quick-start">Quick Start</a> •
  <a href="#-rest-api-specification">REST API</a>
</p>

</div>

<div align="center">
  <img src=".github/assets/laser-divider.svg" alt="" width="100%" />
</div>

## 📖 About Recall

Most screenshot galleries turn into unsearchable graveyards. **Recall AI** transforms every screenshot into structured, queryable memory by combining high-speed optical character recognition, relational message sequence reconstruction, structured gaming scoreboard extraction, and multi-modal Gemini Vision understanding backed by Turso Cloud SQLite FTS5.

### 🌟 Core Value Pillars

| Pillar | Engineering Architecture | User Impact |
| :--- | :--- | :--- |
| **🔎 Hybrid FTS5 & Semantic Search** | Combines SQLite FTS5 full-text inverted indexes, cosine similarity vector embeddings, and ordered message sequence verification (`extracted_messages`). | Finds exact chat replies, game stats (`kills > 15`), clothing colors, and addresses in milliseconds. |
| **📍 Apple Visual Look-Up & Pins** | Interactive spatial analysis detects products, locations, code blocks, bills, and coupons with contextual AI Q&A directly on the screenshot. | Turn passive images into actionable smart cards and prompt-guided privacy redactions. |
| **📁 Smart Albums & Secret PIN Vault** | Auto-clusters captures into Chats, Gaming, Shopping, Notes, and Documents alongside PIN-locked secret albums and thread stitching. | Organized vault with zero manual tagging and private locked collections. |
| **🛡️ Hardened Database & Auth Perimeter** | Parameterized Turso/LibSQL queries, SHA-256 OTP digests with timing-safe checks & attempt lockouts, verified Google OAuth tokeninfo, and server-side Razorpay order verification. | Strong resistance against SQLi, IDOR, OTP brute-force, webhook spoofing, and account takeovers. |

<div align="center">
  <img src=".github/assets/laser-divider.svg" alt="" width="100%" />
</div>

## 🏛️ System Architecture

```mermaid
flowchart TD
    classDef clientStyle fill:#1e293b,stroke:#38bdf8,stroke-width:2px,color:#f8fafc;
    classDef secStyle fill:#0f172a,stroke:#10b981,stroke-width:2px,color:#f8fafc;
    classDef aiStyle fill:#1e1b4b,stroke:#818cf8,stroke-width:2px,color:#f8fafc;
    classDef dbStyle fill:#022c22,stroke:#34d399,stroke-width:2px,color:#f8fafc;

    Client["React 19 PWA / Capacitor 8 Mobile UI"]:::clientStyle
    Sec["Security Perimeter (CORS, Headers, Rate Limits, JWT Auth)"]:::secStyle
    Search["Hybrid Engine (FTS5 + Vector + Chat Sequence + Game Stats)"]:::aiStyle
    Vision["AI Vision Pipeline (Gemini, Groq LPU, Mistral Pixtral, Tesseract)"]:::aiStyle
    DB[("Turso Cloud SQLite / Local SQLite + FTS5")]:::dbStyle
    Pay["Razorpay Gateway (HMAC-SHA256 + Server Plan Pricing)"]:::secStyle

    Client --> Sec
    Sec --> Search
    Sec --> Vision
    Sec --> Pay
    Search --> DB
    Vision --> DB
    Pay --> DB
```

<div align="center">
  <img src=".github/assets/laser-divider.svg" alt="" width="100%" />
</div>

## 🔒 Security & Database Hardening

- **Zero Unverified Identity Claims**: Google Sign-In validates OAuth access tokens against `googleapis.com/oauth2/v3/userinfo` and ID tokens against `oauth2.googleapis.com/tokeninfo` before issuing session JWTs.
- **Brute-Force Protected OTP Verification**: 6-digit verification codes are stored strictly as SHA-256 digests (`hashOtp`), checked via `crypto.timingSafeEqual`, and automatically locked for 15 minutes after 5 failed attempts.
- **Strict Ownership Isolation**: Every read, update, delete, batch cleanup, and image stream enforces authenticated `user_id` scoping alongside path-traversal guards and `Cache-Control: private` headers.
- **Payment & Webhook Integrity**: Subscription checkout computes plan pricing strictly on the server, cross-checks Razorpay order ownership via API, and enforces constant-time HMAC-SHA256 webhook verification (`401` on missing/invalid signatures).

See [SECURITY.md](SECURITY.md) for full details.

<div align="center">
  <img src=".github/assets/laser-divider.svg" alt="" width="100%" />
</div>

## 🚀 Quick Start

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables (.env from .env.example)
cp .env.example .env

# 3. Start frontend and backend concurrently
npm run dev

# 4. Run fullstack verification & security tests
npm run lint
npm test && npx tsx server/tests/auth.test.ts && npx tsx server/tests/security.test.ts
npm run build
```

- Web App: [http://localhost:5173](http://localhost:5173)
- API Server: [http://localhost:5000](http://localhost:5000)
- Live Deployment: [https://recall-pro.vercel.app](https://recall-pro.vercel.app)

---

## 📡 REST API Specification

| Endpoint | Method | Auth | Description |
| :--- | :--- | :--- | :--- |
| `/api/auth/signup` | `POST` | Public | Registers new unverified account and sends hashed 6-digit email OTP |
| `/api/auth/verify-signup` | `POST` | Public | Verifies email OTP with lockout protection and issues JWT |
| `/api/auth/login` | `POST` | Public | Authenticates credentials using bcrypt verification |
| `/api/auth/google` | `POST` | Public | Verifies Google OAuth/ID tokens via Google APIs and signs session |
| `/api/screenshots/upload` | `POST` | Bearer | Uploads images, normalizes HEIC/WebP, and queues AI indexing |
| `/api/search` | `POST` | Bearer | Hybrid FTS5, semantic embedding, chat-sequence & game-stat search |
| `/api/search/ask` | `POST` | Bearer | Multi-screenshot conversational AI synthesis across vault context |
| `/api/create-order` | `POST` | Bearer | Creates server-priced Razorpay checkout order bound to user account |
| `/api/verify-payment` | `POST` | Bearer | Verifies HMAC-SHA256 signature and order ownership before activation |

---

## 🤝 Contributing & 📄 License

Contributions are welcome! Please review [CONTRIBUTING.md](CONTRIBUTING.md) before opening a pull request. Distributed under the [MIT License](LICENSE).

<div align="center">
  <img src=".github/assets/footer-divider.svg" alt="" width="100%" />
  <sub>Architected &amp; Engineered by <b><a href="https://github.com/Thranae">Thranaeswanth S</a></b></sub>
</div>
