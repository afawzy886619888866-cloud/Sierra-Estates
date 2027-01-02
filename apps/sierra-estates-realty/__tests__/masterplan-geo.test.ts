import {
  ARTERIAL_ROADS,
  AUC_HUB,
  MAP_VIEWBOX,
  MASTERPLAN_COMPOUNDS,
  cardinalDirection,
  compoundFootprintPath,
  distanceKm,
  googleMapsDirectionsUrl,
  googleMapsPlaceUrl,
  latLngsToSvgPath,
  projectLatLng,
} from '@/lib/site/masterplan-geo';

describe('masterplan-geo (Google Maps vector projection)', () => {
  it('projects AUC and all compounds cleanly inside the 1600x900 viewBox', () => {
    const auc = projectLatLng(AUC_HUB.lat, AUC_HUB.lng);
    expect(auc.x).toBeGreaterThan(200);
    expect(auc.x).toBeLessThan(MAP_VIEWBOX.width - 200);
    expect(auc.y).toBeGreaterThan(100);
    expect(auc.y).toBeLessThan(MAP_VIEWBOX.height - 100);

    const seenIds = new Set<string>();
    for (const c of MASTERPLAN_COMPOUNDS) {
      expect(seenIds.has(c.id)).toBe(false);
      seenIds.add(c.id);

      const pt = projectLatLng(c.lat, c.lng);
      expect(Number.isFinite(pt.x)).toBe(true);
      expect(Number.isFinite(pt.y)).toBe(true);
      expect(pt.x).toBeGreaterThan(40);
      expect(pt.x).toBeLessThan(MAP_VIEWBOX.width - 120);
      expect(pt.y).toBeGreaterThan(60);
      expect(pt.y).toBeLessThan(MAP_VIEWBOX.height - 60);

      const path = compoundFootprintPath([c.lat, c.lng], c.footprintKm);
      expect(path.startsWith('M ')).toBe(true);
      expect(path.endsWith(' Z')).toBe(true);
    }
  });

  it('preserves real Google Maps cardinal directions relative to AUC New Cairo', () => {
    const auc = projectLatLng(AUC_HUB.lat, AUC_HUB.lng);
    const byId = new Map(MASTERPLAN_COMPOUNDS.map((c) => [c.id, c]));

    const rehab = projectLatLng(byId.get('al-rehab')!.lat, byId.get('al-rehab')!.lng);
    expect(rehab.y).toBeLessThan(auc.y); // Rehab is North of AUC

    const hydePark = projectLatLng(byId.get('hyde-park')!.lat, byId.get('hyde-park')!.lng);
    expect(hydePark.y).toBeGreaterThan(auc.y); // Hyde Park is South of AUC
    expect(hydePark.x).toBeGreaterThan(auc.x); // and East of AUC

    const cfc = projectLatLng(byId.get('cairo-festival-city')!.lat, byId.get('cairo-festival-city')!.lng);
    expect(cfc.x).toBeLessThan(auc.x); // CFC is West of AUC

    const tajCity = projectLatLng(byId.get('taj-city')!.lat, byId.get('taj-city')!.lng);
    expect(tajCity.x).toBeLessThan(auc.x); // Taj City is NW of AUC
    expect(tajCity.y).toBeLessThan(auc.y);

    const madinaty = projectLatLng(byId.get('madinaty')!.lat, byId.get('madinaty')!.lng);
    const sarai = projectLatLng(byId.get('sarai')!.lat, byId.get('sarai')!.lng);
    expect(madinaty.x).toBeGreaterThan(auc.x); // NE of AUC
    expect(madinaty.y).toBeLessThan(auc.y);
    expect(sarai.x).toBeGreaterThan(madinaty.x); // Sarai is East of Madinaty

    const villette = byId.get('villette')!;
    const dir = cardinalDirection([AUC_HUB.lat, AUC_HUB.lng], [villette.lat, villette.lng]);
    expect(dir.en).toBe('East');
    expect(distanceKm([AUC_HUB.lat, AUC_HUB.lng], [villette.lat, villette.lng])).toBeGreaterThan(3);
    expect(distanceKm([AUC_HUB.lat, AUC_HUB.lng], [villette.lat, villette.lng])).toBeLessThan(6);

    const arabella = byId.get('arabella')!;
    expect(arabella.googleVerified).toBe(true);
    const arabellaPt = projectLatLng(arabella.lat, arabella.lng);
    expect(arabellaPt.x).toBeLessThan(auc.x); // Arabella is West of AUC
    expect(arabellaPt.y).toBeGreaterThan(auc.y); // and South of AUC

    expect(byId.get('al-rehab')!.googleVerified).toBe(true);
    expect(byId.get('madinaty')!.googleVerified).toBe(true);
  });

  it('builds valid arterial road SVG paths and Google Maps links', () => {
    for (const road of ARTERIAL_ROADS) {
      const d = latLngsToSvgPath(road.waypoints);
      expect(d.startsWith('M ')).toBe(true);
      expect(d).not.toContain('NaN');
    }

    const dirUrl = googleMapsDirectionsUrl(30.01728, 31.549);
    const placeUrl = googleMapsPlaceUrl(30.01728, 31.549);
    expect(dirUrl).toBe('https://www.google.com/maps/dir/?api=1&destination=30.017280,31.549000');
    expect(placeUrl).toBe('https://www.google.com/maps/search/?api=1&query=30.017280,31.549000');
  });
});
