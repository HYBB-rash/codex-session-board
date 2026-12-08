import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import ts from "typescript";

const publicContract = "../../composer/contract.js";
const featureTypes = new Set(["../../extensions/service.js", "../host.js"]);

function allowedImport(node) {
    const specifier = node.moduleSpecifier;
    return (
        !specifier ||
        (ts.isStringLiteral(specifier) &&
            (specifier.text === publicContract ||
                (ts.isImportDeclaration(node) &&
                    node.importClause?.isTypeOnly &&
                    featureTypes.has(specifier.text))))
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

export function composerBoundary(path, source) {
    const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true);
    const errors = [];
    function reject(node) {
        const { line } = file.getLineAndCharacterOfPosition(node.getStart(file));
        errors.push(`${path}:${line + 1}: Composer features must use the public contract`);
    }
    function visit(node) {
        if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
            if (!allowedImport(node)) reject(node);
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
        ts.forEachChild(node, visit);
    }
    visit(file);
    return errors;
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
