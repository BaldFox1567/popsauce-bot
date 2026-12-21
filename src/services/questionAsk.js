import Utils from '../utils/utils.js';
import { waitForHuman, waitForStableResults, extractResults, buildGuesses } from './googlePage.js';

export default class QuestionAsk {
    constructor(request, page) {
        this.request = request;
        this.page = page;
        this.question = Utils.preprocessText(`${this.request.body['Prompt']} ${this.request.body['Text']}`);
        this.language = this.request.body['Language'];
    }

    async askQuestion() {
        try {
            const url = new URL('https://www.google.com/search');
            url.searchParams.set('q', this.question);
            url.searchParams.set('hl', this.language);

            await this.page.goto(url.toString(), { waitUntil: 'domcontentloaded' });
            await waitForHuman(this.page);
            await waitForStableResults(this.page);

            const results = await extractResults(this.page);
            return buildGuesses(results, this.language, this.question);
        } catch (err) {
            throw new Error(`Failed to perform google search: ${err.message}`);
        }
    }
}
