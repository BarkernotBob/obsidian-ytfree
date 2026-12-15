// Fails when src/ uses an Obsidian API newer than manifest.json's minAppVersion
// without a requireApiVersion("x.y.z") guard. The community store's scan runs
// obsidianmd/no-unsupported-api with newer API data than the published
// eslint-plugin-obsidianmd: 0.6.0 passed 0.2.4, and the store then flagged
// setDestructive (since 1.13.0) as an Error. This reads the @since tags of the
// installed obsidian.d.ts through TypeScript's type checker, so it sees what
// each use actually resolves to.
//
// A use counts as guarded only inside the true branch of an `if`, `?:` or `&&`
// whose condition calls requireApiVersion() with at least that version. A
// `typeof x.m === "function"` check is not enough: the store flagged exactly that.
import ts from "typescript";
import { readFileSync } from "node:fs";
import { resolve, sep } from "node:path";

const minApp = JSON.parse(readFileSync("manifest.json", "utf8")).minAppVersion;
const cmp = (a, b) => {
  const pa = a.split(".").map(Number), pb = b.split(".").map(Number);
  for (let i = 0; i < 3; i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) - (pb[i] ?? 0);
  return 0;
};

const config = ts.getParsedCommandLineOfConfigFile(resolve("tsconfig.json"), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: (d) => { throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n")); } });
const program = ts.createProgram(config.fileNames, { ...config.options, noEmit: true });
const checker = program.getTypeChecker();
const isObsidianDts = (f) => f.fileName.split(/[\\/]/).join(sep).endsWith(`${sep}obsidian${sep}obsidian.d.ts`);

function sinceOf(symbol) {
  if (!symbol) return undefined;
  if (symbol.flags & ts.SymbolFlags.Alias) symbol = checker.getAliasedSymbol(symbol);
  // Types (interfaces, type aliases) are erased at build time: only values
  // can be missing on an older app.
  if (!(symbol.flags & ts.SymbolFlags.Value)) return undefined;
  let lowest;
  for (const decl of symbol.declarations ?? []) {
    if (!isObsidianDts(decl.getSourceFile())) continue;
    const tag = ts.getJSDocTags(decl).find((t) => t.tagName.text === "since");
    const text = typeof tag?.comment === "string" ? tag.comment : ts.getTextOfJSDocComment(tag?.comment) ?? "";
    const v = /\d+\.\d+(?:\.\d+)?/.exec(text)?.[0] ?? "0.0.0";
    if (lowest === undefined || cmp(v, lowest) < 0) lowest = v;
  }
  return lowest;
}

function guardVersion(expr) {
  let best;
  const visit = (n) => {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "requireApiVersion") {
      const a = n.arguments[0];
      if (a && ts.isStringLiteralLike(a) && (!best || cmp(a.text, best) > 0)) best = a.text;
    }
    // A negated guard proves nothing for the branch it leads to.
    if (ts.isPrefixUnaryExpression(n) && n.operator === ts.SyntaxKind.ExclamationToken) return;
    ts.forEachChild(n, visit);
  };
  visit(expr);
  return best;
}

function guarded(node, need) {
  for (let child = node, p = node.parent; p; child = p, p = p.parent) {
    let cond;
    if (ts.isIfStatement(p) && child === p.thenStatement) cond = p.expression;
    else if (ts.isConditionalExpression(p) && child === p.whenTrue) cond = p.condition;
    else if (ts.isBinaryExpression(p) && p.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken && child === p.right) cond = p.left;
    const v = cond && guardVersion(cond);
    if (v && cmp(v, need) >= 0) return true;
  }
  return false;
}

const problems = [];
for (const sf of program.getSourceFiles()) {
  if (sf.isDeclarationFile || !resolve(sf.fileName).startsWith(resolve("src") + sep)) continue;
  const check = (nameNode, at) => {
    const v = sinceOf(checker.getSymbolAtLocation(nameNode));
    if (!v || cmp(v, minApp) <= 0 || guarded(at, v)) return;
    const { line } = sf.getLineAndCharacterOfPosition(nameNode.getStart());
    problems.push(`${sf.fileName.slice(resolve(".").length + 1)}:${line + 1}  ${nameNode.getText()} needs Obsidian ${v}, minAppVersion is ${minApp}`);
  };
  const visit = (n) => {
    if (ts.isImportDeclaration(n)) return;
    if (ts.isPropertyAccessExpression(n)) check(n.name, n);
    else if (ts.isIdentifier(n) && !(n.parent && ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) check(n, n);
    ts.forEachChild(n, visit);
  };
  visit(sf);
}

if (problems.length) {
  console.error(problems.join("\n"));
  console.error(`\n${problems.length} use(s) of Obsidian APIs newer than minAppVersion ${minApp}. Guard each with if (requireApiVersion("x.y.z")) or raise minAppVersion.`);
  process.exit(1);
}
console.log(`check-api-since: nothing in src/ needs an Obsidian newer than minAppVersion ${minApp}`);
