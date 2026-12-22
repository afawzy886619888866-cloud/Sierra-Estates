const eq=jest.fn();const select=jest.fn();const from=jest.fn();const limit=jest.fn();const chain={select,eq,in:jest.fn(),limit};
jest.mock('@sierra-estates/db',()=>({getSupabase:()=>({from:(...args:unknown[])=>from(...args)})}));
import {readPublicListing} from '@/lib/server/public-listing-detail';
beforeEach(()=>{jest.clearAllMocks();from.mockReturnValue(chain);select.mockReturnValue(chain);eq.mockReturnValue(chain);chain.in.mockReturnValue(chain);limit.mockResolvedValue({data:[],error:null})});
it('resolves a public legacy code without querying uuid with a non-uuid value',async()=>{limit.mockResolvedValueOnce({data:[{id:'real-id',code:'PF-REAL',price:1000000,images:['https://cdn.example.com/a.jpg'],owner_phone:'private'}],error:null});const row=await readPublicListing('PF-REAL');expect(row?.id).toBe('real-id');expect(eq).toHaveBeenCalledWith('code','PF-REAL');expect(eq).toHaveBeenCalledWith('publish_status','PUBLISHABLE');expect(chain.in).toHaveBeenCalledWith('status',['active','available']);expect(row).not.toHaveProperty('owner_phone');expect(select.mock.calls[0][0]).not.toMatch(/owner|raw_data|phone/)});
it('supports canonical UUID links and falls back to known code columns only',async()=>{await readPublicListing('000b38cf-94bd-4cff-99f9-b6fbf7acd839');expect(eq).toHaveBeenCalledWith('id','000b38cf-94bd-4cff-99f9-b6fbf7acd839');expect(limit).toHaveBeenCalledTimes(4)});
it('has no snapshot fallback for unpublished or missing rows',async()=>{expect(await readPublicListing('missing')).toBeNull()});
it('answers 404 for an available unit with no real photo (public surface, 2026-12-18 3:41pm)',async()=>{
  limit.mockResolvedValueOnce({data:[{id:'nophoto',code:'MV-1',price:1000000,images:[],img:null}],error:null});
  expect(await readPublicListing('MV-1')).toBeNull();
  limit.mockResolvedValueOnce({data:[{id:'pending',code:'MV-2',price:1000000,images:['https://cdn.example.com/photo-pending.jpg']}],error:null});
  expect(await readPublicListing('MV-2')).toBeNull();
});
it('does not turn an outage into a missing listing',async()=>{limit.mockResolvedValueOnce({error:{message:'outage'}});await expect(readPublicListing('real')).rejects.toThrow('unavailable')});
