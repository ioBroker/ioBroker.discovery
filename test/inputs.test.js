'use strict';

/**
 * The values a proposal asks the user for (`comment.inputs`).
 *
 * The discovery dialog of admin shows the `title` as the label of the field, so it has to come in
 * the language of the installation. The modules are read, not run: most of them only propose
 * something after a device answered.
 */

const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

const { translate } = require(path.join('..', 'build', 'lib', 'words.js'));

const LANGUAGES = ['en', 'de', 'ru', 'pt', 'nl', 'fr', 'it', 'es', 'pl', 'uk', 'zh-cn'];
/** The same in every language */
const PROPER_NAMES = ['API-KEY', 'Amazon Alexa', 'Google Home', 'Yandex Alisa'];
/** The texts of the modules, see src/lib/words.ts */
const texts = Object.fromEntries(
    LANGUAGES.map(lang => [lang, JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'lib', 'i18n', `${lang}.json`), 'utf8'))]),
);

const dir = path.join(__dirname, '..', 'src', 'lib', 'adapters');

/** The initializer of a property of an object literal */
function property(node, name) {
    return node.properties.find(p => ts.isPropertyAssignment(p) && p.name.getText() === name)?.initializer;
}

/** Every input of every module: an object literal with a `name` below `native` and a `title` */
function collectInputs() {
    const inputs = [];
    for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.ts'))) {
        const source = ts.createSourceFile(
            file,
            fs.readFileSync(path.join(dir, file), 'utf8'),
            ts.ScriptTarget.Latest,
            true,
        );
        (function visit(node) {
            if (ts.isObjectLiteralExpression(node)) {
                const name = property(node, 'name');
                const title = property(node, 'title');
                if (name && title && ts.isStringLiteral(name) && name.text.startsWith('native.')) {
                    inputs.push({ where: `${file} ${name.text}`, title });
                }
            }
            ts.forEachChild(node, visit);
        })(source);
    }
    return inputs;
}

describe('the titles of the values a proposal asks for', function () {
    // every module is parsed, which takes longer than the default on a busy machine
    this.timeout(30_000);

    const inputs = collectInputs();

    it('finds the inputs of the modules', () => {
        assert.ok(inputs.length > 30, `only ${inputs.length} found`);
        for (const file of ['lupusec.ts', 'mihome.ts', 'conexa.ts']) {
            assert.ok(
                inputs.some(input => input.where.startsWith(file)),
                file,
            );
        }
    });

    it('translates every one of them, into every language', () => {
        const problems = [];
        for (const { where, title } of inputs) {
            if (ts.isStringLiteral(title) && PROPER_NAMES.includes(title.text)) {
                continue;
            }
            const key =
                ts.isCallExpression(title) && title.expression.getText() === 'tools.translate'
                    ? title.arguments[1]
                    : undefined;
            if (!key || !ts.isStringLiteral(key)) {
                problems.push(`${where}: ${title.getText()} is not translated`);
                continue;
            }
            const missing = LANGUAGES.filter(lang => !texts[lang][key.text]);
            if (missing.length) {
                problems.push(`${where}: "${key.text}" has no ${missing.join(', ')}`);
            }
        }
        assert.deepStrictEqual(problems, []);
    });

    it('comes with a list in `add`, admin shows an empty dialog otherwise', () => {
        const strings = [];
        for (const file of fs.readdirSync(dir).filter(name => name.endsWith('.ts'))) {
            const source = ts.createSourceFile(
                file,
                fs.readFileSync(path.join(dir, file), 'utf8'),
                ts.ScriptTarget.Latest,
                true,
            );
            (function visit(node) {
                if (ts.isObjectLiteralExpression(node) && property(node, 'inputs')) {
                    const add = property(node, 'add');
                    if (add && (ts.isStringLiteralLike(add) || ts.isTemplateExpression(add))) {
                        strings.push(`${file}: ${add.getText()}`);
                    }
                }
                ts.forEachChild(node, visit);
            })(source);
        }
        assert.deepStrictEqual(strings, []);
    });

    it('puts the value into a text with a placeholder', () => {
        assert.strictEqual(translate('de', 'Required for %s', 'vis-2'), 'Benötigt für vis-2');
        for (const lang of LANGUAGES) {
            assert.ok(translate(lang, 'Required for %s', 'vis-2').includes('vis-2'), lang);
        }
    });
});
