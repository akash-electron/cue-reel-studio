# Send selection to Cue (VS Code)
Select code in VS Code, press Cmd+Alt+C (or right click > Send selection to Cue). Cue's Studio box fills with a ready "code typing" reel script.
Install from this folder only (nothing is downloaded): `ln -s "<this folder>" ~/.vscode/extensions/local.cue-send-selection-0.1.0`, then reload VS Code.
It only talks to 127.0.0.1:47821 and reads the token from ../data/token.
