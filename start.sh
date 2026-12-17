#!/bin/bash
# Dock/dev launcher: npm run app
cd "$(dirname "$0")" && exec ./node_modules/electron/dist/Electron.app/Contents/MacOS/Electron .
