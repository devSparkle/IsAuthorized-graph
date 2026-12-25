const { expect, test } = require("bun:test");
const { outlines } = require("./helpers");

const ts = (text, options) => outlines("sample.ts", text, options);

test("reads the flag of the package", () => {
	expect(ts("import can, { Flag as F } from \"isauthorized\"; const x: Permissions = [F.RequireAll, \"A:1\"]")).toEqual(["all(A:1)"]);
	expect(ts("const permissions = [Flag.RequireAll, \"A:1\"]")).toEqual(["all(A:1)"]);
});

test("finds the function that the package makes", () => {
	expect(ts("import IsAuthorized from \"isauthorized\"; const can = IsAuthorized({ checks: [] }); can([\"A:1\"], {})")).toEqual(["any(A:1)"]);
	expect(ts("other([\"A:1\"])")).toEqual([]);
	expect(ts("other([\"A:1\"])", { functionNames: ["other"] })).toEqual(["any(A:1)"]);
});

test("reads spreads, functions, templates and casts", () => {
	expect(ts([
		"const staff = [\"Group:1\", \"Group:2\"] as const;",
		"async function custom(context) { return true }",
		"export default [...staff, custom, async () => true, `User:${a.b(\"x:y\")}:1`, \"Team:\" + team, load(), ...rest] satisfies Permissions;"
	].join("\n"))).toEqual(["any(Group:1, Group:2, fn custom, fn ?, User:{a.b(\"x:y\")}:1, Team:{team}, dynamic load(), dynamic ...rest)"]);
});

test("uses the scope of a variable", () => {
	expect(ts("const list = [\"A:1\"]; function f(list) { isAuthorized(list) } { const list = [\"B:1\"]; isAuthorized(list) } isAuthorized(list)"))
		.toEqual(["any(A:1)", "any(B:1)"]);
});

test("shows that the source changes an array", () => {
	expect(ts("const list = [\"A:1\"]; list.push(x); isAuthorized(list)")).toEqual(["any(A:1, dynamic list.push(x))"]);
});

test("does not stop at a variable that contains itself", () => {
	expect(() => ts("const permissions = [\"A:1\", permissions]")).not.toThrow();
	expect(() => ts("const permissions = [\"A:1\", ...permissions]")).not.toThrow();
});

test("reads decorators, also before an array pattern", () => {
	expect(ts("class A { @IsAuthorized([\"SC:5\"], true) async run(@Context() [interaction]: [X]) {} }")).toEqual(["any(SC:5)"]);
});

test("reads JSX and CommonJS", () => {
	expect(outlines("a.jsx", "const View = () => <A/>; const permissions = [\"A:1\"]")).toEqual(["any(A:1)"]);
	expect(outlines("a.cjs", "module.exports = [\"A:1\"]")).toEqual(["any(A:1)"]);
});
