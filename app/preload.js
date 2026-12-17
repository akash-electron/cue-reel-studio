const { contextBridge } = require('electron');
const fs = require('fs'), path = require('path');
let token = ''; try { token = fs.readFileSync(path.join(__dirname, '..', 'data', 'token'), 'utf8').trim(); } catch {}
contextBridge.exposeInMainWorld('studio', { token });
