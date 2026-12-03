import { HZDATA } from '@/lib/site/data';

export function resolveLocation(input: string) {
  const needle = String(input || '').toLowerCase().trim();
  const found = HZDATA.compounds.find(
    (c) => c.n.toLowerCase().includes(needle) || needle.includes(c.n.toLowerCase()),
  );
  return found
    ? { name: found.n, zone: found.z, lat: found.c[0], lng: found.c[1] }
    : { name: input || 'New Cairo', zone: '5th Settlement', lat: 30.015, lng: 31.49 };
}
