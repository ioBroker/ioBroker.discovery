/**
 * Translations used by the detection modules for instance titles and comments.
 *
 * The texts live in `lib/i18n/<lang>.json` (the Weblate files). A short text is its own key, e.g.
 * `tools.translate(options.language, 'Required for %s', name)`. A long text, or one that a module needs
 * in its own wording, is keyed by a short English summary prefixed by the product
 * (`'MARO: enter the API token …'`, `'SQlite: used for historian'`). Some older keys are such a summary
 * without the prefix (`'used for historian'`, `'web interface'`). `en.json` holds the real English text.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/** `lib/i18n` of the package, the same two levels up from `build/lib/` and `src/lib/` */
const I18N_DIR = join(__dirname, '..', '..', 'lib', 'i18n');

function readLanguage(lang: string): Map<string, string> {
    const data: Record<string, string> = JSON.parse(readFileSync(join(I18N_DIR, `${lang}.json`), 'utf8'));
    return new Map(Object.entries(data));
}

/** Texts by language, then by key. en is required; another unreadable language falls back to en. */
const texts = new Map([['en', readLanguage('en')]]);
for (const file of readdirSync(I18N_DIR)) {
    const lang = file.slice(0, -'.json'.length);
    if (file.endsWith('.json') && lang !== 'en') {
        try {
            texts.set(lang, readLanguage(lang));
        } catch (error) {
            console.error(`discovery: cannot read lib/i18n/${file}, using English: ${String(error)}`);
        }
    }
}

/**
 * Translate one text into the given language.
 *
 * Falls back to English, then to the text itself, which is what keeps a missing translation
 * harmless. Up to two `%s` placeholders are substituted.
 */
export function translate(lang: string, word: string, arg1?: unknown, arg2?: unknown): string {
    const english = texts.get('en')?.get(word);
    if (english) {
        word = texts.get(lang)?.get(word) || english;
    }
    word = word.replace('%s', String(arg1));
    word = word.replace('%s', String(arg2));
    return word;
}
