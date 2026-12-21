// Plays PopSauce from Node, through the bot's Chrome: same logic as client.js, but without the page
// calling http://localhost (recent Chrome blocks that from jklm.fun: Local Network Access).

import { installOverlay } from './overlay.js';

const GAME_FRAME = /jklm\.fun\/games\/popsauce/;
const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// Runs in the PopSauce frame: cheap summary of the current challenge
function readState() {
    if (typeof milestone === 'undefined' || typeof playersByPeerId === 'undefined' || typeof selfPeerId === 'undefined')
        return null;
    const overlay = window.__popsauceBotUI !== undefined;
    if (playersByPeerId[selfPeerId] == null)
        return { joined: false, key: null, overlay };

    // jklm sets text to null for image questions (and image to null for text questions)
    const challenge = milestone?.challenge;
    const data = challenge?.image?.data;
    if (!challenge || (!challenge.text && data == null))
        return { joined: true, key: null, overlay };

    const size = data == null ? '' : (data.byteLength ?? data.length ?? data.size);
    return { joined: true, overlay, key: `${challenge.prompt}|${challenge.text ?? ''}|${challenge.image?.type ?? ''}|${size}` };
}

// Runs in the PopSauce frame: the request body client.js would have sent
async function readChallenge() {
    const challenge = milestone.challenge;
    const language = (typeof rules !== 'undefined' && rules?.dictionaryId?.value) || 'en';

    if (challenge.image?.data == null)
        return { kind: 'Text', body: { Prompt: challenge.prompt, Text: challenge.text, Language: language } };

    const imageData = await new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.onerror = reject;
        reader.readAsDataURL(new Blob([challenge.image.data], { type: challenge.image.type }));
    });
    return {
        kind: 'Image',
        body: { Prompt: challenge.prompt, ImageData: imageData, ImageType: challenge.image.type.split('/')[1], Language: language }
    };
}

export default class GameDriver {
    // getDelayMs(): delay drawn for each question, counted from the moment it appears
    constructor(getBrowser, solve, getDelayMs = () => 0) {
        this.getBrowser = getBrowser;
        this.solve = solve;
        this.getDelayMs = getDelayMs;
        this.currentKey = null;
        this.joined = false;
        this.ticking = false;
    }

    start() {
        this.timer = setInterval(() => this.tick().catch(() => {}), 100);
    }

    async gameFrames() {
        const browser = this.getBrowser();
        if (!browser?.connected) return [];
        const pages = await browser.pages();
        return pages.flatMap(page => page.frames()).filter(frame => GAME_FRAME.test(frame.url()));
    }

    async tick() {
        if (this.ticking) return;
        this.ticking = true;
        try {
            let state = null, frame = null;
            for (const candidate of await this.gameFrames()) {
                state = await candidate.evaluate(readState).catch(() => null);
                if (state) { frame = candidate; break; }
            }

            const joined = state?.joined === true;
            if (joined !== this.joined) {
                this.joined = joined;
                console.log(joined
                    ? '🥤 Tu as rejoint la partie PopSauce : le bot joue.'
                    : '⏸️  Hors partie PopSauce : le bot attend.');
            }

            if (state?.joined && !state.overlay)
                await frame.evaluate(installOverlay).catch(() => {});

            if (!state?.key) {
                if (this.currentKey !== null && frame) this.overlay(frame, { mode: 'idle' });
                this.currentKey = null;
                return;
            }
            if (state.key === this.currentKey) return;

            this.currentKey = state.key;
            this.answer(frame, state.key);
        } finally {
            this.ticking = false;
        }
    }

    overlay(frame, state) {
        return frame.evaluate(next => window.__popsauceBotUI?.set(next), state).catch(() => {});
    }

    // Set by the overlay's buttons ("Ne pas répondre" / "Répondre maintenant")
    flags(frame, key) {
        return frame.evaluate(k => ({ skip: window.__popsauceBotSkip === k, now: window.__popsauceBotNow === k }), key)
            .catch(() => ({ skip: false, now: false }));
    }

    isSkipped(frame, key) {
        return this.flags(frame, key).then(f => f.skip);
    }

    // Waits until the drawn deadline, unless the question ends or a button is clicked
    async waitDelay(frame, key, deadline) {
        while (Date.now() < deadline && this.currentKey === key) {
            const { skip, now } = await this.flags(frame, key);
            if (skip) return;
            if (now) {
                console.log('⚡ Réponse immédiate demandée (bouton « Répondre maintenant »)');
                return;
            }
            await sleep(Math.min(100, deadline - Date.now()));
        }
    }

    async answer(frame, key) {
        const start = Date.now();
        const delay = this.getDelayMs();
        this.overlay(frame, { mode: 'pending', key, deadline: start + delay });
        try {
            const { kind, body } = await frame.evaluate(readChallenge);
            console.log(`${kind === 'Image' ? '🛎️  Question image détectée' : '🔔 Question texte détectée'} (réponse dans ${(delay / 1000).toFixed(1)} s)`);

            const guesses = await this.solve(kind, body);
            if (this.currentKey !== key) return; // the question is already over

            // If the search took longer than the drawn delay, answer right away
            await this.waitDelay(frame, key, start + delay);
            if (this.currentKey !== key) {
                console.log('⌛ Question terminée avant la fin du délai : pas de réponse envoyée');
                return;
            }

            if (await this.isSkipped(frame, key)) {
                console.log('✋ Question ignorée (bouton « Ne pas répondre »)');
                return;
            }

            if (!guesses?.length) {
                this.overlay(frame, { mode: 'none' });
                console.log('❌ Aucune proposition trouvée');
                return;
            }

            await frame.evaluate(list => list.forEach(guess => socket.emit('submitGuess', guess)), guesses);
            this.overlay(frame, { mode: 'sent' });
            await sleep(500);

            const found = await frame.evaluate(() =>
                milestone?.playerStatesByPeerId?.[selfPeerId]?.hasFoundSource === true).catch(() => false);
            this.overlay(frame, { mode: found ? 'found' : 'notfound' });
            if (found) {
                console.log('✔️  Bonne réponse !');
            } else {
                // Same as client.js: sends the first letter of the best guess
                await frame.evaluate(letter => socket.emit('submitGuess', letter), guesses[0].charAt(0)).catch(() => {});
                console.log('❌ Réponse non trouvée');
            }
        } catch (err) {
            this.overlay(frame, { mode: 'none' });
            console.error('Erreur pendant la question :', err.message);
        }
    }
}
