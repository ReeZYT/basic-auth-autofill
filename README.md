# Basic Auth Autofill

Chrome extension that fills in HTTP Basic Auth prompts automatically, so the login popup doesn't show up every time. Credentials are encrypted with a master password.

![Popup](docs/screenshot.png)

## Installation

1. Download or clone this repo
2. Open `chrome://extensions` and turn on **Developer mode**
3. Click **Load unpacked** and select this folder
4. Click the extension icon, set a master password and add your entries

## Usage

- **Current page first:** if the open tab matches an entry, it shows up on top with a one-click **Fill now** (reloads the tab so the login gets filled in). If a page asks for Basic Auth and nothing is saved yet, you get a **Save login** shortcut with host and realm already filled in.
- **Search** is focused when the popup opens and filters by domain, label, user and realm.
- Click a user name to copy it, use the icons to copy/show the password, edit or delete (delete needs a second click, and can be undone).
- **Pop-out window:** the ↗ button opens the extension as its own window (like Bitwarden), right below the toolbar icon. Drag it to a monitor you're not sharing; while it's open, clicking the icon brings it to the front where it is. Only the size is remembered. In the settings you can make the toolbar icon always open the window instead of the popup.
- Keyboard: `/` search, `↑` `↓` move through the list, `Enter` open, `Esc` close / clear.

## Patterns

| Pattern | Matches |
|---|---|
| `example.com` | only this host |
| `*.example.com` | all subdomains |
| `intranet.local:8080` | host + port |
| `https://example.com/admin/*` | full URL with path |

Realm is optional. If the credentials are wrong, the normal Chrome dialog shows up instead (no endless loop).

## Security

- Entries are encrypted with **AES-256-GCM**, the key is derived from your master password (**PBKDF2-SHA256, 600k iterations**). Nothing is stored in plain text.
- After unlocking, the key only lives in `chrome.storage.session` (memory, gone when Chrome closes). You unlock once per browser start.
- **Auto-lock** after X minutes is optional. While locked, nothing gets filled in.
- The icon shows the state: 🔴 locked, 🟢 unlocked, 🟠 no master password set up yet.
- Chrome caches working Basic Auth logins by itself. On lock, the extension clears that cache for the sites it filled in (this also deletes the cookies of those sites, can be turned off).
- Credentials are only sent over **HTTPS** unless you tick **HTTP** for an entry (e.g. local dev servers).
- Forgot the master password? Then the data is gone, you can only reset.

Keep patterns for prod as specific as possible (no broad wildcards).

Requires Chrome 108+. Colors live as CSS variables at the top of `popup.css`.
