/**
 * ═══════════════════════════════════════════════════════════════════════════
 *  Sierra Estates — Direct WhatsApp Owners Harvester & Media Sync
 * ═══════════════════════════════════════════════════════════════════════════
 */

import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  downloadMediaMessage,
} from "@whiskeysockets/baileys";

import { Boom } from "@hapi/boom";
import qrcodeTerminal from "qrcode-terminal";
import QRCode from "qrcode";
import pino from "pino";
import fs from "fs";
import path from "path";
import { exec } from "child_process";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const logger = pino({ level: "info", name: "sierra-wa-owners" });

const OUTPUT_DIR = process.env.OUTPUT_DIR || "H:\\Sheets";
const MEDIA_DIR = path.join(OUTPUT_DIR, "Owners_Media");
const INVENTORY_FILE = path.join(OUTPUT_DIR, "Owners_Inventory.json");
const QR_PNG_PATH = path.join(OUTPUT_DIR, "whatsapp_qr.png");
const QR_HTML_PATH = path.join(OUTPUT_DIR, "whatsapp_qr.html");
// The pairing code stays on this machine, in OUTPUT_DIR. It is deliberately
// NOT mirrored into the site: apps/sierra-estates-realty/public is served by
// the live domain, and a fresh QR sitting there is a session anyone can take
// by scanning it (2026-12-31: a November code was still committed there and
// still rendered by the admin sidebar). The operator reads the code from
// OUTPUT_DIR/whatsapp_qr.html, on the box that runs the scraper.

if (!fs.existsSync(MEDIA_DIR)) {
  fs.mkdirSync(MEDIA_DIR, { recursive: true });
}

async function renderQRPage(qr) {
  try {
    const dataUrl = await QRCode.toDataURL(qr, { width: 400, margin: 2 });
    await QRCode.toFile(QR_PNG_PATH, qr, { width: 400, margin: 2 });

    const htmlContent = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>Sierra Estates WhatsApp Link</title>
  <style>
    body {
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
      background: #0f172a;
      color: #f8fafc;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      min-height: 100vh;
      margin: 0;
      padding: 20px;
    }
    .card {
      background: #1e293b;
      padding: 32px;
      border-radius: 20px;
      box-shadow: 0 20px 25px -5px rgba(0, 0, 0, 0.5);
      text-align: center;
      max-width: 480px;
      border: 1px solid #334155;
    }
    h1 {
      font-size: 22px;
      margin-bottom: 8px;
      color: #38bdf8;
    }
    p {
      color: #94a3b8;
      font-size: 14px;
      line-height: 1.6;
    }
    .qr-container {
      background: white;
      padding: 16px;
      border-radius: 12px;
      display: inline-block;
      margin: 20px 0;
    }
    .qr-container img {
      display: block;
      width: 280px;
      height: 280px;
    }
    .badge {
      display: inline-block;
      padding: 6px 14px;
      border-radius: 999px;
      font-size: 12px;
      font-weight: 600;
      background: #0369a1;
      color: #e0f2fe;
      margin-bottom: 12px;
    }
    .steps {
      text-align: left;
      background: #0f172a;
      padding: 14px 18px;
      border-radius: 10px;
      font-size: 13px;
      color: #cbd5e1;
      margin-top: 10px;
    }
    .steps ol {
      margin: 0;
      padding-left: 20px;
    }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">Sierra Estates Mobile Connector</div>
    <h1>Scan with WhatsApp</h1>
    <p>Point your phone's camera at the QR code below to connect your WhatsApp session.</p>
    <div class="qr-container">
      <img src="${dataUrl}" alt="WhatsApp QR Code" />
    </div>
    <div class="steps">
      <ol>
        <li>Open <b>WhatsApp</b> on your phone</li>
        <li>Tap <b>Settings</b> &gt; <b>Linked Devices</b></li>
        <li>Tap <b>Link a Device</b> and scan this screen</li>
      </ol>
    </div>
  </div>
</body>
</html>`;

    fs.writeFileSync(QR_HTML_PATH, htmlContent, "utf-8");
    logger.info(
      { QR_HTML_PATH, QR_PNG_PATH },
      "🖼️ Generated HTML and PNG QR code",
    );
  } catch (err) {
    logger.error({ err: err.message }, "Failed to render QR page");
  }
}

const COMPOUNDS_MAP = {
  Madinaty: [/مدينت[يى]/i, /Madinaty/i],
  "Al Rehab": [/الرحاب/i, /rehab/i],
  Mivida: [/ميفيدا/i, /mivida/i],
  "Hyde Park": [/هايد\s*بارك/i, /hyde\s*park/i],
  "Mountain View": [/ماونتن\s*فيو/i, /mountain\s*view/i],
  Villette: [/فيليت/i, /villette/i],
  "Palm Hills": [/بالم\s*هيلز/i, /palm\s*hills/i],
  Eastown: [/ايست\s*تاون/i, /eastown/i],
  "Swan Lake": [/سوان\s*ليك/i, /swan\s*lake/i],
  "Katameya Dunes": [/ديونز/i, /dunes/i],
  "Beit El Watan": [/بيت\s*الوطن/i, /beit\s*el\s*watan/i],
  "El Shorouk": [/الشروق/i, /shorouk/i],
  "Cairo Festival": [/فستيفال/i, /\bcfc\b/i],
  "Fifth Square": [/فيفت\s*سكوير/i, /fifth\s*square/i],
  Sodic: [/سوديك/i, /sodic/i],
  "New Cairo": [/التجمع/i, /new\s*cairo/i],
  "Sheikh Zayed": [/الشيخ\s*زايد/i, /zayed/i],
  "North Coast": [/الساحل\s*الشمالي/i, /north\s*coast/i],
};

function normalizePhone(v) {
  if (!v) return null;
  const d = String(v).replace(/\D/g, "");
  if (!d) return null;
  let p = d;
  if (p.startsWith("20") && p.length >= 12) p = p.slice(2);
  if (p.length === 10 && p.startsWith("1")) p = "0" + p;
  return p.length === 11 && p.startsWith("01") ? p : d.length >= 8 ? d : null;
}

function extractCompound(text) {
  for (const [name, regexes] of Object.entries(COMPOUNDS_MAP)) {
    if (regexes.some((r) => r.test(text))) return name;
  }
  return "New Cairo General";
}

function parsePrice(text) {
  const m = text.match(
    /(\d+(?:[.,]\d+)*)\s*(?:مليون|ملون|million|الف|ألف|k\b|جنيه|egp|usd|\$|دولار)/i,
  );
  if (m) {
    let num = parseFloat(m[1].replace(/,/g, ""));
    if (/مليون|ملون|million/i.test(m[0])) num *= 1_000_000;
    else if (/الف|ألف|k\b/i.test(m[0])) num *= 1_000;
    return num;
  }
  const nums = text.match(/\b\d{4,8}\b/g);
  if (nums) {
    const valid = nums.map(Number).filter((n) => n < 1990 || n > 2035);
    if (valid.length > 0) return valid[0];
  }
  return null;
}

function parseDealType(text) {
  if (/ايجار|إيجار|rent/i.test(text)) return "Rent";
  if (/بيع|sale|sell|resale|تنازل/i.test(text)) return "Sale";
  return "Unknown";
}

// In-memory harvested listings store
const harvestedOwners = new Map();
let unitSeq = 1;

async function processIncomingListing(msg, sock) {
  const jid = msg.key.remoteJid;
  const senderJid = msg.key.participant || jid;
  const senderPhone = normalizePhone(senderJid.split("@")[0]);

  const text =
    msg.message?.conversation ||
    msg.message?.extendedTextMessage?.text ||
    msg.message?.imageMessage?.caption ||
    msg.message?.videoMessage?.caption ||
    "";

  const isOwnerIndicator =
    /مالك|من المالك|اونر|owner|direct owner|بدون وسيط/i.test(text) ||
    /owner|ملاك|مالك/i.test(jid) ||
    jid === "120363412518130365@g.us" ||
    jid === "120363401965989396@g.us";

  const phoneMatch = text.match(
    /(?<!\d)(?:\+?20[\s\-.]?)?0?1[0125](?:[\s\-.]?\d){8}(?!\d)/,
  );
  const contactPhone = phoneMatch ? normalizePhone(phoneMatch[0]) : senderPhone;

  if (!contactPhone) return;

  const hasImage = !!(
    msg.message?.imageMessage ||
    msg.message?.documentMessage?.mimetype?.startsWith("image/")
  );
  let savedPhotoPath = "";
  let photoCode = "";

  const unitCode = `SE-OWN-${String(unitSeq++).padStart(4, "0")}`;

  // Base64-encoded photo buffer — populated below if the message has an image.
  // Encoding happens here (harvester side) so the ingest API receives { data, mimeType }
  // instead of a local file path it cannot access.
  let photoBase64 = "";
  let photoMimeType = "image/jpeg";

  if (hasImage) {
    try {
      photoCode = `${unitCode}-IMG`;
      const buffer = await downloadMediaMessage(msg, "buffer", {}, { logger });
      const photoFileName = `${unitCode}_${Date.now()}.jpg`;
      const fullPhotoPath = path.join(MEDIA_DIR, photoFileName);
      fs.writeFileSync(fullPhotoPath, buffer);
      savedPhotoPath = fullPhotoPath;
      // Encode for the ingest API — avoids local-path inaccessibility.
      photoBase64 = buffer.toString("base64");
      // Detect JPEG vs PNG by magic bytes.
      if (buffer[0] === 0x89 && buffer[1] === 0x50) photoMimeType = "image/png";
      logger.info(
        { unitCode, photoFileName },
        "📸 Downloaded, saved, and base64-encoded unit photo",
      );
    } catch (err) {
      logger.error({ err: err.message }, "Failed to download image attachment");
    }
  }

  const compound = extractCompound(text);
  const price = parsePrice(text);
  const deal = parseDealType(text);
  const areaMatch = text.match(/(\d{2,4})\s*(?:متر|م²|m2|sqm)/i);
  const roomsMatch = text.match(/(\d)\s*(?:غرف|غرفة|نوم|rooms?|beds?)/i);

  const listingRecord = {
    Unit_Code: unitCode,
    Owner_Phone: contactPhone,
    Compound: compound,
    Deal_Type: deal,
    Price_EGP: price,
    Area_m2: areaMatch ? Number(areaMatch[1]) : null,
    Rooms: roomsMatch ? Number(roomsMatch[1]) : null,
    Has_Photos: hasImage ? "YES" : "NO",
    Photo_Code: photoCode || null,
    Photo_Path: savedPhotoPath || null,
    Status: hasImage ? "Ready / Complete" : "Needs Revision (No Photos)",
    Advertiser_Type: isOwnerIndicator ? "Owner" : "Direct / Owner Group",
    Source_Channel: jid,
    Received_At: new Date().toISOString(),
    Description: text.slice(0, 500),
  };

  harvestedOwners.set(unitCode, listingRecord);
  logger.info(
    { unitCode, hasImage, compound, price },
    "✅ Added to Owners Inventory queue",
  );

  // Forward to Next.js WhatsApp Ingest API (AugustOwnersAgentService / Supabase / Property Finder)
  // media.data is base64-encoded so the server can upload directly to Supabase Storage.
  try {
    const isAugust =
      jid.includes("120363044918239011") ||
      jid.toLowerCase().includes("august") ||
      jid.toLowerCase().includes("owner");
    fetch("http://localhost:3000/api/ingest/whatsapp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: text,
        sender: contactPhone,
        group: jid,
        groupId: jid,
        isAugustGroup: isAugust,
        media: photoBase64
          ? { data: photoBase64, mimeType: photoMimeType, photoCode }
          : undefined,
      }),
    }).catch(() => {});
  } catch (_) {}

  // Persist JSON cache for Excel exporter
  fs.writeFileSync(
    INVENTORY_FILE,
    JSON.stringify(Array.from(harvestedOwners.values()), null, 2),
  );
  scheduleExcelExport();
}

let exportTimer = null;
function scheduleExcelExport() {
  if (exportTimer) clearTimeout(exportTimer);
  exportTimer = setTimeout(() => {
    exec(
      "uv run --with pandas --with openpyxl python src/export-owners-excel.py",
      { cwd: path.join(__dirname, "..") },
      (err) => {
        if (err) logger.error({ err: err.message }, "Excel auto-export failed");
        else
          logger.info(
            "📊 Automatically updated H:\\Sheets\\Owners_Inventory.xlsx",
          );
      },
    );
  }, 2500);
}

export async function startOwnersHarvester() {
  const authDir = process.env.AUTH_DIR || path.join(__dirname, "../auth_line2");
  const { state, saveCreds } = await useMultiFileAuthState(authDir);

  const sock = makeWASocket({
    auth: state,
    printQRInTerminal: false,
    logger: pino({ level: "warn" }),
    browser: ["Sierra Estates Harvester", "Chrome", "1.0.0"],
    syncFullHistory: true,
  });

  sock.ev.on("connection.update", async (update) => {
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      console.log("\n======================================================");
      console.log("📱 SCAN THIS QR CODE IN WHATSAPP MOBILE TO CONNECT:");
      console.log("Open WhatsApp > Linked Devices > Link a Device");
      console.log("Or open in browser: " + QR_HTML_PATH);
      console.log("======================================================\n");
      qrcodeTerminal.generate(qr, { small: true });
      await renderQRPage(qr);
    }

    if (connection === "open") {
      console.log(
        "\n✅ WhatsApp Connected! Harvesting Owners Groups & Photos...\n",
      );
    }

    if (connection === "close") {
      const shouldReconnect =
        lastDisconnect?.error instanceof Boom &&
        lastDisconnect.error.output.statusCode !== DisconnectReason.loggedOut;

      if (shouldReconnect) {
        setTimeout(() => startOwnersHarvester(), 3000);
      } else {
        console.log("Logged out. Re-run to scan new QR code.");
      }
    }
  });

  sock.ev.on("creds.update", saveCreds);

  sock.ev.on("messages.upsert", async ({ messages }) => {
    for (const msg of messages) {
      if (!msg.message || msg.key.fromMe) continue;
      await processIncomingListing(msg, sock);
    }
  });

  return sock;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  startOwnersHarvester();
}
