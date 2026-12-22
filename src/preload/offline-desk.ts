import { contextBridge, ipcRenderer } from 'electron';
import type { OfflineDeskAPI } from '../shared/offline-desk';

const api: OfflineDeskAPI = {
  status: () => ipcRenderer.invoke('desk:status'),
  answer: (requestId, prompt, mode) => ipcRenderer.invoke('desk:answer', requestId, prompt, mode),
  define: (term) => ipcRenderer.invoke('desk:define', term),
  abort: (requestId) => ipcRenderer.invoke('desk:abort', requestId),
};

contextBridge.exposeInMainWorld('offlineDesk', api);
// The upstream parser uses these two methods for page OCR.
contextBridge.exposeInMainWorld('electronAPI', {
  ai: { abort: api.abort, ocrPage: (image: string, requestId: string) => ipcRenderer.invoke('desk:ocr', image, requestId) },
});
