import { existsSync, readdirSync, readFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import ts from "typescript";

function allowedImport(node, { imports, typeImports }) {
    const specifier = node.moduleSpecifier;
    return (
        !specifier ||
        (ts.isStringLiteral(specifier) &&
            (imports.has(specifier.text) ||
                (ts.isImportDeclaration(node) &&
                    node.importClause?.isTypeOnly &&
                    typeImports.has(specifier.text))))
    );
}

function runtimeLoader(node) {
    if (!ts.isCallExpression(node)) return false;
    const loader = node.expression;
    return (
        loader.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(loader) && loader.text === "require")
    );
}

function hasPrivateMarker(node, marker) {
    return (
        marker && (ts.isStringLiteralLike(node) || ts.isIdentifier(node)) && marker.test(node.text)
    );
}

export function capabilityBoundary(path, source, options) {
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const errors = [];
    function reject(node) {
        const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
        errors.push(
            `${path}:${line + 1}: ${options.capability} features must use the public contract`,
        );
    }
    function visit(node) {
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
            if (!allowedImport(node, options)) reject(node);
        } else if (
            ts.isImportEqualsDeclaration(node) ||
            ts.isImportTypeNode(node) ||
            runtimeLoader(node)
        ) {
            reject(node);
        } else if (
            ts.isIdentifier(node) &&
            /^(?:window|document|globalThis|eval|Function)$/.test(node.text)
        ) {
            reject(node);
        }
        if (hasPrivateMarker(node, options.privateMarker)) reject(node);
        ts.forEachChild(node, visit);
    }
    visit(file);
    return errors;
}

const observer = "src/runtime/board/native-send.ts";
const privateModule =
    /(?:^|\/)(?:composer\/contract|composer-access|composer-example|todo-composer|todo-native(?:-[\w-]+)?|official\/todo)(?:\.[cm]?[jt]sx?)?$/;
const privateHook =
    /__codexEnhancerTodoNative|codexEnhancerTodoId|codex-enhancer:todo-|data-codex-enhancer-todo-|^todo-native-|^composer-(?:status|read|restore)$/;
const nativeAction = /^(?:turn\/(?:start|interrupt)|thread\/start|worktree\/create)$/;

function readOnlyUpgradeCheck(path, node) {
    if (path === "src/installer/official/board.ts")
        return node.text === '!Object.hasOwn(window,"__codexEnhancerTodoNative")';
    const call = node.parent;
    return (
        path === "src/installer/startup-archive.ts" &&
        node.text === "__codexEnhancerTodoNative" &&
        ts.isCallExpression(call) &&
        ts.isPropertyAccessExpression(call.expression) &&
        call.expression.name.text === "includes"
    );
}

function forbidden(path, node) {
    if (!ts.isIdentifier(node) && !ts.isStringLiteralLike(node) && !ts.isTemplateLiteralToken(node))
        return false;
    if (nativeAction.test(node.text)) {
        const parent = node.parent;
        return !(
            path === observer &&
            ts.isBinaryExpression(parent) &&
            [
                ts.SyntaxKind.EqualsEqualsEqualsToken,
                ts.SyntaxKind.ExclamationEqualsEqualsToken,
            ].includes(parent.operatorToken.kind)
        );
    }
    return (
        privateModule.test(node.text) ||
        (privateHook.test(node.text) && !readOnlyUpgradeCheck(path, node))
    );
}

function observerBoundary(path, source) {
    return capabilityBoundary(path, source, {
        capability: "Native send observation",
        imports: new Set([
            "../../extensions/activity.js",
            "../../extensions/desktop/connection.js",
            "../../extensions/desktop/identity.js",
            "../../object.js",
        ]),
        typeImports: new Set(["../../extensions/service.js"]),
        privateMarker:
            /^(?:createDesktopConnection|send|sendSync|invoke|submit|navigate|dispatchEvent|executeJavaScript|webFrame|ipcRenderer)$/,
    });
}

export function composerBoundary(path, source) {
    if (privateModule.test(path)) return [`${path}: private composer module is retired`];
    const errors = path === observer ? observerBoundary(path, source) : [];
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    function visit(node) {
        if (forbidden(path, node)) {
            const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
            errors.push(
                `${path}:${line + 1}: native Composer and execution must remain under desktop control`,
            );
        }
        ts.forEachChild(node, visit);
    }
    visit(file);
    return errors;
}

function productionFiles(directory) {
    return readdirSync(directory, { withFileTypes: true, recursive: true })
        .filter(
            (entry) =>
                entry.isFile() &&
                /\.[cm]?[jt]sx?$/.test(entry.name) &&
                !entry.name.includes(".test."),
        )
        .map(({ parentPath, name }) => posix.join(parentPath, name));
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
    const directories = ["src/runtime", "src/navigation", "src/installer"];
    if (existsSync("src/composer")) directories.push("src/composer");
    const files = directories.flatMap(productionFiles);
    for (const path of files) {
        for (const error of composerBoundary(path, readFileSync(path, "utf8"))) {
            console.error(error);
            process.exitCode = 1;
        }
    }
}
