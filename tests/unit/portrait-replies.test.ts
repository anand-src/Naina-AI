import {expect,it} from 'vitest';
import {StateManager} from '../../src/StateManager';
import {EyeController} from '../../src/companion/EyeController';
import {CharacterController} from '../../src/companion/CharacterController';
import {DEFAULT_CHARACTER_V2_SETTINGS} from '../../src/companion/characterSettings';
import {SpeechTrack} from '../../src/motion/speech';

it('coalesces two routes for one reply and rejects late partials',()=>{
 const state=new StateManager();
 state.appendCaption('naina','Your course ends in 2029',true,undefined,{requestId:'q',turnKey:'reply-q'});
 state.appendCaption('naina','2029',true,undefined,{requestId:'q',turnKey:'recall-q',kind:'memory_recall'});
 state.appendCaption('naina','Your course',false,undefined,{requestId:'q',turnKey:'reply-q'});
 expect(state.getState().captions.map(c=>[c.text,c.final])).toEqual([['2029',true]]);
});
it('closes and reopens each eyelid over one natural blink',()=>{
 const eye=new EyeController();
 eye.triggerBlinkNow(10);
 expect([10,90,190].map(t=>eye.closure(t))).toEqual([0,1,0]);
});
it('follows the playback clock with the mic muted and stops on output mute or interruption',()=>{
 const track=new SpeechTrack(Float32Array.from({length:4800},(_,i)=>.3*Math.sin(i*.2)),24000);
 const controller=new CharacterController();
 const state={hidden:false,hasCriticalError:false,emergencyStopped:false,quietModeActive:false,
 sessionStatus:'speaking' as const,micMuted:true,outputMuted:false,interrupted:false,
 pendingApprovalCount:0,isExecutingTool:false,contextualReaction:null,activeGesture:null};
 const step=(changes:Partial<typeof state>,t:number)=>controller.step({...state,...changes},DEFAULT_CHARACTER_V2_SETTINGS,()=>track.at(.05),t).snapshot;
 expect(step({},1000).viseme).not.toBe('rest');
 expect(step({outputMuted:true},1060).viseme).toBe('rest');
 expect(step({interrupted:true},1120).viseme).toBe('rest');
 expect(track.at(.21).open).toBe(0);
});
