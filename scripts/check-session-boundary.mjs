import { readdirSync, readFileSync } from "node:fs";
import { dirname, posix, resolve } from "node:path";
import ts from "typescript";

const sharedAuthority = /^src\/extensions\/(?:lifecycle|records)(?:\.[cm]?[jt]sx?)?$/;
const hostAuthority = /^src\/extensions\/session-authority(?:\/|$)/;
const hostAssembly = "src/extensions/service.ts";
const hostTodoPort = /^src\/extensions\/session-authority\/ports\/todo(?:\.[cm]?[jt]sx?)?$/;
const todoRole = /^src\/extensions\/todo\//;
const boardAuthority = /^src\/runtime\/board\/authority(?:\/|$)/;
const boardWindowPort = /^src\/runtime\/board\/authority\/ports\/window(?:\.[cm]?[jt]sx?)?$/;
const boardAssemblyPort = /^src\/runtime\/board\/authority\/ports\/host(?:\.[cm]?[jt]sx?)?$/;
const boardAssembly = new Set(["src/runtime/main.ts", "src/installer/official/board.ts"]);

function restricted(path, target) {
    if (boardAssemblyPort.test(target))
        return !boardAssembly.has(path) && !boardAuthority.test(path);
    if (boardAuthority.test(target) && !boardWindowPort.test(target))
        return !boardAuthority.test(path);
    if (hostAuthority.test(target))
        return (
            !hostAuthority.test(path) &&
            path !== hostAssembly &&
            !(hostTodoPort.test(target) && todoRole.test(path))
        );
    return (
        sharedAuthority.test(target) &&
        !sharedAuthority.test(path) &&
        path !== hostAssembly &&
        !hostAuthority.test(path) &&
        !boardAuthority.test(path)
    );
}

function sourceFiles(directory) {
    return readdirSync(directory, { withFileTypes: true, recursive: true })
        .filter((entry) => entry.isFile() && /\.(?:[cm]?[jt]sx?|vue)$/.test(entry.name))
        .map(({ parentPath, name }) => posix.join(parentPath, name))
        .filter((path) => !/\.test\./.test(path));
}

function nodeLoaderFactories(tree) {
    const factories = new Set();
    for (const statement of tree.statements) {
        if (
            !ts.isImportDeclaration(statement) ||
            !["node:module", "module"].includes(statement.moduleSpecifier.text)
        )
            continue;
        const bindings = statement.importClause?.namedBindings;
        if (!bindings || !ts.isNamedImports(bindings)) continue;
        for (const { propertyName, name } of bindings.elements) {
            if ((propertyName ?? name).text === "createRequire") factories.add(name.text);
        }
    }
    return factories;
}

function dependency(node, loaders, createsLoader) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
    if (ts.isExternalModuleReference(node)) return node.expression;
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
        return node.argument.literal;
    if (!ts.isCallExpression(node)) return undefined;
    if (
        node.expression.kind === ts.SyntaxKind.ImportKeyword ||
        loaders.has(node.expression.getText()) ||
        createsLoader(node.expression)
    )
        return node.arguments[0];
}

export function sessionBoundary(path, source) {
    const text = path.endsWith(".vue")
        ? [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)]
              .map((match) => match[1])
              .join("\n")
        : source;
    const tree = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const factories = nodeLoaderFactories(tree);
    const loaders = new Set(["require"]);
    const createsLoader = (node) =>
        ts.isCallExpression(node) && factories.has(node.expression.getText());
    function collectLoaders(node) {
        if (
            ts.isVariableDeclaration(node) &&
            ts.isIdentifier(node.name) &&
            node.initializer &&
            createsLoader(node.initializer)
        )
            loaders.add(node.name.text);
        ts.forEachChild(node, collectLoaders);
    }
    collectLoaders(tree);
    const errors = [];
    function visit(node) {
        const specifier = dependency(node, loaders, createsLoader);
        if (specifier && ts.isStringLiteralLike(specifier)) {
            const target = posix.resolve("/", dirname(path), specifier.text).slice(1);
            if (restricted(path, target)) {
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
    for (const path of sourceFiles("src")) {
        for (const error of sessionBoundary(path, readFileSync(path, "utf8"))) {
            console.error(error);
            process.exitCode = 1;
        }
    }
}
