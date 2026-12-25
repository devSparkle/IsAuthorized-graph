const { expect, test } = require("bun:test");
const { run, outlines } = require("./helpers");

const luau = (text, options) => outlines("/Permissions Files/Sample.luau", text, options);

test("RequireAll can be a key, a flag, or a run-time value", () => {
	expect(luau("return {RequireAll = true}")).toEqual(["all()"]);
	expect(luau("return {\"A:1\", [\"RequireAll\"] = true}")).toEqual(["all(A:1)"]);
	expect(luau("return {\"A:1\", \"Flag:RequireAll\"}")).toEqual(["all(A:1)"]);
	expect(luau("return {\"A:1\", RequireAll = false}")).toEqual(["any(A:1)"]);
	expect(luau("return {\"A:1\", RequireAll = Strict}")).toEqual(["unknown(A:1)"]);
});

test("reads the string forms of SiftPermissions", () => {
	expect(luau("IsAuthorized(\"&A:1;!B:2\", Player)")).toEqual(["all(A:1, !B:2)"]);
	expect(luau("IsAuthorized(\"$A:1;B:2\", Player)")).toEqual(["any(A:1, B:2)"]);
	expect(luau("IsAuthorized \"Developers\"")).toEqual(["File:Developers"]);
	const text = "IsAuthorized(\"&A:1;B:2\")";
	const item = run("a.luau", text).permissions[0].expression.children[1];
	expect(text.slice(...item.range)).toBe("B:2");
});

test("finds functions and variables", () => {
	expect(luau([
		"local function HasUser(Context) if Context then return true end end",
		"local Staff: {string} = table.freeze({\"Group:1\"})",
		"local Result = {HasUser, function() return true end, Staff, Return = {A = 1}}",
		"return Result:: any"
	].join("\n"))).toEqual(["any(fn HasUser, fn ?, any(Group:1))"]);
});

test("uses the scope of a variable", () => {
	expect(luau([
		"local List = {\"A:1\"}",
		"do local List = {\"B:1\"} IsAuthorized(List) end",
		"local function Check(List) return IsAuthorized(List) end",
		"for _, List in X do IsAuthorized(List) end",
		"IsAuthorized(List)"
	].join("\n"))).toEqual(["any(A:1)", "any(B:1)"]);
});

test("shows that the source changes a table", () => {
	expect(luau("local Users = {}\ntable.insert(Users, `User:{Id}`)\nIsAuthorized(Users)"))
		.toEqual(["any(dynamic table.insert(Users, `User:{Id}`))"]);
});

test("keeps run-time values visible", () => {
	expect(luau("return {`User:{a:Get(\"x:y\")}:1`, \"Group:\" .. Id, Get(), if a then \"A:1\" else \"B:1\", \"C:1\"}"))
		.toEqual(["any(User:{a:Get(\"x:y\")}:1, Group:{Id}, dynamic Get(), dynamic if a then \"A:1\" else \"B:1\", C:1)"]);
});

test("reports values that are not permissions", () => {
	const children = run("/Permissions Files/A.luau", "return {\"A:1\", false, 5, nil}").permissions[0].expression.children;
	expect(children.map((child) => child.problems.map((problem) => problem.severity)[0])).toEqual([undefined, "error", "error", "warning"]);
});

test("reads Luau syntax around permissions", () => {
	expect(luau([
		"--!strict",
		"type Map<T> = {[string]: T}",
		"export type Pair = Map<number>",
		"if x then y() elseif z then w() else v() end",
		"local a = if x then if y then 1 else 2 else 3",
		"local b: number?",
		"if b then b += 1 end",
		"repeat local c = [==[ end ]] ]==] until c",
		"while true do if a then continue end break end",
		"--[[ return { ]]",
		"return {\"A:1\"}"
	].join("\n"))).toEqual(["any(A:1)"]);
});

test("ignores modules with different data", () => {
	const certain = (path, text) => run(path, text).certain;
	expect(outlines("Config.luau", "return {Speed = 1, Names = {\"a\"}}")).toEqual([]);
	expect(outlines("Module.luau", "local Module = {}\nfunction Module.Run() end\nreturn Module")).toEqual([]);
	expect(certain("Names.luau", "return {\"a\", \"b\"}")).toBe(false);
	expect(certain("Names.luau", "return {\"User:1\"}")).toBe(true);
	expect(certain("/Permissions Files/WIP Lock.luau", "return {}")).toBe(true);
});

test("finds properties, and functions from the settings", () => {
	expect(luau("local Command = {Permissions = {\"User:1\"}}")).toEqual(["any(User:1)"]);
	expect(luau("CanUse({\"User:1\"})")).toEqual([]);
	expect(luau("CanUse({\"User:1\"})", { functionNames: ["CanUse"] })).toEqual(["any(User:1)"]);
});
