import { globSync, readFileSync } from "node:fs";
import ts from "typescript";

const matching = new Set(["find", "findIndex", "filter", "some", "every", "until", "waitFor"]);
const display = /\b(?:textContent|innerText|ariaLabel|ariaDescription|innerHTML|aria-label)\b/;
const selectors =
    /\[(?:aria-label|aria-description|title|placeholder)\s*[*^$~|]?=\s*["']([^"']+)["']\]/g;

function predicate(call) {
    if (ts.isIfStatement(call)) return call.expression;
    if (!ts.isCallExpression(call)) return;
    const callee = call.expression;
    const method = ts.isPropertyAccessExpression(callee) ? callee.name.text : callee.text;
    if (!matching.has(method)) return;
    const arg = call.arguments[0];
    if (arg && (ts.isFunctionExpression(arg) || ts.isArrowFunction(arg))) return arg.body;
}

function usesLabel(test, captions) {
    if (!display.test(test.getText())) return false;
    function hasCaption(node) {
        if (ts.isStringLiteralLike(node)) return captions.has(node.text);
        return ts.forEachChild(node, hasCaption);
    }
    return hasCaption(test);
}

export function checkSelectors(file, source, captions) {
    const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
    const errors = new Set();
    function report(node) {
        const line = tree.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        errors.add(
            `${file}:${line} Identify controls and wait for state by ID, attributes or behavior. Check localized text separately.`,
        );
    }
    function visit(node) {
        if (ts.isStringLiteralLike(node)) {
            for (const [, text] of node.text.matchAll(selectors))
                if (captions.has(text)) report(node);
        }
        const test = predicate(node);
        if (test && usesLabel(test, captions)) report(test);
        ts.forEachChild(node, visit);
    }
    visit(tree);
    return [...errors];
}

export function* checkBoardSelectors(captions) {
    for (const file of globSync("acceptance/board-*.mjs"))
        yield* checkSelectors(file, readFileSync(file, "utf8"), captions);
}
