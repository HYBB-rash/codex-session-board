import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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

export function composerBoundary(path, source) {
    return capabilityBoundary(path, source, {
        capability: "Composer",
        imports: new Set(["../../composer/contract.js"]),
        typeImports: new Set(["../../extensions/service.js", "../../navigation/contract.js"]),
    });
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
    for (const path of [
        "src/runtime/board/todo-composer.ts",
        "src/runtime/board/composer-example.ts",
    ]) {
        for (const error of composerBoundary(path, readFileSync(path, "utf8"))) {
            console.error(error);
            process.exitCode = 1;
        }
    }
}
