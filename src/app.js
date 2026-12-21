import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import bodyParser from 'body-parser';
import puppeteer from 'puppeteer-extra';
import StealthPlugin from 'puppeteer-extra-plugin-stealth';
import ImageSearch from './services/imageSearch.js';
import QuestionAsk from './services/questionAsk.js';
import GameDriver from './services/gameDriver.js';
import Settings from './settings.js';
import { waitForHuman, setAfterHuman } from './services/googlePage.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SYSTEM_CHROME = '/usr/bin/google-chrome-stable';

// CHROME_PATH: Chrome binary to drive (default: the system Chrome, else Puppeteer's bundled one)
// HEADLESS=1: hide the window (Google then shows captchas much more often)
const CHROME_PATH = process.env.CHROME_PATH || (fs.existsSync(SYSTEM_CHROME) ? SYSTEM_CHROME : undefined);
const HEADLESS = process.env.HEADLESS === '1';
// NO_GAME=1: do not open jklm.fun nor play (HTTP API only, for client.js)
const NO_GAME = process.env.NO_GAME === '1';
const GAME_URL = process.env.GAME_URL || 'https://jklm.fun/'; // e.g. a room: https://jklm.fun/ABCD

class Server {
    constructor() {
        this.app = express();
        this.PORT = 5000;
        this.browser = null;
        this.page = null;
        this.queue = Promise.resolve();
        this.settings = new Settings(path.join(ROOT, 'settings.json'));
        puppeteer.use(StealthPlugin());
        this.ready = this.initializeChrome();
        setAfterHuman(() => this.gamePage?.bringToFront());
        if (!NO_GAME)
            new GameDriver(() => this.browser, (kind, body) => this.solve(kind, body), () => this.settings.randomDelayMs()).start();
        this.setupMiddleware();
        this.setupRoutes();
    }

    async initializeChrome() {
        try {
            this.browser = await puppeteer.launch({
                headless: HEADLESS,
                executablePath: CHROME_PATH,
                userDataDir: path.join(ROOT, '.chrome-profile'),
                defaultViewport: null,
                args: ["--no-sandbox", "--disable-setuid-sandbox"],
                // Shutdown is handled in shutdown(): Puppeteer's own SIGTERM handler closes Chrome but keeps Node alive
                handleSIGINT: false,
                handleSIGTERM: false,
                handleSIGHUP: false
            });

            this.browser.on('disconnected', () => {
                if (this.shuttingDown) return;
                console.log('⚠️  La fenêtre Chrome du bot a été fermée : relance...');
                this.ready = this.initializeChrome();
            });

            this.page = (await this.browser.pages())[0] ?? await this.browser.newPage();
            await this.page.goto('https://www.google.com/', { waitUntil: 'domcontentloaded' });
            await waitForHuman(this.page);
            console.log(`✔️  Chrome prêt (${await this.browser.version()}).`);

            const { minDelay, maxDelay } = this.settings.get();
            const settingsPage = await this.browser.newPage();
            await settingsPage.goto(`http://localhost:${this.PORT}/`, { waitUntil: 'domcontentloaded' }).catch(() => {});
            console.log(`⚙️  Réglages : http://localhost:${this.PORT}/ (délai actuel : entre ${minDelay} et ${maxDelay} s)`);

            if (!NO_GAME) {
                this.gamePage = await this.browser.newPage();
                await this.gamePage.goto(GAME_URL, { waitUntil: 'domcontentloaded' });
                await this.gamePage.bringToFront();
                console.log('🎮 jklm.fun est ouvert dans la fenêtre du bot : rejoins ou crée une partie PopSauce, le bot jouera tout seul.');
            }
        } catch (error) {
            console.error('Error initializing Chrome:', error);
            throw error;
        }
    }

    async getPage() {
        await this.ready;
        if (this.page.isClosed())
            this.page = await this.browser.newPage();
        return this.page;
    }

    // One Google page is shared: requests are processed one after the other
    runExclusive(task) {
        const run = this.queue.then(task, task);
        this.queue = run.catch(() => {});
        return run;
    }

    setupMiddleware() {
        this.app.use(function (req, res, next) {
            res.setHeader('Access-Control-Allow-Origin', '*');
            res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, PATCH, DELETE');
            res.setHeader('Access-Control-Allow-Headers', 'X-Requested-With,content-type');
            res.setHeader('Access-Control-Allow-Credentials', true);
            // Lets the jklm.fun page (public site) reach this local server in recent Chrome
            res.setHeader('Access-Control-Allow-Private-Network', 'true');
            next();
        });

        this.app.use(bodyParser.json({ limit: '50mb' }));
        this.app.use(bodyParser.urlencoded({ limit: '50mb', extended: true }));
    }

    setupRoutes() {
        this.app.post('/api/askQuestion', this.askQuestion.bind(this));
        this.app.post('/api/searchImage', this.searchImage.bind(this));

        this.app.get('/', (req, res) => res.sendFile(path.join(ROOT, 'src', 'ui', 'index.html')));
        this.app.get('/api/settings', (req, res) => res.json(this.settings.get()));
        this.app.post('/api/settings', (req, res) => {
            // Only the settings page itself may change the settings (not another website)
            const origin = req.get('Origin');
            if (origin && !/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))
                return res.status(403).json({ error: 'Origine refusée' });
            try {
                res.json(this.settings.update(req.body));
            } catch (err) {
                res.status(400).json({ error: err.message });
            }
        });
    }

    start() {
        this.app.listen(this.PORT, () => {
            console.log(`Server running on http://localhost:${this.PORT}`);
        }).on('error', (err) => {
            console.error(err.code === 'EADDRINUSE'
                ? `❌ Le port ${this.PORT} est déjà utilisé (un autre bot tourne déjà ?)`
                : err);
            this.shutdown();
        });

        for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
            process.on(signal, () => this.shutdown());
    }

    async shutdown() {
        if (this.shuttingDown) return;
        this.shuttingDown = true;
        console.log('Arrêt du bot...');
        await Promise.race([this.browser?.close(), new Promise(resolve => setTimeout(resolve, 3000))]).catch(() => {});
        process.exit(0);
    }

    // Finds the guesses for one question (used by the game driver and by the HTTP API)
    async solve(kind, body) {
        const start = Date.now();
        const request = { body };
        const results = await this.runExclusive(async () => {
            const page = await this.getPage();
            return kind === 'Image'
                ? new ImageSearch(request, page).searchImage()
                : new QuestionAsk(request, page).askQuestion();
        });
        console.log(`${kind === 'Image' ? '🖼️ ' : '💬'} ${body['Prompt'] ?? ''}${kind === 'Text' ? ' ' + body['Text'] : ''} -> ${JSON.stringify(results)} (${Date.now() - start} ms)`);
        return results;
    }

    async askQuestion(req, res) {
        await this.handle(req, res, 'Text');
    }

    async searchImage(req, res) {
        await this.handle(req, res, 'Image');
    }

    async handle(req, res, kind) {
        try {
            res.status(200).send(await this.solve(kind, req.body));
        } catch (err) {
            console.error(err);
            res.status(500).send(err.message);
        }
    }
}

const server = new Server();
server.start();
