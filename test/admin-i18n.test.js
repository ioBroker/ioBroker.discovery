'use strict';

/**
 * The texts of the settings dialog: admin looks every English text of admin/jsonConfig.json up in
 * admin/i18n/<lang>.json, and the answers of the scan button as well.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const readJson = file => JSON.parse(fs.readFileSync(path.join(root, file), 'utf8'));

const LANGUAGES = ['en', 'de', 'ru', 'pt', 'nl', 'fr', 'it', 'es', 'pl', 'uk', 'zh-cn'];
const TEXT_ATTRIBUTES = ['label', 'help', 'text', 'trueText', 'falseText'];

/** Every text of the dialog */
function dialogTexts(node, texts = new Set()) {
    for (const [key, value] of Object.entries(node)) {
        if (typeof value === 'string' && TEXT_ATTRIBUTES.includes(key)) {
            texts.add(value);
        } else if (value && typeof value === 'object') {
            dialogTexts(value, texts);
        }
    }
    return texts;
}

describe('the texts of the settings dialog', () => {
    const config = readJson('admin/jsonConfig.json');
    const answers = [
        ...fs.readFileSync(path.join(root, 'src', 'main.ts'), 'utf8').matchAll(/\{ result: '([^']+)' \}/g),
    ].map(match => match[1]);

    it('finds both answers of the scan button', () => {
        assert.deepStrictEqual(answers.sort(), ['A scan is already running', 'Scan started']);
    });

    for (const lang of LANGUAGES) {
        it(`has all of them in ${lang}`, () => {
            const i18n = readJson(`admin/i18n/${lang}.json`);
            assert.deepStrictEqual(
                [...dialogTexts(config), ...answers].filter(text => !i18n[text]),
                [],
            );
        });
    }
});

describe('the defaults of the settings dialog', () => {
    it('are the ones of a new instance', () => {
        const { native } = readJson('io-package.json');
        const items = readJson('admin/jsonConfig.json').items.tabSettings.items;
        for (const [name, item] of Object.entries(items)) {
            if (item.default !== undefined) {
                assert.deepStrictEqual(item.default, native[name], name);
            }
        }
    });
});
