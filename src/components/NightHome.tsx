import {useEffect, useRef, useState} from 'react';
import {Icon} from './Icon';

const links = [['Home','home'],['Conversations','chat'],['Screen Vision','eye'],['Tasks','tasks'],['Memory','brain'],['Settings','settings']] as const;
function Star(){
  return <svg viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d="M22 5 Q22 23 5 24 Q22 25 22 43 Q23 25 39 24 Q23 23 22 5Z"/>
    <path fill="currentColor" d="M36 3Q36 10 30 10Q36 11 36 17Q36 11 42 10Q36 10 36 3Z"/>
  </svg>
}
interface Props{
 name:string; pick:(item:string)=>void; onName:(name:string)=>void;
 ask:(value:string)=>Promise<boolean>; busy:boolean;
  panel:boolean; selected:string; value:string; change:(v:string)=>void;
}
export function NightHome({name,pick,onName,ask,busy,panel,selected,value,change}:Props){
 const [now,setNow]=useState(()=>new Date());
 const [editing,setEditing]=useState(false);
 const [sending,setSending]=useState(false);
 const [error,setError]=useState('');
 const input=useRef<HTMLInputElement>(null);
 const display=name.trim()||'there';
 useEffect(()=>{
   const timer=setInterval(()=>setNow(new Date()),15000);
   return ()=>clearInterval(timer);
 },[]);
 useEffect(()=>{
   const key=(e:KeyboardEvent)=>{
     if(document.querySelector('dialog[open],[aria-modal=true]')) return;
     if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'){
       e.preventDefault();setEditing(false);pick('Home');requestAnimationFrame(()=>input.current?.focus());
     }
     if(e.key==='Escape' && !e.defaultPrevented){
       if(editing){setEditing(false);document.querySelector<HTMLButtonElement>('.night-copy h1 button')?.focus()}
       else if(panel)pick('Home');
     }
   };
   window.addEventListener('keydown',key);
   return ()=>{window.removeEventListener('keydown',key)};
 },[editing,panel,pick]);
 useEffect(()=>{if(panel)setEditing(false)},[panel]);
 useEffect(()=>{
   if(!editing)return;
   const close=(e:PointerEvent)=>{
     if(e.target instanceof Element&&!e.target.closest('.night-info form,.night-copy h1 button'))setEditing(false);
   };
   document.addEventListener('pointerdown',close);
   return ()=>document.removeEventListener('pointerdown',close);
 },[editing]);
 const hour=now.getHours();
 return <div className="night-home">
  <button className="night-brand" onClick={()=>pick('Home')} aria-label="Naina home"><Star/><span>Naina<small>AI ASSISTANT</small></span></button>
  <div className="night-info">
    <time>{now.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',hour12:true}).replace(/\s*[AP]M/i,'')}<span>·</span>{now.toLocaleDateString('en-US',{weekday:'short',month:'short',day:'numeric'})}</time>
    {editing&&<form onSubmit={e=>{e.preventDefault();const n=String(new FormData(e.currentTarget).get('display')||'').trim();if(n)onName(n);setEditing(false)}}>
      <input name="display" maxLength={26} defaultValue={name} aria-label="Display name" autoFocus required/><button>Save</button><button type="button" aria-label="Cancel name edit" onClick={()=>setEditing(false)}><Icon name="close" size={15}/></button></form>}
  </div>
  <div className="night-copy">
    <h1 title={display}>Hi <button aria-label="Edit display name" onClick={()=>setEditing(!editing)}><span>{display.split(/\s+/)[0]}</span></button></h1>
    <p>Good {hour<12?'morning':hour<17?'afternoon':'evening'}. Let&apos;s get things done.</p>
    <nav aria-label="Main">
      {links.map(([text,icon])=><button type="button" key={text} onClick={()=>pick(text)} aria-current={text===selected?'page':undefined}><Icon name={icon}/>{text}</button>)}
    </nav>
  </div>
  <div className="night-ask">
   <form onSubmit={async e=>{
     e.preventDefault();const message=value.trim();if(!message||busy||sending)return;
     setSending(true);setError('');
     try{if(await ask(message)){if(input.current?.value.trim()===message)change('')}else setError('Message not sent. Check your connection.')}
     catch{setError('Couldn’t send. Your draft is here.')}finally{setSending(false)}
   }}>
     <div><Star/><input ref={input} value={value} maxLength={2000} aria-label="Ask Naina" placeholder="Ask Naina anything..." onChange={e=>{change(e.target.value);setError('')}} />
      <button type="button" title="File tools" aria-label="File tools" onClick={()=>pick('Files')}>+</button>
      <button title="Send message" aria-label="Send" disabled={busy||sending||!value.trim()}><Icon name="send"/></button>
     </div>
   </form>
    {error&&<div className="night-feedback" role="alert">{error}</div>}
   <footer><span>{'Naina can help with writing, planning, ideas and more.'}</span><button onClick={()=>input.current?.focus()}><kbd>Ctrl K</kbd> to type</button></footer>
  </div>
 </div>
}
