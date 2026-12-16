// Compounds whose map point was checked against a Google Maps place
// (docs/COMPOUND_COORDS_CHECK.md, second pass 2026-12-16). Every compound in this set was
// looked up on Google Maps that day; nine of them had their point corrected to
// Google's own coordinates, and the rest already sat within 1 km of it.
export const GOOGLE_CHECKED_COMPOUNDS: ReadonlySet<string> = new Set([
  "Katameya Heights", "Katameya Dunes", "Mivida", "Hyde Park", "Eastown", "Mountain View iCity",
  "Zed East", "Palm Hills New Cairo", "Lake View Residence", "Fifth Square", "Villette", "The Square",
  "El Patio Oro", "El Patio 7", "Katameya Gardens", "Galleria Moon Valley", "90 Avenue", "Azzar New Cairo",
  "District 5", "STEI8HT", "The Crest", "Sarai", "Bloomfields", "Taj Sultan",
  "La Mirada", "Mountain View Executive", "Uptown Cairo", "Gardenia City", "El Patio 5 East", "Green Square",
  "Layan Residence", "Swan Lake Residence", "Stone Residence", "The Waterway", "Taj City", "Hyde Park Phase 2",
  "Al Burouj", "Cairo Festival City", "Mivida Parks", "Fifth Square Boulevard",
]);

// Compounds Google Maps could not resolve to the compound itself on 2026-12-16:
// the lookup returned a developer's office, a shop, a street or a different
// building. Their stored point is kept unchanged, and it must not be presented
// as verified anywhere on the site.
export const GOOGLE_UNVERIFIED_COMPOUNDS: ReadonlySet<string> = new Set([
  "The Brooks", "Cairo Plaza", "Al Andalus", "Village Gardens Katameya", "Azad & Azad Views", "Aeon",
  "Jayd", "Al Narges", "North 90th", "Al Banafsaj", "Madinaty District 1",
]);
