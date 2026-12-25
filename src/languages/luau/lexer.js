/*
	Splits Luau source into tokens: { type, value, start, end }.
	type is "name", "keyword", "string", "number", "op" or "eof". A string also has parts: a list of
	strings and { code } objects (the expressions of an interpolated string).
*/

const { LanguageError } = require("../../core/model");

const KEYWORDS = new Set([
	"and", "break", "do", "else", "elseif", "end", "false", "for", "function", "if", "in", "local",
	"nil", "not", "or", "repeat", "return", "then", "true", "until", "while"
]);

const SPACE = /\s+/y;
const NAME = /[A-Za-z_][A-Za-z0-9_]*/y;
const NUMBER = /0[xX][0-9a-fA-F_]+|0[bB][01_]+|(?:\d[\d_]*\.?[\d_]*|\.\d[\d_]*)(?:[eE][+-]?[\d_]+)?/y;
const OPERATOR = /\.\.\.|\.\.=|\/\/=|\.\.|\/\/|==|~=|<=|>=|->|::|[-+*/%^]=|[-+*/%^#=<>(){}[\];:,.?|&@!~]/y;
const LONG_OPEN = /\[(=*)\[/y;

const ESCAPES = { a: "\x07", b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", v: "\v" };

function match(pattern, text, at) {
	pattern.lastIndex = at;
	return pattern.exec(text);
}

/**
 * Reads the escape at text[at] (a backslash).
 * @returns { value, end }
 */
function readEscape(text, at) {
	const rest = text.slice(at + 1, at + 13);
	if (rest.startsWith("z")) {
		const space = match(SPACE, text, at + 2);
		return { value: "", end: at + 2 + (space ? space[0].length : 0) };
	}
	let found = /^x([0-9a-fA-F]{2})/.exec(rest) || /^u\{([0-9a-fA-F]+)\}/.exec(rest);
	if (found) {
		const code = parseInt(found[1], 16);
		return { value: code <= 0x10ffff ? String.fromCodePoint(code) : "", end: at + 1 + found[0].length };
	}
	found = /^\d{1,3}/.exec(rest);
	if (found) {
		return { value: String.fromCharCode(Number(found[0])), end: at + 1 + found[0].length };
	}
	if (rest.startsWith("\r\n")) {
		return { value: "\n", end: at + 3 };
	}
	const char = rest.charAt(0);
	return { value: Object.prototype.hasOwnProperty.call(ESCAPES, char) ? ESCAPES[char] : char, end: at + 2 };
}

/**
 * Reads a string in quotes. Interpolated strings (`...{code}...`) can contain more strings.
 */
function readString(text, start) {
	const quote = text[start];
	const parts = [];
	let value = "";
	let at = start + 1;
	for (;;) {
		const char = text[at];
		if (char === undefined || (char === "\n" && quote !== "`")) {
			throw new LanguageError("This string has no end.", start);
		}
		if (char === quote) {
			break;
		}
		if (char === "\\") {
			const escape = readEscape(text, at);
			value += escape.value;
			at = escape.end;
		} else if (char === "{" && quote === "`") {
			const end = findCodeEnd(text, at);
			if (value !== "") {
				parts.push(value);
			}
			value = "";
			parts.push({ code: text.slice(at + 1, end).trim() });
			at = end + 1;
		} else {
			value += char;
			at++;
		}
	}
	if (value !== "" || parts.length === 0) {
		parts.push(value);
	}
	return { parts: parts, end: at + 1 };
}

// The position of the "}" that ends an expression in an interpolated string
function findCodeEnd(text, start) {
	let depth = 0;
	for (let at = start; at < text.length; at++) {
		const char = text[at];
		if (char === "\"" || char === "'" || char === "`") {
			at = readString(text, at).end - 1;
		} else if (char === "{") {
			depth++;
		} else if (char === "}" && --depth === 0) {
			return at;
		}
	}
	throw new LanguageError("This expression in a string has no end.", start);
}

// Reads [[...]] or [=[...]=], or returns null
function readLong(text, start) {
	const open = match(LONG_OPEN, text, start);
	if (!open) {
		return null;
	}
	const close = "]" + open[1] + "]";
	const from = start + open[0].length;
	const end = text.indexOf(close, from);
	if (end === -1) {
		throw new LanguageError("This long string or comment has no end.", start);
	}
	return { value: text.slice(from, end).replace(/^\r?\n/, ""), end: end + close.length };
}

/**
 * @returns { tokens, comments }. The last token is always "eof".
 */
function tokenize(text) {
	const tokens = [];
	const comments = [];
	let at = text.startsWith("#!") ? (text.indexOf("\n") + 1 || text.length) : 0;

	const push = (type, value, end, parts) => {
		tokens.push({ type: type, value: value, start: at, end: end, parts: parts });
		at = end;
	};

	while (at < text.length) {
		let found = match(SPACE, text, at);
		if (found) {
			at += found[0].length;
			continue;
		}
		if (text.startsWith("--", at)) {
			const long = readLong(text, at + 2);
			const newline = text.indexOf("\n", at);
			const end = long ? long.end : newline === -1 ? text.length : newline;
			comments.push({ text: long ? long.value : text.slice(at + 2, end), range: [at, end] });
			at = end;
			continue;
		}
		const char = text[at];
		if (char === "\"" || char === "'" || char === "`") {
			const string = readString(text, at);
			push("string", "", string.end, string.parts);
			continue;
		}
		const long = char === "[" ? readLong(text, at) : null;
		if (long) {
			push("string", "", long.end, [long.value]);
		} else if ((found = match(NAME, text, at))) {
			push(KEYWORDS.has(found[0]) ? "keyword" : "name", found[0], at + found[0].length);
		} else if (/[\d.]/.test(char) && (found = match(NUMBER, text, at))) {
			push("number", found[0], at + found[0].length);
		} else if ((found = match(OPERATOR, text, at))) {
			push("op", found[0], at + found[0].length);
		} else {
			throw new LanguageError("Unexpected character \"" + char + "\".", at);
		}
	}
	push("eof", "", text.length);
	return { tokens: tokens, comments: comments };
}

module.exports = { tokenize };
