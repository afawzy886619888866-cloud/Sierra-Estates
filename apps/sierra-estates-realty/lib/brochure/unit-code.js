/* Sierra Estates — unit code engine (2027 scheme)
 * SE27{R|S}-{COMPOUND}-{ROOMS}{FURN}-{PRICE}-{SEQ}
 * Example: SE27R-MI-3F-35K-01
 *
 * Runs unchanged in the browser, in Node and in a Cloudflare Worker.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.UnitCode = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  // Furnishing states, in the order the owner fixed for 2027.
  var FURNISHING = [
    { letter: "U", label: "غير مفروش", test: [/^unfurnished$/i, /^not furnished$/i, /^no furnish/i, /^غير مفروش$/, /^بدون فرش$/, /^فاضل/] },
    { letter: "S", label: "نصف مفروش", test: [/^semi[- ]?furnished$/i, /^half[- ]?furnished$/i, /^نصف مفروش$/, /^سيمي/] },
    { letter: "K", label: "مطبخ", test: [/^kitchen$/i, /^kitchen only$/i, /^مطبخ$/] },
    { letter: "F", label: "مفروش", test: [/^furnished$/i, /^full(y)? furnished$/i, /^مفروش$/, /^مفروشة$/] }
  ];

  var DEAL_RENT = [/^rent$/i, /^rental$/i, /^إيجار$/, /^ايجار$/, /^للإيجار$/];
  var DEAL_SALE = [/^resale$/i, /^sale$/i, /^sell$/i, /^بيع$/, /^للبيع$/, /^resale\s*[-–]/i];

  function str(v) {
    return v === null || v === undefined ? "" : String(v).trim();
  }

  /** "45,000 EGP" -> 45000 ; "Ask Owner" -> null ; "8.5M" -> 8500000 */
  function parsePrice(raw) {
    var s = str(raw).replace(/\u00a0/g, " ");
    if (!s) return null;
    var m = s.replace(/,/g, "").match(/(\d+(?:\.\d+)?)\s*(m|k|million|thousand|مليون|ألف|الف)?/i);
    if (!m) return null;
    var n = parseFloat(m[1]);
    if (!isFinite(n) || n <= 0) return null;
    var unit = (m[2] || "").toLowerCase();
    if (unit === "m" || unit === "million" || unit === "مليون") n *= 1e6;
    else if (unit === "k" || unit === "thousand" || unit === "ألف" || unit === "الف") n *= 1e3;
    // A bare number under 1,000 in a price column is a data error, not a price.
    if (n < 1000) return null;
    return Math.round(n);
  }

  /** 45000 -> "45K" ; 8500000 -> "8.5M" ; 13388000 -> "13.39M" */
  function compactPrice(n) {
    if (!isFinite(n) || n <= 0) return null;
    function trim(x, dp) {
      var s = x.toFixed(dp);
      if (s.indexOf(".") >= 0) s = s.replace(/0+$/, "").replace(/\.$/, "");
      return s;
    }
    if (n >= 1e6) return trim(n / 1e6, 2) + "M";
    if (n >= 1e3) return trim(n / 1e3, 1) + "K";
    return String(Math.round(n));
  }

  function normalizeFurnishing(raw) {
    var s = str(raw).replace(/\s+/g, " ");
    if (!s) return null;
    for (var i = 0; i < FURNISHING.length; i++) {
      for (var j = 0; j < FURNISHING[i].test.length; j++) {
        if (FURNISHING[i].test[j].test(s)) return FURNISHING[i].letter;
      }
    }
    return null;
  }

  function normalizeDeal(raw) {
    var s = str(raw);
    if (!s) return null;
    for (var i = 0; i < DEAL_RENT.length; i++) if (DEAL_RENT[i].test(s)) return "R";
    for (var k = 0; k < DEAL_SALE.length; k++) if (DEAL_SALE[k].test(s)) return "S";
    if (/vip/i.test(s) && /بيع|sale/i.test(s)) return "S";
    return null;
  }

  function parseRooms(raw) {
    var m = str(raw).match(/\d+/);
    if (!m) return null;
    var n = parseInt(m[0], 10);
    return isFinite(n) ? n : null;
  }

  var STUDIO_EVIDENCE = /(استوديو|ستوديو|studio)/i;

  /**
   * Derive the 2027 code for one King Master row.
   * @param {object} unit   normalised row (compound, dealType, price, bedrooms, furnishing, description, oldCode)
   * @param {object} opts   { compoundMap, registry }
   * @returns {{code:string|null, segments:Array, issues:Array, ok:boolean}}
   */
  function deriveCode(unit, opts) {
    opts = opts || {};
    var compoundMap = opts.compoundMap || {};
    var registry = opts.registry || { byOldCode: {} };
    var issues = [];
    var segments = [];

    // 1. Prefix
    var deal = normalizeDeal(unit.dealType);
    if (!deal) {
      issues.push({ field: "dealType", level: "block", message: "نوع العملية غير معروف: «" + str(unit.dealType) + "»" });
    }
    segments.push({
      key: "prefix",
      label: "البادئة",
      value: deal ? "SE27" + deal : "SE27?",
      note: deal === "R" ? "إيجار" : deal === "S" ? "بيع" : "غير محدد"
    });

    // 2. Compound
    var compoundRaw = str(unit.compound);
    var token = compoundMap[compoundRaw] || (unit.compoundToken ? str(unit.compoundToken) : null);
    if (!token) {
      issues.push({
        field: "compound",
        level: "block",
        message: "لا يوجد اختصار كمبوند لـ «" + compoundRaw + "». محتاج يتسجل مرة واحدة في خريطة الكمبوندات."
      });
    }
    segments.push({ key: "compound", label: "الكمبوند", value: token || "??", note: compoundRaw });

    // 3. Rooms + furnishing
    var rooms = parseRooms(unit.bedrooms);
    var studio = false;
    if (rooms === 0) {
      // 0 means "studio" by the 2027 rule, but the sheet also uses 0 for "not filled in".
      // Only accept it as a studio when the description says so.
      if (STUDIO_EVIDENCE.test(str(unit.description))) {
        studio = true;
      } else {
        rooms = null;
        issues.push({
          field: "bedrooms",
          level: "block",
          message: "عدد الغرف 0 في الشيت، والوصف مش بيقول استوديو. الـ 0 في القاعدة معناه استوديو، فمش هنفترض."
        });
      }
    }
    if (rooms === null && !studio) {
      issues.push({
        field: "bedrooms",
        level: "block",
        message: "عدد الغرف مش متسجل في الشيت، والكود لازم رقم غرف (0 للاستوديو)."
      });
    }
    var furn = normalizeFurnishing(unit.furnishing);
    if (!furn) {
      issues.push({
        field: "furnishing",
        level: "block",
        message: "حالة الفرش «" + str(unit.furnishing) + "» مش من الأربعة (U / S / K / F)."
      });
    }
    var roomsVal = rooms === null ? "?" : String(rooms);
    segments.push({
      key: "rooms",
      label: "الغرف + الفرش",
      value: roomsVal + (furn || "?"),
      note: (studio ? "استوديو" : roomsVal + " غرف") + " • " + (furn ? furn + " " + labelForFurn(furn) : "فرش غير محدد")
    });

    // 4. Price
    var priceNum = parsePrice(unit.price);
    var priceTok = compactPrice(priceNum);
    if (!priceTok) {
      issues.push({ field: "price", level: "block", message: "السعر «" + str(unit.price) + "» مش رقم، فمفيش سيجمنت سعر." });
    }
    segments.push({ key: "price", label: "السعر", value: priceTok || "??", note: priceNum ? priceNum.toLocaleString("en-US") + " ج.م" : "غير متاح" });

    var codeWithoutSeq = ["SE27" + (deal || "?"), token || "??", roomsVal + (furn || "?"), priceTok || "??"].join("-");
    var blocked = issues.some(function (i) { return i.level === "block"; });
    var seq = null;
    if (!blocked) {
      seq = assignSeq(str(unit.oldCode), codeWithoutSeq, registry);
    }
    segments.push({
      key: "seq",
      label: "التسلسل",
      value: seq ? pad2(seq) : "--",
      note: seq ? "ثابت من السجل" : "بيتحدد أول ما البيانات تكتمل"
    });

    var code = blocked ? null : codeWithoutSeq + "-" + pad2(seq);
    return { code: code, provisional: codeWithoutSeq + "-??", seq: seq, segments: segments, issues: issues, ok: !blocked };
  }

  function labelForFurn(letter) {
    for (var i = 0; i < FURNISHING.length; i++) if (FURNISHING[i].letter === letter) return FURNISHING[i].label;
    return "";
  }

  function pad2(n) {
    return n < 10 ? "0" + n : String(n);
  }

  /** Stable sequence: reuse the number already recorded for this unit, else take the next free one in its group. */
  function assignSeq(oldCode, group, registry) {
    var byOld = (registry && registry.byOldCode) || {};
    var hit = oldCode && byOld[oldCode];
    if (hit && hit.group === group) return hit.seq;
    var used = {};
    Object.keys(byOld).forEach(function (k) {
      var e = byOld[k];
      if (e && e.group === group) used[e.seq] = true;
    });
    var seeded = (registry && registry.usedByGroup && registry.usedByGroup[group]) || [];
    seeded.forEach(function (n) { used[n] = true; });
    var s = 1;
    while (used[s]) s++;
    return s;
  }

  return {
    FURNISHING: FURNISHING,
    parsePrice: parsePrice,
    compactPrice: compactPrice,
    normalizeFurnishing: normalizeFurnishing,
    normalizeDeal: normalizeDeal,
    parseRooms: parseRooms,
    deriveCode: deriveCode,
    assignSeq: assignSeq,
    pad2: pad2
  };
});
