import svg2img from 'svg2img';
import Utils from '../utils/utils.js'
import { isBlocked, waitForHuman, waitForStableResults, extractResults, buildGuesses } from './googlePage.js';

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

export default class ImageSearch {
    constructor(request, page) {
        this.request = request;
        this.page = page;

        this.imageData = this.request.body['ImageData'];
        this.imageType = this.request.body['ImageType'];
        this.question = Utils.preprocessText(this.request.body['Prompt']);
        this.language = this.request.body['Language'];
    }

    async searchImage() {
        try {
            const binary = await this.getBinaryFromBase64();
            const mimeType = this.imageType === 'svg+xml' ? 'image/png' : `image/${this.imageType}`;

            await this.openLensResults(binary, mimeType);
            await waitForStableResults(this.page, 6000);

            const results = await extractResults(this.page);
            return buildGuesses(results, this.language, this.question);
        } catch (error) {
            throw new Error('Error in searchImage: ' + error.message);
        }
    }

    getBinaryFromBase64() {
        if (this.imageType === "svg+xml") {
            return new Promise((resolve, reject) => {
                svg2img(this.imageData, (error, buffer) => {
                    if (error) {
                        reject(new Error(`Failed to convert SVG: ${error}`));
                    } else {
                        resolve(buffer);
                    }
                });
            });
        } else {
            let base64Data = this.imageData.replace(`data:image/${this.imageType};base64,`, '');
            base64Data = base64Data.replace(/\s/g, '+');
            return Buffer.from(base64Data, 'base64');
        }
    }

    // The image is uploaded by the browser itself (form POST to Google Lens), so the upload
    // carries the bot profile's cookies: Lens then serves real results instead of a captcha.
    async openLensResults(binary, mimeType) {
        const page = this.page;

        if (!/^https:\/\/www\.google\.[a-z.]+\//.test(page.url()) || isBlocked(page)) {
            await page.goto(`https://www.google.com/?hl=${this.language}`, { waitUntil: 'domcontentloaded' });
            await waitForHuman(page);
        }

        await page.evaluate((base64, type, language) => {
            const bin = atob(base64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);

            const form = document.createElement('form');
            form.method = 'POST';
            form.enctype = 'multipart/form-data';
            form.action = `https://lens.google.com/upload?hl=${encodeURIComponent(language)}`;
            form.style.display = 'none';

            const input = document.createElement('input');
            input.type = 'file';
            input.name = 'encoded_image';
            const transfer = new DataTransfer();
            transfer.items.add(new File([bytes], `image.${type.split('/')[1]}`, { type }));
            input.files = transfer.files;

            form.appendChild(input);
            document.body.appendChild(form);
            form.submit();
        }, binary.toString('base64'), mimeType, this.language);

        let start = Date.now();
        while (!/vsrid=|lens\.google\.com\/search/.test(page.url())) {
            if (isBlocked(page)) {
                await waitForHuman(page);
                start = Date.now();
            }
            if (Date.now() - start > 20000)
                throw new Error('Google Lens did not return a results page');
            await sleep(100);
        }
    }
}
