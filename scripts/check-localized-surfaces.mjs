import { globSync, readFileSync } from "node:fs";
import { NodeTypes } from "@vue/compiler-dom";
import ts from "typescript";
import { parse } from "vue/compiler-sfc";

const caption =
    /^(?:title|label|placeholder|alt|tooltip|aria-(?:label|description|valuetext)|ariaLabel|ariaDescription|textContent|innerText|innerHTML|description|message|hint|emptyText)$/;
const labelProperty = /^(?:text|name|detail|prompt)$/;
export const namedProducts = new Set([
    "Codex",
    "Enhancer",
    "Codex Enhancer",
    "ChatGPT",
    "ChatGPT Work",
    "Work",
    "OpenAI",
    "codex-session-board",
    "codex-enhancer",
]);
const sinks = new Set([
    "announce",
    "alert",
    "confirm",
    "prompt",
    "notify",
    "createTextNode",
    "setCustomValidity",
    "showError",
    "setFeedback",
    "Error",
    "TypeError",
    "RangeError",
]);
const codeAnchors = new Set(["u.A", "m.A"]);
const components =
    /^(?:src\/(?:ui|installer|bin)\/|src\/runtime\/(?:host|mode-menu|conversation-actions|preload|sidebar-tasks)\.ts$|src\/extensions\/sidebar-item\.ts$)/;
const buildScript = (file) => file.startsWith("scripts/") || file.endsWith(".config.mts");
const valueOperators = new Set([
    ts.SyntaxKind.PlusToken,
    ts.SyntaxKind.BarBarToken,
    ts.SyntaxKind.QuestionQuestionToken,
]);

function fragments(expression, add) {
    if (!expression) return;
    if (ts.isStringLiteralLike(expression)) return add(expression.text);
    if (
        ts.isJsxExpression(expression) ||
        ts.isParenthesizedExpression(expression) ||
        ts.isAsExpression(expression) ||
        ts.isSatisfiesExpression(expression)
    )
        return fragments(expression.expression, add);
    if (ts.isArrowFunction(expression)) return fragments(expression.body, add);
    if (ts.isConditionalExpression(expression)) {
        fragments(expression.whenTrue, add);
        fragments(expression.whenFalse, add);
    } else if (ts.isTemplateExpression(expression)) {
        add(expression.head.text);
        for (const span of expression.templateSpans) {
            fragments(span.expression, add);
            add(span.literal.text);
        }
    } else if (ts.isBinaryExpression(expression)) {
        if (valueOperators.has(expression.operatorToken.kind)) fragments(expression.left, add);
        if (
            valueOperators.has(expression.operatorToken.kind) ||
            expression.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
        )
            fragments(expression.right, add);
    }
}

function receiver(node) {
    if (ts.isIdentifier(node)) return node.text;
    if (ts.isPropertyAccessExpression(node)) return node.name.text;
    return "";
}
function checkInvocation(node, check, file) {
    const command = file.startsWith("src/bin/") || buildScript(file);
    const name = receiver(node.expression);
    const [first, second] = node.arguments ?? [];
    if (
        name === "alert" &&
        file === "src/installer/official/client-updates.ts" &&
        first &&
        ts.isStringLiteral(first) &&
        ["ready", "retired"].includes(first.text)
    )
        return;
    if (command) {
        const name = node.expression.getText();
        if (
            [
                "console.log",
                "console.warn",
                "console.error",
                "process.stdout.write",
                "process.stderr.write",
            ].includes(name)
        )
            check(node.arguments?.[0]);
    }

    if (
        name === "setAttribute" &&
        first &&
        ts.isStringLiteralLike(first) &&
        caption.test(first.text)
    )
        check(second);
    if (sinks.has(name)) check(name === "setFeedback" ? second : first);
}

function output(node, check, file) {
    if (ts.isCallExpression(node) || ts.isNewExpression(node))
        return checkInvocation(node, check, file);
    if (buildScript(file)) return;
    if (
        ts.isPropertyAssignment(node) &&
        (caption.test(node.name.text) || labelProperty.test(node.name.text))
    )
        check(node.initializer);
    if (
        ts.isJsxAttribute(node) &&
        (caption.test(node.name.getText()) || node.name.getText() === "search")
    )
        check(node.initializer);
    if (ts.isJsxExpression(node) && !ts.isJsxAttribute(node.parent)) check(node.expression);
    if (
        ts.isBinaryExpression(node) &&
        node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
        caption.test(receiver(node.left)) &&
        !/^styles?\.textContent$/.test(node.left.getText())
    )
        check(node.right);
}

function templateText(root, show) {
    function expression(node) {
        if (!node?.content) return;
        const tree = ts.createSourceFile(
            "binding.ts",
            `(${node.content})`,
            ts.ScriptTarget.Latest,
            true,
        );
        fragments(tree.statements[0]?.expression, (text) => show(text, node.loc.start.line));
    }
    function attribute(prop) {
        if (prop.type === NodeTypes.ATTRIBUTE && caption.test(prop.name) && prop.value)
            show(prop.value.content, prop.loc.start.line);
        if (prop.type !== NodeTypes.DIRECTIVE) return;
        if (
            prop.name === "text" ||
            prop.name === "html" ||
            (prop.name === "bind" && caption.test(prop.arg?.content))
        )
            expression(prop.exp);
    }
    function visitor(node) {
        if (node.type === NodeTypes.TEXT) show(node.content, node.loc.start.line);
        if (node.type === NodeTypes.INTERPOLATION) expression(node.content);
        for (const prop of node.props ?? []) attribute(prop);
        for (const child of node.children ?? []) visitor(child);
    }
    if (root) visitor(root);
}

export function checkPresentation(file, source) {
    const errors = [];
    const show = (text, line) => {
        const literal = text.trim();
        if (!/\p{Letter}/u.test(literal) || namedProducts.has(literal)) return;
        if (file === "src/ui/entry/standalone/mcp.ts" && literal === "Codex session board") return;
        if (file === "src/installer/official/session-notices.ts" && codeAnchors.has(literal))
            return;
        if (
            file === "src/installer/official/linux-entry.ts" &&
            literal === "ERR_INVALID_DESKTOP_ARGUMENT"
        )
            return;
        errors.push(`${file}:${line} use a language resource for ${literal.slice(0, 55)}`);
    };
    function script(text, start = 1) {
        const tree = ts.createSourceFile(
            file.endsWith(".vue") ? "script.ts" : file,
            text,
            ts.ScriptTarget.Latest,
            true,
        );
        function visit(node) {
            function report(value) {
                show(value, start + tree.getLineAndCharacterOfPosition(node.getStart()).line);
            }
            if (ts.isJsxText(node)) report(node.text);
            output(node, (expr) => fragments(expr, report), file);
            ts.forEachChild(node, visit);
        }
        visit(tree);
    }
    if (file.endsWith(".vue")) {
        const { descriptor, errors: failures } = parse(source, { filename: file });
        for (const failure of failures) errors.push(`${file}: ${failure}`);
        templateText(descriptor.template?.ast, show);
        for (const block of [descriptor.script, descriptor.scriptSetup])
            if (block) script(block.content, block.loc.start.line);
    } else script(source);
    return errors;
}

export function* checkSurfaces() {
    for (const path of globSync([
        "src/**/*.{ts,tsx,vue,mts}",
        "scripts/{build,emit-node,install-message,npm-install}.mjs",
        "scripts/distribution/**/*.mjs",
    ])) {
        const file = path.replaceAll("\\", "/");
        if (
            (!components.test(file) && !buildScript(file)) ||
            file.includes("/test-support/") ||
            file.includes(".test.") ||
            file.endsWith(".d.ts")
        )
            continue;
        yield* checkPresentation(file, readFileSync(file, "utf8"));
    }
}
