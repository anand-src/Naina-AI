import {expect, it, vi} from 'vitest';
import {UserIntentGate} from '../../server/tools/UserIntentGate.mjs';
import {ToolManager} from '../../server/tools/ToolManager.mjs';
import {MemoryService} from '../../server/memory/MemoryService.mjs';

it.each(['brave ko open karna hai','mujhe chrome kholna hai','chrome \u0915\u094b \u0913\u092a\u0928 \u0915\u0930\u0928\u093e \u0939\u0948'])('recognizes %s', text=>{
  const gate=new UserIntentGate();
  gate.recordUserTranscript(text,true);
  expect(gate.inspectOpenCommandUtterance().isSingleAppOpenRequest).toBe(true);
});
it.each(['brave open nahi karna hai','brave kaise open karna hai','open','brave ko open karna hai?'])('avoids %s',text=>{
 const gate=new UserIntentGate();
 gate.recordUserTranscript(text,true);
 expect(gate.inspectOpenCommandUtterance().isSingleAppOpenRequest).toBe(false);
});
it('checks delayed status once and never re-launches or assumes focus',async()=>{
 const execute=vi.fn().mockResolvedValue({ok:true,status:'running',app:'brave'});
 const failed={status:'verification_timeout',ok:false,app:'brave'};
 const check=(allowed:boolean)=>ToolManager.prototype._checkDelayedLaunch.call({agentBridge:{execute}},failed,'brave',new AbortController().signal,()=>allowed);
 expect(await check(false)).toBe(failed);
 expect(await check(true)).toMatchObject({running_confirmed:true,ok:false});
 expect(execute).toHaveBeenCalledTimes(1);
 expect(execute.mock.calls[0][0]).toBe('check_app_status');
 execute.mockResolvedValue({ok:true,status:'running',app:'chrome'});
 expect(await check(true)).toBe(failed);
});
it('links relevant synced notes without unrelated dates, duplicates or missing files',()=>{
 const item={id:'a',category:'study',displayValue:'BCA session 2026 to 2029'};
 const date={id:'b',category:'dates',normalizedKey:'exam',displayValue:'BCA exam',relPath:'Dates/b.md',isMirrored:true,syncState:'synced_disk'};
 expect(MemoryService.prototype._computeRelatedLinksForItem(item,[date,date,
  {...date,id:'c',displayValue:'Birthday 2029',relPath:'Dates/c.md'},
  {...date,id:'d',archived:true,relPath:'Dates/d.md'},
  {...date,id:'e',syncState:'missing_external',relPath:'Dates/e.md'}])).toEqual(['Dates/b|exam']);
});

it('connects structured degree facts even when stored as years alone',()=>{
 const degree={id:'a',normalizedKey:'course',category:'study',displayValue:'BCA'};
 const graduation={id:'b',category:'study',normalizedKey:'graduation_year',displayValue:'2029',relPath:'Studies/year.md',isMirrored:true,syncState:'synced_disk'};
 expect(MemoryService.prototype._computeRelatedLinksForItem(degree,[graduation])).toEqual(['Studies/year|graduation year']);
});
