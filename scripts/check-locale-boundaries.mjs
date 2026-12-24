import { globSync, readFileSync } from "node:fs";
import { NodeTypes } from "@vue/compiler-dom";
import ts from "typescript";
import { parse } from "vue/compiler-sfc";

const domain = /^src\/(?:extensions|runtime\/board)\//;
const assistance =
    /^src\/extensions\/desktop\/(?:generation-access|card-titles|sticky-dictation|text-generation|work-detail|work-messages)\.ts$/;
const identity = /^(?:key|id|state|disabled|value|data-(?:id|key|state|option-id)|aria-disabled)$/;
const comparisons = new Set([
    ts.SyntaxKind.EqualsEqualsEqualsToken,
    ts.SyntaxKind.EqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsEqualsToken,
    ts.SyntaxKind.ExclamationEqualsToken,
]);

function translations(tree, file, report) {
    const names = new Set();
    for (const node of tree.statements) {
        if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) continue;
        const path = node.moduleSpecifier?.text;
        if (!path?.includes("/i18n/") || path.includes("/i18n/wire/")) continue;
        if (
            domain.test(file) &&
            file !== "src/extensions/sidebar-item.ts" &&
            !(assistance.test(file) && path.endsWith("/i18n/assistance.js"))
        ) {
            report(
                node,
                "Use wire values in business logic and translate at the presentation boundary",
            );
        }
        collectNames(node.importClause, names);
    }
    return names;
}

function collectNames(clause, names) {
    const bindings = clause?.namedBindings;
    if (!bindings || clause.isTypeOnly) return;
    if (ts.isNamespaceImport(bindings)) {
        names.add(bindings.name.text);
        return;
    }
    for (const item of bindings.elements) {
        const original = item.propertyName?.text ?? item.name.text;
        if (
            item.isTypeOnly ||
            ["isLocale", "searchTerms", "resolveLocale", "matchLocale"].includes(original)
        )
            continue;
        names.add(item.name.text);
    }
}

function comparison(node) {
    if (ts.isBinaryExpression(node) && comparisons.has(node.operatorToken.kind)) return node;
    if (ts.isSwitchStatement(node) || ts.isCaseClause(node)) return node.expression;
}

function translated(node, names) {
    if (!node) return false;
    if (ts.isCallExpression(node)) {
        const fn = node.expression;
        const receiver = ts.isPropertyAccessExpression(fn) ? fn.expression : fn;
        if (ts.isIdentifier(receiver) && names.has(receiver.text)) return true;
    }
    return ts.forEachChild(node, (child) => translated(child, names));
}

function binding(node, names) {
    if (ts.isJsxAttribute(node)) return true;
    if (!ts.isPropertyAssignment(node) || ts.isArrowFunction(node.initializer)) return false;
    const call = node.parent.parent;
    return !(
        ts.isCallExpression(call) &&
        ts.isIdentifier(call.expression) &&
        names.has(call.expression.text)
    );
}

function checkExpressions(root, names, report) {
    function visit(node) {
        const test = comparison(node);
        if (test && translated(test, names))
            report(test, "Compare stable values before translating labels");
        if (
            binding(node, names) &&
            identity.test(node.name.getText()) &&
            translated(node.initializer, names)
        )
            report(node, "Use a stable identity or capability");
        if (
            ts.isCallExpression(node) &&
            ts.isPropertyAccessExpression(node.expression) &&
            node.expression.name.text === "setItem" &&
            node.arguments.some((arg) => translated(arg, names))
        )
            report(node, "Persist stable values");
        ts.forEachChild(node, visit);
    }
    if (names.size) visit(root);
}

function template(node, names, report) {
    for (const prop of node.props ?? []) {
        if (prop.type !== NodeTypes.DIRECTIVE || !prop.exp?.content) continue;
        const bound = prop.name === "bind" && identity.test(prop.arg?.content);
        if (!bound && !["if", "else-if", "show"].includes(prop.name)) continue;
        const expression = ts.createSourceFile(
            "binding.ts",
            `(${prop.exp.content})`,
            ts.ScriptTarget.Latest,
            true,
        );
        if (bound && translated(expression, names))
            report(prop.loc.start.line, "Use a stable identity or capability");
        else
            checkExpressions(expression, names, (_, message) =>
                report(prop.loc.start.line, message),
            );
    }
    for (const child of node.children ?? []) template(child, names, report);
}

export function checkBoundaries(file, source) {
    const errors = [];
    const report = (line, message) => errors.push(`${file}:${line}: ${message}`);
    function script(text, start = 1) {
        const tree = ts.createSourceFile(
            file.endsWith(".vue") ? "block.ts" : file,
            text,
            ts.ScriptTarget.Latest,
            true,
        );
        const warn = (node, message) =>
            report(start + tree.getLineAndCharacterOfPosition(node.getStart()).line, message);
        const names = translations(tree, file, warn);
        checkExpressions(tree, names, warn);
        return names;
    }
    if (file.endsWith(".vue")) {
        const { descriptor } = parse(source, { filename: file });
        const names = new Set();
        for (const block of [descriptor.script, descriptor.scriptSetup])
            if (block)
                for (const name of script(block.content, block.loc.start.line)) names.add(name);
        if (descriptor.template?.ast && names.size)
            template(descriptor.template.ast, names, report);
    } else script(source);
    return errors;
}

export function* checkLocaleBoundaries() {
    for (const path of globSync("src/**/*.{ts,tsx,vue}")) {
        const file = path.replaceAll("\\", "/");
        if (
            file.includes(".test.") ||
            file.includes("/test-support/") ||
            file.startsWith("src/i18n/")
        )
            continue;
        const source = readFileSync(file, "utf8");
        if (source.includes("/i18n/")) yield* checkBoundaries(file, source);
    }
}
