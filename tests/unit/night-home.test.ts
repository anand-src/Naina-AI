import {expect,it,vi,afterEach} from 'vitest';
import {loadSavedPermissionPreferences as read,PC_MODE_STORAGE_KEY as key} from '../../src/StateManager';
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});
it('upgrades old Ask only once and only on the personal desktop',()=>{
 const prefs=new Map([[key,'ask']]);
 vi.stubGlobal('localStorage',{getItem:(k:string)=>prefs.get(k)??null,setItem:(k:string,v:string)=>prefs.set(k,v)});
 vi.stubGlobal('window',{nainaDesktop:{isDesktop:true}});
 vi.stubEnv('VITE_NAINA_PERSONAL_DIRECT','0');
 expect(read().permissionMode).toBe('ask');
 vi.stubEnv('VITE_NAINA_PERSONAL_DIRECT','1');
 expect(read()).toEqual({permissionMode:'smart',askBeforeOpeningApps:false,quickControlsPreference:true});
 prefs.set(key,'ask');
 expect(read().permissionMode).toBe('ask');
});
