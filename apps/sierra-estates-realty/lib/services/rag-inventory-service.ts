import { listRecords } from "@sierra-estates/db";
import { Unit } from "../models/schema";
import { GoogleSheetBridge } from "./GoogleSheetBridge";
import { captureZeroHitQuery } from "./rag-zero-hit-capture";
import { resolveLocation } from "../inventory/gazetteer";
import type { EligibleUnit } from "@/lib/whatsapp/hormuz/types";

/**
 * A listings row as the guard needs it. The context string above still carries
 * the human-readable block; these are the same rows in the shape
 * checkGrounded() reads, so every number in a reply can be traced to a row.
 */
function toEligibleUnit(u: Unit): EligibleUnit {
  const row = u as Unit & { bedrooms?: number | null; dealType?: string; deal_type?: string; slug?: string };
  return {
    id: String(row.id),
    code: String(row.id),
    compound: String(row.compound || row.location || ""),
    propertyType: String(row.propertyType || "").toLowerCase(),
    dealType: String(row.dealType || row.deal_type || "").toLowerCase() === "rent" ? "rent" : "sale",
    areaSqm: Number(row.area) || 0,
    price: Number(row.price) || 0,
    currency: "EGP",
    photos: ((row as { mediaUrls?: string[] }).mediaUrls ?? []).filter(Boolean),
    url: row.slug ? `https://sierra-estates.net/property/${row.slug}` : undefined,
    bedrooms: row.bedrooms ?? undefined,
    describable: true,
  };
}

export class RagInventoryService {
  /**
   * Performs a deterministic RAG query against the database master inventory,
   * falling back or augmenting with live Google Sheet inventory via GoogleSheetBridge.
   */
  static async getMatchedInventoryContext(
    budgetMax?: number,
    compound?: string,
    propertyType?: string
  ): Promise<{ context: string; units: EligibleUnit[] }> {
    const criteriaText = [compound, propertyType, budgetMax ? `budget ${budgetMax} EGP` : '']
      .filter(Boolean)
      .join(' ')
      .trim() || 'unspecified criteria';
    try {
      // Fetch a bounded page and filter in memory
      // ONLY rows that may be shown to a client. Until 22 Dec this read
      // `status = 'available'` alone, which handed the model REVIEW_REQUIRED
      // rows - no photo, placeholder price, not published - and then asked it
      // to quote them accurately. That is where the numbers that did not match
      // came from. This filter is the same one Hormuz uses
      // (lib/whatsapp/hormuz/gate.ts), so the path stays narrower than the pile
      // even when Hormuz is switched off.
      let units = await listRecords<Unit>("listings", {
        where: [
          { column: "status", value: "available" },
          { column: "publish_status", value: "PUBLISHABLE" },
        ],
        limit: 50,
      }).catch(() => [] as Unit[]);

      units = units.filter((u: any) => {
        // The database's own verdict, when the row carries it.
        if (u.publishGate && u.publishGate.eligible !== true) return false;
        if (u.publish_gate && u.publish_gate.eligible !== true) return false;
        // A price that cannot be quoted: zero, missing, or a placeholder.
        const price = Number(u.price);
        if (!Number.isFinite(price) || price <= 0) return false;
        if (price === 999 || price === 5000000) return false;
        return true;
      });

      // 1. Filter by Property Type (if strict)
      if (propertyType && propertyType.toLowerCase() !== 'any') {
        units = units.filter((u: Unit) => u.propertyType.toLowerCase() === propertyType.toLowerCase());
      }

      // 2. Filter by Compound (if specified and not 'any')
      if (compound && compound.toLowerCase() !== 'any') {
        const compoundLower = compound.toLowerCase();
        const preCompoundUnits = units;
        units = units.filter((u: Unit) =>
          (u.compound && u.compound.toLowerCase().includes(compoundLower)) ||
          (u.title && u.title.toLowerCase().includes(compoundLower)) ||
          (u.location && u.location.toLowerCase().includes(compoundLower))
        );

        // P1-B flywheel integration: canonical retry through the gazetteer —
        // dialect / Franco / misspelled aliases ('haid bark' → 'Hyde Park')
        // resolve to their canonical label before we declare a zero-hit.
        // Retry filters the PRE-compound list, not the already-empty result.
        if (units.length === 0) {
          const resolved = resolveLocation(compound);
          if (!resolved.approx) {
            const canonicalLower = resolved.label.toLowerCase();
            if (canonicalLower !== compoundLower) {
              units = preCompoundUnits.filter((u: Unit) =>
                (u.compound && u.compound.toLowerCase().includes(canonicalLower)) ||
                (u.title && u.title.toLowerCase().includes(canonicalLower)) ||
                (u.location && u.location.toLowerCase().includes(canonicalLower))
              );
            }
          }
        }
      }

      // 3. Filter by Budget (allow 20% margin for up-selling)
      if (budgetMax && budgetMax > 0) {
        const acceptableMax = budgetMax * 1.2;
        units = units.filter((u: Unit) => u.price <= acceptableMax);
      }

      // If database has few or no matches, fetch directly from live Google Sheet (Master_Inventory gid 1734301610)
      if (units.length < 3) {
        try {
          const sheetUnits = await GoogleSheetBridge.searchUnits({
            compound: compound && compound.toLowerCase() !== 'any' ? compound : undefined,
            maxPrice: budgetMax && budgetMax > 0 ? budgetMax * 1.2 : undefined,
            limit: 5,
          });

          for (const su of sheetUnits) {
            units.push({
              id: su.code || `SHEET-${Date.now()}`,
              title: `${su.propertyType || 'Unit'} in ${su.compound}`,
              compound: su.compound,
              location: su.compound,
              propertyType: (su.propertyType || 'apartment').toLowerCase() as any,
              area: Number(su.space) || 0,
              price: su.price || 0,
              status: 'available',
              mediaUrls: su.mediaUrls || [],
              createdAt: new Date().toISOString(),
              updatedAt: new Date().toISOString(),
            } as any);
          }
        } catch {}
      }

      // Sort by price descending (highest value that fits the budget) and take top 5
      units.sort((a: Unit, b: Unit) => b.price - a.price);
      const topMatches = units.slice(0, 5);

      if (topMatches.length === 0) {
        // Flywheel step 1: remember the unanswered demand signal (PII-scrubbed).
        await captureZeroHitQuery({
          queryText: criteriaText,
          surface: 'rag-inventory-service',
          reason: 'zero-hit',
          filters: { compound, propertyType, budgetMax },
        });
        return {
          context:
            "LIVE INVENTORY STATUS: No exact matches found for these specific criteria in the master inventory right now. Suggest alternative compounds or a slightly higher budget.",
          units: [],
        };
      }

      // Format as a crisp Markdown list for Gemini's context window
      const formatted = topMatches.map((u: Unit) => {
        const photos = (u as any).mediaUrls?.length ? ` | Photos: ${(u as any).mediaUrls.join(', ')}` : '';
        return `- [UNIT ID: ${u.id}] ${u.title} | ${u.compound || u.location} | Type: ${u.propertyType} | Area: ${u.area} sqm | Price: ${u.price.toLocaleString()} EGP${photos}`;
      }).join("\n");

      return {
        context: `LIVE AVAILABLE MASTER INVENTORY FOR THIS CLIENT:\n${formatted}\n\nINSTRUCTION: Recommend at most two of these exact units. Copy the price and the area exactly as written above - do not round, convert, discount or calculate anything. If the client asks for anything that is not in this list (a different price, a viewing, a payment plan, a discount), do not improvise: say you will confirm and hand the conversation to a human.`,
        // The rows the context was built from, in the same order. The guard
        // reads numbers against exactly these rows, never the whole table: a
        // price from a row the model never saw would otherwise pass as grounded.
        units: topMatches.map(toEligibleUnit),
      };
    } catch (error) {
      console.error("❌ [RagInventoryService] Failed to query master inventory:", error);
      // Best-effort signal capture (never throws, never fakes success).
      await captureZeroHitQuery({
        queryText: criteriaText,
        surface: 'rag-inventory-service',
        reason: 'db-unreachable',
        filters: { compound, propertyType, budgetMax },
      });
      return {
        context:
          "LIVE INVENTORY STATUS: Database temporarily unreachable. Offer to schedule a callback with a human broker.",
        units: [],
      };
    }
  }
}
