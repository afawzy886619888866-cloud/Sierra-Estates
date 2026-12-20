"use client";

import { useState } from "react";

const NAVY = "#0A1628";
const GOLD = "#C9A84C";
const GOLD_LIGHT = "#E0BF65";

/**
 * The careers film. It sits above the application form and never autoplays
 * until the visitor asks for it: the button opens a modal player, and the
 * portrait cut is served below 900px with the landscape one above it.
 * Both files ship in the app's own public/careers/ folder, so the page needs
 * no outside host and no permission to play.
 */
export default function CareersVideo() {
  const [open, setOpen] = useState(false);
  const [wide, setWide] = useState(false);

  function openVideo() {
    const isWide =
      typeof window !== "undefined" &&
      window.matchMedia("(min-width: 900px)").matches;
    setWide(isWide);
    setOpen(true);
  }

  return (
    <section
      dir="rtl"
      style={{ maxWidth: 960, margin: "0 auto", padding: "8px 16px 36px", textAlign: "center" }}
    >
      <button
        type="button"
        onClick={openVideo}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: 10,
          background: "linear-gradient(135deg," + GOLD + "," + GOLD_LIGHT + ")",
          color: NAVY,
          fontWeight: 700,
          fontSize: 17,
          fontFamily: "inherit",
          border: "none",
          borderRadius: 999,
          padding: "14px 30px",
          cursor: "pointer",
          boxShadow: "0 8px 24px rgba(201,168,76,.28)",
        }}
      >
        <span style={{ fontSize: 18, lineHeight: 1 }}>{"\u25B6"}</span>
        اتفرج على الفيديو
      </button>
      <p style={{ margin: "10px 0 0", fontSize: 14, color: "#6b7280" }}>
        دقيقة ونص تعرّفك على سيارا وفرص العمل عندنا
      </p>

      {open && (
        <div
          onClick={() => setOpen(false)}
          role="dialog"
          aria-modal="true"
          aria-label="فيديو الكاريرز"
          style={{
            position: "fixed",
            inset: 0,
            background: "rgba(4,10,20,.93)",
            zIndex: 9999,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{ position: "relative", width: "100%", maxWidth: wide ? 960 : 420 }}
          >
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="إغلاق"
              style={{
                position: "absolute",
                top: -42,
                left: 0,
                background: "transparent",
                border: "none",
                color: "#fff",
                fontSize: 30,
                lineHeight: 1,
                cursor: "pointer",
              }}
            >
              {"\u00D7"}
            </button>
            <video
              key={wide ? "h" : "v"}
              controls
              autoPlay
              playsInline
              poster={wide ? "/careers/careers-poster-wide.jpg" : "/careers/careers-poster.jpg"}
              style={{ width: "100%", borderRadius: 16, background: "#000", display: "block" }}
            >
              <source src={wide ? "/careers-media/careers-h.mp4" : "/careers-media/careers-v.mp4"} type="video/mp4" />
            </video>
            {/* Credits, under the film as the licences require. */}
            <div
              dir="ltr"
              style={{
                marginTop: 12,
                textAlign: "center",
                color: "#b9c0cc",
                fontSize: 11.5,
                lineHeight: 1.7,
              }}
            >
              <p style={{ margin: 0 }}>
                Inspired — Kevin MacLeod (incompetech.com), Licensed under Creative
                Commons: By Attribution 4.0
              </p>
              <p style={{ margin: 0, direction: "rtl" }}>
                التلاوة: المنشاوي، سورة طه ٢٥-٢٨، ويكيميديا كومنز، ملكية عامة.
              </p>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
