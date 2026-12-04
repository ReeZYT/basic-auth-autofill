# Basic Auth Autofill

Chrome extension that fills in HTTP Basic Auth prompts automatically, so the login popup doesn't show up every time.

## Installation

1. Download or clone this repo
2. Open `chrome://extensions` and turn on **Developer mode**
3. Click **Load unpacked** and select this folder
4. Click the extension icon, add your entries and hit **Save**

## Patterns

| Pattern | Matches |
|---|---|
| `example.com` | only this host |
| `*.example.com` | all subdomains |
| `intranet.local:8080` | host + port |
| `https://example.com/admin/*` | full URL with path |

Realm is optional. If the credentials are wrong, the normal Chrome dialog shows up instead (no endless loop).

> Passwords are stored unencrypted in `chrome.storage.local`. Fine for dev/staging, not for anything important.

Requires Chrome 108+.
