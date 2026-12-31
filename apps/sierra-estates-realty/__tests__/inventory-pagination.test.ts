import { loadInventoryPages, InventoryTraversalError, fetchInventoryResponse, clearInventoryPageCache } from '@/lib/client/inventory-pages';
import { GET } from '@/app/(en)/api/inventory/v2/route';
import { mapPublicInventoryPage } from '@/lib/inventory/public-page-map';
import { getSupabase } from '@sierra-estates/db';
jest.mock('@sierra-estates/db', () => ({ getSupabase: jest.fn() }));
// A real photo URL is part of being public inventory since 2026-12-18: the
// payload carries only units that are available now AND have a photo.
const row = (n: number) => ({ id: String(n).padStart(6,'0'), code: `UNIT-${n}`, compound: 'Mivida', status: 'active', publish_status: 'PUBLISHABLE', price: 10000000, area_sqm: 100, deal_type: 'sale', img: `https://cdn.example.com/unit-${n}.jpg` });
function database(rows: any[], failure = false) {
  const calls: {column: string; value: unknown}[] = [];
  const limits: number[] = [];
  const db = { from: jest.fn((table: string) => {
    let after = ''; const predicates: Record<string,unknown> = {};
    const chain: any = {
      select: jest.fn(() => chain), eq: jest.fn((column,value) => { calls.push({column,value}); predicates[column]=value; return chain; }),
      // The real Supabase client has `in`; this stub only had `eq`, so a route
      // that asks for a list of statuses threw into its own catch and every
      // assertion downstream read undefined. The column and the list are
      // recorded so the predicate itself can be asserted.
      in: jest.fn((column: string, values: unknown[]) => { calls.push({column,value:values}); predicates[column]=values; return chain; }),
      ilike: jest.fn(() => chain), gt: jest.fn((_column,value) => { after=value; return chain; }), order: jest.fn(() => chain),
      limit: jest.fn(async (n: number) => { limits.push(n); return table === 'compounds' ? {data:[],error:null} : failure ? {data:null,error:{message:'offline'}} : {data:rows.filter(r => r.id > after && Object.entries(predicates).every(([k,v]) => Array.isArray(v) ? v.includes(r[k]) : r[k]===v)).slice(0,n),error:null}; }),
    }; return chain;
  }) };
  (getSupabase as jest.Mock).mockReturnValue(db); return {db,calls,limits};
}
function mockPages(total: number, failAt = -1) {
  let fail = failAt >= 0;
  const requests: string[] = [];
  const fetcher = jest.fn(async (input: any) => {
    const url = new URL(String(input), 'https://local.invalid'); requests.push(url.toString());
    const start = Number(url.searchParams.get('cursor') || 0);
    if (start === failAt && fail) return new Response('unavailable',{status:503});
    const end = Math.min(start+100,total);
    return Response.json({schemaVersion:2,source:'supabase',generatedAt:'2026-11-24T16:00:00Z',units:Array.from({length:end-start},(_,i) => ({...row(start+i),mode:'sale',location:'Mivida',zone:'',lat:30,lng:31,beds:2,area:100})), nextCursor:end<total?String(end):null,traversalComplete:end===total,snapshotConsistent:false});
  });
  return {fetcher:fetcher as unknown as typeof fetch,requests,recover:()=>{fail=false;}};
}
describe('bounded live inventory v2', () => {
  test('deduplicates concurrent browser loads and caches a completed result', async () => {
    clearInventoryPageCache();
    const originalFetch = global.fetch;
    const fetcher = jest.fn(async (input: RequestInfo | URL) => String(input).includes('/snapshot')
      ? new Response(null, { status: 503 })
      : Response.json({
      schemaVersion: 2,
      source: 'supabase',
      generatedAt: 'now',
      units: [{ ...row(1), mode: 'sale', location: 'Mivida', zone: '', lat: 30, lng: 31, beds: 2, area: 100 }],
      nextCursor: null,
      traversalComplete: true,
      snapshotConsistent: false,
    }));
    global.fetch = fetcher as unknown as typeof fetch;
    try {
      const [first, second] = await Promise.all([
        loadInventoryPages(''),
        loadInventoryPages(''),
      ]);
      expect(fetcher.mock.calls.map(([input]) => String(input))).toEqual([
        '/api/inventory/snapshot',
        '/api/inventory/v2?pageSize=50',
      ]);
      expect(first.count).toBe(1);
      expect(second.count).toBe(1);
      expect(fetcher).toHaveBeenCalledTimes(2);

      await loadInventoryPages('');
      expect(fetcher).toHaveBeenCalledTimes(2);

      await loadInventoryPages('', { forceRefresh: true });
      expect(fetcher).toHaveBeenCalledTimes(4);
    } finally {
      clearInventoryPageCache();
      global.fetch = originalFetch;
    }
  });
  test.each([4753,6207])('drains all %i rows without a 5000 cap', async total => {
    const mock=mockPages(total); const progress:number[]=[];
    const data=await loadInventoryPages('',{fetcher:mock.fetcher,onProgress:p=>progress.push(p.count)});
    expect(data.count).toBe(total);expect(data.complete).toBe(true);expect(data.snapshotConsistent).toBe(false);
    expect(mock.requests).toHaveLength(Math.ceil(total/100));expect(progress[0]).toBe(100);
  });
  test.each([4753,6207])('actual route plus loader drains %i publication-gated rows end to end',async total=>{
    const {limits}=database(Array.from({length:total},(_,i)=>row(i)));
    const fetcher=jest.fn(async(input:any)=>GET(new Request(new URL(String(input),'https://local.invalid')))) as unknown as typeof fetch;
    const result=await loadInventoryPages('',{fetcher});
    expect(result.count).toBe(total);expect(result.complete).toBe(true);
    expect(limits.filter(n=>n===51)).toHaveLength(Math.ceil(total/50));
  });
  test('retains partial rows and resumes exactly the failed cursor', async () => {
    const mock=mockPages(350,200);let error:InventoryTraversalError|undefined;
    try {await loadInventoryPages('',{fetcher:mock.fetcher});} catch(e) {error=e as InventoryTraversalError;}
    expect(error).toBeInstanceOf(InventoryTraversalError);expect(error!.partial.count).toBe(200);expect(error!.partial.complete).toBe(false);
    mock.recover();const result=await error!.resume();expect(result.count).toBe(350);expect(result.complete).toBe(true);
  });
  test('first-page failure is unavailable, never successful zero inventory',async()=>{
    const mock=mockPages(200,0);await expect(loadInventoryPages('',{fetcher:mock.fetcher})).rejects.toMatchObject({partial:{count:0,complete:false}});
  });
  test('deduplicates case-insensitive codes across pages and follows empty filtered pages',async()=>{
    let call=0; const fetcher=jest.fn(async()=>Response.json({schemaVersion:2,source:'supabase',generatedAt:'now',units:++call===2?[]:[{...row(call),code:call===3?'unit-1':'UNIT-1'}],nextCursor:call<3?String(call):null,traversalComplete:call===3,snapshotConsistent:false})) as unknown as typeof fetch;
    const result=await loadInventoryPages('',{fetcher});expect(call).toBe(3);expect(result.count).toBe(1);
  });
  test('rejects truncated JSON and repeating cursors without declaring completion',async()=>{
    await expect(loadInventoryPages('',{fetcher:jest.fn(async()=>new Response('{')) as any})).rejects.toBeInstanceOf(InventoryTraversalError);
    await expect(loadInventoryPages('',{fetcher:jest.fn(async()=>Response.json({schemaVersion:2,source:'supabase',units:[],nextCursor:'same',traversalComplete:false,snapshotConsistent:false})) as any})).rejects.toBeInstanceOf(InventoryTraversalError);
  });
  test('malformed unit payload preserves incomplete-state contract',async()=>{
    const fetcher=jest.fn(async()=>Response.json({schemaVersion:2,source:'supabase',units:[null],nextCursor:null,traversalComplete:true,snapshotConsistent:false})) as unknown as typeof fetch;
    await expect(loadInventoryPages('',{fetcher})).rejects.toBeInstanceOf(InventoryTraversalError);
  });
  test('50-row default halves serialized payload while preserving each unit field',async()=>{
    database(Array.from({length:110},(_,i)=>({...row(i),description:'x'.repeat(1500)})));
    const small=await GET(new Request('https://local.invalid/api/inventory/v2'));
    const large=await GET(new Request('https://local.invalid/api/inventory/v2?pageSize=100'));
    const smallText=await small.text(),largeText=await large.text();
    const a=JSON.parse(smallText),b=JSON.parse(largeText);
    expect(a.units).toHaveLength(50);expect(b.units).toHaveLength(100);
    expect(a.units[0]).toEqual(b.units[0]);expect(smallText.length).toBeLessThan(largeText.length*.55);
  });
  test('integrity header measures actual UTF-8 response bytes and end marker',async()=>{
    database([{...row(1),title:'وحدة القاهرة'}]);
    const response=await GET(new Request('https://local.invalid/api/inventory/v2'));
    const text=await response.text();
    expect(Number(response.headers.get('X-Inventory-Body-Bytes'))).toBe(new TextEncoder().encode(text).byteLength);
    expect(JSON.parse(text).endOfPage).toBe('inventory-v2-complete');
    expect(response.headers.get('Cache-Control')).toBe('public, max-age=60, s-maxage=300, stale-while-revalidate=600');
  });
  test('rejects header byte mismatch and missing end marker even for valid JSON',async()=>{
    for(const headers of [{'X-Inventory-Body-Bytes':'1'},{'X-Inventory-Body-Bytes':'2'}]){
      const fetcher=jest.fn(async()=>new Response('{}',{headers})) as unknown as typeof fetch;
      await expect(loadInventoryPages('',{fetcher})).rejects.toBeInstanceOf(InventoryTraversalError);
    }
  });
  test('parent-backed map counts skip the independent feed, including an empty progressive result',()=>{
    const fs=require('fs');const path=require('path');
    const map=fs.readFileSync(path.join(process.cwd(),'components/Maps/LiveMap.tsx'),'utf8');
    expect(map).toContain('if (sourceInventory !== undefined) return;');
    for(const file of ['components/site/ListingNetMap.tsx','app/(en)/(site)/properties/PropertiesPage.tsx']){
      expect(fs.readFileSync(path.join(process.cwd(),file),'utf8')).toContain('sourceInventory={allUnits}');
    }
  });
  test('page API gates publication, bounds DB reads and binds cursor to filters and size',async()=>{
    const {calls,limits}=database([...Array.from({length:210},(_,i)=>row(i)),{...row(500),publish_status:'REVIEW_REQUIRED'},{...row(501),status:'inactive'}]);
    const response=await GET(new Request('https://local.invalid/api/inventory/v2?pageSize=100'));
    const first=await response.json();expect(first.units).toHaveLength(100);expect(first.traversalComplete).toBe(false);expect(limits[0]).toBe(101);
    expect(calls).toEqual(expect.arrayContaining([{column:'status',value:['active','available']},{column:'publish_status',value:'PUBLISHABLE'}]));
    const next=await GET(new Request(`https://local.invalid/api/inventory/v2?pageSize=100&cursor=${first.nextCursor}`));expect((await next.json()).units[0].id).toBe(row(100).id);
    expect((await GET(new Request(`https://local.invalid/api/inventory/v2?pageSize=99&cursor=${first.nextCursor}`))).status).toBe(400);
    expect((await GET(new Request(`https://local.invalid/api/inventory/v2?pageSize=100&compound=other&cursor=${first.nextCursor}`))).status).toBe(400);
    expect((await GET(new Request('https://local.invalid/api/inventory/v2?pageSize=201'))).status).toBe(400);
  });
  test('public inventory cursor has a matching partial database index',()=>{
    const fs=require('fs');const path=require('path');
    const migration=fs.readFileSync(path.join(process.cwd(),'..','..','supabase/migrations/20261224_134_public_inventory_cursor_index.sql'),'utf8');
    expect(migration).toContain('CREATE INDEX IF NOT EXISTS idx_listings_public_inventory_cursor');
    expect(migration).toContain('ON public.listings (id)');
    expect(migration).toContain("status = 'active'");
    expect(migration).toContain("publish_status = 'PUBLISHABLE'");
  });
  test('DB failure returns 503 and empty successful database returns complete zero',async()=>{
    database([],true);expect((await GET(new Request('https://local.invalid/api/inventory/v2'))).status).toBe(503);
    database([]);const result=await (await GET(new Request('https://local.invalid/api/inventory/v2'))).json();expect(result.units).toEqual([]);expect(result.traversalComplete).toBe(true);
  });
  test('public projection excludes private keys and embedded phone/email/link contacts',()=>{
    const mapped=mapPublicInventoryPage([{...row(1),owner_name:'PRIVATE OWNER',phone:'01012345678',raw_data:{secret:'PRIVATE'},ownerContact:'secret',agent_name:'PRIVATE AGENT',title:'call 01012345678 or private@example.com',description:'https://wa.me/201012345678',amenities:[{owner_phone:'01012345678'},'private@example.com']}]);
    const json=JSON.stringify(mapped);for(const secret of ['PRIVATE OWNER','PRIVATE AGENT','01012345678','private@example.com','ownerContact','raw_data','owner_phone']) expect(json).not.toContain(secret);
    expect(mapped[0].code).toBe('UNIT-1');
  });
  test('compatibility widgets drain first then explicitly mark display subset',async()=>{
    const mock=mockPages(230);const old=global.fetch;global.fetch=mock.fetcher;
    try { const data=await (await fetchInventoryResponse('/api/inventory?limit=20')).json();expect(data.count).toBe(20);expect(data.observedUniqueTotal).toBe(230);expect(data.subset).toBe(true);expect(data.complete).toBe(true); } finally {global.fetch=old;}
  });
});
