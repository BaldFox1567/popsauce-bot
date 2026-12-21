# Pop Sauce Bot
Pop Sauce Bot is an automated script for the game PopSauce on [jklm.fun](https://jklm.fun).

This bot handles image and text-based questions, and automatically submits guesses in an attempt to find the correct answer.

**Disclaimer:**  This project is for educational purposes only.  
Please note that the usage of this bot may violate the terms of service of jklm.fun. Use it at your own risk.

## Setup
```
npm ci
npm start
```

`npm start` opens a Chrome window driven by the bot, with its own profile (`.chrome-profile/`, your usual Chrome profile is not touched) and three tabs:
- **Google**: used for the searches. If Google shows a cookie banner or a captcha, solve it in this tab; the bot waits for you and goes on.
- **Settings** (`http://localhost:5000/`): the answer delay.
- **jklm.fun**: join or create a PopSauce game **in this window**. The bot detects the game, reads each question, searches the answer and submits it. Nothing needs to be pasted in the console.

The installed Chrome (`/usr/bin/google-chrome-stable`) is used by default. Without it, run `node node_modules/puppeteer/install.mjs` once to download Puppeteer's Chrome (npm 12 blocks this install script by default).

## How answers are found
- **Text questions**: Google search in the bot's window.
- **Image questions**: the image is uploaded to Google Lens by the bot's browser itself.
- Guesses come first from the terms highlighted by Google's AI overview, then from bold terms repeated on the page, then from result titles shared by several results, then from word frequency.

## In-game panel
During a question, a small panel in the game shows the countdown and two buttons:
- **Répondre maintenant**: skips the rest of the delay, the answer is sent as soon as it is found.
- **Ne pas répondre**: nothing is sent for this question.

Drag it by its `⋮⋮` grip; its position is remembered.

## Settings
The settings page (`http://localhost:5000/`) sets a delay range: for each question, the bot waits a random time between the minimum and the maximum, counted from the moment the question appears (if the search takes longer, it answers as soon as it is done). Saved in `settings.json`, applied from the next question.

Environment variables:
- `GAME_URL=https://jklm.fun/ABCD`: room to open at start (default: `https://jklm.fun/`)
- `NO_GAME=1`: do not open jklm.fun nor play, HTTP API only
- `HEADLESS=1`: hide the window (Google then shows captchas much more often)
- `CHROME_PATH=/path/to/chrome`: Chrome binary to drive

The activity log is printed on the console.

## HTTP API and `client.js`
The server still exposes `POST /api/askQuestion` and `POST /api/searchImage` on port 5000, used by the original `client.js`. Injecting `client.js` in the console of your own browser no longer works with recent Chrome: it blocks requests from jklm.fun to `localhost` (Local Network Access). Play in the bot's window instead.
