/**
 * compound-catalog.ts — GENERATED FILE, do not hand-edit.
 *
 * Regenerate with: SUPABASE_DB_PASSWORD=... node scripts/build-compound-catalog.mjs
 *
 * Every row is real: the compound exists in public.compounds, in the site's
 * own HZDATA, or in live inventory after canonicalisation through
 * workflows/lib/compound-canonical.js. c = live listing count.
 */
export interface CompoundCatalogEntry {
  /** canonical name */
  n: string;
  /** zone label when known */
  z?: string;
  /** developer when known */
  d?: string;
  /** live inventory count */
  c: number;
  /** aliases that resolve to this compound (search only) */
  a?: string[];
}

export const COMPOUND_CATALOG: CompoundCatalogEntry[] = [
  { n: "Madinaty", z: "Madinaty", d: "TMG", c: 2426, a: ["مدينتي"] },
  { n: "Mivida", z: "5th Settlement", d: "Emaar Misr", c: 2295, a: ["mevida","mvd","ميفيدا"] },
  { n: "Al Rehab", z: "Rehab", d: "TMG", c: 2270, a: ["rehab","الرحاب"] },
  { n: "Hyde Park", z: "5th Settlement", d: "Hyde Park Developments", c: 1617, a: ["haid bark","hayd park","hyde park business district","هايد بارك","هايد بارك ٦ اكتوبر"] },
  { n: "Eastown", z: "5th Settlement", d: "SODIC", c: 1330, a: ["east town","ايست تاون"] },
  { n: "Lake View Residence", z: "5th Settlement", d: "El Hazek", c: 826, a: ["lake view","lakeview","ليك فيو"] },
  { n: "Villette", z: "5th Settlement", d: "SODIC", c: 727, a: ["villette sodic","فيليت"] },
  { n: "Mountain View iCity", z: "5th Settlement", d: "Mountain View", c: 633, a: ["mountain view","mv icity","ماونتن فيو","ماونتن فيو إي سيتي","ماونتن فيو اي سيتي"] },
  { n: "Fifth Square", z: "5th Settlement", d: "Al Marasem", c: 610, a: ["al marasem","المراسم","فيفث سكوير"] },
  { n: "Cairo Festival City", z: "New Cairo", d: "Al-Futtaim Group", c: 569, a: ["cairo festival","cfc","festival city","كايرو فيستيفال","كايرو فيستيفال سيتي"] },
  { n: "Uptown Cairo", z: "Mokattam", d: "Emaar Misr", c: 568, a: ["up town cairo","uptown","أب تاون","أبتاون كايرو","اب تاون","اب تاون كايرو"] },
  { n: "SODIC East", z: "New Heliopolis", c: 388, a: ["sodic","سوديك"] },
  { n: "Palm Hills New Cairo", z: "5th Settlement", d: "Palm Hills", c: 387, a: ["palm hills","بالم هيلز"] },
  { n: "Galleria Moon Valley", z: "5th Settlement", d: "Arabia Holding", c: 231, a: ["galleria","جاليريا مون فالي"] },
  { n: "90 Avenue", z: "North 90th", d: "Tabarak", c: 123, a: ["تسعين افينيو"] },
  { n: "Al Narges", z: "New Cairo", d: "New Cairo Prime", c: 119 },
  { n: "Al Banafsaj", z: "New Cairo", d: "New Cairo Prime", c: 111 },
  { n: "The Waterway", z: "5th Settlement", d: "The Waterway Developments", c: 107, a: ["waterway","الوترواي","الووترواي"] },
  { n: "Katameya Heights", z: "Katameya", d: "Katameya Group", c: 106, a: ["katameya","قطامية هايتس"] },
  { n: "Oriana (Festival City)", c: 102, a: ["oriana","oriana 2","اوريانا"] },
  { n: "Swan Lake Residence", z: "5th Settlement", d: "Hassan Allam", c: 101 },
  { n: "Katameya Dunes", z: "Katameya", d: "Katameya Group", c: 75, a: ["قطامية ديونز"] },
  { n: "Al Yasmeen", c: 58 },
  { n: "El Shorouk City", z: "Shorouk", d: "Ministry of Housing", c: 54 },
  { n: "Sarai", z: "Suez Road / Mostakbal", d: "MNHD", c: 49 },
  { n: "Beit Al Watan", c: 48 },
  { n: "South Academy", z: "New Cairo", d: "New Cairo Prime", c: 47 },
  { n: "Al Andalus", z: "New Cairo", d: "New Cairo Prime", c: 43 },
  { n: "Midtown", c: 35 },
  { n: "Azad", c: 34 },
  { n: "Taj City", z: "New Cairo", d: "MNHD", c: 30 },
  { n: "The Address", c: 27 },
  { n: "The Square", z: "New Cairo", d: "Al Ahly Sabbour", c: 23 },
  { n: "Al Lotus", c: 21 },
  { n: "Azzar", z: "New Cairo", d: "Reedy Group", c: 19 },
  { n: "The Address East", c: 19 },
  { n: "The Capitalway", c: 15, a: ["capital way by water way"] },
  { n: "Zed East", z: "5th Settlement", d: "Ora Developers", c: 13 },
  { n: "Al Burouj", z: "Shorouk", d: "Capital Group", c: 12 },
  { n: "Arbela", c: 11 },
  { n: "Hacienda Bay", z: "North Coast", c: 10 },
  { n: "El Patio Oro", z: "New Cairo", d: "La Vista", c: 8 },
  { n: "La Mirada", z: "Mostakbal", d: "Inertia", c: 8 },
  { n: "North 90th", z: "North 90th", d: "North 90th Corridor", c: 8 },
  { n: "Stone Residence", z: "New Cairo", d: "Rooya Group", c: 6 },
  { n: "Gardenia City", z: "New Cairo", d: "Al Ahly Sabbour", c: 5, a: ["gardina city"] },
  { n: "Jayd", z: "Mostakbal", d: "IWAN", c: 4 },
  { n: "District 5", z: "New Cairo", d: "Marakez", c: 2 },
  { n: "Aeon", z: "5th Settlement", d: "Tabarak", c: 0 },
  { n: "Azad & Azad Views", z: "Mostakbal", d: "Tameer", c: 0 },
  { n: "Badya", z: "6th of October", c: 0 },
  { n: "Bloomfields", z: "Mostakbal City", d: "Tatweer Misr", c: 0 },
  { n: "Cairo Plaza", z: "El-Mataria", d: "Commercial Transit", c: 0 },
  { n: "Dar Misr El Shorouk", z: "Shorouk", d: "Ministry of Housing", c: 0 },
  { n: "El Patio 5 East", z: "Shorouk", d: "La Vista", c: 0 },
  { n: "El Patio 7", z: "New Cairo", d: "La Vista", c: 0 },
  { n: "El Shorouk Springs", z: "Shorouk", d: "El Shorouk Developments", c: 0 },
  { n: "Fifth Square Boulevard", z: "5th Settlement", d: "Al Marasem", c: 0 },
  { n: "Green Square", z: "Shorouk", d: "Sabbour", c: 0 },
  { n: "Hyde Park Phase 2", z: "5th Settlement", d: "Hyde Park Developments", c: 0 },
  { n: "Katameya Gardens", z: "Katameya", d: "Katameya Group", c: 0 },
  { n: "Layan Residence", z: "Mostakbal", d: "MNHD", c: 0 },
  { n: "Madinaty District 1", z: "Madinaty", d: "TMG", c: 0 },
  { n: "Madinaty District 3", z: "Madinaty", d: "TMG", c: 0 },
  { n: "Madinaty District 7", z: "Madinaty", d: "TMG", c: 0 },
  { n: "Madinaty District 8", z: "Madinaty", d: "TMG", c: 0 },
  { n: "Madinaty Executive Villas", z: "Madinaty", d: "TMG", c: 0 },
  { n: "Madinaty Lake Park", z: "Madinaty", d: "TMG", c: 0 },
  { n: "Marassi", z: "North Coast", c: 0 },
  { n: "Mivida Parks", z: "5th Settlement", d: "Emaar Misr", c: 0 },
  { n: "Mountain View Executive", z: "5th Settlement", d: "Mountain View", c: 0 },
  { n: "STEI8HT", z: "Mostakbal", d: "LMD", c: 0 },
  { n: "Taj Sultan", z: "New Cairo", d: "MNHD", c: 0 },
  { n: "The Brooks", z: "Mostakbal", d: "PRE", c: 0 },
  { n: "The Crest", z: "Mostakbal", d: "IL Cazar", c: 0 },
  { n: "Village Gardens Katameya", z: "Katameya", d: "Katameya Group", c: 0 },
];
