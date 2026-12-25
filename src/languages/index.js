/*
	The list of languages. This is the only place that knows which languages exist.

	A language is a folder with an index.js that exports:
	- id, name:    the identifier, and the name that the user sees.
	- extensions:  file extensions in lower case, with the dot. Also add them to "customEditors"
	               and "menus" in package.json (a test makes sure that they agree).
	- checks:      the known checks (see src/core/checks.js).
	- parse(text, { path, functionNames }): reads the source and returns { permissions, comments }.
	- fileReference(check): optional. If the check uses a different permission file, returns the
	               possible ends of its path, for example ["Developers.luau", "Developers/init.luau"].

	parse returns:
	- permissions: [{ source, name, range, expression }]. source is "module" (the value of the
	               file), "declaration" (a variable or a property) or "call" (an argument of a
	               function). expression is a node from src/core/model.js.
	               Put declarations before calls that use them.
	- comments:    [{ text, range }], without the comment marks.
	parse throws a LanguageError for source that it cannot read.

	A language must not use code from a different language.
*/

const languages = [
	require("./luau"),
	require("./javascript")
];

function extensionOf(path) {
	const match = /\.[^./\\]+$/.exec(path);
	return match ? match[0].toLowerCase() : "";
}

/**
 * @returns The language of a file, or undefined
 */
function languageForPath(path) {
	const extension = extensionOf(path);
	return languages.find((language) => language.extensions.includes(extension));
}

module.exports = { languages, languageForPath };
