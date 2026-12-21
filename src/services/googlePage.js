import { eng, fra } from 'stopword';
import WordFrequencyAnalyzer from '../utils/wordFrequencyAnalyzer.js';
import Utils from '../utils/utils.js';

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

// Google redirects to /sorry/ (captcha) or consent.google.* (cookies) when it wants a human.
export const isBlocked = (page) => /\/sorry\/|consent\.google\./.test(page.url());

// Called once a verification is solved (app.js uses it to bring the game tab back to front)
let afterHuman = null;
export const setAfterHuman = (callback) => afterHuman = callback;

export async function waitForHuman(page, timeoutMs = 90000) {
    if (!isBlocked(page)) return;

    console.log('⚠️  Google demande une vérification (captcha ou cookies) : valide-la dans la fenêtre Chrome du bot.');
    await page.bringToFront().catch(() => {});

    const start = Date.now();
    while (isBlocked(page)) {
        if (Date.now() - start > timeoutMs)
            throw new Error('Vérification Google non résolue à temps');
        await sleep(300);
    }

    console.log('✔️  Vérification passée.');
    await page.waitForSelector('#rso, #search', { timeout: 10000 }).catch(() => {});
    if (afterHuman) await Promise.resolve().then(afterHuman).catch(() => {});
}

// Results (and the AI overview) arrive progressively: wait until the text stops growing.
export async function waitForStableResults(page, maxMs = 5000) {
    const start = Date.now();
    await page.waitForSelector('#rso, #search', { timeout: maxMs }).catch(() => {});

    let lastLength = -1;
    let stableTicks = 0;
    while (Date.now() - start < maxMs) {
        const length = await page.evaluate(() =>
            (document.querySelector('#rcnt, #center_col, #search')?.innerText || '').length);

        if (length >= 200 && length === lastLength) {
            if (++stableTicks >= 2) return;
        } else {
            stableTicks = 0;
        }

        lastLength = length;
        await sleep(300);
    }
}

export function extractResults(page) {
    return page.evaluate(() => {
        const root = document.querySelector('#rcnt') || document.querySelector('#center_col') || document.body;
        // Drops bracketed screen-reader markers ("[Highlight start]", "[Début de la mise en surbrillance]"...)
        const clean = (s) => (s || '').replace(/\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
        const isLabel = (t) => /^(AI Overview|Aperçu (généré par l')?IA|AI Mode|Mode IA)$/i.test(t);

        // <mark> = answer highlighted by the AI overview; <strong>/<b> = bold terms
        const marks = [...root.querySelectorAll('mark')].map(el => clean(el.innerText)).filter(Boolean);
        const highlights = [...root.querySelectorAll('strong, b')]
            .map(el => clean(el.innerText))
            .filter(t => t.length >= 2 && t.length <= 60 && !t.endsWith(':') && !isLabel(t));

        const titles = [...root.querySelectorAll('h3')]
            .map(el => clean(el.innerText))
            .filter(t => t && !/^(AI Mode|Mode IA|Réponse du mode IA)/i.test(t));

        const lines = (root.innerText || '').split('\n')
            .map(clean)
            .filter(l => l.length >= 3 && !/›|https?:\/\/|www\./.test(l) && !isLabel(l));

        return { marks, highlights, titles, lines };
    });
}

export function buildGuesses({ marks, highlights, titles, lines }, language, question, maxGuesses = 5) {
    const pre = (s) => Utils.preprocessText(s).trim();
    const questionWords = new Set(pre(question).split(' '));
    const stopwords = new Set(language == 'fr' ? fra : eng);

    // A guess must contain at least one word that is neither in the question nor a stopword
    const informative = (s) => s.split(' ').some(w =>
        w.length > 1 && !questionWords.has(w) && !stopwords.has(w) && !Utils.isNumber(w));

    const corpus = ' ' + lines.map(pre).join(' \n ') + ' ';
    const occurrences = (s) => corpus.split(' ' + s + ' ').length - 1;

    const guesses = [];
    const add = (s) => {
        s = (s || '').substring(0, 50).trim();
        if (s && informative(s) && !guesses.includes(s)) guesses.push(s);
    };

    // 1. Terms highlighted by the AI overview
    marks.map(pre).forEach(add);

    // 2. Bold terms that are repeated elsewhere on the page
    [...new Set(highlights.map(pre))]
        .map(h => [h, occurrences(h)])
        .filter(([, count]) => count >= 2)
        .sort((a, b) => b[1] - a[1])
        .forEach(([h]) => add(h));

    // 3. Result titles shared by several results ("Eiffel Tower - Wikipedia" -> "eiffel tower")
    const titleCores = titles.map(t => pre(t.split(/ [-|–—•:] /)[0])).filter(Boolean);
    const titleCounts = {};
    titleCores.forEach(t => titleCounts[t] = (titleCounts[t] || 0) + 1);
    Object.entries(titleCounts)
        .filter(([, count]) => count >= 2)
        .sort((a, b) => b[1] - a[1])
        .forEach(([t]) => add(t));

    // 4. Original word / n-gram frequency analysis
    const analyzer = new WordFrequencyAnalyzer();
    analyzer.calculateWordFrequency([...lines, ...titleCores], language, question)
        .forEach(([phrase]) => add(phrase));

    return guesses.slice(0, maxGuesses);
}
