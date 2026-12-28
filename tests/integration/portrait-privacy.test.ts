// @vitest-environment node
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import WebSocket from 'ws';
import { MemoryService } from '../../server/memory/MemoryService.mjs';
import { MemoryStore } from '../../server/memory/MemoryStore.mjs';
import { ConversationService } from '../../server/conversations/ConversationService.mjs';
import { createRelayServer } from '../../server/relay.mjs';

it('rebuilds the prompt for a question-only fallback and honors an explicit revocation', async () => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'naina-privacy-'));
  const store=new MemoryStore({dbPath:path.join(dir,'profile.db')});
  store.init();
  const memoryService=new MemoryService({store});
  memoryService.updateConsentSettings({rememberEnabled:true,providerPermissions:{
    openrouter:{currentQuestion:true,recentHistory:true,memoryExcerpts:true},
    gateway:{currentQuestion:true,recentHistory:false,memoryExcerpts:false},
  }});
  store.saveOrUpdate({category:'profile',normalizedKey:'name',displayValue:'Rohan Verma',source:'user'});
  const conversationService=new ConversationService({memoryService});
  conversationService.startNewConversation({title:'Test'});
  const captured:string[]=[];
  const relay=createRelayServer({
    port:0,desktopSessionToken:'test-session', onlineFirst:true,enableAgent:false, memoryService,conversationService,
    getEnvApiKey:()=>'',
    openRouterProvider:{hasCredentials:()=>true,freeOnly:true,selectedModel:'openrouter/free',
      getPublicStatus:()=>({id:'openrouter',configured:true,status:'ready',freeOnly:true}),
      chat:async({messages}:{messages:unknown})=>{captured.push(JSON.stringify(messages));throw Error('mock failure')}},
    cloudGatewayProvider:{isReady:()=>true,getPublicStatus:()=>({id:'gateway',configured:true,status:'ready',freeOnly:true}),
      chat:async({messages}:{messages:unknown})=>{captured.push(JSON.stringify(messages));return {text:'Done'}}},
  });
  const {port}=await relay.start();
  const ws=new WebSocket('ws://127.0.0.1:'+port+'/ws',{headers:{Origin:'http://127.0.0.1:'+port,'x-naina-desktop-session':'test-session'}});
  const events:Array<Record<string,unknown>>=[];
  ws.on('message',b=>events.push(JSON.parse(b.toString())));
  try {
    await once(ws,'open');
    ws.send(JSON.stringify({type:'setup',aiMode:'automatic',aiProvider:'openrouter',permissionMode:'smart',captionsEnabled:true}));
    await vi.waitFor(()=>expect(events.some(e=>e.type==='setup_complete')).toBe(true));
    ws.send(JSON.stringify({type:'chat_text',requestId:'one',text:'Explain a sorting algorithm briefly.'}));
    await vi.waitFor(()=>expect(captured.length).toBe(2));
    expect(captured[0]).toContain('Rohan Verma');
    expect(captured[1]).toContain('sorting algorithm');
    expect(captured[1]).not.toContain('Rohan Verma');
    memoryService.updateConsentSettings({providerPermissions:{openrouter:{currentQuestion:false},gateway:{currentQuestion:false}}});
    ws.send(JSON.stringify({type:'chat_text',requestId:'two',text:'Explain binary trees briefly.'}));
    await vi.waitFor(()=>expect(events.some(e=>e.requestId==='two' && e.speaker==='naina')).toBe(true));
    expect(captured).toHaveLength(2);
  }finally{ws.close();await relay.stop();store.close();fs.rmSync(dir,{recursive:true,force:true})}
});
