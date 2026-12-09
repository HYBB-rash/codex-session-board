import { readdirSync, readFileSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import ts from "typescript";

const callers = /^src\/(?:ui|compat|bin|navigation|sidebar|extensions\/desktop)\//;
const internals = /^src\/extensions\/(?:lifecycle|task-store|records)(?:\.[cm]?[jt]sx?)?$/;

function publicFiles(directory) {
    return readdirSync(directory, { withFileTypes: true, recursive: true })
        .filter((entry) => entry.isFile() && /\.(?:[cm]?[jt]sx?|vue)$/.test(entry.name))
        .map(({ parentPath, name }) => posix.join(parentPath, name))
        .filter((path) => callers.test(path) && !/\.test\./.test(path));
}

function dependency(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
    if (ts.isExternalModuleReference(node)) return node.expression;
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
        return node.argument.literal;
    if (!ts.isCallExpression(node)) return undefined;
    if (
        node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        node.expression.getText() === "require"
    )
        return node.arguments[0];
}

export function sessionBoundary(path, source) {
    if (!callers.test(path)) return [];
    const text = path.endsWith(".vue")
        ? [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)]
              .map((match) => match[1])
              .join("\n")
        : source;
    const tree = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const errors = [];
    function visit(node) {
        const specifier = dependency(node);
        if (specifier && ts.isStringLiteralLike(specifier)) {
            const target = posix.resolve("/", dirname(path), specifier.text).slice(1);
            if (internals.test(target)) {
                const { line } = tree.getLineAndCharacterOfPosition(specifier.getStart());
                errors.push(`${path}:${line + 1}: use the public session contract`);
            }
        }
        ts.forEachChild(node, visit);
    }
    visit(tree);
    return errors;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
    for (const path of publicFiles("src")) {
        for (const error of sessionBoundary(path, readFileSync(path, "utf8"))) {
            console.error(error);
            process.exitCode = 1;
        }
    }
}
