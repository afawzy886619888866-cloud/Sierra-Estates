const eq=jest.fn();const select=jest.fn();const from=jest.fn();const limit=jest.fn();const chain={select,eq,in:jest.fn(),limit,abortSignal:jest.fn()};
jest.mock('@sierra-estates/db',()=>({getSupabase:()=>({from:(...args:unknown[])=>from(...args)})}));
import {readPublicListing} from '@/lib/server/public-listing-detail';
beforeEach(()=>{jest.clearAllMocks();from.mockReturnValue(chain);select.mockReturnValue(chain);eq.mockReturnValue(chain);chain.in.mockReturnValue(chain);chain.abortSignal.mockReturnValue(chain);limit.mockResolvedValue({data:[],error:null})});
it('resolves a public legacy code without querying uuid with a non-uuid value',async()=>{limit.mockResolvedValueOnce({data:[{id:'real-id',code:'PF-REAL',price:1000000,images:['https://cdn.example.com/a.jpg'],owner_phone:'private'}],error:null});const row=await readPublicListing('PF-REAL');expect(row?.id).toBe('real-id');expect(eq).toHaveBeenCalledWith('code','PF-REAL');expect(eq).toHaveBeenCalledWith('publish_status','PUBLISHABLE');expect(chain.in).toHaveBeenCalledWith('status',['active','available']);expect(row).not.toHaveProperty('owner_phone');expect(select.mock.calls[0][0]).not.toMatch(/owner|raw_data|phone/)});
it('supports canonical UUID links and falls back to known code columns only',async()=>{await readPublicListing('000b38cf-94bd-4cff-99f9-b6fbf7acd839');expect(eq).toHaveBeenCalledWith('id','000b38cf-94bd-4cff-99f9-b6fbf7acd839');expect(limit).toHaveBeenCalledTimes(4)});
it('has no snapshot fallback for unpublished or missing rows',async()=>{expect(await readPublicListing('missing')).toBeNull()});
// THE PHOTO RULE RUNS AFTER THE FALLBACK (2026-12-24). It used to run on the raw
// row first, so a listing whose only photo was dead answered 404 instead of
// falling back to its compound's photo, and /property/OSA540-D2 went from 200 to
// 404 on deploy. A listing vanishing is worse than a listing with a compound
// photo, so a photo-less row is served with the curated image, and the page is
// refused only when there is neither.
it('serves a listing with no photo using the curated compound image',async()=>{
  limit.mockResolvedValueOnce({data:[{id:'nophoto',code:'MV-1',price:1000000,images:[],img:null,compound:'Mivida'}],error:null});
  const row=await readPublicListing('MV-1');
  expect(row).not.toBeNull();
  expect((row?.images as string[]).length).toBeGreaterThan(0);
});
it('does not count a stock photo as the unit photo, and still serves the page',async()=>{
  limit.mockResolvedValueOnce({data:[{id:'stock',code:'MV-2',price:1000000,images:['https://images.unsplash.com/photo-1.jpg'],compound:'Mivida'}],error:null});
  const row=await readPublicListing('MV-2');
  expect(row).not.toBeNull();
  expect((row?.images as string[]).some((u)=>u.includes('unsplash'))).toBe(false);
});
it('does not turn an outage into a missing listing',async()=>{limit.mockResolvedValueOnce({error:{message:'outage'}});await expect(readPublicListing('real')).rejects.toThrow('unavailable')});
// THE RENT FLOOR ON THE DIRECT LINK (2026-12-27). The reader applied only the
// per-sqm ceiling, so six rents below 1,000 EGP a month answered 200 by UUID and
// by code while the gate that refuses them was already in the database. A rent
// below the floor answers exactly like a missing listing.
it('answers a sub-floor rent like a missing listing',async()=>{
  limit.mockResolvedValueOnce({data:[{id:'rent-8',code:'MAD-S-2279',price:8,price_currency:'EGP',deal_type:'rent',images:['https://cdn.example.com/a.jpg']}],error:null});
  expect(await readPublicListing('MAD-S-2279')).toBeNull();
});
it('still serves a real monthly rent',async()=>{
  limit.mockResolvedValueOnce({data:[{id:'rent-25k',code:'MAD-FR-2207',price:25000,price_currency:'EGP',deal_type:'rent',images:['https://cdn.example.com/a.jpg']}],error:null});
  const row=await readPublicListing('MAD-FR-2207');
  expect(row).not.toBeNull();
  expect(row?.price).toBe(25000);
});
