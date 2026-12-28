import {it,expect,vi,afterEach} from 'vitest';
import {LiveSession} from '../../src/LiveSession';
import {StateManager} from '../../src/StateManager';
afterEach(()=>vi.useRealTimers());
it('unrelated voice turn cannot expire a pending typed request',()=>{
 vi.useFakeTimers();
 const live=new LiveSession();
 const gen=live.state.nextGeneration();
 const test=live as any;
 test.activeGeneration=gen;test.socket={readyState:1,send:vi.fn()};test.setupConfirmed=true;
 expect(live.sendChatText('Open Brave')).toBe(true);
 test.handleRelayMessage({type:'turn_complete'},gen);
 vi.advanceTimersByTime(2000);
 expect(live.state.getState().captions.map(c=>c.speaker)).toEqual(['user']);
 vi.advanceTimersByTime(65000);
 expect(live.state.getState().captions.filter(c=>c.kind==='error')).toHaveLength(1);
});
it('late successful answer replaces its retry state and no other request',()=>{
 const sm=new StateManager();
 sm.appendCaption('naina','Timeout',true,undefined,{requestId:'a',kind:'error',retryText:'ask'});
 sm.appendCaption('naina','Different',true,undefined,{requestId:'b'});
 sm.appendCaption('naina','Correct',true,undefined,{requestId:'a'});
 const lines=sm.getState().captions;
 expect(lines.map(c=>c.text)).toEqual(['Correct','Different']);
 expect(lines[0].kind).not.toBe('error');
 expect(lines[0].retryText).toBeFalsy();
});
it('distinct identical requests survive while repeated events collapse',()=>{
 const sm=new StateManager();
 for(const id of ['a','a','b'])sm.appendCaption('user','volume up',true,undefined,{requestId:id});
 expect(sm.getState().captions).toHaveLength(2);
});
it('double click and mic test do not interrupt a live session',async()=>{
 const createStreamer=vi.fn(()=>({start:vi.fn(),stop:vi.fn()}));
 const player={prime:vi.fn(),dispose:vi.fn()};
 const live=new LiveSession({createPlayer:()=>player as any,createStreamer:createStreamer as any});
 const open=vi.spyOn(live as any,'openSocket').mockImplementation(()=>{});
 await Promise.all([live.startConversation({} as any),live.startConversation({} as any)]);
 expect(open).toHaveBeenCalledTimes(1);
 await live.startMicTest();
 expect(createStreamer).toHaveBeenCalledTimes(1);
 expect(player.dispose).not.toHaveBeenCalled();
 await live.end();
 expect(player.dispose).toHaveBeenCalledTimes(1);
});
it('ending during start prevents a delayed mic or socket opening',async()=>{
 const createStreamer=vi.fn();
 const live=new LiveSession({createStreamer});
 const boot=live.startConversation({} as any);
 await live.end();
 await boot;
 expect(createStreamer).not.toHaveBeenCalled();
 expect(live.state.getState().status).toBe('disconnected');
});
