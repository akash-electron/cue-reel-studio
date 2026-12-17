// Send selection to Cue: posts the selected code to the local Cue app (127.0.0.1:47821) with the local token file.
const vscode = require('vscode');
const http = require('http');
const fs = require('fs');
const path = require('path');

function activate(context) {
  context.subscriptions.push(vscode.commands.registerCommand('cue.sendSelection', () => {
    const ed = vscode.window.activeTextEditor;
    if (!ed || ed.selection.isEmpty) { vscode.window.showWarningMessage('Select some code first.'); return; }
    let token = '';
    try { token = fs.readFileSync(path.join(__dirname, '..', 'data', 'token'), 'utf8').trim(); } catch { vscode.window.showErrorMessage('Cue token file not found (reel-studio/data/token).'); return; }
    const body = JSON.stringify({ code: ed.document.getText(ed.selection), language: ed.document.languageId, file: path.basename(ed.document.fileName) });
    const req = http.request({ host: '127.0.0.1', port: 47821, path: '/api/code', method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'Content-Length': Buffer.byteLength(body) } }, (res) => {
      res.resume(); res.on('end', () => vscode.window.showInformationMessage(res.statusCode === 200 ? 'Sent to Cue. Open Cue > Studio.' : 'Cue answered ' + res.statusCode));
    });
    req.on('error', () => vscode.window.showErrorMessage('Cue is not running. Open Cue first.'));
    req.end(body);
  }));
}
exports.activate = activate;
exports.deactivate = () => {};
