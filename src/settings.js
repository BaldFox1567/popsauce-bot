import fs from 'fs';

// Delays in seconds, counted from the moment a question appears
const DEFAULTS = { minDelay: 3, maxDelay: 9 };
export const MAX_DELAY = 30;

export default class Settings {
    constructor(file) {
        this.file = file;
        this.values = { ...DEFAULTS };
        try {
            this.values = this.validate({ ...DEFAULTS, ...JSON.parse(fs.readFileSync(file, 'utf8')) });
        } catch (err) {
            if (err.code !== 'ENOENT')
                console.error(`⚠️  ${file} illisible (${err.message}) : réglages par défaut utilisés.`);
        }
    }

    get() {
        return { ...this.values, maxAllowed: MAX_DELAY };
    }

    validate(input) {
        const minDelay = Number(input.minDelay);
        const maxDelay = Number(input.maxDelay);

        if (!Number.isFinite(minDelay) || !Number.isFinite(maxDelay))
            throw new Error('Les délais doivent être des nombres.');
        if (minDelay < 0 || maxDelay > MAX_DELAY)
            throw new Error(`Les délais doivent être compris entre 0 et ${MAX_DELAY} s.`);
        if (minDelay > maxDelay)
            throw new Error('Le délai minimum ne peut pas dépasser le délai maximum.');

        return { minDelay, maxDelay };
    }

    update(input) {
        this.values = this.validate(input);
        fs.writeFileSync(this.file, JSON.stringify(this.values, null, 2) + '\n');
        console.log(`⚙️  Délai de réponse : entre ${this.values.minDelay} et ${this.values.maxDelay} s`);
        return this.get();
    }

    randomDelayMs() {
        const { minDelay, maxDelay } = this.values;
        return Math.round((minDelay + Math.random() * (maxDelay - minDelay)) * 1000);
    }
}
