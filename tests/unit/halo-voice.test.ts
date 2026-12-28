import {it,expect} from 'vitest';
import {UserIntentGate} from '../../server/tools/UserIntentGate.mjs';
it('accepts a cumulative final on the same pending voice command after model audio starts',async()=>{
 const g=new UserIntentGate();
 g.recordUserTranscript('open',false);
 const id=g.turnId;
 const waiting=g.waitForFinalizedTranscript(750,null,{hasProviderTurnCommitment:true});
 g.noteModelResponseStarted();
 g.recordUserTranscript('open Brave',true);
 expect((await waiting).finalized).toBe(true);
 expect(g.turnId).toBe(id);
 expect(g.activeTurnText.toLowerCase()).toBe('open brave');
});
it('accepts generation completion before the routine tool wait, only on the same command',async()=>{
 const g=new UserIntentGate();
 g.recordUserTranscript('volume badhao',false);
 g.noteProviderTurnSignal({kind:'generation_complete'});
 expect((await g.waitForFinalizedTranscript(850,null,{hasProviderTurnCommitment:true})).finalized).toBe(true);
 g.invalidate('interrupted');
 g.recordUserTranscript('open Chrome',false);
 expect((await g.waitForFinalizedTranscript(250,null,{hasProviderTurnCommitment:true})).finalized).toBe(false);
});
