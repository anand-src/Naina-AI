import { contextBridge, ipcRenderer } from 'electron';

const CHANNELS = {
  PICKER_INIT: 'naina-desktop:picker-init',
  PICKER_SELECT: 'naina-desktop:picker-select',
  PICKER_CANCEL: 'naina-desktop:picker-cancel',
} as const;

contextBridge.exposeInMainWorld('nainaPicker', {
  getSources: () => ipcRenderer.invoke(CHANNELS.PICKER_INIT),
  selectSource: (pickerToken: string, sourceId: string) => {
    if (typeof pickerToken !== 'string' || typeof sourceId !== 'string') {
      return Promise.reject(new TypeError('Invalid source selection'));
    }
    return ipcRenderer.invoke(CHANNELS.PICKER_SELECT, { pickerToken, sourceId });
  },
  cancel: (pickerToken: string) => {
    if (typeof pickerToken !== 'string') {
      return Promise.resolve();
    }
    return ipcRenderer.invoke(CHANNELS.PICKER_CANCEL, { pickerToken });
  },
});
