/*
	Finds the structure of Luau source from its tokens: which tokens open and close a block or a
	bracket, and which variables exist where. This is not a full parser. The interpreter only
	needs the values of permissions, so statements that it does not know cannot stop it.
*/

const { LanguageError } = require("../../core/model");

const CLOSERS = { ")": "(", "]": "[", "}": "{" };
// After these keywords comes a value, so an "if" there is an if-expression, which has no "end"
const BEFORE_VALUE = new Set(["return", "and", "or", "not", "in", "until", "while", "if", "elseif"]);

/**
 * @returns {
 *   match: for each token that opens a block or a bracket, the index of the token that closes it,
 *   scopes: for each token, its scope ({ parent }),
 *   variables: Map of name to [{ scope, from, value, opaque }]. from is the first token that can
 *     use the variable. value is the token where its value starts.
 * }
 */
function findStructure(tokens) {
	const match = new Map();
	const scopes = [];
	const variables = new Map();
	const stack = [];
	let scope = { parent: null };
	// Variables of a "for", which belong to the block after "do"
	let loopNames = null;

	const is = (i, value) => tokens[i] !== undefined && tokens[i].value === value && tokens[i].type !== "string";
	const isName = (i) => tokens[i] !== undefined && tokens[i].type === "name";

	function declare(name, inScope, from, value) {
		if (!variables.has(name)) {
			variables.set(name, []);
		}
		variables.get(name).push({ scope: inScope, from: from, value: value, opaque: value === undefined });
	}

	function open(kind, i) {
		stack.push({ kind: kind, index: i, scope: scope });
		if (kind.length > 1) {
			scope = { parent: scope };
		}
	}

	function close(i, kinds) {
		const top = stack.pop();
		if (!top || !kinds.includes(top.kind)) {
			throw new LanguageError(top
				? "\"" + tokens[top.index].value + "\" is not closed before \"" + tokens[i].value + "\"."
				: "\"" + tokens[i].value + "\" does not close anything.", tokens[i].start);
		}
		match.set(top.index, i);
		scope = top.scope;
	}

	function isExpressionIf(i) {
		const before = tokens[i - 1];
		if (!before || before.type === "name" || before.type === "string" || before.type === "number") {
			return false;
		}
		if (before.type === "keyword") {
			return BEFORE_VALUE.has(before.value) || ((before.value === "then" || before.value === "else") && before.inExpression === true);
		}
		// "?" and ">" can be the end of a type. "..." is a value.
		return ![")", "]", "}", ";", "?", "...", ">"].includes(before.value);
	}

	// Skips a type and returns the index after it
	function skipType(i) {
		for (;;) {
			while (is(i, "|") || is(i, "&")) {
				i++;
			}
			if (is(i, "{") || is(i, "(")) {
				i = skipBrackets(i);
			} else if (tokens[i].type === "eof") {
				return i;
			} else {
				i++;
				while (is(i, ".")) {
					i += 2;
				}
				if (is(i, "<") || is(i, "(")) {
					i = skipBrackets(i);
				}
			}
			while (is(i, "?")) {
				i++;
			}
			if (!is(i, "|") && !is(i, "&") && !is(i, "->")) {
				return i;
			}
			i++;
		}
	}

	function skipBrackets(i) {
		let depth = 0;
		for (; i < tokens.length - 1; i++) {
			if (["(", "{", "[", "<"].some((value) => is(i, value))) {
				depth++;
			} else if ([")", "}", "]", ">"].some((value) => is(i, value)) && --depth === 0) {
				return i + 1;
			}
		}
		return i;
	}

	// local Name, Name: Type = ...
	function readLocal(i) {
		const names = [];
		for (;;) {
			if (!isName(i)) {
				break;
			}
			names.push(tokens[i].value);
			i++;
			if (is(i, "<")) {
				i = skipBrackets(i);
			}
			if (is(i, ":")) {
				i = skipType(i + 1);
			}
			if (!is(i, ",")) {
				break;
			}
			i++;
		}
		const value = is(i, "=") ? i + 1 : undefined;
		// With more than one name, the values can come from one call
		names.forEach((name) => declare(name, scope, i, names.length === 1 ? value : undefined));
	}

	function readParameters(i, target) {
		while (isName(i) || is(i, ".") || is(i, ":")) {
			i++;
		}
		if (is(i, "<")) {
			i = skipBrackets(i);
		}
		if (!is(i, "(")) {
			return;
		}
		for (i++; isName(i) || is(i, "..."); i++) {
			if (isName(i)) {
				declare(tokens[i].value, target, i, undefined);
			}
			i++;
			if (is(i, ":")) {
				i = skipType(i + 1);
			}
			if (!is(i, ",")) {
				return;
			}
		}
	}

	tokens.forEach((token, i) => {
		scopes[i] = scope;
		if (token.type === "op") {
			if (token.value === "(" || token.value === "[" || token.value === "{") {
				open(token.value, i);
			} else if (CLOSERS[token.value]) {
				close(i, [CLOSERS[token.value]]);
			}
			return;
		}
		// "const" is a normal name in older versions of Luau
		if (token.type === "name" && token.value === "const" && isName(i + 1)) {
			readLocal(i + 1);
			return;
		}
		if (token.type !== "keyword") {
			return;
		}
		const top = stack[stack.length - 1];
		switch (token.value) {
			case "local":
				if (!is(i + 1, "function")) {
					readLocal(i + 1);
				}
				break;
			case "function":
				if (isName(i + 1) && !is(i + 2, ".") && !is(i + 2, ":")) {
					declare(tokens[i + 1].value, scope, i, i);
				}
				open("function", i);
				readParameters(i + 1, scope);
				break;
			case "if":
				token.inExpression = isExpressionIf(i);
				open(token.inExpression ? "?" : "if", i);
				break;
			case "then":
			case "elseif":
				token.inExpression = top !== undefined && top.kind === "?";
				break;
			case "else":
				token.inExpression = top !== undefined && top.kind === "?";
				if (token.inExpression) {
					close(i, ["?"]);
				} else if (top && top.kind === "if") {
					scope = { parent: top.scope };
				}
				break;
			case "for":
				loopNames = [];
				for (let at = i + 1; at < tokens.length && !is(at, "in") && !is(at, "=") && !is(at, "do"); at++) {
					if (isName(at)) {
						loopNames.push(tokens[at].value);
					}
				}
				break;
			case "do":
				open("do", i);
				(loopNames || []).forEach((name) => declare(name, scope, i, undefined));
				loopNames = null;
				break;
			case "repeat":
				open("repeat", i);
				break;
			case "until":
				close(i, ["repeat"]);
				break;
			case "end":
				close(i, ["function", "if", "do"]);
				break;
		}
	});
	if (stack.length > 0) {
		const top = tokens[stack[stack.length - 1].index];
		throw new LanguageError("\"" + top.value + "\" is not closed.", top.start);
	}
	return { match: match, scopes: scopes, variables: variables };
}

module.exports = { findStructure };
