/* Sierra Estates — Brochure Studio v3.0 (application)
 * Data: King Master / Master_Inventory (read-only). Photos: Cloudflare R2 (PROPERTY_MEDIA).
 * Nothing here publishes: the caption is a draft and export is gated on 6 photos + a complete 2027 code.
 */
(function () {
  "use strict";

  // ---------- config ----------
  var QS = new URLSearchParams(location.search);
  var CFG = {
    apiBase: QS.get("api") || window.STUDIO_API_BASE || "",
    // The site's /u/<code> route still resolves the legacy SE-RNT-… codes only.
    // Flip to "new" once the site ships the SE27 alias map, or every QR links to a 404.
    urlCodeMode: QS.get("urlcode") || window.STUDIO_URL_CODE_MODE || "legacy",
    siteBase: "https://sierra-estates.net/u/",
    phone: "+20 113 389 2192",
    facebook: "https://www.facebook.com/profile.php?id=61566075699031",
    whatsappChannel: "https://whatsapp.com/channel/0029VbBLhcR2ER6bGJ2HXV41",
    whatsappGroup: "https://chat.whatsapp.com/D6AExC2APpoArzhYkmns5i",
    testUnits: ["SE-RNT-NEW-F3BE00", "SE-RNT-NEW-919F00", "SE-RNT-NEW-8D3545", "SE-RNT-PAL-65A446"],
    photoTarget: 6
  };
  var BARE = QS.get("bare") === "1";

  // ---------- helpers ----------
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? "" : s); };
  var EMOJI = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}\u{200D}\u{2190}-\u{21FF}\u{25A0}-\u{25FF}]/gu;
  // Egyptian mobiles, with or without country code, spaces or dashes.
  var PHONE_RE = /(?:\+?20[\s-]?)?0?1[0125][\s-]?\d{4}[\s-]?\d{4}/g;

  function scrubPhones(text) {
    var hits = 0;
    var out = String(text == null ? "" : text).replace(PHONE_RE, function () { hits++; return "•••"; });
    return { text: out, hits: hits };
  }
  function stripEmoji(s) { return String(s || "").replace(EMOJI, " ").replace(/\s+/g, " ").trim(); }

  function fmtMoney(n) {
    if (!n && n !== 0) return "غير متاح";
    return Number(n).toLocaleString("en-US") + " ج.م";
  }

  function detectType(desc) {
    var d = String(desc || "");
    var map = [
      [/بنتهاوس/, "بنتهاوس"], [/دوبلكس/, "دوبلكس"], [/تاون\s?هاوس|توين\s?هاوس/, "تاون هاوس"],
      [/شاليه|شاليهات/, "شاليه"], [/فيلا|فيلات/, "فيلا"], [/أرض|ارض|قطعة أرض|قطعه ارض/, "أرض"],
      [/مكتب|إداري|ادارى/, "مكتب"], [/محل|تجاري|تجارى/, "محل"], [/استوديو|ستوديو/, "استوديو"],
      [/شقة|شقق|شقه/, "شقة"]
    ];
    for (var i = 0; i < map.length; i++) if (map[i][0].test(d)) return map[i][1];
    return "";
  }

  function extractHighlights(desc, max) {
    // The sheet appends provenance to the ad copy ("| Src: <group>"). That is not copy.
    var clean = String(desc || "").split(/\|\s*Src:/i)[0];
    // Split on emoji runs first: this copy is written as emoji-led lines, and
    // splitting after stripping emoji glues unrelated fragments together.
    var chunks = clean.split(EMOJI).flatMap(function (part) {
      return part.split(/[،؛]+|\s-\s/);
    }).map(function (s) { return s.replace(/[()\[\]]/g, " ").replace(/\s+/g, " ").trim(); });
    var picked = [];
    for (var i = 0; i < chunks.length && picked.length < (max || 3); i++) {
      var s = chunks[i].replace(/^[\s\-–•:،,.]+/, "").trim();
      if (s.length < 18 || s.length > 125) continue;
      if (s.split(/\s+/).length < 3) continue;
      if (/^(Src|Column\s*\d+)/i.test(s)) continue;
      if (/^(السلام عليكم|بسم الله|صباح الخير|مساء الخير|تحياتي|اهلا)/.test(s)) continue;
      if (/^[\d\s.,،]+$/.test(s)) continue;
      if (picked.indexOf(s) >= 0) continue;
      picked.push(s);
    }
    // Last resort: the copy is one long paragraph with no separators at all.
    if (!picked.length) {
      var words = clean.replace(/\s+/g, " ").trim().split(" ");
      var line = "";
      for (var w = 0; w < words.length && picked.length < (max || 3); w++) {
        if ((line + " " + words[w]).trim().length > 95) {
          if (line.length >= 18) picked.push(line.trim());
          line = words[w];
        } else line = (line + " " + words[w]).trim();
      }
      if (line.length >= 18 && picked.length < (max || 3)) picked.push(line.trim());
    }
    return picked;
  }

  var AVAILABILITY_AR = { Available: "متاح", "Not Available": "مش متاح", Sold: "متباع", Rented: "متأجر" };
  function arabicAvailability(v) {
    var s = String(v || "").trim();
    return AVAILABILITY_AR[s] || s;
  }

  // ---------- state ----------
  var state = {
    theme: QS.get("theme") || "light",
    layout: QS.get("layout") || "whatsapp",
    unit: null,
    derived: null,
    photos: [],
    fields: {
      title: "", type: "", deal: "R", compound: "", price: "", area: "",
      beds: "", baths: "", finishing: "", floor: "", highlights: []
    },
    meta: { source: "", row: null, fetchedAt: "", redacted: [] },
    codeInfo: null,
    scrubbed: 0,
    health: { kingMaster: false, r2: false, mode: "?" }
  };

  // ---------- api ----------
  function api(path, opts) {
    return fetch(CFG.apiBase + path, opts).then(function (r) {
      if (!r.ok) throw new Error("HTTP " + r.status);
      return r.json();
    });
  }

  function checkHealth() {
    return api("/api/brochure/health").then(function (h) {
      state.health = h;
      if (h.compoundMap) window.__COMPOUND_MAP__ = h.compoundMap;
      paintStatus();
    }).catch(function () {
      state.health = { kingMaster: false, r2: false, mode: "offline" };
      paintStatus();
    });
  }

  function paintStatus() {
    var km = $("km-status");
    if (km) {
      km.textContent = state.health.kingMaster ? "متصل" : "غير متصل";
      km.className = "border rounded-full px-2 py-0.5 text-[10px] font-bold " + (state.health.kingMaster ? "chip-ok" : "chip-warn");
    }
    var line = $("status-line");
    if (line) {
      line.textContent =
        "BEST DECISIONS, AI-DRIVEN. • King Master: " + (state.health.kingMaster ? "متصل" : "غير متصل") +
        " • R2: " + (state.health.r2 ? "جاهز" : "غير جاهز") +
        " • " + (state.health.mode === "worker" ? "production" : state.health.mode);
    }
  }

  function loadUnit(code) {
    if (!code) return;
    toast("بنحمّل من King Master…");
    api("/api/brochure/unit?code=" + encodeURIComponent(code)).then(function (res) {
      if (!res || !res.ok) throw new Error((res && res.error) || "مش لاقي الوحدة");
      applyUnit(res);
      toast("تم تحميل " + code);
    }).catch(function (e) {
      toast("فشل التحميل: " + e.message);
    });
  }

  function applyUnit(res) {
    state.unit = res.unit;
    state.meta = res.meta || {};
    state.codeInfo = res.code || null;
    var u = res.unit;
    var priceNum = UnitCode.parsePrice(u.price);
    var rooms = UnitCode.parseRooms(u.bedrooms);
    var furnLabel = { U: "غير مفروش", S: "نصف مفروش", K: "مطبخ", F: "مفروش" }[UnitCode.normalizeFurnishing(u.furnishing)] || "";

    state.fields = {
      type: detectType(u.description),
      deal: UnitCode.normalizeDeal(u.dealType) || "R",
      compound: u.compound || "",
      price: priceNum ? fmtMoney(priceNum) : (u.price || ""),
      area: (u.area && Number(u.area) > 0) ? Number(u.area) + " م²" : "",
      beds: rooms === null ? "" : (rooms === 0 ? (/(استوديو|ستوديو|studio)/i.test(u.description) ? "استوديو" : "") : arabicRooms(String(rooms))),
      baths: (u.bathrooms && Number(u.bathrooms) > 0) ? Number(u.bathrooms) + " حمام" : "",
      finishing: u.finishing && !/^not specified$/i.test(u.finishing) ? u.finishing : "",
      floor: u.floor && !/^not specified$/i.test(u.floor) ? u.floor : arabicAvailability(u.availability),
      highlights: extractHighlights(u.description, 3),
      title: ""
    };
    state.fields.title = composeTitle();
    state.photos = (u.photos || []).slice(0, CFG.photoTarget).map(function (url) { return { url: url, key: null, status: "remote" }; });
    while (state.photos.length < CFG.photoTarget) state.photos.push(null);
    // ?demo=1 fills the six slots with the template's own sample photos so the
    // layout can be judged before real photos exist. It is labelled on the sheet.
    if (QS.get("demo") === "1") {
      var demo = ["./assets/photo-1.webp", "./assets/photo-2.webp", "./assets/photo-3.webp"];
      state.photos = new Array(CFG.photoTarget).fill(null).map(function (_, i) { return { url: demo[i % 3], key: null, status: "demo" }; });
    }
    redrive();
    syncInputs();
    render();
    $("km-input").value = u.oldCode || "";
  }

  function composeTitle() {
    var f = state.fields;
    var fem = /^(شقة|فيلا|أرض|قطعة)$/.test(f.type || "");
    var furn = state.unit ? UnitCode.normalizeFurnishing(state.unit.furnishing) : null;
    var bits = [];
    if (f.type) bits.push(f.type);
    if (f.beds === "استوديو") bits.push("استوديو");
    else if (f.beds) bits.push(arabicRooms(f.beds));
    if (furn === "F") bits.push(fem ? "مفروشة" : "مفروش");
    else if (furn === "S") bits.push(fem ? "نصف مفروشة" : "نصف مفروش");
    else if (furn === "U") bits.push(fem ? "غير مفروشة" : "غير مفروش");
    var head = bits.filter(Boolean).join(" ");
    var where = (f.compound || "").split("—")[0].trim();
    var dealWord = f.deal === "S" ? "للبيع" : "للإيجار";
    return (head ? head + " " : "") + dealWord + (where ? " — " + where : "");
  }

  // The rooms field is shown in words ("غرفتين"), so the code engine needs to read
  // the same field the operator edits. Studio counts as 0 by the 2027 rule.
  function parseRoomsField(txt) {
    var t = String(txt || "").trim();
    if (!t) return "";
    if (/استوديو|ستوديو|studio/i.test(t)) return "0";
    var m = t.match(/\d+/);
    if (m) return m[0];
    if (/غرفتين|غرفتان/.test(t)) return "2";
    if (/^غرفة$/.test(t)) return "1";
    return "";
  }

  // "2 غرف" -> "غرفتين" so the Arabic reads like Arabic.
  function arabicRooms(txt) {
    var m = String(txt).match(/\d+/);
    if (!m) return txt;
    var n = parseInt(m[0], 10);
    if (n === 1) return "غرفة";
    if (n === 2) return "غرفتين";
    if (n >= 3 && n <= 10) return n + " غرف";
    return n + " غرفة";
  }

  function sanityIssues() {
    var u = state.unit || {};
    var f = state.fields;
    var d = String(u.description || "");
    var out = [];
    if (f.deal === "R" && /(للبيع|للبع|للتنازل|فرصة بيع)/.test(d))
      out.push({ level: "warn", message: "الوصف بيقول بيع والشيت مكتوب فيه إيجار. راجع نوع العملية قبل أي كود." });
    if (f.deal === "S" && /(للإيجار|للايجار|لليجار|إيجار)/.test(d))
      out.push({ level: "warn", message: "الوصف بيقول إيجار والشيت مكتوب فيه بيع." });
    if (!f.area) out.push({ level: "warn", message: "المساحة مش متسجلة في الشيت." });
    if (/^(0|)$/.test(String(u.area || "")) && /(أرض|ارض|قطعة|فدان|متر مربع|م2)/.test(d))
      out.push({ level: "warn", message: "الوصف بيوصف أرض/مساحة كبيرة: الكود الحالي مالوش سيجمنت لنوع العقار." });
    return out;
  }

  // Recompute the 2027 code from the current field values.
  // The server owns the sequence registry; the browser only needs this unit's
  // recorded number plus the numbers already taken in its group.
  function redrive() {
    var f = state.fields;
    var unit = state.unit || {};
    var ci = state.codeInfo || {};
    var compoundMap = window.__COMPOUND_MAP__ || {};
    var registry = { byOldCode: {}, usedByGroup: {} };
    if (unit.oldCode && ci.group && ci.seq) {
      registry.byOldCode[unit.oldCode] = { group: ci.group, seq: ci.seq };
    }
    if (ci.group && ci.usedSeqs) registry.usedByGroup[ci.group] = ci.usedSeqs;
    var priceNum = UnitCode.parsePrice(String(f.price).replace(/[^\d.,MK]/gi, "")) || UnitCode.parsePrice(f.price);
    var beds = parseRoomsField(f.beds);
    state.derived = UnitCode.deriveCode(
      {
        oldCode: unit.oldCode || "",
        dealType: f.deal === "S" ? "Sale" : "Rent",
        compound: f.compound,
        compoundToken: unit.compoundToken || "",
        price: priceNum == null ? "" : String(priceNum),
        bedrooms: beds,
        furnishing: unit.furnishing || "",
        description: (unit.description || "") + " " + (f.beds === "استوديو" ? "استوديو" : "")
      },
      { compoundMap: compoundMap, registry: registry }
    );
  }

  // ---------- caption ----------
  function publicUrlCode() {
    var d = state.derived;
    if (CFG.urlCodeMode === "new" && d && d.code) return d.code;
    return (state.unit && state.unit.oldCode) || (d && d.code) || "UNIT";
  }

  function buildCaption() {
    var f = state.fields;
    var d = state.derived || {};
    var code = d.code || d.provisional || "—";
    var bullets = (f.highlights || []).filter(Boolean).map(function (h) { return "▪️ " + h; }).join("\n");
    var url = CFG.siteBase + encodeURIComponent(publicUrlCode());
    var dealWord = f.deal === "S" ? "للبيع" : "للإيجار";
    var lines = [
      "✨ " + dealWord + " | " + f.compound,
      "🏡 " + f.title,
      "",
      "📐 المساحة: " + (f.area || "غير محددة"),
      "🛏️ الغرف: " + (f.beds || "غير محددة") + " | 🚿 الحمامات: " + (f.baths || "غير محددة"),
      "🎨 التشطيب: " + (f.finishing || "غير محدد") + " | 📍 " + (f.floor || "—"),
      "💰 السعر: " + (/\d/.test(String(f.price || "")) ? f.price : "يحدد مع المالك"),
      "🔖 كود الوحدة: " + code,
      "",
      bullets,
      "",
      "📸 كل الصور والتفاصيل على موقعنا:",
      url,
      "",
      "📞 للتواصل والمعاينة (أحمد فوزي — Sierra Estates):",
      "واتساب / اتصال: " + CFG.phone,
      "📢 قناتنا الرسمية على واتساب: " + CFG.whatsappChannel,
      "💬 جروب العروض الحصرية: " + CFG.whatsappGroup,
      "🔵 صفحتنا على فيسبوك: " + CFG.facebook,
      "",
      "SIERRA ESTATES — BEST DECISIONS, AI-DRIVEN."
    ];
    var out = lines.join("\n");
    var s = scrubPhones(out);
    state.scrubbed = s.hits;
    return s.text;
  }

  function buildPayload() {
    var f = state.fields;
    var d = state.derived || {};
    return {
      templateVersion: "sierra-brochure-v3.0",
      generatedAt: new Date().toISOString(),
      source: { system: "King Master", sheet: "Master_Inventory", row: state.meta.row, legacyCode: state.unit ? state.unit.oldCode : null },
      theme: state.theme,
      layout: state.layout,
      brand: {
        name: "Sierra Estates",
        slogan: "BEST DECISIONS, AI-DRIVEN.",
        advisor: "Ahmed Fawzy",
        publicPhone: CFG.phone,
        website: "https://sierra-estates.net",
        channels: { facebook: CFG.facebook, whatsappChannel: CFG.whatsappChannel, whatsappGroup: CFG.whatsappGroup }
      },
      unit: {
        code2027: d.code || null,
        codeProvisional: d.code ? null : d.provisional,
        codeSegments: (d.segments || []).map(function (s) { return { key: s.key, value: s.value }; }),
        dealType: f.deal,
        compound: f.compound,
        propertyType: f.type,
        title: f.title,
        price: f.price,
        area: f.area,
        bedrooms: f.beds,
        bathrooms: f.baths,
        finishing: f.finishing,
        floor: f.floor,
        highlights: (f.highlights || []).filter(Boolean),
        publicUrl: CFG.siteBase + encodeURIComponent(publicUrlCode())
      },
      photos: state.photos.filter(Boolean).map(function (p, i) { return { slot: i + 1, url: p.url, key: p.key || null }; }),
      readiness: { photos: state.photos.filter(Boolean).length, photosRequired: CFG.photoTarget, codeComplete: !!d.code }
    };
  }

  // ---------- render ----------
  function render() {
    var root = $("brochure-root");
    root.setAttribute("data-theme", state.theme);
    root.classList.toggle("is-empty-hero", state.photos.filter(Boolean).length === 0);
    var demoTag = $("demo-tag");
    if (demoTag) demoTag.classList.toggle("hidden", QS.get("demo") !== "1");
    root.classList.toggle("layout-whatsapp", state.layout === "whatsapp");
    root.classList.toggle("layout-a4", state.layout === "a4");

    var logoMap = { light: "./assets/logo-light.webp", dark: "./assets/logo-dark.webp", vip: "./assets/logo-vip.webp" };
    $("brand-logo-img").src = logoMap[state.theme] || logoMap.light;
    $("badge-vip").classList.toggle("hidden", state.theme !== "vip");
    // Emerald is the parent-group endorsement: VIP only. It used to ride along on
    // every A4 page, which put a high-end mark on ordinary rentals.
    $("emerald-bar").classList.toggle("hidden", state.theme !== "vip");

    var f = state.fields;
    var d = state.derived || { segments: [] };
    var caption = buildCaption();

    $("out-code").textContent = d.code || d.provisional || "—";
    $("out-deal-badge").textContent = f.deal === "S" ? "للبيع" : "للإيجار";
    $("out-compound").textContent = f.compound || "—";
    $("out-title").textContent = f.title || "—";
    $("out-price").textContent = f.price || "غير متاح";
    $("out-area").textContent = f.area || "غير محددة";
    $("out-beds").textContent = f.beds || "غير محدد";
    $("out-baths").textContent = f.baths || "غير محدد";
    $("out-finishing").textContent = f.finishing || "غير محدد";
    $("out-floor").textContent = f.floor || "—";
    $("out-url").textContent = CFG.siteBase.replace("https://", "") + publicUrlCode();

    // photo slots
    var hero = $("hero-slot");
    hero.innerHTML = "";
    var p0 = state.photos[0];
    if (p0) { var im = document.createElement("img"); im.src = p0.url; im.alt = "صورة الوحدة 1"; hero.appendChild(im); hero.classList.remove("is-empty"); }
    else { hero.classList.add("is-empty"); hero.setAttribute("data-slot", "1"); }

    var strip = $("gallery-strip");
    strip.innerHTML = "";
    for (var i = 1; i < CFG.photoTarget; i++) {
      var cell = document.createElement("div");
      cell.className = "photo-slot rounded-xl aspect-square";
      var p = state.photos[i];
      if (p) { var im2 = document.createElement("img"); im2.src = p.url; im2.alt = "صورة الوحدة " + (i + 1); cell.appendChild(im2); }
      else { cell.classList.add("is-empty"); cell.setAttribute("data-slot", String(i + 1)); }
      strip.appendChild(cell);
    }

    // highlights
    var ul = $("out-highlights");
    ul.innerHTML = "";
    if (!(f.highlights || []).filter(Boolean).length) {
      var none = document.createElement("li");
      none.className = "text-[11px] b-muted";
      none.textContent = "مفيش مميزات مستخرجة من الوصف — اكتبها في الخانة.";
      ul.appendChild(none);
    }
    (f.highlights || []).filter(Boolean).forEach(function (item) {
      var li = document.createElement("li");
      li.className = "flex items-start gap-2";
      var dot = document.createElement("span");
      dot.className = "w-1.5 h-1.5 rounded-full b-bg-gold mt-2 shrink-0";
      var tx = document.createElement("span");
      tx.textContent = item;
      li.appendChild(dot); li.appendChild(tx); ul.appendChild(li);
    });

    // QR — real, encodes the unit URL
    renderQr();

    // derived code panel
    var seg = $("code-segments");
    seg.innerHTML = "";
    (d.segments || []).forEach(function (s) {
      var el = document.createElement("div");
      el.className = "seg";
      var lab = document.createElement("div");
      lab.className = "text-[9px] text-slate-500 mb-0.5";
      lab.textContent = s.label;
      var val = document.createElement("div");
      val.className = "seg-val " + (String(s.value).indexOf("?") >= 0 || String(s.value).indexOf("-") === 0 ? "text-red-600" : "text-[#004274]");
      val.textContent = s.value;
      var note = document.createElement("div");
      note.className = "text-[8px] text-slate-400 mt-0.5 leading-tight";
      note.textContent = s.note;
      el.appendChild(lab); el.appendChild(val); el.appendChild(note);
      seg.appendChild(el);
    });
    $("code-final").textContent = d.code || d.provisional || "—";
    $("code-final").className = "font-en font-black text-sm " + (d.code ? "text-emerald-700" : "text-red-600");

    var iss = $("code-issues");
    iss.innerHTML = "";
    var all = (d.issues || []).concat(sanityIssues());
    all.forEach(function (it) {
      var li = document.createElement("li");
      li.className = "border rounded-lg px-2 py-1 " + (it.level === "warn" ? "chip-warn" : "chip-bad");
      li.textContent = it.message;
      iss.appendChild(li);
    });
    if (!all.length) {
      var ok = document.createElement("li");
      ok.className = "chip-ok border rounded-lg px-2 py-1";
      ok.textContent = "الكود مكتمل ومطابق لخطة 2027.";
      iss.appendChild(ok);
    }

    // photos panel
    var pc = state.photos.filter(Boolean).length;
    var pcount = $("photo-count");
    pcount.textContent = pc + " / " + CFG.photoTarget;
    pcount.className = "border rounded-full px-2 py-0.5 text-[10px] font-bold font-en " + (pc >= CFG.photoTarget ? "chip-ok" : "chip-bad");
    var grid = $("photo-grid");
    grid.innerHTML = "";
    for (var k = 0; k < CFG.photoTarget; k++) {
      var box = document.createElement("div");
      box.className = "photo-slot rounded-lg aspect-square";
      var ph = state.photos[k];
      if (ph) {
        var img = document.createElement("img"); img.src = ph.url; box.appendChild(img);
        var rm = document.createElement("button");
        rm.type = "button";
        rm.textContent = "×";
        rm.className = "absolute top-0.5 left-0.5 w-4 h-4 rounded-full bg-black/60 text-white text-[10px] leading-none";
        (function (idx) { rm.addEventListener("click", function () { state.photos[idx] = null; render(); }); })(k);
        box.appendChild(rm);
      } else { box.classList.add("is-empty"); box.setAttribute("data-slot", String(k + 1)); }
      grid.appendChild(box);
    }

    // caption + privacy
    $("caption-preview").textContent = caption;
    var gateOk = pc >= CFG.photoTarget && !!d.code;
    var pl = $("privacy-lock");
    pl.className = "text-[11px] leading-relaxed rounded-xl p-2.5 " + (state.scrubbed ? "bg-amber-50 border border-amber-200 text-amber-800" : "bg-emerald-50 border border-emerald-200 text-emerald-800");
    var scrubbedTotal = (state.scrubbed || 0) + (state.meta.scrubbedNumbers || 0);
    pl.innerHTML = "<strong>قفل الخصوصية:</strong> " +
      (scrubbedTotal ? "تم حجب " + scrubbedTotal + " رقم في النص." : "مفيش أي رقم مالك في القالب أو الكابشن.") +
      " الظاهر بس " + CFG.phone + " و sierra-estates.net. حقول محجوبة من السيرفر: " +
      (state.meta.redacted && state.meta.redacted.length ? state.meta.redacted.join("، ") : "—");

    var overflow = state.layout === "a4" && root.scrollHeight > root.clientHeight + 2;
    if (overflow) {
      $("export-gate").textContent = "المحتوى أطول من صفحة A4 واحدة — قصّر المميزات قبل الطباعة.";
      $("export-gate").className = "text-[10px] leading-relaxed chip-warn border rounded-lg px-2 py-1";
      return;
    }
    $("export-gate").className = "text-[10px] text-slate-500 leading-relaxed";
    $("export-gate").textContent = gateOk
      ? "جاهز للتصدير: الكود مكتمل و" + CFG.photoTarget + " صور على R2."
      : "مش جاهز للنشر: " + (pc < CFG.photoTarget ? "ناقص " + (CFG.photoTarget - pc) + " صورة. " : "") + (d.code ? "" : "الكود ناقص بيانات.");

    document.title = "Brochure Studio — " + (state.unit ? state.unit.oldCode : "v3.0");
    if (QS.get("diag") === "1") {
      document.title += " H=" + Math.round(root.getBoundingClientRect().height) +
        " W=" + Math.round(root.getBoundingClientRect().width) +
        " PH=" + Math.round(state.photos.filter(Boolean).length);
    }
  }

  function renderQr() {
    var box = $("qr-box");
    if (!box) return;
    box.innerHTML = "";
    try {
      if (typeof qrcode !== "function") throw new Error("qr lib missing");
      var url = CFG.siteBase + encodeURIComponent(publicUrlCode());
      var qr = qrcode(0, "M");
      qr.addData(url);
      qr.make();
      box.innerHTML = qr.createSvgTag({ cellSize: 3, margin: 0, scalable: true });
      var svg = box.querySelector("svg");
      if (svg) { svg.setAttribute("class", "w-full h-full text-[#004274]"); svg.setAttribute("aria-label", "QR " + url); }
    } catch (e) {
      // No fake QR: hide the block instead of showing a decorative pattern that goes nowhere.
      box.parentElement.style.display = "none";
    }
  }

  function syncInputs() {
    var f = state.fields;
    $("inp-title").value = f.title;
    $("inp-type").value = f.type;
    $("inp-deal").value = f.deal;
    $("inp-compound").value = f.compound;
    $("inp-price").value = f.price;
    $("inp-area").value = f.area;
    $("inp-beds").value = f.beds;
    $("inp-baths").value = f.baths;
    $("inp-finishing").value = f.finishing;
    $("inp-floor").value = f.floor;
    $("inp-highlights").value = (f.highlights || []).join("\n");
  }

  var toastTimer = null;
  function toast(msg) {
    var t = $("toast");
    if (!t) return;
    t.textContent = msg;
    t.classList.remove("opacity-0"); t.classList.add("opacity-100");
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.classList.remove("opacity-100"); t.classList.add("opacity-0"); }, 2400);
  }

  function copyText(text, msg) {
    var done = function () { toast(msg); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(text).then(done).catch(fallback);
    else fallback();
    function fallback() {
      var ta = document.createElement("textarea");
      ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
      document.body.appendChild(ta); ta.select();
      try { document.execCommand("copy"); done(); } catch (e) {}
      document.body.removeChild(ta);
    }
  }

  // ---------- photo upload (R2) ----------
  function uploadFiles(files) {
    var free = CFG.photoTarget - state.photos.filter(Boolean).length;
    if (free <= 0) { toast("الستة أماكن مليانة. امسح صورة الأول."); return; }
    var list = Array.prototype.slice.call(files).slice(0, free);
    var code = (state.derived && state.derived.code) || (state.unit && state.unit.oldCode) || "draft";
    toast("بنرفع " + list.length + " صورة على R2…");
    list.reduce(function (chain, file) {
      return chain.then(function () {
        var fd = new FormData();
        fd.append("code", code);
        fd.append("file", file);
        return api("/api/brochure/photo", { method: "POST", body: fd }).then(function (res) {
          if (!res || !res.ok) throw new Error((res && res.error) || "رفع فاشل");
          var idx = state.photos.indexOf(null);
          if (idx >= 0) state.photos[idx] = { url: res.url, key: res.key, status: "r2" };
          render();
        });
      });
    }, Promise.resolve()).then(function () {
      toast("تم الرفع على R2");
    }).catch(function (e) {
      toast("الرفع فشل: " + e.message);
    });
  }

  // ---------- events ----------
  function bind() {
    $("btn-theme-light").addEventListener("click", function () { state.theme = "light"; render(); });
    $("btn-theme-dark").addEventListener("click", function () { state.theme = "dark"; render(); });
    $("btn-theme-vip").addEventListener("click", function () { state.theme = "vip"; render(); });
    $("btn-layout-whatsapp").addEventListener("click", function () { state.layout = "whatsapp"; render(); });
    $("btn-layout-a4").addEventListener("click", function () { state.layout = "a4"; render(); });
    $("btn-print").addEventListener("click", function () { window.print(); });

    $("km-load").addEventListener("click", function () { loadUnit($("km-input").value.trim()); });
    $("km-input").addEventListener("keydown", function (e) { if (e.key === "Enter") loadUnit(e.target.value.trim()); });

    var chips = $("km-chips");
    CFG.testUnits.forEach(function (c) {
      var b = document.createElement("button");
      b.type = "button";
      b.textContent = c.replace("SE-RNT-", "");
      b.className = "px-2 py-0.5 rounded-md border border-slate-300 text-[10px] font-en font-bold text-slate-600 hover:bg-slate-50";
      b.addEventListener("click", function () { $("km-input").value = c; loadUnit(c); });
      chips.appendChild(b);
    });

    var map = [
      ["inp-title", "title"], ["inp-type", "type"], ["inp-compound", "compound"],
      ["inp-price", "price"], ["inp-area", "area"], ["inp-beds", "beds"],
      ["inp-baths", "baths"], ["inp-finishing", "finishing"], ["inp-floor", "floor"]
    ];
    map.forEach(function (pair) {
      $(pair[0]).addEventListener("input", function (e) {
        state.fields[pair[1]] = e.target.value;
        redrive(); render();
      });
    });
    $("inp-deal").addEventListener("change", function (e) {
      state.fields.deal = e.target.value;
      redrive(); render();
    });
    $("inp-highlights").addEventListener("input", function (e) {
      state.fields.highlights = e.target.value.split("\n");
      render();
    });

    $("photo-add").addEventListener("click", function () { $("photo-input").click(); });
    $("photo-input").addEventListener("change", function (e) {
      if (e.target.files && e.target.files.length) uploadFiles(e.target.files);
      e.target.value = "";
    });
    $("photo-clear").addEventListener("click", function () {
      state.photos = new Array(CFG.photoTarget).fill(null);
      render();
    });

    $("btn-copy-caption").addEventListener("click", function () { copyText(buildCaption(), "تم نسخ الكابشن (مسودة)"); });
    $("btn-copy-json").addEventListener("click", function () {
      copyText(JSON.stringify(buildPayload(), null, 2), "تم نسخ JSON");
    });
  }

  // ---------- boot ----------
  function boot() {
    if (BARE) document.body.classList.add("bare-mode");
    document.body.classList.toggle("is-demo", QS.get("demo") === "1");
    bind();
    window.__STUDIO_READY__ = false;
    var code = QS.get("code");
    checkHealth().then(function () {
      if (code) loadUnit(code);
      else render();
    });
    // The renderer waits for this flag instead of guessing.
    var obs = setInterval(function () {
      if (state.unit || (!code && state.derived)) { window.__STUDIO_READY__ = true; clearInterval(obs); }
    }, 100);
    setTimeout(function () { window.__STUDIO_READY__ = true; }, 8000);
  }

  document.addEventListener("DOMContentLoaded", boot);
})();
