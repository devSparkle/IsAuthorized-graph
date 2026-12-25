const { STANDARD_CHECKS } = require("../../core/checks");
const { parse } = require("./interpreter");

const EXTENSIONS = [".luau", ".lua"];

module.exports = {
	id: "luau",
	name: "Luau",
	extensions: EXTENSIONS,
	checks: STANDARD_CHECKS,
	parse: parse,

	// PermChck_File finds a ModuleScript by its name. Rojo makes one from a file, or from a folder with an init file.
	fileReference(check) {
		const name = check.args[0];
		if (check.name !== "File" || !name || name.includes("{")) {
			return undefined;
		}
		return EXTENSIONS.map((extension) => name + extension).concat(EXTENSIONS.map((extension) => name + "/init" + extension));
	}
};
