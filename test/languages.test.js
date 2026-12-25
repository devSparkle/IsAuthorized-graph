// The rules that all languages must follow. Add each new language to SAMPLES.

const { describe, expect, test } = require("bun:test");
const { languages, languageForPath } = require("../src/languages");
const manifest = require("../package.json");
const { run, outlines } = require("./helpers");

const EXPECTED = "all(Group:1:200-255, !User:1,2, any(Team:A, Zeus), any())";
const SAMPLES = {
	luau: {
		path: "Sample.luau",
		text: "return {\"Group:1:200-255\", \"!User:1,2\", {\"Team:A\", \"Zeus\"}, {}, RequireAll = true}",
		comment: "return {\n\t\"User:1\", --/ Roblox\n\t\"User:2\",\n}",
		broken: "return {\"User:1\""
	},
	javascript: {
		path: "sample.ts",
		text: "export default [\"Group:1:200-255\", \"!User:1,2\", [\"Team:A\", \"Zeus\"], [], \"Flag:RequireAll\"]",
		comment: "export default [\n\t\"User:1\", // Roblox\n\t\"User:2\",\n]",
		broken: "export default [\"User:1\""
	}
};

test("package.json has the extensions of all languages", () => {
	const all = languages.flatMap((language) => language.extensions).sort();
	expect(manifest.contributes.customEditors[0].selector.map((item) => item.filenamePattern.slice(1)).sort()).toEqual(all);
	const when = manifest.contributes.menus["explorer/context"][0].when;
	const pattern = new RegExp(/=~ \/(.*)\/$/.exec(when)[1]);
	expect(all.filter((extension) => !pattern.test(extension))).toEqual([]);
});

test("a file without a language has no result", () => {
	expect(languageForPath("/a/README.md")).toBeUndefined();
	expect(languageForPath("/a.luau/file")).toBeUndefined();
	expect(languageForPath("/a/FILE.LUAU").id).toBe("luau");
});

for (const language of languages) {
	const sample = SAMPLES[language.id];
	describe(language.name, () => {
		test("gives the same model as the other languages", () => {
			expect(outlines(sample.path, sample.text)).toEqual([EXPECTED]);
		});

		test("gives ranges that select the source", () => {
			const { permissions } = run(sample.path, sample.text);
			const check = permissions[0].expression.children[0];
			expect(sample.text.slice(...check.range)).toBe("\"Group:1:200-255\"");
		});

		test("puts a comment on its node", () => {
			const { permissions } = run(sample.path, sample.comment);
			expect(permissions[0].expression.children.map((child) => child.comment)).toEqual(["Roblox", undefined]);
		});

		test("reports a syntax error", () => {
			let error;
			try {
				run(sample.path, sample.broken);
			} catch (caught) {
				error = caught;
			}
			expect(error.name).toBe("LanguageError");
			expect(typeof error.offset).toBe("number");
		});

		test("accepts an empty file", () => {
			expect(outlines(sample.path, "")).toEqual([]);
		});
	});
}
