import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const SAMPLE_NOTES = [
  {
    filename: 'mivida-q1-benchmarks.md',
    title: 'Mivida Q1 Resale Benchmarks',
    sizeBytes: 2480,
    modifiedAt: '2026-12-01T10:00:00Z',
    tags: ['mivida', 'villas', 'benchmark'],
    excerpt: 'Corner villas trading between 74k and 86k EGP/m² depending on boulevard frontage.',
  },
  {
    filename: 'villette-sodic-velocity.md',
    title: 'Villette Sky Condos & Townhouses Velocity',
    sizeBytes: 1920,
    modifiedAt: '2026-12-02T09:00:00Z',
    tags: ['villette', 'sodic', 'liquidity'],
    excerpt: 'Strong expat rental demand driving 7.4% net USD-hedged yields.',
  },
];

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action') || '';

  if (action === 'note_content') {
    const file = searchParams.get('file') || 'note.md';
    return NextResponse.json({
      success: true,
      file,
      content: `# ${file}\n\nVerified Sierra Memory Brain dossier for New Cairo compounds.\n- Active comparables updated.\n- Yield & transfer schedule verified.`,
    });
  }

  if (action === 'mempalace_search') {
    const q = (searchParams.get('q') || '').toLowerCase();
    const results = SAMPLE_NOTES.filter(
      (n) => !q || n.title.toLowerCase().includes(q) || n.excerpt.toLowerCase().includes(q),
    );
    return NextResponse.json({ success: true, results });
  }

  return NextResponse.json({
    success: true,
    notes: SAMPLE_NOTES,
    rooms: [
      {
        room: 'Golden Square Villas',
        count: 14,
        recent: [
          {
            id: 'mem-1',
            drawer: 'Mivida Parcels',
            content: 'Parcel 18 standalone villa 385m² benchmark updated.',
            timestamp: new Date().toISOString(),
          },
        ],
      },
    ],
    eccEntities: [
      { id: 'ent-1', type: 'property', name: 'SE-MIV-S-245-0101', confidence: 0.96 },
      { id: 'ent-2', type: 'hot_deal', name: 'Villette Townhouse 260m²', confidence: 0.93 },
    ],
  });
}
