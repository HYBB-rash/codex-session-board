import { globSync, readFileSync } from "node:fs";
import { posix, resolve } from "node:path";
import ts from "typescript";

const ui = /^src\/ui\//;
const shared = "src/ui/shared/";
const primitive = `${shared}positioned-menu`;
const dropdownModules = new Set(
    ["command-menu", "positioned-menu", "selection", "selection-search", "selection-validity"].map(
        (name) => `${shared}${name}`,
    ),
);
const usesRadioMenu = new Set([
    "src/ui/ColumnSort.vue",
    "src/ui/priority.tsx",
    "src/ui/todo-run-picker.tsx",
]);
const widgetRoles = new Set([
    "listbox",
    "option",
    "combobox",
    "menu",
    "menuitem",
    "menuitemradio",
    "menuitemcheckbox",
]);

function imports(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return node.moduleSpecifier;
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument))
        return node.argument.literal;
    if (ts.isExternalModuleReference(node)) return node.expression;
    if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
            node.expression.getText() === "require")
    )
        return node.arguments[0];
}

export function dropdownBoundary(path, source) {
    const problems = [];
    const issue = (message) => problems.push(`${path}: ${message}`);
    const own = path.replace(/\.[cm]?[jt]sx?$/, "");
    const dropdown = dropdownModules.has(own);
    const scripts = path.endsWith(".vue")
        ? [...source.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/g)]
              .map((match) => match[1])
              .join("\n")
        : source;
    const view = path.endsWith(".vue")
        ? source.replace(/<script\b[^>]*>[\s\S]*?<\/script>/g, "")
        : source;
    const tree = ts.createSourceFile(
        path,
        scripts,
        ts.ScriptTarget.Latest,
        true,
        path.endsWith(".ts") ? ts.ScriptKind.TS : ts.ScriptKind.TSX,
    );
    if (/<select\b/i.test(view)) issue("use a shared selection instead of native select markup");
    if (!dropdown)
        for (const [, role] of view.matchAll(/\brole\s*=\s*["']([^"']+)["']/g)) {
            if (widgetRoles.has(role)) issue(`render role ${role} through the shared dropdowns`);
        }
    function checkDependency(node) {
        const specifier = imports(node);
        if (specifier && ts.isStringLiteralLike(specifier) && specifier.text.startsWith(".")) {
            const target = posix
                .normalize(posix.join(posix.dirname(path), specifier.text))
                .replace(/\.[cm]?[jt]sx?$/, "");
            if (dropdown && !dropdownModules.has(target))
                issue("shared dropdowns cannot depend on business modules");
            if (target === primitive && !dropdown && !usesRadioMenu.has(path))
                issue("use a shared selection or command menu");
            if (target === `${shared}selection-search` && !dropdown)
                issue("search belongs to the shared selection");
        }
    }
    function visit(node) {
        checkDependency(node);
        if (ts.isIdentifier(node) && node.text === "HTMLSelectElement")
            issue("business code cannot use native selection DOM state");
        if (ts.isNewExpression(node) && node.expression.getText() === "Option")
            issue("pass choices as data instead of creating option nodes");
        if (
            ts.isCallExpression(node) &&
            node.expression.getText().endsWith(".createElement") &&
            node.arguments[0]?.getText().slice(1, -1) === "select"
        )
            issue("use a shared selection instead of creating a select element");
        ts.forEachChild(node, visit);
    }
    visit(tree);
    return problems;
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) {
    for (const path of globSync("src/**/*.{ts,tsx,vue,html}").filter(
        (path) => ui.test(path) && !path.includes(".test."),
    )) {
        for (const failure of dropdownBoundary(path, readFileSync(path, "utf8"))) {
            console.error(failure);
            process.exitCode = 1;
        }
    }
}
