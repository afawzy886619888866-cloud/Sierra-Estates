'use strict';

/**
 * Sierra Estates — Real-Time WhatsApp Broker Groups RAG Harvester
 * ───────────────────────────────────────────────────────────────
 * Ingests and parses property offers dropped into WhatsApp broker groups
 * across all 8 lines in real-time.
 * 
 * Capabilities:
 *  1. Compound extraction & New Cairo Gazetteer geocoding (lat, lng, zone)
 *  2. Deal type classification (Sale vs Rent)
 *  3. Price normalization (EGP / USD) & Area (m²) extraction
 *  4. Broker contact deduplication
 *  5. Server-Sent Events (SSE) live push to the interactive web map
 */

const fs = require('fs');
const path = require('path');

let resolveCanonicalCompound = null;
try {
  ({ resolveCanonicalCompound } = require(path.resolve(__dirname, '..', '..', '..', 'workflows', 'lib', 'compound-canonical.js')));
} catch (_) {
  resolveCanonicalCompound = null;
}

function normalizeEgyptPhoneE164(raw) {
  if (!raw) return null;
  let d = String(raw)
    .replace(/[\u0660-\u0669\u06f0-\u06f9]/g, (c) => String(c.charCodeAt(0) & 0xf))
    .replace(/@.*$/, '')
    .replace(/\D/g, '');
  if (!d) return null;
  if (d.startsWith('0020') && d.length === 14) d = d.slice(4);
  else if (d.startsWith('20') && d.length === 12) d = d.slice(2);
  if (d.startsWith('0') && d.length === 11 && /^01[0125]/.test(d)) return `+20${d.slice(1)}`;
  if (d.length === 10 && /^1[0125]/.test(d)) return `+20${d}`;
  return null;
}

// New Cairo Compound Gazetteer
const GAZETTEER = [
  { keys: ['ميفيدا', 'mivida', 'mevida'], label: 'Mivida', zone: '5th Settlement', lat: 30.007, lng: 31.589 },
  { keys: ['ماونتن فيو هايد بارك', 'ماونتن فيو هيد بارك', 'mv hp', 'mountain view hyde park'], label: 'Mountain View Hyde Park', zone: '5th Settlement', lat: 30.008, lng: 31.645 },
  { keys: ['هايد بارك', 'هايدبارك', 'hyde park', 'hydepark'], label: 'Hyde Park', zone: '5th Settlement', lat: 30.015, lng: 31.635 },
  { keys: ['فيفث سكوير', 'المراسم', 'fifth square', 'marasem', '5th square'], label: 'Fifth Square', zone: '5th Settlement', lat: 30.025, lng: 31.578 },
  { keys: ['بالم هيلز', 'palm hills', 'palm hills new cairo', 'pk1', 'pk2'], label: 'Palm Hills New Cairo', zone: '5th Settlement', lat: 30.012, lng: 31.615 },
  { keys: ['مدينتي', 'madinaty'], label: 'Madinaty', zone: 'Madinaty', lat: 30.101, lng: 31.664 },
  { keys: ['الرحاب', 'rehab', 'al rehab'], label: 'Al Rehab', zone: 'Al Rehab', lat: 30.058, lng: 31.514 },
  { keys: ['بيت الوطن', 'بيت وطن', 'beit el watan', 'beit watan'], label: 'Beit El Watan', zone: 'Beit El Watan', lat: 30.045, lng: 31.585 },
  { keys: ['جنوب الاكاديمية', 'جنوب الأكاديمية', 'south academy'], label: 'South Academy', zone: '5th Settlement', lat: 30.038, lng: 31.488 },
  { keys: ['الشويفات', 'شويفات', 'choueifat'], label: 'Choueifat', zone: '5th Settlement', lat: 30.012, lng: 31.468 },
  { keys: ['قطامية ديونز', 'katameya dunes'], label: 'Katameya Dunes', zone: 'Golf Zones', lat: 29.985, lng: 31.515 },
  { keys: ['ايست تاون', 'ايستاون', 'eastown'], label: 'Eastown Sodic', zone: '5th Settlement', lat: 30.018, lng: 31.505 },
  { keys: ['فيليت', 'villette'], label: 'Villette Sodic', zone: '5th Settlement', lat: 30.010, lng: 31.555 },
  { keys: ['سراي', 'sarai'], label: 'Sarai', zone: 'Suez Road', lat: 30.085, lng: 31.695 },
  { keys: ['البروج', 'al burouj', 'burouj'], label: 'Al Burouj', zone: 'Suez Road', lat: 30.155, lng: 31.725 },
  { keys: ['البوسكو سيتي', 'il bosco city', 'bosco city'], label: 'Il Bosco City', zone: 'Mostakbal City', lat: 30.045, lng: 31.710 },
  { keys: ['سوان ليك', 'swan lake', 'swanlake'], label: 'Swan Lake', zone: '1st Settlement', lat: 30.052, lng: 31.475 },
  { keys: ['اب تاون كايرو', 'uptown cairo', 'uptown'], label: 'Uptown Cairo', zone: 'Mokattam', lat: 30.011, lng: 31.297 },
  { keys: ['واتر واي', 'waterway', 'the waterway'], label: 'The Waterway', zone: 'Northern 90', lat: 30.042, lng: 31.508 },
  { keys: ['ازار', 'azzar'], label: 'Azzar', zone: 'Golden Square', lat: 30.035, lng: 31.565 },
  { keys: ['التسعين الشمالي', '90 north', 'north 90'], label: 'North 90 St', zone: 'Northern 90', lat: 30.032, lng: 31.495 },
  { keys: ['التسعين الجنوبي', '90 south', 'south 90'], label: 'South 90 St', zone: 'Southern 90', lat: 30.020, lng: 31.490 },
  { keys: ['المربع الذهبي', 'golden square'], label: 'Golden Square', zone: 'Golden Square', lat: 30.022, lng: 31.580 },
  { keys: ['النرجس', 'narges'], label: 'Al Narges', zone: '5th Settlement', lat: 30.005, lng: 31.475 },
  { keys: ['الياسمين', 'yasmeen'], label: 'Al Yasmeen', zone: '1st Settlement', lat: 30.045, lng: 31.465 },
  { keys: ['البنفسج', 'banafsaj'], label: 'Al Banafsaj', zone: '1st Settlement', lat: 30.055, lng: 31.485 }
];

const DEFAULT_CENTER = { lat: 30.03, lng: 31.47, label: 'New Cairo Central', zone: 'New Cairo' };

const PHONE_REGEX = /(?:\+?20[\s\-.]?)?0?1[0125](?:[\s\-.]?\d){8}/g;

class BrokerHarvester {
  constructor() {
    this.recentUnits = [];
    this.maxRecent = 150;
    this.stats = {
      messagesProcessed: 0,
      unitsHarvested: 0,
      activeBrokers: new Set(),
      compoundsTracked: new Set(),
      lastHarvestTime: null
    };
    this.sseClients = new Set();
    this.dedupeMap = new Map(); // hash -> timestamp
    this.logFile = path.resolve(__dirname, 'whatsapp-auth', 'harvested_units.jsonl');
  }

  /**
   * Register an SSE client connection for live map updates
   */
  addSseClient(res) {
    this.sseClients.add(res);
    res.on('close', () => {
      this.sseClients.delete(res);
    });
  }

  /**
   * Broadcast real-time unit alert to all connected map pages
   */
  broadcast(event, data) {
    const payload = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const client of this.sseClients) {
      try {
        client.write(payload);
      } catch (_) {
        this.sseClients.delete(client);
      }
    }
  }

  /**
   * Process an incoming WhatsApp message across active or archived chats.
   * Supports opts: { allowArchived?: boolean, cutoffTs?: number, sourceTag?: string }
   */
  async handleIncomingMessage(sessionId, msg, opts = {}) {
    if (!msg || (!msg.body && !msg.caption)) return null;
    if (msg.isGroupMsg === false || (msg.chat && !msg.chat.isGroup)) return null;
    if (typeof msg.from === 'string' && !msg.from.endsWith('@g.us') && !(msg.chat && msg.chat.isGroup)) {
      return null;
    }

    const rawTs = Number(msg.t || msg.timestamp || 0);
    const msgTsSec = rawTs > 1e12 ? Math.floor(rawTs / 1000) : rawTs;
    if (opts.cutoffTs && msgTsSec > 0 && msgTsSec < opts.cutoffTs) {
      return null; // outside 45-day lookback window
    }

    this.stats.messagesProcessed++;

    const text = String(msg.body || msg.caption || '').trim();
    if (text.length < 25) return null; // Skip conversational noise / greetings

    // STRICT ISOLATION RULE (real-estate-excel-processor §5.2):
    // Buyer/tenant inquiries ("مطلوب" / "Wanted" / "Looking for") MUST be routed
    // exclusively to Client_Requests and NEVER mixed into unit supply.
    if (this.isClientRequest(text)) {
      this.persistClientRequest(text, msg, sessionId);
      return null;
    }

    // Check if message is a property listing
    if (!this.isPropertyListing(text)) return null;

    const parsed = this.parseListing(text, msg, sessionId, opts);
    if (!parsed) return null;

    // Deduplication check
    const dedupeKey = `${parsed.dealMode}_${parsed.compound}_${parsed.priceEgp || 0}_${parsed.areaSqm || 0}_${parsed.brokerPhone || ''}`;
    const now = Date.now();
    if (this.dedupeMap.has(dedupeKey) && now - this.dedupeMap.get(dedupeKey) < 24 * 3600 * 1000) {
      return null; // duplicate within 24h
    }
    this.dedupeMap.set(dedupeKey, now);

    // Save and track
    this.stats.unitsHarvested++;
    this.stats.lastHarvestTime = new Date().toISOString();
    if (parsed.brokerPhone) this.stats.activeBrokers.add(parsed.brokerPhone);
    if (parsed.compound) this.stats.compoundsTracked.add(parsed.compound);

    this.recentUnits.unshift(parsed);
    if (this.recentUnits.length > this.maxRecent) {
      this.recentUnits.pop();
    }

    // Persist to local JSONL
    try {
      const sanitizedPayload = JSON.stringify(parsed).replace(/[\r\n]/g, '');
      const targetFile = path.resolve(__dirname, 'whatsapp-auth', 'harvested_units.jsonl');
      if (targetFile.startsWith(path.resolve(__dirname, 'whatsapp-auth'))) {
        fs.appendFileSync(targetFile, sanitizedPayload + '\n');
      }
    } catch (_) {}

    // Broadcast live alert to map station (strictly no raw phones logged)
    const safeSession = String(sessionId || '').replace(/[\r\n]/g, '');
    const safeCompound = String(parsed.compound || '').replace(/[\r\n]/g, '');
    const safeZone = String(parsed.zone || '').replace(/[\r\n]/g, '');
    const safeType = String(parsed.unitType || '').replace(/[\r\n]/g, '');
    const safeDeal = String(parsed.dealType || '').replace(/[\r\n]/g, '');
    const safePrice = String(parsed.priceText || '').replace(/[\r\n]/g, '');

    console.log(`\n🔥 [HARVESTER] New Unit Grabbed from Line ${safeSession} (${parsed.sourceTag || 'live'}):`);
    console.log(`   Compound: ${safeCompound} (${safeZone})`);
    console.log(`   Type: ${safeType} · ${safeDeal} · ${safePrice}`);
    this.broadcast('NEW_UNIT', {
      unit: parsed,
      stats: this.getStatsSummary()
    });

    // Ingest asynchronously to Sierra backend
    this.syncToSierraBackend(parsed).catch((err) => {
      console.warn(`[HARVESTER] Backend sync failed: ${err.message}`);
    });

    return parsed;
  }

  isClientRequest(text) {
    const t = String(text || '').trim().toLowerCase();
    // Starts with or dominated by buyer/tenant request phrasing without offering available unit
    if (/^(?:🚨|🔥|📢|\s)*(?:مطلوب|مطلوب\s+فوراً|مطلوب\s+للشراء|مطلوب\s+للايجار|مطلوب\s+للإيجار|wanted\b|looking\s+for\b)/i.test(t)) {
      return true;
    }
    const hasMatloub = /\bمطلوب\b|مطلوب للشراء|مطلوب للايجار|مطلوب للإيجار|\bwanted\b|\blooking for\b/i.test(t);
    const hasSupply = /معروض للبيع|معروض للايجار|متاح للبيع|متاح للايجار|متاح للإيجار|شقة للبيع|فيلا للبيع|للتنازل/i.test(t);
    return hasMatloub && !hasSupply;
  }

  persistClientRequest(text, msg, sessionId) {
    try {
      const matches = String(text).match(PHONE_REGEX) || [];
      const sender = msg.author || msg.from || '';
      const senderDigits = String(sender).replace(/[^\d]/g, '');
      const phone = matches[0] ? matches[0].replace(/[^\d]/g, '') : senderDigits;
      const reqRecord = {
        id: `req_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        rawText: text.slice(0, 1000),
        phone: phone || null,
        senderName: msg.sender?.pushname || msg.notifyName || 'Client/Broker Inquiry',
        sourceChat: msg.chat?.name || (msg.isGroupMsg ? 'WhatsApp Group' : 'Direct Message'),
        capturedByLine: sessionId,
        capturedAt: new Date().toISOString()
      };
      const targetFile = path.resolve(__dirname, 'whatsapp-auth', 'client_requests.jsonl');
      fs.appendFileSync(targetFile, JSON.stringify(reqRecord).replace(/[\r\n]/g, ' ') + '\n');
    } catch (_) {}
  }

  classifyAdvertiser(text, groupName = '') {
    const t = String(text || '').toLowerCase();
    const g = String(groupName || '').toLowerCase();
    // Explicit internal Direct Owner clues ONLY (real-estate-excel-processor §5.1)
    const ownerClues = [
      'أنا المالك', 'انا المالك', 'من المالك مباشرة', 'المالك مباشرة', 'المالك مباشر',
      'المالك الأصلي', 'المالك الاصلي', 'مباشر من المالك', 'بدون وسيط', 'بدون عمولة',
      'بدون عموله', 'تعاقد مع المالك', 'شقتي الخاصة', 'فيلتي الخاصة',
      'i am the owner', 'direct owner', 'by owner', 'from owner directly', 'no commission', 'zero commission'
    ];
    const brokerClues = [
      'متاح لدينا', 'شركة عقارات', 'مكتب عقارات', 'عمولة', 'عموله', 'كود الوحدة',
      'للتواصل واتساب فقط', 'وسطاء', 'بروكر', 'broker', 'real estate', 'consultancy', 'properties'
    ];
    if (brokerClues.some((kw) => t.includes(kw))) return 'Broker';
    if (ownerClues.some((kw) => t.includes(kw)) || g.includes('owners') || g.includes('ملاك')) {
      return 'Direct Owner';
    }
    return 'Broker';
  }

  isPropertyListing(text) {
    const t = text.toLowerCase();
    const keywords = [
      'للبيع', 'للايجار', 'للإيجار', 'ايجار', 'إيجار', 'بيع',
      'شقة', 'فيلا', 'توين هاوس', 'تاون هاوس', 'دوبلكس', 'بنتهاوس', 'روف',
      'مساحة', 'مساحه', 'متاح', 'كمبوند', 'كود', 'استلام',
      'أقساط', 'اقساط', 'مقدم', 'over', 'resale', 'sqm'
    ];
    let count = 0;
    for (const kw of keywords) {
      if (t.includes(kw)) count++;
      if (count >= 2) return true;
    }
    return false;
  }

  parseListing(text, msg, sessionId, opts = {}) {
    const safeText = (text || '').slice(0, 1000);
    const t = safeText.toLowerCase();

    // 1. Resolve Compound & Geo (canonicalized for PR #88 map filter parity)
    let location = DEFAULT_CENTER;
    let compound = 'New Cairo (General)';
    for (const entry of GAZETTEER) {
      if (entry.keys.some(k => t.includes(k))) {
        location = entry;
        compound = entry.label;
        break;
      }
    }
    if (resolveCanonicalCompound) {
      compound = resolveCanonicalCompound(compound);
    }

    // 2. Deal Type
    const isRent = t.includes('للايجار') || t.includes('إيجار') || t.includes('ايجار') || t.includes('مفروش');
    const isSale = t.includes('للبيع') || t.includes('بيع') || t.includes('كاش') || t.includes('اقساط') || t.includes('resale');
    const dealType = (isRent && !isSale) ? 'Rent' : 'Sale';

    // 3. Unit Type
    let unitType = 'Apartment';
    if (t.includes('فيلا مستقلة') || t.includes('standalone') || t.includes('فيلا')) unitType = 'Standalone Villa';
    else if (t.includes('توين هاوس') || t.includes('twin house')) unitType = 'Twin House';
    else if (t.includes('تاون هاوس') || t.includes('town house')) unitType = 'Townhouse';
    else if (t.includes('دوبلكس') || t.includes('duplex')) unitType = 'Duplex';
    else if (t.includes('بنتهاوس') || t.includes('penthouse') || t.includes('روف')) unitType = 'Penthouse';
    else if (t.includes('استوديو') || t.includes('studio')) unitType = 'Studio';
    else if (t.includes('اداري') || t.includes('تجاري') || t.includes('مكتب') || t.includes('عيادة')) unitType = 'Commercial/Admin';

    // 4. Price Extraction
    let priceEgp = 0;
    let priceText = 'Contact for Price';
    const mMatch = t.match(/(\d{1,4}(?:[.,]\d{1,4})?)\s*(?:مليون|ملون|million|\bm\b)/i);
    if (mMatch) {
      const num = parseFloat(mMatch[1].replace(',', '.'));
      if (num > 0) {
        priceEgp = Math.round(num * 1_000_000);
        priceText = `${num} Million EGP`;
      }
    }
      if (!priceEgp) {
      const kMatch = t.match(/(\d{1,6}(?:[.,]\d{1,4})?)\s*(?:الف|ألف|الاف|k\b)/i);
      if (kMatch) {
        const num = parseFloat(kMatch[1].replace(',', '.'));
        if (num > 0) {
          priceEgp = Math.round(num * 1000);
          priceText = `${priceEgp.toLocaleString()} EGP`;
        }
      }
    }
    if (!priceEgp) {
      const rawCommaMatch = t.match(/\b(\d{1,3}(?:,\d{3})+)\b/);
      if (rawCommaMatch) {
        const num = parseInt(rawCommaMatch[1].replace(/,/g, ''), 10);
        if (num >= 5000) {
          priceEgp = num;
          priceText = `${priceEgp.toLocaleString()} EGP`;
        }
      }
    }

    // Enforce 400,000 EGP Rent vs Resale Ceiling (real-estate-excel-processor §6)
    let finalDealType = dealType;
    if (priceEgp > 400000) {
      finalDealType = 'Sale';
    } else if (priceEgp > 0 && priceEgp <= 400000 && !t.includes('مقدم') && !t.includes('down payment')) {
      finalDealType = 'Rent';
    }

    // 5. Area Extraction
    let areaSqm = 0;
    const areaMatch = t.match(/(\d{2,4})\s*(?:متر|م²|م2|م\b|sqm)/i);
    if (areaMatch) {
      areaSqm = parseInt(areaMatch[1], 10);
    }

    // 6. Bedrooms Extraction
    let bedrooms = 0;
    const bedMatch = t.match(/(\d)\s*(?:غرف|نوم|غرفه|غرفة|beds|bed)/i);
    if (bedMatch) {
      bedrooms = parseInt(bedMatch[1], 10);
    }

    // 7. Contact Phone Number (E.164 +20XXXXXXXXXX) & Strict Advertiser Classification
    const phones = [];
    const matches = text.match(PHONE_REGEX);
    if (matches) {
      for (const m of matches) {
        const e164 = normalizeEgyptPhoneE164(m);
        if (e164) phones.push(e164);
      }
    }
    const sender = msg.author || msg.from || '';
    const senderE164 = normalizeEgyptPhoneE164(sender);
    const brokerPhone = phones[0] || senderE164 || null;
    const sourceChat = msg.chat?.name || msg.chatName || (msg.isGroupMsg ? 'Broker Group' : 'Direct Message');
    const advertiserType = this.classifyAdvertiser(text, sourceChat);
    const rawTs = Number(msg.t || msg.timestamp || 0);
    const msgTsSec = rawTs > 1e12 ? Math.floor(rawTs / 1000) : rawTs;
    const dealMode = finalDealType === 'Rent' ? 'rent' : 'sale';

    return {
      id: `hw_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      rawText: text,
      compound,
      zone: location.zone,
      lat: location.lat + (Math.random() - 0.5) * 0.003,
      lng: location.lng + (Math.random() - 0.5) * 0.003,
      dealType: finalDealType,
      dealMode,
      unitType,
      priceEgp,
      priceText,
      areaSqm: areaSqm || null,
      bedrooms: bedrooms || null,
      advertiserType,
      sourceType: advertiserType === 'Direct Owner' ? 'owner' : 'broker',
      brokerPhone,
      brokerName: msg.sender?.pushname || msg.notifyName || (advertiserType === 'Direct Owner' ? 'Direct Owner' : 'WhatsApp Broker'),
      sourceChat,
      sourceTag: opts.sourceTag || (opts.allowArchived ? 'archived_45d' : 'live_group'),
      messageTimestamp: msgTsSec > 0 ? new Date(msgTsSec * 1000).toISOString() : null,
      capturedByLine: sessionId,
      harvestedAt: new Date().toISOString()
    };
  }

  async syncToSierraBackend(parsed) {
    const backendUrl = (process.env.SIERRA_API_URL || 'https://sierra-estates.net').replace(/\/+$/, '');
    const secretKey = String(process.env.SBR_SECRET_KEY || '').trim();
    if (!secretKey) {
      console.warn('[HARVESTER] Skipping backend sync: SBR_SECRET_KEY is not configured (fail-closed).');
      return;
    }
    try {
      const payload = {
        message: parsed.rawText,
        sender: parsed.brokerPhone || parsed.brokerName || 'WhatsApp Broker',
        groupName: parsed.sourceChat || 'Broker Group',
        capturedByLine: parsed.capturedByLine,
        isListing: true,
        metadata: {
          compound: parsed.compound,
          zone: parsed.zone,
          dealType: parsed.dealType,
          dealMode: parsed.dealMode,
          unitType: parsed.unitType,
          priceEgp: parsed.priceEgp,
          areaSqm: parsed.areaSqm,
          bedrooms: parsed.bedrooms,
          lat: parsed.lat,
          lng: parsed.lng,
          sourceTag: parsed.sourceTag,
          messageTimestamp: parsed.messageTimestamp,
          harvestedAt: parsed.harvestedAt
        }
      };

      const res = await fetch(`${backendUrl}/api/ingest/whatsapp`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-sbr-secret-key': secretKey
        },
        body: JSON.stringify(payload)
      });

      if (!res.ok) {
        console.warn(`[HARVESTER] Backend sync responded with status ${res.status}`);
      } else {
        const json = await res.json();
        console.log(`[HARVESTER] Synced to Sierra backend: id=${json.id}, code=${json.sierraCode || 'N/A'}`);
      }
    } catch (err) {
      console.warn(`[HARVESTER] Backend sync skipped or unavailable: ${err.message}`);
    }
  }

  getStatsSummary() {
    return {
      messagesProcessed: this.stats.messagesProcessed,
      unitsHarvested: this.stats.unitsHarvested,
      activeBrokersCount: this.stats.activeBrokers.size,
      compoundsTrackedCount: this.stats.compoundsTracked.size,
      lastHarvestTime: this.stats.lastHarvestTime
    };
  }
}

module.exports = {
  BrokerHarvester,
  harvesterInstance: new BrokerHarvester()
};
