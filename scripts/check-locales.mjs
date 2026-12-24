import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import ts from "typescript";
import { checkLocaleBoundaries } from "./check-locale-boundaries.mjs";
import { checkBoardSelectors } from "./check-localized-selectors.mjs";
import { checkSurfaces, namedProducts } from "./check-localized-surfaces.mjs";

const { locales } = createRequire(import.meta.url)("../src/i18n/core.ts");

const categories = new Map(
    locales.map((locale) => [
        locale,
        new Intl.PluralRules(locale).resolvedOptions().pluralCategories,
    ]),
);

function fields(node) {
    if (!node || !ts.isObjectLiteralExpression(node)) throw Error("expected a resource object");
    const entries = new Map();
    for (const field of node.properties) {
        if (!ts.isPropertyAssignment(field) || !field.name.text)
            throw Error("expected a named entry");
        const key = field.name.text;
        if (entries.has(key)) throw Error(`duplicate ${key}`);
        entries.set(key, field.initializer);
    }
    return entries;
}

function requireFields(node, required) {
    const values = fields(node);
    const missing = required.filter((key) => !values.has(key));
    const extra = [...values.keys()].filter((key) => !required.includes(key));
    if (missing.length || extra.length) throw Error(`missing [${missing}], unexpected [${extra}]`);
    return values;
}

function names(node, locale) {
    if (!ts.isStringLiteralLike(node)) throw Error("expected literal text");
    const { text } = node;
    const slots = /\{([a-zA-Z]\w*)\}/g;
    const literal = text.replace(slots, "").trim();
    if (!text.trim() || /[{}\uFFFD]/u.test(literal)) throw Error(`invalid text in ${locale}`);
    const han = /\p{Script=Han}/u.test(literal);
    if (locale === "en-US" && han) throw Error("unexpected Han text in English");
    if (locale === "zh-CN" && /\p{Letter}/u.test(literal) && !han && !namedProducts.has(literal))
        throw Error("expected Chinese text in zh-CN");
    return [...new Set([...text.matchAll(slots)].map((match) => match[1]))].sort();
}

function validateEntry(node, captions) {
    let parameters;
    for (const [locale, value] of requireFields(node, locales)) {
        const plural = ts.isObjectLiteralExpression(value);
        const texts = plural ? requireFields(value, categories.get(locale)).values() : [value];
        for (const text of texts) {
            const args = names(text, locale);
            if (!args.length) captions?.add(text.text);
            if (plural && !args.includes("count")) throw Error(`plural needs {count} in ${locale}`);
            parameters ??= args;
            if (String(parameters) !== String(args))
                throw Error(`expected [${parameters}], received [${args}] in ${locale}`);
        }
    }
}

export function checkCatalog(path, source, captions) {
    const tree = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const errors = [];
    function visit(node) {
        if (!ts.isCallExpression(node) || node.expression.getText() !== "messages")
            return ts.forEachChild(node, visit);
        try {
            for (const [key, entry] of fields(node.arguments[0])) {
                try {
                    validateEntry(entry, captions);
                } catch (error) {
                    const line = tree.getLineAndCharacterOfPosition(entry.getStart()).line + 1;
                    errors.push(`${path}:${line} ${key}: ${error.message}`);
                }
            }
        } catch (error) {
            errors.push(`${path}: ${error.message}`);
        }
    }
    visit(tree);
    return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
    for (const error of [...checkSurfaces(), ...checkLocaleBoundaries()]) {
        console.error(error);
        process.exitCode = 1;
    }
    const captions = new Set();
    for (const path of globSync("src/i18n/**/*.ts").filter((file) => !file.endsWith(".test.ts"))) {
        for (const error of checkCatalog(path, readFileSync(path, "utf8"), captions)) {
            console.error(error);
            process.exitCode = 1;
        }
    }
    for (const error of checkBoardSelectors(captions)) {
        console.error(error);
        process.exitCode = 1;
    }
}
