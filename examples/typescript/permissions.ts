import IsAuthorized, { Flag, type Permissions } from "isauthorized";

const STAFF = ["Group:SCHOOL:100-255", "User:1"]; // Teachers

export const viewGrades: Permissions = [
	...STAFF,
	[Flag.RequireAll, "Group:SCHOOL", async (context) => context.student === context.user],
];

export const editGrades: Permissions = [Flag.RequireAll, STAFF, "!Status:Suspended"];

const can = IsAuthorized({ checks: [] });

export async function canViewClass(classId: number, context: Record<string, unknown>) {
	return can(["File:Developers", `Class:${classId}:teacher`], context);
}
