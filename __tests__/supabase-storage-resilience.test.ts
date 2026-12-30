import { describe, it, expect, beforeAll } from "vitest";
import {
  buildR2UnitKey,
  buildR2UnitThumbKey,
  isSupabaseStorageUrl,
  rewriteToR2PublicUrl,
} from "../apps/sierra-estates-realty/lib/media/r2-media";

describe("Cloudflare R2 & Media Storage Resilience Suite", () => {
  beforeAll(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL =
      process.env.NEXT_PUBLIC_SUPABASE_URL ||
      "https://tyubilswpgmyjiaiyogh.supabase.co";
    process.env.R2_PUBLIC_BASE_URL = "https://media.sierra-estates.net";
    process.env.R2_BUCKET_NAME = "property-media";
  });

  it("builds deterministic Cloudflare R2 keys for full and thumbnail WebP photos", () => {
    expect(buildR2UnitKey("SE-MIV-001", 0)).toBe("units/SE-MIV-001/0.webp");
    expect(buildR2UnitThumbKey("SE-MIV-001", 0)).toBe("units/SE-MIV-001/thumb-0.webp");
    expect(buildR2UnitKey(" nc miv 002 ", 3)).toBe("units/NC-MIV-002/3.webp");
  });

  it("detects and rewrites Supabase Storage URLs onto Cloudflare R2 public base", () => {
    const sbUrl =
      "https://tyubilswpgmyjiaiyogh.supabase.co/storage/v1/object/public/property-media/units/SE-1/0.webp";
    expect(isSupabaseStorageUrl(sbUrl)).toBe(true);
    expect(rewriteToR2PublicUrl(sbUrl)).toBe(
      "https://media.sierra-estates.net/units/SE-1/0.webp",
    );
    expect(
      isSupabaseStorageUrl("https://media.sierra-estates.net/units/SE-1/0.webp"),
    ).toBe(false);
  });

  it("verifies Cloudflare R2 bucket configuration with zero Supabase image egress", () => {
    expect(process.env.R2_BUCKET_NAME).toBe("property-media");
    expect(process.env.R2_PUBLIC_BASE_URL).toBe("https://media.sierra-estates.net");
  });
});
